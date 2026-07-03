const mongoose = require("mongoose");

const emailConfigSchema = new mongoose.Schema(
  {
    // SMTP Settings
    smtpHost:    { type: String, default: "" },
    smtpPort:    { type: Number, default: 587 },
    smtpSecure:  { type: Boolean, default: false },
    smtpUser:    { type: String, default: "" },
    smtpPass:    { type: String, default: "" },
    fromName:    { type: String, default: "WorkLog System" },
    fromEmail:   { type: String, default: "" },

    // Recipients for scheduled reports
    adminReportEmails: [{ type: String }], // daily work + attendance summary

    // Schedule config (cron expressions)
    dailyReportCron:  { type: String, default: "0 20 * * 1-6" }, // 8pm Mon-Sat
    weeklyReportCron: { type: String, default: "0 9 * * 1" },    // 9am Monday

    // Toggles
    enableDailyReport:       { type: Boolean, default: true },
    enableWeeklyScore:       { type: Boolean, default: true },
    enableAttendanceAlert:   { type: Boolean, default: true },
    enableTaskReminder:      { type: Boolean, default: true },
    enableDailyWorkSummary:  { type: Boolean, default: false },
    enableDailyTaskSummary:  { type: Boolean, default: false },
    enableLeaveNotification: { type: Boolean, default: true },
    enableTaskAssigned:      { type: Boolean, default: true },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("EmailConfig", emailConfigSchema);
