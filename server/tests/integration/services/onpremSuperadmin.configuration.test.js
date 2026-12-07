import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
import { payload, serviceCtx } from '../../helpers/service.js';
vi.mock('../../../utils/database.js', () => ({ redis: { publish: vi.fn().mockResolvedValue(1) } }));
import Admin from '../../../core/v2/admin/admin.model.js';
import Allocation from '../../../core/v2/clientConfig/clientDetectionAllocation.model.js';
import Catalog from '../../../core/v2/detectionCatalog/detectionCatalog.model.js';
import configService from '../../../core/v2/onpremSuperadmin/clientConfig/clientConfig.service.js';
import clientService from '../../../core/v2/onpremSuperadmin/client/client.service.js';
import { redis } from '../../../utils/database.js';
import clientLicenseService from '../../../core/v2/clientConfig/clientLicense.service.js';

const PPE = 'personalProtectiveEquipmentSettings';
let admin;
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  vi.restoreAllMocks();
  await clearCollections();
  vi.mocked(redis.publish).mockClear();
  vi.mocked(redis.publish).mockResolvedValue(1);
  admin = await Admin.create({ user_id: 'onprem-account', login: 'local', email: 'local@example.test', purchasedCameras: 5 });
});

describe('embedded super admin uses core data and update events', () => {
  it.each(['production', 'development'])('does not add on-prem feature flags to the %s license response', async mode => {
    vi.stubEnv('NODE_ENV', mode);
    try {
      const { req, res } = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id });
      await clientLicenseService.getLicense(req, res);
      expect(payload(res).data).not.toHaveProperty('onpremSuperadminEnabled');
    } finally { vi.unstubAllEnvs(); }
  });

  it('identifies the embedded on-prem feature in the license response', async () => {
    vi.stubEnv('NODE_ENV', 'onprem');
    vi.stubEnv('ONPREM_SUPERADMIN_PIN', '083729');
    try {
      const { req, res } = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id });
      await clientLicenseService.getLicense(req, res);
      expect(payload(res).data.onpremSuperadminEnabled).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });

  it('lists local accounts without making billing or super admin HTTP requests', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network must not be used'));
    const { req, res } = serviceCtx({ query: {} });
    await clientService.listAdmins(req, res);
    expect(payload(res).data.admins).toContainEqual(expect.objectContaining({
      adminId: admin._id, email: 'local@example.test', status: 'active', plan: 'On-prem',
    }));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('persists explicit zero camera entitlement and publishes the normal core update', async () => {
    const { req, res } = serviceCtx({ params: { adminId: String(admin._id) }, body: { purchasedCameras: 0 } });
    await configService.updatePurchasedCameras(req, res);
    expect(payload(res).status).toBe('success');
    expect(await Admin.findById(admin._id).lean()).toMatchObject({ purchasedCameras: 0, planCamerasGranted: true });
    expect(redis.publish).toHaveBeenCalledWith('purchasedCameras:update', expect.stringContaining('"purchasedCameras":0'));
  });
  it('allocates detection cameras in the collection read by the core license service', async () => {
    await Catalog.create({ settingType: PPE, name: 'PPE' });
    const { req, res } = serviceCtx({ params: { adminId: String(admin._id), settingType: PPE }, body: { cameraAllocation: 3, enabled: true } });
    await configService.updateDetectionAllocation(req, res);
    expect(payload(res).status).toBe('success');
    expect(await Allocation.findOne({ adminId: admin._id, settingType: PPE }).lean()).toMatchObject({ cameraAllocation: 3, enabled: true });
    expect(redis.publish).toHaveBeenCalledWith('detectionAllocation:update', expect.any(String));
  });
  it('rejects allocations above the purchased allowance', async () => {
    const { req, res } = serviceCtx({ params: { adminId: String(admin._id), settingType: PPE }, body: { cameraAllocation: 6, enabled: true } });
    await configService.updateDetectionAllocation(req, res);
    expect(payload(res).message).toContain('exceeds purchased cameras');
    expect(await Allocation.countDocuments()).toBe(0);
  });
  it('updates module access on the same core admin record', async () => {
    const { req, res } = serviceCtx({ params: { adminId: String(admin._id), moduleKey: 'solarLineQc' }, body: {
      permissions: { solderLine: true, solderAlertLogs: false, operatorReports: true },
    } });
    await configService.updateModuleConfig(req, res);
    expect(payload(res).status).toBe('success');
    expect((await Admin.findById(admin._id).lean()).moduleConfig.solarLineQc).toMatchObject({ solderLine: true, solderAlertLogs: false, operatorReports: true });
    expect(redis.publish).toHaveBeenCalledWith('moduleConfig:update', expect.any(String));
  });

  it('can turn off Movement History independently of the detection allocation', async () => {
    const type = 'personMovementSettings';
    const anonymousType = 'personTrackingNoFaceAuthSettings';
    await Allocation.create({ adminId: admin._id, settingType: anonymousType, cameraAllocation: 3, enabled: true });
    const allocation = serviceCtx({ params: { adminId: String(admin._id), settingType: type }, body: { cameraAllocation: 2, enabled: true } });
    await configService.updateDetectionAllocation(allocation.req, allocation.res);
    expect(payload(allocation.res).status).toBe('success');
    const config = serviceCtx({ params: { adminId: String(admin._id) } });
    await configService.getConfig(config.req, config.res);
    expect(payload(config.res).data.detections.find(row => row.settingType === anonymousType))
      .toMatchObject({ allocationManagedBy: type, cameraAllocation: 2, enabled: true });
    const update = serviceCtx({ params: { adminId: String(admin._id), moduleKey: 'movementTracking' }, body: {
      permissions: { movementHistory: false },
    } });
    await configService.updateModuleConfig(update.req, update.res);
    expect(payload(update.res).status).toBe('success');
    expect((await Admin.findById(admin._id).lean()).moduleConfig.movementTracking.movementHistory).toBe(false);
    expect(await Allocation.findOne({ adminId: admin._id, settingType: type }).lean()).toMatchObject({ enabled: true });
  });
});
