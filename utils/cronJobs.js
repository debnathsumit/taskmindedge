const cron       = require("node-cron");
const User       = require("../models/User");
const WorkEntry  = require("../models/WorkEntry");
const Attendance = require("../models/Attendance");
const Task       = require("../models/Task");
const Holiday    = require("../models/Holiday");
const emailSvc   = require("../utils/emailService");

let _jobs = [];

const today0 = () => {
  const d = new Date(); d.setHours(0,0,0,0); return d;
};
const todayEnd = () => {
  const d = new Date(); d.setHours(23,59,59,999); return d;
};

// ── Job 1: Daily Report → Admin (summary) + Each User (personal) ──
async function runDailyReport() {
  console.log("[CRON] Running daily report...");
  try {
    const cfg = await emailSvc.getConfig();
    if (!cfg.enableDailyReport) return;

    const t0 = today0();
    const t1 = todayEnd();

    const [allWork, allAttendance, allTasks, users] = await Promise.all([
      WorkEntry.find({ workDate: { $gte: t0, $lte: t1 }, isDeleted: false })
        .populate("user", "name mobile email"),
      Attendance.find({ date: { $gte: t0, $lte: t1 }, isDeleted: false })
        .populate("user", "name mobile email"),
      Task.find({ isDeleted: false, status: { $ne: "COMPLETE" } }),
      User.find({ isActive: true, email: { $ne: "", $exists: true } }),
    ]);

    // 1. Admin summary report
    await emailSvc.sendDailyAdminReport({ workEntries: allWork, attendance: allAttendance, date: new Date() });

    // 2. Personal report for each user with an email
    let sentCount = 0;
    for (const user of users) {
      if (!user.email) continue;
      const uid         = user._id.toString();
      const userWork    = allWork.filter(e => e.user?._id?.toString() === uid || e.user?.toString() === uid);
      const userAtt     = allAttendance.filter(a => a.user?._id?.toString() === uid || a.user?.toString() === uid);
      const userTasks   = allTasks.filter(t => t.assignedTo.toString() === uid);

      await emailSvc.sendDailyUserReport({
        user,
        workEntries: userWork,
        attendance:  userAtt,
        tasks:       userTasks,
        date:        new Date(),
      });
      sentCount++;
    }

    console.log(`[CRON] Daily report: admin summary sent, ${sentCount} personal reports sent`);
  } catch (e) {
    console.error("[CRON] Daily report error:", e.message);
  }
}

// ── Job 2: Task Deadline Reminders ───────────────────────────────
async function runTaskDeadlineReminders() {
  console.log("[CRON] Running task deadline reminders...");
  try {
    const cfg = await emailSvc.getConfig();
    if (!cfg.enableTaskReminder) return;

    const now = today0();
    const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
    const dayAfter = new Date(now); dayAfter.setDate(dayAfter.getDate() + 2);

    // Overdue + due today + due tomorrow
    const tasks = await Task.find({
      isDeleted: false,
      status: { $nin: ["COMPLETE"] },
      deadline: { $lte: dayAfter },
    }).populate("assignedTo", "name email");

    for (const task of tasks) {
      if (!task.assignedTo?.email) continue;
      const dl = new Date(task.deadline); dl.setHours(0,0,0,0);
      const daysLeft = Math.round((dl - now) / 86400000);
      // Only send for: overdue, due today, due tomorrow
      if (daysLeft <= 1) {
        await emailSvc.sendTaskDeadlineReminder(task, task.assignedTo, daysLeft);
      }
    }
    console.log(`[CRON] Deadline reminders checked (${tasks.length} tasks)`);
  } catch (e) {
    console.error("[CRON] Task reminder error:", e.message);
  }
}

// ── Job 3: Weekly Score Report → Admin ────────────────────────────
async function runWeeklyScoreReport() {
  console.log("[CRON] Running weekly score report...");
  try {
    const cfg = await emailSvc.getConfig();
    if (!cfg.enableWeeklyScore || !cfg.adminReportEmails?.length) return;

    // Fetch score data via internal logic
    const Holiday  = require("../models/Holiday");
    const now  = new Date();
    const year = now.getFullYear(), mon = now.getMonth();
    const monthStart = new Date(year, mon, 1);
    const today      = new Date(year, mon, now.getDate(), 23, 59, 59);

    const holidays = await Holiday.find({ date: { $gte: monthStart, $lte: today } });
    const holidayDates = new Set(holidays.map(h => new Date(h.date).toISOString().slice(0,10)));

    const countWD = (from, to) => {
      let c=0; const cur=new Date(from);
      while(cur<=to){ const dk=cur.toISOString().slice(0,10); if(cur.getDay()!==0&&!holidayDates.has(dk))c++; cur.setDate(cur.getDate()+1); }
      return c;
    };
    const sumT = (from, to) => {
      let t=0; const cur=new Date(from);
      while(cur<=to){ const dk=cur.toISOString().slice(0,10); const dow=cur.getDay(); if(dow!==0&&!holidayDates.has(dk))t+=dow===6?300:510; cur.setDate(cur.getDate()+1); }
      return t;
    };

    const wde = countWD(monthStart, today);
    const tgt = sumT(monthStart, today);

    const users = await User.find({ isActive: true }).sort({ name: 1 });
    const allWork  = await WorkEntry.find({ workDate:{ $gte:monthStart, $lte:today }, isDeleted:false });
    const allTasks = await Task.find({ isDeleted: false });

    const sigmoid = (x) => 1 / (1 + Math.exp(-0.08 * (x - 50)));

    const scores = users.map(u => {
      const uid  = u._id.toString();
      const work = allWork.filter(e => e.user.toString()===uid);
      const tasks = allTasks.filter(t => t.assignedTo.toString()===uid);
      const tOver = tasks.filter(t => t.status!=="COMPLETE" && t.deadline && new Date(t.deadline)<today);
      const actMins = work.reduce((s,e)=>s+(e.timeTaken||0),0);
      const cE = work.filter(e=>e.status==="COMPLETE").length;
      const aE = work.filter(e=>e.status==="APPROVALPENDING").length;
      const tE = work.filter(e=>e.timeTaken>0).length;
      const bE = work.filter(e=>e.type==="Bugs").length;
      const nE = work.filter(e=>e.type==="New").length;
      const lkE = work.filter(e=>e.task).length;
      const dL = new Set(work.map(e=>new Date(e.workDate).toISOString().slice(0,10))).size;
      const uCl = new Set(work.map(e=>e.client)).size;
      const uPr = new Set(work.map(e=>e.project)).size;
      const tDone = tasks.filter(t=>t.status==="COMPLETE").length;
      const te = work.length;

      const s1 = tgt>0?Math.min(22*(1-Math.exp(-2.5*(actMins/tgt))),22):0;
      const s2 = wde>0?Math.min((dL/wde)*15+Math.min(0,3),18):0;
      const s3 = te>0?Math.min(((cE+aE*0.7)/te)*18,18):0;
      const s4 = te>0?Math.min((tE/te)*12,12):0;
      const s5 = te>0?Math.min((uCl>1?3:1)+(uPr>2?3:uPr>1?1.5:0)+(bE>0&&nE>0?2:0),8):0;
      const s6 = te>0?Math.min((lkE/te)*20,12):0;
      const s7 = tasks.length>0?Math.max(0,Math.min((tDone/Math.max(tasks.length,1))*13-tOver.length*2,10)):0;
      const raw = s1+s2+s3+s4+s5+s6+s7;
      const score = Math.max(0,Math.min(Math.round(raw*0.7+sigmoid(raw)*100*0.3),100));
      const grade = score>=95?"S":score>=87?"A+":score>=78?"A":score>=68?"B+":score>=58?"B":score>=45?"C":"D";

      return { name:u.name, score, grade, totalEntries:te, actualMins:actMins, targetMins:tgt, tasksTotal:tasks.length, tasksComplete:tDone, tasksOverdue:tOver.length };
    });

    scores.sort((a,b) => b.score-a.score);
    await emailSvc.sendWeeklyScoreReport(scores, cfg.adminReportEmails);
    console.log("[CRON] Weekly score report sent");
  } catch (e) {
    console.error("[CRON] Weekly score error:", e.message);
  }
}

// ── Job 4: Daily Work Summary by Client-Project → Admin ──────────
// Runs at 8:30pm Mon–Sat. Shows previous day's work for every user
// grouped by Client → Project with minutes and hours.
async function runDailyWorkSummary() {
  console.log("[CRON] Running daily work summary...");
  try {
    const cfg = await emailSvc.getConfig();
    if (!cfg.enableDailyWorkSummary || !cfg.adminReportEmails?.length) return;

    // Previous working day
    const t0 = new Date(); t0.setDate(t0.getDate() - 1); t0.setHours(0,0,0,0);
    const t1 = new Date(t0); t1.setHours(23,59,59,999);

    const [users, entries] = await Promise.all([
      User.find({ isActive:true }).select("name mobile email"),
      WorkEntry.find({ workDate:{ $gte:t0, $lte:t1 }, isDeleted:false })
        .populate("user","name mobile email"),
    ]);

    // Build per-user → client → project aggregation
    const summary = users.map(user => {
      const uid  = user._id.toString();
      const work = entries.filter(e => (e.user?._id||e.user)?.toString() === uid);
      const clientMap = {};
      work.forEach(e => {
        const key = `${e.client}||${e.project}`;
        if (!clientMap[key]) clientMap[key] = { client:e.client, project:e.project, mins:0, entries:[] };
        clientMap[key].mins    += e.timeTaken || 0;
        clientMap[key].entries.push(e.description);
      });
      return {
        user,
        totalMins: work.reduce((s,e) => s+(e.timeTaken||0), 0),
        rows: Object.values(clientMap).sort((a,b) => b.mins - a.mins),
      };
    }).filter(u => u.totalMins > 0 || true); // include absent users too

    const dateLabel = t0.toLocaleDateString("en-IN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
    const html = buildDailyWorkSummaryHTML(summary, dateLabel);
    const subject = `[WorkLog] Daily Work Summary — ${dateLabel}`;

    for (const to of cfg.adminReportEmails) {
      await emailSvc.sendEmail({ to, subject, html });
    }
    console.log(`[CRON] Daily work summary sent to ${cfg.adminReportEmails.length} admin(s)`);
  } catch(e) { console.error("[CRON] Daily work summary error:", e.message); }
}

function buildDailyWorkSummaryHTML(summary, dateLabel) {
  const fmtH = m => `${Math.floor(m/60)}h ${m%60}m`;
  const rows = summary.map(u => {
    const workRows = u.rows.length === 0
      ? `<tr><td colspan="4" style="color:#999;font-style:italic;padding:8px 12px">No work logged</td></tr>`
      : u.rows.map(r => `
          <tr>
            <td style="padding:6px 12px;border-bottom:1px solid #f0f0f0">${r.client}</td>
            <td style="padding:6px 12px;border-bottom:1px solid #f0f0f0">${r.project}</td>
            <td style="padding:6px 12px;border-bottom:1px solid #f0f0f0;text-align:right">${r.mins}</td>
            <td style="padding:6px 12px;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:600;color:#c0392b">${fmtH(r.mins)}</td>
          </tr>`).join('');
    const totalRow = u.rows.length > 0 ? `
      <tr style="background:#fafafa">
        <td colspan="2" style="padding:8px 12px;font-weight:700">Total</td>
        <td style="padding:8px 12px;text-align:right;font-weight:700">${u.totalMins}</td>
        <td style="padding:8px 12px;text-align:right;font-weight:700;color:#c0392b">${fmtH(u.totalMins)}</td>
      </tr>` : '';
    return `
      <div style="margin-bottom:20px;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
        <div style="background:#c0392b;padding:10px 14px;display:flex;justify-content:space-between;align-items:center">
          <span style="color:#fff;font-weight:700;font-size:14px">${u.user.name}</span>
          <span style="color:rgba(255,255,255,0.85);font-size:12px">${u.user.mobile}</span>
        </div>
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:#f9f9f9">
              <th style="padding:8px 12px;text-align:left;font-size:12px;color:#666;border-bottom:2px solid #e5e7eb">Client</th>
              <th style="padding:8px 12px;text-align:left;font-size:12px;color:#666;border-bottom:2px solid #e5e7eb">Project</th>
              <th style="padding:8px 12px;text-align:right;font-size:12px;color:#666;border-bottom:2px solid #e5e7eb">Mins</th>
              <th style="padding:8px 12px;text-align:right;font-size:12px;color:#666;border-bottom:2px solid #e5e7eb">Hours</th>
            </tr>
          </thead>
          <tbody>${workRows}${totalRow}</tbody>
        </table>
      </div>`;
  }).join('');

  return `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:20px;color:#1a1a2e">
    <div style="background:#c0392b;padding:20px 24px;border-radius:10px 10px 0 0">
      <h1 style="color:#fff;margin:0;font-size:20px">📊 Daily Work Summary</h1>
      <p style="color:rgba(255,255,255,0.85);margin:4px 0 0;font-size:13px">${dateLabel}</p>
    </div>
    <div style="background:#f8f9fa;padding:20px;border-radius:0 0 10px 10px">
      <p style="margin:0 0 16px;font-size:13px;color:#666">
        Below is the work logged by each employee for the day, grouped by Client and Project.
      </p>
      ${rows}
    </div>
    <p style="font-size:11px;color:#aaa;text-align:center;margin-top:16px">WorkLog · Automated Daily Report</p>
  </body></html>`;
}

// ── Job 5: Daily Task & Work Summary → Admin ──────────────────────
// Runs at 8:45pm Mon–Sat. Shows each user's previous day work details
// plus their pending and overdue tasks for the current month.
async function runDailyTaskSummary() {
  console.log("[CRON] Running daily task summary...");
  try {
    const cfg = await emailSvc.getConfig();
    if (!cfg.enableDailyTaskSummary || !cfg.adminReportEmails?.length) return;

    const now = new Date();
    const t0  = new Date(); t0.setDate(t0.getDate()-1); t0.setHours(0,0,0,0);
    const t1  = new Date(t0); t1.setHours(23,59,59,999);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd   = new Date(now.getFullYear(), now.getMonth()+1, 0, 23,59,59,999);

    const [users, entries, tasks] = await Promise.all([
      User.find({ isActive:true }).select("name mobile email"),
      WorkEntry.find({ workDate:{$gte:t0,$lte:t1}, isDeleted:false }).populate("user","name"),
      Task.find({ isDeleted:false, deadline:{$gte:monthStart,$lte:monthEnd} })
        .populate("assignedTo","name").populate("assignedBy","name"),
    ]);

    const todayMid = new Date(); todayMid.setHours(0,0,0,0);
    const data = users.map(user => {
      const uid        = user._id.toString();
      const dayWork    = entries.filter(e => (e.user?._id||e.user)?.toString()===uid);
      const userTasks  = tasks.filter(t => t.assignedTo?._id?.toString()===uid || t.assignedTo?.toString()===uid);
      const pending    = userTasks.filter(t => !["COMPLETE","APPROVALPENDING"].includes(t.status) && new Date(t.deadline) >= todayMid);
      const overdue    = userTasks.filter(t => !["COMPLETE","APPROVALPENDING"].includes(t.status) && new Date(t.deadline) < todayMid);
      const total      = dayWork.reduce((s,e) => s+(e.timeTaken||0), 0);
      return { user, dayWork, total, userTasks, pending, overdue };
    });

    const dateLabel = t0.toLocaleDateString("en-IN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
    const html = buildDailyTaskSummaryHTML(data, dateLabel, now);
    const subject = `[WorkLog] Task & Work Summary — ${dateLabel}`;

    for (const to of cfg.adminReportEmails) {
      await emailSvc.sendEmail({ to, subject, html });
    }
    console.log(`[CRON] Daily task summary sent to ${cfg.adminReportEmails.length} admin(s)`);
  } catch(e) { console.error("[CRON] Daily task summary error:", e.message); }
}

function buildDailyTaskSummaryHTML(data, dateLabel, now) {
  const fmtH  = m => `${Math.floor(m/60)}h ${m%60}m`;
  const fmtDt = d => new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
  const monthName = now.toLocaleDateString("en-IN",{month:"long",year:"numeric"});

  const sections = data.map(u => {
    // Work entries table
    const workTable = u.dayWork.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin-bottom:10px">
          <thead><tr style="background:#f3f4f6">
            <th style="padding:6px 10px;text-align:left;font-size:11px;color:#666;border-bottom:1px solid #e5e7eb">Client · Project</th>
            <th style="padding:6px 10px;text-align:left;font-size:11px;color:#666;border-bottom:1px solid #e5e7eb">Description</th>
            <th style="padding:6px 10px;text-align:right;font-size:11px;color:#666;border-bottom:1px solid #e5e7eb">Mins</th>
          </tr></thead>
          <tbody>
            ${u.dayWork.map((e,i) => `<tr style="${i%2?'background:#fafafa':''}">
              <td style="padding:5px 10px;font-size:12px;white-space:nowrap">${e.client} · ${e.project}</td>
              <td style="padding:5px 10px;font-size:12px;color:#444">${e.description?.slice(0,60)||'—'}</td>
              <td style="padding:5px 10px;text-align:right;font-weight:600;font-size:12px">${e.timeTaken}</td>
            </tr>`).join('')}
            <tr style="background:#f0f0f0">
              <td colspan="2" style="padding:6px 10px;font-weight:700;font-size:12px">Total</td>
              <td style="padding:6px 10px;text-align:right;font-weight:700;font-size:12px;color:#c0392b">${u.total} min (${fmtH(u.total)})</td>
            </tr>
          </tbody>
        </table>`
      : `<p style="color:#999;font-style:italic;font-size:12px;margin:4px 0 10px">No work logged for this day.</p>`;

    // Task summary pills
    const taskPills = `
      <div style="display:flex;gap:10px;margin-bottom:8px;flex-wrap:wrap">
        <span style="background:#dcfce7;color:#16a34a;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600">
          ✅ ${u.userTasks.filter(t=>t.status==='COMPLETE').length} Completed
        </span>
        <span style="background:#fef3c7;color:#d97706;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600">
          ⏳ ${u.pending.length} Pending
        </span>
        <span style="background:#fee2e2;color:#dc2626;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600">
          ⚠ ${u.overdue.length} Overdue
        </span>
      </div>`;

    const taskDetails = (u.pending.length > 0 || u.overdue.length > 0) ? `
      <div style="font-size:12px;margin-top:6px">
        ${u.overdue.length > 0 ? `
          <div style="font-weight:700;color:#dc2626;margin-bottom:4px">⚠ Overdue Tasks</div>
          ${u.overdue.map(t=>`<div style="padding:4px 8px;background:#fff5f5;border-left:3px solid #dc2626;margin-bottom:3px;border-radius:0 4px 4px 0">
            <span style="font-weight:600">#${t.taskNumber}</span> ${t.description?.slice(0,60)}
            <span style="color:#dc2626;font-size:11px;margin-left:8px">Due: ${fmtDt(t.deadline)}</span>
          </div>`).join('')}` : ''}
        ${u.pending.length > 0 ? `
          <div style="font-weight:700;color:#d97706;margin:8px 0 4px">⏳ Pending Tasks (${monthName})</div>
          ${u.pending.map(t=>`<div style="padding:4px 8px;background:#fffbeb;border-left:3px solid #d97706;margin-bottom:3px;border-radius:0 4px 4px 0">
            <span style="font-weight:600">#${t.taskNumber}</span> ${t.description?.slice(0,60)}
            <span style="color:#d97706;font-size:11px;margin-left:8px">Due: ${fmtDt(t.deadline)}</span>
          </div>`).join('')}` : ''}
      </div>` : '';

    return `
      <div style="margin-bottom:20px;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
        <div style="background:#1a1a2e;padding:10px 14px;display:flex;justify-content:space-between;align-items:center">
          <span style="color:#fff;font-weight:700;font-size:14px">${u.user.name}</span>
          <span style="color:rgba(255,255,255,0.7);font-size:12px">${u.user.mobile}</span>
        </div>
        <div style="padding:12px 14px">
          <div style="font-size:12px;font-weight:700;color:#444;margin-bottom:6px">📝 Work — ${dateLabel}</div>
          ${workTable}
          <div style="font-size:12px;font-weight:700;color:#444;margin:10px 0 6px">📋 Task Status — ${monthName}</div>
          ${taskPills}
          ${taskDetails}
        </div>
      </div>`;
  }).join('');

  return `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:750px;margin:0 auto;padding:20px;color:#1a1a2e">
    <div style="background:linear-gradient(135deg,#1a1a2e,#c0392b);padding:22px 26px;border-radius:10px 10px 0 0">
      <h1 style="color:#fff;margin:0;font-size:20px">📋 Task & Work Daily Summary</h1>
      <p style="color:rgba(255,255,255,0.8);margin:4px 0 0;font-size:13px">${dateLabel} · ${monthName} Task Overview</p>
    </div>
    <div style="background:#f8f9fa;padding:20px;border-radius:0 0 10px 10px">
      ${sections}
    </div>
    <p style="font-size:11px;color:#aaa;text-align:center;margin-top:16px">WorkLog · Automated Daily Report</p>
  </body></html>`;
}

// ── Start all crons ───────────────────────────────────────────────
async function startCronJobs() {
  try {
    const cfg = await emailSvc.getConfig();

    // Stop existing jobs
    _jobs.forEach(j => j.stop());
    _jobs = [];

    // Daily report (default: 8pm Mon-Sat)
    if (cfg.dailyReportCron) {
      const j1 = cron.schedule(cfg.dailyReportCron, runDailyReport, { scheduled: true });
      _jobs.push(j1);
      console.log(`[CRON] Daily report scheduled: ${cfg.dailyReportCron}`);
    }

    // Task deadline reminders (every morning 9am)
    const j2 = cron.schedule("0 9 * * 1-6", runTaskDeadlineReminders, { scheduled: true });
    _jobs.push(j2);

    // Weekly score (default: Monday 9am)
    if (cfg.weeklyReportCron) {
      const j3 = cron.schedule(cfg.weeklyReportCron, runWeeklyScoreReport, { scheduled: true });
      _jobs.push(j3);
      console.log(`[CRON] Weekly score scheduled: ${cfg.weeklyReportCron}`);
    }

    // Job 4: Daily work summary by client-project (8:30pm Mon-Sat)
    const j4 = cron.schedule("30 20 * * 1-6", runDailyWorkSummary, { scheduled: true });
    _jobs.push(j4);

    // Job 5: Daily task & work summary (8:45pm Mon-Sat)
    const j5 = cron.schedule("45 20 * * 1-6", runDailyTaskSummary, { scheduled: true });
    _jobs.push(j5);

    console.log(`[CRON] ${_jobs.length} jobs started`);
  } catch (e) {
    console.error("[CRON] Failed to start jobs:", e.message);
  }
}

module.exports = { startCronJobs, runDailyReport, runWeeklyScoreReport, runTaskDeadlineReminders, runDailyWorkSummary, runDailyTaskSummary };
