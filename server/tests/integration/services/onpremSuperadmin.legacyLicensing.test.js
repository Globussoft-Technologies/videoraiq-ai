import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from 'vitest';

// Reproduce deployed on-prem configs that predate embedded Super Admin:
// camera quotas are disabled, but the embedded detection switches must work.
process.env.NODE_CONFIG = JSON.stringify({ ...JSON.parse(process.env.NODE_CONFIG || '{}'), LICENSING_ENABLED: false });
vi.mock('../../../socket.js', () => ({ sendPayloadToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../utils/database.js', () => ({ redis: { publish: vi.fn().mockResolvedValue(1) } }));
const { connectMongo, disconnectMongo, clearCollections } = await import('../dbSetup.js');
const { default: Admin } = await import('../../../core/v2/admin/admin.model.js');
const { default: Allocation } = await import('../../../core/v2/clientConfig/clientDetectionAllocation.model.js');
const { getAllowedDetectionTypes, assertDetectionLicensed, assertCanEnableDetection, isLicensingEnforced } = await import('../../../core/v2/clientConfig/detectionLicense.service.js');
const { default: logsService } = await import('../../../core/v2/logsConfiguration/logsConfiguration.service.js');
const { sendPayloadToUser } = await import('../../../socket.js');
const { DETECTION_TYPES } = await import('../../../constants/detectionTypes.js');
let admin;
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  vi.stubEnv('NODE_ENV', 'onprem'); vi.stubEnv('ONPREM_SUPERADMIN_PIN', '083729');
  await clearCollections(); vi.mocked(sendPayloadToUser).mockClear();
  admin = await Admin.create({ user_id: 'legacy-onprem', login: 'legacy-onprem', email: 'legacy@example.test', purchasedCameras: 0 });
  await Allocation.create([
    { adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: false, cameraAllocation: 0 },
    { adminId: admin._id, settingType: 'countPersonsSettings', enabled: true, cameraAllocation: 5 },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

it('uses saved detection grants in embedded on-prem even when legacy camera licensing is off', async () => {
  expect(isLicensingEnforced()).toBe(false);
  const allowed = await getAllowedDetectionTypes({ adminId: admin._id });
  expect(allowed.has('deskAbsenceSettings')).toBe(false);
  expect(allowed.has('countPersonsSettings')).toBe(true);
  expect((await logsService.resolveLogsForAdmin({ adminId: admin._id })).deskAbsenceLogs).toBe(false);
  await logsService.refreshAndBroadcastLogsConfig(String(admin._id));
  expect(sendPayloadToUser).toHaveBeenCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: false, personCountLogs: true }) }));
});

it('rejects a revoked detection while leaving legacy camera quotas off for granted detections', async () => {
  const tenant = { adminId: admin._id, userId: admin.user_id };
  expect((await assertDetectionLicensed({ ...tenant, settingType: 'deskAbsenceSettings' })).ok).toBe(false);
  expect((await assertCanEnableDetection({ ...tenant, settingType: 'deskAbsenceSettings' })).ok).toBe(false);
  expect((await assertCanEnableDetection({ ...tenant, settingType: 'countPersonsSettings' })).ok).toBe(true);
});

it.each(['production', 'development'])('preserves the existing unrestricted config behavior in %s', async mode => {
  vi.stubEnv('NODE_ENV', mode);
  expect(await getAllowedDetectionTypes({ adminId: admin._id })).toEqual(new Set(Object.keys(DETECTION_TYPES)));
  expect((await assertCanEnableDetection({ adminId: admin._id, settingType: 'deskAbsenceSettings' })).ok).toBe(true);
});

it('preserves legacy on-prem behavior when embedded super admin is disabled', async () => {
  vi.stubEnv('ONPREM_SUPERADMIN_PIN', '');
  expect(await getAllowedDetectionTypes({ adminId: admin._id })).toEqual(new Set(Object.keys(DETECTION_TYPES)));
});
