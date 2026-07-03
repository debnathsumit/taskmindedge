const Client  = require("../models/Client");
const Project = require("../models/Project");

/* ══════════════════════════════════
   CLIENTS
══════════════════════════════════ */

// GET /api/master/clients?q=&active=true
const getClients = async (req, res) => {
  try {
    const { q, active } = req.query;
    const filter = {};
    if (q)      filter.name = new RegExp(q, 'i');
    if (active === 'true') filter.isActive = true;

    const data = await Client.find(filter).sort({ name: 1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /api/master/clients  (admin)
const createClient = async (req, res) => {
  try {
    const { name, code, contactPerson, email, phone } = req.body;
    if (!name?.trim()) return res.status(400).json({ success: false, message: "Client name is required." });

    const existing = await Client.findOne({ name: new RegExp(`^${name.trim()}$`, 'i') });
    if (existing) return res.status(409).json({ success: false, message: "Client already exists." });

    const client = await Client.create({
      name: name.trim(), code, contactPerson, email, phone,
      createdBy: req.user._id,
    });
    res.status(201).json({ success: true, message: "Client created.", data: client });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// PUT /api/master/clients/:id  (admin)
const WorkEntry = require("../models/WorkEntry");
const Task      = require("../models/Task");

const updateClient = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id);
    if (!client) return res.status(404).json({ success: false, message: "Client not found." });

    const oldName = client.name;
    const { name, code, contactPerson, email, phone, isActive } = req.body;
    if (name)              client.name          = name.trim();
    if (code !== undefined) client.code         = code;
    if (contactPerson !== undefined) client.contactPerson = contactPerson;
    if (email !== undefined) client.email       = email;
    if (phone !== undefined) client.phone       = phone;
    if (isActive !== undefined) client.isActive = isActive;

    await client.save();

    // Cascade name change to Task and WorkEntry
    if (name && name.trim() !== oldName) {
      const newName = name.trim();
      const [taskRes, workRes] = await Promise.all([
        Task.updateMany({ client: oldName, isDeleted: false }, { client: newName }),
        WorkEntry.updateMany({ client: oldName, isDeleted: false }, { client: newName }),
      ]);
      console.log(`[MASTER] Client renamed "${oldName}" → "${newName}": ${taskRes.modifiedCount} tasks, ${workRes.modifiedCount} work entries updated`);
    }

    res.status(200).json({ success: true, message: "Client updated.", data: client });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// DELETE /api/master/clients/:id  (admin) — toggle active
const toggleClient = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id);
    if (!client) return res.status(404).json({ success: false, message: "Client not found." });
    client.isActive = !client.isActive;
    await client.save();
    res.status(200).json({ success: true, message: `Client ${client.isActive ? 'activated' : 'deactivated'}.`, data: client });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

/* ══════════════════════════════════
   PROJECTS
══════════════════════════════════ */

// GET /api/master/projects?clientId=&q=&active=true
const getProjects = async (req, res) => {
  try {
    const { clientId, q, active } = req.query;
    const filter = {};
    if (clientId) filter.client   = clientId;
    if (q)        filter.name     = new RegExp(q, 'i');
    if (active === 'true') filter.isActive = true;

    const data = await Project.find(filter)
      .populate("client", "name code")
      .populate("workType", "name")
      .sort({ name: 1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /api/master/projects  (admin)
const createProject = async (req, res) => {
  try {
    const { name, clientId, code, description, workType, startDate, endDate, isArchived } = req.body;
    if (!name?.trim()) return res.status(400).json({ success: false, message: "Project name is required." });
    if (!clientId)     return res.status(400).json({ success: false, message: "Client is required." });

    const client = await Client.findById(clientId);
    if (!client) return res.status(404).json({ success: false, message: "Client not found." });

    const existing = await Project.findOne({ name: new RegExp(`^${name.trim()}$`, 'i'), client: clientId });
    if (existing) return res.status(409).json({ success: false, message: "Project already exists for this client." });

    const project = await Project.create({
      name: name.trim(), client: clientId, code, description,
      workType: workType || null,
      startDate: startDate || null,
      endDate: endDate || null,
      isArchived: isArchived || false,
      createdBy: req.user._id,
    });
    const populated = await project.populate("client", "name code");
    res.status(201).json({ success: true, message: "Project created.", data: populated });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// PUT /api/master/projects/:id  (admin)
const updateProject = async (req, res) => {
  try {
    const project = await Project.findById(req.params.id).populate("client", "name");
    if (!project) return res.status(404).json({ success: false, message: "Project not found." });

    const oldName       = project.name;
    const oldClientName = project.client?.name || '';

    const { name, clientId, code, description, isActive, workType, startDate, endDate, isArchived } = req.body;
    if (name)               project.name        = name.trim();
    if (clientId)           project.client      = clientId;
    if (code !== undefined) project.code        = code;
    if (description !== undefined) project.description = description;
    if (isActive !== undefined)    project.isActive    = isActive;
    if (workType !== undefined)    project.workType    = workType || null;
    if (startDate !== undefined)   project.startDate   = startDate || null;
    if (endDate !== undefined)     project.endDate     = endDate || null;
    if (isArchived !== undefined)  project.isArchived  = isArchived;

    await project.save();
    const populated = await project.populate("client", "name code");

    // Cascade name change to Task and WorkEntry
    if (name && name.trim() !== oldName) {
      const newName = name.trim();
      const [taskRes, workRes] = await Promise.all([
        Task.updateMany({ project: oldName, isDeleted: false }, { project: newName }),
        WorkEntry.updateMany({ project: oldName, isDeleted: false }, { project: newName }),
      ]);
      console.log(`[MASTER] Project renamed "${oldName}" → "${newName}": ${taskRes.modifiedCount} tasks, ${workRes.modifiedCount} work entries updated`);
    }

    // Also cascade new client name if client changed
    if (clientId && populated.client?.name && oldClientName && populated.client.name !== oldClientName) {
      const newClientName = populated.client.name;
      const currentProjectName = project.name;
      await Promise.all([
        Task.updateMany({ project: currentProjectName, client: oldClientName, isDeleted: false }, { client: newClientName }),
        WorkEntry.updateMany({ project: currentProjectName, client: oldClientName, isDeleted: false }, { client: newClientName }),
      ]);
    }

    res.status(200).json({ success: true, message: "Project updated.", data: populated });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// Toggle active
const toggleProject = async (req, res) => {
  try {
    const project = await Project.findById(req.params.id);
    if (!project) return res.status(404).json({ success: false, message: "Project not found." });
    project.isActive = !project.isActive;
    await project.save();
    res.status(200).json({ success: true, message: `Project ${project.isActive ? 'activated' : 'deactivated'}.`, data: project });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

module.exports = {
  getClients, createClient, updateClient, toggleClient,
  getProjects, createProject, updateProject, toggleProject,
};
