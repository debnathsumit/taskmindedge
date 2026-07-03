const mongoose = require("mongoose");

const documentSchema = new mongoose.Schema(
  {
    client:    { type: String, required: true, trim: true },
    project:   { type: String, trim: true, default: "" },
    tags:      [{ type: String, trim: true }],
    files: [{
      url:          { type: String, required: true },
      publicId:     { type: String, default: "" },      // Cloudinary public_id for deletion
      originalName: { type: String, default: "" },
      mimeType:     { type: String, default: "" },
      size:         { type: Number, default: 0 },
      fileType:     { type: String, enum: ["image","document","other"], default: "other" },
    }],
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    isDeleted:  { type: Boolean, default: false },
  },
  { timestamps: true }
);

documentSchema.index({ client: 1, project: 1 });
documentSchema.index({ tags: 1 });
documentSchema.index({ uploadedBy: 1, createdAt: -1 });

module.exports = mongoose.model("Document", documentSchema);
