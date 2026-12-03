import { isLocalXrayTest } from "../core/v2/xray/dev/localTestSafety.js";
import Admin from '../core/v1/admin/admin.model.js';
import AttendanceReport from '../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.model.js';
import MeasurementReport from '../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.model.js';
import SolderReport from '../core/v2/solderAutoEmailReport/solderAutoEmailReport.model.js';
import LegacyReport from '../core/v1/autoEmailReport/autoEmailReport.model.js';
import User from '../core/v1/users/users.model.js';
import logger from '../utils/logger.js';
import config from 'config';
import { subscriptionSnapshotUpdate } from './subscriptionSnapshot.js';
import { loadAmemberSubscriptions } from './amemberSubscriptionAccess.js';
import { pauseExpiredSubscription, queueSubscriptionRecovery } from './subscriptionRecovery.js';

// Save enabled detector links before pausing. Keep schedules/settings so the
// same detectors can recover under their original schedules after renewal.
export async function expireSubscription(adminId, options = {}) {
  if (isLocalXrayTest() || !adminId) return;
  let pauseError;
  let paused;
  try { paused = await pauseExpiredSubscription(adminId, { authoritative: true, ...options }); }
  catch (error) { pauseError = error; paused = true; }
  if (!paused) return; // Another worker owns the transition, or this is a stale JWT.
  try {
    const members = await User.find({ adminId }).select('_id').lean();
    const results = await Promise.allSettled([
      ...[AttendanceReport, MeasurementReport, SolderReport].map(model =>
        model.updateMany({ adminId }, { $set: { enabled: false } })),
      LegacyReport.updateMany({ $or: [{ adminId }, { userId: { $in: members.map(user => user._id) } }] },
        { $set: { frequency: [], sendTestMail: false } }),
    ]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  } finally {
    if (pauseError) throw pauseError;
  }
}

// Login and browser refresh share subscription snapshots and scoped recovery.
export async function activateSubscription(owner, subscriptions) {
  if (isLocalXrayTest() || !owner?._id) return;
  const previousExpiry = owner.subscriptionSnapshot?.expiresAt;
  if (!owner.subscriptionRecovery && (owner.streamsStopped || (previousExpiry && new Date(previousExpiry) < new Date()))) {
    try { await expireSubscription(owner._id); }
    catch (error) { logger.error(`[PLAN_EXPIRED] pre-renewal pause ${owner._id}: ${error.message}`); }
  }
  const snapshot = subscriptionSnapshotUpdate(subscriptions, { previous: owner.subscriptionSnapshot });
  await Admin.updateOne({ _id: owner._id }, { $set: { streamsStopped: false, ...snapshot } });
  await queueSubscriptionRecovery(owner._id, snapshot['subscriptionSnapshot.expiresAt']);
}

export async function runSubscriptionExpirySweep(now = new Date()) {
  if (isLocalXrayTest()) return;
  const owners = await Admin.find({}).select('_id user_id login streamsStopped subscriptionSnapshot subscriptionVerifiedUntil').lean();
  const bypassLogins = new Set((config.has('bypass_users') ? config.get('bypass_users') : []).map(user => user.login));
  let cursor = 0;
  const checkOwner = async owner => {
    try {
      // Repeated sweeps retry failed remote stops as well as failed cleanup.
      const verifiedActive = owner.subscriptionVerifiedUntil && new Date(owner.subscriptionVerifiedUntil) > now;
      if (!verifiedActive && (owner.streamsStopped || (owner.subscriptionSnapshot?.expiresAt && new Date(owner.subscriptionSnapshot.expiresAt) < now))) {
        await expireSubscription(owner._id);
        return;
      }
      if (!/^\d+$/.test(String(owner.user_id)) || owner.subscriptionSnapshot?.source === 'bypass_login' || bypassLogins.has(owner.login)) return;
      const subscriptions = await loadAmemberSubscriptions(owner.user_id, now);
      const snapshot = subscriptionSnapshotUpdate(subscriptions, { previous: owner.subscriptionSnapshot, now });
      const expiresAt = snapshot['subscriptionSnapshot.expiresAt'];
      if (!expiresAt || expiresAt < now) await expireSubscription(owner._id);
      // Background checks never clear streamsStopped or camera pause flags.
      await Admin.updateOne({ _id: owner._id }, { $set: {
        ...snapshot,
      } });
    } catch (error) {
      logger.error(`[PLAN_EXPIRED] subscription check failed for ${owner._id}: ${error.message}`);
    }
  };
  // Bound upstream traffic while preventing a single slow account from
  // delaying all other expiry checks.
  await Promise.all(Array.from({ length: Math.min(4, owners.length) }, async () => {
    while (cursor < owners.length) await checkOwner(owners[cursor++]);
  }));
}

export function scheduleSubscriptionExpirySweep() {
  if (isLocalXrayTest()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runSubscriptionExpirySweep(); }
    catch (error) { logger.error(`[PLAN_EXPIRED] sweep failed: ${error.message}`); }
    finally { running = false; }
  };
  void tick();
  setInterval(tick, 60_000).unref();
}
