const mongoose = require("mongoose");

const salaryRecordSchema = new mongoose.Schema(
  {
    user:           { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    month:          { type: String, required: true },   // "YYYY-MM"
    year:           { type: Number, required: true },
    monthNum:       { type: Number, required: true },   // 1-12

    // Base
    monthlySalary:  { type: Number, default: 0 },       // CTC per month
    workingDays:    { type: Number, default: 0 },       // working days in month (excl Sun/Holiday)
    presentDays:    { type: Number, default: 0 },       // days with check-in
    absentDays:     { type: Number, default: 0 },       // absent days (no leave, no check-in)
    leaveDays:      { type: Number, default: 0 },       // approved leave days
    perDaySalary:   { type: Number, default: 0 },       // monthlySalary / workingDays

    // Working hours
    targetMins:     { type: Number, default: 0 },       // total target minutes in month
    actualMins:     { type: Number, default: 0 },       // workMins + leaveMins (or overridden)
    actualMinsOverride: { type: Number, default: null }, // admin override, null = auto-calculated
    workMins:       { type: Number, default: 0 },       // actual work entry minutes
    leaveMins:      { type: Number, default: 0 },       // approved leave minutes credited

    // Deductions
    absentDeduct:   { type: Number, default: 0 },       // perDaySalary × absentDays
    ptax:           { type: Number, default: 0 },       // professional tax
    esi:            { type: Number, default: 0 },       // ESI employee contribution (0.75% if ≤ 21000)
    otherDeduct:    { type: Number, default: 0 },       // manual adjustment by admin
    otherDeductNote:{ type: String, default: "" },

    // Result
    grossSalary:    { type: Number, default: 0 },       // monthlySalary - absentDeduct
    totalDeduction: { type: Number, default: 0 },       // ptax + esi + otherDeduct
    netSalary:      { type: Number, default: 0 },       // grossSalary - totalDeduction

    // Meta
    generatedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    remark:         { type: String, default: "" },
    status:         { type: String, enum: ["Draft","Final"], default: "Draft" },
  },
  { timestamps: true }
);

salaryRecordSchema.index({ user: 1, month: 1 }, { unique: true });

module.exports = mongoose.model("SalaryRecord", salaryRecordSchema);
