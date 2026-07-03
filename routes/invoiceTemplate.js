const express  = require("express");
const router   = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const InvoiceTemplate = require("../models/InvoiceTemplate");

router.use(protect, adminOnly);

// GET /api/invoice-templates
router.get("/", async (req, res) => {
  try {
    const docs = await InvoiceTemplate.find({ isDeleted:{$ne:true} })
      .populate("createdBy","name").sort({ isDefault:-1, createdAt:-1 });
    res.json({ success:true, data:docs });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/invoice-templates/:id
router.get("/:id", async (req, res) => {
  try {
    const doc = await InvoiceTemplate.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Template not found." });
    res.json({ success:true, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/invoice-templates
router.post("/", async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ success:false, message:"Template name is required." });
    const doc = await InvoiceTemplate.create({ ...req.body, createdBy:req.user._id });
    // If first template, set as default
    const count = await InvoiceTemplate.countDocuments({ isDeleted:{$ne:true} });
    if (count === 1) await InvoiceTemplate.findByIdAndUpdate(doc._id, { isDefault:true });
    res.status(201).json({ success:true, message:"Template created.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// PUT /api/invoice-templates/:id
router.put("/:id", async (req, res) => {
  try {
    const doc = await InvoiceTemplate.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Template not found." });
    const fields = [
      "name","companyName","companyAddress","companyPhone","companyEmail","companyWebsite",
      "gstNumber","panNumber","logoUrl","primaryColor","accentColor","fontFamily","fontSize",
      "headerText","footerText","termsConditions","signatureText","bankDetails",
      "showLogo","showTax","showBankDetails","showSignature","showTerms",
    ];
    fields.forEach(f => { if (req.body[f] !== undefined) doc[f] = req.body[f]; });
    await doc.save();
    res.json({ success:true, message:"Template updated.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// PUT /api/invoice-templates/:id/set-default
router.put("/:id/set-default", async (req, res) => {
  try {
    await InvoiceTemplate.updateMany({ isDeleted:{$ne:true} }, { isDefault:false });
    const doc = await InvoiceTemplate.findByIdAndUpdate(req.params.id, { isDefault:true }, { new:true });
    if (!doc) return res.status(404).json({ success:false, message:"Template not found." });
    res.json({ success:true, message:`"${doc.name}" set as default template.`, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// DELETE /api/invoice-templates/:id
router.delete("/:id", async (req, res) => {
  try {
    const doc = await InvoiceTemplate.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Template not found." });
    if (doc.isDefault) return res.status(400).json({ success:false, message:"Cannot delete the default template. Set another as default first." });
    doc.isDeleted = true; await doc.save();
    res.json({ success:true, message:"Template deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
