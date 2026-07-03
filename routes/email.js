const express   = require("express");
const { protect, adminOnly } = require("../middleware/auth");
const EmailConfig = require("../models/EmailConfig");
const EmailLog    = require("../models/EmailLog");
const emailSvc    = require("../utils/emailService");
const crons       = require("../utils/cronJobs");

const router = express.Router();
router.use(protect, adminOnly);

// GET config
router.get("/email-config", async (req, res) => {
  try {
    const cfg = await emailSvc.getConfig();
    // Mask password
    const safe = cfg.toObject();
    if (safe.smtpPass) safe.smtpPass = "••••••••";
    res.status(200).json({ success: true, data: safe });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// PUT config
router.put("/email-config", async (req, res) => {
  try {
    let cfg = await EmailConfig.findOne();
    if (!cfg) cfg = new EmailConfig();

    const fields = [
      "smtpHost","smtpPort","smtpSecure","smtpUser","fromName","fromEmail",
      "adminReportEmails","dailyReportCron","weeklyReportCron",
      "enableDailyReport","enableWeeklyScore","enableAttendanceAlert",
      "enableTaskReminder","enableLeaveNotification","enableTaskAssigned",
      "enableDailyWorkSummary","enableDailyTaskSummary",
    ];
    fields.forEach(f => { if (req.body[f] !== undefined) cfg[f] = req.body[f]; });
    // Only update password if a real value is sent
    if (req.body.smtpPass && !req.body.smtpPass.includes("•")) cfg.smtpPass = req.body.smtpPass;
    cfg.updatedBy = req.user._id;
    await cfg.save();

    // Restart crons with new schedule
    await crons.startCronJobs();

    res.status(200).json({ success: true, message: "Email config saved and crons restarted." });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST test email
router.post("/email-test", async (req, res) => {
  try {
    const { to } = req.body;
    if (!to) return res.status(400).json({ success: false, message: "Recipient email required." });
    const result = await emailSvc.sendEmail({
      to, subject: "WorkLog — Test Email ✅",
      html: `<div style="font-family:Arial,sans-serif;padding:20px"><h2 style="color:#A13537">WorkLog</h2><p>Your SMTP configuration is working correctly! ✅</p><p style="color:#6B7280;font-size:13px">Sent from WorkLog Email Module</p></div>`,
      type: "TEST", triggeredBy: req.user._id.toString(),
    });
    if (result.ok) res.status(200).json({ success: true, message: `Test email sent to ${to}` });
    else res.status(500).json({ success: false, message: result.error });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST manual trigger (run immediately)
router.post("/email-trigger/:type", async (req, res) => {
  try {
    const { type } = req.params;
    if (type === "daily")        await crons.runDailyReport();
    else if (type === "weekly")  await crons.runWeeklyScoreReport();
    else if (type === "tasks")   await crons.runTaskDeadlineReminders();
    else if (type === "worksummary") await crons.runDailyWorkSummary();
    else if (type === "tasksummary") await crons.runDailyTaskSummary();
    else return res.status(400).json({ success: false, message: "Unknown trigger type." });
    res.status(200).json({ success: true, message: `${type} report triggered manually.` });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET email logs
router.get("/email-logs", async (req, res) => {
  try {
    const { type, status, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (type)   filter.type   = type;
    if (status) filter.status = status;
    const skip  = (parseInt(page)-1) * parseInt(limit);
    const total = await EmailLog.countDocuments(filter);
    const data  = await EmailLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit));
    res.status(200).json({ success:true, data, pagination:{ total, page:parseInt(page), limit:parseInt(limit), totalPages:Math.ceil(total/parseInt(limit)) } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
