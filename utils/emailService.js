const nodemailer  = require("nodemailer");
const EmailConfig = require("../models/EmailConfig");
const EmailLog    = require("../models/EmailLog");

let _transporter = null;
let _config      = null;

// ── Load / refresh config ─────────────────────────────────────────
async function getConfig() {
  let cfg = await EmailConfig.findOne();
  if (!cfg) cfg = await EmailConfig.create({});
  _config = cfg;
  return cfg;
}

async function getTransporter() {
  const cfg = await getConfig();
  if (!cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass) return null;
  _transporter = nodemailer.createTransport({
    host:   cfg.smtpHost,
    port:   cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth:   { user: cfg.smtpUser, pass: cfg.smtpPass },
  });
  return _transporter;
}

// ── Core send ─────────────────────────────────────────────────────
async function sendEmail({ to, subject, html, type = "TEST", triggeredBy = "SYSTEM" }) {
  try {
    const transport = await getTransporter();
    if (!transport) {
      await EmailLog.create({ type, to, subject, status:"FAILED", error:"SMTP not configured", triggeredBy });
      return { ok: false, error: "SMTP not configured" };
    }

    await transport.sendMail({
      from: `"${_config.fromName}" <${_config.fromEmail || _config.smtpUser}>`,
      to, subject, html,
    });

    await EmailLog.create({ type, to, subject, status:"SENT", triggeredBy });
    return { ok: true };
  } catch (err) {
    await EmailLog.create({ type, to, subject, status:"FAILED", error: err.message, triggeredBy });
    return { ok: false, error: err.message };
  }
}

// ── Email templates ───────────────────────────────────────────────
const base = (title, body) => `
<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  body{font-family:Arial,sans-serif;background:#f4f6f8;margin:0;padding:20px}
  .card{background:#fff;border-radius:10px;padding:28px 32px;max-width:600px;margin:0 auto;box-shadow:0 2px 8px rgba(0,0,0,0.08)}
  h2{color:#A13537;margin:0 0 4px}
  .subtitle{color:#6B7280;font-size:14px;margin:0 0 20px}
  table{width:100%;border-collapse:collapse;margin:16px 0;font-size:14px}
  th{background:#f4f6f8;padding:10px 12px;text-align:left;color:#6B7280;font-size:12px;text-transform:uppercase;letter-spacing:.05em}
  td{padding:9px 12px;border-bottom:1px solid #f0f0f0;color:#374151}
  tr:last-child td{border-bottom:none}
  .badge{display:inline-block;padding:2px 9px;border-radius:20px;font-size:12px;font-weight:600}
  .badge-green{background:#dcfce7;color:#166534}
  .badge-amber{background:#fef3c7;color:#92400e}
  .badge-blue{background:#dbeafe;color:#1e40af}
  .badge-red{background:#fee2e2;color:#991b1b}
  .badge-purple{background:#ede9fe;color:#5b21b6}
  .stat{text-align:center;padding:12px 8px}
  .stat-val{font-size:28px;font-weight:800;color:#A13537;line-height:1}
  .stat-lbl{font-size:12px;color:#6B7280;margin-top:4px}
  .stats-row{display:flex;gap:4px;margin:16px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden}
  .stats-row .stat{flex:1;border-right:1px solid #e5e7eb}
  .stats-row .stat:last-child{border-right:none}
  .footer{margin-top:24px;font-size:12px;color:#9CA3AF;text-align:center;border-top:1px solid #f0f0f0;padding-top:16px}
  .accent{color:#A13537}
</style></head>
<body><div class="card">
  <h2>WorkLog</h2>
  <p class="subtitle">${title}</p>
  ${body}
  <div class="footer">WorkLog Daily Work Tracker &nbsp;·&nbsp; Auto-generated report</div>
</div></body></html>`;

const statusBadge = (s) => {
  const m = { PENDING:'badge-amber', WIP:'badge-blue', APPROVALPENDING:'badge-purple', COMPLETE:'badge-green' };
  const l = { PENDING:'Pending', WIP:'WIP', APPROVALPENDING:'Approval', COMPLETE:'Complete' };
  return `<span class="badge ${m[s]||''}">${l[s]||s}</span>`;
};

const fmt = (d) => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}) : "—";
const fmtT = (d) => d ? new Date(d).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",hour12:true}) : "—";

// 1. Daily Work + Attendance Summary → Admin
async function sendDailyAdminReport({ workEntries, attendance, date }) {
  const cfg = await getConfig();
  if (!cfg.enableDailyReport || !cfg.adminReportEmails?.length) return;

  const dateLabel = new Date(date).toLocaleDateString("en-IN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});

  // Aggregate work
  const statusCounts = { PENDING:0, WIP:0, APPROVALPENDING:0, COMPLETE:0 };
  workEntries.forEach(e => { if (statusCounts[e.status]!==undefined) statusCounts[e.status]++; });
  const totalMins = workEntries.reduce((s,e) => s+(e.timeTaken||0),0);

  // Attendance
  const present   = attendance.filter(a => a.checkIn).length;
  const checkedOut = attendance.filter(a => a.checkOut).length;

  const workRows = workEntries.slice(0,20).map(e => `
    <tr>
      <td>${esc(e.user?.name||"—")}</td>
      <td>${esc(e.client)} / ${esc(e.project)}</td>
      <td style="max-width:200px">${esc(e.description?.slice(0,80))}${e.description?.length>80?"…":""}</td>
      <td>${e.timeTaken||"—"}</td>
      <td>${statusBadge(e.status)}</td>
    </tr>`).join("");

  const attRows = attendance.map(a => `
    <tr>
      <td>${esc(a.user?.name||"—")}</td>
      <td style="color:green">${fmtT(a.checkIn)}</td>
      <td style="color:${a.checkOut?"#dc2626":"#6B7280"}">${fmtT(a.checkOut)}</td>
      <td>${a.workingMinutes ? a.workingMinutes+" min" : "—"}</td>
    </tr>`).join("");

  const html = base(`Daily Report — ${dateLabel}`, `
    <div class="stats-row">
      <div class="stat"><div class="stat-val">${workEntries.length}</div><div class="stat-lbl">Work Entries</div></div>
      <div class="stat"><div class="stat-val" style="color:#16A34A">${statusCounts.COMPLETE}</div><div class="stat-lbl">Completed</div></div>
      <div class="stat"><div class="stat-val" style="color:#2563EB">${totalMins}</div><div class="stat-lbl">Total Mins</div></div>
      <div class="stat"><div class="stat-val" style="color:#7C3AED">${present}</div><div class="stat-lbl">Present</div></div>
      <div class="stat"><div class="stat-val">${checkedOut}</div><div class="stat-lbl">Checked Out</div></div>
    </div>

    <p style="font-weight:600;color:#374151;margin:20px 0 8px">📋 Work Entries (${workEntries.length})</p>
    ${workEntries.length ? `
    <table>
      <tr><th>Employee</th><th>Client / Project</th><th>Description</th><th>Mins</th><th>Status</th></tr>
      ${workRows}
      ${workEntries.length>20?`<tr><td colspan="5" style="color:#6B7280;text-align:center">+${workEntries.length-20} more entries…</td></tr>`:""}
    </table>` : `<p style="color:#9CA3AF">No work entries today.</p>`}

    <p style="font-weight:600;color:#374151;margin:20px 0 8px">🏢 Attendance (${attendance.length})</p>
    ${attendance.length ? `
    <table>
      <tr><th>Employee</th><th>Check In</th><th>Check Out</th><th>Duration</th></tr>
      ${attRows}
    </table>` : `<p style="color:#9CA3AF">No attendance records today.</p>`}
  `);

  for (const email of cfg.adminReportEmails) {
    await sendEmail({ to: email, subject: `WorkLog Daily Report — ${dateLabel}`, html, type:"DAILY_REPORT" });
  }
}

// 2. Attendance Confirmation → Individual User
async function sendAttendanceConfirmation(user, record, action) {
  if (!user.email) {
    console.log(`[EMAIL] Attendance confirmation: no email for ${user.name} — skipped`);
    return;
  }

  const dateLabel = new Date(record.date).toLocaleDateString("en-IN",{weekday:"long",day:"2-digit",month:"long"});
  const isCheckIn = action === "checkin";
  const time = isCheckIn ? fmtT(record.checkIn) : fmtT(record.checkOut);
  const location = isCheckIn ? record.checkInLocation?.address : record.checkOutLocation?.address;

  const html = base(
    `Attendance ${isCheckIn?"Check-In":"Check-Out"} Confirmed`,
    `<p>Hi <strong>${user.name}</strong>,</p>
    <p>Your attendance has been recorded for <strong>${dateLabel}</strong>.</p>
    <div class="stats-row">
      ${isCheckIn ? `
        <div class="stat"><div class="stat-val" style="color:#16A34A">${fmtT(record.checkIn)}</div><div class="stat-lbl">Check In</div></div>` : `
        <div class="stat"><div class="stat-val" style="color:#16A34A">${fmtT(record.checkIn)}</div><div class="stat-lbl">Check In</div></div>
        <div class="stat"><div class="stat-val" style="color:#dc2626">${fmtT(record.checkOut)}</div><div class="stat-lbl">Check Out</div></div>
        <div class="stat"><div class="stat-val" style="color:#A13537">${record.workingMinutes||0} min</div><div class="stat-lbl">Total</div></div>`}
    </div>
    ${location ? `<p style="font-size:13px;color:#6B7280">📍 ${isCheckIn?"Check-in":"Check-out"} location: ${location}</p>` : ""}
    <p style="color:#6B7280;font-size:13px">Have a productive day! 🎯</p>`
  );

  await sendEmail({
    to:      user.email,
    subject: `WorkLog — Attendance ${isCheckIn?"Check-In":"Check-Out"} at ${time}`,
    html,
    type:    "ATTENDANCE_CONFIRMATION",
  });
}

// Admin alert — fires on every check-in/out regardless of config
async function sendAttendanceAdminAlert(user, record, action) {
  try {
    const cfg = await getConfig();
    const adminEmails = (cfg.adminReportEmails || []).filter(e => e && e.includes('@'));
    if (!adminEmails.length) return;

    const isCheckIn  = action === "checkin";
    const dateLabel  = new Date(record.date).toLocaleDateString("en-IN",{weekday:"long",day:"2-digit",month:"long"});
    const time       = fmtT(isCheckIn ? record.checkIn : record.checkOut);
    const location   = isCheckIn ? record.checkInLocation?.address : record.checkOutLocation?.address;
    const emoji      = isCheckIn ? "🟢" : "🔴";

    const html = base(
      `${emoji} ${user.name} — ${isCheckIn?"Check-In":"Check-Out"}`,
      `<p>Attendance update from <strong>${user.name}</strong> (${user.mobile||""})</p>
      <div class="stats-row">
        <div class="stat">
          <div class="stat-val" style="color:${isCheckIn?"#16A34A":"#dc2626"}">${time}</div>
          <div class="stat-lbl">${isCheckIn?"Check In":"Check Out"}</div>
        </div>
        <div class="stat">
          <div class="stat-val">${dateLabel}</div>
          <div class="stat-lbl">Date</div>
        </div>
        ${!isCheckIn && record.workingMinutes ? `
        <div class="stat">
          <div class="stat-val" style="color:#A13537">${record.workingMinutes} min</div>
          <div class="stat-lbl">Total Time</div>
        </div>` : ""}
      </div>
      ${location ? `<p style="font-size:13px;color:#6B7280">📍 Location: ${location}</p>` : ""}
      <p style="color:#6B7280;font-size:13px">This is an automated attendance notification.</p>`
    );

    await sendEmail({
      to:      adminEmails.join(","),
      subject: `WorkLog — ${emoji} ${user.name} ${isCheckIn?"Checked In":"Checked Out"} at ${time}`,
      html,
      type:    "ATTENDANCE_ADMIN_ALERT",
    });
  } catch(e) {
    console.error('[EMAIL] Admin attendance alert failed:', e.message);
  }
}

// 3. Task Assigned → Assignee
async function sendTaskAssigned(task, assigneeUser) {
  const cfg = await getConfig();
  if (!cfg.enableTaskAssigned) return;
  if (!assigneeUser?.email) {
    console.log(`[EMAIL] Task assigned: no email for user ${assigneeUser?.name||'?'} — skipped`);
    return;
  }

  const html = base("New Task Assigned to You", `
    <p>Hi <strong>${assigneeUser.name}</strong>,</p>
    <p>A new task has been assigned to you by <strong>${task.assignedBy?.name||"Admin"}</strong>.</p>
    <table>
      <tr><th>Field</th><th>Details</th></tr>
      <tr><td>Task #</td><td><strong class="accent">${task.taskNumber}</strong></td></tr>
      <tr><td>Client</td><td>${esc(task.client)}</td></tr>
      <tr><td>Project</td><td>${esc(task.project)}</td></tr>
      <tr><td>Description</td><td>${esc(task.description)}</td></tr>
      <tr><td>Deadline</td><td><strong style="color:${task.deadline&&new Date(task.deadline)<new Date()?"#dc2626":"#374151"}">${fmt(task.deadline)}</strong></td></tr>
      <tr><td>Status</td><td>${statusBadge(task.status)}</td></tr>
    </table>
    <p style="color:#6B7280;font-size:13px">Login to WorkLog to view and update this task.</p>
  `);

  await sendEmail({ to: assigneeUser.email, subject: `WorkLog — New Task: ${task.taskNumber} — ${task.project}`, html, type:"TASK_ASSIGNED" });
}

// 4. Task Deadline Reminder → Assignee (called by cron)
async function sendTaskDeadlineReminder(task, assigneeUser, daysLeft) {
  const cfg = await getConfig();
  if (!cfg.enableTaskReminder || !assigneeUser.email) return;

  const urgency = daysLeft === 0 ? "DUE TODAY 🚨" : daysLeft < 0 ? `OVERDUE by ${Math.abs(daysLeft)} day(s) ⚠` : `Due in ${daysLeft} day(s)`;

  const html = base(`Task Deadline Reminder — ${urgency}`, `
    <p>Hi <strong>${assigneeUser.name}</strong>,</p>
    <p>This is a reminder about a pending task:</p>
    <table>
      <tr><th>Field</th><th>Details</th></tr>
      <tr><td>Task #</td><td><strong class="accent">${task.taskNumber}</strong></td></tr>
      <tr><td>Client / Project</td><td>${esc(task.client)} / ${esc(task.project)}</td></tr>
      <tr><td>Deadline</td><td><strong style="color:#dc2626">${fmt(task.deadline)} (${urgency})</strong></td></tr>
      <tr><td>Status</td><td>${statusBadge(task.status)}</td></tr>
    </table>
    <p style="color:#6B7280;font-size:13px">Please update the task status in WorkLog.</p>
  `);

  await sendEmail({ to: assigneeUser.email, subject: `WorkLog — Task Reminder: ${task.taskNumber} — ${urgency}`, html, type:"TASK_DEADLINE_REMINDER" });
}

// 5. Leave Submitted → Admin; Leave Reviewed → User
async function sendLeaveNotification(leave, user, adminEmails, action) {
  const cfg = await getConfig();
  const fmt2 = d => new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
  const daysLabel = leave.isHalfDay ? "½ day" : `${leave.totalDays} day${leave.totalDays!==1?"s":""}`;
  const leaveTypeLabel = {CASUAL:"Casual",SICK:"Sick",EARNED:"Earned",OTHER:"Other"}[leave.leaveType] || leave.leaveType;

  if (action === "submitted") {
    // Email to admin(s)
    const html = base("📋 New Leave Request", `
      <p>A leave request has been submitted and requires your review:</p>
      <table>
        <tr><th>Employee</th><td><strong>${esc(user.name)}</strong> (${user.mobile})</td></tr>
        <tr><th>Leave Type</th><td>${leaveTypeLabel}</td></tr>
        <tr><th>From</th><td>${fmt2(leave.fromDate)}</td></tr>
        <tr><th>To</th><td>${fmt2(leave.toDate)}</td></tr>
        <tr><th>Duration</th><td><strong>${daysLabel}</strong>${leave.isHalfDay?" (Half Day)":""}</td></tr>
        <tr><th>Reason</th><td>${esc(leave.reason)}</td></tr>
      </table>
      <p style="color:#6B7280;font-size:13px">Please login to WorkLog to approve or reject this request.</p>
    `);
    for (const email of (adminEmails||[]).filter(e=>e&&e.includes("@"))) {
      await sendEmail({
        to: email,
        subject: `[WorkLog] Leave Request — ${user.name} (${daysLabel})`,
        html, type:"LEAVE_SUBMITTED"
      });
    }
  } else if ((action === "approved" || action === "rejected") && user?.email) {
    const isApproved = action === "approved";
    const html = base(`Leave ${isApproved?"Approved ✅":"Rejected ❌"}`, `
      <p>Hi <strong>${esc(user.name)}</strong>,</p>
      <p>Your leave request has been <strong style="color:${isApproved?"#16A34A":"#dc2626"}">${isApproved?"APPROVED":"REJECTED"}</strong>.</p>
      <table>
        <tr><th>Leave Type</th><td>${leaveTypeLabel}</td></tr>
        <tr><th>Period</th><td>${fmt2(leave.fromDate)} → ${fmt2(leave.toDate)}</td></tr>
        <tr><th>Duration</th><td>${daysLabel}${leave.isHalfDay?" (Half Day)":""}</td></tr>
        ${leave.adminNote ? `<tr><th>Admin Note</th><td>${esc(leave.adminNote)}</td></tr>` : ""}
      </table>
      ${isApproved
        ? `<p style="color:#16A34A">Your leave has been approved. Enjoy your time off!</p>`
        : `<p style="color:#6B7280">If you have questions, please contact your admin.</p>`}
    `);
    await sendEmail({
      to:      user.email,
      subject: `[WorkLog] Leave ${isApproved?"Approved":"Rejected"} — ${fmt2(leave.fromDate)} to ${fmt2(leave.toDate)}`,
      html, type:"LEAVE_REVIEWED"
    });
  }
}

// 6. Weekly Score Report → Admin
async function sendWeeklyScoreReport(scores, adminEmails) {
  const cfg = await getConfig();
  if (!cfg.enableWeeklyScore || !adminEmails?.length) return;

  const rows = scores.slice(0,15).map((u,i) => `
    <tr>
      <td>${i===0?"🥇":i===1?"🥈":i===2?"🥉":i+1}</td>
      <td>${esc(u.name)}</td>
      <td style="font-weight:700;color:#A13537">${u.score}</td>
      <td>${u.grade}</td>
      <td>${u.totalEntries}</td>
      <td>${u.actualMins}/${u.targetMins}</td>
      <td style="color:${u.tasksOverdue>0?"#dc2626":"#16A34A"}">${u.tasksComplete}/${u.tasksTotal}${u.tasksOverdue>0?` (⚠${u.tasksOverdue} overdue)`:""}</td>
    </tr>`).join("");

  const monthName = new Date().toLocaleDateString("en-IN",{month:"long",year:"numeric"});
  const html = base(`Weekly Score Report — ${monthName}`, `
    <p>Here is the current month performance leaderboard:</p>
    <table>
      <tr><th>#</th><th>Employee</th><th>Score</th><th>Grade</th><th>Entries</th><th>Mins/Target</th><th>Tasks</th></tr>
      ${rows}
    </table>
    <p style="font-size:12px;color:#9CA3AF">Score components: Time(22) · Consistency(18) · Quality(18) · Accountability(12) · Breadth(8) · Task Link(12) · Task Perf(10)</p>
  `);

  for (const email of adminEmails) {
    await sendEmail({ to: email, subject: `WorkLog Weekly Score Report — ${monthName}`, html, type:"WEEKLY_SCORE" });
  }
}

function esc(s) { return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }

// 7. Personal Daily Report → Each User
async function sendDailyUserReport({ user, workEntries, attendance, tasks, date }) {
  const cfg = await getConfig();
  if (!cfg.enableDailyReport || !user.email) return;

  const dateLabel = new Date(date).toLocaleDateString("en-IN", { weekday:"long", day:"2-digit", month:"long", year:"numeric" });

  const totalMins = workEntries.reduce((s, e) => s + (e.timeTaken || 0), 0);
  const completeCount = workEntries.filter(e => e.status === 'COMPLETE').length;

  // Attendance
  const attRecord = attendance[0];
  const checkedIn  = attRecord?.checkIn;
  const checkedOut = attRecord?.checkOut;

  // Pending / active tasks
  const pendingTasks  = tasks.filter(t => t.status !== 'COMPLETE');
  const overdueTasks  = pendingTasks.filter(t => t.deadline && new Date(t.deadline) < new Date(date));
  const todayTasks    = pendingTasks.filter(t => {
    if (!t.deadline) return false;
    const d = new Date(t.deadline); d.setHours(0,0,0,0);
    const day = new Date(date); day.setHours(0,0,0,0);
    return d.getTime() === day.getTime();
  });

  const workRows = workEntries.map(e => `
    <tr>
      <td>${esc(e.client||'—')} / ${esc(e.project||'—')}</td>
      <td style="max-width:200px">${esc((e.description||'').slice(0, 80))}${(e.description||'').length > 80 ? '…' : ''}</td>
      <td style="text-align:center">${e.timeTaken ? e.timeTaken + ' min' : '—'}</td>
      <td style="text-align:center"><span class="badge ${e.status === 'COMPLETE' ? 'badge-green' : e.status === 'WIP' ? 'badge-blue' : 'badge-amber'}">${e.status}</span></td>
    </tr>`).join('');

  const taskRows = pendingTasks.slice(0, 10).map(t => {
    const isOverdue = t.deadline && new Date(t.deadline) < new Date(date);
    return `<tr>
      <td style="color:${isOverdue?'#dc2626':'inherit'};font-weight:${isOverdue?'700':'400'}">${esc(t.taskNumber||'—')}</td>
      <td>${esc(t.project)}</td>
      <td>${esc(t.client)}</td>
      <td style="color:${isOverdue?'#dc2626':'inherit'}">${fmt(t.deadline)} ${isOverdue ? '⚠' : ''}</td>
      <td><span class="badge ${t.status==='WIP'?'badge-blue':t.status==='APPROVALPENDING'?'badge-purple':'badge-amber'}">${t.status}</span></td>
    </tr>`;
  }).join('');

  const html = base(`Your Daily Summary — ${dateLabel}`, `
    <p>Hi <strong>${esc(user.name)}</strong>, here's your activity summary for today.</p>

    <!-- Attendance -->
    <p style="font-weight:600;color:#374151;margin:18px 0 8px">🏢 Attendance</p>
    <div class="stats-row">
      <div class="stat"><div class="stat-val" style="color:${checkedIn?'#16A34A':'#dc2626'}">${checkedIn ? fmtT(attRecord.checkIn) : '—'}</div><div class="stat-lbl">Check In</div></div>
      <div class="stat"><div class="stat-val" style="color:${checkedOut?'#dc2626':'#6B7280'}">${checkedOut ? fmtT(attRecord.checkOut) : '—'}</div><div class="stat-lbl">Check Out</div></div>
      <div class="stat"><div class="stat-val">${attRecord?.workingMinutes ? attRecord.workingMinutes + ' min' : '—'}</div><div class="stat-lbl">Duration</div></div>
    </div>
    ${!checkedIn ? `<p style="color:#dc2626;font-size:13px;margin-top:6px">⚠ No attendance recorded today.</p>` : ''}

    <!-- Work Summary -->
    <p style="font-weight:600;color:#374151;margin:18px 0 8px">📋 Work Entries (${workEntries.length})</p>
    ${workEntries.length > 0 ? `
    <div class="stats-row" style="margin-bottom:12px">
      <div class="stat"><div class="stat-val" style="color:#A13537">${workEntries.length}</div><div class="stat-lbl">Entries</div></div>
      <div class="stat"><div class="stat-val" style="color:#2563EB">${totalMins}</div><div class="stat-lbl">Total Mins</div></div>
      <div class="stat"><div class="stat-val" style="color:#16A34A">${completeCount}</div><div class="stat-lbl">Completed</div></div>
    </div>
    <table>
      <tr><th>Client / Project</th><th>Description</th><th style="text-align:center">Time</th><th style="text-align:center">Status</th></tr>
      ${workRows}
    </table>` : `<p style="color:#9CA3AF">No work entries logged today.</p>`}

    <!-- Tasks -->
    <p style="font-weight:600;color:#374151;margin:18px 0 8px">🎯 Pending Tasks (${pendingTasks.length})</p>
    ${overdueTasks.length > 0 ? `<p style="color:#dc2626;font-size:13px;font-weight:600">⚠ You have ${overdueTasks.length} overdue task${overdueTasks.length>1?'s':''}!</p>` : ''}
    ${todayTasks.length > 0 ? `<p style="color:#92400e;font-size:13px;font-weight:600">⏰ ${todayTasks.length} task${todayTasks.length>1?'s':''} due today.</p>` : ''}
    ${pendingTasks.length > 0 ? `
    <table>
      <tr><th>Task #</th><th>Project</th><th>Client</th><th>Deadline</th><th>Status</th></tr>
      ${taskRows}
      ${pendingTasks.length > 10 ? `<tr><td colspan="5" style="text-align:center;color:#6B7280">+${pendingTasks.length-10} more tasks…</td></tr>` : ''}
    </table>` : `<p style="color:#9CA3AF">No pending tasks. Great work! 🎉</p>`}

    <p style="color:#6B7280;font-size:13px;margin-top:18px">Have a productive tomorrow! 💪</p>
  `);

  await sendEmail({
    to: user.email,
    subject: `WorkLog Daily Summary — ${new Date(date).toLocaleDateString("en-IN",{day:"2-digit",month:"short"})} | ${workEntries.length} entries · ${totalMins} mins`,
    html,
    type: "DAILY_REPORT",
  });
}

module.exports = {
  getConfig, sendEmail,
  sendDailyAdminReport, sendDailyUserReport,
  sendAttendanceConfirmation,
  sendAttendanceAdminAlert,
  sendTaskAssigned, sendTaskDeadlineReminder,
  sendLeaveNotification, sendWeeklyScoreReport,
};
