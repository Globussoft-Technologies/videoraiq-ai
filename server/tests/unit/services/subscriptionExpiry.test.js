import { beforeEach, describe, it, expect, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn(), pause: vi.fn(), queue: vi.fn(), owners: vi.fn(), subscriptions: vi.fn() }));
vi.mock('../../../services/subscriptionRecovery.js', () => ({
  pauseExpiredSubscription: (...args) => mocks.pause(...args), queueSubscriptionRecovery: (...args) => mocks.queue(...args),
}));
vi.mock('../../../services/amemberSubscriptionAccess.js', () => ({ loadAmemberSubscriptions: (...args) => mocks.subscriptions(...args) }));
vi.mock('../../../core/v1/admin/admin.model.js', () => ({ default: {
  find: (...args) => ({ select: () => ({ lean: () => mocks.owners(...args) }) }), updateOne: (...args) => mocks.update(...args),
} }));
vi.mock('../../../core/v1/globalSchedule/globalSchedule.model.js', () => ({ default: { deleteMany: (...args) => mocks.remove(...args) } }));
vi.mock('../../../core/v1/users/users.model.js', () => ({ default: { find: () => ({ select: () => ({ lean: async () => [] }) }) } }));
vi.mock('../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.model.js', () => ({ default: { updateMany: (...args) => mocks.update(...args) } }));
vi.mock('../../../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.model.js', () => ({ default: { updateMany: (...args) => mocks.update(...args) } }));
vi.mock('../../../core/v2/solderAutoEmailReport/solderAutoEmailReport.model.js', () => ({ default: { updateMany: (...args) => mocks.update(...args) } }));
vi.mock('../../../core/v1/autoEmailReport/autoEmailReport.model.js', () => ({ default: { updateMany: (...args) => mocks.update(...args) } }));
import { activateSubscription, expireSubscription, runSubscriptionExpirySweep } from '../../../services/subscriptionExpiry.js';
beforeEach(() => {
  vi.resetAllMocks(); mocks.pause.mockResolvedValue(true); mocks.queue.mockResolvedValue();
  mocks.update.mockResolvedValue({ matchedCount: 1 }); mocks.owners.mockResolvedValue([]);
  mocks.subscriptions.mockResolvedValue({ 3: '2099-01-01' });
});
describe('subscription expiry integration', () => {
  it('snapshots and pauses before disabling reports while preserving saved schedules', async () => {
    await expireSubscription('admin-a');
    expect(mocks.pause).toHaveBeenCalledWith('admin-a', { authoritative: true });
    expect(mocks.update).toHaveBeenCalledWith({ adminId: 'admin-a' }, { $set: { enabled: false } });
    expect(mocks.pause.mock.invocationCallOrder[0]).toBeLessThan(mocks.update.mock.invocationCallOrder[0]);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it('preserves a stream-stop error and still attempts report cleanup', async () => {
    mocks.pause.mockRejectedValueOnce(new Error('stream offline'));
    await expect(expireSubscription('admin-b')).rejects.toThrow('stream offline');
    expect(mocks.update).toHaveBeenCalled();
  });
  it('does not disable reports for an ignored stale expired JWT', async () => {
    mocks.pause.mockResolvedValueOnce(undefined);
    await expireSubscription('renewed', { authoritative: false });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('persists renewal metadata and queues scoped recovery without repeating an existing pause', async () => {
    await activateSubscription({ _id: 'renewed', streamsStopped: true, subscriptionRecovery: { pending: [] } }, { 3: '2099-01-01' });
    expect(mocks.pause).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledWith({ _id: 'renewed' }, { $set: expect.objectContaining({
      streamsStopped: false, 'subscriptionSnapshot.expiresAt': new Date('2099-01-01T23:59:59.999Z'),
    }) });
    expect(mocks.queue).toHaveBeenCalledWith('renewed', new Date('2099-01-01T23:59:59.999Z'));
  });
  it('catches a missed expiry before accepting renewed access', async () => {
    await activateSubscription({ _id: 'missed', subscriptionSnapshot: { expiresAt: new Date('2020-01-01') } }, { 3: '2099-01-01' });
    expect(mocks.pause).toHaveBeenCalledWith('missed', { authoritative: true });
    expect(mocks.queue).toHaveBeenCalled();
  });
  it('does not pause an account whose previous subscription is still active', async () => {
    await activateSubscription({ _id: 'active', subscriptionSnapshot: { expiresAt: new Date('2099-01-01') } }, { 3: '2099-01-01' });
    expect(mocks.pause).not.toHaveBeenCalled();
  });
  it('stops expired accounts without login and isolates failed stops', async () => {
    mocks.owners.mockResolvedValue([{ _id: 'failed', streamsStopped: true }, { _id: 'expired', subscriptionSnapshot: { expiresAt: new Date('2030-01-01') } }]);
    mocks.pause.mockRejectedValueOnce(new Error('stop failed'));
    await runSubscriptionExpirySweep(new Date('2030-01-02'));
    expect(mocks.pause).toHaveBeenCalledWith('failed', { authoritative: true });
    expect(mocks.pause).toHaveBeenCalledWith('expired', { authoritative: true });
  });
  it('does not re-pause verified renewal while scoped recovery is still pending', async () => {
    mocks.owners.mockResolvedValue([{ _id: 'recovering', user_id: '42', streamsStopped: true, subscriptionVerifiedUntil: new Date('2099-01-01') }]);
    await runSubscriptionExpirySweep();
    expect(mocks.pause).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
  });
  it('detects revoked access despite future cached expiry and verification', async () => {
    mocks.owners.mockResolvedValue([{ _id: 'edited', user_id: '42', subscriptionVerifiedUntil: new Date('2099-01-01'), subscriptionSnapshot: { expiresAt: new Date('2099-01-01') } }]);
    mocks.subscriptions.mockResolvedValue({ 3: '2020-01-01' });
    await runSubscriptionExpirySweep();
    expect(mocks.pause).toHaveBeenCalledWith('edited', { authoritative: true });
  });
  it('leaves accounts alone during upstream failures and bypasses configured bypass accounts', async () => {
    mocks.owners.mockResolvedValue([{ _id: 'offline', user_id: '42' }, { _id: 'bypass', user_id: '43', subscriptionSnapshot: { source: 'bypass_login' } }]);
    mocks.subscriptions.mockRejectedValueOnce(new Error('aMember offline'));
    await runSubscriptionExpirySweep();
    expect(mocks.pause).not.toHaveBeenCalled();
    expect(mocks.subscriptions).toHaveBeenCalledTimes(1);
  });
});
