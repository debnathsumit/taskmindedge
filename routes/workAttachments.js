const express  = require("express");
const router   = express.Router({ mergeParams: true });
const { protect } = require("../middleware/auth");

// POST /api/work/:id/attachments
router.post("/", protect, (req, res, next) => {
  const { upload } = require("../middleware/upload");
  upload.array("files", 5)(req, res, err => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const { uploadToCloudinary } = require("../middleware/upload");
    const WorkEntry = require("../models/WorkEntry");

    const entry = await WorkEntry.findOne({ _id: req.params.id, isDeleted: false });
    if (!entry) return res.status(404).json({ success: false, message: "Entry not found." });

    if (entry.user.toString() !== req.user._id.toString() && req.user.role !== "admin")
      return res.status(403).json({ success: false, message: "Not authorised." });

    if (!req.files || !req.files.length)
      return res.status(400).json({ success: false, message: "No files uploaded." });

    const remaining = 5 - entry.attachments.length;
    if (remaining <= 0)
      return res.status(400).json({ success: false, message: "Max 5 attachments reached." });

    const files  = req.files.slice(0, remaining);
    const folder = "worklog/entries/" + entry._id.toString();
    const added  = [];

    for (const file of files) {
      const result = await uploadToCloudinary(file.buffer, file.originalname, file.mimetype, folder);
      added.push({
        publicId:   result.public_id,
        url:        result.secure_url,
        name:       file.originalname,
        mimeType:   file.mimetype,
        size:       file.size,
        uploadedBy: req.user._id,
      });
    }

    entry.attachments.push(...added);
    await entry.save();

    res.json({ success: true, message: added.length + " file(s) uploaded.", data: entry.attachments });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: e.message });
  }
});

// DELETE /api/work/:id/attachments/:attId
router.delete("/:attId", protect, async (req, res) => {
  try {
    const { deleteFromCloudinary } = require("../middleware/upload");
    const WorkEntry = require("../models/WorkEntry");

    const entry = await WorkEntry.findOne({ _id: req.params.id, isDeleted: false });
    if (!entry) return res.status(404).json({ success: false, message: "Entry not found." });

    if (entry.user.toString() !== req.user._id.toString() && req.user.role !== "admin")
      return res.status(403).json({ success: false, message: "Not authorised." });

    const att = entry.attachments.id(req.params.attId);
    if (!att) return res.status(404).json({ success: false, message: "Attachment not found." });

    const isImage = att.mimeType && att.mimeType.startsWith("image/");
    await deleteFromCloudinary(att.publicId, isImage ? "image" : "raw");

    att.deleteOne();
    await entry.save();

    res.json({ success: true, message: "Attachment deleted.", data: entry.attachments });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

module.exports = router;
