const mongoose = require("mongoose");

const billingSchema = new mongoose.Schema(
  {
    clientId:  { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project" },
    billingType: {
      type: String,
      enum: ["One Time", "AMC", "Monthly", "Quarterly", "Half Yearly", "Yearly"],
      required: true,
    },
    billingPeriodStart: { type: Date },
    billingPeriodEnd:   { type: Date },
    amount:  { type: Number, required: true, min: 0 },
    status:  {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid", "Overdue"],
      default: "Pending",
    },
    notes:     { type: String, default: "", trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

billingSchema.index({ clientId: 1, status: 1 });
billingSchema.index({ projectId: 1 });

module.exports = mongoose.model("Billing", billingSchema);
