const express = require("express");
const { protect, adminOnly } = require("../middleware/auth");
const {
  checkIn, checkOut, getToday, getMyAttendance,
} = require("../controllers/attendanceController");

const router = express.Router();
router.use(protect);

router.get("/today",    getToday);
router.get("/",         getMyAttendance);
router.post("/checkin", checkIn);
router.put("/checkout", checkOut);

// GET /api/attendance/monthly?userId=&month=YYYY-MM
// Admin: any user · User: own only
router.get("/monthly", async (req, res) => {
  try {
    const Attendance  = require("../models/Attendance");
    const LeaveRequest= require("../models/LeaveRequest");
    const Holiday     = require("../models/Holiday");

    const isAdmin = req.user.role === "admin";
    const userId  = (isAdmin && req.query.userId) ? req.query.userId : req.user._id.toString();
    if (!isAdmin && req.query.userId && req.query.userId !== req.user._id.toString())
      return res.status(403).json({ success:false, message:"Access denied." });

    const rawM  = req.query.month || new Date().toISOString().slice(0,7);
    const [y,m] = rawM.split("-").map(Number);
    const mStart= new Date(y, m-1, 1);   mStart.setHours(0,0,0,0);
    const mEnd  = new Date(y, m,   0, 23,59,59,999);

    // Local date key (IST-safe) using local year/month/day
    const lKey = d => {
      const dt = d instanceof Date ? d : new Date(d);
      return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    };

    const AppSetting = require('../models/AppSetting');
    const [wdDoc, satDoc] = await Promise.all([AppSetting.findOne({key:'salary.workhours.weekday'}), AppSetting.findOne({key:'salary.workhours.saturday'})]);
    const TGT_WD  = wdDoc?.value  > 0 ? Number(wdDoc.value)  : 510;
    const TGT_SAT = satDoc?.value > 0 ? Number(satDoc.value) : 270;

    const [attRecs, leaveRecs, holidays] = await Promise.all([
      Attendance.find({ user:userId, isDeleted:false, date:{$gte:mStart,$lte:mEnd} }),
      LeaveRequest.find({ user:userId, fromDate:{$lte:mEnd}, toDate:{$gte:mStart} }),
      Holiday.find({ date:{$gte:mStart,$lte:mEnd} }),
    ]);

    // Work minutes logged per day from WorkEntry
    const WorkEntry = require('../models/WorkEntry');
    const workRecs  = await WorkEntry.find({ user:userId, isDeleted:false, workDate:{$gte:mStart,$lte:mEnd} }).select('workDate timeTaken');
    const workMinsMap = {};
    workRecs.forEach(e => {
      const dk = lKey(new Date(e.workDate));
      workMinsMap[dk] = (workMinsMap[dk] || 0) + (e.timeTaken || 0);
    });

    const holidayKeys = new Set(holidays.map(h => lKey(new Date(h.date))));
    const holidayNames = {};
    holidays.forEach(h => { holidayNames[lKey(new Date(h.date))] = h.name || "Holiday"; });

    // Build attendance map using LOCAL check-in date
    const attMap = {};
    attRecs.forEach(a => {
      const ciDate = a.checkIn ? new Date(a.checkIn) : new Date(a.date);
      const dk = lKey(ciDate);
      attMap[dk] = a;
    });

    // Build leave maps
    const leaveDays = {}, halfDays = {};
    leaveRecs.forEach(lr => {
      const lc = new Date(lr.fromDate); lc.setHours(0,0,0,0);
      const le = new Date(lr.toDate);   le.setHours(23,59,59,999);
      while (lc <= le) {
        const dk = lKey(lc);
        leaveDays[dk] = lr.status;
        if (lr.isHalfDay) halfDays[dk] = true;
        lc.setDate(lc.getDate() + 1);
      }
    });

    const days = [];
    const cur  = new Date(mStart);
    const today = new Date(); today.setHours(23,59,59,999);
    const todayKey = lKey(new Date());

    while (cur <= mEnd) {
      const dk  = lKey(cur);
      const dow = cur.getDay();
      const isSun     = dow === 0;
      const isSat     = dow === 6;
      const isHoliday = holidayKeys.has(dk);
      const isFuture  = dk > todayKey;

      const att         = attMap[dk];
      const leaveStatus = leaveDays[dk];
      const isHalfDay   = halfDays[dk];

      let checkInTime = null, checkOutTime = null;
      let status = "Absent", workHrsStatus = null;
      let dayType = "Weekday";

      if (isSun) {
        dayType = "Sunday";
        status  = "Sunday";
      } else if (isHoliday && !att?.checkIn) {
        dayType = "Holiday";
        status  = `Holiday: ${holidayNames[dk]}`;
        workHrsStatus = "Holiday";
      } else if (isFuture) {
        status = "-";
      } else if (leaveStatus === "APPROVED" && !isHalfDay && !att?.checkIn) {
        status = "Leave Approved";
        workHrsStatus = "Leave";
      } else if (att?.checkIn) {
        const ci     = new Date(att.checkIn);
        const ciMins = ci.getHours() * 60 + ci.getMinutes();

        const T_ONTIME  = 10 * 60 + 15;   // 10:15
        const T_LATE    = 10 * 60 + 30;   // 10:30
        const T_HALFDAY = 11 * 60 + 30;   // 11:30

        if      (ciMins <= T_ONTIME)  status = "Present";
        else if (ciMins <= T_LATE)    status = "Late";
        else if (ciMins <= T_HALFDAY) status = leaveStatus==="APPROVED" ? "Half Day (Leave)" : "Half Day";
        else                          status = leaveStatus==="APPROVED" ? "Leave Approved" : "Leave";

        if (isHalfDay && leaveStatus==="APPROVED") status = "Half Day (Leave)";

        checkInTime  = att.checkIn;
        checkOutTime = att.checkOut || null;

        const mins   = att.workingMinutes || 0;
        const minTgt = isSat ? TGT_SAT : TGT_WD;

        if (!att.checkOut) {
          status        = "Leave";
          workHrsStatus = "Leave";
        } else if (mins < minTgt) {
          workHrsStatus = "Low";
        } else {
          workHrsStatus = "OK";
        }

        if (isHoliday) dayType = "Holiday";
        else if (isSat) dayType = "Saturday";
      } else if (leaveStatus === "PENDING") {
        status = "Leave Pending";
        workHrsStatus = "Leave";
      } else if (leaveStatus === "REJECTED") {
        status = "Absent (Leave Rejected)";
      }

      if (!isSun && isSat) dayType = "Saturday";

      days.push({
        date:             dk,
        day:              cur.toLocaleDateString("en-IN",{weekday:"short"}),
        isSat, isSun, isHoliday, dayType, isFuture,
        checkIn:          checkInTime,
        checkInLocation:  att?.checkInLocation  || null,
        checkOut:         checkOutTime,
        checkOutLocation: att?.checkOutLocation || null,
        workingMinutes:   att?.workingMinutes   || null,
        loggedWorkMins:   workMinsMap[dk]       || 0,
        status,
        workHrsStatus,
        leaveStatus:      leaveStatus || null,
        targetMinutes:    isSat ? TGT_SAT : TGT_WD,
      });

      cur.setDate(cur.getDate() + 1);
    }

    res.json({ success:true, month:rawM, data:days });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;
