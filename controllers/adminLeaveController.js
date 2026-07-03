const LeaveRequest = require("../models/LeaveRequest");
const User         = require("../models/User");
const { sendLeaveNotification } = require("../utils/emailService");

// @desc  Get all leave requests (with optional filters)
// @route GET /api/admin/leave
const getAllLeaves = async (req, res) => {
  try {
    const { userId, status, page = 1, limit = 50 } = req.query;
    const filter = { isDeleted: false };
    if (userId) filter.user   = userId;
    if (status) filter.status = status;

    const skip  = (parseInt(page) - 1) * parseInt(limit);
    const total = await LeaveRequest.countDocuments(filter);
    const data  = await LeaveRequest.find(filter)
      .populate("user",       "name mobile email")
      .populate("reviewedBy", "name")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    res.status(200).json({
      success: true, data,
      pagination: { total, page: parseInt(page), limit: parseInt(limit), totalPages: Math.ceil(total / parseInt(limit)) },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Approve a leave request
// @route PUT /api/admin/leave/:id/approve
const approveLeave = async (req, res) => {
  try {
    const leave = await LeaveRequest.findOne({ _id: req.params.id, isDeleted: false });
    if (!leave) return res.status(404).json({ success: false, message: "Leave request not found." });
    if (leave.status !== "PENDING")
      return res.status(400).json({ success: false, message: `Request is already ${leave.status.toLowerCase()}.` });

    leave.status     = "APPROVED";
    leave.adminNote  = req.body.adminNote || "";
    leave.reviewedBy = req.user._id;
    leave.reviewedAt = new Date();
    await leave.save();

    // ── Email user ────────────────────────────────────────────────
    try {
      const user = await User.findById(leave.user).select("name mobile email");
      if (user?.email) {
        await sendLeaveNotification(leave, user, [], "approved");
      }
    } catch (mailErr) { console.error("Leave approval email error:", mailErr.message); }

    const populated = await leave.populate("user reviewedBy");
    res.status(200).json({ success: true, message: "Leave approved.", data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Reject a leave request
// @route PUT /api/admin/leave/:id/reject
const rejectLeave = async (req, res) => {
  try {
    const leave = await LeaveRequest.findOne({ _id: req.params.id, isDeleted: false });
    if (!leave) return res.status(404).json({ success: false, message: "Leave request not found." });
    if (leave.status !== "PENDING")
      return res.status(400).json({ success: false, message: `Request is already ${leave.status.toLowerCase()}.` });

    leave.status     = "REJECTED";
    leave.adminNote  = req.body.adminNote || "";
    leave.reviewedBy = req.user._id;
    leave.reviewedAt = new Date();
    await leave.save();

    // ── Email user ────────────────────────────────────────────────
    try {
      const user = await User.findById(leave.user).select("name mobile email");
      if (user?.email) {
        await sendLeaveNotification(leave, user, [], "rejected");
      }
    } catch (mailErr) { console.error("Leave rejection email error:", mailErr.message); }

    res.status(200).json({ success: true, message: "Leave rejected." });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { getAllLeaves, approveLeave, rejectLeave };
