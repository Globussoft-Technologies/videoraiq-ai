import config from "config";
import ExcelJS from "exceljs";
import moment from "moment-timezone";
import { Incident } from "../incidents/incidents.model.js";
import Admin from "../admin/admin.model.js";
import User from "../../v1/users/users.model.js";
import AuthorizedChannels from "../../v1/cameraRestrictions/authorizedChannels.model.js";
import { normalizeVehicleColumns, VEHICLE_COLUMNS } from "./reportColumns.js";
import { isSnapshotColumn, vehicleReportPdf } from "./vehicleReportPdf.js";

export { isSnapshotColumn } from "./vehicleReportPdf.js";

export const VEHICLE_TITLE = "Vehicle Check-In/Check-Out";

const counts = () => ({ arrivals: 0, departures: 0, inside: 0, carried: 0 });
const countColumns = ["Vehicle Check-In Events", "Vehicle Check-Out Events", "In Custody", "Carried Forward"];

function mediaBase(v2 = false) {
  const base = String(config.get(v2 ? "backendDomain" : "ImageView")).replace(/\/+$/, "");
  return v2 ? base + "/api/v2/uploads" : base;
}

function snapshot(path) {
  if (!path) return "";
  try {
    const base = mediaBase(/^\/?v2\//i.test(path));
    const url = new URL(/^(https?:)?\/\//i.test(path) ? path : base + "/" + path.replace(/^\/+/, ""), base);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export async function vehicleRowsForReport(report, range, verified) {
  const admin = await Admin.findById(report.adminId).select("user_id").lean();
  if (!admin?.user_id) throw new Error("The report owner does not have a vehicle data owner configured");
  const match = {
    userId: String(admin.user_id),
    incidentType: "vehicleCheckInOut",
    checkin: { $in: [true, false] },
    timeOfIncident: { $lte: range.end.toDate() },
  };

  if (report.createdBy) {
    const [creator, access] = await Promise.all([
      User.exists({ _id: report.createdBy, adminId: report.adminId, active: { $ne: false } }),
      AuthorizedChannels.findOne({ userId: report.createdBy, adminId: report.adminId }).select("channels").lean(),
    ]);
    if (!creator) throw new Error("The creator of this vehicle report no longer belongs to the organization");
    match.channelId = { $in: access?.channels || [] };
  }

  if (verified?.userData?.memberId) {
    const allowed = verified.authorizedChannel?.channels || [];
    const saved = match.channelId?.$in;
    const savedIds = saved && new Set(saved.map(String));
    match.channelId = { $in: savedIds ? allowed.filter((id) => savedIds.has(String(id))) : allowed };
  }

  const events = Incident.aggregate([
    { $match: match },
    { $sort: { timeOfIncident: 1, _id: 1 } },
    { $lookup: { from: "nvrs", localField: "nvrId", foreignField: "_id", as: "nvr" } },
    { $lookup: { from: "channels", localField: "channelId", foreignField: "_id", as: "camera" } },
    { $lookup: { from: "nvrs", localField: "camera.nvrId", foreignField: "_id", as: "cameraNvr" } },
    { $project: {
      timeOfIncident: 1, checkin: 1, vehicleNumber: 1, manualVehicleKey: 1, channelId: 1,
      nvrId: { $first: "$nvr._id" }, cameraNvrId: { $first: "$cameraNvr._id" },
      Image: 1, model_name: 1, color: 1,
      nvr: { $ifNull: [{ $first: "$nvr.nvrName" }, { $first: "$cameraNvr.nvrName" }] },
      nvrLocation: { $first: "$nvr.location" },
      cameraLocation: { $first: "$cameraNvr.location" },
      cameraName: { $first: "$camera.name" }, cameraLabel: { $first: "$camera.customName" },
    } },
  ]).allowDiskUse(true).cursor({ batchSize: 500 });
  const target = report.target;
  const locations = target?.scope === "location"
    ? (target.locations?.length ? target.locations : [target.location])
    : undefined;
  return summarizeVehicleEvents(events, range, report.selectedVehicleColumns, locations, target);
}

export async function summarizeVehicleEvents(events, range, selectedColumns, locationNames = [], { nvrIds = [], cameraIds = [] } = {}) {
  const { start, end, timezone } = range;
  const headers = normalizeVehicleColumns(selectedColumns) ?? VEHICLE_COLUMNS;
  const open = new Map();
  const visits = [];
  const history = [];
  const totals = counts();
  const locations = new Map();
  const days = new Map();
  const locationOf = (event) => event.nvrLocation?.trim() || event.cameraLocation?.trim();
  const selectedLocations = new Set(locationNames.filter(Boolean).map((name) => name.trim().toLowerCase()));
  const selectedNvrs = new Set(nvrIds.map(String));
  const selectedCameras = new Set(cameraIds.map(String));
  const inScope = (event) => {
    const site = locationOf(event);
    const nvrId = event.nvrLocation?.trim() ? event.nvrId : event.cameraNvrId;
    return Boolean(site) && (!selectedLocations.size || selectedLocations.has(site.toLowerCase()))
      && (!selectedNvrs.size || selectedNvrs.has(String(nvrId)))
      && (!selectedCameras.size || selectedCameras.has(String(event.channelId)));
  };
  const location = locationNames.length > 1 ? locationNames.length + " selected locations" : locationNames[0];
  const time = (value) => value ? moment(value).tz(timezone).format("D MMM YYYY, h:mm A") : "";
  const isCarried = (arrival) => Boolean(arrival && +arrival.timeOfIncident < +start);
  const increment = (event, field) => {
    const location = locationOf(event);
    if (!locations.has(location)) locations.set(location, counts());
    const locationCounts = locations.get(location);
    locationCounts[field] += 1;
    totals[field] += 1;
  };
  const cellsFor = (event, arrival, departure, status) => {
    const values = {
      "Vehicle Number": event.vehicleNumber?.trim(),
      Location: locationOf(event),
      "Check-In Time": time(arrival?.timeOfIncident),
      "Check-Out Time": time(departure?.timeOfIncident),
      Status: status,
      "Carried Forward": isCarried(arrival) ? "Yes" : "No",
      "Check-In Snapshot": event.checkin ? snapshot(event.Image) : "",
      "Check-Out Snapshot": snapshot(departure?.Image),
      NVR: event.nvr,
      Camera: event.cameraLabel || event.cameraName,
      Model: event.model_name,
      Color: event.color,
    };
    return headers.map((column) => values[column] ?? "");
  };

  for await (const event of events) {
    const plate = event.vehicleNumber?.trim().toUpperCase();
    const key = event.manualVehicleKey || (!plate || plate === "--" || plate === "N/A" ? "__unknown__:" + event._id : plate);
    const inPeriod = +event.timeOfIncident >= +start;
    const visit = open.get(key);
    const arrival = visit?.arrival;
    const visibleCrossing = inPeriod && inScope(event);
    const day = visibleCrossing ? moment(event.timeOfIncident).tz(timezone).format("YYYY-MM-DD") : null;
    if (day && !days.has(day)) days.set(day, counts());
    if (event.checkin) {
      // Keep the start of a visit when legacy data contains repeated check-ins.
      const active = visit || { arrival: event, crossings: [] };
      if (!visit) open.set(key, active);
      if (visibleCrossing) {
        increment(event, "arrivals");
        days.get(day).arrivals += 1;
        const cells = cellsFor(event, event, null, "Checked in");
        history.push(cells);
        active.crossings.push(cells);
      }
      continue;
    }

    open.delete(key);
    if (!inPeriod) continue;
    if (visibleCrossing) {
      increment(event, "departures");
      days.get(day).departures += 1;
    }
    const visitEvent = arrival || event;
    const visibleVisit = inScope(visitEvent) || visibleCrossing;
    if (!visibleVisit) continue;
    if (isCarried(arrival) && inScope(arrival)) increment(arrival, "carried");
    const status = arrival ? "Exited" : "Exited (no matching check-in)";
    const cells = cellsFor(event, arrival, event, status);
    if (visibleCrossing) history.push(cells);
    const rowEvent = inScope(visitEvent) ? visitEvent : event;
    const departure = visibleCrossing ? event : { ...event, Image: undefined };
    visits.push({
      cells: cellsFor(rowEvent, arrival, departure, status),
      crossings: [...(visit?.crossings || []), ...(visibleCrossing ? [cells] : [])],
    });
  }

  const pending = [];
  for (const [key, { arrival, crossings }] of open) {
    if (!inScope(arrival)) continue;
    increment(arrival, "inside");
    if (isCarried(arrival)) increment(arrival, "carried");
    pending.push({ cells: cellsFor(arrival, arrival, null, "In custody"), crossings });
  }

  const metrics = [
    ["Vehicle Check-In Events", totals.arrivals],
    ["Vehicle Check-Out Events", totals.departures],
    ["In Custody", totals.inside],
    ["Carried Forward", totals.carried],
  ];
  const summary = [
    { title: "Vehicle summary", headers: ["Metric", "Value"], rows: metrics },
    { title: "Location summary", headers: ["Location", ...countColumns], rows: [...locations].sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => [name, value.arrivals, value.departures, value.inside, value.carried]) },
    { title: "Daily movement", headers: ["Date", "Vehicle Check-In Events", "Vehicle Check-Out Events"], rows: [] },
  ];
  const lastDay = end.format("YYYY-MM-DD");
  for (const day = start.clone().startOf("day"); day.format("YYYY-MM-DD") <= lastDay; day.add(1, "day")) {
    const date = day.format("YYYY-MM-DD");
    summary[2].rows.push([day.format("D MMM YYYY"), days.get(date)?.arrivals || 0, days.get(date)?.departures || 0]);
  }
  const vehicleVisits = [...pending, ...visits];
  const sections = [
    ...summary,
    { title: "Vehicle visits", headers, rows: vehicleVisits.map(({ cells }) => cells), vehicle: true },
    { title: "Crossing history", headers, rows: history, vehicle: true },
  ];
  return { ...range, location, locationNames, label: location ? range.label + " | " + location : range.label, sections, summary, vehicleVisits, rowCount: vehicleVisits.length };
}

const countLabel = (value, unit, plural = unit + "s") => value.toLocaleString("en-US") + " " + (value === 1 ? unit : plural);

export function displayVehicleSummary(summary) {
  const [vehicle, location] = summary;
  return [
    {
      title: "Vehicle summary",
      headers: ["Metric", "Value"],
      rows: [
        ["Carried Forward", countLabel(vehicle.rows[3][1], "vehicle")],
        ["In Custody", countLabel(vehicle.rows[2][1], "vehicle")],
        ["Check-In Events", countLabel(vehicle.rows[0][1], "entry", "entries")],
        ["Check-Out Events", countLabel(vehicle.rows[1][1], "exit")],
      ],
    },
    {
      ...location,
      rows: location.rows.map(([name, arrivals, departures, inside, carried]) => [
        name, countLabel(arrivals, "check-in event"), countLabel(departures, "check-out event"),
        countLabel(inside, "vehicle"), countLabel(carried, "vehicle"),
      ]),
    },
  ];
}

const csvCell = (value) => {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
};

export async function vehicleReportFile(details, format) {
  const period = details.start.format("YYYY-MM-DD") + " to " + details.end.format("YYYY-MM-DD");
  const heading = [VEHICLE_TITLE, period, details.timezone];
  if (format !== "pdf" && details.locationNames.length) heading.push("Locations: " + details.locationNames.join(", "));
  if (format === "csv") {
    const lines = [heading];
    for (const section of details.sections) {
      lines.push([], [section.title], section.headers);
      for (const row of section.rows) lines.push(row);
    }
    return Buffer.from("\uFEFF" + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n"));
  }
  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    for (const section of details.sections) {
      const sheet = workbook.addWorksheet(section.title);
      sheet.addRow(heading);
      sheet.addRow(section.headers).font = { bold: true };
      sheet.views = [{ state: "frozen", ySplit: 2 }];
      section.headers.forEach((header, index) => { sheet.getColumn(index + 1).width = Math.max(20, header.length + 2); });
      for (const cells of section.rows) {
        sheet.addRow(cells.map((value, index) => value && isSnapshotColumn(section.headers[index])
          ? { text: "View snapshot", hyperlink: value } : value));
      }
    }
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
  if (format !== "pdf") throw new Error("Unsupported vehicle export format");

  return vehicleReportPdf({ ...details, summary: displayVehicleSummary(details.summary) }, heading);
}
