import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";
import { payload, serviceCtx } from "../../helpers/service.js";
import MeasurementIncident from "../../../core/v2/measurementLogs/measurementLog.model.js";
import measurementLogs, { toRow } from "../../../core/v2/measurementLogs/measurementLog.service.js";

const adminId = "507f191e810c19729de860ea";
const otherAdminId = "507f191e810c19729de860eb";
const label = { length: 72, breadth: 42, height: 5 };
const now = "2026-12-10T12:00:00Z";
const record = (fields = {}) => ({
  adminId,
  status: "accepted",
  qrMetadata: label,
  dsProcessedAt: new Date(now),
  measuredData: { length: 72, breadth: 42, height: 5, confidence: 0.9 },
  ...fields,
});
const getPage = async (query) => {
  const { req, res } = serviceCtx({ adminId, query: { groupBy: "order", skip: "0", limit: "1", ...query } });
  await measurementLogs.list(req, res);
  expect(res.statusCode).toBe(200);
  return payload(res).data;
};

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(clearCollections);

describe("Measurement Logs order pages", () => {
  it("keeps repeat measurements together and counts groups separately from records", async () => {
    const first = await MeasurementIncident.create(record({
      qrMetadata: { ...label, sales_order: "A", ref_no: "001" },
      createdAt: new Date("2026-12-10T06:00:00Z"),
      dsProcessedAt: new Date("2026-12-10T14:00:00Z"),
    }));
    const repeat = await MeasurementIncident.create(record({
      qrMetadata: { ...label, sales_order: " A ", ref_no: "001" },
      createdAt: new Date("2026-12-10T07:00:00Z"),
      dsProcessedAt: new Date("2026-12-10T10:00:00Z"),
    }));
    const current = await MeasurementIncident.create(record({ qrMetadata: { ...label, order_item: "B" } }));
    await MeasurementIncident.create(record({ adminId: otherAdminId }));
    await MeasurementIncident.create(record({ dsProcessedAt: new Date("2026-12-01T12:00:00Z") }));

    const scope = { fromDate: "2026-12-10T00:00:00Z", toDate: "2026-12-10T23:59:59Z" };
    const firstPage = await getPage(scope);
    const secondPage = await getPage({ ...scope, skip: "1" });
    expect(firstPage).toMatchObject({ total: 3, totalGroups: 2, skip: 0, limit: 1 });
    expect(firstPage.rows.map(row => row.id)).toEqual([String(current._id)]);
    expect(secondPage.rows.map(row => row.id).sort()).toEqual([String(first._id), String(repeat._id)].sort());
    expect((await getPage({ ...scope, skip: "2" })).rows).toEqual([]);
    expect(await getPage({ ...scope, q: "not found" })).toMatchObject({ rows: [], total: 0, totalGroups: 0 });
    const legacyReport = await getPage({ ...scope, groupBy: undefined, all: "true" });
    expect(legacyReport.rows).toHaveLength(3);
    expect(legacyReport.totalGroups).toBeUndefined();
  });

  it("applies the same derived status as the existing row formatter before pagination", async () => {
    const fixtures = await MeasurementIncident.create([
      record(),
      record({ status: "pending", measuredData: { length: 72, confidence: 0.9 } }),
      record({ status: "rejected" }),
      record({ measuredData: { length: 182.88, width: 106.68, height: 12.7, confidence: 0.9 } }),
      record({ measuredData: { length: 1828.8, breadth: 1066.8, height: 127, confidence: 0.9 } }),
      record({ normalizedMeasuredData: { length: 74, breadth: 42, height: 5 }, status: "pending" }),
      record({ qrMetadata: {}, measuredData: { length: 72, breadth: 42, height: 5, confidence: 0.9 } }),
    ]);

    for (const status of ["pass", "mismatch", "qrerr"]) {
      const expected = fixtures.map(doc => toRow(doc, "Asia/Kolkata")).filter(row => row.status === status);
      const result = await getPage({ status, limit: "12" });
      expect(result.total).toBe(expected.length);
      expect(result.rows.map(row => row.id).sort()).toEqual(expected.map(row => row.id).sort());
    }
  });
});
