import { createHash } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import axios from 'axios';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
import { serviceCtx, payload } from '../../helpers/service.js';

vi.mock('../../../utils/database.js', () => ({ redis: {} }));
vi.mock('../../../utils/stopStreams.js', () => ({ stopAllStreams: vi.fn() }));
vi.mock('axios', () => ({ default: { post: vi.fn(async () => ({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } })) } }));
vi.mock('../../../services/amemberSubscriptionAccess.js', () => ({ loadAmemberSubscriptions: vi.fn() }));
vi.mock('../../../services/python.service.js', () => ({ default: {
  stopNewDetection: vi.fn(), getCameraActiveLogics: vi.fn(), handleDetectionStartStop: vi.fn(),
} }));
vi.mock('../../../core/v2/clientConfig/detectionLicense.service.js', () => ({
  assertCanEnableDetection: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../../core/v2/Auth/auth.service.js', () => ({ default: {
  _getBypassUser: vi.fn(), fetchUserDataByName: vi.fn(),
} }));

const { bulkDetectionControl, consumeResetApproval, verifyResetPassword, getBulkDetectionState } = await import('../../../services/detectionBulkControl.js');
const { resolveDesiredDetectionState } = await import('../../../services/detectionSchedule.resolver.js');
const { expireSubscription, activateSubscription, runSubscriptionExpirySweep } = await import('../../../services/subscriptionExpiry.js');
const { loadAmemberSubscriptions } = await import('../../../services/amemberSubscriptionAccess.js');
const { default: Admin } = await import('../../../core/v1/admin/admin.model.js');
const { default: Channel } = await import('../../../core/v1/channels/channels.model.js');
const { MobilePhoneDetectionSetting, CrowdDetectionSetting, DetectionSetting } = await import('../../../core/v2/detectionSettings/detectionSettings.model.js');
const { default: python } = await import('../../../services/python.service.js');
const { default: auth } = await import('../../../core/v2/Auth/auth.service.js');
let owner, setting;
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  vi.resetAllMocks();
  axios.post.mockResolvedValue({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } });
  const { assertCanEnableDetection } = await import('../../../core/v2/clientConfig/detectionLicense.service.js');
  assertCanEnableDetection.mockResolvedValue({ ok: true });
  python.stopNewDetection.mockResolvedValue({ success: true });
  python.getCameraActiveLogics.mockResolvedValue(['mobilePhoneDetectionSettings']);
  python.handleDetectionStartStop.mockResolvedValue({ success: true });
  owner = await Admin.create({ user_id: 'bulk-owner', email: 'bulk@test.test', login: 'bulk-owner' });
  setting = await MobilePhoneDetectionSetting.create({ userId: owner.user_id,
    settingType: 'mobilePhoneDetectionSettings', name: 'Saved zone', enabled: true, settings: {
      referencePoints: { camera: [[1, 2], [3, 4], [5, 6]] },
    } });
  await Channel.create([true, false].map(isAdded => ({
    userId: owner.user_id, nvrId: new mongoose.Types.ObjectId(), isAdded,
    detections: { mobilePhoneDetectionSettings: { id: setting._id, enabled: true },
      faceAuthenticationSettings: { id: new mongoose.Types.ObjectId(), enabled: true } },
  })));
  setting.settings.referencePoints = Object.fromEntries((await Channel.find({ userId: owner.user_id }).setOptions({ includeInactive: true })).map(camera => [String(camera._id), [[1, 2], [3, 4], [5, 6]]]));
  setting.markModified('settings');
  await setting.save();
  await Channel.create({ userId: 'other', nvrId: new mongoose.Types.ObjectId(), isAdded: true,
    detections: { mobilePhoneDetectionSettings: { id: setting._id, enabled: true } } });
});
const ctx = body => serviceCtx({ adminId: owner._id, user_id: owner.user_id, body });
const cameras = () => Channel.find({ userId: owner.user_id }).setOptions({ includeInactive: true });
async function control(action) {
  const c = ctx({ action, confirm: true });
  await bulkDetectionControl(c.req, c.res);
  expect(c.res.statusCode).toBe(202);
  const jobId = payload(c.res).data.job.id;
  await vi.waitFor(async () => {
    const admin = await Admin.findById(owner._id);
    expect(admin.detectionBulkJob.id).toBe(jobId);
    expect(admin.detectionBulkJob.status).not.toBe('running');
    expect(admin.detectionControlLock?.token).toBeUndefined();
    c.res.job = admin.detectionBulkJob;
  }, { timeout: 25000, interval: 25 });
  return c.res;
}

describe('bulk detection pause and resume', () => {
  it('recovers saved crowd detection after remote expiry and retains manual bulk controls', async () => {
    owner.user_id = '42';
    owner.subscriptionSnapshot = { expiresAt: new Date('2099-01-01'), source: 'amember_login' };
    await owner.save();
    const crowd = await CrowdDetectionSetting.create({ userId: '42', name: 'Saved crowd zone', enabled: true, settings: {} });
    const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true, checkType: 'checkin',
      detections: { crowdDetectionSettings: { id: crowd._id, enabled: true },
        faceAuthenticationSettings: { id: new mongoose.Types.ObjectId(), enabled: true } } });
    crowd.settings.referencePoints = { [String(camera._id)]: [[1, 2], [3, 4], [5, 6]] };
    crowd.markModified('settings');
    await crowd.save();
    loadAmemberSubscriptions.mockResolvedValue({ 3: '2020-01-01' });
    await runSubscriptionExpirySweep(new Date('2030-01-02'));
    expect((await Channel.findById(camera._id)).toObject()).toMatchObject({
      subscriptionPaused: true, detectionBulkPaused: false, checkType: 'none',
      detections: { crowdDetectionSettings: { enabled: false }, faceAuthenticationSettings: { enabled: false } },
    });
    await activateSubscription(await Admin.findById(owner._id), { 3: '2099-01-01' });
    loadAmemberSubscriptions.mockResolvedValue({ 3: '2099-01-01' });
    await runSubscriptionExpirySweep(new Date('2030-01-02'));
    await vi.waitFor(async () => expect((await Admin.findById(owner._id)).subscriptionRecovery).toBeUndefined());
    expect((await Channel.findById(camera._id)).toObject()).toMatchObject({
      subscriptionPaused: false, detectionBulkPaused: false, checkType: 'none',
      detections: { crowdDetectionSettings: { enabled: true }, faceAuthenticationSettings: { enabled: false } },
    });
    expect(await DetectionSetting.findById(crowd._id)).toBeTruthy();
    await control('pause');
    await control('resume');
    expect((await Channel.findById(camera._id)).detections.crowdDetectionSettings.enabled).toBe(true);
  });
  it('turns toggles off on expiry and restores saved settings automatically after renewal', async () => {
    const before = await cameras();
    for (let i = 0; i < before.length; i++) {
      before[i].checkType = i === 0 ? 'checkin' : 'checkout';
      await before[i].save();
    }
    await Channel.updateOne({ userId: 'other' }, { $set: { checkType: 'checkin' } });
    const [original] = await cameras();
    original.detections.mobilePhoneDetectionSettings.schedule = { mode: 'always', timezone: 'Asia/Kolkata' };
    await original.save();
    await expireSubscription(owner._id);
    // Cleanup retries must preserve settings and keep toggles off.
    await expireSubscription(owner._id);
    for (const camera of await cameras()) {
      expect(camera.subscriptionPaused).toBe(true);
      expect(camera.detectionBulkPaused).toBe(false);
      expect(camera.checkType).toBe('none');
      expect(camera.detections.mobilePhoneDetectionSettings.enabled).toBe(false);
      expect(camera.detections.faceAuthenticationSettings.enabled).toBe(false);
      expect(String(camera.detections.mobilePhoneDetectionSettings.id)).toBe(String(setting._id));
    }
    expect(await DetectionSetting.findById(setting._id)).toBeTruthy();
    expect((await Channel.findOne({ userId: 'other' })).detections.mobilePhoneDetectionSettings.enabled).toBe(true);
    expect((await Channel.findOne({ userId: 'other' })).checkType).toBe('checkin');
    await activateSubscription(await Admin.findById(owner._id), { 3: '2099-01-01' });
    await vi.waitFor(async () => expect((await Admin.findById(owner._id)).subscriptionRecovery).toBeUndefined());
    expect((await cameras()).every(camera => !camera.subscriptionPaused && camera.detections.mobilePhoneDetectionSettings.enabled)).toBe(true);
    expect((await cameras()).every(camera => camera.checkType === 'none')).toBe(true);
    expect((await Channel.findById(original._id).setOptions({ includeInactive: true })).detections.mobilePhoneDetectionSettings.schedule.toObject())
      .toEqual(original.detections.mobilePhoneDetectionSettings.schedule.toObject());
  });
  it('returns account-wide toggle state, including inactive cameras', async () => {
    const state = async () => {
      const c = ctx({});
      await getBulkDetectionState(c.req, c.res);
      return payload(c.res).data;
    };
    expect(await state()).toMatchObject({ paused: false, pausedCount: 0, cameraCount: 2 });
    await control('pause');
    expect(await state()).toMatchObject({ paused: true, pausedCount: 2, cameraCount: 2 });
    await control('resume');
    expect(await state()).toMatchObject({ paused: false, pausedCount: 0, cameraCount: 2 });
  });
  it('requires confirmation and rejects members', async () => {
    const c = ctx({ action: 'pause' });
    await bulkDetectionControl(c.req, c.res);
    expect(c.res.statusCode).toBe(400);
    c.req.verified.userData.memberId = 'member';
    await bulkDetectionControl(c.req, c.res);
    expect(c.res.statusCode).toBe(403);
    expect(python.stopNewDetection).not.toHaveBeenCalled();
  });
  it('pauses every owned camera while preserving settings, face authentication and other tenants', async () => {
    expect(payload(await control('pause')).status).toBe('success');
    const paused = await cameras();
    expect(paused).toHaveLength(2);
    for (const camera of paused) {
      expect(camera.detectionBulkPaused).toBe(true);
      expect(camera.detectionResumeTypes).toEqual(['mobilePhoneDetectionSettings']);
      expect(camera.detections.mobilePhoneDetectionSettings.enabled).toBe(false);
      expect(camera.detections.faceAuthenticationSettings.enabled).toBe(true);
      expect((await resolveDesiredDetectionState(camera, 'mobilePhoneDetectionSettings')).active).toBe(false);
    }
    expect(await DetectionSetting.findById(setting._id)).toBeTruthy();
    expect((await Channel.findOne({ userId: 'other' })).detections.mobilePhoneDetectionSettings.enabled).toBe(true);
    await control('pause');
    expect((await cameras())[0].detectionResumeTypes).toEqual(['mobilePhoneDetectionSettings']);
  });
  it('resumes all cameras with saved zones including previously disabled detectors', async () => {
    const before = await cameras();
    before[1].detections.mobilePhoneDetectionSettings.enabled = false;
    await before[1].save();
    await control('pause');
    expect(payload(await control('resume')).status).toBe('success');
    expect(python.handleDetectionStartStop).toHaveBeenCalledTimes(2);
    const after = await cameras();
    expect(after.every(camera => !camera.detectionBulkPaused)).toBe(true);
    expect(after.filter(camera => camera.detections.mobilePhoneDetectionSettings.enabled)).toHaveLength(2);
  });
  it('does not start a linked detector without zones for that camera', async () => {
    const [first] = await cameras();
    delete setting.settings.referencePoints[String(first._id)];
    setting.markModified('settings');
    await setting.save();
    await control('pause');
    await control('resume');
    expect(python.handleDetectionStartStop).toHaveBeenCalledTimes(1);
    expect(String(python.handleDetectionStartStop.mock.calls[0][0]._id)).not.toBe(String(first._id));
  });
  it('attempts zoned cameras that were stopped without a bulk pause', async () => {
    for (const camera of await cameras()) {
      camera.detections.mobilePhoneDetectionSettings.enabled = false;
      await camera.save();
    }
    await control('resume');
    expect(python.handleDetectionStartStop).toHaveBeenCalledTimes(2);
    expect((await cameras()).every(camera => camera.detections.mobilePhoneDetectionSettings.enabled)).toBe(true);
  });
  it('retries only the failed camera three times, preserves DS errors, and supports an explicit retry', async () => {
    const [first, second] = await cameras();
    python.stopNewDetection.mockImplementation(async cameraId => String(cameraId) === String(second._id)
      ? { status: 'partial', failed: [{ error: 'GPU memory capacity exceeded' }] }
      : { status: 'ok', failed: [] });
    const response = await control('pause');
    expect(response.job.status).toBe('failed');
    expect(response.job.items.find(item => item.cameraId === String(first._id)).status).toBe('success');
    expect(response.job.events).toHaveLength(3);
    expect(response.job.events.every(event => event.error === 'GPU memory capacity exceeded')).toBe(true);
    const callCount = id => python.stopNewDetection.mock.calls.filter(call => String(call[0]) === String(id)).length;
    expect(callCount(first._id)).toBe(1);
    expect(callCount(second._id)).toBe(3);
    expect((await cameras()).every(camera => camera.detectionBulkPaused)).toBe(true);
    python.stopNewDetection.mockResolvedValue({ success: true });
    const retry = await control('pause');
    expect(retry.job.total).toBe(1);
    expect(retry.job.status).toBe('success');
    expect(callCount(first._id)).toBe(1);
    expect(callCount(second._id)).toBe(4);
  });
  it('automatically retries a failed resume while leaving successful cameras alone', async () => {
    await control('pause');
    python.handleDetectionStartStop.mockRejectedValueOnce(new Error('DS temporarily offline'));
    const response = await control('resume');
    expect(response.job.status).toBe('success');
    expect(response.job.attempt).toBe(2);
    expect(response.job.events).toHaveLength(1);
    expect(response.job.events[0].error).toBe('DS temporarily offline');
    expect(python.handleDetectionStartStop).toHaveBeenCalledTimes(3);
    expect((await cameras()).every(camera => !camera.detectionBulkPaused)).toBe(true);
  });
  it('keeps scheduled detections off outside their window when resuming', async () => {
    for (const camera of await cameras()) {
      camera.detections.mobilePhoneDetectionSettings.schedule = { mode: 'custom', timezone: 'Asia/Kolkata', days: {} };
      await camera.save();
    }
    await control('pause');
    expect(payload(await control('resume')).status).toBe('success');
    expect(python.handleDetectionStartStop).not.toHaveBeenCalled();
    expect((await cameras()).every(camera => !camera.detections.mobilePhoneDetectionSettings.enabled)).toBe(true);
  });
});

describe('reset password approval', () => {
  it.each(['pause', 'resume'])('requires a fresh password approval for %s', async action => {
    const missing = ctx({ action, confirm: true });
    await consumeResetApproval(missing.req, missing.res, missing.next);
    expect(missing.res.statusCode).toBe(403);
    expect(missing.next.calls).toHaveLength(0);

    auth.fetchUserDataByName.mockResolvedValue({ ok: true, user_id: owner.user_id });
    const verification = ctx({ password: 'correct-password' });
    await verifyResetPassword(verification.req, verification.res);
    const resetToken = payload(verification.res).data.token;
    const approved = ctx({ action, confirm: true, resetToken });
    await consumeResetApproval(approved.req, approved.res, approved.next);
    expect(approved.next.calls).toHaveLength(1);

    const replay = ctx({ action, confirm: true, resetToken });
    await consumeResetApproval(replay.req, replay.res, replay.next);
    expect(replay.res.statusCode).toBe(403);
    expect(replay.next.calls).toHaveLength(0);
  });
  it('verifies the authenticated owner and issues a single-use approval', async () => {
    auth.fetchUserDataByName.mockResolvedValue({ ok: true, user_id: owner.user_id });
    const c = ctx({ password: 'correct-password' });
    await verifyResetPassword(c.req, c.res);
    const token = payload(c.res).data.token;
    expect(token).toBeTruthy();
    const stored = await Admin.findById(owner._id);
    expect(stored.detectionResetApproval.hash).toBe(createHash('sha256').update(token).digest('hex'));
    const approved = ctx({ resetToken: token });
    await consumeResetApproval(approved.req, approved.res, approved.next);
    expect(approved.next.calls).toHaveLength(1);
    const replay = ctx({ resetToken: token });
    await consumeResetApproval(replay.req, replay.res, replay.next);
    expect(replay.res.statusCode).toBe(403);
    expect(replay.next.calls).toHaveLength(0);
  });
  it('rejects incorrect passwords, another account and expired approvals', async () => {
    for (const account of [{ ok: false }, { ok: true, user_id: 'other' }]) {
      auth.fetchUserDataByName.mockResolvedValueOnce(account);
      const c = ctx({ password: 'wrong' });
      await verifyResetPassword(c.req, c.res);
      expect(c.res.statusCode).toBe(403);
    }
    await Admin.updateOne({ _id: owner._id }, { $set: { detectionResetApproval: {
      hash: createHash('sha256').update('expired').digest('hex'), expiresAt: new Date(0),
    } } });
    const expired = ctx({ resetToken: 'expired' });
    await consumeResetApproval(expired.req, expired.res, expired.next);
    expect(expired.res.statusCode).toBe(403);
  });
});
