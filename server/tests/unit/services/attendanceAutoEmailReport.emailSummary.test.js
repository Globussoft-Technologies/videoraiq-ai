import { expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import axios from "axios";
import PDFDocument from "pdfkit";

vi.mock("../../../utils/mediaStorage.js", () => ({ putMedia: vi.fn() }));

const { buildPdf, emailAttendanceTable, rowFromAttendance } = await import(
  "../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.service.js"
);
const { buildAttendanceWorkbook } = await import(
  "../../../core/v2/attendanceAutoEmailReport/attendanceWorkbook.js"
);

it("preserves break time and not-checked-in status columns together", () => {
  const row = { employee: "Test Employee", status: "Not Checked In", allSessions: [] };
  const table = emailAttendanceTable([row]);
  expect(table.headers.filter((name) => name === "Break Time")).toHaveLength(1);
  expect(table.lines[0].cells[table.headers.indexOf("Status")]).toBe("Not Checked In");
  const selected = emailAttendanceTable([row], ["Break Time", "Status"]);
  expect(selected.headers).toEqual(["Break Time", "Status"]);
  expect(selected.lines[0].cells).toEqual(["", "Not Checked In"]);
});

it("uses the reference column order and clock format while keeping image and late columns", () => {
  const row = rowFromAttendance({
    createdAt: "2026-12-08T21:00:00.000Z",
    employee: {
      _id: "e1", emp_id: "611803", firstName: "Devarakonda", lastName: "Venkatarao",
      shiftId: { name: "Night", startTime: "21:00", endTime: "06:30", isNightShift: true },
    },
    events: [
      { cameraType: "checkin", timestamp: "2026-12-08T21:00:00.000Z" },
      { cameraType: "checkout", timestamp: "2026-12-09T06:30:00.000Z" },
    ],
  }, "UTC", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([row]);
  expect(table.headers).toEqual([
    "S No", "Employee ID", "Employee Name", "Department", "Shift ID", "Shift Timings",
    "Date", "Location", "Check In", "Check Out", "Duration", "Total Working Hours (Day)",
    "Break Time", "Total Break Hours (Day)", "Total Working Hours (Period)",
    "Check In Camera", "Check Out Camera", "Checkin Image", "Checkout Image",
    "Late Check-in", "Late By (HH:mm:ss)",
  ]);
  const value = (line, header) => line.cells[table.headers.indexOf(header)];
  expect(value(table.lines[0], "Shift ID")).toBe("Night");
  expect(value(table.lines[0], "Shift Timings")).toBe("9:00 PM to 6:30 AM");
  expect(value(table.lines[0], "Date")).toBe("12-08-26");
  expect(value(table.lines[0], "Check In")).toBe("21:00");
  expect(value(table.lines[0], "Check Out")).toBe("06:30");
  expect(value(table.lines.at(-1), "Total Working Hours (Period)")).toBe("09:30");
  expect(table.headers).not.toContain("View Image");
});

it("puts each employee's calculated durations on a separate total row in HH:MM", () => {
  const at = (cameraType, time) => ({ cameraType, timestamp: `2026-12-03T${time}:00.000Z` });
  const row = rowFromAttendance({
    createdAt: "2026-12-03T04:00:00.000Z",
    employee: { _id: "e1", firstName: "Raksha", lastName: "Kapali" },
    events: [
      at("checkin", "04:37"), at("checkout", "05:00"),
      at("checkin", "06:00"), at("checkout", "13:15"),
    ],
  }, "Asia/Kolkata", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([row]);
  const value = (line, name) => line.cells[table.headers.indexOf(name)];
  expect(table.lines.map((line) => line.kind)).toEqual(["day", "session", "session", "total"]);
  expect(value(table.lines[0], "Check In")).toBe("10:07");
  expect(value(table.lines[0], "Check Out")).toBe("18:45");
  expect(value(table.lines[0], "Total Working Hours (Day)")).toBe("");
  expect(value(table.lines[0], "Total Break Hours (Day)")).toBe("");
  expect(table.lines.slice(1, -1).map((line) => value(line, "Duration")))
    .toEqual(["00:23", "07:15"]);
  const total = table.lines.at(-1);
  expect(value(total, "Employee Name")).toBe("Total: Raksha Kapali");
  expect(value(total, "Duration")).toBe("07:38");
  expect(value(total, "Total Working Hours (Day)")).toBe("07:38");
  expect(value(total, "Total Break Hours (Day)")).toBe("01:00");
  expect(value(total, "Total Working Hours (Period)")).toBe("07:38");
  expect(table.headers).not.toContain("Total Working Hours for the Selected Period");
  expect(table.headers).not.toContain("Total Break Hours for the Day");
});

it("groups employees A-Z, orders their days, and prints one worked-time period total in PDF and Excel", async () => {
  const attendance = (id, name, date, outTime) => rowFromAttendance({
    createdAt: `${date}T09:00:00.000Z`,
    employee: { _id: id, firstName: name },
    events: [
      { cameraType: "checkin", timestamp: `${date}T09:00:00.000Z` },
      { cameraType: "checkout", timestamp: `${date}T${outTime}:00.000Z` },
    ],
  }, "UTC", { fullDayHours: 8, halfDayHours: 4 });
  const rows = [
    attendance("e2", "Zara", "2026-12-02", "10:00"),
    attendance("e1", "Asha", "2026-12-03", "09:45"),
    attendance("e2", "Zara", "2026-12-01", "11:00"),
    attendance("e1", "Asha", "2026-12-01", "10:30"),
  ];
  const table = emailAttendanceTable(rows);
  const value = (line, name) => line.cells[table.headers.indexOf(name)];
  const days = table.lines.filter((line) => line.kind === "day");
  const totals = table.lines.filter((line) => line.kind === "total");
  expect(days.map((line) => [value(line, "Employee Name"), value(line, "Date")])).toEqual([
    ["Asha", "12-01-26"], ["Asha", "12-03-26"],
    ["Zara", "12-01-26"], ["Zara", "12-02-26"],
  ]);
  expect(totals.map((line) => [value(line, "Total Working Hours (Day)"), value(line, "Total Working Hours (Period)")])).toEqual([
    ["01:30", ""], ["00:45", "02:15"], ["02:00", ""], ["01:00", "03:00"],
  ]);
  const selected = emailAttendanceTable(rows, ["Employee Name", "Total Working Hours for the Selected Period"]);
  expect(selected.headers).toEqual(["Employee Name", "Total Working Hours (Period)"]);
  expect(selected.lines.filter((line) => line.kind === "total").map((line) => line.cells[1])).toEqual(["", "02:15", "", "03:00"]);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildAttendanceWorkbook({
    ...table, label: "01 Dec 2026 - 03 Dec 2026", timezone: "UTC", rowCount: 4,
  }));
  const sheet = workbook.worksheets[0];
  const periodColumn = table.headers.indexOf("Total Working Hours (Period)") + 1;
  expect(sheet.getCell(6, periodColumn).value).toBe("Total Working Hours (Period)");
  expect(sheet.getColumn(periodColumn).width).toBe(26);
  expect(sheet.getCell(12, periodColumn).value).toBe("02:15");
  expect(sheet.getCell(18, periodColumn).value).toBe("03:00");

  vi.spyOn(axios, "get").mockRejectedValueOnce(new Error("No branding network request"));
  const printedText = vi.spyOn(PDFDocument.prototype, "text");
  const pdf = await buildPdf({
    rows, label: "01 Dec 2026 - 03 Dec 2026", timezone: "UTC",
    columns: table.columns, lines: table.lines, selectedColumns: [],
  });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  const printed = printedText.mock.calls.map(([text]) => String(text));
  expect(printed).toContain("Total Working Hours (Period)");
  expect(printed).toContain("02:15");
  expect(printed).toContain("03:00");
  expect(printed.indexOf("Asha")).toBeLessThan(printed.indexOf("Zara"));
  printedText.mockRestore();
});

it("keeps unmatched camera events visible in the detailed list", () => {
  const row = rowFromAttendance({
    createdAt: "2026-12-03T04:00:00.000Z",
    employee: { _id: "e1", firstName: "Raksha" },
    events: [
      { cameraType: "checkout", timestamp: "2026-12-03T04:00:00Z", channel: { name: "Exit" } },
      { cameraType: "checkin", timestamp: "2026-12-03T04:30:00Z", channel: { name: "Entry" } },
    ],
  }, "Asia/Kolkata", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([row]);
  expect(table.lines).toHaveLength(4);
  expect(table.lines[1].cells[table.headers.indexOf("Check Out Camera")]).toBe("Exit");
  expect(table.lines[2].cells[table.headers.indexOf("Check In Camera")]).toBe("Entry");
});

it("uses the Attendance Logs break-time layout and values in emailed Excel and PDF", async () => {
  const row = rowFromAttendance({
    createdAt: "2026-12-03T04:00:00.000Z",
    employee: { _id: "e1", firstName: "Asha" },
    events: [
      { cameraType: "checkin", timestamp: "2026-12-03T04:00:00.000Z" },
      { cameraType: "checkout", timestamp: "2026-12-03T05:30:00.000Z" },
      { cameraType: "checkin", timestamp: "2026-12-03T06:15:00.000Z" },
      { cameraType: "checkout", timestamp: "2026-12-03T07:00:00.000Z" },
    ],
  }, "Asia/Kolkata", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([row]);
  const breakColumn = table.headers.indexOf("Break Time");
  expect(breakColumn).toBe(table.headers.indexOf("Total Working Hours (Day)") + 1);
  expect(table.lines.map((line) => line.cells[breakColumn])).toEqual(["", "-", "00:45", ""]);
  const selectedBreakTime = emailAttendanceTable([row], ["Break Time"]);
  expect(selectedBreakTime.headers).toEqual(["Break Time"]);
  expect(selectedBreakTime.lines.map((line) => line.cells)).toEqual([[""], ["-"], ["00:45"]]);
  const total = table.lines.at(-1);
  expect(total.cells[table.headers.indexOf("Employee Name")]).toBe("Total: Asha");
  expect(total.cells[table.headers.indexOf("Total Break Hours (Day)")]).toBe("00:45");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildAttendanceWorkbook({
    ...table, label: "03 Dec 2026", timezone: "Asia/Kolkata", rowCount: 1,
  }));
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell(6, breakColumn + 1).value).toBe("Break Time");
  expect(sheet.getCell(9, breakColumn + 1).value).toBe("00:45");
  expect(sheet.getCell(10, table.headers.indexOf("Total Break Hours (Day)") + 1).value).toBe("00:45");
  vi.spyOn(axios, "get").mockRejectedValueOnce(new Error("No branding network request"));
  const printedText = vi.spyOn(PDFDocument.prototype, "text");
  const pdf = await buildPdf({
    rows: [row], label: "03 Dec 2026", timezone: "Asia/Kolkata",
    columns: table.columns, lines: table.lines, selectedColumns: [],
  });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  expect(printedText.mock.calls.map(([value]) => String(value))).toContain("Break Time");
  printedText.mockRestore();
});

it("keeps saved column selections and a separate total for every employee", () => {
  const attendance = (id, name, start, end) => rowFromAttendance({
    createdAt: "2026-12-03T04:00:00.000Z",
    employee: { _id: id, firstName: name },
    events: [
      { cameraType: "checkin", timestamp: `2026-12-03T${start}:00.000Z` },
      { cameraType: "checkout", timestamp: `2026-12-03T${end}:00.000Z` },
    ],
  }, "Asia/Kolkata", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([
    attendance("e1", "Asha", "04:00", "05:30"),
    attendance("e2", "Shoaib", "06:00", "06:45"),
  ], ["Employee Name", "Duration", "Total Working Hours for the Day"]);
  expect(table.headers).toEqual(["Employee Name", "Duration", "Total Working Hours (Day)"]);
  expect(table.lines.map((line) => line.kind)).toEqual(["day", "session", "total", "day", "session", "total"]);
  expect(table.lines.filter((line) => line.kind === "total").map((line) => line.cells))
    .toEqual([["Total: Asha", "01:30", "01:30"], ["Total: Shoaib", "00:45", "00:45"]]);
  const namesOnly = emailAttendanceTable([attendance("e1", "Asha", "04:00", "05:30")], ["Employee Name"]);
  expect(namesOnly.lines.map((line) => line.kind)).toEqual(["day", "session"]);
});

it("highlights each employee total in the emailed Excel report", async () => {
  const row = rowFromAttendance({
    createdAt: "2026-12-03T04:00:00.000Z",
    employee: { _id: "e1", firstName: "Asha" },
    events: [
      { cameraType: "checkin", timestamp: "2026-12-03T04:00:00.000Z" },
      { cameraType: "checkout", timestamp: "2026-12-03T05:30:00.000Z" },
    ],
  }, "Asia/Kolkata", { fullDayHours: 8, halfDayHours: 4 });
  const table = emailAttendanceTable([row]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildAttendanceWorkbook({
    ...table, label: "03 Dec 2026", timezone: "Asia/Kolkata", rowCount: 1,
  }));
  const sheet = workbook.worksheets[0];
  const durationColumn = table.headers.indexOf("Duration") + 1;
  expect(sheet.getCell(9, durationColumn).value).toBe("01:30");
  expect(sheet.getCell(9, durationColumn).fill.fgColor.argb).toBe("FFDCE6F8");

  vi.spyOn(axios, "get").mockRejectedValueOnce(new Error("No branding network request"));
  const pdf = await buildPdf({
    rows: [row], label: "03 Dec 2026", timezone: "Asia/Kolkata",
    columns: table.columns, lines: table.lines, selectedColumns: [],
  });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
});
