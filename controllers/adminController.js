const { validationResult } = require("express-validator");
const User = require("../models/User");
const WorkEntry = require("../models/WorkEntry");
const { exportToExcel } = require("../utils/excelExport");

// Helper: build date-range filter
const buildDateFilter = (from, to) => {
  const filter = {};
  if (from || to) {
    filter.workDate = {};
    if (from) filter.workDate.$gte = new Date(from);
    if (to) {
      const toDate = new Date(to);
      toDate.setHours(23, 59, 59, 999);
      filter.workDate.$lte = toDate;
    }
  }
  return filter;
};

// @desc    Create a new user
// @route   POST /api/admin/users
// @access  Admin
const createUser = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { name, mobile, password, role, email } = req.body;

    const existingUser = await User.findOne({ mobile });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "A user with this mobile number already exists.",
      });
    }

    const user = await User.create({
      name,
      mobile,
      password,
      email: email || "",
      role: role || "user",
      createdBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: "User created successfully.",
      data: {
        id: user._id,
        name: user.name,
        mobile: user.mobile,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all users
// @route   GET /api/admin/users
// @access  Admin
const getAllUsers = async (req, res) => {
  try {
    const users = await User.find()
      .select("-password")
      .populate("createdBy", "name mobile")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      total: users.length,
      data: users,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Toggle user active status
// @route   PUT /api/admin/users/:id/toggle-status
// @access  Admin
// @desc    Update user details (admin)
// @route   PUT /api/admin/users/:id
// @access  Admin
const updateUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    const { name, mobile, email, role, monthlySalary, salaryFactor, workingHours } = req.body;
    if (name)   user.name   = name.trim();
    if (mobile) user.mobile = mobile.trim();
    if (email !== undefined) user.email = email.trim().toLowerCase();
    if (role && ["user","admin"].includes(role)) user.role = role;
    if (monthlySalary != null) user.monthlySalary = parseFloat(monthlySalary) || 0;
    if (salaryFactor   != null) user.salaryFactor   = parseFloat(salaryFactor)   || 1;
    if (workingHours   != null) user.workingHours   = parseFloat(workingHours)   || 176;
    await user.save();
    res.status(200).json({ success: true, message: "User updated.", data: { id:user._id, name:user.name, mobile:user.mobile, email:user.email, role:user.role, monthlySalary:user.monthlySalary, salaryFactor:user.salaryFactor||1, workingHours:user.workingHours||176 } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

const toggleUserStatus = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    if (user._id.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account.",
      });
    }

    user.isActive = !user.isActive;
    await user.save();

    res.status(200).json({
      success: true,
      message: `User ${user.isActive ? "activated" : "deactivated"} successfully.`,
      data: { id: user._id, name: user.name, isActive: user.isActive },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reset a user's password (admin)
// @route   PUT /api/admin/users/:id/reset-password
// @access  Admin
const resetUserPassword = async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 4) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 4 characters.",
      });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found." });
    }

    user.password = newPassword;
    await user.save();

    res.status(200).json({
      success: true,
      message: `Password reset for ${user.name} successfully.`,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    View any user's work entries by date range
// @route   GET /api/admin/work?userId=&from=&to=&page=1&limit=20
// @access  Admin
const getUserWorkEntries = async (req, res) => {
  try {
    const { userId, from, to, status, client, project, taskNumber, page = 1, limit = 50 } = req.query;

    const filter = {
      isDeleted: false,
      ...buildDateFilter(from, to),
    };

    if (userId)     filter.user    = userId;
    if (status)     filter.status  = status;
    if (client)     filter.client  = new RegExp(client, 'i');
    if (project)    filter.project = new RegExp(project, 'i');
    if (taskNumber) {
      // Look up task by taskNumber and filter by task ID
      const Task = require("../models/Task");
      const task = await Task.findOne({ taskNumber: taskNumber.toUpperCase() });
      if (task) filter.task = task._id;
      else { filter.task = null; } // no match → return empty
    }

    const skip  = (parseInt(page) - 1) * parseInt(limit);
    const total = await WorkEntry.countDocuments(filter);
    const entries = await WorkEntry.find(filter)
      .populate("user", "name mobile role")
      .populate("task", "taskNumber")
      .sort({ workDate: -1, addedOn: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    res.status(200).json({
      success: true,
      data: entries,
      pagination: {
        total,
        page:       parseInt(page),
        limit:      parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Export any user's work entries to Excel
// @route   GET /api/admin/work/export?userId=&from=&to=
// @access  Admin
const exportUserWorkEntries = async (req, res) => {
  try {
    const { userId, from, to } = req.query;

    const filter = {
      isDeleted: false,
      ...buildDateFilter(from, to),
    };

    if (userId) filter.user = userId;

    const entries = await WorkEntry.find(filter)
      .populate("user", "name mobile")
      .sort({ workDate: -1 });

    if (entries.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No work entries found for the selected filters.",
      });
    }

    await exportToExcel(res, entries, `Work_Report_${Date.now()}.xlsx`);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get work summary stats (admin dashboard)
// @route   GET /api/admin/stats?from=&to=
// @access  Admin
const getWorkStats = async (req, res) => {
  try {
    const { from, to } = req.query;
    const dateFilter = buildDateFilter(from, to);

    const baseFilter = { isDeleted: false, ...dateFilter };

    const [totalEntries, byStatus, byType, byUser] = await Promise.all([
      WorkEntry.countDocuments(baseFilter),

      WorkEntry.aggregate([
        { $match: baseFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      WorkEntry.aggregate([
        { $match: baseFilter },
        { $group: { _id: "$type", count: { $sum: 1 } } },
      ]),

      WorkEntry.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: "$user",
            count: { $sum: 1 },
            totalMins: { $sum: { $ifNull: ["$timeTaken", 0] } },
          },
        },
        {
          $lookup: {
            from: "users",
            localField: "_id",
            foreignField: "_id",
            as: "userInfo",
          },
        },
        { $unwind: "$userInfo" },
        {
          $project: {
            name: "$userInfo.name",
            mobile: "$userInfo.mobile",
            count: 1,
            totalMins: 1,
          },
        },
        { $sort: { totalMins: -1 } },
      ]),
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalEntries,
        byStatus,
        byType,
        byUser,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createUser,
  updateUser,
  getAllUsers,
  toggleUserStatus,
  resetUserPassword,
  getUserWorkEntries,
  exportUserWorkEntries,
  getWorkStats,
};
