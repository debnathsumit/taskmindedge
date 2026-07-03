const Attendance = require("../models/Attendance");

const dateOnly = (d) => {
  const dt = d ? new Date(d) : new Date();
  dt.setHours(0, 0, 0, 0);
  return dt;
};

const buildDateFilter = (from, to) => {
  const f = {};
  if (from || to) {
    f.date = {};
    if (from) f.date.$gte = dateOnly(from);
    if (to) {
      const t = dateOnly(to);
      t.setHours(23, 59, 59, 999);
      f.date.$lte = t;
    }
  }
  return f;
};

// @desc  Get any user's attendance (with filters)
// @route GET /api/admin/attendance?userId=&from=&to=&page=&limit=
// @access Admin
const getAttendance = async (req, res) => {
  try {
    const WorkEntry = require('../models/WorkEntry');
    const { userId, from, to, page = 1, limit = 50 } = req.query;
    const filter = { isDeleted: false, ...buildDateFilter(from, to) };
    if (userId) filter.user = userId;

    const lKey = d => {
      const dt = d instanceof Date ? d : new Date(d);
      return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    };

    const skip  = (parseInt(page) - 1) * parseInt(limit);
    const total = await Attendance.countDocuments(filter);
    const data  = await Attendance.find(filter)
      .populate('user', 'name mobile role')
      .sort({ date: -1, 'user.name': 1 })
      .skip(skip)
      .limit(parseInt(limit));

    if (data.length) {
      const dates   = data.map(a => new Date(a.checkIn || a.date));
      const minDate = new Date(Math.min(...dates)); minDate.setHours(0,0,0,0);
      const maxDate = new Date(Math.max(...dates)); maxDate.setHours(23,59,59,999);
      const userIds = [...new Set(data.map(a => a.user?._id?.toString()).filter(Boolean))];

      const workEntries = await WorkEntry.find({
        user: { $in: userIds }, isDeleted: false,
        workDate: { $gte: minDate, $lte: maxDate }
      }).select('workDate timeTaken user');

      const workMap = {};
      workEntries.forEach(e => {
        const key = `${e.user?.toString()}_${lKey(new Date(e.workDate))}`;
        workMap[key] = (workMap[key] || 0) + (e.timeTaken || 0);
      });

      data.forEach(a => {
        const dk  = lKey(new Date(a.checkIn || a.date));
        const uid = a.user?._id?.toString();
        a._doc.loggedWorkMins = workMap[`${uid}_${dk}`] || 0;
      });
    }

    res.status(200).json({
      success: true,
      data,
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

// @desc  Edit an attendance record (admin only)
// @route PUT /api/admin/attendance/:id
// @access Admin
const editAttendance = async (req, res) => {
  try {
    const record = await Attendance.findOne({ _id: req.params.id, isDeleted: false });
    if (!record) {
      return res.status(404).json({ success: false, message: "Record not found." });
    }

    const { date, checkIn, checkOut, note } = req.body;

    if (date)     record.date    = dateOnly(date);
    if (checkIn)  record.checkIn = new Date(checkIn);
    if (note !== undefined) record.note = note;

    if (checkOut) {
      record.checkOut       = new Date(checkOut);
      record.workingMinutes = record.checkIn
        ? Math.round((record.checkOut - record.checkIn) / 60000)
        : null;
    }

    // Recalculate if both times present
    if (record.checkIn && record.checkOut) {
      record.workingMinutes = Math.round((record.checkOut - record.checkIn) / 60000);
    }

    await record.save();
    const populated = await record.populate("user", "name mobile");

    res.status(200).json({
      success: true,
      message: "Attendance updated.",
      data: populated,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Soft delete an attendance record (admin only)
// @route DELETE /api/admin/attendance/:id
// @access Admin
const deleteAttendance = async (req, res) => {
  try {
    const record = await Attendance.findOne({ _id: req.params.id, isDeleted: false });
    if (!record) {
      return res.status(404).json({ success: false, message: "Record not found." });
    }

    record.isDeleted = true;
    record.deletedAt = new Date();
    await record.save();

    res.status(200).json({ success: true, message: "Attendance record deleted." });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Admin manually create attendance for any user
// @route POST /api/admin/attendance
// @access Admin
const createAttendance = async (req, res) => {
  try {
    const { userId, date, checkIn, checkOut, note } = req.body;
    if (!userId || !date || !checkIn) {
      return res.status(400).json({ success: false, message: "userId, date and checkIn are required." });
    }

    const day = dateOnly(date);
    const existing = await Attendance.findOne({ user: userId, date: day, isDeleted: false });
    if (existing) {
      return res.status(409).json({ success: false, message: "Attendance already exists for this user on this date." });
    }

    const ci = new Date(checkIn);
    const co = checkOut ? new Date(checkOut) : null;
    const wm = (ci && co) ? Math.round((co - ci) / 60000) : null;

    const record = await Attendance.create({
      user: userId, date: day, checkIn: ci,
      checkOut: co, workingMinutes: wm, note: note || "",
    });

    const populated = await record.populate("user", "name mobile");
    res.status(201).json({ success: true, message: "Attendance created.", data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { getAttendance, editAttendance, deleteAttendance, createAttendance };
