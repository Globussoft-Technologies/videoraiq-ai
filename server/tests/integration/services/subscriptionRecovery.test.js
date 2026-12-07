import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';

vi.mock('axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../../utils/adminEndpoints.js', () => ({ resolveAdminEndpoints: async () => ({
  detectionUrl: 'http://ds', attendanceUrl: 'http://attendance/face-auth',
}) }));
vi.mock('../../../core/v2/clientConfig/detectionLicense.service.js', () => ({ assertCanEnableDetection: async () => ({ ok: true }) }));
vi.mock('../../../utils/logger.js', () => ({ default: { error: vi.fn() } }));

import axios from 'axios';
import Admin from '../../../core/v1/admin/admin.model.js';
import Channel from '../../../core/v1/channels/channels.model.js';
import { CrowdDetectionSetting, MobilePhoneDetectionSetting } from '../../../core/v1/detectionSettings/detectionSettings.model.js';
import { pauseExpiredSubscription, recoverSubscription, queueSubscriptionRecovery, getSubscriptionRecoveryStatus } from '../../../services/subscriptionRecovery.js';
import { resolveDesiredDetectionState } from '../../../services/detectionSchedule.resolver.js';

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  axios.post.mockReset();
  axios.post.mockResolvedValue({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } });
});

it('persists expiry once, prevents schedule starts, and restores only the saved detector through a retry', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const crowd = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  const mobile = await MobilePhoneDetectionSetting.create({ userId: '42', name: 'mobile', enabled: true });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1',
    detections: { crowdDetectionSettings: { id: crowd._id, enabled: true, schedule: { mode: 'always' } },
      mobilePhoneDetectionSettings: { id: mobile._id, enabled: false } } });
  await pauseExpiredSubscription(owner._id);
  await pauseExpiredSubscription(owner._id);
  let stored = await Admin.findById(owner._id).lean();
  expect(stored.streamsStopped).toBe(true);
  expect(stored.subscriptionRecovery.pending).toEqual([{
    cameraId: String(camera._id), settingType: 'crowdDetectionSettings', settingId: String(crowd._id),
  }]);
  let paused = await Channel.findById(camera._id).lean();
  expect(paused.detections.crowdDetectionSettings.enabled).toBe(false);
  expect((await resolveDesiredDetectionState(paused, 'crowdDetectionSettings')).active).toBe(false);

  axios.post.mockImplementation(async url => {
    if (url.endsWith('/resume-all')) throw new Error('service unavailable');
    return { data: { success: true } };
  });
  await recoverSubscription(owner._id, '2099-01-01');
  stored = await Admin.findById(owner._id).lean();
  expect(stored.subscriptionRecovery.pending).toHaveLength(1);
  expect(stored.subscriptionRecoveryLock).toBeNull();

  axios.post.mockResolvedValue({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } });
  await recoverSubscription(owner._id); // Retry uses only previously confirmed active expiry.
  stored = await Admin.findById(owner._id).lean();
  expect(stored.streamsStopped).toBe(false);
  expect(stored.subscriptionRecovery).toBeUndefined();
  paused = await Channel.findById(camera._id).lean();
  expect(paused.subscriptionPaused).toBe(false);
  expect(paused.detections.crowdDetectionSettings.enabled).toBe(true);
  expect(paused.detections.mobilePhoneDetectionSettings.enabled).toBe(false);
  expect(await CrowdDetectionSetting.findById(crowd._id)).toBeTruthy();
  expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/resume-all')).every(([, body]) =>
    body.camera_id === String(camera._id) && body.detectors?.join() === 'crowdDetectionSettings')).toBe(true);
  axios.post.mockClear();
  await pauseExpiredSubscription(owner._id); // Older expired JWT after a renewed login.
  expect(axios.post).not.toHaveBeenCalled();
  expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(true);
});

it('restores legacy attendance with no linked detection settings document', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', checkType: 'checkin' });
  await pauseExpiredSubscription(owner._id);
  expect((await Admin.findById(owner._id)).subscriptionRecovery.pending).toHaveLength(1);
  await recoverSubscription(owner._id, '2099-01-01');
  expect((await Admin.findById(owner._id)).subscriptionRecovery).toBeUndefined();
  expect((await Channel.findById(camera._id)).toObject()).toMatchObject({ subscriptionPaused: false, control: 1, checkType: 'checkin' });
  const starts = axios.post.mock.calls.filter(([url]) => url.endsWith('/resume-all'));
  expect(starts).toHaveLength(1);
  expect(starts[0][0]).toBe('http://attendance/face-auth/api/v1/cameras/resume-all');
  expect(starts[0][1]).toEqual({ admin_id: String(owner._id), camera_id: String(camera._id) });
});

it('does not create a pause snapshot or contact stream services on a normal active login', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  await queueSubscriptionRecovery(owner._id, '2099-01-01');
  const stored = await Admin.findById(owner._id).lean();
  expect(stored.subscriptionRecovery).toBeUndefined();
  expect(stored.streamsStopped).toBe(false);
  expect(axios.post).not.toHaveBeenCalled();
});

it('migrates an account paused by the old code and restores only its saved enabled detector', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test', streamsStopped: true });
  const setting = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', detections: { crowdDetectionSettings: { id: setting._id, enabled: true } } });
  await queueSubscriptionRecovery(owner._id, '2099-01-01');
  await vi.waitFor(async () => expect((await Admin.findById(owner._id)).streamsStopped).toBe(false));
  expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(true);
  expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/resume-all')).map(([, body]) => body)).toEqual([
    { admin_id: String(owner._id), camera_id: String(camera._id), detectors: ['crowdDetectionSettings'] },
  ]);
});

it('retains a verified renewal arriving while the expiry worker is still stopping streams', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const setting = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', detections: { crowdDetectionSettings: { id: setting._id, enabled: true } } });
  let finishStops;
  const stopping = new Promise(resolve => { finishStops = resolve; });
  axios.post.mockImplementation(url => url.endsWith('/stop-all') ? stopping :
    Promise.resolve({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } }));
  const pausing = pauseExpiredSubscription(owner._id);
  await vi.waitFor(() => expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/stop-all'))).toHaveLength(2));
  await queueSubscriptionRecovery(owner._id, '2099-01-01');
  finishStops({ data: { success: true, status: 'ok', failed: [] } });
  await pausing;
  const stored = await Admin.findById(owner._id).lean();
  expect(stored.subscriptionVerifiedUntil).toEqual(new Date('2099-01-01'));
  await recoverSubscription(owner._id, stored.subscriptionVerifiedUntil);
  expect((await Admin.findById(owner._id)).subscriptionRecovery).toBeUndefined();
  expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(true);
});

it('preserves manual bulk-pause intent instead of restarting its pending detector', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const setting = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', detectionBulkPaused: true,
    detections: { crowdDetectionSettings: { id: setting._id, enabled: true } } });
  await pauseExpiredSubscription(owner._id);
  axios.post.mockClear();
  await recoverSubscription(owner._id, '2099-01-01');
  expect((await Channel.findById(camera._id)).detectionBulkPaused).toBe(true);
  expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(false);
  expect((await Admin.findById(owner._id)).subscriptionRecovery.pending).toHaveLength(1);
  expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/resume-all'))).toHaveLength(0);
});

it('defers automatic recovery while another detection control action holds the shared lease', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test',
    subscriptionRecovery: { capturedAt: new Date(), expiresAt: new Date('2099-01-01'), pending: [] },
    detectionControlLock: { token: 'manual-action', kind: 'bulk-pause', expiresAt: new Date(Date.now() + 60000) } });
  await recoverSubscription(owner._id);
  expect(axios.post).not.toHaveBeenCalled();
  expect((await Admin.findById(owner._id)).detectionControlLock.token).toBe('manual-action');
  expect((await Admin.findById(owner._id)).subscriptionRecovery).toBeDefined();
});

it('never clears a newer control lease or marks a detector enabled after losing ownership', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const setting = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', detections: { crowdDetectionSettings: { id: setting._id, enabled: true } } });
  await pauseExpiredSubscription(owner._id);
  let finishResume;
  const pendingResponse = new Promise(resolve => { finishResume = resolve; });
  axios.post.mockClear();
  axios.post.mockImplementation(url => url.endsWith('/resume-all') ? pendingResponse :
    Promise.resolve({ data: { success: true } }));
  const recovery = recoverSubscription(owner._id, '2099-01-01');
  await vi.waitFor(() => expect(axios.post.mock.calls.some(([url]) => url.endsWith('/resume-all'))).toBe(true));
  await Admin.updateOne({ _id: owner._id }, { $set: { detectionControlLock: {
    token: 'newer-action', kind: 'bulk-pause', expiresAt: new Date(Date.now() + 60000),
  } } });
  finishResume({ data: { status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } });
  await recovery;
  expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(false);
  const stored = await Admin.findById(owner._id);
  expect(stored.detectionControlLock.token).toBe('newer-action');
  expect(stored.subscriptionRecovery.pending).toHaveLength(1);
});

it('persists DS partial-failure details for the correct account and clears them on successful retry', async () => {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const other = await Admin.create({ user_id: '43', login: 'other', email: 'other@example.test' });
  const setting = await CrowdDetectionSetting.create({ userId: '42', name: 'crowd', enabled: true });
  await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true, customName: 'Entrance',
    streamingPath: '/Streaming/Channels/101', localChannelId: '1', detections: { crowdDetectionSettings: { id: setting._id, enabled: true } } });
  await pauseExpiredSubscription(owner._id);
  axios.post.mockImplementation(async url => ({ data: url.endsWith('/resume-all')
    ? { status: 'partial', resumed: [], failed: [{ error: 'GPU memory capacity exceeded' }], skipped: [] }
    : { success: true } }));
  await recoverSubscription(owner._id, '2099-01-01');
  const status = async (adminId, extra = {}) => {
    const res = { json: vi.fn() };
    await getSubscriptionRecoveryStatus({ verified: { userData: { adminId, ...extra } } }, res);
    return res.json.mock.calls[0][0];
  };
  const result = await status(owner._id);
  expect(result.pending).toBe(true);
  expect(result.errors).toEqual([expect.objectContaining({ cameraName: 'Entrance', message: 'GPU memory capacity exceeded' })]);
  expect((await status(other._id)).errors).toEqual([]);
  expect((await status(owner._id, { memberId: 'member' })).errors).toEqual([]);
  await recoverSubscription(owner._id, '2099-01-01');
  expect((await status(owner._id)).errors[0].id).toBe(result.errors[0].id);
  axios.post.mockResolvedValue({ data: { success: true, status: 'ok', resumed: ['pipeline'], failed: [], skipped: [] } });
  await recoverSubscription(owner._id);
  expect(await status(owner._id)).toEqual({ success: true, pending: false, errors: [] });
});
