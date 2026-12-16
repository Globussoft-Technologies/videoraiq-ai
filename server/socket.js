import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import config from "config";
import { redis } from "./utils/database.js"
import logger from "./utils/logger.js";
import { checkActivePlanSocket } from "./middlewares/checkActivePlan.js";
import { markSessionOnline, markSessionOffline, registerSessionSocket } from "./core/v2/sessions/sessionPresence.js";
import sessionModel from "./core/v2/sessions/sessions.model.js";
import adminModel from "./core/v1/admin/admin.model.js";
import Channel from "./core/v1/channels/channels.model.js";
import {
  getDetectionAllocationCameras,
  getLicenseState,
  isLicensingEnforced,
  visibleDetectionTypes,
} from "./core/v2/clientConfig/detectionLicense.service.js";
import { DETECTION_TYPES, isMovementTrackingSetting } from "./constants/detectionTypes.js";
import { validateStationToken } from "./core/v2/measurements/stationToken.middleware.js";
// X-Ray mode: the flag only. xray.config.js reads env/config and has no side
// effects, so importing it here changes nothing when the feature is off; the
// reaper it guards is imported per-disconnect, not at module scope.
import { isXrayEnabled } from "./core/v2/xray/xray.config.js";
import { onpremEnabled } from './core/v2/onpremSuperadmin/auth.js';

// Compute an admin's camera-limit snapshot
// { purchasedCameras, added, remaining, licensed }.
// Accepts adminId and/or userId — resolves the missing one from the admin doc.
//
// `remaining` keeps its original meaning: null when purchasedCameras <= 0, so
// the existing over-limit maths is untouched.
//
// `licensed` is the separate question "has the superadmin licensed this client
// at all?". A client on zero cameras has bought nothing, so the apps freeze with
// a contact-support message rather than running unrestricted — the policy lives
// here so v1 and v2 cannot drift on it.
export const getCameraLimitSnapshot = async ({ adminId, userId }) => {
  const admin = adminId
    ? await adminModel.findById(adminId).select("purchasedCameras user_id").lean()
    : await adminModel.findOne({ user_id: userId }).select("purchasedCameras user_id _id").lean();
  const purchasedCameras = Number(admin?.purchasedCameras) || 0;
  const uid = userId || admin?.user_id;
  const aId = adminId || admin?._id;
  const added = uid ? await Channel.countDocuments({ userId: uid, isAdded: true }) : 0;
  return {
    adminId: aId,
    userId: uid,
    purchasedCameras,
    added,
    remaining: purchasedCameras > 0 ? Math.max(purchasedCameras - added, 0) : null,
    // On-prem there is no licence, so the app must never be frozen: report
    // licensed regardless of purchasedCameras, which nobody sets there.
    licensed: !isLicensingEnforced() || purchasedCameras > 0,
  };
};

// Build an admin's detection-licence snapshot: which detections they may use,
// each one's camera allocation, and how many cameras are running it now. Same
// shape the /client-config/license endpoint returns, so the frontend can treat
// a pushed update and a fetched one identically.
export const getDetectionLicenseSnapshot = async ({ adminId, userId }) => {
  const state = await getLicenseState({ adminId, userId });
  if (!state.resolved) return null;
  return {
    ...(process.env.NODE_ENV === 'onprem' ? { onpremSuperadminEnabled: onpremEnabled() } : {}),
    adminId: state.adminId,
    userId: state.userId,
    purchasedCameras: state.purchasedCameras,
    camerasInUse: state.licenseCameras.length,
    remaining: Math.max(state.purchasedCameras - state.licenseCameras.length, 0),
    allowedDetections: visibleDetectionTypes(state.allocations),
    detections: [...state.allocations.entries()].map(([settingType, cameraAllocation]) => {
      const cameras = getDetectionAllocationCameras(state, settingType);
      const assigned = state.cameraAssignments.get(settingType);
      return {
        settingType,
        name: DETECTION_TYPES[settingType] || settingType,
        cameraAllocation,
        cameraSelectionConfigured: Boolean(assigned),
        assignedCameraIds: assigned ? [...assigned] : [],
        camerasInUse: cameras.length,
        remaining: Math.max(cameraAllocation - cameras.length, 0),
        cameras,
      };
    }),
  };
};

let io;

// Emit the current camera-limit snapshot to an admin's clients. Call this after
// any change to the added-camera count (add/remove cameras) so the frontend's
// remaining count stays live. Fire-and-forget — never throws to the caller.
export const emitCameraLimit = async ({ adminId, userId }) => {
  try {
    if (!io || (!adminId && !userId)) return;
    const snapshot = await getCameraLimitSnapshot({ adminId, userId });
    if (!snapshot.adminId) return; // couldn't resolve the admin
    io.emit(`purchasedCameras_${snapshot.adminId}`, snapshot);
  } catch (e) {
    logger.error(`emitCameraLimit failed: ${e?.message || e}`);
  }
};

// Push an admin's detection licence to their clients. Call after anything that
// changes what they may run. Fire-and-forget — never throws to the caller.
export const emitDetectionLicense = async ({ adminId, userId }) => {
  try {
    if (!io || (!adminId && !userId)) return;
    const snapshot = await getDetectionLicenseSnapshot({ adminId, userId });
    if (!snapshot?.adminId) return;
    io.emit(`detectionLicense_${snapshot.adminId}`, snapshot);
  } catch (e) {
    logger.error(`emitDetectionLicense failed: ${e?.message || e}`);
  }
};

// Tell an admin's open Alert Recipients page that a recipient just verified, so
// the row flips to Verified without a refresh. Admin-scoped event name like the
// emitters above; only the id travels, never the address. Never throws.
export const emitRecipientVerified = ({ adminId, recipientId }) => {
  try {
    if (!io || !adminId) return;
    io.emit(`recipientVerified_${adminId}`, { recipientId: String(recipientId) });
  } catch (e) {
    logger.error(`emitRecipientVerified failed: ${e?.message || e}`);
  }
};

// Tell an admin's open Add/Edit User form that the email it is waiting on was
// just verified. Only the verification id travels (every socket receives the
// event), never the address. Never throws.
export const emitUserEmailVerified = ({ adminId, verificationId }) => {
  try {
    if (!io || !adminId) return;
    io.emit(`userEmailVerified_${adminId}`, { id: String(verificationId) });
  } catch (e) {
    logger.error(`emitUserEmailVerified failed: ${e?.message || e}`);
  }
};

// Tell connected clients only after a permission change actually stopped a
// running detector. This is separate from the licence snapshot: snapshots are
// also sent for grants and harmless edits, which must not show a closure modal.
const emitPermissionClosure = ({ adminId, settingType, closedCameras, reason }) => {
  if (!io || !adminId || !settingType || !closedCameras?.length) return;
  io.emit(`detectionPermissionClosed_${adminId}`, {
    settingType,
    detectionName: DETECTION_TYPES[settingType] || settingType,
    cameras: closedCameras,
    reason,
    closedAt: new Date().toISOString(),
  });
};

export const initSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: "*", // Replace with your allowed origin(s)
      methods: ["GET", "POST"],
    },
  });

  // JWT-based authentication middleware
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Authentication token missing"));
    }

    try {
      const secret = config.get("jwt.secretKey"); // or process.env.JWT_SECRET
      const decoded = jwt.verify(token, secret);
      if (decoded.tokenType === 'mobile-embed') return next(new Error('Embedded pages use HTTP session checks'));
      socket.user = decoded; // Attach decoded payload (e.g., user ID/email)
      if (decoded?.tokenType === "raspberry-pi") {
        const { claims } = await validateStationToken(token);
        socket.user = claims;
        return next();
      }
      if (decoded.tokenType === 'browser-access') {
        const session = await sessionModel.findOne({ sessionId: decoded.sessionId, status: 'active', adminId: decoded.adminId, memberId: decoded.memberId || null }).lean();
        if (!session) return next(new Error('Session is no longer active'));
        socket.handshake.auth.sessionId = decoded.sessionId;
      }
      checkActivePlanSocket(socket, next)
    } catch (err) {
      return next(new Error("Invalid or expired token"));
    }
  });

  

  // Bridge superadmin -> client for live purchasedCameras changes. The
  // superadmin service updates the limit in its own process and publishes on
  // Redis; we re-emit it over the socket so connected clients update the
  // remaining-camera count without a refresh. A separate (duplicated)
  // connection is required because a subscribed ioredis client can't run
  // other commands.
  try {
    const sub = redis.duplicate();
    sub.subscribe(
      "purchasedCameras:update",
      "detectionAllocation:update",
      "moduleConfig:update",
      "detectionDisplayNames:update",
      "detectionCatalog:sync",
      (err) => {
        if (err) logger.error(`Failed to subscribe superadmin channels: ${err.message}`);
      },
    );
    sub.on("message", async (channel, message) => {
      try {
        // The superadmin pressed Sync detections. Re-publish the catalog from
        // this backend's constants and re-check it against DS's own detector
        // list — this backend owns both, so the button has to reach it here
        // rather than the superadmin re-reading a stale collection.
        if (channel === "detectionCatalog:sync") {
          const { syncDetectionCatalog } = await import(
            "./core/v2/detectionCatalog/detectionCatalog.service.js"
          );
          const result = await syncDetectionCatalog();
          logger.info(
            `[DETECTION_CATALOG] resync requested by superadmin — ${result.total} types`,
          );
          return;
        }

        const update = JSON.parse(message);
        const { adminId, userId } = update;
        if (!adminId) return;

        if (channel === "detectionDisplayNames:update") {
          io.emit(`detectionDisplayNames_${adminId}`);
          return;
        }

        if (channel === "moduleConfig:update") {
          // Read the current tenant snapshot so delayed messages cannot replay
          // older grants over a more recent super-admin change.
          const admin = await adminModel.findById(adminId).select("moduleConfig").lean();
          if (admin) {
            io.emit(`moduleConfig_${adminId}`, { modules: admin.moduleConfig || {} });
          }
          return;
        }

        if (channel === "purchasedCameras:update") {
          // Recompute the full snapshot so `remaining` reflects current state, and
          // emit the SAME shape as the on-connect snapshot (one frontend listener
          // handles both). Channel keyed by adminId so clients filter to their own.
          const snapshot = await getCameraLimitSnapshot({ adminId, userId });
          io.emit(`purchasedCameras_${adminId}`, snapshot);
          // The camera licence also decides whether the app is usable at all, so
          // a change here can change which detections are enableable.
          await emitDetectionLicense({ adminId, userId });
          return;
        }

        if (channel === "detectionAllocation:update") {
          const {
            scope,
            cameraId,
            settingType,
            enabled,
            revokeRunningDetection,
          } = update;

          // A per-camera assignment uses the same Redis/socket bridge as the
          // licence update. Manually removing a reservation makes the slot
          // flexible and does not stop anything. Allocation trimming sets the
          // explicit revoke flag because that operation removes a usable slot.
          if (scope === "camera") {
            if (
              enabled === false &&
              revokeRunningDetection !== false &&
              cameraId &&
              settingType
            ) {
              const { revokeAllocatedDetectionOnCamera } = await import(
                "./core/v2/clientConfig/detectionLicense.service.js"
              );
              const admin = userId
                ? { user_id: userId }
                : await adminModel.findById(adminId).select("user_id").lean();
              const result = await revokeAllocatedDetectionOnCamera({
                adminId,
                userId: admin?.user_id || userId,
                cameraId,
                settingType,
              });
              emitPermissionClosure({
                adminId,
                settingType,
                closedCameras: result.closedCameras,
                reason: "camera_permission_revoked",
              });
            }

            if (enabled === true && settingType) {
              const { reconcileDetectionCameraAllocation } = await import(
                "./core/v2/clientConfig/detectionLicense.service.js"
              );
              const result = await reconcileDetectionCameraAllocation({
                adminId,
                userId,
                settingType,
              });
              emitPermissionClosure({
                adminId,
                settingType,
                closedCameras: result.closedCameras,
                reason: "camera_permission_reconciled",
              });
            }

            await emitDetectionLicense({ adminId, userId });
            await emitCameraLimit({ adminId, userId });
            return;
          }

          // Movement History reads the saved allocation, so connected clients
          // can hide it before the camera engines finish stopping.
          if (enabled === false && isMovementTrackingSetting(settingType)) {
            await emitDetectionLicense({ adminId, userId });
          }

          // A revoke has to actually stop the engine. The allocation alone only
          // hides the detection from the UI; the CV backend reads channels as a
          // `system` caller and is deliberately unfiltered, so without this the
          // detector kept running and producing incidents with no control left
          // anywhere to switch it off.
          if (enabled === false && settingType) {
            const { revokeDetectionEverywhere } = await import(
              "./core/v2/clientConfig/detectionLicense.service.js"
            );
            const admin = userId
              ? { user_id: userId }
              : await adminModel.findById(adminId).select("user_id").lean();
            const result = await revokeDetectionEverywhere({
              adminId,
              userId: admin?.user_id || userId,
              settingType,
            });
            emitPermissionClosure({
              adminId,
              settingType,
              closedCameras: result.closedCameras,
              reason: "detection_permission_revoked",
            });
          } else if (settingType) {
            const { reconcileDetectionCameraAllocation } = await import(
              "./core/v2/clientConfig/detectionLicense.service.js"
            );
            const result = await reconcileDetectionCameraAllocation({
              adminId,
              userId,
              settingType,
            });
            emitPermissionClosure({
              adminId,
              settingType,
              closedCameras: result.closedCameras,
              reason: "detection_allocation_reconciled",
            });
          }

          // The superadmin granted or revoked a detection. Push the new licence
          // so open clients update without a reload...
          await emitDetectionLicense({ adminId, userId });
          // The revoke above may have freed camera-licence slots, so the camera
          // snapshot the lock reads has to be refreshed too.
          await emitCameraLimit({ adminId, userId });
          // ...and re-broadcast the log configuration, since an unlicensed
          // detection's log page has to disappear with it. Imported lazily:
          // logsConfiguration.service imports sendPayloadToUser from this file,
          // so a static import would be a cycle.
          const { refreshLogsConfiguration } = await import(
            "./core/v2/logsConfiguration/logsConfiguration.service.js"
          );
          await refreshLogsConfiguration(adminId);
        }
      } catch (e) {
        logger.error(`superadmin pub/sub handling error (${channel}): ${e.message}`);
      }
    });
  } catch (e) {
    logger.error(`purchasedCameras subscriber init failed: ${e.message}`);
  }

  // Handle socket connection
  io.on("connection", async (socket) => {
    // logger.info(`✅ Socket connected: ${socket.id}, user:`, socket.user);

    const userId = socket?.user?.user_id || "";
    const adminId = socket?.user?.adminId;
    // client_v2 / client pass their session id on the handshake so we can track
    // per-session (per-tab/device) presence, not just one socket per user.
    const sessionId = String(socket?.handshake?.auth?.sessionId || "").trim();
    const stationId = String(socket?.user?.stationId || "").trim().toLowerCase();

    if (stationId) socket.join(`measurement:${stationId}`);

    if (userId) {
      // Store in Redis
      let ack = await redis.set(`socket:${userId}`, socket.id);
    }

    if (sessionId) {
      // Lets sendSessionRevoked() below find exactly this tab's socket (not
      // just "some socket for this user") so a block/logout issued from
      // Session Management can push straight to the affected browser instead
      // of the client having to poll for it.
      await redis.set(`socket:session:${sessionId}`, socket.id);

      // Mark this session's tab as online now, and keep the session's
      // lastActiveAt fresh so the admin session list's "Last Active" agrees
      // with the new "Online" column.
      await markSessionOnline(sessionId);
      // Track this as one more open tab for this sessionId — the same login
      // can have multiple live sockets (e.g. opened in a second tab), and
      // markSessionOffline() on disconnect only clears presence once every
      // registered socket for this sessionId has disconnected.
      await registerSessionSocket(sessionId);
      sessionModel
        .updateOne({ sessionId }, { $set: { lastActiveAt: new Date() } })
        .catch((e) => logger.error(`[SESSION_PRESENCE] connect lastActiveAt bump failed: ${e?.message || e}`));

      // The tab emits this every ~20s while open; refreshes the presence TTL.
      socket.on("session-heartbeat", async () => {
        await markSessionOnline(sessionId);
        sessionModel
          .updateOne({ sessionId }, { $set: { lastActiveAt: new Date() } })
          .catch((e) => logger.error(`[SESSION_PRESENCE] heartbeat lastActiveAt bump failed: ${e?.message || e}`));
      });
    }

    // Emit the current camera-limit snapshot immediately on (re)connect so the
    // frontend has the initial value without a separate fetch. Same channel the
    // superadmin-update bridge uses, so one listener handles both.
    if (adminId) {
      try {
        const snapshot = await getCameraLimitSnapshot({ adminId, userId });
        socket.emit(`purchasedCameras_${adminId}`, snapshot);
      } catch (e) {
        logger.error(`purchasedCameras connect snapshot failed: ${e.message}`);
      }

      // Same for the detection licence, so a client that was offline while the
      // superadmin changed it is correct the moment it reconnects.
      try {
        const licence = await getDetectionLicenseSnapshot({ adminId, userId });
        if (licence) socket.emit(`detectionLicense_${adminId}`, licence);
      } catch (e) {
        logger.error(`detectionLicense connect snapshot failed: ${e.message}`);
      }
    }

    socket.on("ping", () => {
      socket.emit("pong");
    });

    socket.on("disconnect", async (reason) => {
      // logger.info(`❌ Socket disconnected: ${socket.id}, reason: ${reason}`);
      if (userId) {
        // Delete from Redis
        await redis.del(`socket:${userId}`);
      }
      if (sessionId) {
        // Only clear the registry entry if it still points at THIS socket —
        // a reconnect can already have overwritten it with the new socket.id
        // before this stale disconnect handler runs, and blindly deleting
        // here would erase that newer, still-valid mapping.
        const current = await redis.get(`socket:session:${sessionId}`);
        if (current === socket.id) await redis.del(`socket:session:${sessionId}`);
        // Tab closed / navigated away / network dropped — session is offline
        // immediately (the TTL is only the fallback for when this never fires).
        await markSessionOffline(sessionId);
      }

      // X-Ray mode: close any X-ray session this tab owned.
      //
      // Each one holds a GPU slot on another machine, and the browser is the
      // only side that knows it left. The X-ray service also reaps on missing
      // heartbeats, so this is the fast path rather than the only one —
      // deliberate belt and braces (contract §10: both ends reap).
      //
      // Guarded: with XRAY_ENABLED off, nothing under core/v2/xray is imported
      // and this block costs one boolean check.
      if (isXrayEnabled()) {
        try {
          const { closeXraySessionsForSocket } = await import(
            "./core/v2/xray/xray.reaper.js"
          );
          await closeXraySessionsForSocket(socket.id);
        } catch (e) {
          logger.error(`[XRAY] socket-disconnect cleanup failed: ${e?.message || e}`);
        }
      }
    });
  });
};

export const getIO = () => {
  if (!io) {
    throw new Error("Socket.io not initialized");
  }
  return io;
};

export const sendMeasurement = (stationId, payload) => {
  try {
    const id = String(stationId || "").trim().toLowerCase();
    if (!id) return;
    getIO().to(`measurement:${id}`).emit("measurement", payload);
  } catch (error) {
    logger.error(`Error sending measurement for station ${stationId}: ${error.message}`);
  }
};

/**
 * Emit to exactly the connected socket(s) belonging to `userId`, not a global
 * broadcast. Falls back to a broadcast only when there's no Redis record for
 * the user (e.g. Redis unavailable) so an event is never silently dropped —
 * every listener still filters by the channel name (e.g.
 * `detectionSchedule_${adminId}`), so a fallback broadcast is only ever
 * wasteful, not incorrect.
 */
export const sendPayloadToUser = async (userId, channel, payload) => {
  try {
    const io = getIO();

    // No userId (e.g. an unrecognized-person detection) -> there was never a
    // socket to look up. Broadcast straight away — no warn, this is expected,
    // not an anomaly.
    if (!userId) {
      io.emit(channel, payload);
      return;
    }

    const socketId = await redis.get(`socket:${userId}`);

    if (!socketId) {
      logger.warn(`No active socket found for user ${userId} — broadcasting '${channel}' instead`);
      io.emit(channel, payload);
      return;
    }

    const socket = io.sockets.sockets.get(socketId);
    if (!socket) {
      logger.warn(`Socket ID ${socketId} not found in active connections for user ${userId} — broadcasting '${channel}' instead`);
      io.emit(channel, payload);
      return;
    }

    socket.emit(channel, payload);
    logger.info(`Payload sent to user ${userId} via socket ${socketId} on channel '${channel}'`);
  } catch (error) {
    logger.error(`Error sending payload to user ${userId} on channel '${channel}': ${error.message}`);
  }
};

/**
 * Push an instant "your session was blocked/logged-out" notice to exactly the
 * browser tab holding `sessionId`, so IsAuth.jsx can sign it out immediately
 * instead of relying on the SESSION_CHECK_INTERVAL_MS poll (which meant every
 * open tab re-validated its full token every 15s regardless of whether
 * anything had changed — a lot of needless traffic for something that, in the
 * overwhelming majority of ticks, never happens). Call this from
 * sessions.service.js wherever a session's status flips to blocked/logged_out
 * (updateSessionStatus, blockDevice). Silent no-op if the tab isn't currently
 * connected — it will simply see the new status on its next page load/request.
 */
export const sendSessionRevoked = async (sessionId, { code, message } = {}) => {
  try {
    if (!sessionId) return;
    const io = getIO();
    const socketId = await redis.get(`socket:session:${sessionId}`);
    if (!socketId) return;

    const socket = io.sockets.sockets.get(socketId);
    if (!socket) return;

    socket.emit("session-revoked", { code, message });
  } catch (error) {
    logger.error(`Error sending session-revoked for session ${sessionId}: ${error.message}`);
  }
};
