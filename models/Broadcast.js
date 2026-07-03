const mongoose = require("mongoose");

const broadcastSchema = new mongoose.Schema(
  {
    title:     { type: String, required: true, trim: true, maxlength: 100 },
    message:   { type: String, required: true, trim: true, maxlength: 1000 },
    type:      { type: String, enum: ["info","success","warning","urgent"], default: "info" },
    isActive:  { type: Boolean, default: true },
    expiresAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

broadcastSchema.index({ isActive: 1, createdAt: -1 });

module.exports = mongoose.model("Broadcast", broadcastSchema);
