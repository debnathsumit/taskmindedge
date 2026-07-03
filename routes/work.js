const express = require("express");
const { body } = require("express-validator");
const {
  getSuggestions,
  addWorkEntry,
  updateWorkEntry,
  softDeleteWorkEntry,
  getMyWorkEntries,
  exportMyWorkEntries,
} = require("../controllers/workController");
const { protect } = require("../middleware/auth");

const router = express.Router();

// All work routes require authentication
router.use(protect);

const workValidation = [
  body("client").if(body("taskId").not().exists()).trim().notEmpty().withMessage("Client is required."),
  body("project").if(body("taskId").not().exists()).trim().notEmpty().withMessage("Project is required."),
  body("description").trim().notEmpty().withMessage("Description is required."),
  body("type")
    .isIn(["Bugs", "New", "Revision"])
    .withMessage("Type must be one of: Bugs, New, Revision."),
  body("status")
    .optional()
    .isIn(["PENDING", "WIP", "APPROVALPENDING", "COMPLETE"])
    .withMessage("Invalid status value."),
  body("workDate")
    .optional()
    .isISO8601()
    .withMessage("Work date must be a valid date (YYYY-MM-DD)."),
];

const { scoreForUser, buildPeriodContext } = require("../utils/scoreEngine");

// GET /api/work/leaderboard?month=YYYY-MM — all users scores (any logged-in user)
router.get("/leaderboard", protect, async (req, res) => {
  try {
    const User = require("../models/User");
    const now   = new Date();
    const month = req.query.month;
    const year  = month ? parseInt(month.split('-')[0]) : now.getFullYear();
    const mon   = month ? parseInt(month.split('-')[1]) - 1 : now.getMonth();

    const ctx   = await buildPeriodContext(year, mon);
    const users = await User.find({ isActive: true }).sort({ name: 1 });

    const scores = await Promise.all(users.map(async u => {
      const r = await scoreForUser(u._id, ctx);
      return {
        userId: u._id,
        name:   u.name,
        score:  r.score,
        grade:  r.grade,
        daysLogged:   r.daysLogged,
        workingDays:  r.workingDays,
        attDays:      r.attDays,
        attPct:       r.attPct,
        tasksComplete:r.tasksComplete,
        tasksTotal:   r.tasksTotal,
        tasksComplete: r.tasksComplete,
        tasksTotal:    r.tasksTotal,
      };
    }));

    scores.sort((a, b) => b.score - a.score);
    res.status(200).json({ success: true, data: scores, meta: { month: `${year}-${String(mon+1).padStart(2,'0')}` } });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET /api/work/my-score?month=YYYY-MM
router.get("/my-score", protect, async (req, res) => {
  try {
    const now   = new Date();
    const month = req.query.month;
    const year  = month ? parseInt(month.split('-')[0]) : now.getFullYear();
    const mon   = month ? parseInt(month.split('-')[1]) - 1 : now.getMonth();

    const ctx    = await buildPeriodContext(year, mon);
    const result = await scoreForUser(req.user._id, ctx);

    res.status(200).json({
      success: true,
      data: {
        ...result,
        month: `${year}-${String(mon + 1).padStart(2, '0')}`,
        workingDaysElapsed: result.workingDays,
        targetMins: ctx.targetMins,
        holidays: ctx.holidays.length,
      },
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET  /api/work/suggestions — autocomplete
router.get("/suggestions", getSuggestions);

// GET  /api/work          — list own entries (with date range filter)
router.get("/", getMyWorkEntries);

// GET  /api/work/export   — export own entries to Excel
router.get("/export", exportMyWorkEntries);

// POST /api/work          — add new entry
router.post("/", workValidation, addWorkEntry);

// PUT  /api/work/:id      — update an entry
router.put("/:id", updateWorkEntry);

// GET /api/work/my-salary?month=YYYY-MM  — user's own salary accumulation
// GET /api/work/my-salary?month=YYYY-MM
router.get("/my-salary", protect, async (req, res) => {
  try {
    const User = require("../models/User");
    const { computeSalaryAccumulation, lKey } = require("../utils/salaryEngine");

    const uid  = req.user._id;
    const now  = new Date();
    const rawM = req.query.month || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    const [y,m]= rawM.split("-").map(Number);

    const user = await User.findById(uid).select("name mobile monthlySalary");
    if (!user) return res.status(404).json({ success:false, message:"User not found." });

    const result = await computeSalaryAccumulation(uid, user.monthlySalary || 0, y, m);

    res.json({
      success: true,
      month: rawM,
      asOf:  lKey(new Date()),
      data: [{
        userId:         uid,
        name:           user.name,
        mobile:         user.mobile,
        monthlySalary:  user.monthlySalary || 0,
        ...result,
      }],
      elapsedWorkingDays:  result.elapsedWorkingDays,
      fullMonthWorkingDays:result.totalWorkingDays,
    });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

// DELETE /api/work/:id    — soft delete an entry
router.delete("/:id", softDeleteWorkEntry);



// GET /api/work/my-analysis?from=&to= — user views own employee analysis
router.get("/my-analysis", protect, async (req, res) => {
  try {
    const User         = require("../models/User");
    const Attendance   = require("../models/Attendance");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const LeaveRequest = require("../models/LeaveRequest");
    const Holiday      = require("../models/Holiday");

    const uid = req.user._id;
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ success:false, message:"from and to dates are required." });

    const fromD = new Date(from); fromD.setHours(0,0,0,0);
    const toD   = new Date(to);   toD.setHours(23,59,59,999);

    const localKey = d => {
      const dt = d instanceof Date ? d : new Date(d);
      return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    };

    const [user, attRecs, workEntries, leaves, holidays] = await Promise.all([
      User.findById(uid).select("name email mobile role"),
      Attendance.find({ user:uid, isDeleted:false, date:{$gte:fromD,$lte:toD} }),
      WorkEntry.find({ user:uid, isDeleted:false, workDate:{$gte:fromD,$lte:toD} }),
      LeaveRequest.find({ user:uid, status:"APPROVED", fromDate:{$lte:toD}, toDate:{$gte:fromD} }),
      Holiday.find({ date:{$gte:fromD,$lte:toD} }),
    ]);

    const holidayMap = {};
    holidays.forEach(h => { holidayMap[localKey(new Date(h.date))] = h.name || "Holiday"; });
    const attMap = {};
    attRecs.forEach(a => { attMap[localKey(new Date(a.checkIn||a.date))] = a; });

    const leaveDaySet = new Set();
    leaves.forEach(lr => {
      const lc = new Date(lr.fromDate); lc.setHours(0,0,0,0);
      const le = new Date(lr.toDate);   le.setHours(23,59,59,999);
      while(lc<=le){ if(lc.getDay()!==0) leaveDaySet.add(localKey(lc)); lc.setDate(lc.getDate()+1); }
    });

    const allDaysInRange = [];
    { const c = new Date(fromD); while(c<=toD){ allDaysInRange.push(new Date(c)); c.setDate(c.getDate()+1); } }

    const dayWorkMap = {};
    workEntries.forEach(e => {
      const dk = localKey(new Date(e.workDate));
      dayWorkMap[dk] = (dayWorkMap[dk]||0) + (e.timeTaken||0);
    });

    const attCalendar = allDaysInRange.map(dayDate => {
      const dk  = localKey(dayDate);
      const dow = dayDate.getDay();
      const isSun=dow===0, isSat=dow===6, isHoliday=!!holidayMap[dk];
      const att = attMap[dk];
      const leaveType = leaveDaySet.has(dk) ? "APPROVED" : "";
      let rowType = "working";
      if(isSun) rowType="sunday";
      else if(isHoliday) rowType="holiday";
      else if(leaveType) rowType="leave";
      else if(!att) rowType="absent";
      return {
        date: dayDate.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric",weekday:"short"}),
        dateKey:dk, dow, isSun, isHoliday, isSat,
        holidayName: holidayMap[dk]||"",
        leaveType, rowType,
        checkIn:  att && att.checkIn  ? new Date(att.checkIn).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
        checkOut: att && att.checkOut ? new Date(att.checkOut).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
        workingMinutes: att ? att.workingMinutes||0 : 0,
        loggedWorkMins: dayWorkMap[dk]||0,
        target: isSun||isHoliday?0:isSat?270:510,
        checkInLocation:  att && att.checkInLocation  ? att.checkInLocation.address||""  : "",
        checkOutLocation: att && att.checkOutLocation ? att.checkOutLocation.address||"" : "",
      };
    });

    const workingDayCount = allDaysInRange.filter(d=>d.getDay()!==0&&!holidayMap[localKey(d)]).length;
    const targetMins = allDaysInRange.filter(d=>d.getDay()!==0&&!holidayMap[localKey(d)])
      .reduce((s,d)=>s+(d.getDay()===6?270:510),0);
    const daysPresent    = attRecs.filter(a=>a.checkIn&&a.checkOut).length;
    const totalAttMins   = attRecs.reduce((s,a)=>s+(a.workingMinutes||0),0);
    const actualWorkMins = workEntries.reduce((s,e)=>s+(e.timeTaken||0),0);

    const tasks = await Task.find({ assignedTo:uid, isDeleted:false, deadline:{$gte:fromD,$lte:toD} })
      .populate("assignedBy","name")
      .select("taskNumber client project description type status deadline completedAt assignDate createdAt expectedTime");

    const taskSummary = await Promise.all(tasks.map(async t => {
      const we = await WorkEntry.find({ task:t._id, user:uid, isDeleted:false });
      const dlRaw = t.deadline    ? new Date(t.deadline)    : null;
      const caRaw = t.completedAt ? new Date(t.completedAt) : null;
      if (dlRaw) dlRaw.setHours(0,0,0,0);
      if (caRaw) caRaw.setHours(0,0,0,0);
      return {
        taskNumber:     t.taskNumber,
        client:         t.client,
        project:        t.project,
        description:    t.description,
        type:           t.type,
        status:         t.status,
        assignDate:     t.assignDate  ? new Date(t.assignDate).toLocaleDateString("en-IN")  : "—",
        deadline:       dlRaw ? dlRaw.toLocaleDateString("en-IN") : "—",
        completedAt:    caRaw ? caRaw.toLocaleDateString("en-IN") : "—",
        deadlineRaw:    dlRaw ? dlRaw.toISOString().slice(0,10) : null,
        completedAtRaw: caRaw ? caRaw.toISOString().slice(0,10) : null,
        totalMins:      we.reduce((s,e)=>s+(e.timeTaken||0),0),
        entryCount:     we.length,
        expectedTime:   t.expectedTime || 0,
      };
    }));

    const workDetails = workEntries.map(e => ({
      date:       new Date(e.workDate).toLocaleDateString("en-IN"),
      taskNumber: e.taskNumber||"",
      client:     e.client,
      project:    e.project,
      description:e.description,
      type:       e.type,
      status:     e.status,
      timeTaken:  e.timeTaken||0,
    }));

    const clientProjectMap = {};
    workEntries.forEach(e => {
      const key = `${e.client}||${e.project}`;
      if(!clientProjectMap[key]) clientProjectMap[key]={client:e.client,project:e.project,totalMins:0,taskCount:new Set(),entryCount:0};
      clientProjectMap[key].totalMins += e.timeTaken||0;
      if(e.task) clientProjectMap[key].taskCount.add(e.task.toString());
      clientProjectMap[key].entryCount++;
    });
    const clientProjectSummary = Object.values(clientProjectMap)
      .map(v=>({...v,taskCount:v.taskCount.size}))
      .sort((a,b)=>b.totalMins-a.totalMins);

    res.json({
      success: true,
      meta: { workingDayCount, targetMins, from, to },
      data: [{
        user, daysPresent, totalAttendanceMins:totalAttMins,
        actualWorkMins, attCalendar, taskSummary, workDetails,
        clientProjectSummary,
        taskStatus: {
          total:           tasks.length,
          PENDING:         tasks.filter(t=>t.status==="PENDING").length,
          WIP:             tasks.filter(t=>t.status==="WIP").length,
          APPROVALPENDING: tasks.filter(t=>t.status==="APPROVALPENDING").length,
          COMPLETE:        tasks.filter(t=>t.status==="COMPLETE").length,
          APPROVED:        tasks.filter(t=>t.status==="APPROVED").length,
          completeOnTime:  tasks.filter(t=>{ if((t.status!=="COMPLETE"&&t.status!=="APPROVED")||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca<=dl; }).length,
          completeLate:    tasks.filter(t=>{ if((t.status!=="COMPLETE"&&t.status!=="APPROVED")||!t.completedAt||!t.deadline)return false; const ca=new Date(t.completedAt); ca.setHours(0,0,0,0); const dl=new Date(t.deadline); dl.setHours(0,0,0,0); return ca>dl; }).length,
          overdue:         tasks.filter(t=>{ if(t.status==="COMPLETE"||t.status==="APPROVED"||!t.deadline)return false; const dl=new Date(t.deadline); dl.setHours(0,0,0,0); const now3=new Date(); now3.setHours(0,0,0,0); return dl<now3; }).length,
        },
      }],
    });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;