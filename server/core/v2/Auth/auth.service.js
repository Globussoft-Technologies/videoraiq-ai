import { subscriptionHasStarted } from '../../../services/subscriptionStart.js';
import { loadAmemberSubscriptions } from '../../../services/amemberSubscriptionAccess.js';
import { subscriptionSnapshotUpdate } from '../../../services/subscriptionSnapshot.js';
import { issueBrowserTokens, refreshBrowserTokens, logoutBrowserSession } from './refreshToken.service.js';
import { generateToken } from "../../../middlewares/decodeToken.js";
import { grantPlanDefaultCameras } from "../clientConfig/detectionLicense.service.js";
import { encrypt } from "../../../utils/cryptoUtils.js";
import logger from "../../../utils/logger.js";
import { resolveAdminEndpoints } from "../../../utils/adminEndpoints.js";
import { stopAllStreams } from "../../../utils/stopStreams.js";
import { expireSubscription, activateSubscription } from "../../../services/subscriptionExpiry.js";
import config from "config";
import jwt from "jsonwebtoken";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import axios from "axios";
import { aiAuthHeaders } from "../../../utils/aiAuthHeaders.js";
import Admin from "../admin/admin.model.js";
import dashboardSidebarModel from "../dashboard/dashboardSidebar.model.js";
import { Incident } from "../incidents/incidents.model.js";
import adminModel from "../admin/admin.model.js";
import rolesModel from "../roles/roles.model.js";
import {
  adminConfig,
  completeConfig,
  LOG_PERMISSION_KEYS,
  readConfig,
  writeConfig,
} from "../permission/permissions.config.js";
import { reconcileDefaultRolesOnLogin } from "../roles/defaultRoles.sync.js";
import permissionModel from "../permission/permissions.model.js";
import locationModel from "../locations/location.model.js";
import authorizedUsersModel from "../authorizedUsers/authorizedUsers.model.js";
import { storedAttendanceCameraAssignments, validateAttendanceCameraAssignments } from "../authorizedUsers/attendanceCameraAssignments.js";
import NVRModel from "../NVR/nvr.model.js";
import sessionsService from "../sessions/sessions.service.js";
import usersModel from "../users/users.model.js";
import amemberWebhookEventModel from "./amemberWebhookEvent.model.js";
import { purgeAmemberTenantData } from "./amemberTenantDeletion.service.js";
import { autoSyncLocations, syncPermissionLocations, syncStevinrockLogPermissions, syncAlertsAnalyticsPermissions } from "../../../utils/helperFunctions.js";
const backendToken = config.get("Backend.token");
const detectionHost = config.get("PythonService.detectionUrl");
const APP_ENV = config.get("APP_ENV");
const envClaims = (admin) => {
  // appEnv on the admin is an optional per-tenant override. New admins and
  // admins whose override was cleared inherit the backend deployment mode.
  const appEnv = admin?.appEnv || APP_ENV;
  return {
    appEnv,
    VITE_LOCAL_SETUP: appEnv === "local" || appEnv === "onprem",
  };
};
const DEFAULT_FETCH_TIMEOUT_MS = 8000;
const AMEMBER_WEBHOOK_MAX_AGE_SECONDS = 5 * 60;
const AMEMBER_WEBHOOK_EVENTS = new Set([
  "user.created",
  "user.updated",
  "user.deleted",
]);

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

class AUTHService {
  constructor() {
    // Initialize configuration values
    this.baseUrl = config.get("aMember.baseUrl");
    this.apiKey = config.get("aMember.apiKey");
    this.secretKey = config.get("jwt.secretKey");
    this.tokenExpiryTime = config.get("jwt.tokenExpiryTime");
    this.customPlanID = config.get("aMember.customPlanID");
    this.topUpPlanID = config.get("aMember.topUpPlanID");
    // config.get() throws on an undefined key, and this constructor runs at
    // module load (export default new AUTHService()). Probing with has() keeps
    // an unconfigured secret a per-route 503 via the guards below instead of a
    // boot failure that takes the whole API down.
    this.impersonationSecret = config.has("aMember.impersonationSecret")
      ? config.get("aMember.impersonationSecret")
      : null;
    this.amemberWebhookSecret = process.env.AMEMBER_WEBHOOK_SECRET ||
      (config.has("aMember.webhookSecret")
        ? config.get("aMember.webhookSecret")
        : config.has("AMEMBER_WEBHOOK_SECRET")
          ? config.get("AMEMBER_WEBHOOK_SECRET")
          : null);
    this.usedImpersonationNonces = new Map();
  }

  _verifyAmemberWebhook(req, nowSeconds = Math.floor(Date.now() / 1000)) {
    if (!this.amemberWebhookSecret) {
      const error = new Error("aMember webhook is not configured");
      error.statusCode = 503;
      throw error;
    }

    // aMember's current hook supports a static shared-secret header and sends
    // its native snake_case user_id. Keep profile fields untrusted: only the ID
    // is consumed, and the authoritative profile is fetched from aMember below.
    const rawSecret = String(req.get?.("x-amember-webhook-secret") || "");
    if (rawSecret) {
      const expected = Buffer.from(String(this.amemberWebhookSecret), "utf8");
      const supplied = Buffer.from(rawSecret, "utf8");
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      ) {
        const error = new Error("Invalid aMember webhook secret");
        error.statusCode = 401;
        throw error;
      }

      const userId = String(req.body?.user_id ?? "").trim();
      if (!/^\d+$/.test(userId)) {
        const error = new Error("Valid user_id is required");
        error.statusCode = 400;
        throw error;
      }

      const action = String(req.body?.action || "sync").trim().toLowerCase();
      if (!["sync", "create", "update", "delete"].includes(action)) {
        const error = new Error("action must be sync, create, update or delete");
        error.statusCode = 400;
        throw error;
      }

      return {
        eventId: null,
        event: action === "delete" ? "user.deleted" : "user.sync",
        userId,
        trackEvent: false,
        action: action === "delete" ? "delete" : "sync",
      };
    }

    const eventId = String(req.body?.eventId || "").trim();
    const event = String(req.body?.event || "").trim();
    const userId = String(req.body?.userId ?? "").trim();
    const timestamp = String(req.get?.("x-amember-timestamp") || "").trim();
    const suppliedHeader = String(req.get?.("x-amember-signature") || "").trim();
    const suppliedHex = suppliedHeader.startsWith("sha256=")
      ? suppliedHeader.slice("sha256=".length)
      : suppliedHeader;

    if (!eventId || eventId.length > 128 || !AMEMBER_WEBHOOK_EVENTS.has(event)) {
      const error = new Error("Invalid aMember webhook event");
      error.statusCode = 400;
      throw error;
    }
    if (!/^\d+$/.test(userId) || !/^\d+$/.test(timestamp)) {
      const error = new Error("Valid userId and timestamp are required");
      error.statusCode = 400;
      throw error;
    }

    const timestampSeconds = Number(timestamp);
    if (
      !Number.isSafeInteger(timestampSeconds) ||
      Math.abs(nowSeconds - timestampSeconds) > AMEMBER_WEBHOOK_MAX_AGE_SECONDS
    ) {
      const error = new Error("Expired aMember webhook timestamp");
      error.statusCode = 401;
      throw error;
    }

    const expected = createHmac("sha256", this.amemberWebhookSecret)
      .update(`${timestamp}.${eventId}.${event}.${userId}`)
      .digest();
    let supplied;
    try {
      supplied = Buffer.from(suppliedHex, "hex");
    } catch (_) {
      supplied = Buffer.alloc(0);
    }
    if (
      !/^[a-f\d]{64}$/i.test(suppliedHex) ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      const error = new Error("Invalid aMember webhook signature");
      error.statusCode = 401;
      throw error;
    }

    return {
      eventId,
      event,
      userId,
      trackEvent: true,
      action: event === "user.deleted" ? "delete" : "sync",
    };
  }

  _safeAmemberWebhookLogValue(value, maxLength = 128) {
    return String(value ?? "unknown").replace(/[\r\n]/g, " ").slice(0, maxLength);
  }

  _amemberWebhookLogContext(req, verified) {
    // These values are safe operational identifiers, but they still originate
    // outside this process. Strip line breaks to prevent forged multiline log
    // entries. Never include the signature, timestamp, API key or shared secret.
    const safe = this._safeAmemberWebhookLogValue;
    return {
      eventId: safe(verified?.eventId ?? req.body?.eventId),
      event: safe(
        verified?.event ?? req.body?.event ?? (req.body?.user_id != null ? "user.sync" : null),
        40,
      ),
      userId: safe(verified?.userId ?? req.body?.userId ?? req.body?.user_id, 40),
      sourceIp: safe(req.ip || req.socket?.remoteAddress, 64),
    };
  }

  _logAmemberWebhookFailure(req, verified, statusCode, stage, message) {
    const { eventId, event, userId, sourceIp } = this._amemberWebhookLogContext(
      req,
      verified,
    );
    const detail = this._safeAmemberWebhookLogValue(message, 500);
    const line =
      `[AMEMBER_WEBHOOK_FAILED] stage=${this._safeAmemberWebhookLogValue(stage, 40)} ` +
      `status=${statusCode} ` +
      `eventId=${eventId} event=${event} userId=${userId} sourceIp=${sourceIp} ` +
      `error=${detail}`;

    if (statusCode >= 500) logger.error(line);
    else logger.warn(line);
  }

  _logAmemberWebhookSuccess(req, verified, status, adminId) {
    const { eventId, event, userId, sourceIp } = this._amemberWebhookLogContext(
      req,
      verified,
    );
    logger.info(
      `[AMEMBER_WEBHOOK_SYNCED] status=${status} eventId=${eventId} event=${event} ` +
        `userId=${userId} adminId=${this._safeAmemberWebhookLogValue(adminId, 40)} ` +
        `sourceIp=${sourceIp}`,
    );
  }

  async getAmemberUserById(userId) {
    const params = new URLSearchParams({
      _key: this.apiKey,
      "_filter[user_id]": String(userId),
      _count: "1",
    });
    const response = await fetchWithTimeout(`${this.baseUrl}/users?${params}`);
    if (!response.ok) {
      const error = new Error(`aMember user API returned ${response.status}`);
      error.statusCode = 503;
      throw error;
    }

    const result = await response.json();
    const user = Array.isArray(result) ? result[0] : result?.[0];
    if (!user || String(user.user_id) !== String(userId)) {
      const error = new Error("aMember user not found");
      error.statusCode = 404;
      throw error;
    }

    return user;
  }

  async syncAmemberUserWebhook(req, res) {
    let verified;
    let stage = "verification";
    try {
      verified = this._verifyAmemberWebhook(req);

      stage = "replay_check";
      const previousEvent = verified.trackEvent
        ? await amemberWebhookEventModel
            .findOne({ eventId: verified.eventId })
            .lean()
        : null;
      if (previousEvent) {
        if (
          previousEvent.event !== verified.event ||
          previousEvent.userId !== verified.userId
        ) {
          this._logAmemberWebhookFailure(
            req,
            verified,
            409,
            stage,
            "eventId was already used for a different event",
          );
          return res.status(409).json({
            ok: false,
            message: "eventId was already used for a different event",
          });
        }
        this._logAmemberWebhookSuccess(
          req,
          verified,
          "already_synchronized",
          previousEvent.adminId,
        );
        return res.status(200).json({
          ok: true,
          status: "already_synchronized",
          adminId: previousEvent.adminId,
        });
      }

      if (verified.action === "delete") {
        stage = "admin_delete";
        const existingAdmin = await adminModel.findOne({ user_id: verified.userId });
        const adminId = existingAdmin?._id ?? null;
        let deletedRecords = {};

        if (existingAdmin) {
          // Stop services before removing the admin because endpoint resolution
          // can use per-admin overrides stored on this document.
          const streamEndpoints = await resolveAdminEndpoints(existingAdmin._id);
          stopAllStreams(
            existingAdmin._id,
            streamEndpoints,
            "AMEMBER_USER_DELETED",
          );
          const sessionCounts = await sessionsService.deleteAllForAdmin(existingAdmin._id);
          const tenantCounts = await purgeAmemberTenantData(existingAdmin);
          deletedRecords = { ...sessionCounts, ...tenantCounts };
          logger.info(
            `[AMEMBER_TENANT_DATA_DELETED] userId=${this._safeAmemberWebhookLogValue(verified.userId, 40)} ` +
              `adminId=${this._safeAmemberWebhookLogValue(adminId, 40)} ` +
              `counts=${JSON.stringify(deletedRecords)}`,
          );
        }

        // Remove stale create/update delivery records for this user. Otherwise
        // replaying an old event could report success with the now-deleted
        // adminId even though no local admin exists.
        const staleEventResult = await amemberWebhookEventModel.deleteMany({
          userId: verified.userId,
        });
        if (staleEventResult.deletedCount) {
          deletedRecords.webhookEvents = staleEventResult.deletedCount;
        }

        if (verified.trackEvent) {
          stage = "event_record";
          try {
            await amemberWebhookEventModel.create({
              eventId: verified.eventId,
              event: verified.event,
              userId: verified.userId,
              adminId,
            });
          } catch (error) {
            if (error?.code !== 11000) throw error;
          }
        }

        const resultStatus = existingAdmin ? "deleted" : "already_deleted";
        this._logAmemberWebhookSuccess(req, verified, resultStatus, adminId);
        return res.status(200).json({
          ok: true,
          status: resultStatus,
          adminId,
          deletedRecords,
        });
      }

      // The webhook body is only a notification. Profile fields always come
      // from aMember's authenticated API so callers cannot inject local data.
      stage = "amember_user_lookup";
      const userData = await this.getAmemberUserById(verified.userId);
      stage = "admin_sync";
      const registration = await this.registerAdminIfNotExists(userData);
      if (!registration?.ok || !registration?.admin) {
        const message = registration?.error || "Failed to synchronize aMember user";
        this._logAmemberWebhookFailure(req, verified, 409, stage, message);
        return res.status(409).json({
          ok: false,
          message,
        });
      }

      if (verified.trackEvent) {
        stage = "event_record";
        try {
          await amemberWebhookEventModel.create({
            eventId: verified.eventId,
            event: verified.event,
            userId: verified.userId,
            adminId: registration.admin._id,
          });
        } catch (error) {
          // Another instance may have completed the same signed event while this
          // one was fetching aMember. The user upsert is idempotent, so that race
          // is a successful replay rather than an API failure.
          if (error?.code !== 11000) throw error;
        }
      }

      const resultStatus = registration.created ? "created" : "updated";
      this._logAmemberWebhookSuccess(
        req,
        verified,
        resultStatus,
        registration.admin._id,
      );
      return res.status(registration.created ? 201 : 200).json({
        ok: true,
        status: resultStatus,
        adminId: registration.admin._id,
      });
    } catch (error) {
      const statusCode = error?.statusCode || 500;
      this._logAmemberWebhookFailure(req, verified, statusCode, stage, error.message);
      return res.status(statusCode).json({ ok: false, message: error.message });
    }
  }

  _verifyImpersonationToken(token) {
    if (!this.impersonationSecret) throw new Error("Impersonation SSO is not configured");
    const parts = String(token || "").split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error("Invalid impersonation token");

    const expected = createHmac("sha256", this.impersonationSecret).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new Error("Invalid impersonation token signature");
    }

    let payload;
    try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); }
    catch (_) { throw new Error("Invalid impersonation token payload"); }

    const now = Math.floor(Date.now() / 1000);
    if (payload?.purpose !== "videoraiq-admin-impersonation" ||
        !Number.isInteger(payload?.user_id) || !payload?.nonce ||
        !Number.isInteger(payload?.iat) || !Number.isInteger(payload?.exp) ||
        payload.iat > now + 5 || payload.exp < now || payload.exp - payload.iat > 60) {
      throw new Error("Expired or invalid impersonation token");
    }
    for (const [nonce, expiry] of this.usedImpersonationNonces) {
      if (expiry < now) this.usedImpersonationNonces.delete(nonce);
    }
    if (this.usedImpersonationNonces.has(payload.nonce)) throw new Error("Impersonation token has already been used");
    return payload;
  }

  _verifyUserSsoToken(token) {
    if (!this.impersonationSecret) throw new Error("aMember SSO is not configured");
    const parts = String(token || "").split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error("Invalid aMember SSO token");

    const expected = createHmac("sha256", this.impersonationSecret).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new Error("Invalid aMember SSO token signature");
    }

    let payload;
    try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); }
    catch (_) { throw new Error("Invalid aMember SSO token payload"); }

    const now = Math.floor(Date.now() / 1000);
    if (payload?.purpose !== "videoraiq-user-sso" ||
        !Number.isInteger(payload?.user_id) || !String(payload?.login || "").trim() ||
        !payload?.nonce || !Number.isInteger(payload?.iat) || !Number.isInteger(payload?.exp) ||
        payload.iat > now + 5 || payload.exp < now || payload.exp - payload.iat > 60) {
      throw new Error("Expired or invalid aMember SSO token");
    }
    for (const [nonce, expiry] of this.usedImpersonationNonces) {
      if (expiry < now) this.usedImpersonationNonces.delete(nonce);
    }
    if (this.usedImpersonationNonces.has(payload.nonce)) {
      throw new Error("aMember SSO token has already been used");
    }
    return payload;
  }

  async _getAmemberUserForSso(payload) {
    const params = new URLSearchParams({
      _key: this.apiKey,
      "_filter[user_id]": String(payload.user_id),
      _count: "1",
    });
    const response = await fetchWithTimeout(`${this.baseUrl}/users?${params}`);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`aMember user API failed: ${text || response.status}`);
    }

    const users = await response.json();
    const user = Array.isArray(users) ? users[0] : users?.[0];
    if (!user || Number(user.user_id) !== payload.user_id || user.login !== payload.login) {
      throw new Error("aMember SSO identity does not match");
    }

    const access = await this.getAmemberAccessByUserId(payload.user_id);
    return {
      ok: true,
      user_id: Number(user.user_id),
      login: user.login,
      email: user.email,
      name_f: user.name_f || "",
      name_l: user.name_l || "",
      subscriptions: this.extractSubscriptions(access) || {},
    };
  }

  async verifyAmemberSso(req, res) {
    try {
      const payload = this._verifyUserSsoToken(req.body?.token);
      const userData = await this._getAmemberUserForSso(payload);
      this.usedImpersonationNonces.set(payload.nonce, payload.exp);

      req.body = {
        ...req.body,
        login: userData.login,
        pass: "__signed_amember_sso__",
      };
      req.amemberSsoUserData = userData;

      return this.verifyUser(req, res);
    } catch (error) {
      logger.warn("aMember user SSO rejected:", error.message);
      const configurationError = error.message === "aMember SSO is not configured";
      return res.status(configurationError ? 503 : 403).json({ ok: false, message: error.message });
    }
  }

  async verifyImpersonation(req, res) {
    try {
      const payload = this._verifyImpersonationToken(req.body?.token);
      const admin = await adminModel.findOne({ user_id: payload.user_id });
      if (!admin || admin.login !== payload.login) {
        return res.status(403).json({ ok: false, message: "Dashboard user not found" });
      }
      const access = await this.getAmemberAccessByUserId(payload.user_id);
      const subscriptions = this.extractSubscriptions(access);
      if (!this.isPlanActive({ subscriptions })) {
        return res.status(403).json({ ok: false, expired: true, message: "Subscription is not active" });
      }
      const tokenPayload = {
        status: true, user_id: Number(payload.user_id), login: admin.login,
        adminId: admin._id, orgId: admin.orgId,
        user_name: `${admin.name_f ?? ""} ${admin.name_l ?? ""}`.trim(),
        user_email: admin.email, name_f: admin.name_f ?? "", name_l: admin.name_l ?? "",
        userSubscriptionType: subscriptions, created_from: "EMP",
        impersonatedByAdminId: payload.admin_id,
        enablePhoneRecipients: config.get("enablePhoneRecipients"),
        streamHost: `${(admin.streamHost || config.get("RTSPStream.host")).replace(/\/+$/, "")}/`,
        ...envClaims(admin),
      };
      this.usedImpersonationNonces.set(payload.nonce, payload.exp);

      // Unlike verifyUser (by-login-pass/by-amember-sso-token), this endpoint never
      // went through Session Management at all — no device-block check, no session
      // row created, so an admin who logs in via an impersonation link could never
      // appear in the admin session list, could never show "Online" (no sessionId
      // to hand the socket), and a superadmin's block/logout on that admin could
      // never reach their browser (IsAuth.jsx's 15s recheck has no sessionId to
      // send, so enforceRequestSession never runs for them).
      const sessionAccess = await sessionsService.ensureDeviceCanLogin(req, tokenPayload);
      if (!sessionAccess.allowed) {
        return res.status(sessionAccess.statusCode).json({ ok: false, ...sessionAccess.body });
      }

      // Key login must recover the persisted expiry barrier just like normal
      // login, before the dashboard starts making protected API requests.
      await activateSubscription(admin, subscriptions);

      let dashboardToken = generateToken(tokenPayload, this.secretKey, this.tokenExpiryTime);
      const session = sessionsService.toClient(await sessionsService.createForLogin(req, tokenPayload));
      dashboardToken = await issueBrowserTokens(req, res, tokenPayload, session, dashboardToken);
      return res.status(200).json({
        ok: true,
        msg: "User impersonation verified",
        token: dashboardToken,
        user: tokenPayload,
        sessionId: session?.sessionId || null,
        session,
      });
    } catch (error) {
      logger.warn("Impersonation SSO rejected:", error.message);
      const configurationError = error.message === "Impersonation SSO is not configured";
      return res.status(configurationError ? 503 : 403).json({ ok: false, message: error.message });
    }
  }

  extractSubscriptions(accessResponse, now = new Date()) {
    const subscriptions = {};

    for (const key in accessResponse) {
      if (key === "_total") continue;

      const record = accessResponse[key];
      if (!subscriptionHasStarted(record, now)) continue;
      const productId = record.product_id;
      const expireDate = record.expire_date;

      if (
        !subscriptions[productId] ||
        new Date(expireDate) > new Date(subscriptions[productId])
      ) {
        subscriptions[productId] = expireDate;
      }
    }

    return subscriptions;
  }

  async getAmemberAccessByUserId(userId) {
    const url =
      `${this.baseUrl}/access` +
      `?_key=${this.apiKey}` +
      `&_filter[user_id]=${userId}`;
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`aMember access API failed: ${text}`);
    }

    return response.json();
  }

  // isPlanActive(user) {
  //   const subscription = user.userSubscriptionType || user.subscriptions;

  //   // Check if the subscription is empty or invalid
  //   if (!subscription || Object.keys(subscription).length === 0) {
  //     return false;
  //   }

  //   // Get the subscription date (assuming only one entry in the object)
  //   const subscriptionDate = new Date(Object.values(subscription)[0]);

  //   // Set expiry time to 23:59:59.999 UTC of the expiry date
  //   const expiryUTC = Date.UTC(
  //     subscriptionDate.getUTCFullYear(),
  //     subscriptionDate.getUTCMonth(),
  //     subscriptionDate.getUTCDate(),
  //     23, 59, 59, 999
  //   );

  //   const nowUTC = Date.now(); // current UTC time in ms

  //   return nowUTC <= expiryUTC;
  // }
  isPlanActive(user) {
    const subscriptions = user.userSubscriptionType || user.subscriptions;

    if (!subscriptions || typeof subscriptions !== "object") {
      return false;
    }

    const nowUTC = Date.now();

    return Object.values(subscriptions).some((expiryDate) => {
      if (!expiryDate) return false;

      const date = new Date(expiryDate);
      if (isNaN(date)) return false;

      const expiryUTC = Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
        23,
        59,
        59,
        999
      );

      return nowUTC <= expiryUTC;
    });
  }

  // Picks the latest expiry date and its plan/product id from a subscriptions map
  _resolveLatestSubscription(subscriptions) {
    if (!subscriptions || typeof subscriptions !== "object") return null;

    let latest = null;
    for (const [plan, expiry] of Object.entries(subscriptions)) {
      if (!expiry) continue;
      const date = new Date(expiry);
      if (isNaN(date)) continue;

      // Normalize to UTC end-of-day ISO (matches isPlanActive semantics).
      const utcEndOfDay = new Date(
        Date.UTC(
          date.getUTCFullYear(),
          date.getUTCMonth(),
          date.getUTCDate(),
          23,
          59,
          59,
          999
        )
      ).toISOString();

      if (!latest || new Date(utcEndOfDay) > new Date(latest.expiry)) {
        latest = { plan, expiry: utcEndOfDay };
      }
    }
    return latest;
  }

  async getAmemberProductNameFromInvoices(userId, productId) {
    if (!userId) return null;

    const userParams = new URLSearchParams({
      _key: this.apiKey,
      "_filter[user_id]": String(userId),
      "_nested[]": "invoices",
      _count: "1",
    });
    const userResponse = await fetchWithTimeout(
      `${this.baseUrl}/users?${userParams}`
    );
    if (!userResponse.ok) {
      throw new Error(`aMember user invoices API returned ${userResponse.status}`);
    }

    const users = await userResponse.json();
    const invoices = [...(users?.[0]?.nested?.invoices || [])].sort(
      (left, right) => Number(right.invoice_id) - Number(left.invoice_id)
    );

    for (const invoice of invoices) {
      const invoiceParams = new URLSearchParams({ _key: this.apiKey });
      const invoiceResponse = await fetchWithTimeout(
        `${this.baseUrl}/invoices/${encodeURIComponent(invoice.invoice_id)}?${invoiceParams}`
      );
      if (!invoiceResponse.ok) continue;

      const invoiceResult = await invoiceResponse.json();
      const invoiceRecord = Array.isArray(invoiceResult)
        ? invoiceResult[0]
        : invoiceResult?.[0] || invoiceResult;
      const product = invoiceRecord?.nested?.["invoice-items"]?.find(
        (item) => String(item?.item_id) === String(productId)
      );
      if (product?.item_title) return product.item_title;
    }

    return null;
  }

  async getCurrentPlanDetails(
    subscriptions,
    userId,
    bypassUser = null
  ) {
    const currentSubscription = this._resolveLatestSubscription(subscriptions);
    if (!currentSubscription) return null;

    const rawProductId = String(currentSubscription.plan);
    const numericProductId = Number.parseInt(rawProductId, 10);
    const id = Number.isNaN(numericProductId) ? rawProductId : numericProductId;

    if (bypassUser) {
      return {
        id,
        name: bypassUser.planName || bypassUser.plan || "Bypass plan",
        expiresAt: currentSubscription.expiry,
      };
    }

    let productLookupError = null;
    try {
      const params = new URLSearchParams({ _key: this.apiKey });
      const response = await fetchWithTimeout(
        `${this.baseUrl}/products/${encodeURIComponent(rawProductId)}?${params}`
      );

      if (!response.ok) {
        throw new Error(`aMember product API returned ${response.status}`);
      }

      const result = await response.json();
      const product = Array.isArray(result) ? result[0] : result?.[0] || result;
      const name = product?.title || product?.name;
      if (name) {
        return { id, name, expiresAt: currentSubscription.expiry };
      }
    } catch (error) {
      productLookupError = error;
    }

    // Existing deployments may not grant products:get to the aMember API key.
    // Invoice items contain the same product title, so use the permissions the
    // login integration already has as a backward-compatible fallback.
    try {
      const name = await this.getAmemberProductNameFromInvoices(
        userId,
        rawProductId
      );
      if (name) {
        return { id, name, expiresAt: currentSubscription.expiry };
      }
    } catch (error) {
      logger.warn(
        `Unable to load aMember product ${rawProductId} from invoices: ${error.message}`
      );
    }

    // Product metadata must not make an otherwise valid login fail. The ID
    // and expiry still identify the current plan if aMember is unavailable.
    if (productLookupError) {
      logger.warn(
        `Unable to load aMember product ${rawProductId}: ${productLookupError.message}`
      );
    }
    return { id, name: null, expiresAt: currentSubscription.expiry };
  }

  async persistSubscriptionSnapshot(
    adminId,
    subscriptions,
    currentPlan,
    source = "amember_login",
  ) {
    if (!adminId) return;

    await adminModel.updateOne(
      { _id: adminId },
      { $set: subscriptionSnapshotUpdate(subscriptions, { currentPlan, source }) },
    );
  }

  // POST a license payload to a single endpoint. Best-effort: never throws.
  async _postAdminLicense(url, payload) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...aiAuthHeaders({ admin: true }),
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        logger.error(
          `registerAdminLicense failed for ${url} (${response.status}): ${text}`
        );
      }
    } catch (error) {
      // Swallow all errors — license registration is best-effort.
      logger.error(
        `registerAdminLicense error for ${url}:`,
        error?.message || error
      );
    }
  }

  // Upsert the admin's license on both AI services.
  // Fire-and-forget: this must never throw or block the auth flow.
  async registerAdminLicense(adminData, userData) {
    if (process.env.XRAY_LOCAL_TEST_MODE === 'true') return;
    try {
      const adminId = adminData?._id?.toString?.() || adminData?._id;
      if (!adminId) return;

      const latest = this._resolveLatestSubscription(userData?.subscriptions);
      if (!latest) return;

      const payload = {
        admin_id: adminId,
        expiry: latest.expiry,
      };

      const { detectionUrl, attendanceUrl } = await resolveAdminEndpoints(adminId);
      const endpoints = [
        `${detectionUrl.replace(/\/+$/, "")}/admins/register`,
        `${attendanceUrl.replace(/\/+$/, "")}/api/v1/admins/register`,
      ];

      // Both run independently; one failing never affects the other.
      await Promise.allSettled(
        endpoints.map((url) => this._postAdminLicense(url, payload))
      );
    } catch (error) {
      logger.error("registerAdminLicense error:", error?.message || error);
    }
  }

  // Mint an admin JWT valid for `days` days (1-5) carrying the SAME payload
  // fields as the login token (verifyUser), then AES-encrypt it so the frontend
  // (sharing ENCRYPTION_KEY/IV) can decrypt. Subscriptions/plan come from
  // aMember by user_id (login uses the password-based check; here we resolve the
  // same data without a password). The link is always scoped to the
  // authenticated admin.
  async generateAdminToken(req, res) {
    try {
      const days = parseInt(req.body?.days, 10);
      if (!Number.isInteger(days) || days < 1 || days > 5) {
        return res.status(400).json({ ok: false, msg: "days must be an integer between 1 and 5" });
      }

      const requester = req?.verified?.userData;
      if (requester?.registrationLinkId || requester?.userRegistrByLink) {
        return res.status(403).json({ ok: false, msg: "Registration links require dashboard access" });
      }
      const authenticatedAdminId = requester?.adminId;
      const adminId = req.body?.adminId || authenticatedAdminId;
      if (!adminId || !/^[a-f\d]{24}$/i.test(String(adminId))) {
        return res.status(400).json({ ok: false, msg: "A valid adminId is required" });
      }
      if (String(adminId) !== String(authenticatedAdminId)) {
        return res.status(403).json({ ok: false, msg: "You can only generate your own registration link" });
      }

      const admin = await adminModel.findById(adminId).lean();
      if (!admin) {
        return res.status(404).json({ ok: false, msg: "Admin not found" });
      }

      const { assignments: cameraAssignments, error: cameraError } = await validateAttendanceCameraAssignments(
        req.body, admin, req.verified
      );
      if (cameraError) return res.status(400).json({ ok: false, msg: cameraError });

      // Subscriptions from aMember by user_id (no password needed).
      let subscriptions = {};
      try {
        const access = await this.getAmemberAccessByUserId(admin.user_id);
        subscriptions = this.extractSubscriptions(access) || {};
      } catch (e) {
        logger.error(`generateAdminToken subscriptions(${admin.user_id}): ${e.message}`);
      }

      // Identical field set to the login token (verifyUser).
      // Give a trial client their plan's default camera allowance the first
      // time they log in. Subscriptions are already fetched for the token, so
      // no extra aMember call, and it is one-time — a superadmin's later
      // change to the licence is never undone.
      const effectiveCameras = await grantPlanDefaultCameras(admin, subscriptions);

      const tokenPayload = {
        status: true,
        user_id: admin.user_id,
        login: admin.login,
        adminId: admin._id,
        orgId: admin.orgId,
        user_name: (admin.name_f ?? "") + " " + (admin.name_l ?? ""),
        user_email: admin.email,
        name_f: admin.name_f ?? "",
        name_l: admin.name_l ?? "",
        userSubscriptionType: subscriptions,
        created_from: "EMP",
        enablePhoneRecipients: config.get("enablePhoneRecipients"),
        // Superadmin-set camera limit, so the client has it immediately at
        // login instead of a stale 0 baked into this token.
        purchasedCameras: effectiveCameras,
        streamHost: `${(admin.streamHost || config.get("RTSPStream.host")).replace(/\/+$/, "")}/`,
        ...envClaims(admin),
        registrationLinkId: randomUUID(),
        userRegistrByLink: true,
      };

      // firstIncidentCreatedDate — mirrors login (earliest incident overall).
      const firstIncident = await Incident.aggregate([
        { $sort: { createdAt: 1 } },
        { $project: { timeOfIncident: 1 } },
      ]);
      tokenPayload.firstIncidentCreatedDate = firstIncident?.length
        ? firstIncident[0]?.timeOfIncident
        : "no Incidents found to provide firstIncidentCreatedDate";

      // Plan details — same conditional on the first subscription id as login.
      const firstSub = Object.keys(subscriptions)[0];
      try {
        if (firstSub == this.customPlanID) {
          tokenPayload.customPlan = await this.getCustomPlanDetails(admin.user_id);
          tokenPayload.applyCustomPlan = true;
        } else if (firstSub == this.topUpPlanID) {
          tokenPayload.topUpPlan = await this.getTopUpPlanDetails(admin.user_id);
          tokenPayload.applyTopUpPlan = true;
        }
      } catch (e) {
        logger.error(`generateAdminToken plan(${admin.user_id}): ${e.message}`);
      }

      const jwtToken = generateToken(tokenPayload, this.secretKey, `${days}d`);
      const token = encrypt(jwtToken); // frontend decrypts with the shared ENCRYPTION_KEY/IV
      const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

      await adminModel.updateOne(
        { _id: adminId },
        {
          $set: {
            registrationLink: {
              token,
              linkId: tokenPayload.registrationLinkId,
              expiresAt,
              ...cameraAssignments,
            },
          },
        }
      );

      return res.status(200).json({
        ok: true,
        msg: "Admin token generated",
        token,
        days,
        expiresAt,
        cameraAssignments,
        user: tokenPayload,
      });
    } catch (err) {
      logger.error(`generateAdminToken: ${err.message}`);
      return res.status(500).json({ ok: false, msg: "Failed to generate admin token" });
    }
  }

  async getRegistrationLink(req, res) {
    try {
      const requester = req?.verified?.userData;
      const adminId = requester?.adminId;
      const admin = await adminModel.findById(adminId).select("registrationLink").lean();
      const link = admin?.registrationLink;

      if (!link?.token || !link?.expiresAt || new Date(link.expiresAt).getTime() <= Date.now()) {
        if (link?.token) {
          await adminModel.updateOne({ _id: adminId }, { $unset: { registrationLink: 1 } });
        }
        return res.status(200).json({ ok: true, link: null });
      }

      return res.status(200).json({
        ok: true,
        link: {
          token: link.token,
          expiresAt: link.expiresAt,
          ...(!requester?.registrationLinkId && !requester?.userRegistrByLink && {
            cameraAssignments: storedAttendanceCameraAssignments(link),
          }),
        },
      });
    } catch (err) {
      logger.error(`getRegistrationLink: ${err.message}`);
      return res.status(500).json({ ok: false, msg: "Failed to fetch registration link" });
    }
  }

  async terminateRegistrationLink(req, res) {
    try {
      const adminId = req?.verified?.userData?.adminId;
      await adminModel.updateOne({ _id: adminId }, { $unset: { registrationLink: 1 } });
      return res.status(200).json({ ok: true, msg: "Registration link terminated" });
    } catch (err) {
      logger.error(`terminateRegistrationLink: ${err.message}`);
      return res.status(500).json({ ok: false, msg: "Failed to terminate registration link" });
    }
  }

  async revokeDetectionService(secretKey) {
    try {
      if (!secretKey) {
        throw new Error("secretKey is required for revoke operation");
      }

      const payload = {
        secret_key: secretKey,
      };

      const response = await axios.post(`${detectionHost}/revoke`, payload, {
        headers: {
          "Content-Type": "application/json",
          ...aiAuthHeaders(),
        },
        timeout: 5000, // optional: short timeout since service will die
      });

      return response.data;
    } catch (error) {
      logger.error(
        "Error revoking service:",
        error?.response?.data || error.message
      );
      throw error;
    }
  }

  async revokeAttendanceService(secretKey) {
    try {
      if (!secretKey) {
        throw new Error("secretKey is required for revoke operation");
      }

      const response = await axios.post(
        `${detectionHost}/system/revoke`,
        {}, // no body
        {
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
            "X-Revoke-Secret": secretKey,
          },
          timeout: 5000, // service will shut down quickly
        }
      );

      return response.data;
    } catch (error) {
      logger.error(
        "Error revoking service:",
        error?.response?.data || error.message
      );
      throw error;
    }
  }

  transformData(input) {
    const defaults = {
      planDetails: {
        name: "Basic Monitoring Plan",
        description:
          "Provides essential access to CCTV camera feeds with limited video storage, motion detection, and real-time alerts.",
        access: "Basic Monitoring",
        cameraFeeds: "Live view from connected cameras",
        motionDetection: "Enabled with basic sensitivity settings",
        price: " ",
        topPlan: false,
        more: "Includes access to basic video playback, email alerts, and limited cloud storage.",
      },
      "Connected Cameras": 4,
      "Video Storage (Days)": 7,
      "Storage Type": ["Local", "Cloud"],
      "Motion Detection": true,
      "Real-Time Alerts": true,
      "Remote Access": true,
      "Playback & History": true,
      "Activity Logs": true,
      "User Access Management": true,
      "Camera Health Monitoring": true,
      "Cloud Backup": false,
      "AI-Based Intrusion Detection": false,
      "Integration with Smart Devices": false,
      "Video Quality": "720p",
      "Mobile App Support": true,
      "Geofencing Alerts": false,
      "Night Vision Support": true,
      "Two-Way Audio": false,
      "Analytics Dashboard": false,
    };

    const result = { ...defaults };

    for (const key in input) {
      const item = input[key];

      if (key === "planDetails" && typeof item === "object") {
        result.planDetails = {
          ...defaults.planDetails,
          ...item,
        };
      } else if (key === "Storage Type" && Array.isArray(item)) {
        result["Storage Type"] =
          item.length > 0 ? item : defaults["Storage Type"];
      } else if (key === "Connected Cameras" || key === "Video Storage (Days") {
        const numValue = Number(item);
        if (!isNaN(numValue)) {
          result[key] = numValue;
        }
      } else if (key === "Video Quality") {
        result["Video Quality"] =
          typeof item === "string" && item.trim() !== ""
            ? item
            : defaults["Video Quality"];
      } else if (
        typeof defaults[key] === "boolean" &&
        (item === true || item === false)
      ) {
        result[key] = item;
      }
    }

    return result;
  }

  transformTopUpData(input) {
    const defaults = {
      planDetails: {
        name: "Basic Monitoring Plan",
        description:
          "Provides essential access to CCTV camera feeds with limited video storage, motion detection, and real-time alerts.",
        access: "Basic Monitoring",
        cameraFeeds: "Live view from connected cameras",
        motionDetection: "Enabled with basic sensitivity settings",
        price: " ",
        topPlan: false,
        more: "Includes access to basic video playback, email alerts, and limited cloud storage.",
      },
      "Connected Cameras": 4,
      "Video Storage (Days)": 7,
      "Storage Type": ["Local", "Cloud"],
      "Motion Detection": true,
      "Real-Time Alerts": true,
      "Remote Access": true,
      "Playback & History": true,
      "Activity Logs": true,
      "User Access Management": true,
      "Camera Health Monitoring": true,
      "Cloud Backup": false,
      "AI-Based Intrusion Detection": false,
      "Integration with Smart Devices": false,
      "Video Quality": "720p",
      "Mobile App Support": true,
      "Geofencing Alerts": false,
      "Night Vision Support": true,
      "Two-Way Audio": false,
      "Analytics Dashboard": false,
    };

    const result = { ...defaults };

    const totalUnitInDollars = Array.isArray(input)
      ? input.reduce((sum, val) => sum + Number(val || 0), 0)
      : 0;

    // Apply top-up based enhancements
    if (totalUnitInDollars >= 10) {
      result["Connected Cameras"] += 2;
    }

    if (totalUnitInDollars >= 20) {
      result["Video Storage (Days)"] += 3;
    }

    if (totalUnitInDollars >= 30) {
      result["Cloud Backup"] = true;
    }

    if (totalUnitInDollars >= 40) {
      result["AI-Based Intrusion Detection"] = true;
    }

    if (totalUnitInDollars >= 50) {
      result["Video Quality"] = "1080p";
    }

    // Optional: Update plan description or price
    result.planDetails.price = `$${totalUnitInDollars}`;
    result.planDetails.description += " | Upgraded via top-up.";

    return result;
  }

  async getTopUpPlanDetails(userId) {
    const testUrl = `${this.baseUrl}/users?_key=${this.apiKey}&_filter[user_id]=${userId}&_nested[]=invoices`;
    const response = await fetch(testUrl);
    const resultData = await response.json();
    let invoiceData = resultData[0]?.nested?.invoices || [];
    if (invoiceData.length > 0) {
      invoiceData = invoiceData.reverse();
    }
    const allCustomOptions = [];

    for (const value of invoiceData) {
      const invoiceId = value.invoice_id;

      const customPlanUrl = `${this.baseUrl}/invoices/${invoiceId}?_key=${this.apiKey}`;
      const resultInvoice = await fetch(customPlanUrl);
      const resultDataInvoice = await resultInvoice.json();

      const customOptions = JSON.parse(
        resultDataInvoice[0]?.nested?.["invoice-items"]?.[0]?.qty || "{}"
      );

      allCustomOptions.push(customOptions);
    }
    const topUpResponse = this.transformTopUpData(allCustomOptions);
    return topUpResponse;
  }

  async getCustomPlanDetails(userId) {
    const testUrl = `${this.baseUrl}/users?_key=${this.apiKey}&_filter[user_id]=${userId}&_nested[]=invoices`;
    const response = await fetch(testUrl);
    const resultData = await response.json();
    let invoiceData = resultData[0]?.nested?.invoices || [];
    if (invoiceData.length > 0) {
      invoiceData = invoiceData.reverse();
    }

    for (const value of invoiceData) {
      const invoiceId = value.invoice_id;
      const customPlanUrl = `${this.baseUrl}/invoices/${invoiceId}?_key=${this.apiKey}`;
      const resultInvoice = await fetch(customPlanUrl);
      const resultDataInvoice = await resultInvoice.json();
      const customOptions = JSON.parse(
        resultDataInvoice[0]?.nested?.["invoice-items"]?.[0]?.options || "{}"
      );

      const invoiceStatus = parseInt(value.status, 10);
      const response = this.transformData(customOptions);
      return response;
    }
  }

  async fetchUserDataByName(loginPass) {
    const url = `${this.baseUrl}/check-access/by-login-pass`;

    const authenticate = async (login) => {
      const params = new URLSearchParams({
        _key: this.apiKey,
        login,
        pass: loginPass.pass,
      });

      const response = await fetchWithTimeout(`${url}?${params}`);
      const result = await response.json();
      if (process.env.XRAY_LOCAL_TEST_MODE === 'true') {
        logger.info('[XRAY TEST AUTH] upstream ' + JSON.stringify({host:new URL(this.baseUrl).hostname,
          status:response.status, ok:result?.ok, code:typeof result?.code==='number' ? result.code : undefined}));
      }
      return result;
    };

    try {
      const suppliedLogin = String(loginPass.login).trim();
      const directResult = await authenticate(suppliedLogin);

      // Some aMember installations are configured to authenticate by email
      // only. In that mode, resolve an exact username match to its aMember
      // email and retry through the same password-validation endpoint.
      if (directResult?.ok || suppliedLogin.includes("@")) {
        return directResult;
      }

      try {
        const userParams = new URLSearchParams({
          _key: this.apiKey,
          "_filter[login]": suppliedLogin,
          _count: "1",
        });
        const userResponse = await fetchWithTimeout(
          `${this.baseUrl}/users?${userParams}`
        );
        const users = await userResponse.json();
        const matchedUser = users?.[0];
        const matchedEmail = matchedUser?.email?.trim();

        if (
          matchedUser?.login === suppliedLogin &&
          matchedEmail &&
          matchedEmail.toLowerCase() !== suppliedLogin.toLowerCase()
        ) {
          return await authenticate(matchedEmail);
        }
      } catch (lookupError) {
        logger.warn(
          "Unable to resolve aMember username during login fallback:",
          lookupError
        );
      }

      return directResult;
    } catch (error) {
      logger.error("Error fetching user data:", error);
      throw error;
    }
  }

  _getBypassUser(login, pass) {
    let bypassUsers = [];
    try { bypassUsers = config.get("bypass_users") || []; } catch (_) {}
return bypassUsers.find(
      (u) => u.login === login && u.pass === pass
    ) || null;
  }

  _buildBypassUserData(bypassUser) {
    // Mimic the aMember response shape so the rest of verifyUser works unchanged
    return {
      ok: true,
      user_id: bypassUser.user_id,
      login: bypassUser.login,
      email: bypassUser.email,
      name_f: bypassUser.name_f || "",
      name_l: bypassUser.name_l || "",
      subscriptions: { bypass: bypassUser.expire },
    };
  }

  async _createAdminCollectionWithRetries(adminId) {
    if (process.env.XRAY_LOCAL_TEST_MODE === 'true') return;
    const { dsAuthUsersAPI } = await resolveAdminEndpoints(adminId);
    let maxRetries = 5;
    while (maxRetries > 0) {
      try {
        const createCollRes = await fetchWithTimeout(`${dsAuthUsersAPI}/create_collection`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ admin_id: adminId.toString() })
        }, 8000);

        if (createCollRes?.status === 201 || createCollRes?.status === 409) {
          return;
        } else if (createCollRes?.status === 400) {
          maxRetries--;
          if (maxRetries === 0) {
            logger.error("Failed to create collection: 400 Bad request after 5 retries.");
          }
        } else {
          logger.error(`Failed to create collection, status: ${createCollRes.status}`);
          return;
        }
      } catch (error) {
        maxRetries--;
        if (maxRetries === 0) {
          logger.error(`Error creating collection: ${error.message}`);
        }
      }
    }
  }

  async authenticateDemoSso(credentials) {
    const denied = () => Object.assign(new Error('Demo access denied'), { status: 403, code: 'DEMO_SSO_ACCESS_DENIED' });
    try {
      if (credentials.accountType === 'employee') {
        const { default: employees } = await import('../users/users.service.js');
        return await employees.validateDemoSso(credentials);
      }
      // Use the real upstream password check, never config bypass_users or impersonation.
      const base = new URL(this.baseUrl);
      if (base.protocol !== 'https:') throw new Error('HTTPS required');
      const params = new URLSearchParams({ _key: this.apiKey, login: credentials.login, pass: credentials.password });
      const response = await fetchWithTimeout(`${this.baseUrl}/check-access/by-login-pass?${params}`, { redirect: 'error' });
      if (!response.ok) throw new Error('Upstream unavailable');
      const data = await response.json();
      if (data?.ok !== true || !/^[1-9]\d*$/.test(String(data.user_id)) ||
          data.requires2FA || data.requires_2fa || data.mfa_required || data.active === false || data.disabled === true) {
        throw denied();
      }
      const allowed = config.get('allowed_users') || [];
      if ((allowed.length && ![credentials.login, data.login, data.email].some(value => allowed.includes(value))) ||
          !this.isPlanActive(data)) throw denied();
      // Keep the existing-tenant restriction; changing Suite credentials selects
      // another real account, never an arbitrary tenant or a newly provisioned one.
      const admin = await adminModel.findOne({ user_id: String(data.user_id) }).lean();
      if (!admin || admin.active === false) throw denied();
      return { data, adminId: admin._id };
    } catch (error) {
      if (error.code === 'DEMO_SSO_ACCESS_DENIED') throw error;
      throw Object.assign(new Error('Demo authentication unavailable'), { status: 503, code: 'DEMO_SSO_UNAVAILABLE' });
    }
  }

  async verifyDemoSso(req, res, credentials) {
    try {
      if (credentials.accountType === 'employee') {
        const { default: employees } = await import('../users/users.service.js');
        req.body = { usernameOrEmail: credentials.login, password: credentials.password };
        // Set internally from the authenticated encrypted handoff, never req.body.
        req.demoSso = { memberId: credentials.memberId, adminId: credentials.adminId, userId: credentials.userId };
        return await employees.authUserLogin(req, res);
      }
      const { data, adminId } = await this.authenticateDemoSso(credentials);
      if (String(data.user_id) !== credentials.userId || String(adminId) !== credentials.adminId) {
        return res.status(403).json({ success: false, code: 'DEMO_SSO_ACCESS_DENIED' });
      }
      req.body = { login: data.login || credentials.login };
      req.amemberSsoUserData = data;
      req.demoSsoAdminId = adminId;
      return await this.verifyUser(req, res);
    } catch (error) {
      return res.status(error.status || 503).json({ success: false, code: error.code || 'DEMO_SSO_UNAVAILABLE' });
    }
  }

  async verifyUser(req, res) {
    const login = req.body;
    const trustedSsoUserData = req.amemberSsoUserData;
    try {
      if (!trustedSsoUserData && (!login?.login || !login?.pass)) {
        return res.status(403).json({ message: "login and password required" });
      }

      // Bypass aMember for users defined in config bypass_users
      const bypassUser = trustedSsoUserData
        ? null
        : this._getBypassUser(login.login, login.pass);
      let userData;
      if (trustedSsoUserData) {
        userData = trustedSsoUserData;
      } else if (bypassUser) {
        userData = this._buildBypassUserData(bypassUser);
      } else {
        userData = await this.fetchUserDataByName(login);
      }
      if (!userData?.ok) {
        return res.status(403).json({ ...userData });
      }

      const allowed = config.get("allowed_users") || [];
      const allowedIdentifiers = [login.login, userData.login, userData.email];
      if (
        allowed.length > 0 &&
        !allowedIdentifiers.some((identifier) => allowed.includes(identifier))
      ) {
        return res.status(403).json({ message: "Invalid credentials" });
      }

      if (!trustedSsoUserData && !bypassUser && userData.user_id && !this.isPlanActive(userData)) {
        try {
          userData.subscriptions = await loadAmemberSubscriptions(userData.user_id);
        } catch {
          return res.status(503).json({ ok: false, message: "Unable to verify your subscription. Please try again." });
        }
      }

      if (!this.isPlanActive(userData)) {
        // Persist pause intent before stopping detection and face-auth streams.
        // Cleanup failures must not prevent the expired-plan response.
        let inactiveAdminId = null;
        try {
          const expiredAdmin = await adminModel
            .findOne({ email: userData?.email, user_id: userData?.user_id })
            .select("_id")
            .lean();
          if (expiredAdmin?._id) {
            inactiveAdminId = expiredAdmin._id;
            await expireSubscription(expiredAdmin._id);
          }
        } catch (e) {
          logger.error("[PLAN_EXPIRED] stop-all admin lookup failed:", e?.message);
        }

        // Authentication succeeded, but aMember returned no active access.
        // Load access history once so the client can show the latest expiry
        // instead of repeatedly redirecting between aMember and the SPA.
        let knownSubscriptions = userData?.subscriptions || {};
        if (
          Object.keys(knownSubscriptions).length === 0 &&
          userData?.user_id
        ) {
          try {
            const access = await this.getAmemberAccessByUserId(
              parseInt(userData.user_id, 10)
            );
            knownSubscriptions = this.extractSubscriptions(access) || {};
          } catch (error) {
            logger.warn(
              `[AUTH_INACTIVE_PLAN] Could not load access history for ${userData.user_id}: ${error.message}`
            );
          }
        }

        const latest = this._resolveLatestSubscription(knownSubscriptions);
        const isExpired = Boolean(
          latest?.expiry && new Date(latest.expiry).getTime() < Date.now()
        );

        // Replace any previously active snapshot as soon as an authenticated
        // login reports inactive/expired access. Use the login response first;
        // access history is only a fallback for displaying the last expiry.
        if (inactiveAdminId) {
          try {
            await this.persistSubscriptionSnapshot(
              inactiveAdminId,
              knownSubscriptions,
              latest
                ? { id: latest.plan, name: null, expiresAt: latest.expiry }
                : null,
              bypassUser ? "bypass_login" : "amember_login",
            );
          } catch (error) {
            logger.warn(
              `[SUBSCRIPTION_SNAPSHOT] Failed to persist inactive admin ${inactiveAdminId}: ${error.message}`,
            );
          }
        }

        return res.status(403).json({
          ok: false,
          authenticated: true,
          access: false,
          code: -6,
          reason: isExpired ? "subscription_expired" : "subscription_inactive",
          expired: isExpired,
          latestExpiry: latest?.expiry || null,
          msg: isExpired
            ? "Your subscription has expired"
            : "Your account does not have an active subscription",
        });
      }
      // aMember's user_id is the stable identity. Email, login and names are
      // mutable profile fields, so resolve by user_id and refresh those fields
      // on every successful login.
      const adminRegistration = req.demoSsoAdminId
        ? await this.registerAdminIfNotExists(userData, { existingAdminId: req.demoSsoAdminId })
        : await this.registerAdminIfNotExists(userData);
      if (!adminRegistration?.ok || !adminRegistration?.admin) {
        throw new Error(
          adminRegistration?.error || "Failed to synchronize aMember profile"
        );
      }
      const adminData = adminRegistration.admin;

      // ✅ Backfill newly added logsSound field for old users
      if (adminData?._id) {
         await adminModel.updateOne(
           { _id: adminData._id, logsSound: { $exists: false } },
           { $set: { logsSound: false } }
         );
      }

      // ✅ Backfill `onboarded` for admins that predate the guided tour.
      // The absence of the key is what marks a pre-tour row: adminModel.create()
      // in registerAdminIfNotExists applies the schema default, so every admin
      // created from here on persists `onboarded: false` and is skipped by this
      // guard — which is precisely the split we want (existing accounts are
      // treated as already onboarded, brand-new ones get the tour on first login).
      // Guarded so it can never block login.
      try {
        if (adminData?._id) {
          await adminModel.updateOne(
            { _id: adminData._id, onboarded: { $exists: false } },
            { $set: { onboarded: true } }
          );
        }
      } catch (err) {
        logger.error("Error backfilling onboarded flag:", err?.message);
      }

      // ✅ Backfill permission modules added after an admin's configs were
      // seeded. Defaults follow the same shape as the role presets below: admin
      // gets everything, write everything but delete, read view-only, and any
      // custom role starts all-false. Only fills when the key is absent, so an
      // admin's own later change to it is never overwritten. Guarded so it can
      // never block login.
      for (const moduleKey of ["autoEmailReports"]) {
        try {
          if (!adminData?._id) break;
          const presetDefaults = {
            adminPermission: adminConfig[moduleKey],
            writePermission: writeConfig[moduleKey],
            readPermission: readConfig[moduleKey],
          };

          const stalePermissions = await permissionModel.find({
            adminId: adminData._id,
            [`permissionConfig.${moduleKey}`]: { $exists: false },
          });

          for (const perm of stalePermissions) {
            if (!perm.permissionConfig) continue;
            perm.permissionConfig[moduleKey] = {
              ...(presetDefaults[perm.permissionName] || completeConfig[moduleKey]),
            };
            perm.markModified("permissionConfig");
            await perm.save();
          }

          if (stalePermissions.length) {
            logger.info(
              `Backfilled ${moduleKey} permissions for ${stalePermissions.length} config(s) of admin ${adminData._id}`,
            );
          }
        } catch (err) {
          logger.error(`Error backfilling ${moduleKey} permissions:`, err?.message);
        }
      }

      // Refresh the subscription snapshot and queue only saved detector recovery.
      await activateSubscription(adminData, userData?.subscriptions);

      if (adminData?._id) {
        if (bypassUser) {
          void this._createAdminCollectionWithRetries(adminData._id).catch((error) => {
            logger.error(`[BYPASS_USER_PROVISIONING] create_collection failed for ${adminData._id}:`, error?.message);
          });
        } else {
          await this._createAdminCollectionWithRetries(adminData._id);
        }
      }

      const currentPlan = await this.getCurrentPlanDetails(
        userData?.subscriptions,
        userData?.user_id,
        bypassUser
      );

      // Persist the same authenticated aMember subscription state placed in
      // the JWT. Super Admin can then show the current expiry without issuing
      // a second, potentially stale /access request. This cache write must not
      // prevent an otherwise valid user from logging in.
      try {
        await this.persistSubscriptionSnapshot(
          adminData?._id,
          userData?.subscriptions,
          currentPlan,
          bypassUser ? "bypass_login" : "amember_login",
        );
      } catch (error) {
        logger.warn(
          `[SUBSCRIPTION_SNAPSHOT] Failed to persist admin ${adminData?._id}: ${error.message}`,
        );
      }

      // Same one-time plan grant as the other login paths (generateAdminToken,
      // getAmemberUserDetails, v1's verifyUser). This is client_v2's actual
      // login endpoint (POST /auth/by-login-pass) — without this call, a
      // brand-new user's very first token carries purchasedCameras: 0 and
      // never gets defaulted, landing them on the "No Camera License" screen
      // with nothing to recover from.
      const effectiveCameras = await grantPlanDefaultCameras(
        adminData,
        userData?.subscriptions,
      );

      const tokenPayload = {
        status: userData?.ok,
        user_id: userData?.user_id,
        login: userData.login,
        adminId: adminData?._id,
        orgId: adminData?.orgId,
        user_name: (userData.name_f ?? "") + " " + (userData.name_l ?? ""),
        user_email: userData.email,
        name_f: userData?.name_f ?? "",
        name_l: userData?.name_l ?? "",
        userSubscriptionType: userData?.subscriptions,
        currentPlan,
        created_from: "EMP",
        enablePhoneRecipients: config.get("enablePhoneRecipients"),
        // Superadmin-set camera limit, so the client has it immediately at
        // login instead of a stale 0 baked into this token.
        purchasedCameras: effectiveCameras,
        // Resolved RTSP stream host (per-admin override or global default),
        // normalised to always end with a single trailing slash.
        streamHost: `${(adminData?.streamHost || config.get("RTSPStream.host")).replace(/\/+$/, "")}/`,
        ...envClaims(adminData),
      };

      // Presets live in permissions.config.js so that this seeder and
      // POST /roles/sync-defaults can never disagree about what a default role
      // should contain — the sync endpoint exists to repair tenants seeded
      // before a module was added, which only works if both read one list.
      // Create-or-reconcile, both against the same DEFAULT_ROLE_PRESETS.
      //
      // This used to be create-only ("if (!existingRole) … else do nothing"),
      // which is why a module added to permissions.config.js after a tenant was
      // provisioned never reached it: the templates are a stamp copied into the
      // permission document once, not a live reference, so editing them only
      // changed what NEW tenants received. Reconciling here makes the fix
      // automatic on the next login instead of requiring someone to find and
      // press "Sync Default Roles".
      //
      // Cost in the steady state is three findOne calls and zero writes — the
      // diff comes back empty and nothing is saved. It can never block a login:
      // reconcileDefaultRolesOnLogin swallows and logs its own failures.
      await reconcileDefaultRolesOnLogin({
        adminId: adminData?._id,
        userId: adminData?.user_id ?? null,
        logger,
      });

      // ✅ Migrate permissions logs backward compatibility step
      try {
        const permissions = await permissionModel.find({ adminId: adminData?._id });
        let requiresMigration = false;

        for (const perm of permissions) {
          if (perm.permissionConfig && perm.permissionConfig.logs) {
            const logsConfig = perm.permissionConfig.logs;
            

            let isFlat = typeof logsConfig.view === 'boolean';
            // Both the gate and the rebuild below read this one list. They used
            // to be written out separately, so adding a log type to the rebuild
            // without also adding it to the gate meant already-migrated admins
            // never received it — the migration simply never fired for them.
            let isMissingFields = LOG_PERMISSION_KEYS.some(
              (key) => typeof logsConfig[key] === 'undefined'
            );

            // Check if it has the old flat structure or is missing the new logs properties
            if (isFlat || isMissingFields) {
              let basePerms = isFlat
                  ? { view: logsConfig.view, create: logsConfig.create, edit: logsConfig.edit, delete: logsConfig.delete }
                  : (logsConfig.global || logsConfig.accessLogs || { view: false, create: false, edit: false, delete: false });

              // Preserve every existing nested log permission, including keys
              // introduced by client-specific modules, and only backfill the
              // missing canonical keys. Legacy flat CRUD fields are discarded.
              perm.permissionConfig.logs = {
                ...(isFlat ? {} : logsConfig),
                ...Object.fromEntries(
                  LOG_PERMISSION_KEYS.map((key) => [key, logsConfig[key] || { ...basePerms }])
                ),
              };

              perm.markModified('permissionConfig');
              await perm.save();
              requiresMigration = true;
            }
          }
        }
        
        if (requiresMigration) {
          logger.info(`Successfully migrated permission logs config for admin ${adminData?._id}`);
        }
      } catch (err) {
        logger.error("Error migrating permission logs config for admin:", err);
      }

      // ✅ Check if user already exists
      let firstIncidentCreatedDate = [];
      const existingUser = await Admin.findOne({
        user_id: userData?.user_id,
      });

      if (existingUser) {
        let detectionTypes = [
          "lineCrossing",
          "unauthorizedAccess",
          "countPersons",
          "genericObjectDetection",
        ];

        let detectionConfigs = detectionTypes.map((type) => ({
          detectionType: type,
          isEnabled: false, // Default toggle (can be changed)
          allowedDetection: true, // Admin is allowed to view these
        }));

        let isDashboardConfigAvailable = await dashboardSidebarModel.findOne({
          adminId: existingUser?._id,
        });
        if (!isDashboardConfigAvailable) {
          const config = await dashboardSidebarModel.create({
            adminId: existingUser?._id,
            detectionConfigs,
          });
        }
        firstIncidentCreatedDate = await Incident.aggregate([
          { $sort: { createdAt: 1 } },
          {
            $project: {
              timeOfIncident: 1,
            },
          },
        ]);
      }

      // ============================================
      // Auto-Sync Locations Workflow
      // ============================================
      await autoSyncLocations(adminData, userData);
      await syncPermissionLocations(adminData?._id);
      await syncStevinrockLogPermissions(adminData?._id);
      await syncAlertsAnalyticsPermissions(adminData?._id);
      // ============================================

      tokenPayload.firstIncidentCreatedDate = firstIncidentCreatedDate?.length
        ? firstIncidentCreatedDate[0]?.timeOfIncident
        : "no Incidents found to provide firstIncidentCreatedDate";

      const sessionAccess = await sessionsService.ensureDeviceCanLogin(req, tokenPayload);
      if (!sessionAccess.allowed) {
        return res.status(sessionAccess.statusCode).json({ statusCode: sessionAccess.statusCode, body: sessionAccess.body });
      }

      let jwtToken = "";

      if (Object.keys(userData.subscriptions)[0] == this.customPlanID) {
        tokenPayload.customPlan = await this.getCustomPlanDetails(
          userData?.user_id
        );
        tokenPayload.applyCustomPlan = true;
        jwtToken = generateToken(
          tokenPayload,
          this.secretKey,
          this.tokenExpiryTime
        );
      } else if (
        Object.keys(userData?.subscriptions)?.[0] == this.topUpPlanID
      ) {
        tokenPayload.topUpPlan = await this.getTopUpPlanDetails(
          userData?.user_id
        );
        tokenPayload.applyTopUpPlan = true;

        jwtToken = generateToken(
          tokenPayload,
          this.secretKey,
          this.tokenExpiryTime
        );
      } else {
        jwtToken = generateToken(
          tokenPayload,
          this.secretKey,
          this.tokenExpiryTime
        );
      }

      const session = sessionsService.toClient(await sessionsService.createForLogin(req, tokenPayload));
      jwtToken = await issueBrowserTokens(req, res, tokenPayload, session, jwtToken);
      return res.status(200).json({
        ok: true,
        msg: "User verified",
        token: jwtToken,
        user: tokenPayload,
        sessionId: session?.sessionId || null,
        session,
      });
    } catch (error) {
      console.log(error);
      logger.error(error);
      return res
        .status(500)
        .json({ message: "Failed to fetch user data", error: error.message });
    }
  }
  async decodeToken(req, res) {
    try {
      const token = req.body.token || req.header("x-access-token");
      if (!token) {
        return res
          .status(400)
          .json({ success: false, message: "Token is required" });
      }

      let decoded;

      // Try Python backend service token
      try {
        decoded = jwt.verify(token, backendToken);

        if (decoded?.service === "python-backend") {
          return res.status(200).json({
            success: true,
            type: "service-token",
            data: { ...decoded, user_id: decoded.user_id ? parseInt(decoded.user_id) : decoded.user_id, status: true },
          });
        }
      } catch (err) {}

      // Try main application token
      decoded = jwt.verify(token, this.secretKey);

      const sessionAccess = await sessionsService.enforceRequestSession(req, decoded);
      if (!sessionAccess.allowed) {
        return res.status(sessionAccess.statusCode).json({
          success: false,
          ...sessionAccess.body,
        });
      }

      // The current account state overrides the subscription cached in a JWT.
      // In particular, aMember access may have been deleted since login.
      let renewedToken;
      if (decoded.adminId) {
        const owner = await Admin.findById(decoded.adminId)
          .select('user_id login streamsStopped subscriptionSnapshot subscriptionRecovery').lean();
        const hasStalePlan = decoded.userSubscriptionType && !this.isPlanActive(decoded);
        const needsPlanCheck = owner && (owner.streamsStopped || hasStalePlan);
        if (needsPlanCheck) {
          try {
            const bypass = (config.has('bypass_users') ? config.get('bypass_users') : [])
              .find(item => item.login === owner.login);
            const subscriptions = bypass
              ? { bypass: bypass.expire }
              : /^\d+$/.test(String(owner.user_id))
                ? await loadAmemberSubscriptions(owner.user_id)
                : {};
            if (this.isPlanActive({ subscriptions })) {
              await activateSubscription(owner, subscriptions);
              decoded.userSubscriptionType = subscriptions;
              renewedToken = jwt.sign(decoded, this.secretKey, { algorithm: 'HS512' });
              res.set('Cache-Control', 'no-store');
            }
          } catch {
            return res.status(503).json({
              success: false,
              code: 'SUBSCRIPTION_CHECK_UNAVAILABLE',
              message: 'Unable to verify your subscription. Please try again.',
            });
          }
        }
        if (needsPlanCheck && !renewedToken) {
          return res.status(403).json({
            success: false,
            code: 'SUBSCRIPTION_EXPIRED',
            expired: true,
            message: 'Your subscription is no longer active',
          });
        }
      }

      return res
        .status(200)
        .json({
          success: true,
          type: "user-token",
          ...(renewedToken ? { token: renewedToken } : {}),
          data: { ...decoded, user_id: decoded.user_id ? parseInt(decoded.user_id) : decoded.user_id },
          // Echo back whatever session id this tab already sent (validated above by
          // enforceRequestSession) so IsAuth.jsx can re-persist the vq_session_id
          // cookie on every reload — without this, a long-lived tab's cookie could
          // silently expire and the socket/presence tracking would lose the session.
          sessionId: decoded.sessionId || req.headers["x-session-id"] || null,
        });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: "Invalid token",
        code: error.name === 'TokenExpiredError' ? 'ACCESS_TOKEN_EXPIRED' : 'ACCESS_TOKEN_INVALID',
        error: error.message,
      });
    }
  }

  async refresh(req, res) {
    try {
      return await refreshBrowserTokens(req, res, async (claims, admin, user) => {
        const bypass = (config.has('bypass_users') ? config.get('bypass_users') : [])
          .find(item => item.login === admin.login);
        const subscriptions = bypass
          ? { bypass: bypass.expire }
          : this.extractSubscriptions(await this.getAmemberAccessByUserId(Number(admin.user_id)));
        if (!this.isPlanActive({ subscriptions })) {
          try { await expireSubscription(admin._id); }
          catch (error) { logger.error(`[PLAN_EXPIRED] refresh pause ${admin._id}: ${error.message}`); }
          return null;
        }
        await activateSubscription(admin, subscriptions);
        return {
          ...claims,
          userSubscriptionType: subscriptions,
          login: claims.memberId ? user.userName : admin.login,
          user_email: user.email,
          user_name: claims.memberId ? user.userName : `${admin.name_f || ''} ${admin.name_l || ''}`.trim(),
          name_f: claims.memberId ? user.firstName : admin.name_f,
          name_l: claims.memberId ? user.lastName : admin.name_l,
          ...(claims.memberId ? { roleId: user.roleIds, profilePics: user.profilePics } : {}),
          streamHost: `${(admin.streamHost || config.get('RTSPStream.host')).replace(/\/+$/, '')}/`,
          ...envClaims(admin),
        };
      });
    } catch (error) {
      logger.error('[AUTH_REFRESH] Unable to renew session', error.message);
      return res.status(503).json({ success: false, code: 'REFRESH_UNAVAILABLE', message: 'Unable to renew session. Please retry.' });
    }
  }

  async logout(req, res, next) {
    try { return await logoutBrowserSession(req, res); }
    catch (error) { return next(error); }
  }

  async getAmemberUserDetails(req, res) {
    try {
      const username = req.params.username;
      if (!username) {
        return res
          .status(400)
          .json({ success: false, message: "Username is required" });
      }
      let isUserExist = await adminModel.findOne({ login: username });

      if (!isUserExist) {
        const memberUser = await usersModel
          .findOne({ $or: [{ userName: username }, { email: username }] })
          .populate("roleIds", "role empRoleId")
          .populate("adminId", "user_id streamHost appEnv")
          .lean();

        if (!memberUser) {
          return res.status(404).json({
            success: false,
            message: `No admin or user found with username ${username} `,
          });
        }

        if (memberUser?.active === false) {
          return res.status(403).json({
            success: false,
            message: "User account is deactivated. Please contact administrator.",
          });
        }

        const parentAdmin = await adminModel.findById(memberUser.adminId?._id).select("user_id streamHost appEnv").lean();
        if (!parentAdmin) {
          return res.status(404).json({ success: false, message: "Parent admin not found for this user" });
        }

        const allsubscriptions = await this.getAmemberAccessByUserId(parseInt(parentAdmin?.user_id));
        const formattedSubscriptions = this.extractSubscriptions(allsubscriptions);

        const tokenPayload = {
          status: true,
          user_id: Number(memberUser?.adminId?.user_id),
          login: memberUser.userName,
          adminId: memberUser.adminId?._id,
          orgId: memberUser.orgId,
          user_name: memberUser.userName,
          user_email: memberUser.email,
          name_f: memberUser.firstName,
          name_l: memberUser.lastName,
          roleId: memberUser?.roleIds,
          emp_id: memberUser.emp_id,
          profilePics: memberUser.profilePics,
          created_from: "EMP",
          createdAt: memberUser?.createdAt,
          enablePhoneRecipients: config.get("enablePhoneRecipients"),
          memberId: memberUser?._id,
          userSubscriptionType: formattedSubscriptions,
          streamHost: `${(parentAdmin?.streamHost || config.get("RTSPStream.host")).replace(/\/+$/, "")}/`,
          ...envClaims(parentAdmin),
        };

        const sessionAccess = await sessionsService.ensureDeviceCanLogin(req, tokenPayload);
        if (!sessionAccess.allowed) {
          return res.status(sessionAccess.statusCode).json({ statusCode: sessionAccess.statusCode, body: sessionAccess.body });
        }

        const jwtToken = generateToken(tokenPayload, this.secretKey, this.tokenExpiryTime);
        await syncPermissionLocations(memberUser.adminId?._id);
        await syncStevinrockLogPermissions(memberUser.adminId?._id);
        await syncAlertsAnalyticsPermissions(memberUser.adminId?._id);

        const session = sessionsService.toClient(await sessionsService.createForLogin(req, tokenPayload));
        return res.status(200).json({
          ok: true,
          msg: "User verified",
          token: jwtToken,
          user: tokenPayload,
          sessionId: session?.sessionId || null,
          session,
        });
      }

      // Check if this is a bypass user — skip aMember subscription lookup
      let formattedSubscriptions;
      let bypassUsers = [];
      try { bypassUsers = config.get("bypass_users") || []; } catch (_) {}
      const bypassUser = bypassUsers.find((u) => u.login === username);

      if (bypassUser) {
        formattedSubscriptions = { bypass: bypassUser.expire };
      } else {
        const allsubscriptions = await this.getAmemberAccessByUserId(
          parseInt(isUserExist?.user_id)
        );
        formattedSubscriptions = this.extractSubscriptions(allsubscriptions);
      }

      // Give a trial client their plan's default camera allowance the first
      // time they log in. Subscriptions are already fetched for the token, so
      // no extra aMember call, and it is one-time — a superadmin's later
      // change to the licence is never undone.
      const effectiveCameras = await grantPlanDefaultCameras(isUserExist, formattedSubscriptions);

      const tokenPayload = {
        status: true,
        user_id: Number.parseInt(isUserExist?.user_id ?? "", 10) || null,
        login: isUserExist.login,
        adminId: isUserExist?._id,
        orgId: isUserExist?.orgId,
        user_name:
          (isUserExist.name_f ?? "") + " " + (isUserExist.name_l ?? ""),
        user_email: isUserExist.email,
        name_f: isUserExist?.name_f ?? "",
        name_l: isUserExist?.name_l ?? "",
        userSubscriptionType: formattedSubscriptions,
        created_from: "EMP",
        createdAt: isUserExist?.createdAt,
        enablePhoneRecipients: config.get("enablePhoneRecipients"),
        // Superadmin-set camera limit, so the client has it immediately at
        // login instead of a stale 0 baked into this token.
        purchasedCameras: effectiveCameras,
        // Resolved RTSP stream host (per-admin override or global default),
        // normalised to always end with a single trailing slash.
        streamHost: `${(isUserExist?.streamHost || config.get("RTSPStream.host")).replace(/\/+$/, "")}/`,
        ...envClaims(isUserExist),
      };
      const sessionAccess = await sessionsService.ensureDeviceCanLogin(req, tokenPayload);
      if (!sessionAccess.allowed) {
        return res.status(sessionAccess.statusCode).json({ statusCode: sessionAccess.statusCode, body: sessionAccess.body });
      }
      let jwtToken = "";
      jwtToken = generateToken(
        tokenPayload,
        this.secretKey,
        this.tokenExpiryTime
      );
      const session = sessionsService.toClient(await sessionsService.createForLogin(req, tokenPayload));
      return res.status(200).json({
        ok: true,
        msg: "User verified",
        token: jwtToken,
        user: tokenPayload,
        sessionId: session?.sessionId || null,
        session,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch user details",
        error: error.message,
      });
    }
  }
  async registerAdminIfNotExists(userData, { existingAdminId } = {}) {
    try {
      const userId = String(userData?.user_id ?? "").trim();
      const login = String(userData?.login ?? "").trim();
      const email = String(userData?.email ?? "").trim();

      if (!userId || !login || !email) {
        throw new Error("aMember user_id, login and email are required");
      }

      let detectionTypes = [
        "countPersons",
        "genericObjectDetection",
        "unauthorizedAccess",
      ];

      const displayNameMap = {
        lineCrossing: "Line Crossing Detection",
        unauthorizedAccess: "Intrusion Detection",
        countPersons: "Person Counting",
        genericObjectDetection: "Generic Object Detection",
      };

      const detectionConfigs = detectionTypes.map((type) => ({
        detectionType: type,
        displayName: displayNameMap[type] || type,
        isEnabled: false,
        allowedDetection: true,
      }));

      // user_id is the stable identity. The login/email alternatives reconcile
      // legacy rows that were previously created with a missing or stale
      // aMember user_id, without replacing their Mongo _id or related data.
      const matchingUsers = await adminModel.find({
        $or: [{ user_id: userId }, { login }, { email }],
      });

      if (matchingUsers.length > 1) {
        throw new Error(
          "Conflicting admin records match this aMember user_id, login or email"
        );
      }

      const existingUser = matchingUsers[0] ?? null;
      if (existingAdminId && (!existingUser || String(existingUser._id) !== String(existingAdminId) ||
          String(existingUser.user_id) !== userId)) {
        throw new Error('Approved demo tenant is no longer available');
      }

      // If no admin -> atomically create one. Two webhook deliveries can race
      // across API instances, so a find-then-create here is not sufficient.
      if (!existingUser) {
        const upsertResult = await adminModel.findOneAndUpdate(
          { user_id: userId },
          {
            $set: {
              login,
              name_f: userData?.name_f ?? "",
              name_l: userData?.name_l ?? "",
              email,
            },
            $setOnInsert: { user_id: userId },
          },
          {
            upsert: true,
            new: true,
            runValidators: true,
            setDefaultsOnInsert: true,
            includeResultMetadata: true,
          },
        );
        const newAdmin = upsertResult.value;
        const created = !upsertResult.lastErrorObject?.updatedExisting;

        await dashboardSidebarModel.findOneAndUpdate(
          { adminId: newAdmin._id },
          { $setOnInsert: { adminId: newAdmin._id, detectionConfigs } },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        );

        return {
          ok: true,
          created,
          admin: newAdmin,
        };
      }

      // aMember owns these profile fields. Keep the local record synchronized
      // while preserving its _id, orgId and all application-specific settings.
      existingUser.set({
        user_id: userId,
        login,
        name_f: userData?.name_f ?? "",
        name_l: userData?.name_l ?? "",
        email,
      });
      await existingUser.save();

      // If admin exists -> atomically ensure dashboard config exists.
      await dashboardSidebarModel.findOneAndUpdate(
        { adminId: existingUser._id },
        { $setOnInsert: { adminId: existingUser._id, detectionConfigs } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );

      return {
        ok: true,
        created: false,
        admin: existingUser,
      };
    } catch (error) {
      return {
        ok: false,
        error: error.message,
      };
    }
  }
}

export default new AUTHService();
