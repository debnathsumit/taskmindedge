const express = require("express");
const router  = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const Payment = require("../models/Payment");
const Invoice = require("../models/Invoice");
const Billing = require("../models/Billing");

router.use(protect, adminOnly);

// ── Helper: recalculate invoice paid amount & status ─────────────
async function syncInvoiceStatus(invoiceId) {
  const payments = await Payment.find({ invoiceId, isDeleted:{$ne:true} });
  const totalPaid = payments.reduce((s,p) => s + (p.amountReceived||0), 0);
  const invoice   = await Invoice.findById(invoiceId);
  if (!invoice) return;
  invoice.paidAmount = totalPaid;
  const outstanding = invoice.totalAmount - totalPaid;
  if (outstanding <= 0)       invoice.invoiceStatus = "Paid";
  else if (totalPaid > 0)     invoice.invoiceStatus = "Partially Paid";
  else if (invoice.dueDate && new Date(invoice.dueDate) < new Date() && invoice.invoiceStatus !== "Cancelled")
                              invoice.invoiceStatus = "Overdue";
  await invoice.save();
  // Also sync billing status if linked
  if (invoice.billingId) {
    const billing = await Billing.findById(invoice.billingId);
    if (billing) {
      billing.status = invoice.invoiceStatus === "Paid" ? "Paid"
        : invoice.invoiceStatus === "Partially Paid" ? "Partially Paid"
        : billing.status;
      await billing.save();
    }
  }
}

// GET /api/payments — list all payments
router.get("/", async (req, res) => {
  try {
    const { invoiceId, from, to, paymentMode, page=1, limit=50 } = req.query;
    const filter = { isDeleted:{$ne:true} };
    if (invoiceId)   filter.invoiceId   = invoiceId;
    if (paymentMode) filter.paymentMode = paymentMode;
    if (from||to) {
      filter.paymentDate={};
      if(from) filter.paymentDate.$gte=new Date(from);
      if(to)   { const t=new Date(to); t.setHours(23,59,59,999); filter.paymentDate.$lte=t; }
    }
    const skip = (parseInt(page)-1)*parseInt(limit);
    const [total, docs] = await Promise.all([
      Payment.countDocuments(filter),
      Payment.find(filter)
        .populate({ path:"invoiceId", select:"invoiceNumber totalAmount clientId", populate:{ path:"clientId", select:"name" } })
        .populate("enteredBy","name")
        .sort({ paymentDate:-1 }).skip(skip).limit(parseInt(limit)),
    ]);
    res.json({ success:true, data:docs, pagination:{ total, page:parseInt(page), limit:parseInt(limit), totalPages:Math.ceil(total/parseInt(limit)) } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/payments/invoice/:invoiceId — all payments for an invoice
router.get("/invoice/:invoiceId", async (req, res) => {
  try {
    const payments  = await Payment.find({ invoiceId:req.params.invoiceId, isDeleted:{$ne:true} })
      .populate("enteredBy","name").sort({ paymentDate:-1 });
    const invoice   = await Invoice.findById(req.params.invoiceId).select("totalAmount paidAmount invoiceStatus");
    const totalPaid = payments.reduce((s,p) => s+(p.amountReceived||0), 0);
    res.json({ success:true, data:payments, summary:{ totalPaid, outstanding:(invoice?.totalAmount||0)-totalPaid, invoiceStatus:invoice?.invoiceStatus } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/payments — create payment
router.post("/", async (req, res) => {
  try {
    const { invoiceId, paymentDate, amountReceived, paymentMode, transactionReference, remarks } = req.body;
    if (!invoiceId || !amountReceived || !paymentMode)
      return res.status(400).json({ success:false, message:"invoiceId, amountReceived and paymentMode are required." });

    const invoice = await Invoice.findOne({ _id:invoiceId, isDeleted:{$ne:true} });
    if (!invoice) return res.status(404).json({ success:false, message:"Invoice not found." });
    if (invoice.invoiceStatus === "Cancelled")
      return res.status(400).json({ success:false, message:"Cannot add payment to a cancelled invoice." });

    const outstanding = invoice.totalAmount - (invoice.paidAmount||0);
    if (parseFloat(amountReceived) > outstanding + 0.01)
      return res.status(400).json({ success:false, message:`Amount exceeds outstanding balance of ₹${outstanding.toFixed(2)}.` });

    const payment = await Payment.create({
      invoiceId, billingId:invoice.billingId||null,
      paymentDate: paymentDate||new Date(),
      amountReceived: parseFloat(amountReceived),
      paymentMode, transactionReference:transactionReference||"",
      remarks:remarks||"", enteredBy:req.user._id,
    });

    await syncInvoiceStatus(invoiceId);

    const pop = await Payment.findById(payment._id).populate("enteredBy","name");
    const updatedInvoice = await Invoice.findById(invoiceId).select("paidAmount invoiceStatus totalAmount");
    res.status(201).json({ success:true, message:"Payment recorded.", data:pop, invoice:updatedInvoice });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// DELETE /api/payments/:id — delete payment and recalculate
router.delete("/:id", async (req, res) => {
  try {
    const p = await Payment.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!p) return res.status(404).json({ success:false, message:"Payment not found." });
    p.isDeleted = true; await p.save();
    await syncInvoiceStatus(p.invoiceId);
    res.json({ success:true, message:"Payment deleted and invoice status updated." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/payments/reports/summary
router.get("/reports/summary", async (req, res) => {
  try {
    const { from, to, paymentMode } = req.query;
    const match = { isDeleted:{$ne:true} };
    if (paymentMode) match.paymentMode = paymentMode;
    if (from||to) {
      match.paymentDate={};
      if(from) match.paymentDate.$gte=new Date(from);
      if(to)   { const t=new Date(to); t.setHours(23,59,59,999); match.paymentDate.$lte=t; }
    }
    const [byMode, monthly, total] = await Promise.all([
      Payment.aggregate([{ $match:match },{ $group:{ _id:"$paymentMode", count:{$sum:1}, total:{$sum:"$amountReceived"} } },{ $sort:{ total:-1 } }]),
      Payment.aggregate([
        { $match:match },
        { $group:{ _id:{ year:{ $year:"$paymentDate" }, month:{ $month:"$paymentDate" } }, count:{$sum:1}, total:{$sum:"$amountReceived"} } },
        { $sort:{ "_id.year":-1, "_id.month":-1 } }, { $limit:12 },
      ]),
      Payment.aggregate([{ $match:match },{ $group:{ _id:null, totalReceived:{$sum:"$amountReceived"}, count:{$sum:1} } }]),
    ]);
    res.json({ success:true, data:{ byMode, monthly, summary:total[0]||{totalReceived:0,count:0} } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
