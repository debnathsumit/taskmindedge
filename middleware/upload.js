const multer = require("multer");
const { v2: cloudinary } = require("cloudinary");
const { Readable } = require("stream");

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure:     true,
});

// Store in memory (buffer), upload to Cloudinary
const storage = multer.memoryStorage();

const ALLOWED_TYPES = [
  "image/jpeg","image/png","image/gif","image/webp","image/svg+xml",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain","text/csv",
  "application/zip","application/x-zip-compressed",
];

const MAX_SIZE = 10 * 1024 * 1024; // 10 MB per file

const upload = multer({
  storage,
  limits: { fileSize: MAX_SIZE, files: 5 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_TYPES.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`File type not allowed: ${file.mimetype}`), false);
  },
});

// Upload buffer to Cloudinary and return result
async function uploadToCloudinary(buffer, originalname, mimetype, folder) {
  return new Promise((resolve, reject) => {
    const isRaw = !mimetype.startsWith("image/");
    const uploadOptions = {
      folder,
      resource_type: isRaw ? "raw" : "image",
      public_id:     `${Date.now()}_${originalname.replace(/[^a-zA-Z0-9._-]/g,"_")}`,
      use_filename:  true,
      overwrite:     false,
    };

    const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
      if (error) return reject(error);
      resolve(result);
    });

    const readable = new Readable();
    readable.push(buffer);
    readable.push(null);
    readable.pipe(stream);
  });
}

// Delete from Cloudinary
async function deleteFromCloudinary(publicId, resourceType = "image") {
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (e) {
    console.error("Cloudinary delete error:", e.message);
  }
}

module.exports = { upload, uploadToCloudinary, deleteFromCloudinary };
