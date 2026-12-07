import { beforeAll, afterAll, beforeEach, afterEach, expect, it, vi } from 'vitest';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
import { payload, serviceCtx } from '../../helpers/service.js';

vi.mock('../../../socket.js', () => ({ sendPayloadToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../utils/database.js', () => ({ redis: { publish: vi.fn().mockResolvedValue(1) } }));
import Admin from '../../../core/v2/admin/admin.model.js';
import Allocation from '../../../core/v2/clientConfig/clientDetectionAllocation.model.js';
import Logs from '../../../core/v2/logsConfiguration/logsConfiguration.model.js';
import service from '../../../core/v2/logsConfiguration/logsConfiguration.service.js';
import { sendPayloadToUser } from '../../../socket.js';
import configService from '../../../core/v2/onpremSuperadmin/clientConfig/clientConfig.service.js';
import licenseService from '../../../core/v2/clientConfig/clientLicense.service.js';

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => { vi.stubEnv('NODE_ENV', 'onprem'); await clearCollections(); vi.mocked(sendPayloadToUser).mockClear(); });
afterEach(() => vi.unstubAllEnvs());

it('keeps a revoked detection hidden in GET, PATCH response, and the socket event', async () => {
  const admin = await Admin.create({ user_id: 'logs-event-client', login: 'logs-event-client', email: 'logs@example.test' });
  await Allocation.create({ adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: false, cameraAllocation: 0 });
  await Logs.create({ adminId: admin._id });
  expect((await service.resolveLogsForAdmin({ adminId: admin._id })).deskAbsenceLogs).toBe(false);

  // Saving an unrelated preference must not restore the disabled detection.
  const { req, res } = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id, body: { logs: { attendanceLogs: false } } });
  await service.updateLogsConfiguration(req, res);
  expect(payload(res).data.deskAbsenceLogs).toBe(false);
  expect(sendPayloadToUser).toHaveBeenCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: false }) }));
  // User preference remains independent of entitlement, so a later grant can
  // restore visibility without discarding the preference.
  expect((await Logs.findOne({ adminId: admin._id }).lean()).logs.deskAbsenceLogs).toBe(true);
});

it('preserves access for a granted detection in the response and event', async () => {
  const admin = await Admin.create({ user_id: 'granted-client', login: 'granted-client', email: 'granted@example.test' });
  await Allocation.create({ adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: true, cameraAllocation: 3 });
  const { req, res } = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id, body: { logs: { deskAbsenceLogs: true } } });
  await service.updateLogsConfiguration(req, res);
  expect(payload(res).data.deskAbsenceLogs).toBe(true);
  expect(sendPayloadToUser).toHaveBeenCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: true }) }));
});

it('broadcasts revoked access after a super admin allocation change', async () => {
  const admin = await Admin.create({ user_id: 'revoked-client', login: 'revoked-client', email: 'revoked@example.test' });
  await Allocation.create({ adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: false, cameraAllocation: 0 });
  await service.refreshAndBroadcastLogsConfig(String(admin._id));
  expect(sendPayloadToUser).toHaveBeenCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: false }) }));
});

it('opens and closes Movement History from the Person Movement detection toggle', async () => {
  const admin = await Admin.create({
    user_id: 'movement-toggle', login: 'movement-toggle', email: 'movement-toggle@example.test', purchasedCameras: 4,
  });
  const adminId = String(admin._id);
  await Logs.create({ adminId, logs: { movementLogs: true } });
  expect((await service.resolveLogsForAdmin({ adminId })).movementLogs).toBe(false);

  for (const enabled of [true, false]) {
    const change = serviceCtx({
      params: { adminId, settingType: 'personMovementSettings' },
      body: { enabled, cameraAllocation: enabled ? 3 : 0 },
    });
    await configService.updateDetectionAllocation(change.req, change.res);
    expect(payload(change.res).data.enabled).toBe(enabled);
    expect((await service.resolveLogsForAdmin({ adminId })).movementLogs).toBe(enabled);
    await service.refreshAndBroadcastLogsConfig(adminId);
    expect(sendPayloadToUser).toHaveBeenLastCalledWith(adminId, `logsConfiguration_${adminId}`,
      expect.objectContaining({ logs: expect.objectContaining({ movementLogs: enabled }) }));
  }
});

it('propagates an embedded detection revoke to the client license and logs without changing module grants', async () => {
  const moduleGrants = { solderLine: true, solderAlertLogs: false, operatorReports: true };
  const admin = await Admin.create({ user_id: 'toggle-client', login: 'toggle-client', email: 'toggle@example.test',
    purchasedCameras: 5000, moduleConfig: { solarLineQc: moduleGrants } });
  await Allocation.create({ adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: true, cameraAllocation: 1000 });
  expect((await service.resolveLogsForAdmin({ adminId: admin._id })).deskAbsenceLogs).toBe(true);
  const change = serviceCtx({ params: { adminId: String(admin._id), settingType: 'deskAbsenceSettings' }, body: { enabled: false, cameraAllocation: 0 } });
  await configService.updateDetectionAllocation(change.req, change.res);
  expect(payload(change.res).data).toMatchObject({ enabled: false, cameraAllocation: 0 });
  const read = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id });
  await licenseService.getLicense(read.req, read.res);
  expect(payload(read.res).data.allowedDetections).not.toContain('deskAbsenceSettings');
  await service.refreshAndBroadcastLogsConfig(String(admin._id));
  expect(sendPayloadToUser).toHaveBeenLastCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: false }) }));
  expect((await Admin.findById(admin._id).lean()).moduleConfig.solarLineQc).toMatchObject(moduleGrants);
});

it.each(['production', 'development'])('preserves the existing settings response and event in %s', async mode => {
  vi.stubEnv('NODE_ENV', mode);
  const admin = await Admin.create({ user_id: 'cloud-client', login: 'cloud-client', email: 'cloud@example.test' });
  await Allocation.create({ adminId: admin._id, settingType: 'deskAbsenceSettings', enabled: false, cameraAllocation: 0 });
  await Logs.create({ adminId: admin._id });
  const { req, res } = serviceCtx({ adminId: String(admin._id), user_id: admin.user_id, body: { logs: { attendanceLogs: false } } });
  await service.updateLogsConfiguration(req, res);
  // Cloud keeps its pre-existing preference-based PATCH contract. Its GET
  // entitlement filtering is separate and is deliberately unchanged here.
  expect(payload(res).data.deskAbsenceLogs).toBe(true);
  expect(sendPayloadToUser).toHaveBeenCalledWith(String(admin._id), `logsConfiguration_${admin._id}`,
    expect.objectContaining({ logs: expect.objectContaining({ deskAbsenceLogs: true }) }));
});
