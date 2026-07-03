const mongoose = require("mongoose");

const emailLogSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: [
        "DAILY_REPORT",
        "WEEKLY_SCORE",
        "ATTENDANCE_CONFIRMATION",
        "TASK_ASSIGNED",
        "TASK_DEADLINE_REMINDER",
        "LEAVE_SUBMITTED",
        "LEAVE_REVIEWED",
        "TEST",
      ],
      required: true,
    },
    to:      { type: String, required: true },
    subject: { type: String, required: true },
    status:  { type: String, enum: ["SENT", "FAILED"], default: "SENT" },
    error:   { type: String, default: "" },
    triggeredBy: { type: String, default: "SYSTEM" }, // SYSTEM or userId
  },
  { timestamps: true }
);

emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ type: 1 });

module.exports = mongoose.model("EmailLog", emailLogSchema);
