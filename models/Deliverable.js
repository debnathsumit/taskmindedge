const mongoose = require("mongoose");

const deliverableSchema = new mongoose.Schema({
  client:      { type: String, required: true, trim: true },
  project:     { type: String, required: true, trim: true },
  title:       { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, default: "", trim: true, maxlength: 1000 },
  point:       { type: Number, default: 0, min: 0 },
  dueDate:     { type: Date, default: null },
  status:      { type: String, enum: ["PENDING","WIP","APPROVALPENDING","COMPLETE"], default: "PENDING" },
  priority:    { type: String, enum: ["Low","Medium","High","Critical"], default: "Medium" },
  createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  isDeleted:   { type: Boolean, default: false },
}, { timestamps: true });

deliverableSchema.index({ client: 1, project: 1 });

module.exports = mongoose.model("Deliverable", deliverableSchema);
