import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../services/subscriptionReports.js', () => ({ pauseSubscriptionReports: vi.fn(), resumeSubscriptionReports: vi.fn() }));

const mocks = vi.hoisted(() => ({ owner: null, cameras: [], post: vi.fn(), update: vi.fn(),
  channelsUpdate: vi.fn(), channelUpdate: vi.fn(), exists: vi.fn(), desired: vi.fn(), license: vi.fn(),
  settings: vi.fn(), restart: vi.fn(), attendanceStart: vi.fn(), owners: [], ownerExists: vi.fn() }));
vi.mock('axios', () => ({ default: { post: (...args) => mocks.post(...args) } }));
vi.mock('../../../core/v1/admin/admin.model.js', () => ({ default: {
  findOneAndUpdate: () => ({ lean: async () => mocks.owner }),
  exists: (...args) => mocks.ownerExists(...args),
  find: () => ({ select: () => ({ lean: async () => mocks.owners }) }),
  updateOne: (...args) => mocks.update(...args),
} }));
vi.mock('../../../core/v1/channels/channels.model.js', () => ({ default: {
  find: () => ({ setOptions: () => ({ lean: async () => mocks.cameras }) }),
  findOne: ({ _id }) => ({ setOptions: () => ({ lean: async () => mocks.cameras.find(camera => camera._id === _id) }) }),
  updateMany: (...args) => mocks.channelsUpdate(...args),
  updateOne: (...args) => mocks.channelUpdate(...args),
} }));
vi.mock('../../../core/v1/detectionSettings/detectionSettings.model.js', () => ({ DetectionSetting: {
  exists: (...args) => mocks.exists(...args),
  findOne: (...args) => ({ lean: () => mocks.settings(...args) }),
} }));
vi.mock('../../../services/python.service.js', () => ({ default: {
  handleDetectionStartStop: (...args) => mocks.restart(...args),
  registerChannel: (...args) => mocks.attendanceStart(...args),
} }));
vi.mock('../../../services/detectionSchedule.resolver.js', () => ({ resolveDesiredDetectionState: (...args) => mocks.desired(...args) }));
vi.mock('../../../core/v2/clientConfig/detectionLicense.service.js', () => ({ assertCanEnableDetection: (...args) => mocks.license(...args) }));
vi.mock('../../../utils/adminEndpoints.js', () => ({ resolveAdminEndpoints: async () => ({ detectionUrl: 'http://ds', attendanceUrl: 'http://attendance/face-auth' }) }));
vi.mock('../../../utils/logger.js', () => ({ default: { error: vi.fn() } }));

import { assertStreamResult, pauseExpiredSubscription, recoverSubscription, queueSubscriptionRecovery, startSubscriptionRecoveryRunner, recoveryErrorMessage } from '../../../services/subscriptionRecovery.js';
import { pauseSubscriptionReports, resumeSubscriptionReports } from '../../../services/subscriptionReports.js';

const saved = { cameraId: 'camera-a', settingType: 'crowdDetectionSettings', settingId: 'setting-a' };
const expiry = '2099-01-01T23:59:59.999Z';
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.owner = { _id: 'owner', user_id: '42' };
  mocks.owners = [];
  mocks.ownerExists.mockResolvedValue(false);
  mocks.cameras = [{ _id: 'camera-a', userId: '42', detections: {
    crowdDetectionSettings: { id: 'setting-a', enabled: true },
    mobilePhoneDetectionSettings: { id: 'setting-b', enabled: false },
  } }];
  mocks.update.mockResolvedValue({ matchedCount: 1 });
  mocks.channelsUpdate.mockResolvedValue({});
  mocks.channelUpdate.mockResolvedValue({ matchedCount: 1 });
  mocks.exists.mockResolvedValue(true);
  mocks.desired.mockResolvedValue({ active: true });
  mocks.license.mockResolvedValue({ ok: true });
  mocks.settings.mockResolvedValue({ settings: { referencePoints: { 'camera-a': [[1, 2], [3, 4], [5, 6]] } } });
  mocks.restart.mockResolvedValue({ status: 'ok' });
  mocks.attendanceStart.mockResolvedValue({ success: true });
  mocks.post.mockResolvedValue({ data: { success: true, status: 'ok', resumed: ['pipeline-a'], skipped: [], failed: [] } });
});

function pending(entries = [saved]) {
  mocks.owner.subscriptionRecovery = { capturedAt: new Date(), expiresAt: expiry, pending: entries };
}
const removals = () => mocks.update.mock.calls.filter(([, update]) => update.$pull);

describe('subscription expiry snapshot and scoped recovery', () => {
  it('still stops DS pipelines when the report pause write fails', async () => {
    pauseSubscriptionReports.mockRejectedValueOnce(new Error('report write failed'));
    await expect(pauseExpiredSubscription('owner')).rejects.toThrow('report write failed');
    expect(mocks.post.mock.calls.filter(([url]) => url.endsWith('/stop-all'))).toHaveLength(2);
  });
  it('does not delay DS stop requests while a report pause write is slow', async () => {
    let complete;
    pauseSubscriptionReports.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const pausing = pauseExpiredSubscription('owner');
    try {
      await vi.waitFor(() => expect(mocks.post.mock.calls.filter(([url]) => url.endsWith('/stop-all'))).toHaveLength(2));
    } finally { complete(); await pausing; }
  });
  it('keeps report recovery retryable without blocking detector recovery', async () => {
    pending();
    resumeSubscriptionReports.mockRejectedValueOnce(new Error('report restore failed'));
    await expect(recoverSubscription('owner', expiry)).rejects.toThrow('report restore failed');
    expect(mocks.post.mock.calls.some(([url]) => url.endsWith('/resume-all'))).toBe(true);
    expect(mocks.update.mock.calls.some(([, update]) => update.$unset?.subscriptionRecovery !== undefined)).toBe(false);
  });
  it('keeps service error details for HTTP errors, partial failures and skipped starts', () => {
    expect(recoveryErrorMessage({ response: { data: { detail: 'Detection server is at capacity' } } })).toBe('Detection server is at capacity');
    expect(recoveryErrorMessage({ response: { data: { message: 'One failed', failed: [{ error: 'GPU memory exhausted' }] } } })).toBe('GPU memory exhausted');
    expect(recoveryErrorMessage({ response: { data: { message: 'Resumed zero', skipped: [{ reason: 'admin not licensed' }] } } })).toBe('admin not licensed');
    expect(recoveryErrorMessage({ response: { data: { error: 'Camera is offline' } } })).toBe('Camera is offline');
  });
  it('authenticates license and stream requests without mixing admin secrets into pipeline calls', async () => {
    vi.stubEnv('API_AUTH_BEARER', 'test-recovery-bearer');
    vi.stubEnv('ADMIN_API_SECRET', 'test-recovery-admin');
    pending();
    await recoverSubscription('owner', expiry);
    expect(mocks.post.mock.calls[0][2].headers).toEqual({ Authorization: 'Bearer test-recovery-bearer', 'X-Admin-Secret': 'test-recovery-admin' });
    expect(mocks.post.mock.calls[2][2].headers).toEqual({ Authorization: 'Bearer test-recovery-bearer' });
  });
  it('does not mutate shared accounts or start a runner in isolated local X-Ray mode', async () => {
    vi.stubEnv('XRAY_LOCAL_TEST_MODE', 'true');
    await pauseExpiredSubscription('owner');
    await queueSubscriptionRecovery('owner', expiry);
    await recoverSubscription('owner', expiry);
    expect(startSubscriptionRecoveryRunner()).toBeUndefined();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('saves only enabled links before database pause and remote stop', async () => {
    await pauseExpiredSubscription('owner');
    const call = mocks.update.mock.calls.findIndex(([, update]) => update.$set?.subscriptionRecovery);
    expect(mocks.update.mock.calls[call][1].$set.subscriptionRecovery.pending).toEqual([saved]);
    expect(mocks.update.mock.invocationCallOrder[call]).toBeLessThan(mocks.channelsUpdate.mock.invocationCallOrder[0]);
    expect(mocks.channelsUpdate.mock.invocationCallOrder[0]).toBeLessThan(mocks.post.mock.invocationCallOrder[0]);
    expect(mocks.channelsUpdate.mock.calls[0][0]).toEqual({ userId: '42' });
  });
  it('preserves the original snapshot on repeated expiry, including an empty list', async () => {
    pending();
    mocks.cameras[0].detections.crowdDetectionSettings.enabled = false;
    await pauseExpiredSubscription('owner');
    expect(mocks.update).toHaveBeenCalledWith({ _id: 'owner' }, expect.objectContaining({
      $set: { streamsStopped: true, 'subscriptionRecovery.pending': [saved] },
    }));
    expect(mocks.update.mock.calls.some(([, update]) => update.$set?.subscriptionRecovery)).toBe(false);
  });
  it('adds successfully recovered links back if expiry happens again during partial recovery', async () => {
    pending([{ ...saved, settingType: 'mobilePhoneDetectionSettings', settingId: 'setting-b' }]);
    await pauseExpiredSubscription('owner');
    const write = mocks.update.mock.calls.find(([, update]) => update.$set?.['subscriptionRecovery.pending']);
    expect(write[1].$set['subscriptionRecovery.pending']).toHaveLength(2);
  });
  it('does not issue remote stops if saving the snapshot fails', async () => {
    mocks.update.mockRejectedValueOnce(new Error('database down'));
    await expect(pauseExpiredSubscription('owner')).rejects.toThrow('database down');
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('updates licenses then resumes only the saved camera and detector', async () => {
    pending();
    await recoverSubscription('owner', expiry);
    expect(mocks.post.mock.calls.map(([url]) => url)).toEqual([
      'http://ds/admins/register', 'http://attendance/face-auth/api/v1/admins/register', 'http://ds/stream/resume-all',
    ]);
    expect(mocks.post.mock.calls[2][1]).toEqual({ admin_id: 'owner', camera_id: 'camera-a', detectors: ['crowdDetectionSettings'] });
    expect(removals()).toHaveLength(1);
    expect(mocks.update).toHaveBeenCalledWith({ _id: 'owner' }, { $set: { streamsStopped: false }, $unset: { subscriptionRecovery: '' } });
  });
  it.each([
    ['guardSleepingDetectionSettings', 'sleepActivitySettings'],
    ['doorDetectionSettings', 'doorDetectionSettings'],
    ['fireSmokeDetectionSettings', 'fireSmokeDetectionSettings'],
    ['personFallSickDetectionSettings', 'personFallSickDetectionSettings'],
  ])('retries %s with the scoped detection-service name', async (settingType, detector) => {
    const entry = { ...saved, settingType, lastError: 'No scoped detector name available' };
    mocks.cameras[0].detections[settingType] = { id: entry.settingId, enabled: false, subscriptionPaused: true };
    pending([entry]);

    await recoverSubscription('owner', expiry);

    expect(mocks.post).toHaveBeenCalledWith('http://ds/stream/resume-all', {
      admin_id: 'owner', camera_id: entry.cameraId, detectors: [detector],
    }, expect.any(Object));
    expect(removals()).toEqual([[{ _id: 'owner' }, { $pull: { 'subscriptionRecovery.pending': entry } }]]);
  });
  it('retains failed or license-skipped starts for retry', async () => {
    pending();
    mocks.post.mockImplementation(async url => ({ data: url.endsWith('resume-all')
      ? { status: 'ok', resumed: [], failed: [], skipped: [{ reason: 'admin not licensed' }] }
      : { success: true } }));
    await recoverSubscription('owner', expiry);
    expect(removals()).toHaveLength(0);
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
    expect(mocks.update.mock.calls.some(([, update]) => update.$unset?.subscriptionRecovery === '')).toBe(false);
  });
  it('keeps schedule-deferred entries and respects current allocation', async () => {
    pending();
    mocks.desired.mockResolvedValueOnce({ active: false });
    await recoverSubscription('owner', expiry);
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(removals()).toHaveLength(0);
    mocks.license.mockResolvedValueOnce({ ok: false });
    await recoverSubscription('owner', expiry);
    expect(removals()).toHaveLength(0);
  });
  it('drops removed or replaced settings without starting them', async () => {
    pending();
    mocks.cameras[0].detections.crowdDetectionSettings.id = 'replacement';
    await recoverSubscription('owner', expiry);
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(removals()).toHaveLength(1);
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });
  it('recovers objects even when attendance license registration is unavailable', async () => {
    pending();
    mocks.post.mockImplementation(async url => {
      if (url.includes('attendance')) throw new Error('attendance down');
      return { data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } };
    });
    await recoverSubscription('owner', expiry);
    expect(removals()).toHaveLength(1);
  });
  it('recovers saved attendance through the camera-scoped attendance endpoint', async () => {
    pending([{ ...saved, settingType: 'faceAuthenticationSettings', settingId: 'attendance-setting' }]);
    mocks.cameras[0].detections.faceAuthenticationSettings = { id: 'attendance-setting', enabled: false };
    mocks.post.mockResolvedValue({ data: { success: true, resumed: ['attendance-pipeline'], skipped: [], failed: [] } });
    await recoverSubscription('owner', expiry);
    expect(mocks.post.mock.calls[2]).toEqual([
      'http://attendance/face-auth/api/v1/cameras/resume-all',
      { admin_id: 'owner', camera_id: 'camera-a' }, { timeout: 10000 },
    ]);
    expect(removals()).toHaveLength(1);
  });
  it('captures legacy attendance running through checkType without a linked setting', async () => {
    mocks.cameras[0].checkType = 'checkin';
    mocks.cameras[0].detections.crowdDetectionSettings.enabled = false;
    await pauseExpiredSubscription('owner');
    const snapshot = mocks.update.mock.calls.find(([, update]) => update.$set?.subscriptionRecovery)[1].$set.subscriptionRecovery;
    expect(snapshot.pending).toEqual([{ cameraId: 'camera-a', settingType: 'faceAuthenticationSettings', cameraType: 'checkin' }]);
  });
  it('migrates accounts stopped by the old expiry code using their untouched enabled flags', async () => {
    mocks.owner.streamsStopped = true;
    mocks.owner.subscriptionVerifiedUntil = expiry;
    await recoverSubscription('owner');
    const snapshot = mocks.update.mock.calls.find(([, update]) => update.$set?.subscriptionRecovery)[1].$set.subscriptionRecovery;
    expect(snapshot.pending).toEqual([saved]);
    expect(mocks.post.mock.calls[2][1]).toEqual({ admin_id: 'owner', camera_id: 'camera-a', detectors: ['crowdDetectionSettings'] });
    expect(removals()).toHaveLength(1);
  });
  it('recovers legacy attendance without querying a nonexistent detection setting', async () => {
    pending([{ cameraId: 'camera-a', settingType: 'faceAuthenticationSettings', cameraType: 'checkin' }]);
    mocks.cameras[0].checkType = 'checkin';
    await recoverSubscription('owner', expiry);
    expect(mocks.exists).not.toHaveBeenCalled();
    expect(mocks.post.mock.calls[2][1]).toEqual({ admin_id: 'owner', camera_id: 'camera-a' });
    expect(removals()).toHaveLength(1);
  });
  it('does not re-pause renewal because another tab still has an expired JWT', async () => {
    mocks.owner.subscriptionVerifiedUntil = expiry;
    await pauseExpiredSubscription('owner');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.channelsUpdate).not.toHaveBeenCalled();
    await pauseExpiredSubscription('owner', { authoritative: true });
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });
  it('queues recovery without waiting for slow stream services during login', async () => {
    pending();
    let complete;
    const slow = new Promise(resolve => { complete = resolve; });
    mocks.post.mockReturnValue(slow);
    await queueSubscriptionRecovery('owner', expiry);
    expect(mocks.update).toHaveBeenCalledWith({ _id: 'owner' }, { $set: { subscriptionVerifiedUntil: new Date(expiry) } });
    complete({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } });
    await vi.waitFor(() => expect(removals()).toHaveLength(1));
  });
  it('rebuilds only the saved object detector if DS lost its persisted pipeline', async () => {
    pending();
    mocks.post.mockImplementation(async url => ({ data: url.endsWith('resume-all')
      ? { status: 'ok', resumed: [], skipped: [], failed: [] } : { success: true } }));
    await recoverSubscription('owner', expiry);
    expect(mocks.restart).toHaveBeenCalledWith(expect.objectContaining({ subscriptionPaused: false }), 'owner', true,
      'crowdDetectionSettings', [[1, 2], [3, 4], [5, 6]], [], [], 0, undefined, expect.any(Object), expect.any(Object), expect.any(Object), expect.any(String), { timeout: 10000 });
    expect(removals()).toHaveLength(1);
  });
  it('retains the snapshot if rebuilding a missing pipeline fails', async () => {
    pending();
    mocks.post.mockImplementation(async url => ({ data: url.endsWith('resume-all')
      ? { status: 'ok', resumed: [], skipped: [], failed: [] } : { success: true } }));
    mocks.restart.mockRejectedValueOnce(new Error('failed to start'));
    await recoverSubscription('owner', expiry);
    expect(removals()).toHaveLength(0);
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });
  it('retries expired stops, then recovers after a verified renewal on the next sweep', async () => {
    vi.useFakeTimers();
    let timer;
    try {
      pending();
      delete mocks.owner.subscriptionRecovery.expiresAt;
      mocks.owners = [mocks.owner];
      timer = startSubscriptionRecoveryRunner();
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.post.mock.calls.filter(([url]) => url.endsWith('/stop-all'))).toHaveLength(2);
      mocks.owner.subscriptionVerifiedUntil = expiry;
      await vi.advanceTimersByTimeAsync(60000);
      expect(mocks.post.mock.calls.filter(([url]) => url.endsWith('/resume-all'))).toHaveLength(1);
      expect(removals()).toHaveLength(1);
    } finally {
      clearInterval(timer);
      vi.useRealTimers();
    }
  });
  it('does nothing without a snapshot, an active expiry, or the lock', async () => {
    await recoverSubscription('owner', expiry);
    pending();
    await recoverSubscription('owner', '2020-01-01');
    mocks.owner = null;
    await pauseExpiredSubscription('owner');
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('queues a verified renewal when another worker owns the lease', async () => {
    mocks.owner = null;
    await recoverSubscription('owner', expiry);
    expect(mocks.update).toHaveBeenCalledWith({ _id: 'owner', subscriptionRecovery: { $exists: true } },
      { $set: { 'subscriptionRecovery.expiresAt': new Date(expiry), subscriptionVerifiedUntil: new Date(expiry) } });
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('rejects HTTP success with partial failure or no matching persisted pipelines', () => {
    expect(() => assertStreamResult({ status: 'partial', failed: ['x'] })).toThrow();
    expect(() => assertStreamResult({ status: 'ok', resumed: [], skipped: [] }, true)).toThrow();
    expect(() => assertStreamResult({ status: 'ok', skipped: [{ reason: 'already running' }] }, true)).not.toThrow();
    expect(() => assertStreamResult({ success: true, failed: [] })).not.toThrow();
    expect(() => assertStreamResult({ success: true, resumed: ['attendance'], skipped: [], failed: [] }, true)).not.toThrow();
    expect(() => assertStreamResult({ success: false, failed: ['attendance'] })).toThrow();
  });
});
