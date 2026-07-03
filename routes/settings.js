const express    = require("express");
const router     = express.Router();
const { protect, adminOnly } = require("../middleware/auth");
const AppSetting = require("../models/AppSetting");

// Default settings (used when no DB record exists yet)
const DEFAULTS = {
  "task.deadline.allowNextMonth": {
    value:       true,
    label:       "Allow Next Month Deadline",
    description: "When assigning a task, allow the deadline to be set in next month or beyond.",
  },
  "task.deadline.allowPastDate": {
    value:       false,
    label:       "Allow Past Deadline Date",
    description: "When assigning a task, allow the deadline to be set on a previous day.",
  },
  "attendance.mismatch.metres": {
    value:       500,
    label:       "Location Mismatch Threshold (metres)",
    description: "Distance (in metres) between check-in and check-out locations beyond which attendance is considered a location mismatch and scores 0 pts for that day.",
  },
  "score.task.single_work_zero": {
    value:       1,
    label:       "Single Work Entry = 0 Points",
    description: "When enabled (1), a COMPLETE or APPROVED task that has only ONE work entry logs 0 score points. Set to 0 to disable.",
  },
  "score.task.no_exptime_zero": {
    value:       1,
    label:       "No Expected Time = 0 Points",
    description: "When enabled (1), a COMPLETE or APPROVED task with no Expected Time set (or 0) scores 0 points. Set to 0 to disable.",
  },
  "score.task.overtime_penalty": {
    value:       5,
    label:       "Overtime Penalty Points",
    description: "Points deducted (proportional) when actual work time on a task exceeds its Expected Time. Default: 5 pts.",
  },
};

// GET /api/settings — public (used by all — task form needs to read these)
router.get("/", protect, async (req, res) => {
  try {
    const docs = await AppSetting.find({});
    const result = { ...DEFAULTS };
    docs.forEach(d => {
      if (result[d.key]) result[d.key] = { ...result[d.key], value: d.value };
      else result[d.key] = { value: d.value, label: d.label, description: d.description };
    });
    // Return flat key→value map for easy consumption
    const flat = {};
    Object.entries(result).forEach(([k, v]) => { flat[k] = v.value; });
    res.json({ success: true, data: flat, full: result });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// PUT /api/settings/:key — admin only
router.put("/:key", protect, adminOnly, async (req, res) => {
  try {
    const { key } = req.params;
    const { value } = req.body;
    const def = DEFAULTS[key];
    await AppSetting.findOneAndUpdate(
      { key },
      { $set: { value, label: def?.label || key, description: def?.description || "", updatedBy: req.user._id } },
      { upsert: true }
    );
    res.json({ success: true, message: "Setting updated.", data: { key, value } });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
