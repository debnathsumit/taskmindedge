const mongoose = require("mongoose");

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, unique: true, sparse: true },
    clientId:  { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project" },
    billingId: { type: mongoose.Schema.Types.ObjectId, ref: "Billing" },
    invoiceDate: { type: Date, default: Date.now },
    dueDate:     { type: Date },
    amount:      { type: Number, required: true, min: 0 },
    taxAmount:   { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    invoiceStatus: {
      type: String,
      enum: ["Draft", "Generated", "Sent", "Paid", "Cancelled"],
      default: "Draft",
    },
    invoiceTemplateId: { type: mongoose.Schema.Types.ObjectId, ref: "InvoiceTemplate" },
    notes:      { type: String, default: "", trim: true },
    paidAmount: { type: Number, default: 0 },
    createdBy:  { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    isDeleted:  { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Auto-generate invoice number before saving
invoiceSchema.pre("save", async function (next) {
  if (this.invoiceNumber) return next();
  const year = new Date().getFullYear();
  const last = await this.constructor
    .findOne({ invoiceNumber: new RegExp(`^INV-${year}-`) }, { invoiceNumber: 1 })
    .sort({ createdAt: -1 });
  let num = 1;
  if (last?.invoiceNumber) {
    const parts = last.invoiceNumber.split("-");
    const n = parseInt(parts[2]);
    if (!isNaN(n)) num = n + 1;
  }
  this.invoiceNumber = `INV-${year}-${String(num).padStart(5, "0")}`;
  next();
});

// Outstanding amount virtual
invoiceSchema.virtual("outstandingAmount").get(function () {
  return Math.max(0, this.totalAmount - (this.paidAmount || 0));
});

invoiceSchema.set("toJSON", { virtuals: true });

invoiceSchema.index({ clientId: 1, invoiceStatus: 1 });
invoiceSchema.index({ invoiceNumber: 1 });
invoiceSchema.index({ dueDate: 1 });

module.exports = mongoose.model("Invoice", invoiceSchema);
