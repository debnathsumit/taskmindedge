const mongoose = require("mongoose");

const attachmentSchema = new mongoose.Schema({
  publicId:   { type: String, required: true },   // Cloudinary public_id
  url:        { type: String, required: true },   // Cloudinary secure_url
  name:       { type: String, required: true },   // original filename
  mimeType:   { type: String, default: "" },
  size:       { type: Number, default: 0 },       // bytes
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: true });

const workEntrySchema = new mongoose.Schema(
  {
    user:        { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    workDate:    { type: Date, required: true, default: () => new Date().setHours(0,0,0,0) },
    client:      { type: String, required: true, trim: true },
    project:     { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    type:        { type: String, enum: ["Bugs","New","Revision"], required: true },
    task:        { type: mongoose.Schema.Types.ObjectId, ref: "Task", default: null },
    timeTaken:   { type: Number, min: 1, default: null },
    status:      { type: String, enum: ["PENDING","WIP","APPROVALPENDING","COMPLETE"], default: "PENDING" },
    attachments: { type: [attachmentSchema], default: [] },
    addedOn:     { type: Date, default: Date.now, immutable: true },
    isDeleted:   { type: Boolean, default: false },
    deletedAt:   { type: Date, default: null },
  },
  { timestamps: true }
);

workEntrySchema.index({ user: 1, workDate: -1 });
workEntrySchema.index({ workDate: -1 });

module.exports = mongoose.model("WorkEntry", workEntrySchema);
