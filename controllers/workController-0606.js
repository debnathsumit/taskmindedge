const { validationResult } = require("express-validator");
const WorkEntry  = require("../models/WorkEntry");
const Task       = require("../models/Task");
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

const Deliverable = require("../models/Deliverable");

// Sync task status when a linked work entry changes
const syncTaskStatus = async (taskId, newWorkStatus) => {
  if (!taskId) return;
  const task = await Task.findById(taskId).populate("deliverables");
  if (!task || task.isDeleted) return;

  const statusOrder = { PENDING:0, WIP:1, APPROVALPENDING:2, COMPLETE:3 };

  // Task status = highest status among all its work entries
  const entries = await WorkEntry.find({ task: taskId, isDeleted: false });
  if (!entries.length) return;

  let maxStatus = "PENDING";
  entries.forEach(e => {
    if ((statusOrder[e.status] || 0) > (statusOrder[maxStatus] || 0)) {
      maxStatus = e.status;
    }
  });

  const prevStatus = task.status;
  task.status = maxStatus;
  if (maxStatus === "COMPLETE" && !task.completedAt) {
    task.completedAt = new Date();
  } else if (maxStatus !== "COMPLETE") {
    task.completedAt = null;
  }
  await task.save();

  // Cascade to linked deliverables — only escalate, never downgrade
  if (task.deliverables && task.deliverables.length && maxStatus !== prevStatus) {
    await Promise.all(task.deliverables.map(async (dlId) => {
      const dl = await Deliverable.findOne({ _id: dlId, isDeleted: false });
      if (!dl) return;
      // Only update if new task status is "higher" than current deliverable status
      if ((statusOrder[maxStatus] || 0) > (statusOrder[dl.status] || 0)) {
        dl.status = maxStatus;
        await dl.save();
      }
    }));
  }
};

// @desc    Suggestions (kept for fallback)
const getSuggestions = async (req, res) => {
  try {
    const { type, q } = req.query;
    if (!type || !q || q.length < 1) return res.status(200).json({ success: true, data: [] });
    const field   = type === "project" ? "project" : "client";
    const results = await WorkEntry.distinct(field, { [field]: new RegExp(q, "i"), isDeleted: false });
    res.status(200).json({ success: true, data: results.sort() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
// @route   POST /api/work
// @access  Private
const addWorkEntry = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { workDate, client, project, description, type, status, timeTaken, taskId } = req.body;

    // ── timeTaken is mandatory ────────────────────────────────────
    if (!timeTaken || parseInt(timeTaken) <= 0) {
      return res.status(400).json({ success: false, message: "Time Taken (mins) is required and must be greater than 0." });
    }

    // ── Helper: format date for error messages ────────────────────
    const fmtD = d => new Date(d).toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric" });

    // ── Rule 2: workDate must be today or yesterday only ──────────
    if (workDate) {
      const today     = new Date(); today.setHours(23, 59, 59, 999);
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1); yesterday.setHours(0, 0, 0, 0);
      const wd        = new Date(workDate); wd.setHours(0, 0, 0, 0);
      if (wd < yesterday) {
        return res.status(400).json({ success: false, message: `Work date must be today or yesterday. Cannot log work for ${fmtD(wd)}.` });
      }
      if (wd > today) {
        return res.status(400).json({ success: false, message: `Work date cannot be in the future.` });
      }
    }

    // ── If linked to a task — validate task assign date (Rule 1) ──
    let linkedClient  = client;
    let linkedProject = project;
    let linkedTask    = null;

    if (taskId) {
      const task = await Task.findOne({ _id: taskId, isDeleted: false });
      if (!task) return res.status(404).json({ success: false, message: "Linked task not found." });
      linkedClient  = task.client;
      linkedProject = task.project;
      linkedTask    = task._id;

      // Rule 1: workDate >= task assign date
      if (workDate) {
        const wd       = new Date(workDate); wd.setHours(0, 0, 0, 0);
        const assignDt = new Date(task.assignDate || task.createdAt); assignDt.setHours(0, 0, 0, 0);
        if (wd < assignDt) {
          return res.status(400).json({
            success: false,
            message: `Work date cannot be before the task assign date (${fmtD(assignDt)}).`,
          });
        }
      }
    }

    // ── Rule 3: Check-in required for the work date ───────────────
    if (workDate) {
      const Attendance = require("../models/Attendance");
      const workDay    = new Date(workDate); workDay.setHours(0, 0, 0, 0);
      const workDayEnd = new Date(workDate); workDayEnd.setHours(23, 59, 59, 999);
      const attendance = await Attendance.findOne({
        user:      req.user._id,
        date:      { $gte: workDay, $lte: workDayEnd },
        checkIn:   { $exists: true, $ne: null },
        isDeleted: false,
      });
      if (!attendance) {
        return res.status(400).json({
          success: false,
          message: `No check-in found for ${fmtD(workDay)}. Please check in before logging work for that day.`,
        });
      }
    }

    const entry = await WorkEntry.create({
      user:      req.user._id,
      workDate:  workDate ? new Date(workDate) : new Date(),
      client:    linkedClient,
      project:   linkedProject,
      description,
      type,
      status:    status || "PENDING",
      timeTaken: timeTaken ? parseInt(timeTaken) : null,
      addedOn:   new Date(),
      task:      linkedTask,
    });

    // Sync task status if linked
    if (linkedTask) await syncTaskStatus(linkedTask, status);

    res.status(201).json({ success: true, message: "Work entry added successfully.", data: entry });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update a work entry
// @route   PUT /api/work/:id
// @access  Private
const updateWorkEntry = async (req, res) => {
  try {
    const entry = await WorkEntry.findOne({
      _id: req.params.id,
      user: req.user._id,
      isDeleted: false,
    });

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Work entry not found.",
      });
    }

    const allowedFields = ["workDate", "client", "project", "description", "type", "status", "timeTaken"];

    // ── All 3 validation rules when workDate changes ──────────────
    const fmtD2 = d => new Date(d).toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric" });
    if (req.body.workDate) {
      const wd        = new Date(req.body.workDate); wd.setHours(0, 0, 0, 0);
      const today     = new Date(); today.setHours(23, 59, 59, 999);
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1); yesterday.setHours(0, 0, 0, 0);

      // Rule 2: today or yesterday only
      if (wd < yesterday)
        return res.status(400).json({ success:false, message:`Work date must be today or yesterday. Cannot log work for ${fmtD2(wd)}.` });
      if (wd > today)
        return res.status(400).json({ success:false, message:`Work date cannot be in the future.` });

      // Rule 1: workDate >= task assign date
      if (entry.task) {
        const linkedTask = await Task.findById(entry.task).select("assignDate createdAt");
        if (linkedTask) {
          const assignDt = new Date(linkedTask.assignDate || linkedTask.createdAt); assignDt.setHours(0, 0, 0, 0);
          if (wd < assignDt)
            return res.status(400).json({ success:false, message:`Work date cannot be before the task assign date (${fmtD2(assignDt)}).` });
        }
      }

      // Rule 3: check-in required
      const Attendance = require("../models/Attendance");
      const wdEnd = new Date(req.body.workDate); wdEnd.setHours(23, 59, 59, 999);
      const att = await Attendance.findOne({ user:req.user._id, date:{ $gte:wd, $lte:wdEnd }, checkIn:{ $exists:true, $ne:null }, isDeleted:false });
      if (!att)
        return res.status(400).json({ success:false, message:`No check-in found for ${fmtD2(wd)}. Cannot log work without a check-in for that day.` });
    }


    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        entry[field] = field === "workDate" ? new Date(req.body[field]) : req.body[field];
      }
    });

    await entry.save();

    // Sync linked task status
    if (entry.task) await syncTaskStatus(entry.task, entry.status);

    res.status(200).json({
      success: true,
      message: "Work entry updated successfully.",
      data: entry,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Soft delete a work entry
// @route   DELETE /api/work/:id
// @access  Private
const softDeleteWorkEntry = async (req, res) => {
  try {
    const entry = await WorkEntry.findOne({
      _id: req.params.id,
      user: req.user._id,
      isDeleted: false,
    });

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Work entry not found.",
      });
    }

    entry.isDeleted = true;
    entry.deletedAt = new Date();
    await entry.save();

    res.status(200).json({
      success: true,
      message: "Work entry deleted successfully.",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get own work entries by date range
// @route   GET /api/work?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=20
// @access  Private
const getMyWorkEntries = async (req, res) => {
  try {
    const { from, to, page = 1, limit = 20, status, client, project, taskNumber } = req.query;

    const filter = {
      user: req.user._id,
      isDeleted: false,
      ...buildDateFilter(from, to),
    };
    if (status)  filter.status  = status;
    if (client)  filter.client  = new RegExp('^' + client.trim() + '$', 'i');
    if (project) filter.project = new RegExp('^' + project.trim() + '$', 'i');
    if (taskNumber) {
      // Find task by taskNumber and filter work entries for that task
      const Task = require('../models/Task');
      const task = await Task.findOne({ taskNumber: new RegExp(taskNumber.trim(), 'i'), isDeleted: false });
      filter.task = task ? task._id : null; // null returns no results if task not found
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const total = await WorkEntry.countDocuments(filter);
    const entries = await WorkEntry.find(filter)
      .sort({ workDate: -1, addedOn: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    res.status(200).json({
      success: true,
      data: entries,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Export own work entries to Excel
// @route   GET /api/work/export?from=YYYY-MM-DD&to=YYYY-MM-DD
// @access  Private
const exportMyWorkEntries = async (req, res) => {
  try {
    const { from, to, status, client, project } = req.query;

    const filter = {
      user: req.user._id,
      isDeleted: false,
      ...buildDateFilter(from, to),
    };
    if (status)  filter.status  = status;
    if (client)  filter.client  = new RegExp(client.trim(),  'i');
    if (project) filter.project = new RegExp(project.trim(), 'i');

    const entries = await WorkEntry.find(filter)
      .populate("user", "name mobile")
      .sort({ workDate: -1 });

    if (entries.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No work entries found for the selected date range.",
      });
    }

    await exportToExcel(res, entries, `My_Work_${Date.now()}.xlsx`);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getSuggestions,
  addWorkEntry,
  updateWorkEntry,
  softDeleteWorkEntry,
  getMyWorkEntries,
  exportMyWorkEntries,
};
