const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    mobile: {
      type: String,
      required: [true, "Mobile number is required"],
      unique: true,
      match: [/^\d{10}$/, "Mobile number must be exactly 10 digits"],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      // NOTE: Stored as plain text as per requirement
    },
    email: {
      type: String,
      trim: true,
      default: "",
      lowercase: true,
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    monthlySalary: { type: Number, default: 0, min: 0 },
	hourlyRate: { type: Number, default: 0, min: 0 },
	salaryFactor:  { type: Number, default: 2  },
workingHours:  { type: Number, default: 208 },  
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("User", userSchema);
