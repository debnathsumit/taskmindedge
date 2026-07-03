const mongoose = require("mongoose");

// Key-value settings store for app-wide admin config.
// Keys are unique strings; values are stored as JSON.
const appSettingSchema = new mongoose.Schema(
  {
    key:         { type: String, required: true, unique: true, trim: true },
    value:       { type: mongoose.Schema.Types.Mixed },
    label:       { type: String, default: "" },   // display name for admin UI
    description: { type: String, default: "" },
    updatedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("AppSetting", appSettingSchema);
