const mongoose = require("mongoose");

const monthlyBonusSchema = new mongoose.Schema(
  {
    user:      { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    month:     { type: String, required: true }, // "YYYY-MM"
    points:    { type: Number, default: 0, min: -50, max: 10 },
    remark:    { type: String, default: "", trim: true, maxlength: 300 },
    grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

monthlyBonusSchema.index({ user: 1, month: 1 }, { unique: true });

module.exports = mongoose.model("MonthlyBonus", monthlyBonusSchema);
