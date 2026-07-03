const express = require("express");
const { body } = require("express-validator");
const { login, changePassword, getMe } = require("../controllers/authController");
const { protect } = require("../middleware/auth");
const User = require("../models/User");

const router = express.Router();

/**
 * ADD THIS TO: routes/auth.js
 * Also add fields to models/User.js:
 *   deletionRequested:   { type: Boolean, default: false },
 *   deletionRequestedAt: { type: Date, default: null },
 */

// POST /api/auth/request-deletion — user requests account deletion
router.post('/request-deletion', protect, async (req, res) => {
  try {
    const User = require('../models/User');
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ success:false, message:'User not found.' });

    if (user.deletionRequested)
      return res.json({ success:true, message:'Deletion request already submitted.' });

    user.deletionRequested   = true;
    user.deletionRequestedAt = new Date();
    await user.save();

    // Notify admin via email
    try {
      const { sendEmail } = require('../utils/emailService');
      await sendEmail({
        to: process.env.ADMIN_EMAIL || 'accounts@mindedgesolutions.com',
        subject: `⚠ Account Deletion Request — ${user.name}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:500px">
          <h3 style="color:#B22222">Account Deletion Request</h3>
          <p>A user has requested account deletion.</p>
          <table style="width:100%;border-collapse:collapse">
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Name</strong></td><td style="padding:8px;border:1px solid #ddd">${user.name}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Mobile</strong></td><td style="padding:8px;border:1px solid #ddd">${user.mobile}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Email</strong></td><td style="padding:8px;border:1px solid #ddd">${user.email||'—'}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Requested At</strong></td><td style="padding:8px;border:1px solid #ddd">${new Date().toLocaleString('en-IN')}</td></tr>
          </table>
          <p style="margin-top:16px">Please review and process this request in the admin panel (Users → Disable User).</p>
        </div>`,
      });
    } catch(e) { console.error('[EMAIL] Deletion alert failed:', e.message); }

    res.json({ success:true, message:'Deletion request submitted successfully.' });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/auth/register — self-registration (account pending admin activation)
router.post("/register", [
  body("name").trim().notEmpty().withMessage("Name is required"),
  body("email").trim().isEmail().withMessage("Valid email required"),
  body("mobile").trim().isLength({min:10,max:10}).withMessage("10-digit mobile required"),
  body("password").isLength({min:6}).withMessage("Password must be at least 6 characters"),
], async (req, res) => {
  try {
    const { validationResult } = require("express-validator");
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success:false, message: errors.array()[0].msg });

    const { name, email, mobile, password } = req.body;

    const exists = await User.findOne({ $or:[{ mobile },{ email }] });
    if (exists) return res.status(409).json({ success:false, message:"Mobile or email already registered." });

    await User.create({ name, email, mobile, password, role:"user", isActive:false });

    res.status(201).json({ success:true, message:"Registration successful! Your account is pending admin approval." });
  } catch(e) {
    console.error(e);
    res.status(500).json({ success:false, message:e.message });
  }
});

// POST /api/auth/login
router.post(
  "/login",
  [
    body("mobile")
      .trim()
      .isLength({ min: 10, max: 10 })
      .withMessage("Mobile number must be exactly 10 digits.")
      .isNumeric()
      .withMessage("Mobile number must contain only digits."),
    body("password")
      .notEmpty()
      .withMessage("Password is required."),
  ],
  login
);

// GET /api/auth/me
router.get("/me", protect, getMe);

// PUT /api/auth/change-password
router.put(
  "/change-password",
  protect,
  [
    body("currentPassword").notEmpty().withMessage("Current password is required."),
    body("newPassword")
      .isLength({ min: 4 })
      .withMessage("New password must be at least 4 characters."),
  ],
  changePassword
);

// GET /api/auth/users — active users list for assign-to dropdowns (all logged-in users)
router.get("/users", protect, async (req, res) => {
  try {
    const users = await User.find({ isActive: true })
      .select("name mobile role")
      .sort({ name: 1 });
    res.status(200).json({ success: true, data: users });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET /api/auth/holidays — holidays list (all logged-in users, needed for score)
router.get("/holidays", protect, async (req, res) => {
  try {
    const Holiday = require("../models/Holiday");
    const { year } = req.query;
    const filter = {};
    if (year) {
      filter.date = { $gte: new Date(`${year}-01-01`), $lte: new Date(`${year}-12-31`) };
    }
    const data = await Holiday.find(filter).sort({ date: 1 });
    res.status(200).json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// GET /api/auth/broadcasts — active broadcasts for all logged-in users
router.get("/broadcasts", protect, async (req, res) => {
  try {
    const Broadcast = require("../models/Broadcast");
    const now = new Date();
    const data = await Broadcast.find({
      isActive: true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
