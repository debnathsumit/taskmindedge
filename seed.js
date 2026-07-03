// ═══════════════════════════════════════════════════════
//  Daily Work Tracker — MongoDB Seed Script
//  Run: mongosh "mongodb://localhost:27017/daily_work_tracker" seed.js
// ═══════════════════════════════════════════════════════

const DB = db.getSiblingDB("office");

// ── Collections ──────────────────────────────────────
const Users      = DB.getCollection("users");
const WorkEntries = DB.getCollection("workentries");

// ── 1. Admin User ─────────────────────────────────────
const existingUser = Users.findOne({ mobile: "9831960329" });

if (existingUser) {
  print("⚠️  User 9831960329 already exists. Skipping user insert.");
  var adminId = existingUser._id;
} else {
  var adminId = new ObjectId();

  Users.insertOne({
    _id:       adminId,
    name:      "Sumit Debnath",
    mobile:    "9831960329",
    password:  "welcome@123",
    role:      "admin",
    isActive:  true,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  print("✅ Admin user created:");
  print("   Name    : Sumit Debnath");
  print("   Mobile  : 9831960329");
  print("   Password: welcome@123");
  print("   Role    : admin");
}

// ── 2. Sample Work Entries ────────────────────────────
const existingWork = WorkEntries.countDocuments({ user: adminId });

if (existingWork >= 2) {
  print("⚠️  Sample work entries already exist. Skipping.");
} else {
  const today     = new Date();
  today.setHours(0, 0, 0, 0);

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  WorkEntries.insertMany([
    {
      _id:         new ObjectId(),
      user:        adminId,
      workDate:    yesterday,
      client:      "Reliance Industries",
      project:     "ERP Portal Revamp",
      description: "Redesigned the vendor onboarding module UI. Fixed alignment issues on the dashboard and integrated new API endpoints for real-time inventory sync.",
      type:        "Revision",
      status:      "COMPLETE",
      addedOn:     yesterday,
      isDeleted:   false,
      deletedAt:   null,
      createdAt:   yesterday,
      updatedAt:   yesterday,
    },
    {
      _id:         new ObjectId(),
      user:        adminId,
      workDate:    today,
      client:      "HDFC Bank",
      project:     "Mobile Banking App",
      description: "Implemented OTP login flow and resolved session expiry bug reported on iOS devices. Pending QA sign-off before deployment.",
      type:        "Bugs",
      status:      "APPROVALPENDING",
      addedOn:     new Date(),
      isDeleted:   false,
      deletedAt:   null,
      createdAt:   new Date(),
      updatedAt:   new Date(),
    },
  ]);

  print("✅ Sample work entries created:");
  print("   Entry 1: Reliance Industries / ERP Portal Revamp  [Revision - COMPLETE]");
  print("   Entry 2: HDFC Bank / Mobile Banking App           [Bugs - APPROVALPENDING]");
}

// ── 3. Indexes ────────────────────────────────────────
Users.createIndex({ mobile: 1 }, { unique: true });
WorkEntries.createIndex({ user: 1, workDate: -1 });
WorkEntries.createIndex({ workDate: -1 });

print("\n🎉 Seed complete!");
print("   Login → Mobile: 9831960329 | Password: welcome@123");
