const mongoose = require("mongoose");

const clientSchema = new mongoose.Schema(
  {
    name:            { type: String, required: true, trim: true },
    // ── Enhanced billing fields ──────────────────────────────────
    companyName:     { type: String, trim: true, default: "" },
    contactPerson:   { type: String, trim: true, default: "" },
    email:           { type: String, trim: true, default: "" },
    mobileNumber:    { type: String, trim: true, default: "" },
    alternateMobile: { type: String, trim: true, default: "" },
    gstNumber:       { type: String, trim: true, default: "" },
    panNumber:       { type: String, trim: true, default: "" },
    address:         { type: String, trim: true, default: "" },
    state:           { type: String, trim: true, default: "" },
    country:         { type: String, trim: true, default: "India" },
    pincode:         { type: String, trim: true, default: "" },
    // ── Existing fields ──────────────────────────────────────────
    isActive:  { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

clientSchema.index({ name: 1 });

module.exports = mongoose.model("Client", clientSchema);
