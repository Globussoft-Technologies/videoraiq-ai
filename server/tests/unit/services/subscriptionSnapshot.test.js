import { describe, expect, it } from 'vitest';
import { subscriptionSnapshotUpdate } from '../../../services/subscriptionSnapshot.js';

describe('shared subscription snapshot', () => {
  it('accepts a legacy null snapshot', () => {
    expect(subscriptionSnapshotUpdate({ 3: '2037-12-31' }, { previous: null }))
      .toHaveProperty('subscriptionSnapshot.planId', '3');
  });
  it('fills legacy snapshots with explicit metadata and the latest product', () => {
    const update = subscriptionSnapshotUpdate({ 3: '2037-12-31', 4: '2030-01-01' });
    expect(update).toMatchObject({
      'subscriptionSnapshot.planId': '3',
      'subscriptionSnapshot.planName': null,
      'subscriptionSnapshot.source': null,
      'subscriptionSnapshot.expiresAt': new Date('2037-12-31T23:59:59.999Z'),
    });
    expect(Object.keys(update)).toHaveLength(6);
  });
  it('preserves a known title for the same product and clears it on product change', () => {
    const previous = { planId: '3', planName: 'Pro', source: 'amember_login' };
    expect(subscriptionSnapshotUpdate({ 3: '2037-12-31' }, { previous }))
      .toHaveProperty('subscriptionSnapshot.planName', 'Pro');
    expect(subscriptionSnapshotUpdate({ 4: '2037-12-31' }, { previous }))
      .toHaveProperty('subscriptionSnapshot.planName', null);
  });
  it('clears product metadata when access is removed or dates are invalid', () => {
    for (const subscriptions of [{}, { 3: 'invalid' }]) {
      expect(subscriptionSnapshotUpdate(subscriptions, { previous: { planId: '3', planName: 'Pro' } }))
        .toMatchObject({ 'subscriptionSnapshot.planId': null, 'subscriptionSnapshot.planName': null, 'subscriptionSnapshot.expiresAt': null });
    }
  });
});
