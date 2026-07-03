const Attendance = require("../models/Attendance");

// Strip time — return midnight UTC of a given date string or today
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

// @desc  Check In for today
// @route POST /api/attendance/checkin
// @access Private
const checkIn = async (req, res) => {
  try {
    const today = dateOnly();
    // Use client device time if provided (avoids server clock offset)
    const rawCT = req.body.clientTime;
    const now   = rawCT && !isNaN(new Date(rawCT)) ? new Date(rawCT) : new Date();

    // Check if already checked in today
    const existing = await Attendance.findOne({
      user: req.user._id,
      date: today,
      isDeleted: false,
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: existing.checkIn
          ? "You have already checked in today."
          : "Attendance record exists for today.",
      });
    }

    const record = await Attendance.create({
      user:    req.user._id,
      date:    today,
      checkIn: now,
      checkInLocation: {
        lat:     req.body.lat     || null,
        lng:     req.body.lng     || null,
        address: req.body.address || "",
      },
      note: req.body.note || "",
    });

    res.status(201).json({
      success: true,
      message: "Checked in successfully.",
      data: record,
    });
    // Emails after response — never block check-in
    try {
      const { sendAttendanceConfirmation, sendAttendanceAdminAlert } = require('../utils/emailService');
      const User = require('../models/User');
      const fullUser = await User.findById(req.user._id).select('name email mobile');
      if (fullUser) {
        sendAttendanceConfirmation(fullUser, record, 'checkin').catch(e => console.error('[EMAIL] Attendance confirmation failed:', e.message));
        sendAttendanceAdminAlert(fullUser, record, 'checkin').catch(e => console.error('[EMAIL] Admin alert failed:', e.message));
      }
    } catch(e) { console.error('[EMAIL] Attendance email error:', e.message); }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Check Out for today
// @route PUT /api/attendance/checkout
// @access Private
const checkOut = async (req, res) => {
  try {
    const today = dateOnly();
    // Use client device time if provided (avoids server clock offset)
    const rawCT = req.body.clientTime;
    const now   = rawCT && !isNaN(new Date(rawCT)) ? new Date(rawCT) : new Date();

    const record = await Attendance.findOne({
      user:      req.user._id,
      date:      today,
      isDeleted: false,
    });

    if (!record) {
      return res.status(400).json({
        success: false,
        message: "No check-in found for today. Please check in first.",
      });
    }

    if (record.checkOut) {
      return res.status(400).json({
        success: false,
        message: "You have already checked out today.",
      });
    }

    record.checkOut       = now;
    record.workingMinutes = Math.round((now - record.checkIn) / 60000);
    record.checkOutLocation = {
      lat:     req.body.lat     || null,
      lng:     req.body.lng     || null,
      address: req.body.address || "",
    };
    if (req.body.note) record.note = req.body.note;
    await record.save();

    res.status(200).json({
      success: true,
      message: "Checked out successfully.",
      data: record,
    });
    // Emails after response — never block check-out
    try {
      const { sendAttendanceConfirmation, sendAttendanceAdminAlert } = require('../utils/emailService');
      const User = require('../models/User');
      const fullUser = await User.findById(req.user._id).select('name email mobile');
      if (fullUser) {
        sendAttendanceConfirmation(fullUser, record, 'checkout').catch(e => console.error('[EMAIL] Attendance confirmation failed:', e.message));
        sendAttendanceAdminAlert(fullUser, record, 'checkout').catch(e => console.error('[EMAIL] Admin alert failed:', e.message));
      }
    } catch(e) { console.error('[EMAIL] Attendance email error:', e.message); }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Get today's status
// @route GET /api/attendance/today
// @access Private
const getToday = async (req, res) => {
  try {
    const today = dateOnly();
    const record = await Attendance.findOne({
      user:      req.user._id,
      date:      today,
      isDeleted: false,
    });
    res.status(200).json({ success: true, data: record || null });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc  Get own attendance by date range
// @route GET /api/attendance?from=&to=&page=&limit=
// @access Private
const getMyAttendance = async (req, res) => {
  try {
    const WorkEntry = require('../models/WorkEntry');
    const { from, to, page = 1, limit = 20 } = req.query;
    const filter = {
      user:      req.user._id,
      isDeleted: false,
      ...buildDateFilter(from, to),
    };

    const lKey = d => {
      const dt = d instanceof Date ? d : new Date(d);
      return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    };

    const skip  = (parseInt(page) - 1) * parseInt(limit);
    const total = await Attendance.countDocuments(filter);
    const data  = await Attendance.find(filter)
      .sort({ date: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    // Build date range from results to fetch work entries
    if (data.length) {
      const dates = data.map(a => new Date(a.checkIn || a.date));
      const minDate = new Date(Math.min(...dates)); minDate.setHours(0,0,0,0);
      const maxDate = new Date(Math.max(...dates)); maxDate.setHours(23,59,59,999);

      const workEntries = await WorkEntry.find({
        user: req.user._id, isDeleted: false,
        workDate: { $gte: minDate, $lte: maxDate }
      }).select('workDate timeTaken');

      const workMap = {};
      workEntries.forEach(e => {
        const dk = lKey(new Date(e.workDate));
        workMap[dk] = (workMap[dk] || 0) + (e.timeTaken || 0);
      });

      // Attach loggedWorkMins to each record
      data.forEach(a => {
        const dk = lKey(new Date(a.checkIn || a.date));
        a._doc.loggedWorkMins = workMap[dk] || 0;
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

module.exports = { checkIn, checkOut, getToday, getMyAttendance };
