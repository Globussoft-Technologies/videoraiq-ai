/**
 * Vehicle Check-In / Check-Out logs.
 *
 * This page is not a flat incident list: a row is a vehicle, shown at its first
 * check-in, and custody is derived by pairing that vehicle's crossings. The
 * cases below pin the derivation, because "checked in and never checked out"
 * and "checked in, out, and back in again" both mean the car is on site while
 * looking very different in the raw events.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import mongoose from "mongoose";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { serviceCtx, payload } from "../../helpers/service.js";

vi.mock("../../../socket.js", () => ({ sendPayloadToUser: vi.fn() }));

const { default: IncidentsService } = await import(
  "../../../core/v2/incidents/incidents.service.js"
);
const { VehicleCheckInOutIncident } = await import(
  "../../../core/v2/incidents/incidents.model.js"
);

const USER_ID = "777";
const NVR_ID = new mongoose.Types.ObjectId();
const CHANNEL_ID = new mongoose.Types.ObjectId();

beforeAll(async () => {
  await connectMongo();
});
afterAll(async () => {
  await disconnectMongo();
});
beforeEach(async () => {
  await clearCollections();
  // $lookup reads collections, not models, so the join targets go in raw --
  // building a schema-valid NVR would mean a dozen required fields this suite
  // never looks at.
  await mongoose.connection
    .collection("nvrs")
    .insertOne({ _id: NVR_ID, nvrName: "Pride Honda" });
  await mongoose.connection
    .collection("channels")
    .insertOne({ _id: CHANNEL_ID, name: "gate cam", customName: "outside view cam" });
});

/** One crossing. `at` is an hour offset within a single day. */
const crossing = (vehicleNumber, checkin, at, over = {}) =>
  VehicleCheckInOutIncident.create({
    userId: USER_ID,
    nvrId: NVR_ID,
    channelId: CHANNEL_ID,
    incidentType: "vehicleCheckInOut",
    incidentName: checkin ? "Vehicle Check-In" : "Vehicle Check-Out",
    timeOfIncident: new Date(`2026-09-04T${String(at).padStart(2, "0")}:00:00.000Z`),
    severity: "moderate",
    checkin,
    vehicleNumber,
    ...over,
  });

const list = async (query = {}, options = {}) => {
  const { req, res, next } = serviceCtx({
    user_id: USER_ID,
    ...options,
    query: { limit: 50, ...query },
  });
  await IncidentsService.getVehicleCheckInOutLogs(req, res, next);
  return payload(res).data;
};

const history = async (vehicleKey) => {
  const { req, res, next } = serviceCtx({
    user_id: USER_ID,
    query: { vehicleKey },
  });
  await IncidentsService.getVehicleCheckInOutHistory(req, res, next);
  return payload(res).data;
};

const byPlate = (rows, plate) =>
  rows.find((r) => String(r.vehicleNumber).toUpperCase() === plate);

describe("vehicle check-in/out logs — grouping", () => {
  it("shows one row per vehicle, not one per crossing", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 17);
    await crossing("MH12AB1234", true, 19);

    const { data } = await list();
    expect(data).toHaveLength(1);
    expect(data[0].totalEvents).toBe(3);
  });

  it("shows the vehicle at its first check-in", async () => {
    await crossing("MH12AB1234", true, 9, { model_name: "Swift" });
    await crossing("MH12AB1234", false, 17, { model_name: "Swift" });

    const { data } = await list();
    // 09:00 is the first check-in; the row must not be the 17:00 check-out.
    expect(new Date(data[0].timeOfIncident).getUTCHours()).toBe(9);
    expect(data[0].checkin).toBe(true);
  });

  it("uses the first check-in even when an earlier check-out exists", async () => {
    await crossing("CH01AG1429", false, 12);
    await crossing("CH01AG1429", true, 14);

    const { data } = await list();
    expect(new Date(data[0].timeOfIncident).getUTCHours()).toBe(14);
    expect(data[0].checkin).toBe(true);
    expect(data[0].checkInCount).toBe(1);
    expect(data[0].checkOutCount).toBe(1);
  });

  it("counts check-ins and check-outs separately", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 12);
    await crossing("MH12AB1234", true, 14);

    const [row] = (await list()).data;
    expect(row.checkInCount).toBe(2);
    expect(row.checkOutCount).toBe(1);
  });

  it("groups the same plate regardless of case or padding", async () => {
    await crossing("mh12ab1234", true, 9);
    await crossing("  MH12AB1234  ", false, 17);

    const { data } = await list();
    expect(data).toHaveLength(1);
    expect(data[0].totalEvents).toBe(2);
  });

  // Two cars the OCR failed on are not the same car, so they must not collapse
  // into one phantom vehicle with a nonsense custody state.
  it("keeps unreadable plates as separate vehicles", async () => {
    await crossing("--", true, 9);
    await crossing("", true, 10);
    await crossing(null, true, 11);

    const { data } = await list();
    expect(data).toHaveLength(3);
    expect(data.every((r) => r.vehicleKey.startsWith("__unknown__:"))).toBe(true);
  });
});

describe("vehicle check-in/out logs — custody", () => {
  it("accumulates 19 vehicles across days and removes them only on checkout", async () => {
    for (const [day, count] of [[19, 5], [20, 4], [21, 10]]) {
      for (let i = 0; i < count; i++) {
        await crossing(`CAR${day}${i}`, true, 9, {
          timeOfIncident: new Date(`2026-09-${day}T09:00:00.000Z`),
        });
      }
    }
    const query = { startDate: "2026-09-22", endDate: "2026-09-22", custody: "true" };
    expect((await list(query)).inCustodyCount).toBe(19);

    await crossing("CAR190", false, 10, {
      timeOfIncident: new Date("2026-09-22T10:00:00.000Z"),
    });
    expect((await list(query)).inCustodyCount).toBe(18);
    expect((await list({ ...query, startDate: "2026-09-21", endDate: "2026-09-21" })).inCustodyCount).toBe(19);
    const returned = await list({ ...query, custody: "false" });
    expect(returned.totalCount).toBe(1);
    expect(returned.data[0].vehicleNumber).toBe("CAR190");
    expect(returned.data[0].checkInCount).toBe(1);
  });

  it("is in custody when checked in and never checked out", async () => {
    await crossing("MH12AB1234", true, 9);

    const [row] = (await list()).data;
    expect(row.custody).toBe(true);
  });

  it("carries an open custody into a later date range", async () => {
    await crossing("MH12AB1234", true, 9, {
      timeOfIncident: new Date("2026-09-01T09:00:00.000Z"),
    });

    const { data, totalCount } = await list({
      startDate: "2026-09-04",
      endDate: "2026-09-04",
    });

    expect(totalCount).toBe(1);
    expect(data[0].custody).toBe(true);
    expect(data[0].vehicleNumber).toBe("MH12AB1234");
  });

  it("does not carry an already completed visit into a later date range", async () => {
    await crossing("MH12AB1234", true, 9, {
      timeOfIncident: new Date("2026-09-01T09:00:00.000Z"),
    });
    await crossing("MH12AB1234", false, 10, {
      timeOfIncident: new Date("2026-09-02T10:00:00.000Z"),
    });

    expect(
      (await list({ startDate: "2026-09-04", endDate: "2026-09-04" })).totalCount,
    ).toBe(0);
  });

  it("is not in custody once checked back out", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 17);

    const [row] = (await list()).data;
    expect(row.custody).toBe(false);
  });

  // A return visit: out, then back in. The car is on site again, so the pairing
  // has to compare the latest of each rather than just "has a check-out".
  it("is in custody again after a later re-entry", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 12);
    await crossing("MH12AB1234", true, 15);

    const [row] = (await list()).data;
    expect(row.custody).toBe(true);
  });

  it("is not in custody with a check-out but no check-in", async () => {
    await crossing("MH12AB1234", false, 17);

    const [row] = (await list()).data;
    expect(row.custody).toBe(false);
  });

  it("filters to vehicles in custody", async () => {
    await crossing("IN0001", true, 9);
    await crossing("OUT0001", true, 9);
    await crossing("OUT0001", false, 17);

    const { data, totalCount } = await list({ custody: "true" });
    expect(totalCount).toBe(1);
    expect(data[0].vehicleNumber).toBe("IN0001");
  });

  it("filters to vehicles no longer in custody", async () => {
    await crossing("IN0001", true, 9);
    await crossing("OUT0001", true, 9);
    await crossing("OUT0001", false, 17);

    const { data, totalCount } = await list({ custody: "false" });
    expect(totalCount).toBe(1);
    expect(data[0].vehicleNumber).toBe("OUT0001");
  });

  it("returns both when no custody filter is given", async () => {
    await crossing("IN0001", true, 9);
    await crossing("OUT0001", true, 9);
    await crossing("OUT0001", false, 17);

    expect((await list()).totalCount).toBe(2);
  });
});

describe("vehicle check-in/out logs — paging and search", () => {
  // totalCount is computed over the grouped set, so it must count vehicles.
  // Counting incidents would make the pager promise pages that do not exist.
  it("counts vehicles, not crossings", async () => {
    await crossing("AAA", true, 9);
    await crossing("AAA", false, 10);
    await crossing("BBB", true, 11);

    expect((await list()).totalCount).toBe(2);
  });

  it("pages over vehicles without repeating one", async () => {
    await crossing("AAA", true, 9);
    await crossing("BBB", true, 10);
    await crossing("CCC", true, 11);

    const first = await list({ skip: 0, limit: 2 });
    const second = await list({ skip: 2, limit: 2 });

    expect(first.totalCount).toBe(3);
    expect(first.data).toHaveLength(2);
    expect(second.data).toHaveLength(1);
    const keys = [...first.data, ...second.data].map((r) => r.vehicleKey);
    expect(new Set(keys).size).toBe(3);
  });

  it("returns the full filtered custody count on every page", async () => {
    await crossing("IN0001", true, 9);
    await crossing("IN0002", true, 10);
    await crossing("OUT0001", true, 11);
    await crossing("OUT0001", false, 12);

    const first = await list({ skip: 0, limit: 1 });
    const second = await list({ skip: 1, limit: 1 });

    expect(first.totalCount).toBe(3);
    expect(first.inCustodyCount).toBe(2);
    expect(second.inCustodyCount).toBe(2);
  });

  it("searches by plate and by model", async () => {
    await crossing("MH12AB1234", true, 9, { model_name: "Swift" });
    await crossing("KA05XY9999", true, 10, { model_name: "City" });

    expect((await list({ search: "mh12" })).totalCount).toBe(1);
    expect((await list({ search: "city" })).totalCount).toBe(1);
  });
});

describe("vehicle check-in/out logs — sorting", () => {
  const plates = async (query) => (await list(query)).data.map((r) => r.vehicleNumber);

  it("sorts by last update, both directions", async () => {
    await crossing("AAA", true, 9);
    await crossing("AAA", false, 20); // AAA arrived first but was seen last
    await crossing("BBB", true, 12);

    expect(await plates({ sortField: "lastUpdated", sortOrder: "asc" })).toEqual(["BBB", "AAA"]);
    expect(await plates({ sortField: "lastUpdated", sortOrder: "desc" })).toEqual(["AAA", "BBB"]);
  });

  it("sorts by camera display name, falling back to the raw name", async () => {
    const other = new mongoose.Types.ObjectId();
    await mongoose.connection.collection("channels").insertOne({ _id: other, name: "back gate", customName: "" });
    await crossing("AAA", true, 9); // "outside view cam"
    await crossing("BBB", true, 10, { channelId: other }); // "back gate"

    expect(await plates({ sortField: "cameraName", sortOrder: "asc" })).toEqual(["BBB", "AAA"]);
  });

  it("falls back to newest first on an unknown field", async () => {
    await crossing("AAA", true, 9);
    await crossing("BBB", true, 12);

    expect(await plates({ sortField: "constructor" })).toEqual(["BBB", "AAA"]);
  });
});

describe("vehicle check-in/out logs — includeHistory (export path)", () => {
  it("returns each vehicle crossings inline", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 17);
    await crossing("KA05XY9999", true, 10);

    const { data } = await list({ includeHistory: "true" });
    const row = byPlate(data, "MH12AB1234");
    expect(row.crossings).toHaveLength(2);
    // Ascending within the vehicle, so an export reads as a timeline.
    expect(row.crossings.map((c) => c.checkin)).toEqual([true, false]);
    expect(byPlate(data, "KA05XY9999").crossings).toHaveLength(1);
  });

  // The join moves ahead of the $group on this path precisely so each crossing
  // keeps its own camera rather than inheriting the parent row's.
  it("gives every crossing its own camera name", async () => {
    await crossing("MH12AB1234", true, 9);
    const [row] = (await list({ includeHistory: "true" })).data;
    expect(row.crossings[0].channelData.customName).toBe("outside view cam");
    expect(row.crossings[0].nvrData.nvrName).toBe("Pride Honda");
  });

  it("omits crossings when not asked for", async () => {
    await crossing("MH12AB1234", true, 9);
    const [row] = (await list()).data;
    expect(row.crossings).toBeUndefined();
  });

  it("still honours the custody filter", async () => {
    await crossing("IN0001", true, 9);
    await crossing("OUT0001", true, 9);
    await crossing("OUT0001", false, 17);

    const { data, totalCount } = await list({ includeHistory: "true", custody: "true" });
    expect(totalCount).toBe(1);
    expect(data[0].vehicleNumber).toBe("IN0001");
    expect(data[0].crossings).toHaveLength(1);
  });

  it("still honours the search filter", async () => {
    await crossing("MH12AB1234", true, 9, { model_name: "Swift" });
    await crossing("KA05XY9999", true, 10, { model_name: "City" });

    const { totalCount } = await list({ includeHistory: "true", search: "swift" });
    expect(totalCount).toBe(1);
  });
});

describe("vehicle check-in/out history", () => {
  it("returns every crossing for one vehicle, newest first", async () => {
    await crossing("MH12AB1234", true, 9);
    await crossing("MH12AB1234", false, 17);
    await crossing("KA05XY9999", true, 10);

    const { data, totalCount } = await history("MH12AB1234");
    expect(totalCount).toBe(2);
    expect(data.map((r) => r.checkin)).toEqual([false, true]);
  });

  it("matches the plate case-insensitively", async () => {
    await crossing("mh12ab1234", true, 9);
    expect((await history("MH12AB1234")).totalCount).toBe(1);
  });

  // The whole reason the list returns a key rather than a plate.
  it("expands an unreadable-plate row to only its own event", async () => {
    await crossing("--", true, 9);
    await crossing("--", true, 10);

    const { data } = await list();
    const { totalCount } = await history(data[0].vehicleKey);
    expect(totalCount).toBe(1);
  });

  it("rejects a missing vehicleKey", async () => {
    const { req, res, next } = serviceCtx({ user_id: USER_ID, query: {} });
    await IncidentsService.getVehicleCheckInOutHistory(req, res, next);
    expect(res.statusCode).toBe(400);
  });
});


describe("vehicle arrival date view", () => {
  const range = { startDate: '2026-09-04', endDate: '2026-09-04', viewMode: 'arrivals', includeHistory: 'true' };
  it('separates new arrivals from carried custody and prior-day departures', async () => {
    await crossing('OLD', true, 9, { timeOfIncident: new Date('2026-09-02T09:00:00Z') });
    await crossing('DEPARTING', true, 9, { timeOfIncident: new Date('2026-09-02T09:00:00Z') });
    await crossing('DEPARTING', false, 10);
    await crossing('TODAY', true, 9);
    const arrivals = await list(range);
    expect(arrivals.totalCount).toBe(1);
    expect(arrivals.inCustodyCount).toBe(1);
    expect(arrivals.data[0].vehicleNumber).toBe('TODAY');
    expect((await list({ ...range, viewMode: 'custody' })).totalCount).toBe(3);
  });
  it('counts a returning vehicle once and limits its counts and history to the range', async () => {
    await crossing('REVISIT', true, 9, { timeOfIncident: new Date('2026-09-02T09:00:00Z') });
    await crossing('REVISIT', false, 9, { timeOfIncident: new Date('2026-09-02T12:00:00Z') });
    const firstToday = await crossing('REVISIT', true, 9);
    await crossing('REVISIT', false, 10);
    await crossing('REVISIT', true, 11);
    const result = await list(range);
    expect(result.totalCount).toBe(1);
    const row = result.data[0];
    expect(row.checkInCount).toBe(2);
    expect(row.checkOutCount).toBe(1);
    expect(row.totalEvents).toBe(3);
    expect(row.crossings).toHaveLength(3);
    expect(+new Date(row.timeOfIncident)).toBe(+firstToday.timeOfIncident);
    expect(row.custody).toBe(true);
  });
  it('keeps historical custody correct when a checkout happens after the range', async () => {
    await crossing('TODAY', true, 9);
    await crossing('TODAY', false, 9, { timeOfIncident: new Date('2026-09-05T12:00:00Z') });
    expect((await list({ ...range, custody: 'true' })).totalCount).toBe(1);
    expect((await list({ ...range, custody: 'false' })).totalCount).toBe(0);
  });
});

describe("manual vehicle checkout", () => {
  const checkout = async (vehicles, options = {}) => {
    const ctx = serviceCtx({ user_id: USER_ID, ...options, body: { vehicles, reason: 'Exit missed by camera', ...options.body } });
    await IncidentsService.manualVehicleCheckout(ctx.req, ctx.res, ctx.next);
    expect(ctx.next.calls).toEqual([]);
    return { ...ctx, result: payload(ctx.res)?.data };
  };
  const selection = row => ({ vehicleKey: row.vehicleKey, lastCheckInAt: row.lastCheckInAt });

  it("appends an audited departure without editing the original arrival", async () => {
    const arrival = await crossing('MH12AB1234', true, 9);
    const row = (await list()).data[0];
    const { result } = await checkout([selection(row)]);
    expect(result.results[0].status).toBe('checked-out');
    const returned = (await list({ includeHistory: 'true' })).data[0];
    expect(returned.custody).toBe(false);
    expect(returned.checkInCount).toBe(1);
    expect(returned.checkOutCount).toBe(1);
    expect(+new Date(returned.timeOfIncident)).toBe(+arrival.timeOfIncident);
    const manual = returned.crossings.find(event => event.manualCheckout?.by);
    expect(manual.manualCheckout).toMatchObject({ by: USER_ID, reason: 'Exit missed by camera' });
    expect(manual.Image).toBeNull();
    expect((await VehicleCheckInOutIncident.findById(arrival._id)).checkin).toBe(true);
  });

  it("shows a next-day manual checkout under Returned and disables checkout on the historical arrival", async () => {
    const arrivalDate = '2026-09-04';
    const departureDate = '2026-09-05';
    const historical = {
      startDate: arrivalDate, endDate: arrivalDate, viewMode: 'arrivals',
      includeCurrentCustody: 'true', includeHistory: 'true',
    };
    const arrival = await crossing('OVERNIGHT', true, 9);
    const [before] = (await list(historical)).data;
    expect(before).toMatchObject({ custody: true, currentCustody: true, canCheckout: true });

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-09-05T10:00:00Z'));
      const { result } = await checkout([selection(before)]);
      expect(result.results[0].status).toBe('checked-out');
    } finally {
      vi.useRealTimers();
    }

    const [priorDay] = (await list(historical)).data;
    expect(priorDay).toMatchObject({
      custody: true, currentCustody: false, canCheckout: false, checkInCount: 1, checkOutCount: 0,
    });
    expect((await list({ ...historical, viewMode: 'returns' })).data).toEqual([]);

    const departure = { ...historical, startDate: departureDate, endDate: departureDate };
    expect((await list(departure)).data).toEqual([]);
    const returned = await list({ ...departure, viewMode: 'returns' });
    expect(returned).toMatchObject({ totalCount: 1, inCustodyCount: 0 });
    expect(returned.data[0]).toMatchObject({
      vehicleKey: 'OVERNIGHT', checkin: true, timeOfIncident: arrival.timeOfIncident,
      custody: false, currentCustody: false, canCheckout: false, checkInCount: 0, checkOutCount: 1,
      crossings: [{ checkin: false, manualCheckout: { by: USER_ID, reason: 'Exit missed by camera' } }],
    });
    expect((await list({ viewMode: 'returns' })).data.map(row => row.vehicleKey)).toEqual(['OVERNIGHT']);
  });

  it("keeps a return in the selected day after re-entry and protects the newer visit from historical checkout", async () => {
    await crossing('REVISIT', true, 9);
    await crossing('REVISIT', false, 10, { timeOfIncident: new Date('2026-09-05T10:00:00Z') });
    await crossing('REVISIT', true, 11, { timeOfIncident: new Date('2026-09-05T11:00:00Z') });

    const day = { startDate: '2026-09-05', endDate: '2026-09-05' };
    const [returned] = (await list({ ...day, viewMode: 'returns' })).data;
    expect(returned).toMatchObject({ custody: true, checkInCount: 1, checkOutCount: 1 });
    expect((await list({ viewMode: 'returns' })).data).toEqual([]);

    const [previousVisit] = (await list({
      startDate: '2026-09-04', endDate: '2026-09-04', includeCurrentCustody: 'true',
    })).data;
    expect(previousVisit).toMatchObject({ custody: true, currentCustody: true, canCheckout: false });
  });

  it("checks current custody beyond camera filters while respecting channel authorization", async () => {
    const exitCamera = new mongoose.Types.ObjectId();
    await crossing('DIFFERENT-GATES', true, 9);
    await crossing('DIFFERENT-GATES', false, 10, { channelId: exitCamera });
    const query = { channelIds: String(CHANNEL_ID), includeCurrentCustody: 'true' };
    expect((await list(query)).data[0]).toMatchObject({ custody: true, currentCustody: false, canCheckout: false });
    const scoped = await list(query, { authorizedChannel: { channels: [CHANNEL_ID] } });
    expect(scoped.data[0]).toMatchObject({ custody: true, currentCustody: true, canCheckout: true });
  });

  it("rechecks all history, skipping returned and stale selections in a bulk request", async () => {
    await crossing('ACTIVE', true, 9);
    await crossing('RETURNED', true, 9);
    await crossing('STALE', true, 9);
    const rows = (await list()).data;
    await crossing('RETURNED', false, 10);
    await crossing('STALE', true, 11);
    const { result } = await checkout(rows.map(selection), { query: { startDate: '2026-09-04', endDate: '2026-09-04' } });
    expect(result.results.filter(item => item.status === 'checked-out')).toHaveLength(1);
    expect(result.results.filter(item => item.status === 'skipped')).toHaveLength(2);
    expect(byPlate((await list()).data, 'STALE').custody).toBe(true);
  });

  it("does not duplicate a manual departure on concurrent requests or retries", async () => {
    await crossing('ACTIVE', true, 9);
    const vehicles = (await list()).data.map(selection);
    await Promise.all([checkout(vehicles), checkout(vehicles)]);
    await checkout(vehicles);
    expect(await VehicleCheckInOutIncident.countDocuments({ manualCheckoutOf: { $exists: true } })).toBe(1);
    expect((await list()).data[0].checkOutCount).toBe(1);
  });

  it("a new arrival after manual checkout returns the vehicle to custody", async () => {
    await crossing('ACTIVE', true, 9);
    await checkout((await list()).data.map(selection));
    await crossing('ACTIVE', true, 10, { timeOfIncident: new Date(Date.now() + 10000) });
    expect((await list()).data[0].custody).toBe(true);
  });

  it("keeps an unreadable vehicle separate and includes its manual event in history", async () => {
    await crossing(null, true, 9);
    await crossing(null, true, 10);
    const row = (await list()).data[0];
    await checkout([selection(row)]);
    const rows = (await list()).data;
    expect(rows).toHaveLength(2);
    expect(rows.filter(item => item.custody)).toHaveLength(1);
    const events = await history(row.vehicleKey);
    expect(events.data).toHaveLength(2);
    expect(events.data.some(event => event.manualCheckout?.by === USER_ID)).toBe(true);
  });

  it("cannot check out another tenant's vehicle", async () => {
    await crossing('OTHER', true, 9, { userId: 'other-tenant' });
    const { result } = await checkout([{ vehicleKey: 'OTHER', lastCheckInAt: '2026-09-04T09:00:00Z' }]);
    expect(result.results[0].status).toBe('skipped');
    expect(await VehicleCheckInOutIncident.countDocuments({ checkin: false })).toBe(0);
  });

  it("denies members without edit permission or a camera authorization scope", async () => {
    await crossing('ACTIVE', true, 9);
    const vehicles = (await list()).data.map(selection);
    for (const options of [
      { memberId: 'member', authorizedChannel: { channels: [CHANNEL_ID] }, permissionConfig: [{ permissionConfig: { logs: { vehicleCheckInOutLogs: { edit: false } } } }] },
      { memberId: 'member', permissionConfig: [{ permissionConfig: { logs: { vehicleCheckInOutLogs: { edit: true } } } }] },
    ]) {
      const { res } = await checkout(vehicles, options);
      expect(res.statusCode).toBe(403);
    }
    expect(await VehicleCheckInOutIncident.countDocuments({ checkin: false })).toBe(0);
  });

  it("restricts editable members to their authorized cameras and records their identity", async () => {
    const otherChannel = new mongoose.Types.ObjectId();
    await crossing('ALLOWED', true, 9);
    await crossing('BLOCKED', true, 9, { channelId: otherChannel });
    const vehicles = (await list()).data.map(selection);
    const { result } = await checkout(vehicles, {
      memberId: 'member-123', user_email: 'member@example.com',
      authorizedChannel: { channels: [CHANNEL_ID] },
      permissionConfig: [{ permissionConfig: { logs: { vehicleCheckInOutLogs: { edit: true } } } }],
    });
    expect(result.results.find(item => item.vehicleKey === 'ALLOWED').status).toBe('checked-out');
    expect(result.results.find(item => item.vehicleKey === 'BLOCKED').status).toBe('skipped');
    const event = await VehicleCheckInOutIncident.findOne({ checkin: false });
    expect(event.manualCheckout.by).toBe('member-123');
    expect(event.manualCheckout.email).toBe('member@example.com');
  });

  it("rejects invalid or duplicated selections before writing", async () => {
    for (const vehicles of [[], [{ vehicleKey: 'A', lastCheckInAt: 'invalid' }], Array(101).fill({ vehicleKey: 'A', lastCheckInAt: new Date().toISOString() }), [{ vehicleKey: 'A', lastCheckInAt: new Date().toISOString() }, { vehicleKey: 'A', lastCheckInAt: new Date().toISOString() }]]) {
      const { res } = await checkout(vehicles);
      expect(res.statusCode).toBe(400);
    }
    expect(await VehicleCheckInOutIncident.countDocuments({})).toBe(0);
  });
});
