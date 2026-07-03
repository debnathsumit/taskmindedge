const express = require("express");
const router  = express.Router();
const { protect, adminOnly } = require("../middleware/auth");

const ANTHROPIC_HEADERS = () => ({
  "Content-Type": "application/json",
  "x-api-key":    process.env.ANTHROPIC_API_KEY,
  "anthropic-version": "2023-06-01",
});

// POST /api/admin/ai-analytics
router.post("/ai-analytics", protect, adminOnly, async (req, res) => {
  try {
    const { query } = req.body;
    if (!query?.trim()) return res.status(400).json({ success:false, message:"Query is required." });

    const User         = require("../models/User");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const Attendance   = require("../models/Attendance");
    const LeaveRequest = require("../models/LeaveRequest");

    // Get all active users — let AI resolve name from query
    const allUsers = await User.find({ isActive:true }).select("name mobile role").sort({ name:1 });
    const userNames = allUsers.map(u => u.name);

    // Quick name match: check if query mentions a user name
    let targetUsers = allUsers;
    const lq = query.toLowerCase();
    const matched = allUsers.filter(u => lq.includes(u.name.toLowerCase().split(" ")[0].toLowerCase()));
    if (matched.length > 0 && matched.length < allUsers.length) {
      targetUsers = matched;
    }
    const isSingleUser = targetUsers.length === 1;
    const userIds = targetUsers.map(u => u._id);
    const scope   = isSingleUser ? targetUsers[0].name : (targetUsers.length < allUsers.length ? targetUsers.map(u=>u.name).join(", ") : "All Employees");

    // ── Step 1: Parse intent ──────────────────────────────────────
    const intentRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: ANTHROPIC_HEADERS(),
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 400,
        messages: [{
          role: "user",
          content: `You are a work analytics intent parser. Extract intent from this admin query as JSON only (no explanation).

Query: "${query}"
Today: ${new Date().toISOString().split('T')[0]}
Scope: ${scope} (all active employees: ${userNames.slice(0,20).join(", ")})

Return ONLY valid JSON:
{
  "dataTypes": ["tasks"|"work"|"attendance"|"leave"],
  "fromDate": "YYYY-MM-DD",
  "toDate": "YYYY-MM-DD",
  "showTables": true|false,
  "filters": {
    "status": null|"PENDING"|"WIP"|"APPROVALPENDING"|"COMPLETE"|"overdue",
    "client": null|"string",
    "project": null|"string"
  },
  "intent": "one line summary of what admin wants"
}
showTables rule: true ONLY for explicit record-level requests like "task report for X", "show all tasks", "list work entries", "attendance records". Set false for: any "who" question, ranking/comparison ("who has most/least work"), summary/count ("how many hours", "total work"), status overview ("who has no work", "less work", "who is idle"). When in doubt, set false.`
        }],
      }),
    });
    const intentJson = await intentRes.json();
    if (!intentRes.ok || intentJson.type === "error") throw new Error(intentJson.error?.message || "Anthropic API error");

    let intent;
    try {
      const txt = (intentJson.content?.[0]?.text||"{}").replace(/```json|```/g,"").trim();
      intent = JSON.parse(txt);
    } catch { intent = { dataTypes:["tasks","work"], fromDate:null, toDate:null, filters:{}, intent:query }; }

    const fromD = intent.fromDate ? new Date(intent.fromDate) : (() => { const d=new Date(); d.setDate(d.getDate()-30); return d; })();
    const toD   = intent.toDate   ? new Date(intent.toDate+"T23:59:59") : new Date();
    fromD.setHours(0,0,0,0);
    const dataTypes = intent.dataTypes || ["tasks","work"];

    // ── Step 2: Fetch raw data ────────────────────────────────────
    const rawData  = {};   // for AI analysis
    const tables   = [];   // for tabular display

    const fmt    = d => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "—";
    const fmtHM  = m => m ? Math.floor(m/60)+"h "+m%60+"m" : "—";

    if (intent.showTables && dataTypes.includes("tasks")) {
      const taskFilter = { assignedTo:{ $in:userIds }, isDeleted:false };
      if (intent.fromDate || intent.toDate) taskFilter.deadline = { $gte:fromD, $lte:toD };
      if (intent.filters?.status === "overdue") {
        taskFilter.status  = { $nin:["COMPLETE","APPROVALPENDING"] };
        taskFilter.deadline = { $lt: new Date() };
      } else if (intent.filters?.status) { taskFilter.status = intent.filters.status; }
      if (intent.filters?.client)  taskFilter.client  = new RegExp(intent.filters.client,  "i");
      if (intent.filters?.project) taskFilter.project = new RegExp(intent.filters.project, "i");

      const tasks = await Task.find(taskFilter)
        .populate("assignedTo","name")
        .sort({ deadline:1 }).limit(200).lean();

      // AI context
      rawData.tasks = {
        total:    tasks.length,
        complete: tasks.filter(t=>t.status==="COMPLETE").length,
        wip:      tasks.filter(t=>t.status==="WIP").length,
        pending:  tasks.filter(t=>t.status==="PENDING").length,
        approval: tasks.filter(t=>t.status==="APPROVALPENDING").length,
        overdue:  tasks.filter(t=>t.status!=="COMPLETE"&&t.status!=="APPROVALPENDING"&&t.deadline&&new Date(t.deadline)<new Date()).length,
        byUser:   isSingleUser ? null : targetUsers.map(u=>({
          name:    u.name,
          total:   tasks.filter(t=>t.assignedTo?._id?.toString()===u._id.toString()).length,
          complete:tasks.filter(t=>t.assignedTo?._id?.toString()===u._id.toString()&&t.status==="COMPLETE").length,
          overdue: tasks.filter(t=>t.assignedTo?._id?.toString()===u._id.toString()&&t.status!=="COMPLETE"&&t.status!=="APPROVALPENDING"&&t.deadline&&new Date(t.deadline)<new Date()).length,
        })),
      };

      // Tabular output
      tables.push({
        title:   "📋 Tasks",
        subtitle:`${tasks.length} tasks · deadline ${fmt(fromD)} – ${fmt(toD)}`,
        columns: isSingleUser
          ? ["Task #","Client","Project","Description","Type","Status","Deadline","Completed"]
          : ["Employee","Task #","Client","Project","Description","Status","Deadline","Overdue?"],
        rows: tasks.slice(0,100).map(t => {
          const isOvd = t.status!=="COMPLETE"&&t.status!=="APPROVALPENDING"&&t.deadline&&new Date(t.deadline)<new Date();
          return isSingleUser
            ? [t.taskNumber,t.client,t.project,(t.description||"").substring(0,60),t.type,t.status,fmt(t.deadline),fmt(t.completedAt)]
            : [t.assignedTo?.name||"—",t.taskNumber,t.client,t.project,(t.description||"").substring(0,50),t.status,fmt(t.deadline),isOvd?"⚠ YES":""];
        }),
        summary: !isSingleUser ? [
          { label:"Total",    value:tasks.length },
          { label:"Complete", value:tasks.filter(t=>t.status==="COMPLETE").length, color:"green" },
          { label:"WIP",      value:tasks.filter(t=>t.status==="WIP").length, color:"blue" },
          { label:"Overdue",  value:tasks.filter(t=>t.status!=="COMPLETE"&&t.status!=="APPROVALPENDING"&&t.deadline&&new Date(t.deadline)<new Date()).length, color:"red" },
        ] : null,
      });

      // Per-employee summary table (multi-user only)
      if (!isSingleUser) {
        tables.push({
          title:   "👥 Per-Employee Task Summary",
          subtitle:`${targetUsers.length} employees`,
          columns: ["Employee","Total","Complete","WIP","Pending","Approval","Overdue"],
          rows: targetUsers.map(u => {
            const ut = tasks.filter(t=>t.assignedTo?._id?.toString()===u._id.toString());
            return [
              u.name, ut.length,
              ut.filter(t=>t.status==="COMPLETE").length,
              ut.filter(t=>t.status==="WIP").length,
              ut.filter(t=>t.status==="PENDING").length,
              ut.filter(t=>t.status==="APPROVALPENDING").length,
              ut.filter(t=>t.status!=="COMPLETE"&&t.status!=="APPROVALPENDING"&&t.deadline&&new Date(t.deadline)<new Date()).length,
            ];
          }).sort((a,b)=>b[6]-a[6]),  // sort by overdue desc
          summary: null,
        });
      }
    }

    if (dataTypes.includes("work")) {
      const workFilter = { user:{ $in:userIds }, isDeleted:false, workDate:{ $gte:fromD, $lte:toD } };
      if (intent.filters?.client)  workFilter.client  = new RegExp(intent.filters.client,  "i");
      if (intent.filters?.project) workFilter.project = new RegExp(intent.filters.project, "i");

      const entries = await WorkEntry.find(workFilter).populate("user","name").sort({ workDate:-1 }).limit(500).lean();
      const totalMins = entries.reduce((s,e)=>s+(e.timeTaken||0),0);

      rawData.work = {
        totalEntries: entries.length, totalMins, totalHours:(totalMins/60).toFixed(1),
        byUser: isSingleUser ? null : targetUsers.map(u=>({
          name:u.name,
          entries:entries.filter(e=>e.user?._id?.toString()===u._id.toString()).length,
          mins:entries.filter(e=>e.user?._id?.toString()===u._id.toString()).reduce((s,e)=>s+(e.timeTaken||0),0),
        })).sort((a,b)=>b.mins-a.mins),
      };

      // Detail table
      tables.push({
        title:   "⏱ Work Entries",
        subtitle:`${entries.length} entries · ${fmtHM(totalMins)} total`,
        columns: isSingleUser
          ? ["Date","Client","Project","Description","Type","Status","Duration"]
          : ["Date","Employee","Client","Project","Description","Status","Duration"],
        rows: entries.slice(0,100).map(e =>
          isSingleUser
            ? [fmt(e.workDate),e.client,e.project,(e.description||"").substring(0,60),e.type,e.status,fmtHM(e.timeTaken)]
            : [fmt(e.workDate),e.user?.name||"—",e.client,e.project,(e.description||"").substring(0,50),e.status,fmtHM(e.timeTaken)]
        ),
        summary: [
          { label:"Total Entries", value:entries.length },
          { label:"Total Hours",   value:fmtHM(totalMins), color:"accent" },
        ],
      });

      // Per-employee work summary (multi-user)
      if (!isSingleUser) {
        tables.push({
          title:   "👥 Per-Employee Work Summary",
          subtitle:`${targetUsers.length} employees`,
          columns: ["Employee","Entries","Total Duration","Avg per Entry"],
          rows: targetUsers.map(u=>{
            const ue = entries.filter(e=>e.user?._id?.toString()===u._id.toString());
            const um = ue.reduce((s,e)=>s+(e.timeTaken||0),0);
            const avg = ue.length>0 ? Math.round(um/ue.length) : 0;
            return [u.name, ue.length, fmtHM(um), fmtHM(avg)];
          }).sort((a,b)=>b[1]-a[1]),
          summary: null,
        });
      }
    }

    if (dataTypes.includes("attendance")) {
      const attRecs = await Attendance.find({ user:{ $in:userIds }, isDeleted:false, date:{ $gte:fromD, $lte:toD } })
        .populate("user","name").sort({ date:-1 }).limit(500).lean();

      rawData.attendance = {
        totalRecords: attRecs.length,
        byUser: targetUsers.map(u=>({
          name:    u.name,
          present: attRecs.filter(a=>a.user?._id?.toString()===u._id.toString()&&a.checkIn&&a.checkOut).length,
          mins:    attRecs.filter(a=>a.user?._id?.toString()===u._id.toString()).reduce((s,a)=>s+(a.workingMinutes||0),0),
        })),
      };

      // Attendance detail table
      tables.push({
        title:   "📅 Attendance",
        subtitle:`${attRecs.length} records · ${fmt(fromD)} – ${fmt(toD)}`,
        columns: isSingleUser
          ? ["Date","Check In","Check Out","Duration"]
          : ["Employee","Date","Check In","Check Out","Duration"],
        rows: attRecs.slice(0,100).map(a=>{
          const ci = a.checkIn  ? new Date(a.checkIn).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—";
          const co = a.checkOut ? new Date(a.checkOut).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—";
          return isSingleUser
            ? [fmt(a.date), ci, co, fmtHM(a.workingMinutes)]
            : [a.user?.name||"—", fmt(a.date), ci, co, fmtHM(a.workingMinutes)];
        }),
        summary: null,
      });

      if (!isSingleUser) {
        tables.push({
          title:"👥 Per-Employee Attendance",
          subtitle:`${targetUsers.length} employees`,
          columns:["Employee","Present Days","Total Duration"],
          rows: targetUsers.map(u=>{
            const ua = attRecs.filter(a=>a.user?._id?.toString()===u._id.toString()&&a.checkIn&&a.checkOut);
            const um = ua.reduce((s,a)=>s+(a.workingMinutes||0),0);
            return [u.name, ua.length, fmtHM(um)];
          }).sort((a,b)=>b[1]-a[1]),
          summary:null,
        });
      }
    }

    if (dataTypes.includes("leave")) {
      const leaves = await LeaveRequest.find({ user:{ $in:userIds }, fromDate:{ $gte:fromD, $lte:toD } })
        .populate("user","name").sort({ fromDate:-1 }).limit(100).lean();

      rawData.leave = leaves.map(l=>({ user:l.user?.name||"—", from:fmt(l.fromDate), to:fmt(l.toDate), days:l.totalDays, type:l.leaveType, status:l.status }));

      tables.push({
        title:"🗓 Leave Requests",
        subtitle:`${leaves.length} requests`,
        columns:["Employee","From","To","Days","Type","Status"],
        rows: leaves.map(l=>[l.user?.name||"—",fmt(l.fromDate),fmt(l.toDate),l.totalDays,l.leaveType,l.status]),
        summary: [
          { label:"Approved", value:leaves.filter(l=>l.status==="APPROVED").length, color:"green" },
          { label:"Pending",  value:leaves.filter(l=>l.status==="PENDING").length,  color:"amber" },
          { label:"Rejected", value:leaves.filter(l=>l.status==="REJECTED").length, color:"red"   },
        ],
      });
    }

    // ── Step 3: AI summary ────────────────────────────────────────
    const reportRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: ANTHROPIC_HEADERS(),
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 800,
        messages: [{
          role: "user",
          content: `You are a work analytics assistant for an admin. Write a SHORT HTML summary/insight paragraph (not tables — those are shown separately).

QUERY: "${query}"
SCOPE: ${isSingleUser ? targetUsers[0].name : `All ${targetUsers.length} employees`}
PERIOD: ${fmt(fromD)} – ${fmt(toD)}
INTENT: ${intent.intent}

DATA SUMMARY:
${JSON.stringify(rawData, null, 2)}

Write 2-4 short insight sentences as HTML. Highlight key findings, anomalies, who is doing well, who needs attention. Use inline spans for coloring important numbers.
CSS vars: var(--green), var(--red), var(--amber), var(--blue), var(--accent), var(--text2).
Example: <p>Team logged <span style="color:var(--accent);font-weight:700">42.5h</span> total with <span style="color:var(--red)">3 overdue tasks</span> needing attention.</p>
NO tables, NO headers, just 2-4 insightful sentences.`
        }],
      }),
    });
    const reportJson = await reportRes.json();
    if (!reportRes.ok || reportJson.type === "error") throw new Error(reportJson.error?.message || "Anthropic API error on report step");
    const aiSummary = reportJson.content?.[0]?.text || "";

    res.json({ success:true, aiSummary, tables, intent, scope });
  } catch(e) {
    console.error("Admin AI Analytics error:", e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;
