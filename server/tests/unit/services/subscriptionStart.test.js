import { describe, expect, it } from 'vitest';
import { subscriptionHasStarted } from '../../../services/subscriptionStart.js';

describe('subscription start eligibility', () => {
  const now = new Date('2030-12-02T00:00:00Z');
  it('rejects an advance purchase during the gap before its start', () => {
    expect(subscriptionHasStarted({ begin_date: '2031-01-01', expire_date: '2031-01-31' }, now)).toBe(false);
  });
  it('accepts access at and after its start', () => {
    expect(subscriptionHasStarted({ begin_date: '2030-12-02' }, now)).toBe(true);
    expect(subscriptionHasStarted({ begin_date: '2030-12-01' }, now)).toBe(true);
  });
  it('rejects invalid explicit start dates and supports legacy records without one', () => {
    expect(subscriptionHasStarted({ begin_date: 'invalid' }, now)).toBe(false);
    expect(subscriptionHasStarted({}, now)).toBe(true);
  });
});
