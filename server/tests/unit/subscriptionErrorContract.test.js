import { afterEach, describe, expect, it } from 'vitest';
import { normalizeV2Error } from '../../middlewares/v2ErrorContract.js';
import Response from '../../utils/response.js';
import { clearSubscriptionBlocker, notifySubscriptionExpired } from '../../../client_v2/src/utils/subscriptionBlocker.js';

afterEach(clearSubscriptionBlocker);

describe('subscription errors through the V2 response formatter', () => {
  it('preserves the expiry signal from protected API requests', () => {
    const result = normalizeV2Error(Response.planExpiredResp('Your subscription plan has expired'), 403);
    expect(result.body).toMatchObject({ code: 'SUBSCRIPTION_EXPIRED', errorCode: 'SUBSCRIPTION_EXPIRED' });
    expect(notifySubscriptionExpired(result)).toBe(true);
  });
  it('preserves the inactive signal from refresh', () => {
    const result = normalizeV2Error({ code: 'SUBSCRIPTION_INACTIVE', message: 'Subscription is not active' }, 403);
    expect(result.body.code).toBe('SUBSCRIPTION_INACTIVE');
    expect(notifySubscriptionExpired(result)).toBe(true);
  });
  it('preserves expired SSO handoff metadata', () => {
    const result = normalizeV2Error({ expired: true, authenticated: true, access: false, reason: 'subscription_expired', latestExpiry: '2026-01-01' }, 403);
    expect(result.body).toMatchObject({ expired: true, authenticated: true, access: false, reason: 'subscription_expired', latestExpiry: '2026-01-01' });
    expect(notifySubscriptionExpired(result)).toBe(true);
  });
  it('accepts the legacy 812 envelope reported by the browser', () => {
    expect(notifySubscriptionExpired({ statusCode: 812, body: { status: 'failed', message: 'Your subscription plan has expired', errorCode: 'INTERNAL_ERROR' } })).toBe(true);
  });
  it('accepts a canonical subscription errorCode without code', () => {
    expect(notifySubscriptionExpired({ body: { errorCode: 'SUBSCRIPTION_EXPIRED' } })).toBe(true);
  });
  it.each([403, 500])('leaves ordinary HTTP %s errors alone', status => {
    const result = normalizeV2Error({ message: 'Request failed' }, status);
    expect(result.body.errorCode).toBe(status === 403 ? 'ACCESS_DENIED' : 'INTERNAL_ERROR');
    expect(notifySubscriptionExpired(result)).toBe(false);
  });
});
