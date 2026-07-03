const Message = require("../models/Message");
const User    = require("../models/User");

// POST /api/chat/send
const sendMessage = async (req, res) => {
  try {
    const { receiverId, content } = req.body;
    if (!receiverId || !content?.trim()) {
      return res.status(400).json({ success: false, message: "Receiver and content are required." });
    }
    if (receiverId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: "Cannot message yourself." });
    }
    const receiver = await User.findById(receiverId);
    if (!receiver || !receiver.isActive) {
      return res.status(404).json({ success: false, message: "User not found." });
    }
    const msg = await Message.create({
      sender:   req.user._id,
      receiver: receiverId,
      content:  content.trim(),
    });
    const pop = await msg.populate([
      { path: "sender",   select: "name mobile" },
      { path: "receiver", select: "name mobile" },
    ]);
    res.status(201).json({ success: true, data: pop });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /api/chat/conversation/:userId?before=ISO&limit=50
const getConversation = async (req, res) => {
  try {
    const { userId }  = req.params;
    const { before, limit = 50 } = req.query;
    const me = req.user._id;

    const filter = {
      $or: [
        { sender: me, receiver: userId },
        { sender: userId, receiver: me },
      ],
    };
    if (before) filter.createdAt = { $lt: new Date(before) };

    const messages = await Message.find(filter)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .populate("sender",   "name mobile")
      .populate("receiver", "name mobile");

    // Mark as read
    await Message.updateMany(
      { sender: userId, receiver: me, isRead: false },
      { isRead: true, readAt: new Date() }
    );

    res.status(200).json({ success: true, data: messages.reverse() });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /api/chat/conversations — list all people I've chatted with + last message + unread count
const getConversations = async (req, res) => {
  try {
    const me = req.user._id;

    // Aggregate last message per conversation partner
    const msgs = await Message.find({
      $or: [{ sender: me }, { receiver: me }],
    })
      .sort({ createdAt: -1 })
      .populate("sender",   "name mobile")
      .populate("receiver", "name mobile");

    const convMap = {};
    for (const m of msgs) {
      const partnerId = m.sender._id.toString() === me.toString()
        ? m.receiver._id.toString()
        : m.sender._id.toString();

      if (!convMap[partnerId]) {
        const partner = m.sender._id.toString() === me.toString() ? m.receiver : m.sender;
        convMap[partnerId] = {
          userId:      partnerId,
          name:        partner.name,
          mobile:      partner.mobile,
          lastMessage: m.content,
          lastAt:      m.createdAt,
          unread:      0,
        };
      }
    }

    // Count unread per sender
    const unreadCounts = await Message.aggregate([
      { $match: { receiver: me, isRead: false } },
      { $group: { _id: "$sender", count: { $sum: 1 } } },
    ]);
    unreadCounts.forEach(u => {
      const key = u._id.toString();
      if (convMap[key]) convMap[key].unread = u.count;
    });

    const conversations = Object.values(convMap).sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
    res.status(200).json({ success: true, data: conversations });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /api/chat/unread — total unread count for badge
const getUnreadCount = async (req, res) => {
  try {
    const count = await Message.countDocuments({ receiver: req.user._id, isRead: false });
    res.status(200).json({ success: true, count });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /api/chat/new?after=ISO&withUser=id — poll for new messages
const pollNew = async (req, res) => {
  try {
    const { after, withUser } = req.query;
    const me = req.user._id;
    const filter = {
      $or: [
        { sender: me, receiver: withUser },
        { sender: withUser, receiver: me },
      ],
      createdAt: { $gt: new Date(after) },
    };
    const messages = await Message.find(filter)
      .sort({ createdAt: 1 })
      .populate("sender",   "name mobile")
      .populate("receiver", "name mobile");

    // Mark incoming as read
    await Message.updateMany(
      { sender: withUser, receiver: me, isRead: false },
      { isRead: true, readAt: new Date() }
    );

    res.status(200).json({ success: true, data: messages });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

module.exports = { sendMessage, getConversation, getConversations, getUnreadCount, pollNew };
