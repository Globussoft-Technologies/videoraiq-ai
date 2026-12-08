import { expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import axios from "axios";

vi.mock("../../../utils/mediaStorage.js", () => ({ putMedia: vi.fn() }));

const { buildPdf, emailAttendanceTable, rowFromAttendance } = await import(
  "../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.service.js"
);
const { buildAttendanceWorkbook } = await import(
  "../../../core/v2/attendanceAutoEmailReport/attendanceWorkbook.js"
);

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
  expect(value(table.lines[0], "Check in")).toBe("10:07:00 AM");
  expect(value(table.lines[0], "Check out")).toBe("06:45:00 PM");
  expect(value(table.lines[0], "Total Working Hours (HH:MM)")).toBe("");
  expect(value(table.lines[0], "Total Break Hours (HH:MM)")).toBe("");
  expect(table.lines.slice(1, -1).map((line) => value(line, "Duration (HH:MM)")))
    .toEqual(["00:23", "07:15"]);
  const total = table.lines.at(-1);
  expect(value(total, "Employee Name")).toBe("Total: Raksha Kapali");
  expect(value(total, "Duration (HH:MM)")).toBe("07:38");
  expect(value(total, "Total Working Hours (HH:MM)")).toBe("08:38");
  expect(value(total, "Total Break Hours (HH:MM)")).toBe("01:00 (1)");
  expect(table.headers).not.toContain("Total Working Hours for the Selected Period");
  expect(table.headers).not.toContain("Total Break Hours for the Day");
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
  expect(table.lines[1].cells[table.headers.indexOf("Checkout Camera")]).toBe("Exit");
  expect(table.lines[2].cells[table.headers.indexOf("Checkin Camera")]).toBe("Entry");
});

it("adds actual per-session break time only to the Attendance Logs Excel table", async () => {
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
  const standard = emailAttendanceTable([row]);
  const excel = emailAttendanceTable([row], [], { includeBreakTime: true });
  expect(standard.headers).not.toContain("Break Time (HH:MM)");
  const breakColumn = excel.headers.indexOf("Break Time (HH:MM)");
  expect(breakColumn).toBe(excel.headers.indexOf("Total Working Hours (HH:MM)") + 1);
  expect(excel.lines.map((line) => line.cells[breakColumn])).toEqual(["", "-", "00:45", ""]);
  const total = excel.lines.at(-1);
  expect(total.cells[excel.headers.indexOf("Employee Name")]).toBe("Total: Asha");
  expect(total.cells[excel.headers.indexOf("Total Break Hours (HH:MM)")]).toBe("00:45 (1)");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildAttendanceWorkbook({
    ...excel, label: "03 Dec 2026", timezone: "Asia/Kolkata", rowCount: 1,
  }));
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell(6, breakColumn + 1).value).toBe("Break Time (HH:MM)");
  expect(sheet.getCell(9, breakColumn + 1).value).toBe("00:45");
  expect(sheet.getCell(10, excel.headers.indexOf("Total Break Hours (HH:MM)") + 1).value).toBe("00:45 (1)");
  vi.spyOn(axios, "get").mockRejectedValueOnce(new Error("No branding network request"));
  const pdf = await buildPdf({
    rows: [row], label: "03 Dec 2026", timezone: "Asia/Kolkata",
    columns: excel.columns, lines: excel.lines, selectedColumns: [],
  });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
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
  expect(table.headers).toEqual(["Employee Name", "Duration (HH:MM)", "Total Working Hours (HH:MM)"]);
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
  const durationColumn = table.headers.indexOf("Duration (HH:MM)") + 1;
  expect(sheet.getCell(9, durationColumn).value).toBe("01:30");
  expect(sheet.getCell(9, durationColumn).fill.fgColor.argb).toBe("FFDCE6F8");

  vi.spyOn(axios, "get").mockRejectedValueOnce(new Error("No branding network request"));
  const pdf = await buildPdf({
    rows: [row], label: "03 Dec 2026", timezone: "Asia/Kolkata",
    columns: table.columns, lines: table.lines, selectedColumns: [],
  });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
});
