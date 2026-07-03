/**
 * Seed script — creates the first admin user.
 * Run once: node utils/seed.js
 */

require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const connectDB = require("../config/db");

const seed = async () => {
  await connectDB();

  const existing = await User.findOne({ role: "admin" });
  if (existing) {
    console.log("⚠️  Admin already exists:", existing.mobile);
    process.exit(0);
  }

  const admin = await User.create({
    name: "Admin",
    mobile: "9999999999",
    password: "admin@123",
    role: "admin",
  });

  console.log("✅ Admin user created:");
  console.log("   Mobile  :", admin.mobile);
  console.log("   Password: admin@123");
  console.log("   Role    :", admin.role);
  process.exit(0);
};

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
