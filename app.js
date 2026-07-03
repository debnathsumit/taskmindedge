require("dotenv").config();

const express = require("express");
const path    = require("path");
const app     = express();

const connectDB = require("./config/db");
connectDB();

app.use(require("cors")());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api/auth",  require("./routes/auth"));
app.use("/api/work",  require("./routes/work"));
app.use("/api/admin", require("./routes/admin"));

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, "public")));
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(500).json({ success: false, message: err.message });
});

// Passenger sets PORT via environment — this is required
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});

module.exports = app;