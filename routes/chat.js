const express = require("express");
const { protect, adminOnly } = require("../middleware/auth");
const { sendMessage, getConversation, getConversations, getUnreadCount, pollNew } = require("../controllers/chatController");
const { Group, GroupMessage } = require("../models/Group");

const router = express.Router();
router.use(protect);

// ── Direct message routes ─────────────────────────────────────────
router.get("/conversations",          getConversations);
router.get("/unread",                 getUnreadCount);
router.get("/new",                    pollNew);
router.get("/conversation/:userId",   getConversation);
router.post("/send",                  sendMessage);

// ── Group routes ──────────────────────────────────────────────────

// GET /api/chat/groups — list groups this user belongs to
router.get("/groups", async (req, res) => {
  try {
    const groups = await Group.find({ members: req.user._id, isDeleted: false })
      .populate("members", "name mobile")
      .populate("createdBy", "name")
      .sort({ updatedAt: -1 });
    // Attach last message + unread count to each group
    const withMeta = await Promise.all(groups.map(async g => {
      const last = await GroupMessage.findOne({ group: g._id })
        .sort({ createdAt: -1 }).populate("sender", "name").lean();
      const unread = await GroupMessage.countDocuments({
        group: g._id, readBy: { $ne: req.user._id }, sender: { $ne: req.user._id }
      });
      return { ...g.toObject(), lastMessage: last, unreadCount: unread };
    }));
    res.json({ success: true, data: withMeta });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST /api/chat/groups — create a group
router.post("/groups", async (req, res) => {
  try {
    const { name, memberIds } = req.body;
    if (!name?.trim()) return res.status(400).json({ success: false, message: "Group name is required." });
    const members = [...new Set([...(memberIds || []), req.user._id.toString()])];
    const group = await Group.create({ name: name.trim(), members, createdBy: req.user._id });
    await group.populate("members", "name mobile");
    res.status(201).json({ success: true, data: group });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// DELETE /api/chat/groups/:id — admin only
router.delete("/groups/:id", adminOnly, async (req, res) => {
  try {
    await Group.findByIdAndUpdate(req.params.id, { isDeleted: true });
    res.json({ success: true, message: "Group deleted." });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET /api/chat/groups/:id/messages — get group messages
router.get("/groups/:id/messages", async (req, res) => {
  try {
    const group = await Group.findOne({ _id: req.params.id, isDeleted: false, members: req.user._id });
    if (!group) return res.status(403).json({ success: false, message: "Not a member of this group." });
    const messages = await GroupMessage.find({ group: req.params.id })
      .populate("sender", "name mobile")
      .sort({ createdAt: 1 })
      .limit(100);
    // Mark all as read
    await GroupMessage.updateMany(
      { group: req.params.id, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id } }
    );
    res.json({ success: true, data: messages });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST /api/chat/groups/:id/messages — send group message
router.post("/groups/:id/messages", async (req, res) => {
  try {
    const { content } = req.body;
    if (!content?.trim()) return res.status(400).json({ success: false, message: "Message cannot be empty." });
    const group = await Group.findOne({ _id: req.params.id, isDeleted: false, members: req.user._id });
    if (!group) return res.status(403).json({ success: false, message: "Not a member of this group." });
    const msg = await GroupMessage.create({
      group: req.params.id, sender: req.user._id,
      content: content.trim(), readBy: [req.user._id],
    });
    await msg.populate("sender", "name mobile");
    res.status(201).json({ success: true, data: msg });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET /api/chat/groups/:id/poll — poll for new messages
router.get("/groups/:id/poll", async (req, res) => {
  try {
    const since = req.query.since ? new Date(req.query.since) : new Date(Date.now() - 5000);
    const msgs  = await GroupMessage.find({ group: req.params.id, createdAt: { $gt: since } })
      .populate("sender", "name mobile").sort({ createdAt: 1 });
    if (msgs.length) {
      await GroupMessage.updateMany(
        { group: req.params.id, readBy: { $ne: req.user._id } },
        { $addToSet: { readBy: req.user._id } }
      );
    }
    res.json({ success: true, data: msgs });
  } catch(e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;

