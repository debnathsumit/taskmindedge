const express  = require("express");
const { protect, adminOnly } = require("../middleware/auth");
const {
  getClients, createClient, updateClient, toggleClient,
  getProjects, createProject, updateProject, toggleProject,
} = require("../controllers/masterController");

const router = express.Router();
router.use(protect);

// ── Clients ──
router.get("/clients",              getClients);
router.post("/clients",             createClient);
router.put("/clients/:id",          adminOnly, updateClient);
router.patch("/clients/:id/toggle", adminOnly, toggleClient);

// ── Projects ──
router.get("/projects",              getProjects);
router.post("/projects",             createProject);
router.put("/projects/:id",          adminOnly, updateProject);
router.patch("/projects/:id/toggle", adminOnly, toggleProject);

// ── Work Types ──
const WorkType = require("../models/WorkType");

router.get("/worktypes", async (req, res) => {
  try {
    const data = await WorkType.find().sort({ name: 1 });
    res.json({ success:true, data });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.post("/worktypes", adminOnly, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ success:false, message:"Name is required" });
    const doc = await WorkType.create({ name: name.trim(), createdBy: req.user._id });
    res.status(201).json({ success:true, data:doc });
  } catch(e) {
    if (e.code === 11000) return res.status(400).json({ success:false, message:"Work type already exists" });
    res.status(500).json({ success:false, message:e.message });
  }
});

router.put("/worktypes/:id", adminOnly, async (req, res) => {
  try {
    const { name } = req.body;
    const doc = await WorkType.findByIdAndUpdate(req.params.id, { name: name?.trim() }, { new:true, runValidators:true });
    if (!doc) return res.status(404).json({ success:false, message:"Not found" });
    res.json({ success:true, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.delete("/worktypes/:id", adminOnly, async (req, res) => {
  try {
    await WorkType.findByIdAndDelete(req.params.id);
    res.json({ success:true });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.patch("/worktypes/:id/toggle", adminOnly, async (req, res) => {
  try {
    const doc = await WorkType.findById(req.params.id);
    if (!doc) return res.status(404).json({ success:false, message:"Not found" });
    doc.isActive = !doc.isActive;
    await doc.save();
    res.json({ success:true, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── Deliverables (admin CRUD) ──
const Deliverable = require("../models/Deliverable");

router.get("/deliverables", async (req, res) => {
  try {
    const filter = { isDeleted:false };
    if (req.query.client)  filter.client  = req.query.client;
    if (req.query.project) filter.project = req.query.project;
    const data = await Deliverable.find(filter).sort({ createdAt:-1 });
    res.json({ success:true, data });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.post("/deliverables", adminOnly, async (req, res) => {
  try {
    const { client, project, title, description, point, dueDate, status, priority } = req.body;
    if (!client || !project || !title) return res.status(400).json({ success:false, message:"client, project and title are required" });
    const doc = await Deliverable.create({ client, project, title, description, point:point||0, dueDate:dueDate||null, status:status||"PENDING", priority:priority||"Medium", createdBy:req.user._id });
    res.status(201).json({ success:true, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.put("/deliverables/:id", adminOnly, async (req, res) => {
  try {
    const { title, description, point, dueDate, status, priority } = req.body;
    const doc = await Deliverable.findByIdAndUpdate(req.params.id,
      { title, description, point:point||0, dueDate:dueDate||null, status, priority },
      { new:true, runValidators:true }
    );
    if (!doc) return res.status(404).json({ success:false, message:"Not found" });
    res.json({ success:true, data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.delete("/deliverables/:id", adminOnly, async (req, res) => {
  try {
    await Deliverable.findByIdAndUpdate(req.params.id, { isDeleted:true });
    res.json({ success:true });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
