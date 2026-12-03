import { expect, it, vi } from "vitest";

vi.mock("../../../utils/mediaStorage.js", () => ({ putMedia: vi.fn() }));

const { emailAttendanceTable, rowFromAttendance } = await import(
  "../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.service.js"
);

it("uses the Attendance Logs first/last span and break total in one PDF/Excel row", () => {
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
  const value = (name) => table.lines[0].cells[table.headers.indexOf(name)];
  expect(table.lines).toHaveLength(3);
  expect(value("Check in")).toBe("10:07:00 AM");
  expect(value("Check out")).toBe("06:45:00 PM");
  expect(value("Total Working Hours")).toBe("8h 38m");
  expect(value("Total Break Hours")).toBe("1h 0m (1)");
  expect(table.lines.slice(1).map((line) => line.cells[table.headers.indexOf("Duration")]))
    .toEqual(["00:23", "07:15"]);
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
  expect(table.lines).toHaveLength(3);
  expect(table.lines[1].cells[table.headers.indexOf("Checkout Camera")]).toBe("Exit");
  expect(table.lines[2].cells[table.headers.indexOf("Checkin Camera")]).toBe("Entry");
});
