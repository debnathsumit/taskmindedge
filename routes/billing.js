const express    = require("express");
const router     = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const Billing    = require("../models/Billing");
const Invoice    = require("../models/Invoice");
const Payment    = require("../models/Payment");

router.use(protect, adminOnly);

// ── Helpers ──────────────────────────────────────────────────────
const buildFilter = (q) => {
  const f = { isDeleted:{$ne:true} };
  if (q.clientId)    f.clientId  = q.clientId;
  if (q.projectId)   f.projectId = q.projectId;
  if (q.status)      f.status    = q.status;
  if (q.billingType) f.billingType = q.billingType;
  if (q.from || q.to) {
    f.createdAt = {};
    if (q.from) f.createdAt.$gte = new Date(q.from);
    if (q.to)   { const t = new Date(q.to); t.setHours(23,59,59,999); f.createdAt.$lte = t; }
  }
  return f;
};

// GET /api/billing — list
router.get("/", async (req, res) => {
  try {
    const { page=1, limit=50 } = req.query;
    const filter = buildFilter(req.query);
    const skip   = (parseInt(page)-1) * parseInt(limit);
    const [total, docs] = await Promise.all([
      Billing.countDocuments(filter),
      Billing.find(filter)
        .populate("clientId",  "name companyName")
        .populate("projectId", "name projectType")
        .populate("createdBy", "name")
        .sort({ createdAt: -1 })
        .skip(skip).limit(parseInt(limit)),
    ]);
    res.json({ success:true, data:docs, pagination:{ total, page:parseInt(page), limit:parseInt(limit), totalPages:Math.ceil(total/parseInt(limit)) } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/billing/:id
router.get("/:id", async (req, res) => {
  try {
    const doc = await Billing.findOne({ _id:req.params.id, isDeleted:{$ne:true} })
      .populate("clientId","name companyName email mobileNumber gstNumber address")
      .populate("projectId","name projectType")
      .populate("createdBy","name");
    if (!doc) return res.status(404).json({ success:false, message:"Billing record not found." });
    // Attach linked invoices + payments summary
    const invoices = await Invoice.find({ billingId:doc._id, isDeleted:{$ne:true} }).select("invoiceNumber invoiceStatus totalAmount paidAmount invoiceDate dueDate");
    res.json({ success:true, data:{ ...doc.toJSON(), invoices } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/billing — create
router.post("/", async (req, res) => {
  try {
    const { clientId, projectId, billingType, billingPeriodStart, billingPeriodEnd, amount, status, notes } = req.body;
    if (!clientId || !billingType || !amount)
      return res.status(400).json({ success:false, message:"clientId, billingType and amount are required." });
    const doc = await Billing.create({
      clientId, projectId: projectId||null, billingType,
      billingPeriodStart: billingPeriodStart||null,
      billingPeriodEnd:   billingPeriodEnd||null,
      amount: parseFloat(amount),
      status: status||"Pending",
      notes: notes||"",
      createdBy: req.user._id,
    });
    const pop = await Billing.findById(doc._id).populate("clientId","name").populate("projectId","name");
    res.status(201).json({ success:true, message:"Billing record created.", data:pop });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// PUT /api/billing/:id — update
router.put("/:id", async (req, res) => {
  try {
    const doc = await Billing.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Billing record not found." });
    const fields = ["billingType","billingPeriodStart","billingPeriodEnd","amount","status","notes","projectId"];
    fields.forEach(f => { if (req.body[f] !== undefined) doc[f] = req.body[f]; });
    if (req.body.amount) doc.amount = parseFloat(req.body.amount);
    await doc.save();
    const pop = await Billing.findById(doc._id).populate("clientId","name").populate("projectId","name");
    res.json({ success:true, message:"Billing record updated.", data:pop });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// DELETE /api/billing/:id — soft delete
router.delete("/:id", async (req, res) => {
  try {
    const doc = await Billing.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Not found." });
    doc.isDeleted = true;
    await doc.save();
    res.json({ success:true, message:"Billing record deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/billing/reports/summary — billing reports
router.get("/reports/summary", async (req, res) => {
  try {
    const { clientId, projectId, billingType, status, from, to } = req.query;
    const match = { isDeleted:{$ne:true} };
    if (clientId)    match.clientId    = require("mongoose").Types.ObjectId(clientId);
    if (projectId)   match.projectId   = require("mongoose").Types.ObjectId(projectId);
    if (billingType) match.billingType = billingType;
    if (status)      match.status      = status;
    if (from||to) {
      match.createdAt={};
      if(from) match.createdAt.$gte=new Date(from);
      if(to)   { const t=new Date(to); t.setHours(23,59,59,999); match.createdAt.$lte=t; }
    }
    const [byStatus, byType, byClient, total] = await Promise.all([
      Billing.aggregate([{ $match:match },{ $group:{ _id:"$status", count:{$sum:1}, total:{$sum:"$amount"} } }]),
      Billing.aggregate([{ $match:match },{ $group:{ _id:"$billingType", count:{$sum:1}, total:{$sum:"$amount"} } }]),
      Billing.aggregate([
        { $match:match },
        { $group:{ _id:"$clientId", total:{$sum:"$amount"}, count:{$sum:1} } },
        { $lookup:{ from:"clients", localField:"_id", foreignField:"_id", as:"client" } },
        { $unwind:{ path:"$client", preserveNullAndEmptyArrays:true } },
        { $project:{ clientName:"$client.name", total:1, count:1 } },
        { $sort:{ total:-1 } }, { $limit:20 },
      ]),
      Billing.aggregate([{ $match:match },{ $group:{ _id:null, totalAmount:{$sum:"$amount"}, count:{$sum:1} } }]),
    ]);
    res.json({ success:true, data:{ byStatus, byType, byClient, summary:total[0]||{totalAmount:0,count:0} } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
