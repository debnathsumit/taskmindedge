const express      = require("express");
const router       = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const Deliverable  = require("../models/Deliverable");
const Task         = require("../models/Task");
const ExcelJS      = require("exceljs");

router.use(protect);

// GET /api/deliverables/report?client=&project= — full report with linked tasks
router.get("/report", async (req, res) => {
  try {
    const filter = { isDeleted: false };
    if (req.query.client)  filter.client  = req.query.client;
    if (req.query.project) filter.project = req.query.project;

    const deliverables = await Deliverable.find(filter)
      .populate("createdBy", "name")
      .sort({ client: 1, project: 1, priority: -1, dueDate: 1 });

    // Find all tasks linked to any of these deliverables
    const dlIds  = deliverables.map(d => d._id);
    const tasks  = await Task.find({ deliverables: { $in: dlIds }, isDeleted: false })
      .populate("assignedTo", "name mobile")
      .select("taskNumber deliverables assignedTo status client project");

    // Build map: deliverableId → [task]
    const taskMap = {};
    tasks.forEach(t => {
      (t.deliverables || []).forEach(dlId => {
        const key = dlId.toString();
        if (!taskMap[key]) taskMap[key] = [];
        taskMap[key].push(t);
      });
    });

    const data = deliverables.map(d => {
      const linked = taskMap[d._id.toString()] || [];
      return {
        _id:         d._id,
        client:      d.client,
        project:     d.project,
        title:       d.title,
        description: d.description,
        priority:    d.priority,
        status:      d.status,
        dueDate:     d.dueDate,
        createdBy:   d.createdBy,
        createdAt:   d.createdAt,
        taskNumbers: linked.map(t => t.taskNumber).join(", ") || "—",
        assignedTo:  [...new Set(linked.map(t => t.assignedTo?.name).filter(Boolean))].join(", ") || "—",
        linkedTasks: linked.map(t => ({ taskNumber: t.taskNumber, status: t.status, assignedTo: t.assignedTo?.name })),
      };
    });

    res.json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET /api/deliverables/report/export — Excel export
router.get("/report/export", async (req, res) => {
  try {
    const filter = { isDeleted: false };
    if (req.query.client)  filter.client  = req.query.client;
    if (req.query.project) filter.project = req.query.project;

    const deliverables = await Deliverable.find(filter)
      .populate("createdBy", "name")
      .sort({ client: 1, project: 1, priority: -1, dueDate: 1 });

    const dlIds = deliverables.map(d => d._id);
    const tasks  = await Task.find({ deliverables: { $in: dlIds }, isDeleted: false })
      .populate("assignedTo", "name mobile")
      .select("taskNumber deliverables assignedTo status");

    const taskMap = {};
    tasks.forEach(t => {
      (t.deliverables || []).forEach(dlId => {
        const key = dlId.toString();
        if (!taskMap[key]) taskMap[key] = [];
        taskMap[key].push(t);
      });
    });

    const wb   = new ExcelJS.Workbook();
    const ws   = wb.addWorksheet("Deliverables Report");
    const priOrder = { Critical:0, High:1, Medium:2, Low:3 };
    const stsColor = { COMPLETE:'00A651', APPROVALPENDING:'7030A0', WIP:'0070C0', PENDING:'595959' };

    ws.columns = [
      { header:'#',           key:'no',       width:5  },
      { header:'Client',      key:'client',   width:18 },
      { header:'Project',     key:'project',  width:20 },
      { header:'Title',       key:'title',    width:30 },
      { header:'Description', key:'desc',     width:35 },
      { header:'Priority',    key:'priority', width:12 },
      { header:'Status',      key:'status',   width:18 },
      { header:'Due Date',    key:'dueDate',  width:14 },
      { header:'Task(s)',     key:'tasks',    width:20 },
      { header:'Assigned To', key:'users',    width:22 },
      { header:'Added By',    key:'createdBy',width:18 },
    ];

    ws.getRow(1).font = { bold:true, color:{ argb:'FFFFFFFF' } };
    ws.getRow(1).fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FF1a1a2e' } };
    ws.getRow(1).alignment = { vertical:'middle', wrapText:true };
    ws.getRow(1).height = 22;

    deliverables.forEach((d, i) => {
      const linked = taskMap[d._id.toString()] || [];
      const row = ws.addRow({
        no:        i+1,
        client:    d.client,
        project:   d.project,
        title:     d.title,
        desc:      d.description || '',
        priority:  d.priority,
        status:    d.status,
        dueDate:   d.dueDate ? new Date(d.dueDate).toLocaleDateString('en-IN') : '',
        tasks:     linked.map(t=>t.taskNumber).join(', ') || '—',
        users:     [...new Set(linked.map(t=>t.assignedTo?.name).filter(Boolean))].join(', ') || '—',
        createdBy: d.createdBy?.name || '',
      });
      row.height = 18;
      // Status cell color
      const stCell = row.getCell('status');
      stCell.font  = { bold:true, color:{ argb:'FF'+( stsColor[d.status]||'595959') } };
      // Priority cell color
      const prCell = row.getCell('priority');
      const prClrs = { Critical:'FFC00000', High:'FFFF0000', Medium:'FF0070C0', Low:'FF595959' };
      prCell.font  = { bold:true, color:{ argb: prClrs[d.priority]||'FF595959' } };
      // Overdue rows — red background
      if (d.dueDate && new Date(d.dueDate) < new Date() && d.status !== 'COMPLETE') {
        row.getCell('dueDate').fill = { type:'pattern', pattern:'solid', fgColor:{ argb:'FFFDE8E8' } };
        row.getCell('dueDate').font = { color:{ argb:'FFC00000' } };
      }
      row.alignment = { vertical:'middle', wrapText:true };
    });

    ws.autoFilter = { from:'A1', to:'K1' };

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=deliverables-report.xlsx');
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET /api/deliverables?client=&project= — all authenticated users can view
router.get("/", async (req, res) => {
  try {
    const filter = { isDeleted: false };
    if (req.query.client)  filter.client  = req.query.client;
    if (req.query.project) filter.project = req.query.project;
    const data = await Deliverable.find(filter)
      .populate("createdBy", "name")
      .sort({ priority: -1, dueDate: 1, createdAt: -1 });
    res.json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST — admin only
router.post("/", adminOnly, async (req, res) => {
  try {
    const { client, project, title, description, dueDate, status, priority } = req.body;
    if (!client || !project || !title)
      return res.status(400).json({ success: false, message: "Client, project and title are required." });
    const doc = await Deliverable.create({
      client, project, title,
      description: description || "",
      dueDate:     dueDate ? new Date(dueDate) : null,
      status:      status   || "PENDING",
      priority:    priority || "Medium",
      createdBy:   req.user._id,
    });
    res.status(201).json({ success: true, message: "Deliverable added.", data: doc });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// PUT /:id — admin only
router.put("/:id", adminOnly, async (req, res) => {
  try {
    const doc = await Deliverable.findOne({ _id: req.params.id, isDeleted: false });
    if (!doc) return res.status(404).json({ success: false, message: "Deliverable not found." });
    const { title, description, dueDate, status, priority, client, project } = req.body;
    if (title       !== undefined) doc.title       = title;
    if (description !== undefined) doc.description = description;
    if (dueDate     !== undefined) doc.dueDate     = dueDate ? new Date(dueDate) : null;
    if (status      !== undefined) doc.status      = status;
    if (priority    !== undefined) doc.priority    = priority;
    if (client      !== undefined) doc.client      = client;
    if (project     !== undefined) doc.project     = project;
    await doc.save();
    res.json({ success: true, message: "Deliverable updated.", data: doc });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// DELETE /:id — admin only (soft delete)
router.delete("/:id", adminOnly, async (req, res) => {
  try {
    await Deliverable.findByIdAndUpdate(req.params.id, { isDeleted: true });
    res.json({ success: true, message: "Deliverable deleted." });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
