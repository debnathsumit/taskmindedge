const ExcelJS = require("exceljs");

/**
 * Export work entries to an Excel file and stream to response.
 * @param {Object} res - Express response object
 * @param {Array}  entries - Array of WorkEntry documents (populated with user)
 * @param {String} filename - Download filename
 */
const exportToExcel = async (res, entries, filename = "work_report.xlsx") => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Daily Work Tracker";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Work Report");

  // ── Column definitions ──────────────────────────────────────────
  sheet.columns = [
    { header: "S.No",           key: "sno",         width: 6  },
    { header: "Employee",       key: "employee",     width: 20 },
    { header: "Mobile",         key: "mobile",       width: 14 },
    { header: "Work Date",      key: "workDate",     width: 14 },
    { header: "Client",         key: "client",       width: 18 },
    { header: "Project",        key: "project",      width: 22 },
    { header: "Description",    key: "description",  width: 40 },
    { header: "Type",           key: "type",         width: 12 },
    { header: "Time (mins)",    key: "timeTaken",    width: 13 },
    { header: "Status",         key: "status",       width: 18 },
    { header: "Added On",       key: "addedOn",      width: 20 },
  ];

  // ── Header row styling ──────────────────────────────────────────
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF2563EB" }, // blue-600
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.height = 22;

  // ── Status color map ────────────────────────────────────────────
  const statusColors = {
    PENDING:       "FFFBBF24", // amber
    WIP:           "FF60A5FA", // blue
    APPROVALPENDING: "FFA78BFA", // violet
    COMPLETE:      "FF34D399", // green
  };

  const typeColors = {
    Bugs:     "FFFCA5A5", // red
    New:      "FF86EFAC", // green
    Revision: "FFFDE68A", // yellow
  };

  // ── Data rows ───────────────────────────────────────────────────
  entries.forEach((entry, index) => {
    const row = sheet.addRow({
      sno:         index + 1,
      employee:    entry.user?.name  || "—",
      mobile:      entry.user?.mobile || "—",
      workDate:    formatDate(entry.workDate),
      client:      entry.client,
      project:     entry.project,
      description: entry.description,
      type:        entry.type,
      timeTaken:   entry.timeTaken != null ? entry.timeTaken : '',
      status:      entry.status,
      addedOn:     formatDateTime(entry.addedOn),
    });

    row.height = 18;

    // Alternate row background
    const rowBg = index % 2 === 0 ? "FFFFFFFF" : "FFF0F9FF";
    row.eachCell((cell, colNum) => {
      cell.alignment = { vertical: "middle", wrapText: colNum === 7 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: rowBg } };
      cell.border = {
        top:    { style: "thin", color: { argb: "FFE2E8F0" } },
        left:   { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        right:  { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    });

    // Color Status cell
    const statusCell = row.getCell("status");
    const statusColor = statusColors[entry.status];
    if (statusColor) {
      statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: statusColor } };
      statusCell.font = { bold: true };
    }

    // Color Type cell
    const typeCell = row.getCell("type");
    const typeColor = typeColors[entry.type];
    if (typeColor) {
      typeCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: typeColor } };
    }
  });

  // ── Total minutes row ───────────────────────────────────────────
  const totalMins = entries.reduce((sum, e) => sum + (e.timeTaken || 0), 0);
  if (totalMins > 0) {
    const totalRow = sheet.addRow({});
    const labelCell = totalRow.getCell("project");
    labelCell.value = "TOTAL TIME (mins)";
    labelCell.font  = { bold: true, color: { argb: "FF2563EB" } };
    labelCell.alignment = { horizontal: "right" };

    const valCell = totalRow.getCell("timeTaken");
    valCell.value = totalMins;
    valCell.font  = { bold: true, size: 12, color: { argb: "FF2563EB" } };
    valCell.alignment = { horizontal: "right" };

    totalRow.eachCell(cell => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0EDFF" } };
      cell.border = {
        top:    { style: "medium", color: { argb: "FF2563EB" } },
        bottom: { style: "thin",   color: { argb: "FFE2E8F0" } },
      };
    });
  }

  // ── Auto-filter on header row ───────────────────────────────────
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to:   { row: 1, column: sheet.columns.length },
  };

  // ── Freeze top row ──────────────────────────────────────────────
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  // ── Stream response ─────────────────────────────────────────────
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-cache");

  await workbook.xlsx.write(res);
  res.end();
};

// ── Helpers ─────────────────────────────────────────────────────────
const formatDate = (date) => {
  if (!date) return "—";
  const d = new Date(date);
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
};

const formatDateTime = (date) => {
  if (!date) return "—";
  const d = new Date(date);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
};

module.exports = { exportToExcel };
