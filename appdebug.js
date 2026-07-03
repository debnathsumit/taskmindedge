process.on("uncaughtException", (err) => {
  console.error("UNCAUGHT:", err.message, err.stack);
});

try {
  require("dotenv").config();

  const express = require("express");
  const path    = require("path");
  const app     = express();

  // Show errors directly in browser temporarily
  app.use((req, res, next) => {
    res.setHeader("X-Powered-By", "WorkLog");
    next();
  });

  app.get("/debug", (req, res) => {
    const checks = {
      node_version: process.version,
      env_mongodb:  process.env.MONGODB_URI ? "SET ✅" : "MISSING ❌",
      env_jwt:      process.env.JWT_SECRET  ? "SET ✅" : "MISSING ❌",
      cwd:          process.cwd(),
      dirname:      __dirname,
    };
    res.json(checks);
  });

  const connectDB = require("./config/db");
  connectDB()
    .then(() => console.log("DB connected"))
    .catch(err => console.error("DB FAILED:", err.message));

  app.use(require("cors")());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use("/api/auth",  require("./routes/auth"));
  app.use("/api/work",  require("./routes/work"));
  app.use("/api/admin", require("./routes/admin"));

  app.use(express.static(path.join(__dirname, "public")));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  app.use((err, req, res, next) => {
    console.error(err.message);
    res.status(500).json({ success: false, message: err.message });
  });

  module.exports = app;

} catch (e) {
  console.error("STARTUP CRASH:", e.message, e.stack);

  // Minimal fallback app so Passenger doesn't show generic error
  const express = require("express");
  const app = express();
  app.get("*", (req, res) => {
    res.status(500).send(`
      <h2>Startup Error</h2>
      <pre style="background:#fee;padding:16px;border-radius:8px">${e.message}\n\n${e.stack}</pre>
    `);
  });
  module.exports = app;
}