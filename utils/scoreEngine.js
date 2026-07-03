/**
 * scoreEngine.js — SINGLE SOURCE OF TRUTH for scoring.
 *
 * Score = Base + Task Score − Late Penalty − Attendance Penalty + Admin Bonus/Penalty
 *         clamped to [0, 100]
 *
 * Task Score (all proportional, mutually exclusive buckets):
 *   Base          : always added (even with 0 tasks)
 *   Approved      : (approved / total) × pts_approved
 *   Completed     : (completed / total) × pts_completed
 *   ApprovalPend  : (approvalPend / total) × pts_approval_pend
 *   Pending/WIP   : 0 contribution
 *   Late penalty  : (late_count / total) × pts_late  [subtracted]
 *
 * Attendance Penalty (per calendar working day, excl. Sundays/Holidays only):
 *   Weekday (Mon–Fri): logged work < weekday_target → −att_penalty pts
 *   Saturday         : logged work < saturday_target → −att_penalty pts
 *   Leave days (approved or not) ARE included — penalty applies to all working days
 *
 * Admin Bonus/Penalty (C5): −50 to +10 (manual override)
 *
 * All parameters configurable via AppSetting.
 */

const WorkEntry    = require("../models/WorkEntry");
const Task         = require("../models/Task");
const Attendance   = require("../models/Attendance");
const Holiday      = require("../models/Holiday");
const LeaveRequest = require("../models/LeaveRequest");
const AppSetting   = require("../models/AppSetting");

// ── Date helpers ─────────────────────────────────────────────────
function localKey(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}`;
}
function toDateKey(d) { return localKey(d); }

function dateOnly(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

function isWorkingDay(dateKey, holidayDates) {
  const dow = new Date(dateKey + "T00:00:00").getDay();
  return dow !== 0 && !holidayDates.has(dateKey);
}

function isSaturday(dateKey) {
  return new Date(dateKey + "T00:00:00").getDay() === 6;
}

function countWorkingDays(from, to, holidayDates) {
  let count = 0;
  const cur = new Date(from); cur.setHours(0,0,0,0);
  const end = new Date(to);   end.setHours(0,0,0,0);
  while (cur <= end) {
    if (isWorkingDay(localKey(cur), holidayDates)) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

function dayTarget(dateKey, cfg) {
  const dow = new Date(dateKey + "T00:00:00").getDay();
  if (dow === 0) return 0;
  if (dow === 6) return cfg.satTarget;
  return cfg.wdTarget;
}

function sumTargetMins(from, to, holidayDates, cfg) {
  let total = 0;
  const cur = new Date(from); cur.setHours(0,0,0,0);
  const end = new Date(to);   end.setHours(0,0,0,0);
  while (cur <= end) {
    const dk = localKey(cur);
    if (isWorkingDay(dk, holidayDates)) total += dayTarget(dk, cfg);
    cur.setDate(cur.getDate() + 1);
  }
  return total;
}

// ── Load all score settings from DB ──────────────────────────────
async function loadScoreConfig() {
  const keys = [
    "score.base",
    "score.task.approved",
    "score.task.completed",
    "score.task.approval_pending",
    "score.task.late_penalty",
    "score.task.single_work_zero",    // 1-entry tasks get 0 pts
    "score.task.no_exptime_zero",     // no expected time → 0 pts
    "score.task.overtime_penalty",    // penalty when actual > expected time
    "score.att.weekday_target",
    "score.att.saturday_target",
    "score.att.low_penalty",
    "salary.workhours.weekday",
    "salary.workhours.saturday",
  ];
  const docs = await AppSetting.find({ key: { $in: keys } });
  const map = {};
  docs.forEach(d => { map[d.key] = Number(d.value); });

  return {
    base:           map["score.base"]                ?? 30,
    ptsApproved:    map["score.task.approved"]       ?? 70,
    ptsCompleted:   map["score.task.completed"]      ?? 60,
    ptsApprovalPend:map["score.task.approval_pending"]?? 50,
    ptsLatePenalty: map["score.task.late_penalty"]   ?? 15,
    wdTarget:       map["score.att.weekday_target"]  ?? (map["salary.workhours.weekday"]  ?? 420),
    satTarget:      map["score.att.saturday_target"] ?? (map["salary.workhours.saturday"] ?? 240),
    attPenalty:          map["score.att.low_penalty"]         ?? 1,
    singleWorkZero:      map["score.task.single_work_zero"]    ?? 1,
    noExpTimeZero:       map["score.task.no_exptime_zero"]     ?? 1,   // 1=enabled
    ptsOvertimePenalty:  map["score.task.overtime_penalty"]    ?? 5,
  };
}

// ── Task Score ────────────────────────────────────────────────────
// taskWorkMap: { taskId_string → { count: N, totalMins: M } }
function computeTaskScore(tasks, monthEnd, todayMidnight, cfg, taskWorkMap = {}) {
  const total = tasks.length;

  if (total === 0) {
    return {
      taskScore: 0,
      detail: { total:0, approved:0, completed:0, approvalPend:0, pendingWip:0,
                late:0, singleWork:0, overtime:0 },
    };
  }

  const evalPoint = dateOnly(monthEnd <= todayMidnight ? monthEnd : todayMidnight);

  let approved = 0, completed = 0, approvalPend = 0, pendingWip = 0,
      late = 0, singleWork = 0, overtime = 0, noExpTime = 0;

  for (const t of tasks) {
    const deadline    = t.deadline    ? dateOnly(t.deadline)    : null;
    const completedAt = t.completedAt ? dateOnly(t.completedAt) : null;
    const isDone      = t.status === "COMPLETE" || t.status === "APPROVED";

    const tw = taskWorkMap[t._id.toString()] || { count:0, totalMins:0 };

    // Rule 1: single work entry on a done task → 0 contribution
    const isSingleWork  = isDone && tw.count === 1 && cfg.singleWorkZero;

    // Rule 3: no expected time on ANY scoring task (APPROVED/COMPLETE/APPROVALPENDING) → 0 pts
    const isScoring     = isDone || t.status === "APPROVALPENDING";
    const isNoExpTime   = isScoring && !(t.expectedTime > 0) && cfg.noExpTimeZero;

    // Rule 2: overtime — actual > expected, OR no expected time set
    const hasOvertime   = isDone && (
      !(t.expectedTime > 0) ||           // no expected time → overtime
      tw.totalMins > t.expectedTime       // actual exceeds expected
    );

    if (isDone) {
      const doneOn = completedAt || evalPoint;
      if (deadline && doneOn > deadline) late++;
      if (hasOvertime) overtime++;
    }

    if (isSingleWork || isNoExpTime) {
      // Zero-contribution bucket (Rule 1 or Rule 3)
      if (isNoExpTime) noExpTime++;
      else              singleWork++;
    } else if (t.status === "APPROVED")        approved++;
    else if   (t.status === "COMPLETE")        completed++;
    else if   (t.status === "APPROVALPENDING") approvalPend++;   // only reaches here if expectedTime is set
    else                                        pendingWip++;
  }

  const taskScore =
      (approved     / total) * cfg.ptsApproved
    + (completed    / total) * cfg.ptsCompleted
    + (approvalPend / total) * cfg.ptsApprovalPend
    - (late         / total) * cfg.ptsLatePenalty
    - (overtime     / total) * cfg.ptsOvertimePenalty;   // Rule 2 penalty

  return {
    taskScore,
    detail: { total, approved, completed, approvalPend, pendingWip,
              late, singleWork, noExpTime, overtime },
  };
}

// ── Attendance Penalty ────────────────────────────────────────────
// −1 pt per working day where logged work < target
// Sundays and holidays are EXCLUDED
// ALL leave days (approved or not) ARE included — no exceptions
function computeAttendancePenalty(workEntries, monthStart, todayMidnight, holidayDates, leaveDayKeys, cfg) {
  // Build day-level logged minutes map
  const dayMins = {};
  for (const e of workEntries) {
    const dk = localKey(new Date(e.workDate));
    dayMins[dk] = (dayMins[dk] || 0) + (e.timeTaken || 0);
  }

  let penalty = 0;
  let lowDays = 0;
  let eligibleDays = 0;

  const cur = new Date(monthStart); cur.setHours(0,0,0,0);
  while (cur <= todayMidnight) {
    const dk = localKey(cur);

    // Skip only: Sundays and Holidays
    if (!isWorkingDay(dk, holidayDates)) {
      cur.setDate(cur.getDate() + 1);
      continue;
    }

    eligibleDays++;
    const target = dayTarget(dk, cfg);
    const logged = dayMins[dk] || 0;

    if (logged < target) {
      penalty += cfg.attPenalty;
      lowDays++;
    }

    cur.setDate(cur.getDate() + 1);
  }

  return { attendancePenalty: penalty, lowDays, eligibleDays };
}

// ── Haversine (kept for backward compat if used elsewhere) ───────
function haversineMetres(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = x => x * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat/2)**2 +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// ── Build period context ──────────────────────────────────────────
async function buildPeriodContext(year, mon) {
  const now        = new Date();
  const monthStart = new Date(year, mon, 1);
  const monthEnd   = new Date(year, mon+1, 0, 23, 59, 59, 999);
  const isCurrent  = now.getFullYear() === year && now.getMonth() === mon;
  const todayEnd   = isCurrent
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
    : monthEnd;
  const todayMidnight = new Date(todayEnd); todayMidnight.setHours(0,0,0,0);

  const holidays     = await Holiday.find({ date:{ $gte:monthStart, $lte:monthEnd } });
  const holidayDates = new Set(holidays.map(h => localKey(h.date)));

  const cfg         = await loadScoreConfig();
  const workingDays = countWorkingDays(monthStart, todayMidnight, holidayDates);
  const targetMins  = sumTargetMins(monthStart, todayMidnight, holidayDates, cfg);

  return { monthStart, today:todayEnd, todayMidnight, holidayDates, workingDays, targetMins, holidays, cfg };
}

// ── Main scoring function ────────────────────────────────────────
async function scoreForUser(userId, ctx) {
  const { monthStart, today, todayMidnight, holidayDates, workingDays, cfg } = ctx;
  const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth()+1, 0, 23, 59, 59, 999);
  const monthStr = `${monthStart.getFullYear()}-${String(monthStart.getMonth()+1).padStart(2,"0")}`;

  // ── Approved leave days ──────────────────────────────────────
  const leaveRecs = await LeaveRequest.find({
    user: userId, status: "APPROVED",
    fromDate: { $lte: monthEnd }, toDate: { $gte: monthStart },
  });
  const leaveDayKeys     = new Set();
  const leaveHalfDayKeys = new Set();
  leaveRecs.forEach(lr => {
    const lc = new Date(dateOnly(lr.fromDate));
    const le = dateOnly(lr.toDate);
    while (lc <= le) {
      const dk = localKey(lc), dow = lc.getDay();
      if (dow !== 0 && !holidayDates.has(dk)) {
        leaveDayKeys.add(dk);
        if (lr.isHalfDay) leaveHalfDayKeys.add(dk);
      }
      lc.setDate(lc.getDate() + 1);
    }
  });

  const [workEntries, tasks, attRecs] = await Promise.all([
    WorkEntry.find({ user:userId, workDate:{ $gte:monthStart, $lte:today }, isDeleted:false }),
    Task.find({ assignedTo:userId, isDeleted:false, deadline:{ $gte:monthStart, $lte:monthEnd } }),
    Attendance.find({ user:userId, date:{ $gte:monthStart, $lte:today }, isDeleted:false }),
  ]);

  // ── Build work-entry map per task ───────────────────────────
  // taskWorkMap: taskId → { count, totalMins }
  const taskWorkMap = {};
  for (const e of workEntries) {
    if (!e.task) continue;
    const tid = e.task.toString();
    if (!taskWorkMap[tid]) taskWorkMap[tid] = { count:0, totalMins:0 };
    taskWorkMap[tid].count++;
    taskWorkMap[tid].totalMins += (e.timeTaken || 0);
  }

  // ── Task score ───────────────────────────────────────────────
  const { taskScore, detail: taskDetail } = computeTaskScore(tasks, monthEnd, todayMidnight, cfg, taskWorkMap);

  // ── Attendance penalty ───────────────────────────────────────
  const { attendancePenalty, lowDays, eligibleDays } =
    computeAttendancePenalty(workEntries, monthStart, todayMidnight, holidayDates, leaveDayKeys, cfg);

  // ── Admin bonus/penalty (C5) ─────────────────────────────────
  // ── Final score ──────────────────────────────────────────────
  const raw   = cfg.base + taskScore - attendancePenalty;
  const score = Math.max(0, Math.min(Math.round(raw * 10) / 10, 100));
  const si    = Math.round(score);
  const grade = si>=90?"S":si>=80?"A+":si>=70?"A":si>=60?"B+":si>=50?"B":si>=40?"C":"D";

  // ── Attendance stats (from records, for display) ──────────────
  const attMap = {};
  attRecs.forEach(a => { attMap[localKey(a.date || a.checkIn)] = a; });
  let attDays = 0, absentDays = 0, lateDays = 0;
  const cur2 = new Date(monthStart); cur2.setHours(0,0,0,0);
  while (cur2 <= todayMidnight) {
    const dk = localKey(cur2);
    if (isWorkingDay(dk, holidayDates) && !leaveDayKeys.has(dk)) {
      const att = attMap[dk];
      if (att?.checkIn && att?.checkOut) {
        attDays++;
        const ci = new Date(att.checkIn);
        if ((ci.getHours()*60 + ci.getMinutes()) > (10*60+15)) lateDays++;
      } else if (cur2 <= todayMidnight) {
        absentDays++;
      }
    }
    cur2.setDate(cur2.getDate() + 1);
  }

  return {
    score, grade,
    // Score breakdown
    base:         cfg.base,
    taskScore:    Math.round(taskScore * 10) / 10,
    attPenalty:   Math.round(attendancePenalty * 10) / 10,
    // Task detail
    taskDetail,
    tasksTotal:    tasks.length,
    tasksApproved: taskDetail.approved,
    tasksComplete: taskDetail.completed,
    tasksApproval: taskDetail.approvalPend,
    tasksPendingWip: taskDetail.pendingWip,
    tasksLate:        taskDetail.late,
    tasksSingleWork:  taskDetail.singleWork,
    tasksNoExpTime:   taskDetail.noExpTime,
    tasksOvertime:    taskDetail.overtime,
    tasksOnTime:     taskDetail.approved + taskDetail.completed + taskDetail.approvalPend - taskDetail.late,
    tasksOverdue:    tasks.filter(t => {
      if (t.status === 'COMPLETE' || t.status === 'APPROVED') return false;
      if (!t.deadline) return false;
      const dl = new Date(t.deadline); dl.setHours(0,0,0,0);
      return dl < todayMidnight;
    }).length,
    // Attendance detail
    attDays, absentDays, lateDays,
    attPct:   workingDays > 0 ? Math.round((attDays/workingDays)*100) : 0,
    lowDays, eligibleDays,
    // Work detail
    totalEntries: workEntries.length,
    totalMins:    workEntries.reduce((s,e)=>s+(e.timeTaken||0),0),
    workingDays,
    targetMins:   ctx.targetMins,
    daysLogged:   new Set(workEntries.map(e=>localKey(e.workDate))).size,
    // Leave detail
    leaveDays:     (leaveDayKeys.size - leaveHalfDayKeys.size) + (leaveHalfDayKeys.size * 0.5),
    leaveFullDays: leaveDayKeys.size - leaveHalfDayKeys.size,
    leaveHalfDays: leaveHalfDayKeys.size,
    // Config used (for transparency)
    scoreConfig: cfg,
  };
}

module.exports = {
  scoreForUser, buildPeriodContext,
  countWorkingDays, sumTargetMins, toDateKey, dayTarget,
};
