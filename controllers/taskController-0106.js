const Task       = require("../models/Task");
const WorkEntry  = require("../models/WorkEntry");
const User       = require("../models/User");
const ExcelJS    = require("exceljs");

const populate = (q) =>
  q.populate("assignedBy",  "name mobile")
   .populate("assignedTo",  "name mobile")
   .populate("parentTaskId","taskNumber client project");

// ── Create task ───────────────────────────────────────────────────
const createTask = async (req, res) => {
  try {
    const { client, project, description, deadline, assignedTo, type, points, deliverables } = req.body;
    if (!client || !project || !description || !deadline || !assignedTo) {
      return res.status(400).json({ success: false, message: "All fields (client, project, description, deadline, assignedTo) are required." });
    }

    // ── Deadline validation using admin settings ──────────────────
    const AppSetting = require("../models/AppSetting");
    const settingDocs = await AppSetting.find({ key: { $in: ["task.deadline.allowNextMonth","task.deadline.allowPastDate"] } });
    const settingMap  = {};
    settingDocs.forEach(s => { settingMap[s.key] = s.value; });
    const allowNextMonth = settingMap["task.deadline.allowNextMonth"] !== false;  // default true
    const allowPastDate  = settingMap["task.deadline.allowPastDate"]  === true;   // default false

    const dl    = new Date(deadline); dl.setHours(0,0,0,0);
    const today = new Date();          today.setHours(0,0,0,0);

    if (!allowPastDate && dl < today) {
      return res.status(400).json({ success: false, message: "Deadline cannot be in the past. Admin has not allowed past dates." });
    }

    if (!allowNextMonth) {
      const endOfThisMonth = new Date(today.getFullYear(), today.getMonth()+1, 0); endOfThisMonth.setHours(0,0,0,0);
      if (dl > endOfThisMonth) {
        return res.status(400).json({ success: false, message: "Deadline must be within the current month. Admin has not allowed next-month dates." });
      }
    }
    // ─────────────────────────────────────────────────────────────
    if (!await User.findById(assignedTo)) {
      return res.status(404).json({ success: false, message: "Assigned user not found." });
    }
    const task = await Task.create({
      client, project, description,
      type:         type   || 'New',
      points:       points != null ? parseInt(points) : 10,
      deliverables: Array.isArray(deliverables) ? deliverables : [],
      deadline: new Date(deadline),
      assignedBy: req.user._id,
      assignedTo,
    });
    const pop = await populate(Task.findById(task._id));

    res.status(201).json({ success: true, message: `Task ${task.taskNumber} assigned.`, data: pop });

    // Instant email — runs after response is sent, never blocks
    try {
      const { sendTaskAssigned } = require('../utils/emailService');
      const [assignee, assigner] = await Promise.all([
        User.findById(assignedTo).select('name mobile email'),
        User.findById(req.user._id).select('name mobile'),
      ]);
      if (assignee?.email) {
        const taskData = pop.toObject ? pop.toObject() : pop;
        taskData.assignedBy = assigner || { name: req.user.name || 'Admin' };
        sendTaskAssigned(taskData, assignee).catch((err) => {
          console.error('[EMAIL] Task assigned notification failed:', err.message);
        });
      }
    } catch (emailErr) {
      console.error('[EMAIL] Task notification error:', emailErr.message);
    }
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Edit task — admin only ────────────────────────────────────────
const editTask = async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Only admin can edit tasks." });
    }
    const task = await Task.findOne({ _id: req.params.id, isDeleted: false });
    if (!task) return res.status(404).json({ success: false, message: "Task not found." });

    const { client, project, description, deadline, assignedTo, type, points, deliverables } = req.body;
    if (client)             task.client      = client;
    if (project)            task.project     = project;
    if (description)        task.description = description;
    if (deadline) {
      // Apply same admin settings validation
      const AppSetting = require("../models/AppSetting");
      const settingDocs = await AppSetting.find({ key: { $in: ["task.deadline.allowNextMonth","task.deadline.allowPastDate"] } });
      const settingMap  = {};
      settingDocs.forEach(s => { settingMap[s.key] = s.value; });
      const allowNextMonth = settingMap["task.deadline.allowNextMonth"] !== false;
      const allowPastDate  = settingMap["task.deadline.allowPastDate"]  === true;
      const dl    = new Date(deadline); dl.setHours(0,0,0,0);
      const today = new Date();          today.setHours(0,0,0,0);
      if (!allowPastDate && dl < today)
        return res.status(400).json({ success:false, message:"Deadline cannot be in the past. Admin has not allowed past dates." });
      if (!allowNextMonth) {
        const endOfMonth = new Date(today.getFullYear(), today.getMonth()+1, 0); endOfMonth.setHours(0,0,0,0);
        if (dl > endOfMonth)
          return res.status(400).json({ success:false, message:"Deadline must be within the current month. Admin has not allowed next-month dates." });
      }
      task.deadline = new Date(deadline);
    }
    if (assignedTo)         task.assignedTo  = assignedTo;
    if (type)               task.type        = type;
    if (points != null)     task.points      = parseInt(points);
    if (deliverables !== undefined) task.deliverables = Array.isArray(deliverables) ? deliverables : [];
    await task.save();
    const pop = await populate(Task.findById(task._id));
    res.status(200).json({ success: true, message: "Task updated.", data: pop });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Reassign task — admin only ────────────────────────────────────
// Creates a new task (copy) with parentTaskId = original task
const reassignTask = async (req, res) => {
  try {
    const original = await Task.findOne({ _id: req.params.id, isDeleted: false });
    if (!original) return res.status(404).json({ success: false, message: "Task not found." });

    const isAdmin    = req.user.role === "admin";
    const isAssignee = original.assignedTo.toString() === req.user._id.toString();
    if (!isAdmin && !isAssignee) {
      return res.status(403).json({ success: false, message: "Only admin or the task assignee can reassign this task." });
    }

    const { assignedTo, deadline, note, description } = req.body;
    if (!assignedTo) return res.status(400).json({ success: false, message: "New assignee is required." });

    // Build description: use provided one if given, else copy original
    let newDesc = description?.trim() || original.description;
    if (note) newDesc += `\n\n[Reassignment note: ${note}]`;

    const newTask = await Task.create({
      client:       original.client,
      project:      original.project,
      description:  newDesc,
      type:         original.type,
      points:       original.points,
      deadline:     deadline ? new Date(deadline) : original.deadline,
      assignedBy:   req.user._id,
      assignedTo,
      parentTaskId: original._id,
    });

    const pop = await populate(Task.findById(newTask._id));
    res.status(201).json({ success: true, message: `Task reassigned as ${newTask.taskNumber}.`, data: pop });

    // Email new assignee
    try {
      const { sendTaskAssigned } = require('../utils/emailService');
      const [assignee, assigner] = await Promise.all([
        User.findById(assignedTo).select('name mobile email'),
        User.findById(req.user._id).select('name mobile'),
      ]);
      if (assignee?.email) {
        const taskData = pop.toObject ? pop.toObject() : pop;
        taskData.assignedBy = assigner || { name: req.user.name || 'Admin' };
        sendTaskAssigned(taskData, assignee).catch(() => {});
      }
    } catch {}
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Delete task ───────────────────────────────────────────────────
// Admin: can delete any task
// User: can only delete tasks assigned TO them AND that have no work entries
const deleteTask = async (req, res) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, isDeleted: false });
    if (!task) return res.status(404).json({ success: false, message: "Task not found." });

    const isAdmin    = req.user.role === "admin";
    const isAssignee = task.assignedTo.toString() === req.user._id.toString();

    if (!isAdmin && !isAssignee) {
      return res.status(403).json({ success: false, message: "You can only delete tasks assigned to you." });
    }

    if (!isAdmin) {
      // Check for any work entries linked to this task
      const workCount = await WorkEntry.countDocuments({ task: task._id, isDeleted: false });
      if (workCount > 0) {
        return res.status(400).json({ success: false, message: "Cannot delete — this task has work entries linked to it." });
      }
    }

    task.isDeleted = true;
    await task.save();
    res.status(200).json({ success: true, message: "Task deleted." });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Attach totalTimeMins from work entries to each task ───────────
async function withWorkTime(tasks) {
  if (!tasks.length) return tasks;
  const ids  = tasks.map(t => t._id);
  const rows = await WorkEntry.aggregate([
    { $match: { task: { $in: ids }, isDeleted: false } },
    { $group: { _id: "$task", totalMins: { $sum: "$timeTaken" }, entryCount: { $sum: 1 } } },
  ]);
  const map = {};
  rows.forEach(r => { map[r._id.toString()] = { totalMins: r.totalMins || 0, entryCount: r.entryCount || 0 }; });
  return tasks.map(t => {
    const obj = t.toObject ? t.toObject() : t;
    const w   = map[obj._id?.toString()] || { totalMins: 0, entryCount: 0 };
    return { ...obj, totalTimeMins: w.totalMins, workEntryCount: w.entryCount };
  });
}

// ── Get tasks assigned TO me ──────────────────────────────────────
const getMyTasks = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = { assignedTo: req.user._id, isDeleted: false };
    if (status) filter.status = status;
    const tasks = await populate(Task.find(filter).sort({ createdAt: -1 }));
    res.status(200).json({ success: true, data: await withWorkTime(tasks) });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Get tasks assigned BY me ──────────────────────────────────────
const getAssignedByMe = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = { assignedBy: req.user._id, isDeleted: false };
    if (status) filter.status = status;
    const tasks = await populate(Task.find(filter).sort({ createdAt: -1 }));
    res.status(200).json({ success: true, data: await withWorkTime(tasks) });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Admin: all tasks ──────────────────────────────────────────────
const getAllTasks = async (req, res) => {
  try {
    const { assignedTo, userId, assignedBy, status } = req.query;
    const filter = { isDeleted: false };
    const assignee = assignedTo || userId;
    if (assignee)   filter.assignedTo = assignee;
    if (assignedBy) filter.assignedBy = assignedBy;
    if (status)     filter.status     = status;
    const tasks = await populate(Task.find(filter).sort({ createdAt: -1 }));
    res.status(200).json({ success: true, data: await withWorkTime(tasks) });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Get work entries for a task ───────────────────────────────────
const getTaskWork = async (req, res) => {
  try {
    const task = await Task.findOne({ _id: req.params.id, isDeleted: false });
    if (!task) return res.status(404).json({ success: false, message: "Task not found." });

    const isAdmin    = req.user.role === "admin";
    const isAssignee = task.assignedTo.toString() === req.user._id.toString();
    const isAssigner = task.assignedBy.toString() === req.user._id.toString();
    if (!isAdmin && !isAssignee && !isAssigner) {
      return res.status(403).json({ success: false, message: "Access denied." });
    }

    const work = await WorkEntry.find({ task: task._id, isDeleted: false })
      .populate("user", "name mobile")
      .sort({ workDate: -1 });
    res.status(200).json({ success: true, data: work, task });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Export tasks to Excel ─────────────────────────────────────────
const exportTasks = async (req, res) => {
  try {
    const { assignedTo, assignedBy, status, from, to } = req.query;
    const isAdmin = req.user.role === "admin";
    let filter = { isDeleted: false };

    if (isAdmin) {
      if (assignedTo) filter.assignedTo = assignedTo;
      if (assignedBy) filter.assignedBy = assignedBy;
    } else {
      filter.$or = [{ assignedTo: req.user._id }, { assignedBy: req.user._id }];
    }
    if (status) filter.status = status;
    if (from || to) {
      filter.deadline = {};
      if (from) filter.deadline.$gte = new Date(from);
      if (to)   { const t = new Date(to); t.setHours(23,59,59,999); filter.deadline.$lte = t; }
    }

    const tasks = await populate(Task.find(filter).sort({ status: 1, deadline: 1 }));
    const wb    = new ExcelJS.Workbook();
    wb.creator  = "Daily Work Tracker";
    const sheet = wb.addWorksheet("Task Report");

    sheet.columns = [
      { header:"Task #",      key:"taskNum",    width:12 },
      { header:"Client",      key:"client",     width:20 },
      { header:"Project",     key:"project",    width:22 },
      { header:"Description", key:"desc",       width:40 },
      { header:"Assigned To", key:"to",         width:18 },
      { header:"Assigned By", key:"by",         width:18 },
      { header:"Assign Date", key:"assignDate", width:16 },
      { header:"Deadline",    key:"deadline",   width:14 },
      { header:"Status",      key:"status",     width:18 },
      { header:"Completed On",key:"completedAt",width:16 },
      { header:"Note",        key:"note",       width:28 },
    ];

    const hRow = sheet.getRow(1);
    hRow.font      = { bold:true, color:{ argb:"FFFFFFFF" }, size:11 };
    hRow.fill      = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFA13537" } };
    hRow.alignment = { vertical:"middle", horizontal:"center" };
    hRow.height    = 22;

    const statusColors = { PENDING:"FFFDE68A", WIP:"FFBFDBFE", APPROVALPENDING:"FFDDD6FE", COMPLETE:"FFA7F3D0" };
    const fmt   = (d) => d ? new Date(d).toLocaleDateString("en-IN",{day:"2-digit",month:"2-digit",year:"numeric"}) : "—";
    const fmtDT = (d) => d ? new Date(d).toLocaleString("en-IN",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:true}) : "—";

    tasks.forEach((t, i) => {
      const isOverdue = t.deadline && new Date(t.deadline) < new Date() && t.status !== "COMPLETE";
      const row = sheet.addRow({
        taskNum: t.taskNumber || "—",
        client: t.client, project: t.project, desc: t.description,
        to: t.assignedTo?.name||"—", by: t.assignedBy?.name||"—",
        assignDate: fmtDT(t.assignDate||t.createdAt),
        deadline: fmt(t.deadline), status: t.status,
        completedAt: fmt(t.completedAt), note: t.statusNote||"",
      });
      row.height = 18;
      row.eachCell((cell, col) => {
        cell.alignment = { vertical:"middle", wrapText: col===4||col===11 };
        cell.fill = { type:"pattern", pattern:"solid", fgColor:{ argb: i%2===0?"FFFFFFFF":"FFF0F9FF" } };
        cell.border = { top:{style:"thin",color:{argb:"FFE2E8F0"}}, left:{style:"thin",color:{argb:"FFE2E8F0"}}, bottom:{style:"thin",color:{argb:"FFE2E8F0"}}, right:{style:"thin",color:{argb:"FFE2E8F0"}} };
      });
      const sCell = row.getCell("status");
      if (statusColors[t.status]) { sCell.fill={type:"pattern",pattern:"solid",fgColor:{argb:statusColors[t.status]}}; sCell.font={bold:true}; }
      if (isOverdue) { const dCell=row.getCell("deadline"); dCell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFCA5A5"}}; dCell.font={bold:true}; }
    });

    sheet.addRow({ taskNum:`Total: ${tasks.length} tasks` }).getCell("taskNum").font={bold:true,color:{argb:"FFA13537"}};
    sheet.autoFilter = { from:{row:1,column:1}, to:{row:1,column:sheet.columns.length} };
    sheet.views = [{ state:"frozen", ySplit:1 }];

    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",`attachment; filename="TaskReport_${Date.now()}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

module.exports = { createTask, editTask, reassignTask, deleteTask, getMyTasks, getAssignedByMe, getAllTasks, getTaskWork, exportTasks };
