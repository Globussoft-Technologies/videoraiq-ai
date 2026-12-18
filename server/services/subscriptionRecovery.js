import { randomUUID } from 'node:crypto';
import axios from 'axios';
import Admin from '../core/v1/admin/admin.model.js';
import Channel from '../core/v1/channels/channels.model.js';
import { DetectionSetting } from '../core/v1/detectionSettings/detectionSettings.model.js';
import { DETECTION_MODES_MAP, dsDetectorsForModes, isMovementTrackingSetting } from '../constants/detectionTypes.js';
import { resolveAdminEndpoints } from '../utils/adminEndpoints.js';
import { resolveDesiredDetectionState } from './detectionSchedule.resolver.js';
import { assertCanEnableDetection } from '../core/v2/clientConfig/detectionLicense.service.js';
import logger from '../utils/logger.js';
import pythonService from './python.service.js';
import { aiAuthHeaders } from '../utils/aiAuthHeaders.js';
import { isLocalXrayTest } from '../core/v2/xray/dev/localTestSafety.js';
import { detectionServiceErrorMessage } from './detectionServiceResult.js';
import { pauseSubscriptionReports, resumeSubscriptionReports } from './subscriptionReports.js';

const options = { timeout: 10000 };
const streamOptions = (admin = false) => {
  const headers = aiAuthHeaders({ admin });
  return Object.keys(headers).length ? { ...options, headers } : options;
};

export function recoveryErrorMessage(error) {
  const body = error?.response?.data;
  const failed = body?.failed;
  if (Array.isArray(failed) && failed.length) {
    return failed.map(item => detectionServiceErrorMessage(item?.error || item?.message || item)).join('; ');
  }
  const skipped = body?.skipped?.filter(item => item.reason !== 'already running');
  if (skipped?.length) return skipped.map(item => item.message || item.reason).join('; ');
  if (typeof body?.error === 'string') return body.error;
  return detectionServiceErrorMessage(error);
}

// Authenticated account owners can read their pending recovery errors even
// when the failure happened before the browser established its connection.
export async function getSubscriptionRecoveryStatus(req, res) {
  const user = req.verified?.userData;
  if (!user?.adminId) return res.status(401).json({ success: false, message: 'Authentication required' });
  if (user.memberId) return res.json({ success: true, pending: false, errors: [] });
  try {
    const owner = await Admin.findById(user.adminId).select('subscriptionRecovery').lean();
    const recovery = owner?.subscriptionRecovery;
    return res.json({ success: true, pending: Boolean(recovery?.pending?.length),
      errors: (recovery?.pending || []).filter(entry => entry.lastError).map(entry => ({
        id: `${recovery.capturedAt?.toISOString?.() || recovery.capturedAt}:${entry.cameraId}:${entry.settingType}:${entry.lastError}`,
        cameraName: entry.cameraName || null, message: entry.lastError,
      })),
    });
  } catch (error) {
    logger.error(`[PLAN_RESUMED] status: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Unable to read recovery status' });
  }
}

// A HTTP 200 may still mean partial failure, or that licensing skipped a start.
export function assertStreamResult(data, resume = false) {
  const confirmed = data?.status === 'ok' || (data?.status === undefined && data?.success === true);
  if (!confirmed || data.failed?.length || data.success === false ||
      (resume && (data.skipped?.some(item => item.reason !== 'already running') ||
        !(data.resumed?.length || data.skipped?.length)))) {
    const error = new Error(data?.skipped?.find(item => item.reason !== 'already running')?.reason ||
      data?.detail || data?.message || 'Stream service did not confirm the operation');
    error.response = { data };
    throw error;
  }
}

async function post(url, body, resume = false) {
  const { data } = await axios.post(url, body, streamOptions());
  assertStreamResult(data, resume);
}

async function restartSavedDetection(camera, entry, adminId, controlToken) {
  const view = { ...camera, subscriptionPaused: false, nvrId: { _id: camera.nvrId } };
  if (entry.settingType === 'faceAuthenticationSettings') {
    if (!['checkin', 'checkout'].includes(camera.checkType)) throw new Error('Attendance camera type is not configured');
    const result = await pythonService.registerChannel(view, camera.checkType, String(adminId), streamOptions());
    assertStreamResult(result);
    return;
  }
  const setting = await DetectionSetting.findOne({ _id: entry.settingId, userId: String(camera.userId) }).lean();
  if (!setting) throw new Error('Saved detection setting was removed');
  const settings = setting.settings || {};
  const zones = settings.referencePoints?.[entry.cameraId] || [];
  if (!isMovementTrackingSetting(entry.settingType) && !Object.keys(zones).length) {
    throw new Error('Saved detection zones are missing');
  }
  const result = await pythonService.handleDetectionStartStop(view, String(adminId), true, entry.settingType,
    zones, settings.zone_configs || [], settings.videoResolution || [], settings.obstruction_threshold_sec || 0,
    settings.levelOfImportance, settings, settings, settings, controlToken, streamOptions());
  if (entry.settingType === 'personTrackingNoFaceAuthSettings' && result?.status === 'success') return;
  assertStreamResult(result);
}

function captureEnabledDetections(cameras) {
  return cameras.flatMap(camera => {
    const entries = Object.entries(camera.detections || {})
      .filter(([type, link]) => type !== 'faceAuthenticationSettings' && link?.id && link.enabled === true)
      .map(([settingType, link]) => ({ cameraId: String(camera._id), settingType, settingId: String(link.id) }));
    const face = camera.detections?.faceAuthenticationSettings;
    // Legacy attendance is started through checkType and needs no setting ID.
    if (face?.enabled === true || ['checkin', 'checkout'].includes(camera.checkType)) {
      entries.push({ cameraId: String(camera._id), settingType: 'faceAuthenticationSettings',
        ...(face?.id && { settingId: String(face.id) }), cameraType: camera.checkType });
    }
    return entries;
  });
}

async function pauseCameraFlags(userId) {
  await Channel.updateMany({ userId: String(userId) }, [{ $set: {
    subscriptionPaused: true,
    control: 0,
    checkType: 'none',
    detections: { $arrayToObject: { $map: {
      input: { $objectToArray: { $ifNull: ['$detections', {}] } }, as: 'link',
      in: { k: '$$link.k', v: { $mergeObjects: ['$$link.v', { enabled: false, subscriptionPaused: true }] } },
    } } },
  } }]);
}


// Serializes expiry and recovery across API workers. Renew the lease before
// every remote operation; a crashed worker can be retried after lease expiry.
async function withOwnerLock(adminId, action) {
  if (!adminId || isLocalXrayTest()) return;
  const token = randomUUID();
  const owner = await Admin.findOneAndUpdate({ _id: adminId, $and: [{ $or: [
    { subscriptionRecoveryLockUntil: null },
    { subscriptionRecoveryLockUntil: { $lt: new Date() } },
  ] }, { $or: [
    { 'detectionControlLock.expiresAt': null },
    { 'detectionControlLock.expiresAt': { $lte: new Date() } },
  ] }] }, { $set: { subscriptionRecoveryLock: token,
    detectionControlLock: { token, kind: 'subscription', expiresAt: new Date(Date.now() + 60000) },
    subscriptionRecoveryLockUntil: new Date(Date.now() + 60000) } }, { new: true }).lean();
  if (!owner) return;
  const renew = async () => {
    const result = await Admin.updateOne({ _id: adminId, subscriptionRecoveryLock: token,
      'detectionControlLock.token': token, subscriptionRecoveryLockUntil: { $gt: new Date() } },
      { $set: { subscriptionRecoveryLockUntil: new Date(Date.now() + 60000),
        'detectionControlLock.expiresAt': new Date(Date.now() + 60000) } });
    if (!result.matchedCount) throw new Error('Subscription recovery lock was lost');
  };
  try { return await action(owner, renew, token); }
  finally {
    await Admin.updateOne({ _id: adminId, subscriptionRecoveryLock: token, 'detectionControlLock.token': token },
      { $set: { subscriptionRecoveryLock: null, subscriptionRecoveryLockUntil: null }, $unset: { detectionControlLock: '' } });
  }
}

export async function pauseExpiredSubscription(adminId, { authoritative = false } = {}) {
  return withOwnerLock(adminId, async (owner, renew) => {
    // An expired JWT from another tab must not undo a verified renewal.
    // An inactive response fetched directly from aMember can supersede it.
    if (!authoritative && owner.subscriptionVerifiedUntil && new Date(owner.subscriptionVerifiedUntil) > new Date()) return;
    const cameras = await Channel.find({ userId: String(owner.user_id) }).setOptions({ includeInactive: true }).lean();
    const enabled = captureEnabledDetections(cameras);
    await renew();
    if (!owner.subscriptionRecovery) {
      // Never stop a stream before its original state has been saved.
      await Admin.updateOne({ _id: adminId }, { $set: {
        streamsStopped: true,
        subscriptionRecovery: { capturedAt: new Date(), pending: enabled },
      } });
    } else {
      // Repeated expiry must not overwrite the snapshot, including partial recovery.
      const pending = [...owner.subscriptionRecovery.pending];
      for (const entry of enabled) {
        if (!pending.some(saved => saved.cameraId === entry.cameraId && saved.settingType === entry.settingType && saved.settingId === entry.settingId)) pending.push(entry);
      }
      await Admin.updateOne({ _id: adminId }, { $set: { streamsStopped: true, 'subscriptionRecovery.pending': pending },
        $unset: { 'subscriptionRecovery.expiresAt': '' } });
    }
    // Do not erase a newer renewal queued while this worker was capturing.
    await Admin.updateOne({ _id: adminId, subscriptionVerifiedUntil: owner.subscriptionVerifiedUntil || null },
      { $set: { subscriptionVerifiedUntil: null } });
    await pauseCameraFlags(owner.user_id);
    await renew();
    const results = await Promise.allSettled([
      pauseSubscriptionReports(owner),
      (async () => {
        const { detectionUrl, attendanceUrl } = await resolveAdminEndpoints(adminId);
        const stops = await Promise.allSettled([
          (async () => { await renew(); await post(`${detectionUrl}/stream/stop-all`, { admin_id: String(adminId) }); })(),
          (async () => { await renew(); await post(`${attendanceUrl}/api/v1/cameras/stop-all`, { admin_id: String(adminId) }); })(),
        ]);
        const failure = stops.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
      })(),
    ]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    return true;
  });
}

// Login awaits only this database write. Service recovery runs independently,
// with the persisted expiry allowing the runner to retry across process exits.
export async function queueSubscriptionRecovery(adminId, expiresAt) {
  if (isLocalXrayTest()) return;
  const confirmed = new Date(expiresAt);
  if (!adminId || !Number.isFinite(confirmed.getTime()) || confirmed <= new Date()) return;
  await Admin.updateOne({ _id: adminId }, { $set: { subscriptionVerifiedUntil: confirmed } });
  const queued = await Admin.updateOne({ _id: adminId, subscriptionRecovery: { $exists: true } },
    { $set: { 'subscriptionRecovery.expiresAt': confirmed } });
  if (queued.matchedCount || await Admin.exists({ _id: adminId, streamsStopped: true })) {
    void recoverSubscription(adminId).catch(error => logger.error(`[PLAN_RESUMED] recovery pending ${adminId}: ${error.message}`));
  }
}

// Called only after the login flow has verified an active subscription.
export async function recoverSubscription(adminId, expiresAt) {
  if (isLocalXrayTest()) return;
  // Queue the verified renewal even if an expiry request currently owns the
  // lease. The runner will pick it up once that pause operation finishes.
  if (adminId && expiresAt) {
    const confirmed = new Date(expiresAt);
    if (!Number.isFinite(confirmed.getTime()) || confirmed <= new Date()) return;
    await Admin.updateOne({ _id: adminId, subscriptionRecovery: { $exists: true } },
      { $set: { 'subscriptionRecovery.expiresAt': confirmed, subscriptionVerifiedUntil: confirmed } });
  }
  return withOwnerLock(adminId, async (owner, renew, controlToken) => {
    const expiry = new Date(expiresAt || owner.subscriptionVerifiedUntil || owner.subscriptionRecovery?.expiresAt);
    if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) return;
    if (!owner.subscriptionRecovery) {
      if (!owner.streamsStopped) return;
      // The old expiry code set streamsStopped without changing enabled flags.
      // Migrate only those accounts, using their remaining saved enabled links.
      const cameras = await Channel.find({ userId: String(owner.user_id) }).setOptions({ includeInactive: true }).lean();
      owner.subscriptionRecovery = { capturedAt: new Date(), expiresAt: expiry,
        pending: captureEnabledDetections(cameras) };
      await Admin.updateOne({ _id: adminId }, { $set: { subscriptionRecovery: owner.subscriptionRecovery } });
      await pauseCameraFlags(owner.user_id);
    }
    await Admin.updateOne({ _id: adminId }, { $set: { 'subscriptionRecovery.expiresAt': expiry } });
    await renew();
    let reportRecoveryError;
    try { await resumeSubscriptionReports(owner); }
    catch (error) { reportRecoveryError = error; }
    const { detectionUrl, attendanceUrl } = await resolveAdminEndpoints(adminId);
    const license = { admin_id: String(adminId), expiry: expiry.toISOString() };
    // An unavailable attendance service must not prevent object recovery.
    await renew();
    const licenses = await Promise.allSettled(
      [`${detectionUrl}/admins/register`, `${attendanceUrl}/api/v1/admins/register`].map(async url => {
        const response = await axios.post(url, license, streamOptions(true));
        if (response.data?.success !== true) {
          const error = new Error('License update failed');
          error.response = { data: response.data };
          throw error;
        }
      }),
    );
    let remaining = owner.subscriptionRecovery.pending.length;
    for (const entry of owner.subscriptionRecovery.pending) {
      let cameraName = entry.cameraName;
      try {
        if (expiry <= new Date()) return;
        await renew();
        const camera = await Channel.findOne({ _id: entry.cameraId, userId: String(owner.user_id) }).setOptions({ includeInactive: true }).lean();
        cameraName = camera?.customName || camera?.name || cameraName;
        const link = camera?.detections?.[entry.settingType];
        const attendance = entry.settingType === 'faceAuthenticationSettings';
        const sameSetting = entry.settingId
          ? link && String(link.id) === entry.settingId && await DetectionSetting.exists({ _id: entry.settingId, userId: String(owner.user_id) })
          : attendance && !link?.id;
        const exists = camera && sameSetting && (!entry.cameraType || camera.checkType === entry.cameraType ||
          (camera.subscriptionPaused && camera.checkType === 'none'));
        if (exists) {
          const registered = licenses[attendance ? 1 : 0];
          if (registered.status === 'rejected') throw registered.reason;
          const desired = await resolveDesiredDetectionState({ ...camera, subscriptionPaused: false }, entry.settingType);
          if (!desired.active) continue; // Keep pending until its next permitted window.
          const verdict = await assertCanEnableDetection({ adminId: String(adminId), userId: owner.user_id,
            channelUserId: camera.userId, channelId: entry.cameraId, settingType: entry.settingType });
          if (!verdict.ok) throw new Error(verdict.message || 'Detection license unavailable');
          const payload = { admin_id: String(adminId), camera_id: entry.cameraId };
          if (!attendance) {
            const { detectors, unmapped } = dsDetectorsForModes(DETECTION_MODES_MAP[entry.settingType]);
            if (!detectors.length || unmapped.length) throw new Error('No scoped detector name available');
            payload.detectors = detectors;
          }
          const response = await axios.post(attendance ? `${attendanceUrl}/api/v1/cameras/resume-all` : `${detectionUrl}/stream/resume-all`,
            payload, streamOptions());
          const data = response.data;
          // A service can lose its local pipeline file across replacement. The
          // DB snapshot still identifies exactly which setting may be rebuilt.
          const missing = (data?.status === 'ok' || data?.success === true) &&
            Array.isArray(data.resumed) && Array.isArray(data.skipped) &&
            !data.resumed.length && !data.skipped.length && !data.failed?.length;
          if (missing) {
            await renew();
            await restartSavedDetection({ ...camera, checkType: entry.cameraType || camera.checkType }, entry, adminId, controlToken);
          }
          else assertStreamResult(data, true);
          await renew();
          await Channel.updateOne({ _id: entry.cameraId, ...(entry.settingId && { [`detections.${entry.settingType}.id`]: entry.settingId }) },
            { $set: { ...(entry.settingId && { [`detections.${entry.settingType}.enabled`]: true,
              [`detections.${entry.settingType}.subscriptionPaused`]: false }),
              ...(attendance && entry.cameraType && { checkType: entry.cameraType }), control: 1 } });
        }
        await renew();
        await Admin.updateOne({ _id: adminId }, { $pull: { 'subscriptionRecovery.pending': entry } });
        remaining--;
      } catch (error) {
        const message = recoveryErrorMessage(error).slice(0, 2000);
        try {
          await renew();
          await Admin.updateOne({ _id: adminId, 'subscriptionRecovery.pending': { $elemMatch: {
            cameraId: entry.cameraId, settingType: entry.settingType,
          } } }, { $set: { 'subscriptionRecovery.pending.$.lastError': message,
            'subscriptionRecovery.pending.$.errorAt': new Date(),
            ...(cameraName && { 'subscriptionRecovery.pending.$.cameraName': cameraName }),
          } });
        } catch (writeError) { logger.error(`[PLAN_RESUMED] save error ${adminId}: ${writeError.message}`); }
        logger.error(`[PLAN_RESUMED] ${adminId}/${entry.cameraId}/${entry.settingType}: ${message}`);
      }
    }
    // Keep recovery durable if one report collection could not be resumed,
    // without preventing the independent detection recovery above.
    if (reportRecoveryError) throw reportRecoveryError;
    if (!remaining) {
      await renew();
      await Channel.updateMany({ userId: String(owner.user_id) }, { $set: { subscriptionPaused: false } });
      await Admin.updateOne({ _id: adminId }, { $set: { streamsStopped: false }, $unset: { subscriptionRecovery: '' } });
    }
  });
}

export function startSubscriptionRecoveryRunner() {
  if (isLocalXrayTest()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const owners = await Admin.find({ $or: [
        { subscriptionRecovery: { $exists: true } }, { streamsStopped: true },
      ] }).select('_id subscriptionRecovery.expiresAt subscriptionVerifiedUntil').lean();
      for (const owner of owners) {
        try {
          const confirmed = owner.subscriptionVerifiedUntil || owner.subscriptionRecovery?.expiresAt;
          // Re-read the current confirmation under the lease. A sweep's older
          // projection must not undo a later authoritative expiry response.
          if (confirmed && new Date(confirmed) > new Date()) await recoverSubscription(owner._id);
          else await pauseExpiredSubscription(owner._id);
        }
        catch (error) { logger.error(`[PLAN_RESUMED] retry ${owner._id}: ${error.message}`); }
      }
    } catch (error) { logger.error(`[PLAN_RESUMED] retry sweep: ${error.message}`); }
    finally { running = false; }
  };
  void tick();
  return setInterval(tick, 60000).unref();
}
