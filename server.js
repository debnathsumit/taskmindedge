require("dotenv").config();
const express = require("express");
const cors = require("cors");
const morgan = require("morgan");
const path = require("path");
const connectDB = require("./config/db");

// ── Routes ───────────────────────────────────────────────────────
const authRoutes  = require("./routes/auth");
const workRoutes  = require("./routes/work");
const workAttachmentRoutes = require("./routes/workAttachments");
const adminRoutes = require("./routes/admin");

const app = express();

// ── Connect Database ─────────────────────────────────────────────
connectDB();

// ── Middleware ───────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan("dev"));

// ── API Routes ───────────────────────────────────────────────────
app.use("/api/auth",       authRoutes);
app.use("/api/work",       workRoutes);
app.use("/api/work",       require("./routes/aiSearch"));
app.use("/api/work/:id/attachments", workAttachmentRoutes);
app.use("/api/attendance", require("./routes/attendance"));
app.use("/api/leave",      require("./routes/leave"));
app.use("/api/master",     require("./routes/master"));
app.use("/api/tasks",         require("./routes/tasks"));
app.use("/api/chat",          require("./routes/chat"));
app.use("/api/deliverables",  require("./routes/deliverables"));
app.use("/api/salary",        require("./routes/salary"));
app.use("/api/settings",      require("./routes/settings"));
app.use("/api/admin",         adminRoutes);
app.use("/api/admin",         require("./routes/adminAiAnalytics"));
app.use("/api/email",      require("./routes/email"));

app.use('/api/billing',           require('./routes/billing'));
app.use('/api/invoices',          require('./routes/invoice'));
app.use('/api/invoice-templates', require('./routes/invoiceTemplate'));
app.use('/api/payments',          require('./routes/payment'));
app.use('/api/documents', require('./routes/documents'));

// ── Start cron jobs ────────────────────────────────────────────────
const { startCronJobs } = require("./utils/cronJobs");
startCronJobs();

// ── Health check ─────────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({ success: true, message: "Daily Work Tracker API is running." });
});

// ── Serve frontend static files ───────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));

// ── SPA fallback (non-API routes serve index.html) ────────────────
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ── 404 for unknown API routes ────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, message: "Route not found." });
});

// ── Global error handler ─────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ success: false, message: "Internal server error." });
});

// ── Start server ─────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
