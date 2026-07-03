const mongoose = require("mongoose");

const taskSchema = new mongoose.Schema(
  {
    taskNumber: {
      type: String,
      unique: true,
    },
    client: { type: String, required: [true, "Client is required"], trim: true },
    project: { type: String, required: [true, "Project is required"], trim: true },
    description: { type: String, required: [true, "Description is required"], trim: true },
    type: { type: String, enum: ["New", "Bugs", "Revision"], default: "New" },
    deadline: { type: Date, required: [true, "Deadline is required"] },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    assignedTo:  { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    assignDate:  { type: Date, default: Date.now, immutable: true },
    status:      { type: String, enum: ["PENDING","WIP","APPROVALPENDING","COMPLETE","APPROVED"], default: "PENDING" },
    statusNote:  { type: String, default: "", trim: true },
    completedAt: { type: Date, default: null },
    approvedAt:  { type: Date, default: null },
    approvedBy:  { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    points:      { type: Number, default: 10, min: 0 },
    expectedTime:{ type: Number, default: null, min: 1 },  // expected time in minutes (mandatory)
    parentTaskId:{ type: mongoose.Schema.Types.ObjectId, ref: "Task", default: null },
    deliverables:[ { type: mongoose.Schema.Types.ObjectId, ref: "Deliverable" } ],
    isDeleted:   { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Auto-generate taskNumber before save
taskSchema.pre("save", async function (next) {
  if (this.taskNumber) return next();
  const last = await this.constructor
    .findOne({}, { taskNumber: 1 })
    .sort({ createdAt: -1 });
  let num = 1;
  if (last && last.taskNumber) {
    const n = parseInt(last.taskNumber.replace(/\D/g, ""), 10);
    if (!isNaN(n)) num = n + 1;
  }
  this.taskNumber = "TASK" + String(num).padStart(4, "0");
  next();
});

taskSchema.index({ assignedTo: 1, status: 1 });
taskSchema.index({ assignedBy: 1, createdAt: -1 });
taskSchema.index({ taskNumber: 1 });

module.exports = mongoose.model("Task", taskSchema);
