const { validationResult } = require("express-validator");
const LeaveRequest = require("../models/LeaveRequest");
const { sendLeaveNotification, getConfig } = require("../utils/emailService");

// Calculate working days between two dates (inclusive, Mon–Sat)
const calcDays = (from, to) => {
  let count = 0;
  const cur = new Date(from);
  const end = new Date(to);
  while (cur <= end) {
    const dow = cur.getDay();
    if (dow !== 0) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
};

// @desc  Submit a leave request
// @route POST /api/leave
const requestLeave = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });

    const { fromDate, toDate, leaveType, reason, isHalfDay } = req.body;
    const from = new Date(fromDate);
    const to   = new Date(toDate);

    if (to < from)
      return res.status(400).json({ success: false, message: "To date cannot be before from date." });
    if (isHalfDay && fromDate !== toDate)
      return res.status(400).json({ success: false, message: "Half day leave must be a single day." });

    const totalDays = isHalfDay ? 0.5 : calcDays(from, to);

    const leave = await LeaveRequest.create({
      user:      req.user._id,
      fromDate:  from,
      toDate:    to,
      totalDays,
      isHalfDay: !!isHalfDay,
      leaveType,
      reason,
    });

    // ── Email admin(s) ────────────────────────────────────────────
    try {
      const cfg = await getConfig();
      const adminEmails = (cfg.adminReportEmails || []).filter(e => e && e.includes("@"));
      if (adminEmails.length) {
        await sendLeaveNotification(leave, req.user, adminEmails, "submitted");
      }
    } catch (mailErr) { console.error("Leave email error:", mailErr.message); }

    res.status(201).json({ success: true, message: "Leave request submitted.", data: leave });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Get own leave requests
// @route GET /api/leave
const getMyLeaves = async (req, res) => {
  try {
    const leaves = await LeaveRequest.find({ user: req.user._id, isDeleted: false })
      .populate("reviewedBy", "name")
      .sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: leaves });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Cancel own PENDING leave request
// @route DELETE /api/leave/:id
const cancelLeave = async (req, res) => {
  try {
    const leave = await LeaveRequest.findOne({ _id: req.params.id, user: req.user._id, isDeleted: false });
    if (!leave) return res.status(404).json({ success: false, message: "Leave request not found." });
    if (leave.status !== "PENDING")
      return res.status(400).json({ success: false, message: "Only pending requests can be cancelled." });
    leave.isDeleted = true;
    await leave.save();
    res.status(200).json({ success: true, message: "Leave request cancelled." });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { requestLeave, getMyLeaves, cancelLeave };
