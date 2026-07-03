const express = require("express");
const { body } = require("express-validator");
const {
  createUser,
  updateUser,
  getAllUsers,
  toggleUserStatus,
  resetUserPassword,
  getUserWorkEntries,
  exportUserWorkEntries,
  getWorkStats,
} = require("../controllers/adminController");
const { protect, adminOnly } = require("../middleware/auth");

const router = express.Router();

// All admin routes require auth + admin role
router.use(protect, adminOnly);
// ── User management ──────────────────────────────────────────────
// GET  /api/admin/users
router.get("/users", getAllUsers);

// POST /api/admin/users
router.post(
  "/users",
  [
    body("name").trim().notEmpty().withMessage("Name is required."),
    body("mobile")
      .trim()
      .isLength({ min: 10, max: 10 })
      .withMessage("Mobile must be 10 digits.")
      .isNumeric()
      .withMessage("Mobile must contain only digits."),
    body("password")
      .isLength({ min: 4 })
      .withMessage("Password must be at least 4 characters."),
    body("role")
      .optional()
      .isIn(["user", "admin"])
      .withMessage("Role must be 'user' or 'admin'."),
  ],
  createUser
);

// PUT /api/admin/users/:id — update user details
router.put("/users/:id", updateUser);

// PUT /api/admin/users/:id/toggle-status
router.put("/users/:id/toggle-status", toggleUserStatus);

// PUT /api/admin/users/:id/reset-password
router.put("/users/:id/reset-password", resetUserPassword);

// ── Work entries ─────────────────────────────────────────────────
// GET /api/admin/work?userId=&from=&to=&page=&limit=
router.get("/work", getUserWorkEntries);

// GET /api/admin/work/export?userId=&from=&to=
router.get("/work/export", exportUserWorkEntries);

// GET /api/admin/stats?from=&to=
router.get("/stats", getWorkStats);

const {
  getAttendance, editAttendance, deleteAttendance, createAttendance,
} = require("../controllers/adminAttendanceController");

// ── Attendance (admin) ────────────────────────────────────────────
router.get("/attendance",          getAttendance);
router.post("/attendance",         createAttendance);
router.put("/attendance/:id",      editAttendance);
router.delete("/attendance/:id",   deleteAttendance);

const { getAllLeaves, approveLeave, rejectLeave } = require("../controllers/adminLeaveController");

// ── Leave requests (admin) ────────────────────────────────────────
router.get("/leave",              getAllLeaves);
router.put("/leave/:id/approve",  approveLeave);
router.put("/leave/:id/reject",   rejectLeave);

const Holiday = require("../models/Holiday");

// ── Holidays ──────────────────────────────────────────────────────
// GET all holidays (any authenticated user can read for scoring)
router.get("/holidays", async (req, res) => {
  try {
    const { year } = req.query;
    const filter = {};
    if (year) {
      filter.date = {
        $gte: new Date(`${year}-01-01`),
        $lte: new Date(`${year}-12-31`),
      };
    }
    const data = await Holiday.find(filter).sort({ date: 1 }).populate("createdBy", "name");
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST create holiday
router.post("/holidays", adminOnly, async (req, res) => {
  try {
    const { date, name } = req.body;
    if (!date || !name) return res.status(400).json({ success: false, message: "Date and name are required." });
    const d = new Date(date); d.setHours(0, 0, 0, 0);
    const existing = await Holiday.findOne({ date: d });
    if (existing) return res.status(409).json({ success: false, message: "Holiday already exists for this date." });
    const holiday = await Holiday.create({ date: d, name: name.trim(), createdBy: req.user._id });
    res.status(201).json({ success: true, message: "Holiday added.", data: holiday });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// DELETE holiday
router.delete("/holidays/:id", adminOnly, async (req, res) => {
  try {
    await Holiday.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: "Holiday removed." });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

const Broadcast = require("../models/Broadcast");
const MonthlyBonus = require("../models/MonthlyBonus");

// ── Broadcasts ────────────────────────────────────────────────────
router.get("/broadcasts/active", async (req, res) => {
  try {
    const now = new Date();
    const data = await Broadcast.find({
      isActive: true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.get("/broadcasts", async (req, res) => {
  try {
    const data = await Broadcast.find()
      .populate("createdBy", "name")
      .sort({ createdAt: -1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.post("/broadcasts", async (req, res) => {
  try {
    const { title, message, type, expiresAt } = req.body;
    if (!title || !message) return res.status(400).json({ success: false, message: "Title and message required." });
    const doc = await Broadcast.create({
      title, message, type: type || "info",
      expiresAt: expiresAt ? new Date(expiresAt) : null,
      createdBy: req.user._id,
    });
    res.status(201).json({ success: true, data: doc });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.put("/broadcasts/:id", async (req, res) => {
  try {
    const doc = await Broadcast.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: "Not found." });
    const { title, message, type, expiresAt, isActive } = req.body;
    if (title     !== undefined) doc.title     = title;
    if (message   !== undefined) doc.message   = message;
    if (type      !== undefined) doc.type      = type;
    if (expiresAt !== undefined) doc.expiresAt = expiresAt ? new Date(expiresAt) : null;
    if (isActive  !== undefined) doc.isActive  = isActive;
    await doc.save();
    res.status(200).json({ success: true, data: doc });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.delete("/broadcasts/:id", async (req, res) => {
  try {
    await Broadcast.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ── Monthly Bonus (admin) ─────────────────────────────────────────
router.get("/monthly-bonus", async (req, res) => {
  try {
    const { month } = req.query;
    const filter = month ? { month } : {};
    const data = await MonthlyBonus.find(filter)
      .populate("user", "name mobile")
      .populate("grantedBy", "name")
      .sort({ updatedAt: -1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.put("/monthly-bonus", async (req, res) => {
  try {
    const { userId, month, points, remark } = req.body;
    if (!userId || !month) return res.status(400).json({ success: false, message: "userId and month required." });
    const pts = Math.max(-50, Math.min(parseInt(points) || 0, 10));
    const doc = await MonthlyBonus.findOneAndUpdate(
      { user: userId, month },
      { points: pts, remark: remark || "", grantedBy: req.user._id },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.status(200).json({ success: true, message: "Bonus saved.", data: doc });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ── Score report (admin) ──────────────────────────────────────────
// GET /api/admin/score-report?month=YYYY-MM
const User = require("../models/User");
const WorkEntry = require("../models/WorkEntry");
const Task = require("../models/Task");

router.get("/score-report", adminOnly, async (req, res) => {
  try {
    const { month } = req.query;
    const now  = new Date();
    const year = month ? parseInt(month.split('-')[0]) : now.getFullYear();
    const mon  = month ? parseInt(month.split('-')[1]) - 1 : now.getMonth();

    const { scoreForUser, buildPeriodContext } = require("../utils/scoreEngine");
    const ctx   = await buildPeriodContext(year, mon);
    const users = await User.find({ isActive: true }).sort({ name: 1 });

    const scores = await Promise.all(users.map(async u => {
      const r = await scoreForUser(u._id, ctx);
      return {
        userId: u._id, name: u.name, mobile: u.mobile, role: u.role,
        score: r.score, grade: r.grade,
        base:       r.base,
        taskScore:  r.taskScore,
        attPenalty: r.attPenalty,
        taskDetail: r.taskDetail,
        attDays: r.attDays, attPct: r.attPct,
        totalEntries: r.totalEntries, totalMins: r.totalMins,
        daysLogged: r.daysLogged, workingDays: r.workingDays,
        tasksTotal: r.tasksTotal, tasksComplete: r.tasksComplete,
        tasksApproved: r.tasksApproved, tasksLate: r.tasksLate,
      };
    }));

    scores.sort((a, b) => b.score - a.score);

    res.status(200).json({
      success: true,
      data: scores,
      meta: {
        month: `${year}-${String(mon + 1).padStart(2, '0')}`,
        workingDays: ctx.workingDays,
        holidays: ctx.holidays.length,
      },
    });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});


// ── GET /api/admin/salary-accumulation?month=YYYY-MM ────────────
// Returns all-user salary accumulation till today for current month,
// and day-wise breakdown per user if ?userId= is provided.
// GET /api/admin/salary-accumulation?month=YYYY-MM&userId=
router.get("/salary-accumulation", protect, async (req, res) => {
  try {
    const isAdmin = req.user.role === "admin";
    const requestedId = req.query.userId;
    if (!isAdmin && requestedId && requestedId !== req.user._id.toString())
      return res.status(403).json({ success:false, message:"Access denied." });
    if (!isAdmin && !requestedId) req.query.userId = req.user._id.toString();

    const User = require("../models/User");
    const { computeSalaryAccumulation, lKey } = require("../utils/salaryEngine");

    const now  = new Date();
    const rawM = req.query.month || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    const [y,m]= rawM.split("-").map(Number);
    const userId = req.query.userId;

    let users;
    if (userId) {
      const u = await User.findById(userId).select("name mobile monthlySalary role email");
      if (!u) return res.status(404).json({ success:false, message:"User not found." });
      users = [u];
    } else {
      users = await User.find({ isActive:true, monthlySalary:{$gt:0} }).select("name mobile monthlySalary role email");
    }

    const results = await Promise.all(users.map(async user => {
      const result = await computeSalaryAccumulation(user._id, user.monthlySalary || 0, y, m);
      return {
        userId: user._id, name: user.name, mobile: user.mobile,
        email: user.email, role: user.role,
        monthlySalary: user.monthlySalary || 0,
        ...result,
        dayBreakdown: userId ? result.dayBreakdown : [],
      };
    }));

    res.json({
      success: true,
      month: rawM,
      asOf:  lKey(new Date()),
      elapsedWorkingDays:   results[0]?.elapsedWorkingDays  || 0,
      fullMonthWorkingDays: results[0]?.totalWorkingDays     || 0,
      data: results,
    });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;

// POST /api/admin/employee-analysis-email — send analysis report to admin emails
router.post("/employee-analysis-email", async (req, res) => {
  try {
    const EmailConfig = require("../models/EmailConfig");
    const { sendEmail } = require("../utils/emailService");

    const cfg = await EmailConfig.findOne();
    const adminEmails = (cfg?.adminReportEmails || []).filter(e => e && e.includes("@"));
    if (!adminEmails.length) return res.status(400).json({ success:false, message:"No admin email addresses configured in Email Settings." });

    const { html: reportHtml } = req.body;
    if (!reportHtml) return res.status(400).json({ success:false, message:"No report content provided." });

    const from = req.query.from || '';
    const to   = req.query.to   || '';

    const result = await sendEmail({
      to:          adminEmails.join(","),
      subject:     `Employee Analysis Report — ${from} to ${to}`,
      html:        reportHtml,
      type:        "EMPLOYEE_ANALYSIS",
      triggeredBy: req.user?._id?.toString() || "ADMIN",
    });

    if (!result.ok) return res.status(500).json({ success:false, message: result.error || "Failed to send email" });
    res.json({ success:true, message:`Report sent to ${adminEmails.join(", ")}` });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});





// ── Employee Analysis Report ──────────────────────────────────────
router.get("/employee-analysis", async (req, res) => {
  try {
    const User         = require("../models/User");
    const Attendance   = require("../models/Attendance");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const Holiday      = require("../models/Holiday");
    const LeaveRequest = require("../models/LeaveRequest");
    const ExcelJS      = require("exceljs");

    const { userId, from, to } = req.query;
    const isExport = req.query.export === "1";
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to dates are required." });

    const fromDate = new Date(from); fromDate.setHours(0,0,0,0);
    const toDate   = new Date(to);   toDate.setHours(23,59,59,999);

    // Holidays in range
    const holidays = await Holiday.find({ date:{ $gte:fromDate, $lte:toDate } });
    const holidayMap = {};
    holidays.forEach(h => { holidayMap[h.date.toISOString().slice(0,10)] = h.name; });

    // Working days + target minutes in range
    function localKey(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
    let targetMins = 0, workingDayCount = 0;
    const cur = new Date(fromDate);
    while (cur <= toDate) {
      const dk = localKey(cur);
      const dow = cur.getDay();
      if (dow !== 0 && !holidayMap[dk]) { // not Sunday, not holiday
        workingDayCount++;
        targetMins += (dow === 6 ? 300 : 510);
      }
      cur.setDate(cur.getDate()+1);
    }

    // All days in range (for full attendance calendar)
    const allDaysInRange = [];
    const d = new Date(fromDate);
    while (d <= toDate) {
      allDaysInRange.push(new Date(d));
      d.setDate(d.getDate()+1);
    }

    const userFilter = userId ? { _id:userId, isActive:true } : { isActive:true };
    const users = await User.find(userFilter).select("name email mobile role").sort({ name:1 });

    const results = await Promise.all(users.map(async (u) => {
      const [attRecs, workEntries, leaveRecs] = await Promise.all([
        Attendance.find({ user:u._id, date:{ $gte:fromDate, $lte:toDate }, isDeleted:false }).sort({ date:1 }),
        WorkEntry.find({ user:u._id, workDate:{ $gte:fromDate, $lte:toDate }, isDeleted:false, task:{ $exists:true, $ne:null } })
          .populate("task","taskNumber client project description type status deadline completedAt assignDate createdAt points")
          .sort({ workDate:1 }),
        LeaveRequest.find({ user:u._id, status:"APPROVED",
          fromDate:{ $lte:toDate }, toDate:{ $gte:fromDate } }),
      ]);

      // Build attendance map: dateKey → record
      const attMap = {};
      attRecs.forEach(a => { attMap[localKey(new Date(a.date))] = a; });

      // Build leave map: dateKey → leave type
      const leaveMap = {};
      leaveRecs.forEach(lr => {
        const ls = new Date(lr.fromDate), le = new Date(lr.toDate);
        const lc = new Date(ls);
        while (lc <= le) { leaveMap[localKey(lc)] = lr.leaveType || "Leave"; lc.setDate(lc.getDate()+1); }
      });

      // Full attendance calendar — every day in range
      // Build per-day work minutes map for employee analysis
      const dayWorkMinsMap = {};
      workEntries.forEach(e => {
        const dk = localKey(new Date(e.workDate));
        dayWorkMinsMap[dk] = (dayWorkMinsMap[dk] || 0) + (e.timeTaken || 0);
      });

      const attCalendar = allDaysInRange.map(dayDate => {
        const dk  = localKey(dayDate);
        const dow = dayDate.getDay();
        const isSun     = dow === 0;
        const isHoliday = !!holidayMap[dk];
        const isSat     = dow === 6;
        const att       = attMap[dk];
        const leaveType = leaveMap[dk];
        const target    = isSun || isHoliday ? 0 : isSat ? 300 : 510;
        let rowType = "working";
        if (isSun)     rowType = "sunday";
        else if (isHoliday) rowType = "holiday";
        else if (leaveType) rowType = "leave";
        else if (!att) rowType = "absent";
        return {
          date:           dayDate.toLocaleDateString("en-IN",{ day:"2-digit", month:"short", year:"numeric", weekday:"short" }),
          dateKey:        dk,
          dow, isSun, isHoliday, isSat,
          holidayName:    holidayMap[dk] || "",
          leaveType:      leaveType || "",
          rowType,
          checkIn:        att?.checkIn  ? new Date(att.checkIn).toLocaleTimeString("en-IN",{ hour:"2-digit", minute:"2-digit" }) : "—",
          checkOut:       att?.checkOut ? new Date(att.checkOut).toLocaleTimeString("en-IN",{ hour:"2-digit", minute:"2-digit" }) : "—",
          workingMinutes: att?.workingMinutes || 0,
          loggedWorkMins: dayWorkMinsMap[dk] || 0,
          target,
          checkInLocation:  att?.checkInLocation?.address  || "",
          checkOutLocation: att?.checkOutLocation?.address || "",
        };
      });

      const totalAttendanceMins = attRecs.reduce((s,a) => s+(a.workingMinutes||0), 0);
      const daysPresent = attRecs.filter(a => a.checkIn).length;
      const actualWorkMins = workEntries.reduce((s,e) => s+(e.timeTaken||0), 0);

      // All tasks assigned to user in the date range (with or without work entries)
      const allAssignedTasks = await require("../models/Task").find({
        assignedTo: u._id,
        isDeleted:  false,
        createdAt:  { $gte: fromDate, $lte: toDate },
      }).populate("assignedBy", "name")
        .select("taskNumber client project description type status deadline completedAt createdAt assignDate assignedBy points expectedTime");

      // Build work minutes per task from work entries
      const taskWorkMinsMap = {};
      const taskWorkCountMap = {};
      workEntries.forEach(e => {
        const tid = e.task?._id?.toString(); if (!tid) return;
        taskWorkMinsMap[tid]  = (taskWorkMinsMap[tid]  || 0) + (e.timeTaken || 0);
        taskWorkCountMap[tid] = (taskWorkCountMap[tid] || 0) + 1;
      });

      // Task summary = ALL assigned tasks + their work time
      const taskSummary = allAssignedTasks.map(t => {
        const dlRaw = t.deadline   ? new Date(t.deadline)   : null;
        const caRaw = t.completedAt? new Date(t.completedAt): null;
        // Strip time for date-only comparison
        if (dlRaw) dlRaw.setHours(0,0,0,0);
        if (caRaw) caRaw.setHours(0,0,0,0);
        const tid = t._id.toString();
        return {
          taskNumber:   t.taskNumber || "—",
          client:       t.client     || "—",
          project:      t.project    || "—",
          description:  t.description|| "—",
          type:         t.type       || "—",
          status:       t.status     || "—",
          assignDate:   new Date(t.assignDate || t.createdAt).toLocaleDateString("en-IN"),
          deadline:     dlRaw ? dlRaw.toLocaleDateString("en-IN") : "—",
          completedAt:  caRaw ? caRaw.toLocaleDateString("en-IN") : "—",
          deadlineRaw:  dlRaw ? dlRaw.toISOString().slice(0,10) : null,
          completedAtRaw: caRaw ? caRaw.toISOString().slice(0,10) : null,
          totalMins:    taskWorkMinsMap[tid] || 0,
          entryCount:   taskWorkCountMap[tid] || 0,
          expectedTime: t.expectedTime || 0,
        };
      });

      // Task status breakdown from the same set
      const allTasks = allAssignedTasks;

      const now2 = new Date();
      const taskStatus = {
        total:           allTasks.length,
        PENDING:         allTasks.filter(t=>t.status==="PENDING").length,
        WIP:             allTasks.filter(t=>t.status==="WIP").length,
        APPROVALPENDING: allTasks.filter(t=>t.status==="APPROVALPENDING").length,
        COMPLETE:        allTasks.filter(t=>t.status==="COMPLETE").length,
        completeOnTime:  allTasks.filter(t=>{ if(t.status!=="COMPLETE"||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca<=dl; }).length,
        completeLate:    allTasks.filter(t=>{ if(t.status!=="COMPLETE"||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca>dl; }).length,
        overdue:         allTasks.filter(t=>{ if(t.status==="COMPLETE"||!t.deadline)return false; const dl=new Date(t.deadline); dl.setHours(0,0,0,0); const now3=new Date(); now3.setHours(0,0,0,0); return dl<now3; }).length,
      };

      // Work entry details (flat list, task-linked only)
      const workDetails = workEntries.map(e => ({
        date:        new Date(e.workDate).toLocaleDateString("en-IN",{ day:"2-digit", month:"short", year:"numeric" }),
        taskNumber:  e.task?.taskNumber || "—",
        client:      e.task?.client || e.client || "—",
        project:     e.task?.project|| e.project|| "—",
        description: e.description  || "—",
        type:        e.type         || "—",
        status:      e.status       || "—",
        timeTaken:   e.timeTaken    || 0,
      }));

      // Score for the month of fromDate
      let score = null;
      try {
        const { scoreForUser, buildPeriodContext } = require("../utils/scoreEngine");
        const ctx = await buildPeriodContext(fromDate.getFullYear(), fromDate.getMonth());
        const s   = await scoreForUser(u._id, ctx);
        score = { score:s.score, grade:s.grade };
      } catch {}

      // Client-Project hours summary
      const cpMap = {};
      workEntries.forEach(e => {
        const client  = e.task?.client  || e.client  || "—";
        const project = e.task?.project || e.project || "—";
        const key     = client + " || " + project;
        if (!cpMap[key]) cpMap[key] = { client, project, totalMins:0, taskCount:new Set(), entryCount:0 };
        cpMap[key].totalMins += (e.timeTaken||0);
        if (e.task?._id) cpMap[key].taskCount.add(e.task._id.toString());
        cpMap[key].entryCount++;
      });
      const clientProjectSummary = Object.values(cpMap)
        .map(r => ({ client:r.client, project:r.project, totalMins:r.totalMins, taskCount:r.taskCount.size, entryCount:r.entryCount }))
        .sort((a,b) => b.totalMins - a.totalMins);

      return { user:u, attCalendar, daysPresent, targetMins, workingDayCount,
               totalAttendanceMins, actualWorkMins, taskSummary, workDetails,
               taskStatus, clientProjectSummary, score };
    }));

    if (!isExport) {
      return res.json({ success:true, data:results, meta:{ from, to, targetMins, workingDayCount } });
    }

    // ── Excel Export ──────────────────────────────────────────────
    const wb = new ExcelJS.Workbook();
    const HDR  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF1a1a2e" } };
    const SUB  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF2a2a4a" } };
    const SUN  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFFF3CD" } };
    const HOL  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFD1ECF1" } };
    const ABS  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFDE8E8" } };
    const LEV  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFE8F0FE" } };
    const COMP = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFE8F5E9" } };
    const WHT  = { bold:true, color:{ argb:"FFFFFFFF" } };
    const hdr  = r => { r.fill=HDR; r.font=WHT; r.height=20; r.alignment={vertical:"middle"}; };
    const sub  = r => { r.fill=SUB; r.font={...WHT,size:10}; r.height=18; };

    results.forEach(({ user, attCalendar, daysPresent, totalAttendanceMins, actualWorkMins, taskSummary, workDetails, clientProjectSummary, score }) => {
      const ws = wb.addWorksheet(user.name.replace(/[\\/?*[\]:]/g,"").slice(0,30));
      ws.columns = [{width:20},{width:12},{width:12},{width:14},{width:12},{width:28},{width:28},{width:16},{width:16},{width:16},{width:12}];

      // Header
      const r0 = ws.addRow(["EMPLOYEE ANALYSIS REPORT"]);
      r0.font={bold:true,size:14,color:{argb:"FF7c6af7"}}; ws.mergeCells(`A${r0.number}:K${r0.number}`); r0.height=24;
      ws.addRow(["Period:", `${from}  →  ${to}`, "", "Employee:", user.name, "", "Email:", user.email||"—"]);
      ws.addRow(["Score:", score?`${score.score} (${score.grade})`:"—","","Days Present:",daysPresent,"","Target Mins:",targetMins,"Actual Att Mins:",totalAttendanceMins,"Work Mins:",actualWorkMins]);
      ws.addRow([]);

      // Attendance
      sub(ws.addRow(["ATTENDANCE", "", "", "", "", "", `Present: ${daysPresent} | Target: ${(targetMins/60).toFixed(1)} hrs | Actual: ${(totalAttendanceMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Date","Check In","Check Out","Mins","Hours","Check-In Location","Check-Out Location","Status"]));
      attCalendar.forEach(d => {
        const lbl = d.isSun?"Sunday":d.isHoliday?("Holiday: "+d.holidayName):d.leaveType?"Leave ("+d.leaveType+")":d.rowType==="absent"?"Absent":`${d.workingMinutes} min`;
        const r = ws.addRow([d.date,d.checkIn,d.checkOut,d.workingMinutes,(d.workingMinutes/60).toFixed(1),d.checkInLocation,d.checkOutLocation,lbl]);
        if(d.isSun)r.fill=SUN; else if(d.isHoliday)r.fill=HOL; else if(d.leaveType)r.fill=LEV; else if(d.rowType==="absent")r.fill=ABS;
        r.height=15;
      });
      ws.addRow([]);

      // Client-Project Summary
      sub(ws.addRow(["CLIENT / PROJECT HOURS SUMMARY","","","","","","",`Total: ${(actualWorkMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Client","Project","Mins","Hours","Tasks","Entries"]));
      (clientProjectSummary||[]).forEach((cp,i) => {
        const r = ws.addRow([cp.client,cp.project,cp.totalMins,(cp.totalMins/60).toFixed(1),cp.taskCount,cp.entryCount]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        r.height=15;
      });
      ws.addRow([]);

      // Task Summary
      sub(ws.addRow(["TASK SUMMARY","","","","","","","",`Total: ${(actualWorkMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Task #","Client","Project","Description","Type","Status","Assign Date","Deadline","Completed At","Mins","Entries"]));
      taskSummary.forEach((t,i) => {
        const r = ws.addRow([t.taskNumber,t.client,t.project,t.description,t.type,t.status,t.assignDate,t.deadline,t.completedAt,t.totalMins,t.entryCount]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        if(t.status==="COMPLETE")r.fill=COMP;
        r.height=15;
      });
      ws.addRow([]);

      // Work Details
      sub(ws.addRow(["WORK DETAILS (TASK-LINKED ONLY)","","","","","","",`Total: ${actualWorkMins} mins`]));
      hdr(ws.addRow(["Date","Task #","Client","Project","Description","Type","Status","Mins"]));
      workDetails.forEach((w,i) => {
        const r = ws.addRow([w.date,w.taskNumber,w.client,w.project,w.description,w.type,w.status,w.timeTaken]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        r.height=15;
      });
      ws.getColumn(5).alignment={wrapText:true,vertical:"middle"};
    });

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename=employee-analysis-${from}-to-${to}.xlsx`);
    await wb.xlsx.write(res); res.end();

  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── Client-Project Hours Report ───────────────────────────────────
// GET /api/admin/cp-report?from=&to=
router.get("/cp-report", async (req, res) => {
  try {
    const WorkEntry = require("../models/WorkEntry");
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to required." });

    const fromDate = new Date(from); fromDate.setHours(0,0,0,0);
    const toDate   = new Date(to);   toDate.setHours(23,59,59,999);

    // Fetch all task-linked work entries in range with user populated
    const entries = await WorkEntry.find({
      workDate:  { $gte: fromDate, $lte: toDate },
      isDeleted: false,
      task:      { $exists: true, $ne: null },
    })
    .populate("user", "name email mobile")
    .populate("task", "taskNumber client project type status")
    .sort({ workDate: 1 });

    // Build nested structure: client → project → users
    const clientMap = {};

    entries.forEach(e => {
      const client  = e.task?.client  || e.client  || "—";
      const project = e.task?.project || e.project || "—";
      const uid     = e.user?._id?.toString();
      const uname   = e.user?.name || "—";

      if (!clientMap[client]) clientMap[client] = { client, totalMins:0, projects:{} };
      const C = clientMap[client];
      C.totalMins += (e.timeTaken||0);

      if (!C.projects[project]) C.projects[project] = { project, totalMins:0, users:{} };
      const P = C.projects[project];
      P.totalMins += (e.timeTaken||0);

      if (!P.users[uid]) P.users[uid] = { userId:uid, name:uname, email:e.user?.email||"", mobile:e.user?.mobile||"", totalMins:0, entryCount:0, taskNumbers:new Set() };
      const U = P.users[uid];
      U.totalMins  += (e.timeTaken||0);
      U.entryCount++;
      if (e.task?.taskNumber) U.taskNumbers.add(e.task.taskNumber);
    });

    // Flatten for response
    const grandTotal = Object.values(clientMap).reduce((s,c)=>s+c.totalMins,0);

    const data = Object.values(clientMap).sort((a,b)=>b.totalMins-a.totalMins).map(C => ({
      client:    C.client,
      totalMins: C.totalMins,
      projects:  Object.values(C.projects).sort((a,b)=>b.totalMins-a.totalMins).map(P => ({
        project:  P.project,
        totalMins:P.totalMins,
        users:    Object.values(P.users).sort((a,b)=>b.totalMins-a.totalMins).map(U => ({
          ...U, taskNumbers: [...U.taskNumbers].join(", "),
        })),
      })),
    }));

    res.json({ success:true, data, meta:{ from, to, grandTotal } });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── Score Analysis — per user per month ──────────────────────────
// GET /api/admin/score-analysis?userId=&month=YYYY-MM
router.get("/score-analysis", async (req, res) => {
  try {
    const { userId, month } = req.query;
    if (!userId || !month) return res.status(400).json({ success:false, message:"userId and month required." });

    const [y, m] = month.split("-").map(Number);
    const User         = require("../models/User");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const Attendance   = require("../models/Attendance");
    const Holiday      = require("../models/Holiday");
    const LeaveRequest = require("../models/LeaveRequest");

    const { scoreForUser, buildPeriodContext, toDateKey } = require("../utils/scoreEngine");

    const user = await User.findById(userId).select("name email mobile role");
    if (!user) return res.status(404).json({ success:false, message:"User not found." });

    const ctx = await buildPeriodContext(y, m - 1);
    const sc  = await scoreForUser(userId, ctx);

    const { score, grade, base, taskScore, attPenalty, taskDetail, scoreConfig: cfg } = sc;

    const monthStart = new Date(y, m-1, 1); monthStart.setHours(0,0,0,0);
    const monthEnd   = new Date(y, m, 0, 23, 59, 59, 999);
    const now        = new Date();
    const isCurrent  = now.getFullYear()===y && now.getMonth()===m-1;
    const todayEnd   = isCurrent ? new Date(now.getFullYear(),now.getMonth(),now.getDate(),23,59,59,999) : monthEnd;
    const todayMid   = new Date(todayEnd); todayMid.setHours(0,0,0,0);

    function lKey(d){ const dt=d instanceof Date?d:new Date(d); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}`; }
    function d0(d){ const dt=d instanceof Date?d:new Date(d); return new Date(dt.getFullYear(),dt.getMonth(),dt.getDate()); }
    function fmtD(d){ return d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "—"; }
    function isWD(dk,hols){ const dow=new Date(dk+"T00:00:00").getDay(); return dow!==0&&!hols.has(dk); }
    function dtgt(dk){ const dow=new Date(dk+"T00:00:00").getDay(); return dow===0?0:dow===6?(cfg?.satTarget||240):(cfg?.wdTarget||420); }

    const holidays    = await Holiday.find({ date:{ $gte:monthStart, $lte:monthEnd } });
    const holidayMap  = {}; holidays.forEach(h=>{ holidayMap[lKey(h.date)] = h.name||"Holiday"; });
    const holidayKeys = new Set(Object.keys(holidayMap));

    const leaveRecs = await LeaveRequest.find({ user:userId, status:"APPROVED", fromDate:{$lte:monthEnd}, toDate:{$gte:monthStart} });
    const leaveDayKeys = new Set();
    leaveRecs.forEach(lr=>{
      const lc=new Date(d0(lr.fromDate)), le=d0(lr.toDate);
      while(lc<=le){ const dk=lKey(lc),dow=lc.getDay(); if(dow!==0&&!holidayKeys.has(dk)) leaveDayKeys.add(dk); lc.setDate(lc.getDate()+1); }
    });

    const [attRecs, workEntries, tasks] = await Promise.all([
      Attendance.find({ user:userId, date:{$gte:monthStart,$lte:todayEnd}, isDeleted:false }),
      WorkEntry.find({ user:userId, workDate:{$gte:monthStart,$lte:todayEnd}, isDeleted:false }),
      Task.find({ assignedTo:userId, isDeleted:false, deadline:{$gte:monthStart,$lte:monthEnd} }),
    ]);

    const attMap={};     attRecs.forEach(a=>{ attMap[lKey(a.date||a.checkIn)]=a; });
    const dayWorkMap={}; workEntries.forEach(e=>{ const dk=lKey(e.workDate); dayWorkMap[dk]=(dayWorkMap[dk]||0)+(e.timeTaken||0); });
    const todayMidOnly = d0(todayMid);

    // Build work-entry map per task (count + totalMins)
    const taskWorkMap={};
    workEntries.forEach(e=>{
      if (!e.task) return;
      const tid=e.task.toString();
      if (!taskWorkMap[tid]) taskWorkMap[tid]={ count:0, totalMins:0 };
      taskWorkMap[tid].count++;
      taskWorkMap[tid].totalMins += (e.timeTaken||0);
    });

    // Task detail rows
    const evalPoint = d0(monthEnd)<=d0(todayMid) ? d0(monthEnd) : d0(todayMid);
    const taskRows = tasks.map(t=>{
      const dl=t.deadline?d0(t.deadline):null, ca=t.completedAt?d0(t.completedAt):null;
      const isDone=t.status==="COMPLETE"||t.status==="APPROVED";
      const isLate=isDone&&dl&&(ca||evalPoint)>dl;

      const tw         = taskWorkMap[t._id.toString()] || { count:0, totalMins:0 };
      const isSingle    = isDone && tw.count===1     && (cfg?.singleWorkZero??1);
      const isScoring   = isDone || t.status==="APPROVALPENDING";
      const isNoExpTime = isScoring && !(t.expectedTime>0) && (cfg?.noExpTimeZero??1);
      const isOvertime  = isDone && (
        !(t.expectedTime>0) ||                // no expected time → overtime
        tw.totalMins > (t.expectedTime||0)    // actual exceeds expected
      );

      let category, reason;
      if      (isNoExpTime)                  { category="NO EXP TIME"; reason="No expected time set — 0 pts"; }
      else if (isSingle)                     { category="SINGLE";      reason="Only 1 work entry — 0 pts"; }
      else if (t.status==="APPROVED")        { category="APPROVED";    reason="Approved by admin"+(isLate?" (late)":"")+(isOvertime?" — actual exceeded expected":""); }
      else if (t.status==="COMPLETE")        { category="COMPLETE";    reason=`Completed ${ca?fmtD(ca):"(no date)"}${isLate?" — LATE after "+fmtD(dl):""}${isOvertime?" — actual exceeded expected time":""}`; }
      else if (t.status==="APPROVALPENDING") { category="APPR PENDING";reason="Submitted for approval"; }
      else if (dl&&dl<evalPoint)             { category="PENDING/WIP"; reason="Deadline passed — still open"; }
      else                                   { category="IN PROGRESS"; reason=`Due ${dl?fmtD(dl):"—"}`; }

      return { taskNumber:t.taskNumber, client:t.client, project:t.project,
               description:t.description, status:t.status,
               deadline:fmtD(dl), completedAt:fmtD(ca),
               category, isLate, isSingle, isNoExpTime, isOvertime,
               entryCount:   tw.count,
               expectedTime: t.expectedTime||0,
               actualMins:   tw.totalMins,
               reason };
    });

    // Attendance penalty detail
    const attPenaltyDays = [];
    { const cur=new Date(monthStart); cur.setHours(0,0,0,0);
      while(cur<=todayMidOnly){
        const dk=lKey(cur);
        if(isWD(dk,holidayKeys)&&!leaveDayKeys.has(dk)){
          const target=dtgt(dk), logged=dayWorkMap[dk]||0, penalty=logged<target;
          const att=attMap[dk];
          attPenaltyDays.push({
            date:fmtD(cur), dateKey:dk, target, logged, penalty,
            penaltyPts: penalty?-(cfg?.attPenalty||1):0,
            checkIn:  att?.checkIn  ? new Date(att.checkIn).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
            checkOut: att?.checkOut ? new Date(att.checkOut).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
            reason: logged===0 ? "No work logged" : `${logged}/${target} min (${Math.round(logged/target*100)}%)`,
          });
        }
        cur.setDate(cur.getDate()+1);
      }
    }

    res.json({ success:true, data:{
      user:{ id:user._id, name:user.name, email:user.email, mobile:user.mobile },
      month:`${y}-${String(m).padStart(2,"0")}`,
      score, grade, base,
      taskScore:   Math.round((taskScore||0)*10)/10,
      attPenalty:  Math.round((attPenalty||0)*10)/10,
      taskDetail, taskRows, attPenaltyDays, cfg,
      tasksSingleWork: sc.tasksSingleWork || 0,
      tasksOvertime:   sc.tasksOvertime   || 0,
    }});
  } catch(e){ console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── GET /api/admin/salary-accumulation?month=YYYY-MM ────────────
// Returns all-user salary accumulation till today for current month,
// and day-wise breakdown per user if ?userId= is provided.
// GET /api/admin/salary-accumulation?month=YYYY-MM&userId=
router.get("/salary-accumulation", protect, async (req, res) => {
  try {
    const isAdmin = req.user.role === "admin";
    const requestedId = req.query.userId;
    if (!isAdmin && requestedId && requestedId !== req.user._id.toString())
      return res.status(403).json({ success:false, message:"Access denied." });
    if (!isAdmin && !requestedId) req.query.userId = req.user._id.toString();

    const User = require("../models/User");
    const { computeSalaryAccumulation, lKey } = require("../utils/salaryEngine");

    const now  = new Date();
    const rawM = req.query.month || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    const [y,m]= rawM.split("-").map(Number);
    const userId = req.query.userId;

    let users;
    if (userId) {
      const u = await User.findById(userId).select("name mobile monthlySalary role email");
      if (!u) return res.status(404).json({ success:false, message:"User not found." });
      users = [u];
    } else {
      users = await User.find({ isActive:true, monthlySalary:{$gt:0} }).select("name mobile monthlySalary role email");
    }

    const results = await Promise.all(users.map(async user => {
      const result = await computeSalaryAccumulation(user._id, user.monthlySalary || 0, y, m);
      return {
        userId: user._id, name: user.name, mobile: user.mobile,
        email: user.email, role: user.role,
        monthlySalary: user.monthlySalary || 0,
        ...result,
        dayBreakdown: userId ? result.dayBreakdown : [],
      };
    }));

    res.json({
      success: true,
      month: rawM,
      asOf:  lKey(new Date()),
      elapsedWorkingDays:   results[0]?.elapsedWorkingDays  || 0,
      fullMonthWorkingDays: results[0]?.totalWorkingDays     || 0,
      data: results,
    });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;

// POST /api/admin/employee-analysis-email — send analysis report to admin emails
router.post("/employee-analysis-email", async (req, res) => {
  try {
    const EmailConfig = require("../models/EmailConfig");
    const { sendEmail } = require("../utils/emailService");

    const cfg = await EmailConfig.findOne();
    const adminEmails = (cfg?.adminReportEmails || []).filter(e => e && e.includes("@"));
    if (!adminEmails.length) return res.status(400).json({ success:false, message:"No admin email addresses configured in Email Settings." });

    const { html: reportHtml } = req.body;
    if (!reportHtml) return res.status(400).json({ success:false, message:"No report content provided." });

    const from = req.query.from || '';
    const to   = req.query.to   || '';

    const result = await sendEmail({
      to:          adminEmails.join(","),
      subject:     `Employee Analysis Report — ${from} to ${to}`,
      html:        reportHtml,
      type:        "EMPLOYEE_ANALYSIS",
      triggeredBy: req.user?._id?.toString() || "ADMIN",
    });

    if (!result.ok) return res.status(500).json({ success:false, message: result.error || "Failed to send email" });
    res.json({ success:true, message:`Report sent to ${adminEmails.join(", ")}` });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});





// ── Employee Analysis Report ──────────────────────────────────────
router.get("/employee-analysis", async (req, res) => {
  try {
    const User         = require("../models/User");
    const Attendance   = require("../models/Attendance");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const Holiday      = require("../models/Holiday");
    const LeaveRequest = require("../models/LeaveRequest");
    const ExcelJS      = require("exceljs");

    const { userId, from, to } = req.query;
    const isExport = req.query.export === "1";
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to dates are required." });

    const fromDate = new Date(from); fromDate.setHours(0,0,0,0);
    const toDate   = new Date(to);   toDate.setHours(23,59,59,999);

    // Holidays in range
    const holidays = await Holiday.find({ date:{ $gte:fromDate, $lte:toDate } });
    const holidayMap = {};
    holidays.forEach(h => { holidayMap[h.date.toISOString().slice(0,10)] = h.name; });

    // Working days + target minutes in range
    function localKey(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
    let targetMins = 0, workingDayCount = 0;
    const cur = new Date(fromDate);
    while (cur <= toDate) {
      const dk = localKey(cur);
      const dow = cur.getDay();
      if (dow !== 0 && !holidayMap[dk]) { // not Sunday, not holiday
        workingDayCount++;
        targetMins += (dow === 6 ? 300 : 510);
      }
      cur.setDate(cur.getDate()+1);
    }

    // All days in range (for full attendance calendar)
    const allDaysInRange = [];
    const d = new Date(fromDate);
    while (d <= toDate) {
      allDaysInRange.push(new Date(d));
      d.setDate(d.getDate()+1);
    }

    const userFilter = userId ? { _id:userId, isActive:true } : { isActive:true };
    const users = await User.find(userFilter).select("name email mobile role").sort({ name:1 });

    const results = await Promise.all(users.map(async (u) => {
      const [attRecs, workEntries, leaveRecs] = await Promise.all([
        Attendance.find({ user:u._id, date:{ $gte:fromDate, $lte:toDate }, isDeleted:false }).sort({ date:1 }),
        WorkEntry.find({ user:u._id, workDate:{ $gte:fromDate, $lte:toDate }, isDeleted:false, task:{ $exists:true, $ne:null } })
          .populate("task","taskNumber client project description type status deadline completedAt assignDate createdAt points")
          .sort({ workDate:1 }),
        LeaveRequest.find({ user:u._id, status:"APPROVED",
          fromDate:{ $lte:toDate }, toDate:{ $gte:fromDate } }),
      ]);

      // Build attendance map: dateKey → record
      const attMap = {};
      attRecs.forEach(a => { attMap[localKey(new Date(a.date))] = a; });

      // Build leave map: dateKey → leave type
      const leaveMap = {};
      leaveRecs.forEach(lr => {
        const ls = new Date(lr.fromDate), le = new Date(lr.toDate);
        const lc = new Date(ls);
        while (lc <= le) { leaveMap[localKey(lc)] = lr.leaveType || "Leave"; lc.setDate(lc.getDate()+1); }
      });

      // Full attendance calendar — every day in range
      // Build per-day work minutes map for employee analysis
      const dayWorkMinsMap = {};
      workEntries.forEach(e => {
        const dk = localKey(new Date(e.workDate));
        dayWorkMinsMap[dk] = (dayWorkMinsMap[dk] || 0) + (e.timeTaken || 0);
      });

      const attCalendar = allDaysInRange.map(dayDate => {
        const dk  = localKey(dayDate);
        const dow = dayDate.getDay();
        const isSun     = dow === 0;
        const isHoliday = !!holidayMap[dk];
        const isSat     = dow === 6;
        const att       = attMap[dk];
        const leaveType = leaveMap[dk];
        const target    = isSun || isHoliday ? 0 : isSat ? 300 : 510;
        let rowType = "working";
        if (isSun)     rowType = "sunday";
        else if (isHoliday) rowType = "holiday";
        else if (leaveType) rowType = "leave";
        else if (!att) rowType = "absent";
        return {
          date:           dayDate.toLocaleDateString("en-IN",{ day:"2-digit", month:"short", year:"numeric", weekday:"short" }),
          dateKey:        dk,
          dow, isSun, isHoliday, isSat,
          holidayName:    holidayMap[dk] || "",
          leaveType:      leaveType || "",
          rowType,
          checkIn:        att?.checkIn  ? new Date(att.checkIn).toLocaleTimeString("en-IN",{ hour:"2-digit", minute:"2-digit" }) : "—",
          checkOut:       att?.checkOut ? new Date(att.checkOut).toLocaleTimeString("en-IN",{ hour:"2-digit", minute:"2-digit" }) : "—",
          workingMinutes: att?.workingMinutes || 0,
          loggedWorkMins: dayWorkMinsMap[dk] || 0,
          target,
          checkInLocation:  att?.checkInLocation?.address  || "",
          checkOutLocation: att?.checkOutLocation?.address || "",
        };
      });

      const totalAttendanceMins = attRecs.reduce((s,a) => s+(a.workingMinutes||0), 0);
      const daysPresent = attRecs.filter(a => a.checkIn).length;
      const actualWorkMins = workEntries.reduce((s,e) => s+(e.timeTaken||0), 0);

      // All tasks assigned to user in the date range (with or without work entries)
      const allAssignedTasks = await require("../models/Task").find({
        assignedTo: u._id,
        isDeleted:  false,
        createdAt:  { $gte: fromDate, $lte: toDate },
      }).populate("assignedBy", "name")
        .select("taskNumber client project description type status deadline completedAt createdAt assignDate assignedBy points expectedTime");

      // Build work minutes per task from work entries
      const taskWorkMinsMap = {};
      const taskWorkCountMap = {};
      workEntries.forEach(e => {
        const tid = e.task?._id?.toString(); if (!tid) return;
        taskWorkMinsMap[tid]  = (taskWorkMinsMap[tid]  || 0) + (e.timeTaken || 0);
        taskWorkCountMap[tid] = (taskWorkCountMap[tid] || 0) + 1;
      });

      // Task summary = ALL assigned tasks + their work time
      const taskSummary = allAssignedTasks.map(t => {
        const dlRaw = t.deadline   ? new Date(t.deadline)   : null;
        const caRaw = t.completedAt? new Date(t.completedAt): null;
        // Strip time for date-only comparison
        if (dlRaw) dlRaw.setHours(0,0,0,0);
        if (caRaw) caRaw.setHours(0,0,0,0);
        const tid = t._id.toString();
        return {
          taskNumber:   t.taskNumber || "—",
          client:       t.client     || "—",
          project:      t.project    || "—",
          description:  t.description|| "—",
          type:         t.type       || "—",
          status:       t.status     || "—",
          assignDate:   new Date(t.assignDate || t.createdAt).toLocaleDateString("en-IN"),
          deadline:     dlRaw ? dlRaw.toLocaleDateString("en-IN") : "—",
          completedAt:  caRaw ? caRaw.toLocaleDateString("en-IN") : "—",
          deadlineRaw:  dlRaw ? dlRaw.toISOString().slice(0,10) : null,
          completedAtRaw: caRaw ? caRaw.toISOString().slice(0,10) : null,
          totalMins:    taskWorkMinsMap[tid] || 0,
          entryCount:   taskWorkCountMap[tid] || 0,
          expectedTime: t.expectedTime || 0,
        };
      });

      // Task status breakdown from the same set
      const allTasks = allAssignedTasks;

      const now2 = new Date();
      const taskStatus = {
        total:           allTasks.length,
        PENDING:         allTasks.filter(t=>t.status==="PENDING").length,
        WIP:             allTasks.filter(t=>t.status==="WIP").length,
        APPROVALPENDING: allTasks.filter(t=>t.status==="APPROVALPENDING").length,
        COMPLETE:        allTasks.filter(t=>t.status==="COMPLETE").length,
        completeOnTime:  allTasks.filter(t=>{ if(t.status!=="COMPLETE"||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca<=dl; }).length,
        completeLate:    allTasks.filter(t=>{ if(t.status!=="COMPLETE"||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca>dl; }).length,
        overdue:         allTasks.filter(t=>{ if(t.status==="COMPLETE"||!t.deadline)return false; const dl=new Date(t.deadline); dl.setHours(0,0,0,0); const now3=new Date(); now3.setHours(0,0,0,0); return dl<now3; }).length,
      };

      // Work entry details (flat list, task-linked only)
      const workDetails = workEntries.map(e => ({
        date:        new Date(e.workDate).toLocaleDateString("en-IN",{ day:"2-digit", month:"short", year:"numeric" }),
        taskNumber:  e.task?.taskNumber || "—",
        client:      e.task?.client || e.client || "—",
        project:     e.task?.project|| e.project|| "—",
        description: e.description  || "—",
        type:        e.type         || "—",
        status:      e.status       || "—",
        timeTaken:   e.timeTaken    || 0,
      }));

      // Score for the month of fromDate
      let score = null;
      try {
        const { scoreForUser, buildPeriodContext } = require("../utils/scoreEngine");
        const ctx = await buildPeriodContext(fromDate.getFullYear(), fromDate.getMonth());
        const s   = await scoreForUser(u._id, ctx);
        score = { score:s.score, grade:s.grade };
      } catch {}

      // Client-Project hours summary
      const cpMap = {};
      workEntries.forEach(e => {
        const client  = e.task?.client  || e.client  || "—";
        const project = e.task?.project || e.project || "—";
        const key     = client + " || " + project;
        if (!cpMap[key]) cpMap[key] = { client, project, totalMins:0, taskCount:new Set(), entryCount:0 };
        cpMap[key].totalMins += (e.timeTaken||0);
        if (e.task?._id) cpMap[key].taskCount.add(e.task._id.toString());
        cpMap[key].entryCount++;
      });
      const clientProjectSummary = Object.values(cpMap)
        .map(r => ({ client:r.client, project:r.project, totalMins:r.totalMins, taskCount:r.taskCount.size, entryCount:r.entryCount }))
        .sort((a,b) => b.totalMins - a.totalMins);

      return { user:u, attCalendar, daysPresent, targetMins, workingDayCount,
               totalAttendanceMins, actualWorkMins, taskSummary, workDetails,
               taskStatus, clientProjectSummary, score };
    }));

    if (!isExport) {
      return res.json({ success:true, data:results, meta:{ from, to, targetMins, workingDayCount } });
    }

    // ── Excel Export ──────────────────────────────────────────────
    const wb = new ExcelJS.Workbook();
    const HDR  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF1a1a2e" } };
    const SUB  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF2a2a4a" } };
    const SUN  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFFF3CD" } };
    const HOL  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFD1ECF1" } };
    const ABS  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFDE8E8" } };
    const LEV  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFE8F0FE" } };
    const COMP = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFE8F5E9" } };
    const WHT  = { bold:true, color:{ argb:"FFFFFFFF" } };
    const hdr  = r => { r.fill=HDR; r.font=WHT; r.height=20; r.alignment={vertical:"middle"}; };
    const sub  = r => { r.fill=SUB; r.font={...WHT,size:10}; r.height=18; };

    results.forEach(({ user, attCalendar, daysPresent, totalAttendanceMins, actualWorkMins, taskSummary, workDetails, clientProjectSummary, score }) => {
      const ws = wb.addWorksheet(user.name.replace(/[\\/?*[\]:]/g,"").slice(0,30));
      ws.columns = [{width:20},{width:12},{width:12},{width:14},{width:12},{width:28},{width:28},{width:16},{width:16},{width:16},{width:12}];

      // Header
      const r0 = ws.addRow(["EMPLOYEE ANALYSIS REPORT"]);
      r0.font={bold:true,size:14,color:{argb:"FF7c6af7"}}; ws.mergeCells(`A${r0.number}:K${r0.number}`); r0.height=24;
      ws.addRow(["Period:", `${from}  →  ${to}`, "", "Employee:", user.name, "", "Email:", user.email||"—"]);
      ws.addRow(["Score:", score?`${score.score} (${score.grade})`:"—","","Days Present:",daysPresent,"","Target Mins:",targetMins,"Actual Att Mins:",totalAttendanceMins,"Work Mins:",actualWorkMins]);
      ws.addRow([]);

      // Attendance
      sub(ws.addRow(["ATTENDANCE", "", "", "", "", "", `Present: ${daysPresent} | Target: ${(targetMins/60).toFixed(1)} hrs | Actual: ${(totalAttendanceMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Date","Check In","Check Out","Mins","Hours","Check-In Location","Check-Out Location","Status"]));
      attCalendar.forEach(d => {
        const lbl = d.isSun?"Sunday":d.isHoliday?("Holiday: "+d.holidayName):d.leaveType?"Leave ("+d.leaveType+")":d.rowType==="absent"?"Absent":`${d.workingMinutes} min`;
        const r = ws.addRow([d.date,d.checkIn,d.checkOut,d.workingMinutes,(d.workingMinutes/60).toFixed(1),d.checkInLocation,d.checkOutLocation,lbl]);
        if(d.isSun)r.fill=SUN; else if(d.isHoliday)r.fill=HOL; else if(d.leaveType)r.fill=LEV; else if(d.rowType==="absent")r.fill=ABS;
        r.height=15;
      });
      ws.addRow([]);

      // Client-Project Summary
      sub(ws.addRow(["CLIENT / PROJECT HOURS SUMMARY","","","","","","",`Total: ${(actualWorkMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Client","Project","Mins","Hours","Tasks","Entries"]));
      (clientProjectSummary||[]).forEach((cp,i) => {
        const r = ws.addRow([cp.client,cp.project,cp.totalMins,(cp.totalMins/60).toFixed(1),cp.taskCount,cp.entryCount]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        r.height=15;
      });
      ws.addRow([]);

      // Task Summary
      sub(ws.addRow(["TASK SUMMARY","","","","","","","",`Total: ${(actualWorkMins/60).toFixed(1)} hrs`]));
      hdr(ws.addRow(["Task #","Client","Project","Description","Type","Status","Assign Date","Deadline","Completed At","Mins","Entries"]));
      taskSummary.forEach((t,i) => {
        const r = ws.addRow([t.taskNumber,t.client,t.project,t.description,t.type,t.status,t.assignDate,t.deadline,t.completedAt,t.totalMins,t.entryCount]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        if(t.status==="COMPLETE")r.fill=COMP;
        r.height=15;
      });
      ws.addRow([]);

      // Work Details
      sub(ws.addRow(["WORK DETAILS (TASK-LINKED ONLY)","","","","","","",`Total: ${actualWorkMins} mins`]));
      hdr(ws.addRow(["Date","Task #","Client","Project","Description","Type","Status","Mins"]));
      workDetails.forEach((w,i) => {
        const r = ws.addRow([w.date,w.taskNumber,w.client,w.project,w.description,w.type,w.status,w.timeTaken]);
        if(i%2)r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF8F8FF"}};
        r.height=15;
      });
      ws.getColumn(5).alignment={wrapText:true,vertical:"middle"};
    });

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename=employee-analysis-${from}-to-${to}.xlsx`);
    await wb.xlsx.write(res); res.end();

  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── Client-Project Hours Report ───────────────────────────────────
// GET /api/admin/cp-report?from=&to=
router.get("/cp-report", async (req, res) => {
  try {
    const WorkEntry = require("../models/WorkEntry");
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to required." });

    const fromDate = new Date(from); fromDate.setHours(0,0,0,0);
    const toDate   = new Date(to);   toDate.setHours(23,59,59,999);

    // Fetch all task-linked work entries in range with user populated
    const entries = await WorkEntry.find({
      workDate:  { $gte: fromDate, $lte: toDate },
      isDeleted: false,
      task:      { $exists: true, $ne: null },
    })
    .populate("user", "name email mobile")
    .populate("task", "taskNumber client project type status")
    .sort({ workDate: 1 });

    // Build nested structure: client → project → users
    const clientMap = {};

    entries.forEach(e => {
      const client  = e.task?.client  || e.client  || "—";
      const project = e.task?.project || e.project || "—";
      const uid     = e.user?._id?.toString();
      const uname   = e.user?.name || "—";

      if (!clientMap[client]) clientMap[client] = { client, totalMins:0, projects:{} };
      const C = clientMap[client];
      C.totalMins += (e.timeTaken||0);

      if (!C.projects[project]) C.projects[project] = { project, totalMins:0, users:{} };
      const P = C.projects[project];
      P.totalMins += (e.timeTaken||0);

      if (!P.users[uid]) P.users[uid] = { userId:uid, name:uname, email:e.user?.email||"", mobile:e.user?.mobile||"", totalMins:0, entryCount:0, taskNumbers:new Set() };
      const U = P.users[uid];
      U.totalMins  += (e.timeTaken||0);
      U.entryCount++;
      if (e.task?.taskNumber) U.taskNumbers.add(e.task.taskNumber);
    });

    // Flatten for response
    const grandTotal = Object.values(clientMap).reduce((s,c)=>s+c.totalMins,0);

    const data = Object.values(clientMap).sort((a,b)=>b.totalMins-a.totalMins).map(C => ({
      client:    C.client,
      totalMins: C.totalMins,
      projects:  Object.values(C.projects).sort((a,b)=>b.totalMins-a.totalMins).map(P => ({
        project:  P.project,
        totalMins:P.totalMins,
        users:    Object.values(P.users).sort((a,b)=>b.totalMins-a.totalMins).map(U => ({
          ...U, taskNumbers: [...U.taskNumbers].join(", "),
        })),
      })),
    }));

    res.json({ success:true, data, meta:{ from, to, grandTotal } });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});


// ── Attendance Report Email ───────────────────────────────────────
// POST /api/admin/attendance-report-email
router.post("/attendance-report-email", async (req, res) => {
  try {
    const Attendance  = require("../models/Attendance");
    const User        = require("../models/User");
    const Holiday     = require("../models/Holiday");
    const { sendEmail, getConfig } = require("../utils/emailService");

    const { userId, from, to } = req.body;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to dates required." });

    const fromDate = new Date(from); fromDate.setHours(0,0,0,0);
    const toDate   = new Date(to);   toDate.setHours(23,59,59,999);

    function lKey(d){ const dt=d instanceof Date?d:new Date(d); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`; }
    const fmtD = d => new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
    const fmtT = d => new Date(d).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"});
    function esc(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

    // Haversine distance in metres
    function haversine(a, b) {
      if (!a?.lat||!a?.lng||!b?.lat||!b?.lng) return null;
      const R=6371000, r=x=>x*Math.PI/180;
      const dLat=r(b.lat-a.lat), dLng=r(b.lng-a.lng);
      const aa=Math.sin(dLat/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLng/2)**2;
      return R*2*Math.atan2(Math.sqrt(aa),Math.sqrt(1-aa));
    }

    const holidays = await Holiday.find({ date:{ $gte:fromDate, $lte:toDate } });
    const holidayMap = {};
    holidays.forEach(h => { holidayMap[lKey(h.date)] = h.name; });

    const userFilter = userId ? { _id:userId, isActive:true } : { isActive:true };
    const users = await User.find(userFilter).select("name email mobile").sort({ name:1 });

    const attRecs = await Attendance.find({
      ...(userId ? { user:userId } : {}),
      date: { $gte:fromDate, $lte:toDate }, isDeleted:false,
    }).populate("user","name email mobile").sort({ date:1 });

    // Group by user
    const userMap = {};
    attRecs.forEach(a => {
      const uid = a.user?._id?.toString(); if (!uid) return;
      if (!userMap[uid]) userMap[uid] = { user:a.user, records:[] };
      userMap[uid].records.push(a);
    });

    let tableRows = "";
    let grandTotal = 0;

    const TD = (content, style="") => `<td style="padding:6px 9px;border-bottom:1px solid #f3f4f6;font-size:12px;${style}">${content}</td>`;

    users.forEach(u => {
      const uid = u._id.toString();
      const recs = userMap[uid]?.records || [];
      const totalMins = recs.reduce((s,r) => s+(r.workingMinutes||0), 0);
      grandTotal += totalMins;

      if (recs.length) {
        recs.forEach((r, i) => {
          const dk      = lKey(r.date);
          const isHol   = !!holidayMap[dk];
          const dow     = new Date(r.date).toLocaleDateString("en-IN",{weekday:"short"});

          const ciLoc   = r.checkInLocation;
          const coLoc   = r.checkOutLocation;
          const dist    = haversine(ciLoc, coLoc);
          const mismatch = dist !== null && dist > 500;

          const ciAddr  = ciLoc?.address || (ciLoc?.lat ? `${ciLoc.lat.toFixed(4)},${ciLoc.lng.toFixed(4)}` : '—');
          const coAddr  = coLoc?.address || (coLoc?.lat ? `${coLoc.lat.toFixed(4)},${coLoc.lng.toFixed(4)}` : '—');

          const rowBg = mismatch ? "#fff7ed" : isHol ? "#e0f2fe" : i%2 ? "#fafafa" : "#fff";

          const mismatchCell = mismatch
            ? `<span style="background:#fef3c7;color:#92400e;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700;white-space:nowrap">⚠ ${Math.round(dist)}m apart</span>`
            : dist !== null
              ? `<span style="color:#16a34a;font-size:11px">✓ ${Math.round(dist)}m</span>`
              : `<span style="color:#9ca3af;font-size:11px">—</span>`;

          tableRows += `<tr style="background:${rowBg}">
            ${TD(`<strong>${i===0?esc(u.name):''}</strong>`)}
            ${TD(`${dow} ${fmtD(r.date)}${isHol?' <span style="color:#0369a1">🏖 '+esc(holidayMap[dk])+'</span>':''}`)}
            ${TD(r.checkIn?fmtT(r.checkIn):'—', 'color:#16a34a')}
            ${TD(esc(ciAddr), 'color:#374151;max-width:180px;white-space:normal;word-break:break-word;font-size:11px')}
            ${TD(r.checkOut?fmtT(r.checkOut):'—', 'color:#dc2626')}
            ${TD(esc(coAddr), 'color:#374151;max-width:180px;white-space:normal;word-break:break-word;font-size:11px')}
            ${TD(mismatchCell, 'text-align:center;white-space:nowrap')}
            ${TD(`${r.workingMinutes||0}`, 'text-align:right')}
            ${TD(`${((r.workingMinutes||0)/60).toFixed(1)}`, 'text-align:right')}
            ${TD(esc(r.note||''), 'color:#6b7280')}
          </tr>`;
        });

        const mismatches = recs.filter(r => {
          const d = haversine(r.checkInLocation, r.checkOutLocation);
          return d !== null && d > 500;
        }).length;

        tableRows += `<tr style="background:#f0fdf4;font-weight:700">
          <td colspan="7" style="padding:5px 9px;border-bottom:2px solid #d1fae5;color:#15803d;font-size:12px">
            Total — ${esc(u.name)}${mismatches?` &nbsp;<span style="color:#dc2626;font-weight:700;font-size:11px">${mismatches} location mismatch${mismatches>1?'es':''}</span>`:''}
          </td>
          <td style="padding:5px 9px;border-bottom:2px solid #d1fae5;text-align:right;color:#15803d">${totalMins}</td>
          <td style="padding:5px 9px;border-bottom:2px solid #d1fae5;text-align:right;color:#15803d">${(totalMins/60).toFixed(1)}</td>
          <td style="border-bottom:2px solid #d1fae5"></td>
        </tr>`;
      } else {
        tableRows += `<tr>
          ${TD(`<strong>${esc(u.name)}</strong>`)}
          <td colspan="9" style="padding:6px 9px;border-bottom:1px solid #f3f4f6;color:#9ca3af;font-size:12px">No attendance records in this period</td>
        </tr>`;
      }
    });

    const html = `
    <div style="font-family:Arial,sans-serif;max-width:1100px;margin:0 auto">
      <div style="background:#1a1a2e;padding:20px 24px;border-radius:8px 8px 0 0">
        <h1 style="color:#fff;font-size:20px;margin:0">Attendance Report</h1>
        <p style="color:#9090b8;margin:4px 0 0;font-size:13px">Period: <strong style="color:#fff">${fmtD(fromDate)}</strong> → <strong style="color:#fff">${fmtD(toDate)}</strong>${userId?' · '+esc(users[0]?.name||''):' · All Employees'}</p>
      </div>
      <div style="background:#f9fafb;padding:10px 24px;border:1px solid #e5e7eb;border-top:none;display:flex;gap:24px;flex-wrap:wrap">
        <span style="font-size:12px;color:#374151">Employees: <strong>${users.length}</strong></span>
        <span style="font-size:12px;color:#374151">Grand Total: <strong style="color:#15803d">${grandTotal} min (${(grandTotal/60).toFixed(1)} hrs)</strong></span>
        <span style="font-size:12px;color:#374151">⚠ <span style="color:#dc2626">Orange rows</span> = location mismatch (&gt;500m between check-in & check-out)</span>
      </div>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;border-top:none;font-size:12px">
        <thead>
          <tr style="background:#1a1a2e;color:#fff">
            <th style="padding:7px 9px;text-align:left">Employee</th>
            <th style="padding:7px 9px;text-align:left">Date</th>
            <th style="padding:7px 9px;text-align:left">In</th>
            <th style="padding:7px 9px;text-align:left">Check-In Location</th>
            <th style="padding:7px 9px;text-align:left">Out</th>
            <th style="padding:7px 9px;text-align:left">Check-Out Location</th>
            <th style="padding:7px 9px;text-align:center">Location</th>
            <th style="padding:7px 9px;text-align:right">Mins</th>
            <th style="padding:7px 9px;text-align:right">Hrs</th>
            <th style="padding:7px 9px;text-align:left">Note</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <p style="font-size:11px;color:#9ca3af;margin-top:10px;text-align:center">Generated by WorkLog · ${new Date().toLocaleString("en-IN")}</p>
    </div>`;

    const cfg = await getConfig();
    const adminEmails = (cfg.adminReportEmails||[]).filter(e=>e&&e.includes('@'));
    const userEmails  = users.map(u=>u.email).filter(e=>e&&e.includes('@'));
    const allTo       = [...new Set([...adminEmails, ...userEmails])];

    if (!allTo.length) return res.status(400).json({ success:false, message:"No email addresses configured. Add admin emails in Email Settings and ensure users have emails set." });

    await sendEmail({ to:allTo.join(","), subject:`Attendance Report — ${fmtD(fromDate)} to ${fmtD(toDate)}`, html, type:"ATTENDANCE_REPORT" });
    res.json({ success:true, message:`Sent to ${allTo.length} recipient${allTo.length!==1?'s':''} (${allTo.join(", ")}).` });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── Admin: create leave request on behalf of a user ───────────────
// POST /api/admin/leave-request
router.post("/leave-request", async (req, res) => {
  try {
    const LeaveRequest = require("../models/LeaveRequest");
    const { userId, fromDate, toDate, leaveType, reason, isHalfDay, status } = req.body;
    if (!userId||!fromDate||!toDate||!reason)
      return res.status(400).json({ success:false, message:"userId, fromDate, toDate and reason are required." });

    const from = new Date(fromDate); const to = new Date(toDate);
    if (to < from) return res.status(400).json({ success:false, message:"To date cannot be before from date." });

    // Calculate total days
    let totalDays = 0;
    if (isHalfDay && fromDate === toDate) {
      totalDays = 0.5;
    } else {
      const cur = new Date(from);
      while (cur <= to) { if (cur.getDay() !== 0) totalDays++; cur.setDate(cur.getDate()+1); }
    }

    const leave = await LeaveRequest.create({
      user:      userId,
      fromDate:  from,
      toDate:    to,
      totalDays,
      isHalfDay: !!isHalfDay,
      leaveType: leaveType || "CASUAL",
      reason,
      status:    ["PENDING","APPROVED","REJECTED"].includes(status) ? status : "PENDING",
      reviewedBy: status === "APPROVED" ? req.user._id : null,
      reviewedAt: status === "APPROVED" ? new Date() : null,
      adminNote:  status === "APPROVED" ? "Pre-approved by admin" : "",
    });

    res.status(201).json({ success:true, message:"Leave request created.", data:leave });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── Admin: Device tokens list ─────────────────────────────────────
router.get("/device-tokens", async (req, res) => {
  try {
    const DeviceToken = require("../models/DeviceToken");
    const tokens = await DeviceToken.find({ isActive:true })
      .populate("user","name mobile")
      .sort({ registeredAt:-1 });
    res.json({ success:true, data: tokens.map(t=>({
      _id:t._id, userId:t.user?._id, userName:t.user?.name,
      platform:t.platform, deviceName:t.deviceName, deviceModel:t.deviceModel,
      fcmToken:t.fcmToken, expoPushToken:t.expoPushToken, registeredAt:t.registeredAt
    }))});
  } catch(e){ res.status(500).json({success:false,message:e.message}); }
});

// ── Admin: Send notification ──────────────────────────────────────
router.post("/send-notification", async (req, res) => {
  try {
    const DeviceToken = require("../models/DeviceToken");
    const { title, body, sendToAll, userIds } = req.body;
    if (!title||!body) return res.status(400).json({success:false,message:"title and body required."});
    const filter = sendToAll ? {isActive:true} : {user:{$in:userIds||[]},isActive:true};
    const tokens = await DeviceToken.find(filter);
    const pushTokens = tokens.map(t=>t.expoPushToken).filter(t=>t&&t.startsWith("ExponentPushToken"));
    if (!pushTokens.length) return res.json({success:true,message:"No Expo push tokens found.",data:{sentCount:0}});
    const messages = pushTokens.map(to=>({to,title,body,sound:"default",priority:"high"}));
    let sent=0;
    for(let i=0;i<messages.length;i+=100){
      const chunk=messages.slice(i,i+100);
      await fetch("https://exp.host/--/api/v2/push/send",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(chunk)});
      sent+=chunk.length;
    }
    res.json({success:true,message:`Sent to ${sent} device${sent!==1?"s":""}.`,data:{sentCount:sent}});
  } catch(e){res.status(500).json({success:false,message:e.message});}
});


// ── GET /api/admin/work-pressure?month=YYYY-MM ───────────────────
router.get('/work-pressure', async (req, res) => {
  try {
    const { month } = req.query;
    if (!month) return res.status(400).json({ success:false, message:'month required' });

    const [y, m]   = month.split('-').map(Number);
    const fromDate = new Date(y, m-1, 1, 0, 0, 0, 0);
    const toDate   = new Date(y, m,   0, 23, 59, 59, 999);
    const today    = new Date();

    const User     = require('../models/User');
    const Task     = require('../models/Task');
    const WorkEntry= require('../models/WorkEntry');

    const users = await User.find({ isActive:true }).select('name mobile role').sort({ name:1 });

    const allTasks = await Task.find({
      isDeleted: false,
      deadline:  { $gte: fromDate, $lte: toDate },
    }).select('assignedTo taskNumber client project description status deadline completedAt type');

    const workEntries = await WorkEntry.find({
      isDeleted: false,
      workDate:  { $gte: fromDate, $lte: toDate },
    }).select('user task timeTaken');

    const workByUser = {};
    workEntries.forEach(e => {
      const uid = e.user?.toString();
      if (!workByUser[uid]) workByUser[uid] = { totalMins:0, taskSet:new Set() };
      workByUser[uid].totalMins += e.timeTaken || 0;
      if (e.task) workByUser[uid].taskSet.add(e.task.toString());
    });

    const DONE = new Set(['COMPLETE', 'APPROVALPENDING']);

    const results = users.map(u => {
      const uid   = u._id.toString();
      const tasks = allTasks.filter(t => t.assignedTo?.toString() === uid);

      const pending    = tasks.filter(t => t.status === 'PENDING').length;
      const wip        = tasks.filter(t => t.status === 'WIP').length;
      const done       = tasks.filter(t => DONE.has(t.status)).length;
      const overdue    = tasks.filter(t => !DONE.has(t.status) && t.deadline && new Date(t.deadline) < today).length;
      const dueSoon    = tasks.filter(t => {
        if (DONE.has(t.status)) return false;
        const dl = t.deadline ? new Date(t.deadline) : null;
        if (!dl) return false;
        const days = Math.ceil((dl - today) / 86400000);
        return days >= 0 && days <= 3;
      }).length;

      const incomplete = tasks.filter(t => !DONE.has(t.status)).length;
      const score      = (wip * 3) + (pending * 2) + (overdue * 5) + (dueSoon * 2);

      const level = incomplete === 0 ? 'free'
        : score >= 25 ? 'overloaded'
        : score >= 15 ? 'heavy'
        : score >= 6  ? 'normal' : 'light';

      const wd = workByUser[uid] || { totalMins:0, taskSet:new Set() };

      return {
        userId: uid, name: u.name, mobile: u.mobile,
        total: tasks.length, pending, wip, done, overdue, dueSoon, incomplete,
        score, level,
        workMins:      wd.totalMins,
        workTaskCount: wd.taskSet.size,
        tasks: tasks.map(t => ({
          taskNumber:  t.taskNumber,
          client:      t.client,
          project:     t.project,
          description: t.description,
          status:      t.status,
          type:        t.type,
          deadline:    t.deadline   ? new Date(t.deadline).toISOString().split('T')[0]   : null,
          completedAt: t.completedAt? new Date(t.completedAt).toISOString().split('T')[0]: null,
          isOverdue:   !DONE.has(t.status) && t.deadline && new Date(t.deadline) < today,
          isDueSoon:   !DONE.has(t.status) && (() => {
            const dl = t.deadline ? new Date(t.deadline) : null;
            if (!dl) return false;
            const d = Math.ceil((dl - today) / 86400000);
            return d >= 0 && d <= 3;
          })(),
        })),
      };
    });

    res.json({
      success: true,
      data:    results,
      summary: {
        free:       results.filter(r=>r.level==='free').length,
        light:      results.filter(r=>r.level==='light').length,
        normal:     results.filter(r=>r.level==='normal').length,
        heavy:      results.filter(r=>r.level==='heavy').length,
        overloaded: results.filter(r=>r.level==='overloaded').length,
      },
      month,
    });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});



// ── GET /api/admin/reports/user-client ───────────────────────────
router.get("/reports/user-client", adminOnly, async (req, res) => {
  try {
    const { userId, client, from, to } = req.query;
    const User      = require("../models/User");
    const WorkEntry = require("../models/WorkEntry");

    const filter = { isDeleted: { $ne: true } };
    if (userId) filter.user   = userId;
    if (client) filter.client = new RegExp(`^${client.trim()}$`, 'i');
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t = new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte = t; }
    }

    const agg = await WorkEntry.aggregate([
      { $match: filter },
      { $group: {
          _id:        { user: "$user", client: "$client" },
          totalMins:  { $sum: "$timeTaken" },
          entryCount: { $sum: 1 },
      }},
      { $sort: { "_id.user": 1, totalMins: -1 } },
    ]);

    if (!agg.length) return res.json({ success: true, data: [] });

    const userIds = [...new Set(agg.map(r => r._id.user.toString()))];
    const users   = await User.find({ _id: { $in: userIds } }).select("name monthlySalary salaryFactor workingHours");
    const userMap = {};
    users.forEach(u => { userMap[u._id.toString()] = u; });
    const STD_HRS = 176;

    const data = agg.map(r => {
      const u          = userMap[r._id.user.toString()] || {};
      const factor      = u.salaryFactor   > 0 ? u.salaryFactor   : 1;
      const workhrs     = u.workingHours   > 0 ? u.workingHours   : 176;
      const hourlyRate  = u.monthlySalary  > 0 ? parseFloat(((u.monthlySalary * factor) / workhrs).toFixed(2)) : 0;
      const totalHours = parseFloat((r.totalMins / 60).toFixed(4));
      const totalCost  = parseFloat((totalHours * hourlyRate).toFixed(2));
      return {
        userId:       r._id.user,
        userName:     u.name || "Unknown",
        client:       r._id.client || "—",
        totalMinutes: r.totalMins,
        totalHours:   parseFloat(totalHours.toFixed(2)),
        entryCount:   r.entryCount,
        hourlyRate,
        monthlySalary: u.monthlySalary || 0,
        totalCost,
      };
    });

    res.json({ success: true, data });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── GET /api/admin/reports/user-client/export ────────────────────
router.get("/reports/user-client/export", adminOnly, async (req, res) => {
  try {
    const { userId, client, from, to } = req.query;
    const User      = require("../models/User");
    const WorkEntry = require("../models/WorkEntry");
    const ExcelJS   = require("exceljs");

    const filter = { isDeleted: { $ne: true } };
    if (userId) filter.user   = userId;
    if (client) filter.client = new RegExp(`^${client.trim()}$`, 'i');
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t = new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte = t; }
    }

    const agg = await WorkEntry.aggregate([
      { $match: filter },
      { $group: {
          _id:        { user: "$user", client: "$client" },
          totalMins:  { $sum: "$timeTaken" },
          entryCount: { $sum: 1 },
      }},
      { $sort: { "_id.user": 1, totalMins: -1 } },
    ]);

    const userIds = [...new Set(agg.map(r => r._id.user.toString()))];
    const users   = await User.find({ _id: { $in: userIds } }).select("name monthlySalary salaryFactor workingHours");
    const userMap = {};
    users.forEach(u => { userMap[u._id.toString()] = u; });
    const STD_HRS = 176;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("User-Client Report");
    ws.addRow(["Employee","Client","Entries","Total Minutes","Total Hours","Hourly Rate (₹)","Total Cost (₹)"]);
    ws.getRow(1).font = { bold:true, color:{ argb:'FFFFFFFF' } };
    ws.getRow(1).fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FFB22222' } };

    agg.forEach(r => {
      const u          = userMap[r._id.user.toString()] || {};
      const factor     = u.salaryFactor  > 0 ? u.salaryFactor  : 1;
      const workhrs    = u.workingHours  > 0 ? u.workingHours  : 176;
      const hourlyRate = u.monthlySalary > 0 ? (u.monthlySalary * factor) / workhrs : 0;
      const totalHours = r.totalMins / 60;
      ws.addRow([
        u.name||'Unknown', r._id.client||'—', r.entryCount,
        r.totalMins, parseFloat(totalHours.toFixed(2)),
        parseFloat(hourlyRate.toFixed(2)), parseFloat((totalHours*hourlyRate).toFixed(2)),
      ]);
    });
    ws.columns = [{width:22},{width:22},{width:10},{width:14},{width:12},{width:16},{width:16}];

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename="UserClient_Report_${Date.now()}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});


// ── GET /api/admin/reports/client-user ───────────────────────────
router.get("/reports/client-user", adminOnly, async (req, res) => {
  try {
    const { userId, client, from, to } = req.query;
    const User      = require("../models/User");
    const WorkEntry = require("../models/WorkEntry");

    const filter = { isDeleted: { $ne: true } };
    if (userId) filter.user   = userId;
    if (client) filter.client = new RegExp(`^${client.trim()}$`, 'i');
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t = new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte = t; }
    }

    const agg = await WorkEntry.aggregate([
      { $match: filter },
      { $group: {
          _id:        { client: "$client", user: "$user" },
          totalMins:  { $sum: "$timeTaken" },
          entryCount: { $sum: 1 },
      }},
      { $sort: { "_id.client": 1, totalMins: -1 } },
    ]);

    if (!agg.length) return res.json({ success: true, data: [] });

    const userIds = [...new Set(agg.map(r => r._id.user.toString()))];
    const users   = await User.find({ _id: { $in: userIds } }).select("name monthlySalary salaryFactor workingHours");
    const userMap = {};
    users.forEach(u => { userMap[u._id.toString()] = u; });
    const STD_HRS = 176;

    const data = agg.map(r => {
      const u          = userMap[r._id.user.toString()] || {};
      const factor     = u.salaryFactor  > 0 ? u.salaryFactor  : 1;
      const workhrs    = u.workingHours  > 0 ? u.workingHours  : STD_HRS;
      const hourlyRate = u.monthlySalary > 0 ? parseFloat(((u.monthlySalary * factor) / workhrs).toFixed(2)) : 0;
      const totalHours = parseFloat((r.totalMins / 60).toFixed(4));
      return {
        client:       r._id.client || "—",
        userId:       r._id.user,
        userName:     u.name || "Unknown",
        totalMinutes: r.totalMins,
        totalHours:   parseFloat(totalHours.toFixed(2)),
        entryCount:   r.entryCount,
        hourlyRate,
        totalCost:    parseFloat((totalHours * hourlyRate).toFixed(2)),
      };
    });

    res.json({ success: true, data });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── GET /api/admin/reports/client-project-user ───────────────────
router.get("/reports/client-project-user", adminOnly, async (req, res) => {
  try {
    const { userId, client, from, to } = req.query;
    const User      = require("../models/User");
    const WorkEntry = require("../models/WorkEntry");

    const filter = { isDeleted: { $ne: true } };
    if (userId) filter.user   = userId;
    if (client) filter.client = new RegExp(`^${client.trim()}$`, 'i');
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t = new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte = t; }
    }

    const agg = await WorkEntry.aggregate([
      { $match: filter },
      { $group: {
          _id:        { client: "$client", project: "$project", user: "$user" },
          totalMins:  { $sum: "$timeTaken" },
          entryCount: { $sum: 1 },
      }},
      { $sort: { "_id.client": 1, "_id.project": 1, totalMins: -1 } },
    ]);

    if (!agg.length) return res.json({ success: true, data: [] });

    const userIds = [...new Set(agg.map(r => r._id.user.toString()))];
    const users   = await User.find({ _id: { $in: userIds } }).select("name monthlySalary salaryFactor workingHours");
    const userMap = {};
    users.forEach(u => { userMap[u._id.toString()] = u; });
    const STD_HRS = 176;

    const data = agg.map(r => {
      const u          = userMap[r._id.user.toString()] || {};
      const factor     = u.salaryFactor  > 0 ? u.salaryFactor  : 1;
      const workhrs    = u.workingHours  > 0 ? u.workingHours  : STD_HRS;
      const hourlyRate = u.monthlySalary > 0 ? parseFloat(((u.monthlySalary * factor) / workhrs).toFixed(2)) : 0;
      const totalHours = parseFloat((r.totalMins / 60).toFixed(4));
      return {
        client:       r._id.client   || "—",
        project:      r._id.project  || "",
        userId:       r._id.user,
        userName:     u.name || "Unknown",
        totalMinutes: r.totalMins,
        totalHours:   parseFloat(totalHours.toFixed(2)),
        entryCount:   r.entryCount,
        hourlyRate,
        totalCost:    parseFloat((totalHours * hourlyRate).toFixed(2)),
      };
    });

    res.json({ success: true, data });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// ── Excel exports for new reports ────────────────────────────────
async function exportReportToExcel(data, filename, columns, res) {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Report");
  ws.addRow(columns.map(c=>c.header));
  ws.getRow(1).font = { bold:true, color:{ argb:'FFFFFFFF' } };
  ws.getRow(1).fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FFB22222' } };
  data.forEach(r => ws.addRow(columns.map(c => r[c.key])));
  ws.columns = columns.map(c=>({ width: c.width||18 }));
  res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition",`attachment; filename="${filename}_${Date.now()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

router.get("/reports/client-user/export", adminOnly, async (req, res) => {
  try {
    // Reuse the same logic — inline call
    const { userId, client, from, to } = req.query;
    const User=require("../models/User"), WorkEntry=require("../models/WorkEntry");
    const filter={isDeleted:{$ne:true}};
    if(userId) filter.user=userId;
    if(client) filter.client=new RegExp(`^${client.trim()}$`,'i');
    if(from||to){filter.workDate={};if(from)filter.workDate.$gte=new Date(from);if(to){const t=new Date(to);t.setHours(23,59,59,999);filter.workDate.$lte=t;}}
    const agg=await WorkEntry.aggregate([{$match:filter},{$group:{_id:{client:"$client",user:"$user"},totalMins:{$sum:"$timeTaken"},entryCount:{$sum:1}}},{$sort:{"_id.client":1,totalMins:-1}}]);
    const userIds=[...new Set(agg.map(r=>r._id.user.toString()))];
    const users=await User.find({_id:{$in:userIds}}).select("name monthlySalary salaryFactor workingHours");
    const userMap={};users.forEach(u=>{userMap[u._id.toString()]=u;});
    const data=agg.map(r=>{const u=userMap[r._id.user.toString()]||{};const f=u.salaryFactor>0?u.salaryFactor:1,h=u.workingHours>0?u.workingHours:176,hr=u.monthlySalary>0?parseFloat(((u.monthlySalary*f)/h).toFixed(2)):0,hrs=r.totalMins/60;return{client:r._id.client||'—',userName:u.name||'Unknown',entries:r.entryCount,totalMinutes:r.totalMins,totalHours:parseFloat(hrs.toFixed(2)),hourlyRate:hr,totalCost:parseFloat((hrs*hr).toFixed(2))};});
    await exportReportToExcel(data,`ClientUser_Report`,[
      {header:'Client',key:'client',width:22},{header:'Employee',key:'userName',width:22},{header:'Entries',key:'entries',width:10},
      {header:'Total Minutes',key:'totalMinutes',width:14},{header:'Total Hours',key:'totalHours',width:12},{header:'Hourly Rate (₹)',key:'hourlyRate',width:16},{header:'Total Cost (₹)',key:'totalCost',width:16},
    ],res);
  } catch(e){res.status(500).json({success:false,message:e.message});}
});

router.get("/reports/client-project-user/export", adminOnly, async (req, res) => {
  try {
    const { userId, client, from, to } = req.query;
    const User=require("../models/User"), WorkEntry=require("../models/WorkEntry");
    const filter={isDeleted:{$ne:true}};
    if(userId) filter.user=userId;
    if(client) filter.client=new RegExp(`^${client.trim()}$`,'i');
    if(from||to){filter.workDate={};if(from)filter.workDate.$gte=new Date(from);if(to){const t=new Date(to);t.setHours(23,59,59,999);filter.workDate.$lte=t;}}
    const agg=await WorkEntry.aggregate([{$match:filter},{$group:{_id:{client:"$client",project:"$project",user:"$user"},totalMins:{$sum:"$timeTaken"},entryCount:{$sum:1}}},{$sort:{"_id.client":1,"_id.project":1,totalMins:-1}}]);
    const userIds=[...new Set(agg.map(r=>r._id.user.toString()))];
    const users=await User.find({_id:{$in:userIds}}).select("name monthlySalary salaryFactor workingHours");
    const userMap={};users.forEach(u=>{userMap[u._id.toString()]=u;});
    const data=agg.map(r=>{const u=userMap[r._id.user.toString()]||{};const f=u.salaryFactor>0?u.salaryFactor:1,h=u.workingHours>0?u.workingHours:176,hr=u.monthlySalary>0?parseFloat(((u.monthlySalary*f)/h).toFixed(2)):0,hrs=r.totalMins/60;return{client:r._id.client||'—',project:r._id.project||'',userName:u.name||'Unknown',entries:r.entryCount,totalMinutes:r.totalMins,totalHours:parseFloat(hrs.toFixed(2)),hourlyRate:hr,totalCost:parseFloat((hrs*hr).toFixed(2))};});
    await exportReportToExcel(data,`ClientProjectUser_Report`,[
      {header:'Client',key:'client',width:22},{header:'Project',key:'project',width:22},{header:'Employee',key:'userName',width:22},{header:'Entries',key:'entries',width:10},
      {header:'Total Minutes',key:'totalMinutes',width:14},{header:'Total Hours',key:'totalHours',width:12},{header:'Hourly Rate (₹)',key:'hourlyRate',width:16},{header:'Total Cost (₹)',key:'totalCost',width:16},
    ],res);
  } catch(e){res.status(500).json({success:false,message:e.message});}
});


// ══════════════════════════════════════════════════════════
// TASK TRACKING REPORT
// ══════════════════════════════════════════════════════════

// GET /api/admin/reports/task-tracking
router.get("/reports/task-tracking", adminOnly, async (req, res) => {
  try {
    const Task      = require("../models/Task");
    const WorkEntry = require("../models/WorkEntry");
    const { from, to, userId } = req.query;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to are required." });

    const fromD = new Date(from); fromD.setHours(0,0,0,0);
    const toD   = new Date(to);   toD.setHours(23,59,59,999);
    const now   = new Date();     now.setHours(0,0,0,0);

    // Use string match for assignedTo to avoid ObjectId constructor issues
    const filter = { isDeleted:false, deadline:{ $gte:fromD, $lte:toD } };
    if (userId) filter.assignedTo = userId;   // Mongoose auto-casts string → ObjectId

    const tasks = await Task.find(filter)
      .populate("assignedTo","name")
      .select("taskNumber client project description type status deadline completedAt assignDate createdAt assignedTo expectedTime")
      .sort({ assignedTo:1, deadline:1 });

    if (!tasks.length) return res.json({ success:true, data:[] });

    // Actual work minutes per task
    const taskIds = tasks.map(t => t._id);
    const workAgg = await WorkEntry.aggregate([
      { $match:{ task:{ $in:taskIds }, isDeleted:{ $ne:true } } },
      { $group:{ _id:"$task", totalMins:{ $sum:"$timeTaken" } } },
    ]);
    const workMap = {};
    workAgg.forEach(w => { workMap[w._id.toString()] = w.totalMins; });

    const fmtD = d => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "—";

    const data = tasks.map(t => {
      const dlDate = t.deadline    ? new Date(t.deadline)    : null;
      const caDate = t.completedAt ? new Date(t.completedAt) : null;
      const dlMid  = dlDate ? new Date(dlDate.setHours(0,0,0,0)) : null;
      const isOverdue = dlMid && dlMid < now && t.status !== "COMPLETE" && t.status !== "APPROVED";
      return {
        userId:       t.assignedTo?._id?.toString() || "",
        userName:     t.assignedTo?.name || "—",
        taskNumber:   t.taskNumber  || "—",
        client:       t.client      || "—",
        project:      t.project     || "—",
        description:  t.description || "—",
        type:         t.type        || "—",
        status:       t.status      || "—",
        assignDate:   fmtD(t.assignDate || t.createdAt),
        deadline:     fmtD(t.deadline),
        completedAt:  fmtD(t.completedAt),
        expectedTime: t.expectedTime || 0,
        actualMins:   workMap[t._id.toString()] || 0,
        isOverdue,
      };
    });

    res.json({ success:true, data });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/admin/reports/task-tracking/export
router.get("/reports/task-tracking/export", adminOnly, async (req, res) => {
  try {
    const Task      = require("../models/Task");
    const WorkEntry = require("../models/WorkEntry");
    const ExcelJS   = require("exceljs");

    const { from, to, userId } = req.query;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to required." });

    const fromD = new Date(from); fromD.setHours(0,0,0,0);
    const toD   = new Date(to);   toD.setHours(23,59,59,999);
    const now   = new Date();     now.setHours(0,0,0,0);

    const filter = { isDeleted:false, deadline:{ $gte:fromD, $lte:toD } };
    if (userId) filter.assignedTo = userId;  // Mongoose auto-casts

    const tasks = await Task.find(filter)
      .populate("assignedTo","name")
      .select("taskNumber client project description type status deadline completedAt assignDate createdAt assignedTo expectedTime")
      .sort({ assignedTo:1, deadline:1 });

    const taskIds = tasks.map(t => t._id);
    const workAgg = await WorkEntry.aggregate([
      { $match:{ task:{ $in:taskIds }, isDeleted:{ $ne:true } } },
      { $group:{ _id:"$task", totalMins:{ $sum:"$timeTaken" } } },
    ]);
    const workMap = {};
    workAgg.forEach(w => { workMap[w._id.toString()] = w.totalMins; });

    const fmtMins = m => {
      if (!m || m < 1) return "";
      const h = Math.floor(m/60), mn = m%60;
      return (h > 0 ? h+"h " : "") + (mn > 0 ? mn+"m" : "");
    };
    const fmtD = d => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "";

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Task Tracking");

    // Columns: Employee | Client | Project | Task # | Description | Assigned Date | Deadline | Status | Expected Time | Actual Time | Complete Date
    ws.addRow(["Employee","Client","Project","Task #","Description","Assigned Date","Deadline","Status","Expected Time","Actual Time","Complete Date"]);
    const hRow = ws.getRow(1);
    hRow.font = { bold:true, color:{ argb:"FFFFFFFF" } };
    hRow.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFB22222" } };
    hRow.alignment = { vertical:"middle", horizontal:"center" };

    tasks.forEach(t => {
      const dlDate = t.deadline    ? new Date(t.deadline)    : null;
      const caDate = t.completedAt ? new Date(t.completedAt) : null;
      const dlMid  = dlDate ? new Date(dlDate.setHours(0,0,0,0)) : null;
      const isOverdue  = dlMid && dlMid < now && t.status !== "COMPLETE" && t.status !== "APPROVED";
      const actualMins = workMap[t._id.toString()] || 0;
      const noExp      = !t.expectedTime || t.expectedTime < 1;

      const row = ws.addRow([
        t.assignedTo?.name || "—",
        t.client      || "—",
        t.project     || "—",
        t.taskNumber  || "—",
        t.description || "—",
        fmtD(t.assignDate || t.createdAt),
        fmtD(t.deadline),
        t.status      || "—",
        noExp ? "NOT SET" : fmtMins(t.expectedTime),
        fmtMins(actualMins) || "—",
        fmtD(t.completedAt),
      ]);

      if (noExp) {
        row.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFFD5D5" } };
        row.getCell(9).font = { bold:true, color:{ argb:"FFCC0000" } };
      }
      if (isOverdue) {
        row.getCell(7).font = { bold:true, color:{ argb:"FFCC0000" } };
      }
    });

    ws.columns = [
      {width:20},{width:20},{width:20},{width:12},{width:45},
      {width:14},{width:14},{width:18},{width:14},{width:12},{width:14},
    ];
    ws.getColumn(5).alignment = { wrapText:true, vertical:"top" };

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename="TaskTracking_${from}_${to}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});
// GET /api/admin/reports/work-report
router.get("/reports/work-report", adminOnly, async (req, res) => {
  try {
    const WorkEntry = require("../models/WorkEntry");
    const User      = require("../models/User");
    const { client, project, userId, from, to } = req.query;

    if (!client) return res.status(400).json({ success:false, message:"Client is required." });

    const filter = { isDeleted:{ $ne:true } };
    filter.client = new RegExp(`^${client.trim()}$`, "i");
    if (project) filter.project = new RegExp(`^${project.trim()}$`, "i");
    if (userId)  filter.user    = userId;
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t=new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte=t; }
    }

    const entries = await WorkEntry.find(filter)
      .populate("user", "name")
      .sort({ user:1, workDate:1 })
      .select("user workDate client project description timeTaken type");

    const fmtDate = d => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"2-digit",year:"numeric"}) : "—";
    const fmtHrs  = m => m ? parseFloat((m/60).toFixed(2)) : 0;

    const data = entries.map(e => ({
      userName:    e.user?.name || "—",
      date:        fmtDate(e.workDate),
      client:      e.client     || "—",
      project:     e.project    || "—",
      description: e.description|| "—",
      timeMins:    e.timeTaken  || 0,
      timeHours:   fmtHrs(e.timeTaken),
    }));

    const totalMins  = data.reduce((s,r) => s+r.timeMins, 0);
    const totalHours = fmtHrs(totalMins);

    res.json({ success:true, data, summary:{ totalEntries:data.length, totalMins, totalHours } });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/admin/reports/work-report/export  — Excel
router.get("/reports/work-report/export", adminOnly, async (req, res) => {
  try {
    const WorkEntry = require("../models/WorkEntry");
    const ExcelJS   = require("exceljs");
    const { client, project, userId, from, to } = req.query;

    if (!client) return res.status(400).json({ success:false, message:"Client is required." });

    const filter = { isDeleted:{ $ne:true } };
    filter.client = new RegExp(`^${client.trim()}$`, "i");
    if (project) filter.project = new RegExp(`^${project.trim()}$`, "i");
    if (userId)  filter.user    = userId;
    if (from || to) {
      filter.workDate = {};
      if (from) filter.workDate.$gte = new Date(from);
      if (to)   { const t=new Date(to); t.setHours(23,59,59,999); filter.workDate.$lte=t; }
    }

    const entries = await WorkEntry.find(filter)
      .populate("user","name")
      .sort({ user:1, workDate:1 })
      .select("user workDate client project description timeTaken");

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Work Report");

    // Title row
    ws.mergeCells("A1:F1");
    ws.getCell("A1").value = `Work Report — ${client}${project?' | '+project:''}${from?' | '+from:''}${to?' to '+to:''}`;
    ws.getCell("A1").font  = { bold:true, size:12, color:{ argb:"FFB22222" } };
    ws.getCell("A1").alignment = { horizontal:"center" };

    // Header
    ws.addRow(["User","Date","Client","Project","Details","Time (Hours)"]);
    const hRow = ws.getRow(2);
    hRow.font = { bold:true, color:{ argb:"FFFFFFFF" } };
    hRow.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFB22222" } };
    hRow.alignment = { vertical:"middle", horizontal:"center" };

    let prevUser = "", totalHours = 0, userHours = 0;

    entries.forEach((e,i) => {
      const name  = e.user?.name || "—";
      const hrs   = parseFloat(((e.timeTaken||0)/60).toFixed(2));
      totalHours += hrs; userHours += hrs;

      // User subtotal row when user changes
      if (prevUser && prevUser !== name) {
        const subRow = ws.addRow(["", `Sub-total: ${prevUser}`, "", "", "", userHours.toFixed(2)]);
        subRow.font = { bold:true, color:{ argb:"FF555555" } };
        subRow.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFF0F0F0" } };
        const hCell = subRow.getCell(6); hCell.numFmt='0.00';
        userHours = hrs;
      }
      prevUser = name;

      const row = ws.addRow([
        name,
        e.workDate ? new Date(e.workDate).toLocaleDateString("en-IN",{day:"2-digit",month:"2-digit",year:"numeric"}) : "—",
        e.client     || "—",
        e.project    || "—",
        e.description|| "—",
        hrs,
      ]);
      row.getCell(6).numFmt = "0.00";
      if (i%2===0) row.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFAFAFA" } };
    });

    // Last user subtotal
    if (prevUser) {
      const subRow = ws.addRow(["", `Sub-total: ${prevUser}`, "", "", "", userHours.toFixed(2)]);
      subRow.font = { bold:true, color:{ argb:"FF555555" } };
      subRow.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFF0F0F0" } };
      subRow.getCell(6).numFmt='0.00';
    }

    // Grand total
    const totRow = ws.addRow(["GRAND TOTAL", "", "", "", "", totalHours.toFixed(2)]);
    totRow.font  = { bold:true, color:{ argb:"FFFFFFFF" } };
    totRow.fill  = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFB22222" } };
    totRow.getCell(6).numFmt='0.00';

    ws.columns = [
      {width:20}, {width:14}, {width:20}, {width:22}, {width:50}, {width:14},
    ];
    ws.getColumn(5).alignment = { wrapText:true, vertical:"top" };
    ws.getColumn(6).alignment = { horizontal:"right" };

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename="WorkReport_${client.replace(/\s+/g,'_')}_${Date.now()}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});
module.exports = router;