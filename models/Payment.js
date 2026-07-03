const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice", required: true },
    billingId: { type: mongoose.Schema.Types.ObjectId, ref: "Billing" },
    paymentDate:   { type: Date, default: Date.now, required: true },
    amountReceived: { type: Number, required: true, min: 0.01 },
    paymentMode: {
      type: String,
      enum: ["Cash", "Bank Transfer", "UPI", "Cheque", "Credit Card", "Other"],
      required: true,
    },
    transactionReference: { type: String, trim: true, default: "" },
    remarks:   { type: String, trim: true, default: "" },
    enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

paymentSchema.index({ invoiceId: 1 });
paymentSchema.index({ paymentDate: -1 });

module.exports = mongoose.model("Payment", paymentSchema);
