/**
 * salaryEngine.js — Single source of truth for salary accumulation logic
 *
 * Attendance  (0–50) per day
 * Work Hours  (0–50) per day
 * Bonus       monetary top-up at month end (fills deficiency)
 *
 * Formula:
 *   Day Score   = A + W  (0–100)
 *   Daily Base  = (Day Score × Per-Day Rate) / 100
 *   Bonus Earned= Σ bonus_mins × Per-Min Rate × Multiplier
 *   Bonus Applied = min(Bonus Earned, Deficiency)
 *   Monthly Gross = Total Base + Bonus Applied  (≤ Monthly Salary)
 */

const Attendance   = require('../models/Attendance');
const WorkEntry    = require('../models/WorkEntry');
const LeaveRequest = require('../models/LeaveRequest');
const Holiday      = require('../models/Holiday');
const AppSetting   = require('../models/AppSetting');

// ── Helpers ──────────────────────────────────────────────────────
const lKey = d => {
  const dt = d instanceof Date ? d : new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
};

// dayTarget now accepts settings; falls back to defaults if not passed
const dayTarget = (dow, settings) => {
  if (dow === 6) return settings?.TGT_SAT     || 270;
  return               settings?.TGT_WEEKDAY  || 510;
};

function havDist(a, b) {
  if (!a?.lat || !a?.lng || !b?.lat || !b?.lng) return null;
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const aa = Math.sin(dLat/2)**2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1-aa));
}

// ── Load admin settings ──────────────────────────────────────────
async function loadSalarySettings() {
  const [mismatchDoc, multiplierDoc, minMinsDoc, weekdayHrsDoc, satHrsDoc, lateDeductDoc] = await Promise.all([
    AppSetting.findOne({ key: 'attendance.mismatch.metres' }),
    AppSetting.findOne({ key: 'salary.bonus.multiplier' }),
    AppSetting.findOne({ key: 'salary.bonus.min.minutes' }),
    AppSetting.findOne({ key: 'salary.workhours.weekday' }),
    AppSetting.findOne({ key: 'salary.workhours.saturday' }),
    AppSetting.findOne({ key: 'salary.late.deduction.pct' }),
  ]);
  return {
    MISMATCH_M  : mismatchDoc?.value  > 0 ? Number(mismatchDoc.value)  : 500,
    MULTIPLIER  : multiplierDoc?.value > 0 ? Number(multiplierDoc.value): 1.5,
    MIN_BONUS_M : minMinsDoc?.value   > 0 ? Number(minMinsDoc.value)   : 15,
    TGT_WEEKDAY : weekdayHrsDoc?.value > 0 ? Number(weekdayHrsDoc.value): 510,  // default 8.5h
    TGT_SAT       : satHrsDoc?.value    > 0 ? Number(satHrsDoc.value)    : 270,  // default 4.5h
    LATE_DEDUCT_PCT: lateDeductDoc?.value > 0 ? Number(lateDeductDoc.value) : 10,   // default 10%
  };
}

// ── Core per-day calculator ──────────────────────────────────────
/**
 * @param {object} opts
 * @param {string}  opts.dk          - date key YYYY-MM-DD
 * @param {number}  opts.dow         - day of week (0=Sun, 6=Sat)
 * @param {number}  opts.tgt         - target minutes for the day
 * @param {object}  opts.att         - attendance record (or null)
 * @param {boolean} opts.onLeave     - is approved leave (full day)
 * @param {boolean} opts.halfDay     - half-day leave
 * @param {boolean} opts.isHoliday   - public holiday
 * @param {number}  opts.logged      - work minutes logged
 * @param {number}  opts.lateCount   - running late counter (modified in place)
 * @param {object}  opts.settings    - { MISMATCH_M, MULTIPLIER, MIN_BONUS_M }
 * @returns {object} { A, W, baseScore, bonusMins, note, lateCount, isLate3rd }
 */
function calcDay({ dk, dow, tgt, att, onLeave, halfDay, isHoliday, logged, lateCount, settings }) {
  const { MISMATCH_M, MIN_BONUS_M } = settings;
  const isSun = dow === 0;
  const isSat = dow === 6;

  let A = 0, W = 0, note = '', isLate3rd = false, newLateCount = lateCount;

  // ── Off days: Sunday, Holiday, Approved Full Leave ──────────────
  if (isSun || (isHoliday && !att?.checkIn && !onLeave) || (onLeave && !halfDay)) {
    A    = 50;
    W    = 50;
    note = onLeave ? 'Approved Leave' : isHoliday ? 'Holiday' : 'Sunday';

    // Bonus on off days (worked on holiday/leave/Sunday)
    const BONUS_OFF_THR = 120;   // > 2h
    const extra = logged - BONUS_OFF_THR;
    const bonusMins = extra >= MIN_BONUS_M ? extra : 0;
    return { A:50, W:50, baseScore:100, bonusMins, note, lateCount:newLateCount, isLate3rd:false };
  }

  // ── Working days ─────────────────────────────────────────────────
  const hasIn  = !!att?.checkIn;
  const hasOut = !!att?.checkOut;

  // No check-in OR no check-out → Absent
  if (!hasIn || !hasOut) {
    note = !hasIn ? (halfDay ? 'Half-Day Leave' : 'Absent') : 'No check-out (Absent)';
    return { A:0, W:0, baseScore:0, bonusMins:0, note, lateCount:newLateCount, isLate3rd:false };
  }

  // Location mismatch → Absent
  const dist = havDist(att.checkInLocation, att.checkOutLocation);
  if (dist !== null && dist > MISMATCH_M) {
    note = `Location mismatch (${Math.round(dist)}m)`;
    return { A:0, W:0, baseScore:0, bonusMins:0, note, lateCount:newLateCount, isLate3rd:false };
  }

  // ── A: Attendance from check-in time ─────────────────────────────
  const ci    = new Date(att.checkIn);
  const ciMins= ci.getHours() * 60 + ci.getMinutes();
  const T_OK  = 10 * 60 + 15;   // 10:15
  const T_LATE= 10 * 60 + 30;   // 10:30
  const T_HALF= 11 * 60 + 30;   // 11:30

  if (ciMins <= T_OK) {
    A    = 50;
    note = 'Present';
  } else if (ciMins <= T_LATE) {
    // Late
    newLateCount++;
    isLate3rd = (newLateCount % 3 === 0);   // 3rd, 6th, 9th...
    A    = 40;
    note = `Late #${newLateCount}${isLate3rd ? ' (3rd rule)' : ''}`;
  } else if (ciMins <= T_HALF) {
    A    = 25;
    note = halfDay ? 'Half-Day Leave' : 'Half Day';
  } else {
    A    = 0;
    note = 'Leave (late arrival)';
  }

  // Half-day approved leave: override A to 50 for the leave half + proportional for worked half
  if (halfDay && onLeave === false) {
    // Already handled above via halfDay flag in note
  }

  // ── W: Working hours ──────────────────────────────────────────────
  const effTgt = halfDay ? Math.round(tgt / 2) : tgt;
  const pctW   = effTgt > 0 ? logged / effTgt : 0;

  if (A === 0) {
    W = 0;   // absent → no work points
  } else if (pctW >= 1.0) W = 50;
  else if (pctW >= 0.75)  W = 37;
  else if (pctW >= 0.50)  W = 25;
  else                    W = 0;

  // 3rd-late rule: W deducted by admin-configured %
  if (isLate3rd && W > 0) {
    const deductPct = settings.LATE_DEDUCT_PCT || 10;
    W = Math.round(W * (1 - deductPct / 100) * 10) / 10;
  }

  // ── Bonus minutes ─────────────────────────────────────────────────
  const BONUS_THR = isSat ? (settings.TGT_SAT||270) + 30 : (settings.TGT_WEEKDAY||510) + 30;  // 30 min beyond target
  const extra = logged - BONUS_THR;
  const bonusMins = extra >= MIN_BONUS_M ? extra : 0;

  return {
    A: Math.round(A * 10) / 10,
    W: Math.round(W * 10) / 10,
    baseScore: Math.min(A + W, 100),
    bonusMins,
    note,
    lateCount: newLateCount,
    isLate3rd,
  };
}

// ── Main accumulation function ────────────────────────────────────
async function computeSalaryAccumulation(userId, monthlySalary, year, month) {
  const monthStart = new Date(year, month-1, 1); monthStart.setHours(0,0,0,0);
  const monthEnd   = new Date(year, month,   0, 23,59,59,999);
  const now        = new Date();
  const todayKey   = lKey(now);
  const isCurrentM = now.getFullYear()===year && now.getMonth()===month-1;
  const cutoffEnd  = isCurrentM
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23,59,59,999)
    : monthEnd;

  const settings = await loadSalarySettings();

  const [attRecs, workEntries, leaveRecs, holidays] = await Promise.all([
    Attendance.find({ user:userId, isDeleted:false, date:{$gte:monthStart,$lte:cutoffEnd} }),
    WorkEntry.find({ user:userId, workDate:{$gte:monthStart,$lte:cutoffEnd}, isDeleted:false }).select('workDate timeTaken'),
    LeaveRequest.find({ user:userId, status:'APPROVED', fromDate:{$lte:monthEnd}, toDate:{$gte:monthStart} }),
    Holiday.find({ date:{$gte:monthStart,$lte:monthEnd} }),
  ]);

  // Build lookup maps
  const attMap = {};
  attRecs.forEach(a => {
    const dk = lKey(new Date(a.checkIn || a.date));
    attMap[dk] = a;
  });

  const dayWorkMins = {};
  workEntries.forEach(e => {
    const dk = lKey(new Date(e.workDate));
    dayWorkMins[dk] = (dayWorkMins[dk] || 0) + (e.timeTaken || 0);
  });

  const holidayKeys = new Set(holidays.map(h => lKey(new Date(h.date))));

  const leaveDayKeys = new Set(), halfDayKeys = new Set();
  leaveRecs.forEach(lr => {
    const lc = new Date(lr.fromDate); lc.setHours(0,0,0,0);
    const le = new Date(lr.toDate);   le.setHours(23,59,59,999);
    while (lc <= le) {
      const dk  = lKey(lc);
      const dow = lc.getDay();
      if (dow !== 0) {
        leaveDayKeys.add(dk);
        if (lr.isHalfDay) halfDayKeys.add(dk);
      }
      lc.setDate(lc.getDate() + 1);
    }
  });

  // ── Build day arrays ──────────────────────────────────────────────
  // Working days = ALL calendar days in month (including Sundays & holidays)
  // Per-Day Rate = Monthly Salary / Total days in month (fixed, never varies)
  // Sunday / Holiday / Approved Leave → score = 100 → full day earned

  const totalDaysInMonth = new Date(year, month, 0).getDate();  // e.g. June = 30
  const perDayRate       = monthlySalary / totalDaysInMonth;

  // Target minutes (Mon–Sat non-holiday) used only for per-min bonus rate
  const workDayTargetMins = [];
  { const c = new Date(monthStart);
    while (c <= monthEnd) {
      const dow = c.getDay();
      if (dow !== 0 && !holidayKeys.has(lKey(c))) workDayTargetMins.push(dayTarget(dow, settings));
      c.setDate(c.getDate() + 1);
    }
  }
  const totalTargetMins = workDayTargetMins.reduce((s,m) => s+m, 0);
  const perMinRate      = totalTargetMins > 0 ? monthlySalary / totalTargetMins : 0;

  // All calendar days up to today (elapsed)
  const allDays = [];
  { const c = new Date(monthStart);
    while (c <= monthEnd) {
      const dk  = lKey(c);
      const dow = c.getDay();
      allDays.push({ dk, dow, tgt: dow === 0 ? 0 : dayTarget(dow, settings) });
      c.setDate(c.getDate() + 1);
    }
  }

  const elapsedDays = allDays.filter(d => d.dk <= todayKey);

  // ── Day-by-day calculation ────────────────────────────────────────
  const dayBreakdown = [];
  let totalBase   = 0;
  let totalBonus  = 0;
  let lateCount   = 0;
  let cumulative  = 0;

  for (const { dk, dow, tgt } of elapsedDays) {
    const onLeave   = leaveDayKeys.has(dk);
    const halfDay   = halfDayKeys.has(dk);
    const isHoliday = holidayKeys.has(dk);
    const logged    = dayWorkMins[dk] || 0;
    const att       = attMap[dk];

    const result = calcDay({ dk, dow, tgt, att, onLeave, halfDay, isHoliday, logged, lateCount, settings });
    lateCount = result.lateCount;

    const dailyBase = Math.round((result.baseScore * perDayRate) / 100);
    totalBase  += dailyBase;
    totalBonus += result.bonusMins;
    cumulative += dailyBase;

    dayBreakdown.push({
      date:            dk,
      day:             new Date(dk+'T00:00:00').toLocaleDateString('en-IN', { weekday:'short' }),
      target:          tgt,
      logged,
      workingMinutes:  att?.workingMinutes || null,
      isSat:           dow === 6,
      isHoliday,
      onLeave,
      halfDay,
      A:               result.A,
      W:               result.W,
      baseScore:       result.baseScore,
      bonusMins:       result.bonusMins,
      dailyBase,
      cumulative,
      note:            result.note,
      isLate3rd:       result.isLate3rd,
      perDayRate:      Math.round(perDayRate),
    });
  }

  // ── Month-end bonus ───────────────────────────────────────────────
  const deficiency   = Math.max(0, monthlySalary - totalBase);
  const bonusEarned  = Math.round(totalBonus * perMinRate * settings.MULTIPLIER);
  const bonusApplied = Math.min(bonusEarned, deficiency);
  const monthlyGross = Math.min(totalBase + bonusApplied, monthlySalary);

  return {
    totalWorkingDays:   totalDaysInMonth,        // all calendar days
    elapsedWorkingDays: elapsedDays.length,
    totalTargetMins,
    perDayRate:         Math.round(perDayRate),
    perMinRate:         Math.round(perMinRate * 100) / 100,
    multiplier:         settings.MULTIPLIER,
    minBonusMins:       settings.MIN_BONUS_M,
    totalBase,
    totalBonusMins:     totalBonus,
    bonusEarned,
    bonusApplied,
    deficiency,
    monthlyGross,
    dayBreakdown,
  };
}

module.exports = { computeSalaryAccumulation, lKey, dayTarget };
