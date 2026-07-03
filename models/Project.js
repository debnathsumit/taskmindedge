const mongoose = require("mongoose");

const PROJECT_TYPES = [
  "Android App", "iOS App", "Website", "Web Application",
  "ERP", "CRM", "Ecommerce", "SaaS Platform", "Custom Software",
];

const projectSchema = new mongoose.Schema(
  {
    name:        { type: String, required: true, trim: true },
    client:      { type: String, required: true, trim: true },
    clientId:    { type: mongoose.Schema.Types.ObjectId, ref: "Client" },
    description: { type: String, trim: true, default: "" },
    // ── New field ────────────────────────────────────────────────
    projectType: { type: String, enum: PROJECT_TYPES, default: "" },
    // ── Existing enhanced fields ─────────────────────────────────
    workType:    { type: mongoose.Schema.Types.ObjectId, ref: "WorkType" },
    startDate:   { type: Date },
    endDate:     { type: Date },
    isArchived:  { type: Boolean, default: false },
    isActive:    { type: Boolean, default: true },
    isDeleted:   { type: Boolean, default: false },
    createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

projectSchema.index({ client: 1 });
projectSchema.index({ clientId: 1 });

module.exports = mongoose.model("Project", projectSchema);
module.exports.PROJECT_TYPES = PROJECT_TYPES;
