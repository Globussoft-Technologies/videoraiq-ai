import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";
import { payload, serviceCtx } from "../../helpers/service.js";


vi.mock('../../../core/v2/jobs/utils/deletionQueue.js', () => ({ deletionQueue: { add: vi.fn() } }));
vi.mock('../../../core/v2/jobs/jobs.service.js', () => ({ default: {} }));
vi.mock("../../../socket.js", () => ({
  sendPayloadToUser: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../core/v2/alerts/alert.events.js", () => ({
  triggerAlertOnIncident: vi.fn().mockResolvedValue(undefined),
}));

const { default: IncidentsService } = await import(
  "../../../core/v2/incidents/incidents.service.js"
);
const { default: DetectionSettingsService } = await import(
  "../../../core/v2/detectionSettings/detectionSettings.service.js"
);
const { default: DashboardService } = await import("../../../core/v2/dashboard/dashboard.service.js");
const { default: Admin } = await import("../../../core/v2/admin/admin.model.js");
const { default: DetectionAllocation } = await import(
  "../../../core/v2/clientConfig/clientDetectionAllocation.model.js"
);
const { default: NVR } = await import("../../../core/v2/NVR/nvr.model.js");
const { default: Channel } = await import("../../../core/v2/channels/channels.model.js");
const settingsModels = await import(
  "../../../core/v2/detectionSettings/detectionSettings.model.js"
);
const incidentModels = await import("../../../core/v2/incidents/incidents.model.js");
const { buildIncidentTelegramMessage, buildIncidentWhatsAppMessage } = await import(
  "../../../messagingService/message.helper.js"
);
const { industrialDetectionTemplate } = await import(
  "../../../mailService/IncidentsMailTemplates/mail.incidentsTemplate.js"
);

const CASES = [
  {
    settingType: 'machineOpsDetectionSettings', incidentType: 'machineOpsDetection',
    SettingModel: settingsModels.MachineOpsDetectionSetting, IncidentModel: incidentModels.MachineOpsDetectionIncident,
    logMethod: 'getMachineOpsDetectionLogs',
    incidentFields: { eventId: 'machine-off-1', machineId: 'laser-cutter-1', machineName: 'Laser Cutter 1', machineState: 'OFF' },
  },
  {
    settingType: "genderAgeDetectionSettings", incidentType: "genderAgeDetection",
    SettingModel: settingsModels.GenderAgeDetectionSetting, IncidentModel: incidentModels.GenderAgeDetectionIncident,
    logMethod: "getGenderAgeDetectionLogs",
    incidentFields: { targetGender: "Female", zoneIdx: 0, violatorCount: 1, violatingTrackIds: [101], details: [
      { track_id: 101, bbox: [120, 80, 260, 420], gender: "Female", confidence: 0.884, age: 27 },
    ] },
  },
  {
    settingType: "emotionDetectionSettings",
    incidentType: "emotionDetection",
    SettingModel: settingsModels.EmotionDetectionSetting,
    IncidentModel: incidentModels.EmotionDetectionIncident,
    logMethod: "getEmotionDetectionLogs",
    incidentFields: { emotionGroup: "negative", emotion: "Sadness", confidence: 0.908, durationSec: 5, trackId: "track-1", identity: "Asha Rao", employeeId: "EMP-1023", model: "emotion_b0", zoneName: "Lobby" },
  },
  {
    settingType: "workingAtHeightDetectionSettings",
    incidentType: "workingAtHeightDetection",
    SettingModel: settingsModels.WorkingAtHeightDetectionSetting,
    IncidentModel: incidentModels.WorkingAtHeightDetectionIncident,
    logMethod: "getWorkingAtHeightDetectionLogs",
  },
  {
    settingType: "oilLeakageDetectionSettings",
    incidentType: "oilLeakageDetection",
    SettingModel: settingsModels.OilLeakageDetectionSetting,
    IncidentModel: incidentModels.OilLeakageDetectionIncident,
    logMethod: "getOilLeakageDetectionLogs",
  },
  {
    settingType: "equipmentOilLeakageDetectionSettings",
    incidentType: "equipmentOilLeakageDetection",
    SettingModel: settingsModels.EquipmentOilLeakageDetectionSetting,
    IncidentModel: incidentModels.EquipmentOilLeakageDetectionIncident,
    logMethod: "getEquipmentOilLeakageDetectionLogs",
  },
  {
    settingType: "vehicleFuelOilLeakageDetectionSettings",
    incidentType: "vehicleFuelOilLeakageDetection",
    SettingModel: settingsModels.VehicleFuelOilLeakageDetectionSetting,
    IncidentModel: incidentModels.VehicleFuelOilLeakageDetectionIncident,
    logMethod: "getVehicleFuelOilLeakageDetectionLogs",
  },
  {
    settingType: "gunnyBagsMaterialsWrongLocationDetectionSettings",
    incidentType: "gunnyBagsMaterialsWrongLocationDetection",
    SettingModel: settingsModels.GunnyBagsMaterialsWrongLocationDetectionSetting,
    IncidentModel: incidentModels.GunnyBagsMaterialsWrongLocationDetectionIncident,
    logMethod: "getGunnyBagsMaterialsWrongLocationDetectionLogs",
  },
  {
    settingType: "sandDustWasteScrapDisposalDetectionSettings",
    incidentType: "sandDustWasteScrapDisposalDetection",
    SettingModel: settingsModels.SandDustWasteScrapDisposalDetectionSetting,
    IncidentModel: incidentModels.SandDustWasteScrapDisposalDetectionIncident,
    logMethod: "getSandDustWasteScrapDisposalDetectionLogs",
  },
  {
    settingType: "unauthorizedAnimalEntryDetectionSettings",
    incidentType: "unauthorizedAnimalEntryDetection",
    SettingModel: settingsModels.UnauthorizedAnimalEntryDetectionSetting,
    IncidentModel: incidentModels.UnauthorizedAnimalEntryDetectionIncident,
    logMethod: "getUnauthorizedAnimalEntryDetectionLogs",
  },
  {
    settingType: "spillsDirtyMessyAreasDetectionSettings",
    incidentType: "spillsDirtyMessyAreasDetection",
    SettingModel: settingsModels.SpillsDirtyMessyAreasDetectionSetting,
    IncidentModel: incidentModels.SpillsDirtyMessyAreasDetectionIncident,
    logMethod: "getSpillsDirtyMessyAreasDetectionLogs",
  },
  {
    settingType: "loadingUnloadingStockCountingSettings",
    incidentType: "loadingUnloadingStockCountingDetection",
    SettingModel: settingsModels.LoadingUnloadingStockCountingSetting,
    IncidentModel: incidentModels.LoadingUnloadingStockCountingIncident,
    logMethod: "getLoadingUnloadingStockCountingLogs",
    incidentFields: {
      schemaVersion: "1.0",
      eventId: "stock-event-1",
      vehicleSessionId: "stock-session-1",
      vehicleNumber: "MH12AB1234",
      direction: "loading",
      lineCrossingDirection: "entry",
      boxType: "brown",
      boxCount: 5,
      countMethod: "configured_bundle_size",
      classificationStatus: "classified",
      classificationConfidence: 0.93,
      defaultCountApplied: false,
      truckPresent: true,
    },
  },
  {
    settingType: "boxPackingDetectionSettings",
    incidentType: "boxPackingDetection",
    SettingModel: settingsModels.BoxPackingDetectionSetting,
    IncidentModel: incidentModels.BoxPackingDetectionIncident,
    // No dedicated logs page; shows in the Incident Center.
    // Shape DS sends when a box is accepted.
    incidentFields: {
      boxId: "W1-0014",
      completedBy: "W1 bottom-left",
      zones: {
        "W1 bottom-left": { box_number: 14, time_taken: 110 },
        "W2 top-right": { box_number: 11, time_taken: 170 },
      },
      severity: "info",
      triggerNotification: false,
      endTimeSource: "CONFIRMED",
      detectedVia: "idle",
      confirmationReason: "The filled container has been removed from the workstation.",
    },
  },
];

let admin;

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  admin = await Admin.create({
    user_id: "industrial-user",
    login: "industrial-user",
    email: "industrial@test.com",
  });
});

it('configures Cash Movement zones, records their roles, and filters incidents and logs', async () => {
  const settingType = 'cashMovementSettings';
  const auth = { adminId: admin._id, user_id: admin.user_id };
  await DetectionAllocation.create({ adminId: admin._id, settingType, enabled: true, cameraAllocation: 5 });
  const nvr = await NVR.create({ userId: admin.user_id, nvrName: 'Counter NVR', brand: 'hikvision', domain: 'http://cash.test', location: 'store', localNvrId: 'cash' });
  const channel = await Channel.create({ userId: admin.user_id, nvrId: nvr._id, localChannelId: '1', name: 'Counter Camera', streamingPath: '/Streaming/Channels/101', isAdded: true });
  const schedule = { startTime: '09:00 AM', endTime: '06:00 PM', telegramChatIds: ['123'] };
  const recipientId = new mongoose.Types.ObjectId();
  const zones = [
    { name: 'Counter top', zone_role: 'counter', whatsappRecipientIds: [recipientId], ...schedule },
    { name: 'Cash Drawer', zone_role: 'cash_drawer' },
  ];
  const createSetting = async (zone_configs) => {
    const ctx = serviceCtx({ ...auth, body: {
      settingType, channelId: [String(channel._id)], NVRId: String(nvr._id), name: 'Cash Movement', enabled: true,
      settings: { zone_configs, referencePoints: { [channel._id]: [[[10, 10], [30, 10], [30, 30]], [[40, 40], [50, 40], [50, 50]]] } },
    } });
    await DetectionSettingsService.createDetectionSettings(ctx.req, ctx.res, ctx.next);
    return ctx.res;
  };
  expect((await createSetting([{ ...zones[0], zone_role: 'invalid' }, zones[1]])).statusCode).toBe(400);
  expect((await createSetting([zones[0]])).statusCode).toBe(400);
  expect((await createSetting(zones)).statusCode).toBe(201);
  const setting = await settingsModels.CashMovementSetting.findOne({ userId: admin.user_id }).lean();
  expect(setting.settings).toMatchObject({ zone_configs: zones, report_uncertain: false, counting_min_sec: 3, trigger_notification: true });
  const partial = serviceCtx({ ...auth, params: { id: String(setting._id) }, body: { settings: { zone_configs: [zones[0]] } } });
  await DetectionSettingsService.updateDetectionSettings(partial.req, partial.res, partial.next);
  expect(partial.res.statusCode).toBe(400);

  for (const zone of zones) {
    const incident = serviceCtx({ ...auth, body: {
      adminId: String(admin._id), nvrId: String(nvr._id), cameraId: String(channel._id), incidentType: 'cashMovement',
      zoneName: zone.name, incidentName: 'Cash received from customer', description: 'Cash received from customer.',
      timeOfIncident: '2026-12-02T05:48:41Z', severity: 'moderate', Image: 'https://media.test/cash.jpg',
      activityType: 'received_from_customer', verification: 'confirmed', personCount: 2, durationSec: 3,
      ConfidenceScoreInPercentage: 82.0, playbackStart: '2026-12-02T05:48:36Z', playbackEnd: '2026-12-02T05:48:49Z', triggerNotification: false,
    } });
    await IncidentsService.createIncidents(incident.req, incident.res, incident.next);
    expect(incident.res.statusCode).toBe(200);
    expect(payload(incident.res).data.Incident).toMatchObject({
      zone: zone.name, zoneRole: zone.zone_role, verification: 'confirmed', personCount: 2, durationSec: 3,
      ConfidenceScoreInPercentage: 82, playbackStart: new Date(incident.req.body.playbackStart), playbackEnd: new Date(incident.req.body.playbackEnd),
    });
  }

  const body = { incidentTypeFilter: ['cashMovement'], zoneRole: 'cash_drawer' };
  const incidents = serviceCtx({ ...auth, body });
  await IncidentsService.getAllIncidents(incidents.req, incidents.res, incidents.next);
  expect(payload(incidents.res)).toMatchObject({ totalCount: 1, data: [expect.objectContaining({ zoneRole: 'cash_drawer' })] });

  const stats = serviceCtx({ ...auth, body });
  await DashboardService.headerStats(stats.req, stats.res, stats.next);
  expect(payload(stats.res).data.totalAlerts).toBe(1);

  const logs = serviceCtx({ ...auth, query: { zoneRole: 'counter' } });
  await IncidentsService.getCashMovementLogs(logs.req, logs.res, logs.next);
  expect(payload(logs.res).data).toMatchObject({ totalCount: 1, data: [expect.objectContaining({ zoneRole: 'counter' })] });
});

it("persists Steel Stack zone limits and alert delivery through partial settings updates", async () => {
  const settingType = "loadingUnloadingStockCountingSettings";
  const Model = settingsModels.LoadingUnloadingStockCountingSetting;
  await DetectionAllocation.create({ adminId: admin._id, settingType, enabled: true, cameraAllocation: 10 });
  const setting = await Model.create({ userId: admin.user_id, name: "Stock zones", enabled: true, settings: {} });
  const update = async (settings) => {
    const ctx = serviceCtx({
      user_id: admin.user_id, adminId: admin._id, params: { id: String(setting._id) }, body: { settings },
    });
    await DetectionSettingsService.updateDetectionSettings(ctx.req, ctx.res, ctx.next);
    return ctx.res;
  };
  const recipientId = new mongoose.Types.ObjectId();
  const zone = { name: "North yard", stack_limit: 0, whatsappRecipientIds: [recipientId], telegramChatIds: ["123"], startTime: "09:00 AM", endTime: "06:00 PM" };

  expect(payload(await update({ settingMode: "steelStackSettings", zone_configs: [zone] })).status).toBe("success");
  expect(payload(await update({ levelOfImportance: "high" })).status).toBe("success");
  for (const limit of [undefined, -1, 2.5, "3"]) {
    expect((await update({ zone_configs: [{ ...zone, stack_limit: limit }] })).statusCode).toBe(400);
  }

  const updated = await Model.findById(setting._id).lean();
  expect(updated.settings.settingMode).toBe("steelStackOverloadSettings");
  expect(updated.settings.levelOfImportance).toBe("high");
  expect(updated.settings.zone_configs[0]).toMatchObject(zone);
  expect(updated.settings.zone_configs[0].activity_mode).toBeUndefined();
});

it("records a Steel Stack Overload payload and keeps its fields in stock logs", async () => {
  const mode = "steelStackOverloadSettings";
  const setting = await settingsModels.LoadingUnloadingStockCountingSetting.create({
    userId: admin.user_id, name: "Steel Stack", enabled: true,
    settings: { settingMode: mode, zone_configs: [{ name: "Stack A", stack_limit: 7 }] },
  });
  const nvr = await NVR.create({
    userId: admin.user_id, nvrName: "Stock NVR", brand: "hikvision", domain: "http://stock-nvr.test", location: "factory", localNvrId: "steel-stack-nvr",
  });
  const channel = await Channel.create({
    userId: admin.user_id, nvrId: nvr._id, localChannelId: "1", name: "Stack Camera", streamingPath: "/Streaming/Channels/101", isAdded: true,
    detections: { loadingUnloadingStockCountingSettings: { id: setting._id, enabled: true } },
  });
  const fields = { incidentMode: mode, incidentName: "Steel Stack Overload", zone: "Stack A", stackLimit: 7, overloadStatus: "overloaded" };
  const body = {
    ...fields, incidentType: "loadingUnloadingStockCountingDetection", schemaVersion: "1.0",
    timeOfIncident: "2026-11-27T11:15:00Z", Image: "https://media.test/steel-stack.jpg", severity: "high",
    description: "Stack A has more than 7 bundles (limit 7).", cameraId: String(channel._id), channelId: String(channel._id),
    nvrId: String(nvr._id), adminId: String(admin._id), eventId: "9f1c2e7a4b3d4f6a8e0b1c2d3e4f5a6b", triggerNotification: true,
  };
  const post = async (input) => {
    const ctx = serviceCtx({ adminId: admin._id, user_id: admin.user_id, body: input });
    await IncidentsService.createIncidents(ctx.req, ctx.res, ctx.next);
    return ctx.res;
  };
  expect((await post({ ...body, stackLimit: 7.5 })).statusCode).toBe(400);
  expect((await post({ ...body, nvrId: String(new mongoose.Types.ObjectId()) })).statusCode).toBe(400);
  const created = await post(body);
  expect(created.statusCode).toBe(200);
  expect(payload(created).data.Incident).toMatchObject({ ...fields, timeOfIncident: new Date(body.timeOfIncident), description: body.description, triggerNotification: true });
  expect(payload(await post({ ...body })).data.duplicate).toBe(true);
  expect(await incidentModels.LoadingUnloadingStockCountingIncident.countDocuments({ eventId: body.eventId })).toBe(1);

  const logs = serviceCtx({ adminId: admin._id, user_id: admin.user_id });
  await IncidentsService.getLoadingUnloadingStockCountingLogs(logs.req, logs.res, logs.next);
  expect(payload(logs.res).data.data[0]).toMatchObject({
    ...fields, events: [expect.objectContaining({ incidentMode: mode, stackLimit: 7, overloadStatus: "overloaded" })],
  });
});

it("filters stock incidents, counts and grouped logs by mode", async () => {
  const stockType = "loadingUnloadingStockCountingDetection";
  const rollerMode = "rollerLoadingUnloadingSettings";
  const steelMode = "steelStackOverloadSettings";
  const StockIncident = incidentModels.LoadingUnloadingStockCountingIncident;
  const stock = {
    userId: admin.user_id,
    nvrId: new mongoose.Types.ObjectId(),
    channelId: new mongoose.Types.ObjectId(),
    incidentName: "Stock event",
    timeOfIncident: new Date("2026-11-27T11:15:00Z"),
    Image: "https://media.test/stock.jpg",
    severity: "high",
  };
  const movement = { vehicleNumber: "MH12AB1234", direction: "loading" };
  const [, , , legacySteel] = await StockIncident.create([
    { ...stock, ...movement, eventId: "roller", incidentMode: rollerMode, boxCount: 2 },
    { ...stock, ...movement, eventId: "no-mode", boxCount: 3 },
    { ...stock, eventId: "steel", incidentMode: steelMode },
    { ...stock, eventId: "legacy-steel", incidentMode: steelMode },
  ]);
  await StockIncident.collection.updateOne({ _id: legacySteel._id }, { $set: { incidentMode: "steelStackSettings" } });

  for (const [incidentMode, eventIds] of [
    [steelMode, ["legacy-steel", "steel"]],
    [rollerMode, ["roller"]],
    [undefined, ["legacy-steel", "no-mode", "roller", "steel"]],
  ]) {
    const auth = { adminId: admin._id, user_id: admin.user_id };
    const body = { incidentTypeFilter: [stockType], incidentMode };
    const list = serviceCtx({ ...auth, body });
    await IncidentsService.getAllIncidents(list.req, list.res, list.next);
    expect(list.res.statusCode).toBe(200);
    expect(payload(list.res)).toMatchObject({ totalCount: eventIds.length, counts: { severity: { high: eventIds.length } } });
    expect(payload(list.res).data.map((item) => item.eventId).sort()).toEqual(eventIds);

    const stats = serviceCtx({ ...auth, body });
    await DashboardService.headerStats(stats.req, stats.res, stats.next);
    expect(stats.res.statusCode).toBe(200);
    expect(payload(stats.res).data.totalAlerts).toBe(eventIds.length);

    const logs = serviceCtx({ ...auth, query: { incidentMode } });
    await IncidentsService.getLoadingUnloadingStockCountingLogs(logs.req, logs.res, logs.next);
    expect(logs.res.statusCode).toBe(200);
    const { data, totalCount } = payload(logs.res).data;
    expect(totalCount).toBe(incidentMode ? eventIds.length : 3);
    expect(data.flatMap((group) => group.events.map((event) => event.eventId)).sort()).toEqual(eventIds);
    if (incidentMode === rollerMode) expect(data[0]).toMatchObject({ eventCount: 1, loadedBoxCount: 2 });
  }
});

describe("stock-counting vehicle aggregation", () => {
  it("groups events by normalized vehicle number and sums box counts", async () => {
    const nvr = await NVR.create({
      userId: admin.user_id,
      nvrName: "Stock NVR",
      brand: "hikvision",
      domain: "http://stock-nvr.test",
      location: "loading bay",
      localNvrId: "stock-aggregate-nvr",
    });
    const channel = await Channel.create({
      userId: admin.user_id,
      nvrId: nvr._id,
      localChannelId: "1",
      name: "Stock Camera",
      streamingPath: "/Streaming/Channels/101",
      isAdded: true,
    });

    const common = {
      nvrId: nvr._id,
      channelId: channel._id,
      userId: admin.user_id,
      incidentName: "Stock Movement Detected",
      zone: "Loading/Unloading Bay",
      severity: "moderate",
      boxType: "brown",
      classificationStatus: "classified",
      truckPresent: true,
    };
    await incidentModels.LoadingUnloadingStockCountingIncident.create([
      {
        ...common,
        timeOfIncident: new Date("2026-09-30T10:15:42Z"),
        eventId: "event-1",
        vehicleSessionId: "session-1",
        vehicleNumber: "mh12ab1234",
        direction: "loading",
        boxCount: 5,
        brownCount: 4,
        whiteCount: 1,
        otherCount: 0,
        Image: "/incidents/stock/event-1.jpg",
        classificationConfidence: 0.93,
      },
      {
        ...common,
        timeOfIncident: new Date("2026-09-30T10:20:42Z"),
        eventId: "event-2",
        vehicleSessionId: "session-1",
        vehicleNumber: " MH12AB1234 ",
        direction: "unloading",
        boxCount: 3,
        brownCount: 2,
        whiteCount: 1,
        otherCount: 0,
        Image: "/incidents/stock/event-2.jpg",
        classificationConfidence: 0.89,
      },
      {
        ...common,
        timeOfIncident: new Date("2026-09-30T10:25:42Z"),
        eventId: "event-3",
        vehicleSessionId: "session-2",
        vehicleNumber: "KA01CD5678",
        direction: "loading",
        boxCount: 2,
        Image: "/incidents/stock/event-3.jpg",
        classificationConfidence: 0.95,
      },
    ]);

    const logsContext = serviceCtx({
      user_id: admin.user_id,
      adminId: admin._id,
      query: {
        skip: "0",
        limit: "10",
        startDate: "2026-09-30",
        endDate: "2026-09-30",
      },
    });
    await IncidentsService.getLoadingUnloadingStockCountingLogs(
      logsContext.req,
      logsContext.res,
      logsContext.next,
    );

    expect(logsContext.res.statusCode).toBe(200);
    const result = payload(logsContext.res).data;
    expect(result.totalCount).toBe(2);
    const vehicle = result.data.find((row) => row.vehicleNumber === "MH12AB1234");
    expect(vehicle).toMatchObject({
      direction: "both",
      boxCount: 8,
      count: 8,
      loadedBoxCount: 5,
      unloadedBoxCount: 3,
      eventCount: 2,
      sessionCount: 1,
      Image: "/incidents/stock/event-2.jpg",
      brownCount: 6,
      whiteCount: 2,
      otherCount: 0,
      colourCounted: true,
    });
    // event-3 predates the colour split, so its row falls back to boxTypes.
    expect(result.data.find((row) => row.vehicleNumber === "KA01CD5678").colourCounted).toBe(false);
    expect(vehicle.events).toHaveLength(2);
    expect(vehicle.events).toEqual([
      expect.objectContaining({
        eventId: "event-2",
        direction: "unloading",
        boxCount: 3,
        brownCount: 2,
        whiteCount: 1,
        Image: "/incidents/stock/event-2.jpg",
      }),
      expect.objectContaining({
        eventId: "event-1",
        direction: "loading",
        boxCount: 5,
        Image: "/incidents/stock/event-1.jpg",
      }),
    ]);
    const filteredContext = serviceCtx({
      user_id: admin.user_id,
      adminId: admin._id,
      query: {
        skip: "0",
        limit: "10",
        startDate: "2026-09-30",
        endDate: "2026-09-30",
        vehicleNumber: "mh12ab1234",
      },
    });
    await IncidentsService.getLoadingUnloadingStockCountingLogs(
      filteredContext.req,
      filteredContext.res,
      filteredContext.next,
    );
    const filteredResult = payload(filteredContext.res).data;
    expect(filteredResult.totalCount).toBe(1);
    expect(filteredResult.data[0]).toMatchObject({
      vehicleNumber: "MH12AB1234",
      boxCount: 8,
    });
  });
  it("groups UNKNOWN1, UNKNOWN2... like plates, including after a PATCH, but keeps bare UNKNOWN apart", async () => {
    const nvr = await NVR.create({
      userId: admin.user_id,
      nvrName: "Stock NVR",
      brand: "hikvision",
      domain: "http://stock-nvr.test",
      location: "loading bay",
      localNvrId: "stock-unknown-nvr",
    });
    const channel = await Channel.create({
      userId: admin.user_id,
      nvrId: nvr._id,
      localChannelId: "1",
      name: "Stock Camera",
      streamingPath: "/Streaming/Channels/101",
      isAdded: true,
    });
    const common = {
      nvrId: nvr._id,
      channelId: channel._id,
      userId: admin.user_id,
      incidentName: "Stock Movement Detected",
      direction: "loading",
      boxType: "brown",
    };
    const [renamed] = await incidentModels.LoadingUnloadingStockCountingIncident.create([
      { ...common, timeOfIncident: new Date("2026-09-30T11:00:00Z"), eventId: "u-1", vehicleNumber: "UNKNOWN", boxCount: 2 },
      { ...common, timeOfIncident: new Date("2026-09-30T11:05:00Z"), eventId: "u-2", vehicleNumber: "UNKNOWN3", boxCount: 3 },
      { ...common, timeOfIncident: new Date("2026-09-30T11:10:00Z"), eventId: "u-3", vehicleNumber: "UNKNOWN", boxCount: 1 },
      { ...common, timeOfIncident: new Date("2026-09-30T11:15:00Z"), eventId: "u-4", vehicleNumber: "", boxCount: 4 },
    ]);

    // DS later recognises the first truck as its UNKNOWN3 and PATCHes it.
    const edit = serviceCtx({
      user_id: admin.user_id,
      adminId: admin._id,
      params: { id: String(renamed._id) },
      body: { vehicleNumber: "UNKNOWN3" },
    });
    await IncidentsService.editIncidentDetails(edit.req, edit.res, edit.next);
    expect(edit.res.statusCode).toBe(200);
    const stored = await incidentModels.LoadingUnloadingStockCountingIncident.findById(renamed._id).lean();
    expect(stored.vehicleNumber).toBe("UNKNOWN3");

    const logsContext = serviceCtx({
      user_id: admin.user_id,
      adminId: admin._id,
      query: { skip: "0", limit: "10", startDate: "2026-09-30", endDate: "2026-09-30" },
    });
    await IncidentsService.getLoadingUnloadingStockCountingLogs(
      logsContext.req,
      logsContext.res,
      logsContext.next,
    );
    const result = payload(logsContext.res).data;

    // Both UNKNOWN3 events land in one row, like a real plate.
    const unknown3 = result.data.filter((row) => row.vehicleNumber === "UNKNOWN3");
    expect(unknown3).toHaveLength(1);
    expect(unknown3[0]).toMatchObject({ boxCount: 5, eventCount: 2 });
    // Bare UNKNOWN and a blank plate are still unreadable: one row each, shown blank.
    expect(result.data.filter((row) => row.vehicleNumber === "")).toHaveLength(2);
    expect(result.totalCount).toBe(3);
  });
});

describe("v2 industrial detection incidents and logs", () => {
  it.each(CASES)(
    "creates and lists $incidentType",
    async ({ settingType, incidentType, SettingModel, IncidentModel, logMethod, incidentFields = {} }) => {
      const nvr = await NVR.create({
        userId: admin.user_id,
        nvrName: "Industrial NVR",
        brand: "hikvision",
        domain: "http://industrial-nvr.test",
        location: "factory",
        localNvrId: `${incidentType}-nvr`,
      });
      const channel = await Channel.create({
        userId: admin.user_id,
        nvrId: nvr._id,
        localChannelId: "1",
        name: "Industrial Camera",
        streamingPath: "/Streaming/Channels/101",
        isAdded: true,
      });
      await DetectionAllocation.create({
        adminId: admin._id,
        settingType,
        enabled: true,
        cameraAllocation: 10,
      });
      const settingsContext = serviceCtx({
        user_id: admin.user_id,
        adminId: admin._id,
        body: {
          name: `${incidentType} setting`,
          settingType,
          enabled: true,
          alerts: [],
          NVRId: nvr._id.toString(),
          channelId: [channel._id.toString()],
          settings: {
            levelOfImportance: "high",
            metricType: "gauge",
            ...(settingType === "emotionDetectionSettings" ? {
              referencePoints: { [channel._id.toString()]: [
                [[0, 0], [100, 0], [100, 100], [0, 100]],
                [[200, 0], [300, 0], [300, 100], [200, 100]],
              ] },
              zone_configs: [{ name: "Lobby", emotion_alert_groups: ["negative"] }, { name: "Reception", emotion_alert_groups: ["positive", "neutral", "negative", "surprise"] }],
            } : {}),
            ...(settingType === "genderAgeDetectionSettings" ? {
              referencePoints: { [channel._id.toString()]: [
                [[120, 80], [900, 80], [900, 700], [120, 700]],
                [[950, 80], [1850, 80], [1850, 700], [950, 700]],
              ] },
              zone_configs: [{ name: " Reception ", target_gender: "Female" }, { name: " Shop Floor ", target_gender: "Male" }],
            } : {}),
            ...(settingType === 'machineOpsDetectionSettings' ? { machines: [{ machine_id: 'laser-cutter-1', name: 'Laser Cutter 1',
              machine_zone: [[0, 0], [0.5, 0], [0.5, 1]], indicator_zone: [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]],
            }] } : {}),
            ...(settingType === "loadingUnloadingStockCountingSettings" ? {
              mode: "loading", settingMode: "rollerLoadingUnloadingSettings",
            } : {}),
          },
        },
      });
      await DetectionSettingsService.createDetectionSettings(
        settingsContext.req,
        settingsContext.res,
        settingsContext.next,
      );
      expect(settingsContext.res.statusCode).toBe(201);
      expect(await SettingModel.countDocuments({ settingType })).toBe(1);
      if (settingType === "genderAgeDetectionSettings") {
        const setting = await SettingModel.findOne({ settingType }).lean();
        expect(setting.settings.zone_configs.map(zone => zone.target_gender)).toEqual(["Female", "Male"]);
        expect(setting.settings.zone_configs.map(zone => zone.name)).toEqual(["Reception", "Shop Floor"]);
        expect(setting.settings.gender_confidence_threshold).toBe(0.6);
        const edit = serviceCtx({
          user_id: admin.user_id, adminId: admin._id, params: { id: String(setting._id) },
          body: { settings: { zone_configs: [
            { name: " Updated Reception ", target_gender: "Female" },
            { name: " Shop Floor ", target_gender: "Male" },
          ] } },
        });
        await DetectionSettingsService.updateDetectionSettings(edit.req, edit.res, edit.next);
        expect(payload(edit.res).status).toBe("success");
        const updated = await SettingModel.findById(setting._id).lean();
        expect(updated.settings.zone_configs.map(zone => zone.name)).toEqual(["Updated Reception", "Shop Floor"]);
      }
      if (settingType === "emotionDetectionSettings") {
        const setting = await SettingModel.findOne({ settingType });
        expect(setting.settings.zone_configs.map(zone => zone.name)).toEqual(["Lobby", "Reception"]);
        expect(setting.settings.zone_configs.map(zone => [...zone.emotion_alert_groups])).toEqual([
          ["negative"], ["positive", "neutral", "negative", "surprise"],
        ]);
        const edit = serviceCtx({
          user_id: admin.user_id, adminId: admin._id, params: { id: String(setting._id) },
          body: { settings: { zone_configs: [
            { name: "Lobby", emotion_alert_groups: ["positive", "neutral", "negative", "surprise"] },
            { name: "Reception", emotion_alert_groups: ["surprise"] },
          ] } },
        });
        await DetectionSettingsService.updateDetectionSettings(edit.req, edit.res, edit.next);
        expect(payload(edit.res).status).toBe("success");
        const updated = await SettingModel.findById(setting._id).lean();
        expect(updated.settings.zone_configs.map(zone => zone.emotion_alert_groups)).toEqual([
          ["positive", "neutral", "negative", "surprise"], ["surprise"],
        ]);
        expect(setting.settings.referencePoints[channel._id.toString()]).toHaveLength(2);
        const populated = await Channel.findById(channel._id).populate('detections.emotionDetectionSettings.id');
        expect(populated.detections.emotionDetectionSettings.id.settingType).toBe('emotionDetectionSettings');
      }

      const incidentTime = "2026-09-21T12:30:45Z";
      const createContext = serviceCtx({
        user_id: admin.user_id,
        adminId: admin._id,
        body: {
          incidentType,
          timeOfIncident: incidentTime,
          description: `${incidentType} detected`,
          incidentName: `${incidentType} Detected`,
          cameraId: channel._id.toString(),
          nvrId: nvr._id.toString(),
          channelId: channel._id.toString(),
          Image: "https://nas.example.com/incidents/industrial.jpg",
          zone: "Factory Floor",
          type: "gauge",
          severity: "high",
          alertThreshold: 400,
          triggerNotification: true,
          adminId: admin._id.toString(),
          count: 1,
          ...incidentFields,
        },
      });

      await IncidentsService.createIncidents(
        createContext.req,
        createContext.res,
        createContext.next,
      );

      expect(createContext.res.statusCode).toBe(200);
      expect(payload(createContext.res).status).toBe("success");
      const saved = await IncidentModel.findOne({ incidentType });
      expect(saved.timeOfIncident.toISOString()).toBe("2026-09-21T12:30:45.000Z");
      if (!["genderAgeDetection", "machineOpsDetection"].includes(incidentType)) expect(saved.alertThreshold).toBe(400);
      if (["emotionDetection", "genderAgeDetection", "machineOpsDetection"].includes(incidentType)) expect(saved.toObject()).toMatchObject(incidentFields);
      if (incidentType === "boxPackingDetection") {
        const box = saved.toObject();
        expect(box).toMatchObject({
          boxId: "W1-0014",
          completedBy: "W1 bottom-left",
          severity: "info",
          endTimeSource: "CONFIRMED",
          detectedVia: "idle",
          zones: [
            { zone: "W1 bottom-left", boxNumber: 14, timeTakenSec: 110 },
            { zone: "W2 top-right", boxNumber: 11, timeTakenSec: 170 },
          ],
        });
        expect(buildIncidentWhatsAppMessage(box)).toContain("*W2 top-right:* Box 11, 170s");
        expect(buildIncidentTelegramMessage(box)).toContain("*Box ID:* W1\\-0014");
        const html = industrialDetectionTemplate(box, {}, {}, "UTC");
        expect(html).toContain("Box Packing Details");
        expect(html).toContain("Severity: Info");
      }
      if (settingType === "loadingUnloadingStockCountingSettings") {
        const savedSetting = await SettingModel.findOne({ settingType });
        expect(savedSetting.settings.mode).toBe("loading");
        expect(savedSetting.settings.settingMode).toBe("rollerLoadingUnloadingSettings");
        const clearMode = serviceCtx({
          user_id: admin.user_id, adminId: admin._id, params: { id: String(savedSetting._id) },
          body: { settings: { settingMode: null } },
        });
        await DetectionSettingsService.updateDetectionSettings(clearMode.req, clearMode.res, clearMode.next);
        expect(payload(clearMode.res).status).toBe("success");
        expect((await SettingModel.findById(savedSetting._id).lean()).settings.settingMode).toBeUndefined();

        const retryContext = serviceCtx({
          user_id: admin.user_id,
          adminId: admin._id,
          body: { ...createContext.req.body },
        });
        await IncidentsService.createIncidents(
          retryContext.req,
          retryContext.res,
          retryContext.next,
        );
        expect(payload(retryContext.res).data.duplicate).toBe(true);
        expect(await IncidentModel.countDocuments({ incidentType })).toBe(1);
      }

      if (!logMethod) return;
      const logsContext = serviceCtx({
        user_id: admin.user_id,
        adminId: admin._id,
        query: { skip: "0", limit: "10" },
      });
      await IncidentsService[logMethod](
        logsContext.req,
        logsContext.res,
        logsContext.next,
      );

      expect(logsContext.res.statusCode).toBe(200);
      expect(payload(logsContext.res).data.totalCount).toBe(1);
      expect(payload(logsContext.res).data.data[0].incidentType).toBe(incidentType);
      if (incidentType === "emotionDetection") {
        for (const field of ['timeOfIncident', 'incidentName', 'Image']) {
          const body = { ...createContext.req.body };
          delete body[field];
          const invalid = serviceCtx({ body });
          await IncidentsService.createIncidents(invalid.req, invalid.res, invalid.next);
          expect(invalid.res.statusCode).toBe(400);
        }
        expect(await IncidentModel.countDocuments({ incidentType })).toBe(1);
        expect(payload(logsContext.res).data.data[0]).toMatchObject({
          ...incidentFields, nvrData: { nvrName: "Industrial NVR" }, channelData: { name: "Industrial Camera" },
        });
        const search = serviceCtx({ user_id: admin.user_id, adminId: admin._id, query: { search: "Sadness" } });
        await IncidentsService.getEmotionDetectionLogs(search.req, search.res, search.next);
        expect(payload(search.res).data.totalCount).toBe(1);
        const missing = serviceCtx({ user_id: admin.user_id, adminId: admin._id, query: { search: "Happiness" } });
        await IncidentsService.getEmotionDetectionLogs(missing.req, missing.res, missing.next);
        expect(payload(missing.res).data.totalCount).toBe(0);
        const denied = serviceCtx({
          user_id: admin.user_id, adminId: admin._id, memberId: "member",
          permissionConfig: [{ permissionConfig: { logs: { emotionLogs: { view: false }, global: { view: true } } } }],
        });
        await IncidentsService.getEmotionDetectionLogs(denied.req, denied.res, denied.next);
        expect(denied.res.statusCode).toBe(403);

        await IncidentModel.create([
          { ...createContext.req.body, userId: admin.user_id, emotion: 'Happiness' },
          { ...createContext.req.body, userId: admin.user_id, emotion: 'Anger' },
          { ...createContext.req.body, userId: 'another-tenant', emotion: 'Disgust' },
        ]);
        const selected = serviceCtx({
          user_id: admin.user_id, adminId: admin._id,
          query: { emotions: 'Sadness,Happiness', nvrIds: String(nvr._id), channelIds: String(channel._id), limit: '1' },
        });
        await IncidentsService.getEmotionDetectionLogs(selected.req, selected.res, selected.next);
        expect(payload(selected.res).data.totalCount).toBe(2);
        expect(payload(selected.res).data.data).toHaveLength(1);
        expect(payload(selected.res).data.emotionOptions).toEqual(['Anger', 'Happiness', 'Sadness']);
        // Export requests use the same filters with a larger page size.
        selected.req.query.limit = '10000';
        await IncidentsService.getEmotionDetectionLogs(selected.req, selected.res, selected.next);
        expect(payload(selected.res).data.data.map(row => row.emotion).sort()).toEqual(['Happiness', 'Sadness']);
        const noCameraAccess = serviceCtx({
          user_id: admin.user_id, adminId: admin._id, authorizedChannel: { channels: [] }, query: {},
        });
        await IncidentsService.getEmotionDetectionLogs(noCameraAccess.req, noCameraAccess.res, noCameraAccess.next);
        expect(payload(noCameraAccess.res).data.emotionOptions).toEqual([]);
        expect(payload(noCameraAccess.res).data.totalCount).toBe(0);
      }
    },
  );
});

describe("desk solar shoulder absence incidents", () => {
  it("opens one incident per absence and closes it when DS reposts the eventId", async () => {
    const nvr = await NVR.create({
      userId: admin.user_id,
      nvrName: "Solder NVR",
      brand: "hikvision",
      domain: "http://solder-nvr.test",
      location: "solder line",
      localNvrId: "desk-solar-nvr",
    });
    const channel = await Channel.create({
      userId: admin.user_id,
      nvrId: nvr._id,
      localChannelId: "1",
      name: "Overhead Camera",
      streamingPath: "/Streaming/Channels/101",
      isAdded: true,
    });
    await DetectionAllocation.create({
      adminId: admin._id,
      settingType: "deskSolarShoulderDetectionSettings",
      enabled: true,
      cameraAllocation: 10,
    });
    const settingsContext = serviceCtx({
      user_id: admin.user_id,
      adminId: admin._id,
      body: {
        name: "Solder line desks",
        settingType: "deskSolarShoulderDetectionSettings",
        enabled: true,
        alerts: [],
        NVRId: nvr._id.toString(),
        channelId: [channel._id.toString()],
        settings: {
          levelOfImportance: "moderate",
          zone_configs: [{ name: "Workstation 1", capacity: 1, threshold_sec: 20 }],
        },
      },
    });
    await DetectionSettingsService.createDetectionSettings(
      settingsContext.req,
      settingsContext.res,
      settingsContext.next,
    );
    expect(settingsContext.res.statusCode).toBe(201);

    const post = async (body) => {
      const ctx = serviceCtx({
        user_id: admin.user_id,
        adminId: admin._id,
        body: {
          incidentType: "deskSolarShoulderDetection",
          incidentName: "Desk Empty",
          cameraId: channel._id.toString(),
          nvrId: nvr._id.toString(),
          channelId: channel._id.toString(),
          severity: "moderate",
          adminId: admin._id.toString(),
          eventId: "absence-1",
          ...body,
        },
      });
      await IncidentsService.createIncidents(ctx.req, ctx.res, ctx.next);
      return ctx.res;
    };

    // Opening event: desk empty past threshold_sec.
    const opened = await post({
      timeOfIncident: "2026-10-07T06:10:00Z",
      zoneName: "Workstation 1",
      personCount: 0,
      capacity: 1,
      thresholdSec: 20,
      durationSec: 20,
      Image: "https://nas.example.com/incidents/desk.jpg",
    });
    expect(payload(opened)).toMatchObject({ status: "success" });
    const open = await incidentModels.DeskSolarShoulderDetectionIncident.findOne({ eventId: "absence-1" });
    expect(open).toMatchObject({ zone: "Workstation 1", capacity: 1, thresholdSec: 20, returnedAt: null });

    // Operator back: same eventId closes it instead of adding a second alert.
    const closed = await post({ returnedAt: "2026-10-07T06:12:14Z", durationSec: 134 });
    expect(payload(closed).data.duplicate).toBe(true);
    const docs = await incidentModels.DeskSolarShoulderDetectionIncident.find({ eventId: "absence-1" });
    expect(docs).toHaveLength(1);
    expect(docs[0].returnedAt.toISOString()).toBe("2026-10-07T06:12:14.000Z");
    expect(docs[0].durationSec).toBe(134);

    // DS's per-panel payload: a complete panel is only a throughput sample…
    const panel = (panelId, rightDone) => ({
      eventId: undefined,
      incidentName: "Solar panel processing",
      panelId,
      timeOfIncident: "2026-10-07T06:20:00Z",
      Image: "https://nas.example.com/incidents/panel.jpg",
      zones: {
        worker_zone_left: { presence_time: 14.3, shoulderings_done: 3 },
        worker_zone_right: { presence_time: 12.8, shoulderings_done: rightDone },
      },
    });
    const complete = await post(panel("PNL-0374", 3));
    expect(payload(complete).data).toMatchObject({ panelId: "PNL-0374", missedJoints: 0 });
    expect(await incidentModels.DeskSolarShoulderDetectionIncident.countDocuments({ eventType: "panel" })).toBe(0);

    // …a panel with a joint left undone also becomes an incident (and alerts),
    // and DS retrying the same post doesn't raise a second one.
    await post(panel("PNL-0375", 2));
    const retry = await post(panel("PNL-0375", 2));
    expect(payload(retry).data.duplicate).toBe(true);
    const panels = await incidentModels.DeskSolarShoulderDetectionIncident.find({ eventType: "panel" }).lean();
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ panelId: "PNL-0375", missedJoints: 1 });
    expect(panels[0].zones).toEqual([
      { zone: "worker_zone_left", presenceSec: 14.3, done: 3 },
      { zone: "worker_zone_right", presenceSec: 12.8, done: 2 },
    ]);
  });
});
