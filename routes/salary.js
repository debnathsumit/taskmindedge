const express      = require("express");
const router       = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const SalaryRecord = require("../models/SalaryRecord");
const User         = require("../models/User");
const Attendance   = require("../models/Attendance");
const Holiday      = require("../models/Holiday");
const LeaveRequest = require("../models/LeaveRequest");

router.use(protect, adminOnly);

// ── Helpers ──────────────────────────────────────────────────────
function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function ptaxSlab(gross) {
  // Professional Tax slabs (general India)
  if (gross <= 10000)  return 0;
  if (gross <= 15000)  return 110;
  if (gross <= 25000)  return 130;
  if (gross <= 40000)  return 150;
  return 200;
}

async function calcSalary(userId, year, monthNum, generatedBy, overrides = {}) {
  const WorkEntry = require("../models/WorkEntry");
  const monthStr   = `${year}-${String(monthNum).padStart(2,"0")}`;
  const monthStart = new Date(year, monthNum-1, 1);  monthStart.setHours(0,0,0,0);
  const monthEnd   = new Date(year, monthNum, 0, 23,59,59,999);

  const user = await User.findById(userId).select("name email mobile monthlySalary");
  if (!user) throw new Error("User not found.");

  const monthlySalary = overrides.monthlySalary ?? user.monthlySalary ?? 0;

  // Holidays in month
  const holidays = await Holiday.find({ date:{ $gte:monthStart, $lte:monthEnd } });
  const holidayKeys = new Set(holidays.map(h => localKey(new Date(h.date))));

  // Working days & target minutes (excl. Sunday + holidays)
  let workingDays = 0, targetMins = 0;
  const cur = new Date(monthStart);
  while (cur <= monthEnd) {
    const dk = localKey(cur), dow = cur.getDay();
    if (dow !== 0 && !holidayKeys.has(dk)) {
      workingDays++;
      targetMins += (dow === 6 ? 300 : 510);
    }
    cur.setDate(cur.getDate()+1);
  }

  // Attendance — for present days count only
  const attRecs = await Attendance.find({
    user: userId, date:{ $gte:monthStart, $lte:monthEnd }, isDeleted:false,
  });
  const attMap    = {};
  attRecs.forEach(a => { attMap[localKey(new Date(a.date))] = a; });
  const presentDays = attRecs.filter(a => a.checkIn).length;

  // Approved leaves
  const leaveRecs = await LeaveRequest.find({
    user: userId, status:"APPROVED",
    fromDate:{ $lte:monthEnd }, toDate:{ $gte:monthStart },
  });
  const leaveDayKeys = new Set();
  leaveRecs.forEach(lr => {
    const ls = new Date(lr.fromDate), le = new Date(lr.toDate);
    const lc = new Date(ls);
    while (lc <= le) {
      const dk = localKey(lc), dow = lc.getDay();
      if (dow !== 0 && !holidayKeys.has(dk)) leaveDayKeys.add(dk);
      lc.setDate(lc.getDate()+1);
    }
  });
  const leaveDays = leaveDayKeys.size;

  // Absent days (no attendance + no approved leave)
  let absentDays = 0;
  const today   = new Date(); today.setHours(23,59,59,999);
  const evalEnd = monthEnd < today ? monthEnd : today;
  const day = new Date(monthStart);
  while (day <= evalEnd) {
    const dk = localKey(day), dow = day.getDay();
    if (dow !== 0 && !holidayKeys.has(dk) && !attMap[dk] && !leaveDayKeys.has(dk)) absentDays++;
    day.setDate(day.getDate()+1);
  }

  // ── Actual hours from WORK ENTRIES (not attendance) ──────────
  const workEntries = await WorkEntry.find({
    user: userId, workDate:{ $gte:monthStart, $lte:monthEnd }, isDeleted:false,
  }).select("timeTaken");
  const workMins = workEntries.reduce((s,e) => s + (e.timeTaken||0), 0);

  // Approved leave minutes
  let leaveMins = 0;
  leaveDayKeys.forEach(dk => {
    const d   = new Date(dk + 'T00:00:00');
    leaveMins += (d.getDay() === 6 ? 300 : 510);
  });

  // Admin can override actualMins — if set, use that; otherwise auto
  const autoActualMins = workMins + leaveMins;
  const actualMins = overrides.actualMinsOverride != null
    ? parseFloat(overrides.actualMinsOverride)
    : autoActualMins;

  // ── Salary calculation based on work hours ratio ──────────────
  // Per-minute salary = monthly salary / target minutes
  // Gross = (actualMins / targetMins) * monthlySalary  (capped at monthlySalary)
  // Absent deduction = monthlySalary - gross
  const perMinSalary  = targetMins > 0 ? monthlySalary / targetMins : 0;
  const earnedSalary  = Math.min(Math.round(perMinSalary * actualMins), monthlySalary);
  const absentDeduct  = Math.round(monthlySalary - earnedSalary);
  const perDaySalary  = workingDays > 0 ? Math.round(monthlySalary / workingDays) : 0;
  const grossSalary   = earnedSalary;
  const ptax          = ptaxSlab(grossSalary);
  const esi           = grossSalary <= 21000 ? Math.round(grossSalary * 0.0075) : 0;
  const otherDeduct   = overrides.otherDeduct      ?? 0;
  const otherDeductNote = overrides.otherDeductNote ?? "";
  const remark        = overrides.remark   ?? "";
  const status        = overrides.status   ?? "Draft";
  const totalDeduction = ptax + esi + otherDeduct;
  const netSalary     = Math.round(grossSalary - totalDeduction);

  return {
    user: userId, month: monthStr, year, monthNum,
    monthlySalary, workingDays, presentDays, absentDays, leaveDays,
    perDaySalary,
    targetMins, actualMins, workMins, leaveMins,
    actualMinsOverride: overrides.actualMinsOverride ?? null,
    absentDeduct, ptax, esi,
    otherDeduct, otherDeductNote,
    grossSalary, totalDeduction, netSalary,
    generatedBy, remark, status,
  };
}

// ── POST /api/salary/generate — generate (upsert) salary for a month ──
router.post("/generate", async (req, res) => {
  try {
    const { year, month, userIds, otherDeduct, otherDeductNote, remark, status } = req.body;
    if (!year || !month) return res.status(400).json({ success:false, message:"year and month required." });
    const monthNum = parseInt(month);
    const users = userIds?.length
      ? await User.find({ _id:{ $in:userIds }, isActive:true })
      : await User.find({ isActive:true });

    const results = await Promise.all(users.map(async u => {
      const overrides = { otherDeduct:0, otherDeductNote:"", remark:"", status:"Draft", actualMinsOverride: null };
      const existing = await SalaryRecord.findOne({ user:u._id, month:`${year}-${String(monthNum).padStart(2,"0")}` });
      if (existing) {
        overrides.otherDeduct          = existing.otherDeduct;
        overrides.otherDeductNote      = existing.otherDeductNote;
        overrides.remark               = existing.remark;
        overrides.status               = existing.status;
        overrides.actualMinsOverride   = existing.actualMinsOverride ?? null;
      }
      if (otherDeduct != null) overrides.otherDeduct = parseFloat(otherDeduct)||0;
      if (otherDeductNote)     overrides.otherDeductNote = otherDeductNote;
      if (remark)              overrides.remark = remark;
      if (status)              overrides.status = status;

      const data = await calcSalary(u._id, parseInt(year), monthNum, req.user._id, overrides);
      const doc  = await SalaryRecord.findOneAndUpdate(
        { user:u._id, month:data.month },
        { $set: data },
        { upsert:true, new:true, setDefaultsOnInsert:true }
      );
      return { userId:u._id, name:u.name, ...data };
    }));

    res.json({ success:true, message:`Salary generated for ${results.length} employees.`, data:results });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── GET /api/salary?month=YYYY-MM — list all salary records for a month ──
router.get("/", async (req, res) => {
  try {
    const { month } = req.query;
    const filter = month ? { month } : {};
    const records = await SalaryRecord.find(filter)
      .populate("user", "name email mobile")
      .populate("generatedBy", "name")
      .sort({ "user.name":1 });
    res.json({ success:true, data:records });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── PUT /api/salary/:id — update individual record (other deduct, remark, status) ──
router.put("/:id", async (req, res) => {
  try {
    const rec = await SalaryRecord.findById(req.params.id);
    if (!rec) return res.status(404).json({ success:false, message:"Record not found." });

    const { otherDeduct, otherDeductNote, remark, status, monthlySalary, actualMinsOverride } = req.body;
    if (otherDeduct        != null) rec.otherDeduct          = parseFloat(otherDeduct)||0;
    if (otherDeductNote    != null) rec.otherDeductNote      = otherDeductNote;
    if (remark             != null) rec.remark               = remark;
    if (status             != null) rec.status               = status;
    if (actualMinsOverride !== undefined) rec.actualMinsOverride = actualMinsOverride === '' || actualMinsOverride === null ? null : parseFloat(actualMinsOverride)||0;

    // Recalculate salary when actualMins or monthlySalary changes
    if (actualMinsOverride !== undefined || monthlySalary != null) {
      const data = await calcSalary(rec.user, rec.year, rec.monthNum, req.user._id, {
        monthlySalary:       monthlySalary != null ? parseFloat(monthlySalary) : undefined,
        actualMinsOverride:  rec.actualMinsOverride,
        otherDeduct:         rec.otherDeduct,
        otherDeductNote:     rec.otherDeductNote,
        remark:              rec.remark,
        status:              rec.status,
      });
      Object.assign(rec, data);
    } else {
      // Recalculate totals with updated deductions
      rec.totalDeduction = rec.ptax + rec.esi + rec.otherDeduct;
      rec.netSalary      = Math.round(rec.grossSalary - rec.totalDeduction);
    }

    await rec.save();
    res.json({ success:true, message:"Salary record updated.", data:rec });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── GET /api/salary/months — list all months that have salary records ──
router.get("/months", async (req, res) => {
  try {
    const months = await SalaryRecord.distinct("month");
    res.json({ success:true, data:months.sort().reverse() });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── PUT /api/salary/user/:userId/salary — update monthly salary on user ──
router.put("/user/:userId/salary", async (req, res) => {
  try {
    const { monthlySalary } = req.body;
    const u = await User.findByIdAndUpdate(req.params.userId, { monthlySalary: parseFloat(monthlySalary)||0 }, { new:true });
    if (!u) return res.status(404).json({ success:false, message:"User not found." });
    res.json({ success:true, message:"Salary updated.", data:{ monthlySalary:u.monthlySalary } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
