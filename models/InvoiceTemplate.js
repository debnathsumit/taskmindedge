const mongoose = require("mongoose");

const invoiceTemplateSchema = new mongoose.Schema(
  {
    name:      { type: String, required: true, trim: true },
    isDefault: { type: Boolean, default: false },
    // ── Company branding ─────────────────────────────────────────
    companyName:    { type: String, trim: true, default: "" },
    companyAddress: { type: String, trim: true, default: "" },
    companyPhone:   { type: String, trim: true, default: "" },
    companyEmail:   { type: String, trim: true, default: "" },
    companyWebsite: { type: String, trim: true, default: "" },
    gstNumber:      { type: String, trim: true, default: "" },
    panNumber:      { type: String, trim: true, default: "" },
    logoUrl:        { type: String, default: "" },
    // ── Customization ────────────────────────────────────────────
    primaryColor:   { type: String, default: "#B22222" },
    accentColor:    { type: String, default: "#8B0000" },
    fontFamily:     { type: String, default: "Helvetica" },
    fontSize:       { type: Number, default: 10 },
    // ── Sections ─────────────────────────────────────────────────
    headerText:      { type: String, default: "INVOICE" },
    footerText:      { type: String, default: "" },
    termsConditions: { type: String, default: "Payment is due within 30 days of invoice date.\nPlease make payment via bank transfer or UPI.\nLate payments may attract interest charges." },
    signatureText:   { type: String, default: "Authorized Signatory" },
    bankDetails:     { type: String, default: "" },
    sacCode:         { type: String, default: "998314" },  // HSN/SAC code
    // ── Show/hide sections ───────────────────────────────────────
    showLogo:        { type: Boolean, default: true },
    showTax:         { type: Boolean, default: true },
    showBankDetails: { type: Boolean, default: true },
    showSignature:   { type: Boolean, default: true },
    showTerms:       { type: Boolean, default: true },
    // ── Meta ─────────────────────────────────────────────────────
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

module.exports = mongoose.model("InvoiceTemplate", invoiceTemplateSchema);
