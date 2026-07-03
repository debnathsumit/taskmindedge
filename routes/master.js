const express    = require("express");
const router     = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const {
  getClients, getClientById, createClient, updateClient, toggleClientStatus,
  getProjects, createProject, updateProject, toggleProjectStatus,
} = require("../controllers/masterController");

const WorkType   = require("../models/WorkType");
const Deliverable= require("../models/Deliverable");

router.use(protect);

// ── CLIENTS ───────────────────────────────────────────────────────
// NOTE: specific routes MUST come before /:id
router.get("/clients",          getClients);
router.post("/clients",         adminOnly, createClient);
router.get("/clients/:id",      getClientById);
router.put("/clients/:id",      adminOnly, updateClient);
router.patch("/clients/:id/toggle", adminOnly, toggleClientStatus);

// ── PROJECTS ──────────────────────────────────────────────────────
router.get("/projects",         getProjects);
router.post("/projects",        adminOnly, createProject);
router.put("/projects/:id",     adminOnly, updateProject);
router.patch("/projects/:id/toggle", adminOnly, toggleProjectStatus);

// ── WORK TYPES ────────────────────────────────────────────────────
router.get("/worktypes", async (req, res) => {
  try {
    const data = await WorkType.find({ isDeleted:{$ne:true} }).sort({ name:1 });
    res.json({ success:true, data });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.post("/worktypes", adminOnly, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ success:false, message:"Name is required." });
    const existing = await WorkType.findOne({ name:name.trim(), isDeleted:{$ne:true} });
    if (existing) return res.status(409).json({ success:false, message:`Work type "${name}" already exists.` });
    const doc = await WorkType.create({ name:name.trim(), createdBy:req.user._id });
    res.status(201).json({ success:true, message:"Work type created.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.put("/worktypes/:id", adminOnly, async (req, res) => {
  try {
    const doc = await WorkType.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Work type not found." });
    if (req.body.name) doc.name = req.body.name.trim();
    if (req.body.isActive !== undefined) doc.isActive = req.body.isActive;
    await doc.save();
    res.json({ success:true, message:"Work type updated.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.patch("/worktypes/:id/toggle", adminOnly, async (req, res) => {
  try {
    const doc = await WorkType.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Not found." });
    doc.isActive = !doc.isActive;
    await doc.save();
    res.json({ success:true, data:{ isActive:doc.isActive } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.delete("/worktypes/:id", adminOnly, async (req, res) => {
  try {
    const doc = await WorkType.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Not found." });
    doc.isDeleted = true;
    await doc.save();
    res.json({ success:true, message:"Work type deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── DELIVERABLES ──────────────────────────────────────────────────
router.get("/deliverables", async (req, res) => {
  try {
    const filter = { isDeleted:{$ne:true} };
    if (req.query.client)  filter.client  = req.query.client;
    if (req.query.project) filter.project = req.query.project;
    if (req.query.status)  filter.status  = req.query.status;
    const data = await Deliverable.find(filter).sort({ createdAt:-1 });
    res.json({ success:true, data });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.post("/deliverables", adminOnly, async (req, res) => {
  try {
    const { client, project, title } = req.body;
    if (!client || !project || !title?.trim())
      return res.status(400).json({ success:false, message:"client, project and title are required." });
    const doc = await Deliverable.create({ ...req.body, createdBy:req.user._id });
    res.status(201).json({ success:true, message:"Deliverable created.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.put("/deliverables/:id", adminOnly, async (req, res) => {
  try {
    const doc = await Deliverable.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Deliverable not found." });
    const fields = ["title","description","status","dueDate","priority","point"];
    fields.forEach(f => { if (req.body[f] !== undefined) doc[f] = req.body[f]; });
    await doc.save();
    res.json({ success:true, message:"Deliverable updated.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

router.delete("/deliverables/:id", adminOnly, async (req, res) => {
  try {
    const doc = await Deliverable.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Not found." });
    doc.isDeleted = true;
    await doc.save();
    res.json({ success:true, message:"Deliverable deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
