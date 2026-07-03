const mongoose = require("mongoose");

const projectSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  client:      { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true },
  code:        { type: String, trim: true, default: "" },
  description: { type: String, trim: true, default: "" },
  workType:    { type: mongoose.Schema.Types.ObjectId, ref: "WorkType", default: null },
  startDate:   { type: Date, default: null },
  endDate:     { type: Date, default: null },
  isArchived:  { type: Boolean, default: false },
  isActive:    { type: Boolean, default: true },
  createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

projectSchema.index({ name: 1, client: 1 }, { unique: true });

module.exports = mongoose.model("Project", projectSchema);
