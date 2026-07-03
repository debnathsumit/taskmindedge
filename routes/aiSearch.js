const express = require("express");
const router  = express.Router();
const { protect } = require("../middleware/auth");

// POST /api/work/ai-search
router.post("/ai-search", protect, async (req, res) => {
  try {
    const { query } = req.body;
    if (!query?.trim()) return res.status(400).json({ success:false, message:"Query is required." });

    const User         = require("../models/User");
    const WorkEntry    = require("../models/WorkEntry");
    const Task         = require("../models/Task");
    const Attendance   = require("../models/Attendance");
    const LeaveRequest = require("../models/LeaveRequest");

    const uid  = req.user._id;
    const user = await User.findById(uid).select("name mobile role monthlySalary");

    // ── Step 1: Ask Claude to parse the intent ─────────────────────
    const intentRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 300,
        messages: [{
          role: "user",
          content: `You are a data intent parser. Given a user query about their work data, extract the intent as JSON only (no explanation).

User query: "${query}"
Today's date: ${new Date().toISOString().split('T')[0]}

Return ONLY valid JSON with these fields:
{
  "dataTypes": ["tasks"|"work"|"attendance"|"leave"|"score"],
  "fromDate": "YYYY-MM-DD",
  "toDate": "YYYY-MM-DD",
  "filters": {
    "status": null|"PENDING"|"WIP"|"APPROVALPENDING"|"COMPLETE"|"overdue",
    "taskNumber": null|"string",
    "client": null|"string",
    "project": null|"string"
  },
  "intent": "one line description of what the user wants"
}
showTables rule: true ONLY for explicit record-level requests like "task report", "show tasks", "list my entries", "attendance records". Set false for: summary/count questions ("how many hours", "total work this month", "how am I doing"), status questions ("do I have overdue tasks"), any general overview. When in doubt, set false.`
        }],
      }),
    });

    const intentJson = await intentRes.json();
    if (!intentRes.ok || intentJson.type === "error") {
      console.error("Anthropic intent error:", JSON.stringify(intentJson));
      throw new Error(intentJson.error?.message || "Anthropic API error on intent step");
    }
    let intentText = intentJson.content?.[0]?.text || "{}";
    intentText = intentText.replace(/```json|```/g, "").trim();

    let intent;
    try { intent = JSON.parse(intentText); }
    catch { intent = { dataTypes:["tasks","work"], fromDate: null, toDate: null, filters:{}, intent: query }; }

    const fromD = intent.fromDate ? new Date(intent.fromDate) : (() => { const d=new Date(); d.setDate(d.getDate()-30); return d; })();
    const toD   = intent.toDate   ? new Date(intent.toDate+"T23:59:59") : new Date();
    fromD.setHours(0,0,0,0);

    const dataTypes = intent.dataTypes || ["tasks","work"];

    // ── Step 2: Fetch relevant data ─────────────────────────────────
    const fetchedData = {};

    if (dataTypes.includes("tasks")) {
      const taskFilter = { assignedTo:uid, isDeleted:false };
      if (intent.fromDate || intent.toDate) taskFilter.deadline = { $gte:fromD, $lte:toD };
      if (intent.filters?.status === "overdue") {
        taskFilter.status = { $nin:["COMPLETE","APPROVALPENDING"] };
        taskFilter.deadline = { $lt: new Date() };
      } else if (intent.filters?.status) {
        taskFilter.status = intent.filters.status;
      }
      if (intent.filters?.taskNumber) taskFilter.taskNumber = new RegExp(intent.filters.taskNumber, "i");
      if (intent.filters?.client)     taskFilter.client  = new RegExp(intent.filters.client, "i");
      if (intent.filters?.project)    taskFilter.project = new RegExp(intent.filters.project, "i");

      const tasks = await Task.find(taskFilter)
        .sort({ deadline: 1, createdAt: -1 })
        .limit(50)
        .lean();

      fetchedData.tasks = tasks.map(t => ({
        taskNumber: t.taskNumber,
        client:     t.client,
        project:    t.project,
        description:t.description,
        type:       t.type,
        status:     t.status,
        deadline:   t.deadline ? new Date(t.deadline).toLocaleDateString("en-IN") : "—",
        completedAt:t.completedAt ? new Date(t.completedAt).toLocaleDateString("en-IN") : null,
        isOverdue:  t.status !== "COMPLETE" && t.status !== "APPROVALPENDING" && t.deadline && new Date(t.deadline) < new Date(),
      }));
    }

    if (dataTypes.includes("work")) {
      const workFilter = { user:uid, isDeleted:false, workDate:{$gte:fromD,$lte:toD} };
      if (intent.filters?.client)  workFilter.client  = new RegExp(intent.filters.client, "i");
      if (intent.filters?.project) workFilter.project = new RegExp(intent.filters.project, "i");
      if (intent.filters?.status && intent.filters.status !== "overdue") workFilter.status = intent.filters.status;

      const entries = await WorkEntry.find(workFilter).sort({ workDate:-1 }).limit(100).lean();
      fetchedData.work = {
        totalEntries:  entries.length,
        totalMins:     entries.reduce((s,e)=>s+(e.timeTaken||0),0),
        byDate:        Object.entries(entries.reduce((acc,e) => {
          const dk = e.workDate.toISOString().split("T")[0];
          if(!acc[dk]) acc[dk]=0;
          acc[dk]+=e.timeTaken||0;
          return acc;
        },{})).map(([date,mins])=>({date,mins})).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,20),
        entries: entries.slice(0,30).map(e=>({
          date:        e.workDate.toLocaleDateString("en-IN"),
          client:      e.client,
          project:     e.project,
          description: e.description,
          type:        e.type,
          status:      e.status,
          mins:        e.timeTaken||0,
        })),
      };
    }

    if (dataTypes.includes("attendance")) {
      const attRecs = await Attendance.find({
        user:uid, isDeleted:false, date:{$gte:fromD,$lte:toD}
      }).sort({ date:-1 }).limit(60).lean();

      fetchedData.attendance = {
        totalDays:   attRecs.length,
        presentDays: attRecs.filter(a=>a.checkIn&&a.checkOut).length,
        totalMins:   attRecs.reduce((s,a)=>s+(a.workingMinutes||0),0),
        records: attRecs.slice(0,20).map(a=>({
          date:     a.date.toLocaleDateString("en-IN"),
          checkIn:  a.checkIn  ? new Date(a.checkIn).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
          checkOut: a.checkOut ? new Date(a.checkOut).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"}) : "—",
          mins:     a.workingMinutes||0,
        })),
      };
    }

    if (dataTypes.includes("leave")) {
      const leaves = await LeaveRequest.find({
        user:uid, fromDate:{$gte:fromD,$lte:toD}
      }).sort({ fromDate:-1 }).limit(20).lean();
      fetchedData.leave = leaves.map(l=>({
        from:     l.fromDate.toLocaleDateString("en-IN"),
        to:       l.toDate.toLocaleDateString("en-IN"),
        days:     l.totalDays,
        type:     l.leaveType,
        status:   l.status,
        reason:   l.reason,
      }));
    }

    // ── Step 3: Ask Claude for a brief answer + decide if table needed ──
    const reportRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 600,
        messages: [{
          role: "user",
          content: `You are a personal work analytics assistant. Answer this query concisely.

USER: ${user.name}
QUERY: "${query}"
PERIOD: ${fromD.toLocaleDateString("en-IN")} to ${toD.toLocaleDateString("en-IN")}
INTENT: ${intent.intent}

DATA:
${JSON.stringify(fetchedData, null, 2)}

Write 2-4 HTML sentences directly answering the query. Highlight key numbers with color.
CSS vars: var(--accent), var(--green), var(--red), var(--amber), var(--blue), var(--text2).
Example: <p>You logged <span style="color:var(--accent);font-weight:700">42h 30m</span> this month across <span style="font-weight:700">18 entries</span>. You have <span style="color:var(--red);font-weight:700">2 overdue tasks</span>.</p>
NO tables, NO headers — just 2-4 concise insight sentences.`
        }],
      }),
    });

    const reportJson = await reportRes.json();
    if (!reportRes.ok || reportJson.type === "error") {
      console.error("Anthropic report error:", JSON.stringify(reportJson));
      throw new Error(reportJson.error?.message || "Anthropic API error on report step");
    }
    const aiSummary = reportJson.content?.[0]?.text || "";

    // ── Build tables from fetched data (only if relevant) ──────────
    const fmt    = d => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "—";
    const fmtHM  = m => m ? Math.floor(m/60)+"h "+m%60+"m" : "—";
    const tables = [];

    if (intent.showTables && fetchedData.tasks?.length) {
      tables.push({
        title:"📋 Tasks", subtitle:`${fetchedData.tasks.length} tasks`,
        columns:["Task #","Client","Project","Description","Status","Deadline","Completed"],
        rows: fetchedData.tasks.map(t=>[t.taskNumber,t.client,t.project,(t.description||"").substring(0,55),t.status,t.deadline,t.completedAt||"—"]),
        summary:[
          { label:"Total",    value:fetchedData.tasks.length },
          { label:"Complete", value:fetchedData.tasks.filter(t=>t.status==="COMPLETE").length, color:"green" },
          { label:"Overdue",  value:fetchedData.tasks.filter(t=>t.isOverdue).length, color:"red" },
        ],
      });
    }

    if (intent.showTables && fetchedData.work?.entries?.length) {
      tables.push({
        title:"⏱ Work Entries", subtitle:`${fetchedData.work.totalEntries} entries · ${fmtHM(fetchedData.work.totalMins)} total`,
        columns:["Date","Client","Project","Description","Status","Duration"],
        rows: fetchedData.work.entries.map(e=>[e.date,e.client,e.project,(e.description||"").substring(0,55),e.status,fmtHM(e.mins)]),
        summary:[
          { label:"Total Hours", value:fmtHM(fetchedData.work.totalMins), color:"accent" },
          { label:"Entries",     value:fetchedData.work.totalEntries },
        ],
      });
    }

    if (intent.showTables && fetchedData.attendance?.records?.length) {
      tables.push({
        title:"📅 Attendance", subtitle:`${fetchedData.attendance.presentDays} present days`,
        columns:["Date","Check In","Check Out","Duration"],
        rows: fetchedData.attendance.records.map(a=>[a.date,a.checkIn,a.checkOut,fmtHM(a.mins)]),
        summary:null,
      });
    }

    if (intent.showTables && fetchedData.leave?.length) {
      tables.push({
        title:"🗓 Leave", subtitle:`${fetchedData.leave.length} requests`,
        columns:["From","To","Days","Type","Status"],
        rows: fetchedData.leave.map(l=>[l.from,l.to,l.days,l.type,l.status]),
        summary:null,
      });
    }

    res.json({ success:true, aiSummary, tables, intent });
  } catch(e) {
    console.error("AI Search error:", e);
    res.status(500).json({ success:false, message:e.message });
  }
});

module.exports = router;
