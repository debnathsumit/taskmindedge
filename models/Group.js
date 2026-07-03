const mongoose = require("mongoose");

const groupSchema = new mongoose.Schema(
  {
    name:      { type: String, required: true, trim: true, maxlength: 100 },
    members:   [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const groupMessageSchema = new mongoose.Schema(
  {
    group:    { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
    sender:   { type: mongoose.Schema.Types.ObjectId, ref: "User",  required: true },
    content:  { type: String, required: true, trim: true, maxlength: 2000 },
    readBy:   [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

groupMessageSchema.index({ group: 1, createdAt: -1 });

const Group        = mongoose.model("Group",        groupSchema);
const GroupMessage = mongoose.model("GroupMessage", groupMessageSchema);

module.exports = { Group, GroupMessage };
