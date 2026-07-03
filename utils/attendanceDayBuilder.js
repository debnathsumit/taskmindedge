/**
 * Build a full day-by-day attendance array for a date range.
 * Used by both user My Attendance and admin Attendance pages.
 */
const Attendance   = require('../models/Attendance');
const WorkEntry    = require('../models/WorkEntry');
const LeaveRequest = require('../models/LeaveRequest');
const Holiday      = require('../models/Holiday');

const lKey = d => {
  const dt = d instanceof Date ? d : new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
};

async function buildAttendanceDays(userId, from, to) {
  const fromD = new Date(from); fromD.setHours(0,0,0,0);
  const toD   = new Date(to);   toD.setHours(23,59,59,999);

  const [attRecs, workEntries, leaves, holidays] = await Promise.all([
    Attendance.find({ user:userId, isDeleted:false, date:{$gte:fromD,$lte:toD} })
      .populate('user','name mobile'),
    WorkEntry.find({ user:userId, isDeleted:false, workDate:{$gte:fromD,$lte:toD} })
      .select('workDate timeTaken'),
    LeaveRequest.find({ user:userId, fromDate:{$lte:toD}, toDate:{$gte:fromD} }),
    Holiday.find({ date:{$gte:fromD,$lte:toD} }),
  ]);

  // Maps
  const attMap  = {};
  attRecs.forEach(a => { attMap[lKey(new Date(a.checkIn||a.date))] = a; });

  const workMap = {};
  workEntries.forEach(e => {
    const dk = lKey(new Date(e.workDate));
    workMap[dk] = (workMap[dk]||0) + (e.timeTaken||0);
  });

  const holidayMap = {};
  holidays.forEach(h => { holidayMap[lKey(new Date(h.date))] = h.name||'Holiday'; });

  // Approved leave days
  const leaveFull = new Set(), leaveHalf = new Set(), leavePending = new Set();
  leaves.forEach(lr => {
    const lc = new Date(lr.fromDate); lc.setHours(0,0,0,0);
    const le = new Date(lr.toDate);   le.setHours(23,59,59,999);
    while(lc<=le){
      const dk = lKey(lc);
      if(lc.getDay()!==0){
        if(lr.status==='APPROVED')      { lr.isHalfDay ? leaveHalf.add(dk) : leaveFull.add(dk); }
        else if(lr.status==='PENDING')   leavePending.add(dk);
      }
      lc.setDate(lc.getDate()+1);
    }
  });

  // Build each day
  const days = [];
  const cur  = new Date(fromD);
  while(cur<=toD){
    const dk  = lKey(cur);
    const dow = cur.getDay();
    const isSun     = dow===0;
    const isSat     = dow===6;
    const isHoliday = !!holidayMap[dk];
    const onLeaveFull = leaveFull.has(dk);
    const onLeaveHalf = leaveHalf.has(dk);
    const onLeave     = onLeaveFull || onLeaveHalf;
    const att = attMap[dk];
    const loggedWorkMins = workMap[dk]||0;
    const target = isSun||isHoliday ? 0 : isSat ? 270 : 510;

    // Determine note
    let note = '';
    if(isSun){
      note = 'Sunday';
    } else if(isHoliday){
      note = `Holiday: ${holidayMap[dk]}`;
    } else if(onLeaveFull && !att?.checkIn){
      note = 'Leave';
    } else if(onLeaveHalf && !att?.checkIn){
      note = 'Half Day';
    } else if(att?.checkIn && att?.checkOut){
      const mins = att.workingMinutes||0;
      const minTgt = onLeaveHalf ? Math.round(target/2) : target;
      if(onLeaveHalf) note = 'Half Day';
      else if(mins>=target) note = 'OK';
      else if(mins>=Math.round(target*0.5)) note = 'OK';
      else note = '';
    } else if(!att?.checkIn){
      // No attendance record
      if(leavePending.has(dk)) note = '';   // pending leave - no note
      else note = 'Absent';
    } else if(att?.checkIn && !att?.checkOut){
      note = 'Absent';   // no checkout
    }

    days.push({
      _id:             att?._id || null,
      date:            dk,
      dateObj:         new Date(cur),
      dow, isSun, isSat, isHoliday,
      holidayName:     holidayMap[dk]||'',
      onLeave, onLeaveFull, onLeaveHalf,
      user:            att?.user || null,
      checkIn:         att?.checkIn         || null,
      checkInLocation: att?.checkInLocation  || null,
      checkOut:        att?.checkOut         || null,
      checkOutLocation:att?.checkOutLocation || null,
      workingMinutes:  att?.workingMinutes   || null,
      loggedWorkMins,
      target,
      note,
      attNote:         att?.note            || '',
      isDeleted:       false,
    });

    cur.setDate(cur.getDate()+1);
  }

  return { days, attRecs };
}

module.exports = { buildAttendanceDays };
