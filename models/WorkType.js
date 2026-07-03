const mongoose = require("mongoose");

const workTypeSchema = new mongoose.Schema({
  name:      { type: String, required: true, trim: true, unique: true },
  isActive:  { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

module.exports = mongoose.model("WorkType", workTypeSchema);
