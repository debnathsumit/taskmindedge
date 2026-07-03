const express    = require("express");
const router     = express.Router();
const multer     = require("multer");
const cloudinary = require("cloudinary").v2;
const { protect } = require("../middleware/auth");
const Document   = require("../models/Document");

// ── Cloudinary config ────────────────────────────────────────────
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// ── Multer config — memory storage (pipe to Cloudinary) ──────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 20 * 1024 * 1024 }, // 20 MB per file
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg","image/png","image/gif","image/webp",
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/plain","text/csv",
    ];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`File type not allowed: ${file.mimetype}`));
  },
});

// ── Helper: upload buffer to Cloudinary ──────────────────────────
function uploadToCloudinary(buffer, mimetype, originalname) {
  return new Promise((resolve, reject) => {
    const isImage    = mimetype.startsWith("image/");
    const folder     = isImage ? "worklog/docs/images" : "worklog/docs/files";
    const resourceType = isImage ? "image" : "raw";
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: resourceType, use_filename: true, unique_filename: true },
      (err, result) => err ? reject(err) : resolve(result)
    );
    const { Readable } = require("stream");
    Readable.from(buffer).pipe(stream);
  });
}

function fileTypeFor(mime) {
  if (mime.startsWith("image/")) return "image";
  if (["application/pdf","application/msword",
       "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
       "text/plain","text/csv",
       "application/vnd.ms-excel",
       "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
       "application/vnd.ms-powerpoint",
       "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ].includes(mime)) return "document";
  return "other";
}

// ── GET /api/documents/download — PUBLIC proxy (no auth needed) ──
// Browser can't send token via <a href>, so this is public.
// Security: the Cloudinary URL itself is the access control.
router.get("/download", async (req, res) => {
  try {
    const { url, name } = req.query;
    if (!url) return res.status(400).send("url required");
    const https    = require("https");
    const http     = require("http");
    const parsed   = new URL(decodeURIComponent(url));
    const client   = parsed.protocol === "https:" ? https : http;
    const filename = name ? decodeURIComponent(name) : parsed.pathname.split("/").pop() || "download";
    res.setHeader("Content-Disposition", `attachment; filename="${filename.replace(/["/\\]/g,'_')}"`);
    res.setHeader("Cache-Control", "no-cache");
    client.get(decodeURIComponent(url), remote => {
      if (remote.headers["content-type"])   res.setHeader("Content-Type",   remote.headers["content-type"]);
      if (remote.headers["content-length"]) res.setHeader("Content-Length", remote.headers["content-length"]);
      remote.pipe(res);
    }).on("error", e => res.status(500).send(e.message));
  } catch(e) { res.status(500).send(e.message); }
});

router.use(protect);

// ── POST /api/documents — upload documents ───────────────────────
router.post("/", upload.array("files", 20), async (req, res) => {
  try {
    const { client, project, tags } = req.body;
    if (!client?.trim()) return res.status(400).json({ success:false, message:"Client is required." });
    if (!req.files?.length) return res.status(400).json({ success:false, message:"At least one file is required." });

    const tagList = (tags || "")
      .split(",")
      .map(t => t.trim().toLowerCase())
      .filter(Boolean);

    // Upload all files to Cloudinary in parallel
    const uploadResults = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, f.mimetype, f.originalname))
    );

    const files = req.files.map((f, i) => ({
      url:          uploadResults[i].secure_url,
      publicId:     uploadResults[i].public_id,
      originalName: f.originalname,
      mimeType:     f.mimetype,
      size:         f.size,
      fileType:     fileTypeFor(f.mimetype),
    }));

    const doc = await Document.create({
      client: client.trim(),
      project: (project || "").trim(),
      tags:    tagList,
      files,
      uploadedBy: req.user._id,
    });

    res.status(201).json({ success:true, message:`${files.length} file(s) uploaded.`, data:doc });
  } catch(e) {
    console.error("[DOC UPLOAD]", e);
    res.status(500).json({ success:false, message:e.message });
  }
});

// ── GET /api/documents — search/list documents ───────────────────
router.get("/", async (req, res) => {
  try {
    const { client, project, tag, from, to, page=1, limit=100 } = req.query;

    const filter = { isDeleted:false };
    // User sees only their own docs; admin sees all
    if (req.user.role !== "admin") filter.uploadedBy = req.user._id;

    if (client) filter.client = new RegExp(`^${client.trim()}$`, "i");
    if (project && project !== "") filter.project = new RegExp(`^${project.trim()}$`, "i");
    if (tag)     filter.tags   = { $in: [new RegExp(tag.trim(), "i")] };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to)   { const t=new Date(to); t.setHours(23,59,59,999); filter.createdAt.$lte=t; }
    }

    const skip = (parseInt(page)-1)*parseInt(limit);
    const [total, docs] = await Promise.all([
      Document.countDocuments(filter),
      Document.find(filter)
        .populate("uploadedBy","name")
        .sort({ createdAt:-1 })
        .skip(skip).limit(parseInt(limit)),
    ]);

    res.json({ success:true, data:docs, pagination:{ total, page:parseInt(page), limit:parseInt(limit) } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// ── DELETE /api/documents/:id — soft delete ──────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const doc = await Document.findOne({ _id:req.params.id, isDeleted:false });
    if (!doc) return res.status(404).json({ success:false, message:"Document not found." });
    if (req.user.role !== "admin" && doc.uploadedBy.toString() !== req.user._id.toString())
      return res.status(403).json({ success:false, message:"Not authorised." });

    // Delete from Cloudinary
    await Promise.allSettled(doc.files.map(f => {
      if (!f.publicId) return Promise.resolve();
      const rt = f.fileType === "image" ? "image" : "raw";
      return cloudinary.uploader.destroy(f.publicId, { resource_type:rt });
    }));

    doc.isDeleted = true;
    await doc.save();
    res.json({ success:true, message:"Document deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
