const Client   = require("../models/Client");
const Project  = require("../models/Project");

// ── CLIENT FIELDS ─────────────────────────────────────────────────
const CLIENT_FIELDS = [
  "name","companyName","contactPerson","mobileNumber","alternateMobile",
  "email","gstNumber","panNumber","address","state","country","pincode",
  // legacy compat
  "code","phone",
];

// ── GET /api/master/clients ──────────────────────────────────────
const getClients = async (req, res) => {
  try {
    const filter = { isDeleted:{$ne:true} };
    // Accept ?active=true, ?active=1, ?active=yes
    if (req.query.active && ["true","1","yes"].includes(String(req.query.active).toLowerCase())) {
      filter.isActive = true;
    }
    const clients = await Client.find(filter)
      .select("-__v")
      .sort({ name: 1 });
    res.json({ success:true, data:clients });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── GET /api/master/clients/:id ──────────────────────────────────
const getClientById = async (req, res) => {
  try {
    const c = await Client.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!c) return res.status(404).json({ success:false, message:"Client not found." });
    res.json({ success:true, data:c });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── POST /api/master/clients ─────────────────────────────────────
const createClient = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ success:false, message:"Client name is required." });
    const payload = { createdBy:req.user._id };
    CLIENT_FIELDS.forEach(f => { if (req.body[f] !== undefined) payload[f] = req.body[f]; });
    const client = await Client.create(payload);
    res.status(201).json({ success:true, message:"Client created.", data:client });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── PUT /api/master/clients/:id ──────────────────────────────────
const updateClient = async (req, res) => {
  try {
    const client = await Client.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!client) return res.status(404).json({ success:false, message:"Client not found." });
    CLIENT_FIELDS.forEach(f => { if (req.body[f] !== undefined) client[f] = req.body[f]; });
    await client.save();
    res.json({ success:true, message:"Client updated.", data:client });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── PATCH /api/master/clients/:id/toggle ────────────────────────
const toggleClientStatus = async (req, res) => {
  try {
    const client = await Client.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!client) return res.status(404).json({ success:false, message:"Client not found." });
    client.isActive = !client.isActive;
    await client.save();
    res.json({ success:true, message:`Client ${client.isActive?"enabled":"disabled"}.`, data:{ isActive:client.isActive } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── PROJECT FIELDS ────────────────────────────────────────────────
const PROJECT_FIELDS = [
  "name","clientId","code","description","projectType","workType",
  "startDate","endDate","isArchived",
];

// ── GET /api/master/projects ─────────────────────────────────────
const getProjects = async (req, res) => {
  try {
    const filter = { isDeleted:{$ne:true} };
    if (req.query.clientId)   filter.clientId = req.query.clientId;
    if (req.query.projectType) filter.projectType = req.query.projectType;
    const projects = await Project.find(filter)
      .populate("clientId",  "name companyName")
      .populate("workType",  "name")
      .sort({ name:1 });
    // Normalize: always expose clientName as a plain string for frontend filtering
    const data = projects.map(p => {
      const obj = p.toObject();
      // clientId is the populated Client object (new records)
      // client is the legacy string field (old records)
      const clientName = obj.clientId?.name || (typeof obj.client === 'string' ? obj.client : '') || '';
      return {
        ...obj,
        clientName,           // always a plain string
        _clientName: clientName,
        // Keep client as string for backward compat with task/work filters
        client: clientName,
        clientObj: obj.clientId || null,  // populated object when available
      };
    });
    res.json({ success:true, data });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── POST /api/master/projects ────────────────────────────────────
const createProject = async (req, res) => {
  try {
    const { name, clientId } = req.body;
    if (!name?.trim())  return res.status(400).json({ success:false, message:"Project name is required." });
    if (!clientId)      return res.status(400).json({ success:false, message:"Client is required." });

    // Resolve client name for text field
    const client = await Client.findById(clientId).select("name");
    const payload = { createdBy:req.user._id, client:client?.name || "" };
    PROJECT_FIELDS.forEach(f => { if (req.body[f] !== undefined) payload[f] = req.body[f]; });

    const project = await Project.create(payload);
    const pop = await Project.findById(project._id)
      .populate("clientId","name").populate("workType","name");
    res.status(201).json({ success:true, message:"Project created.", data:{ ...pop.toObject(), client:pop.clientId } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── PUT /api/master/projects/:id ─────────────────────────────────
const updateProject = async (req, res) => {
  try {
    const project = await Project.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!project) return res.status(404).json({ success:false, message:"Project not found." });
    PROJECT_FIELDS.forEach(f => { if (req.body[f] !== undefined) project[f] = req.body[f]; });
    // Keep text client field in sync
    if (req.body.clientId) {
      const c = await Client.findById(req.body.clientId).select("name");
      if (c) project.client = c.name;
    }
    await project.save();
    const pop = await Project.findById(project._id)
      .populate("clientId","name").populate("workType","name");
    res.json({ success:true, message:"Project updated.", data:{ ...pop.toObject(), client:pop.clientId } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

// ── PATCH /api/master/projects/:id/toggle ────────────────────────
const toggleProjectStatus = async (req, res) => {
  try {
    const project = await Project.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!project) return res.status(404).json({ success:false, message:"Project not found." });
    project.isActive = !project.isActive;
    await project.save();
    res.json({ success:true, message:`Project ${project.isActive?"enabled":"disabled"}.`, data:{ isActive:project.isActive } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
};

module.exports = {
  getClients, getClientById, createClient, updateClient, toggleClientStatus,
  getProjects, createProject, updateProject, toggleProjectStatus,
};
