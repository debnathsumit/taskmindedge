const mongoose = require("mongoose");

const workEntrySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // Date selected by user (defaults to current date)
    workDate: {
      type: Date,
      required: [true, "Work date is required"],
      default: () => new Date().setHours(0, 0, 0, 0),
    },
    client: {
      type: String,
      required: [true, "Client name is required"],
      trim: true,
    },
    project: {
      type: String,
      required: [true, "Project name is required"],
      trim: true,
    },
    description: {
      type: String,
      required: [true, "Description is required"],
      trim: true,
    },
    type: {
      type: String,
      enum: ["Bugs", "New", "Revision"],
      required: [true, "Type is required"],
    },
    // Optional link back to a Task
    task: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      default: null,
    },
    timeTaken: {
      type: Number,
      min: [1, "Time taken must be at least 1 minute"],
      default: null,
    },
    status: {
      type: String,
      enum: ["PENDING", "WIP", "APPROVALPENDING", "COMPLETE"],
      default: "PENDING",
    },
    // Server timestamp — captured automatically on creation
    addedOn: {
      type: Date,
      default: Date.now,
      immutable: true, // cannot be changed after creation
    },
    // Soft delete flag
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true, // createdAt, updatedAt
  }
);

// Index for fast date-range queries per user
workEntrySchema.index({ user: 1, workDate: -1 });
workEntrySchema.index({ workDate: -1 });

module.exports = mongoose.model("WorkEntry", workEntrySchema);
