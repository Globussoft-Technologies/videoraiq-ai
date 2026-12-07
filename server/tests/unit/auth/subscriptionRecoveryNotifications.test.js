import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchSubscriptionRecovery } from '../../../../client_v2/src/utils/subscriptionRecoveryNotifications.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const error = { id: 'camera-a:gpu-memory', cameraName: 'Entrance', message: 'GPU memory capacity exceeded' };

describe('renewal recovery error notifications', () => {
  it('shows the actual DS message for 30 seconds and does not repeat it on polling', async () => {
    const fetchStatus = vi.fn(async () => ({ pending: true, errors: [error] }));
    const showError = vi.fn();
    const stop = watchSubscriptionRecovery({ fetchStatus, showError });
    await vi.advanceTimersByTimeAsync(0);
    expect(showError).toHaveBeenCalledWith('Could not resume detection on Entrance', {
      id: 'subscription-recovery:camera-a:gpu-memory', description: 'GPU memory capacity exceeded', duration: 30000,
    });
    await vi.advanceTimersByTimeAsync(35000);
    expect(showError).toHaveBeenCalledTimes(1);
    stop();
  });
  it('receives an error that arrives after login and stops polling after recovery finishes', async () => {
    const fetchStatus = vi.fn()
      .mockResolvedValueOnce({ pending: true, errors: [] })
      .mockResolvedValueOnce({ pending: true, errors: [error] })
      .mockResolvedValue({ pending: false, errors: [] });
    const showError = vi.fn();
    const stop = watchSubscriptionRecovery({ fetchStatus, showError });
    await vi.advanceTimersByTimeAsync(0);
    expect(showError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(showError).toHaveBeenCalledTimes(1);
    expect(fetchStatus).toHaveBeenCalledTimes(3);
    stop();
  });
  it('performs only one status check for ordinary logins with no recovery', async () => {
    const fetchStatus = vi.fn(async () => ({ pending: false, errors: [] }));
    const stop = watchSubscriptionRecovery({ fetchStatus, showError: vi.fn() });
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    stop();
  });
  it('cancels in-flight checks on logout and never shows a late error', async () => {
    let complete;
    const showError = vi.fn();
    const fetchStatus = vi.fn(() => new Promise(resolve => { complete = resolve; }));
    const stop = watchSubscriptionRecovery({ fetchStatus, showError });
    stop();
    expect(fetchStatus.mock.calls[0][0].aborted).toBe(true);
    complete({ pending: true, errors: [error] });
    await vi.advanceTimersByTimeAsync(60000);
    expect(showError).not.toHaveBeenCalled();
    expect(fetchStatus).toHaveBeenCalledTimes(1);
  });
});
