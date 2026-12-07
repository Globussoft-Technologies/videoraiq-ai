import { scheduleSubscriptionExpirySweep } from "./services/subscriptionExpiry.js";
import { configuredAuthOrigins } from './utils/authOrigins.js';
import { startSubscriptionRecoveryRunner } from "./services/subscriptionRecovery.js";
import express from "express";
import http from "http";
import morgan from "morgan";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";
import cookieParser from "cookie-parser";
import swaggerUi from "swagger-ui-express";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import bodyParser from "body-parser";
import config from "config";
// import dotenv from "dotenv"; // Local visualizer trial only.

import sanitizeInput from "./middlewares/xssSanitizer.js";
import globalErrorHandler from "./middlewares/errorMiddleware.js";
import routes from "./routes/index.js";
import { connectDB } from "./utils/database.js";
import { initializePushMessaging } from "./services/push.service.js";
import logger from "./utils/logger.js";
import { auth, swaggerAuthLogger } from "./views/swaggerAuth.js";
import attendanceSwaggerRouter from './views/attendanceSwagger.routes.js';
import { initSocket, getIO } from "./socket.js"; // <-- Socket.io setup
import { syncDetectionCatalog } from "./core/v2/detectionCatalog/detectionCatalog.service.js";
import { reconcileAddedCameraLicenses } from "./core/v2/clientConfig/detectionLicense.service.js";
import pythonService from "./services/python.service.js";
import { mustRunInsideContainer } from "./scripts/check.js";
import { prometheusMiddleware } from "./middlewares/prometheusMiddleware.js";
import { metricsHandler } from "./utils/prometheus.js";
import { scheduleRetentionSweep } from "./services/retention.service.js";
import { scheduleAssistantConversationCleanup } from "./services/assistantConversationRetention.service.js";
import { scheduleEmpExitSync } from "./services/empExitSync.service.js";
import DetectionSettingService from "./core/v1/detectionSettings/detectionSettings.service.js";
import AttendanceAutoEmailReportService from "./core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.service.js";
import MeasurementAutoEmailReportService from "./core/v2/measurementAutoEmailReport/measurementAutoEmailReport.service.js";
import SolderAutoEmailReportService from "./core/v2/solderAutoEmailReport/solderAutoEmailReport.service.js";
import { startMeasurementMediaRetryWorker } from "./core/v2/measurementMedia/measurementMedia.service.js";
import { startOneTimeScheduleRunner } from "./core/v2/agentData/oneTimeSchedule.service.js";
import { scheduleMovementAutoClose } from "./core/v2/movement/movement.service.js";

if (process.env.T === "D") mustRunInsideContainer();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import { isLocalXrayTest, localTestGuard } from "./core/v2/xray/dev/localTestSafety.js";
import { localHlsRelay } from "./core/v2/xray/dev/localHlsRelay.js";

const isOnPrem = config.has("APP_ENV") && config.get("APP_ENV") === "onprem";

const swaggerFile = JSON.parse(
  fs.readFileSync("./views/swagger-api-view.json", "utf-8")
);

const swaggerFileV2 = fs.existsSync("./views/swagger-api-v2-view.json")
  ? JSON.parse(fs.readFileSync("./views/swagger-api-v2-view.json", "utf-8"))
  : { info: { title: "v2 API — run npm run swagger:v2 to generate" }, paths: {} };

// On-prem clients must use the browser's host, published port and protocol.
// Omitting these Swagger 2 fields makes requests relative to the current origin.
if (isOnPrem) {
  for (const spec of [swaggerFile, swaggerFileV2]) {
    delete spec.host;
    delete spec.schemes;
  }
} else {
  // Packaged docs may be built in a different environment than the deployment.
  for (const spec of [swaggerFile, swaggerFileV2]) {
    spec.host = config.get("swagger_host_url");
  }
}

// dotenv.config({ quiet: true }); // Local visualizer trial only.
const app = express();
// Configure the existing single-proxy deployment before middleware or subrouters
// initialize. Child Express apps inherit settings when they mount.
app.set("trust proxy", 1);
// Optional local debugger: dashboard HTML is supplied by the npm package.
// Dynamic import keeps this unsaved local dependency out of normal deployments.
// Disabled for live deployments; uncomment only for local debugging.
// const localVisualizer = process.env.API_FLOW_VISUALIZER === "true"
//   ? await (await import("./.local-visualizer/integration.mjs")).installLocalVisualizer(app)
//   : null;
// The station/streaming deployment binds this backend to 5055 via PORT,
// while existing deployments keep their configured default (currently 5000).
const PORT = Number(process.env.PORT || config.get("port"));
// console.log(localVisualizer
//   ? `[API visualizer] Enabled: http://localhost:${PORT}/__visualizer (local access only)`
//   : '[API visualizer] Disabled (set API_FLOW_VISUALIZER=true locally to enable)');


//middlware for logging request and response data for swagger api calls
// ------------------------
// 🔧 MIDDLEWARE SETUP
// ------------------------

if (process.env.NODE_ENV === "localDev") {
  app.use(morgan("dev"));
}

app.use(helmet(isOnPrem ? {
  contentSecurityPolicy: {
    directives: { "upgrade-insecure-requests": null },
  },
} : {}));
app.use(prometheusMiddleware);
app.use(express.json({ limit: "50mb", verify: (req, res, buffer) => {
  if (/\/whatsapp\/webhook\//.test(req.originalUrl || '')) req.rawBody = Buffer.from(buffer);
} }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(cookieParser());
app.use(mongoSanitize());
app.use(sanitizeInput);
app.use(
  cors({
    origin(origin, callback) {
      callback(null, origin && configuredAuthOrigins().includes(origin) ? origin : '*');
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    // x-device-id/x-session-id/x-browser/x-operating-system/x-device-name are sent on
    // every request by sessionHeaders() (client_v2/src/utils/sessionIdentity.js) for
    // Session Management device/session tracking — without them explicitly allowed
    // here, the browser's CORS preflight silently blocks every cross-origin request
    // (client on one port, server on another) with no response body at all.
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-raspberry-pi-data",
      "x-camera-id",
      "x-station-id",
      "x-capture-trigger",
      "x-captured-at",
      "x-idempotency-key",
      "x-access-token",
      "x-auth-refresh",
      "x-api-key",
      "x-device-id",
      "x-session-id",
      "x-browser",
      "x-operating-system",
      "x-device-name",
      "Cache-Control",
      "Pragma",
      "Expires",
    ],
  }),
);
app.options("*", cors());
app.use(bodyParser.text({ type: "application/xml" }));

// if (process.env.NODE_ENV === "production") {
//   const limiter = rateLimit({
//     max: 500,
//     windowMs: 60 * 60 * 1000,
//     message: "Too many requests from this IP, please try again in an hour!",
//   });
//   app.use("/api", limiter);
// }

app.use(compression());
app.use(express.static(path.join(__dirname, "public")));

// ------------------------
// 📦 API ROUTES
// ------------------------

app.get("/", (_req, res) => {
  res.send("Welcome to the API");
});

app.get("/metrics", metricsHandler);

if (isLocalXrayTest()) app.get('/internal/xray-test/hls/:id/:file', localHlsRelay);
app.use(localTestGuard);
app.use("/api", routes);

// Two Swagger docs on one server: swaggerUi.serve is shared/stateful, so the
// last setup() wins for BOTH mounts. Use serveFiles(spec) per router so each
// mount serves its own spec.
// v2 Swagger UI
const swaggerV2Router = express.Router();
swaggerV2Router.use(auth, swaggerAuthLogger);
swaggerV2Router.use("/", swaggerUi.serveFiles(swaggerFileV2));
swaggerV2Router.get("/", swaggerUi.setup(swaggerFileV2));
app.use("/api-doc/v2", swaggerV2Router);

// Mount before /api-doc's catch-all Basic-auth router. This integration page
// uses only x-api-key for Try it out and works directly over the on-prem IP.
app.use('/api-doc/attendance', attendanceSwaggerRouter);

// v1 Swagger UI
const swaggerV1Router = express.Router();
swaggerV1Router.use(auth, swaggerAuthLogger);
swaggerV1Router.use("/", swaggerUi.serveFiles(swaggerFile));
swaggerV1Router.get("/", swaggerUi.setup(swaggerFile));
app.use("/api-doc", swaggerV1Router);

// ------------------------
// 🧯 GLOBAL ERROR HANDLER
// ------------------------

// if (localVisualizer) app.use(localVisualizer.errorHandler);
app.use(globalErrorHandler);

// ------------------------
// 🚀 START SERVER
// ------------------------

const startServer = async () => {
  try {
    await connectDB();
    initializePushMessaging();

    // Publish this backend's DETECTION_TYPES into the shared catalog collection
    // so server-superadmin lists exactly what we support instead of its own
    // hand-maintained copy, which drifts. Boot is when the constants can have
    // changed. Fire-and-forget — a catalog failure must not stop the server.
    if (!isLocalXrayTest()) {
    syncDetectionCatalog().catch((err) =>
      logger.error(`Detection catalog sync failed: ${err.message}`)
    );

    // Reconcile the DS detector names we send against what DS accepts, so a
    // wrong or missing name is reported here rather than silently failing DS
    // request validation later. No-ops until DS exposes a catalog endpoint.
    pythonService
      .syncDsDetectorNames()
      .catch((err) => logger.error(`DS detector name sync failed: ${err.message}`));

    } else {
      logger.info("[XRAY TEST] shared dev DB connected; catalogue sync, reconciliation and background runners suppressed");
    }

    const server = http.createServer(app); // 👈 Create HTTP server
    initSocket(server); // 👈 Initialize Socket.IO with HTTP server

    // X-Ray mode: the WebSocket the Python X-ray service dials into, sharing
    // this server and this port (so ws://host:<PORT>/internal/xray/ws).
    //
    // Guarded by XRAY_ENABLED (env var, or `xray.enabled` in the config file).
    // With the flag off this is a single function call that returns before
    // importing anything — no listener is bound, the `ws` dependency is never
    // loaded, and the behaviour of this file is unchanged.
    //
    // `getIO` is passed in rather than imported by the X-ray module, so the
    // dependency points this way only. Authority: docs/xray/00_CONTRACT.md §8.
    import("./core/v2/xray/xray.ws.js")
      .then(({ attachXrayWebSocket }) => attachXrayWebSocket(server, { getIO }))
      .catch((err) => logger.error(`X-ray WebSocket setup failed: ${err.message}`));

    // Existing clients who added cameras before licensing existed default to
    // purchasedCameras: 0 until their next login. For anyone already using the
    // app that could be a long wait, so reconcile them now instead — this also
    // pushes the corrected licence to any client already connected over the
    // socket (see reconcileAddedCameraLicenses / grantPlanDefaultCameras).
    // Runs after initSocket so the redis subscriber is already listening.
    // Fire-and-forget — a reconciliation failure must not stop the server.
    if (!isLocalXrayTest()) reconcileAddedCameraLicenses().catch((err) =>
      logger.error(`Camera licence reconciliation failed: ${err.message}`)
    );

    server.listen(PORT, isLocalXrayTest() ? "127.0.0.1" : undefined, () => {
      logger.info(
        `🚀 Server with Socket.IO running on port ${PORT} in ${process.env.NODE_ENV} mode`
      );
    });

    // Data-retention sweeper (no-op unless DataRetention.enabled). Never throws.
    if (!isLocalXrayTest()) {
    scheduleSubscriptionExpirySweep();
    scheduleRetentionSweep();
    scheduleAssistantConversationCleanup();
    // Suspends VideoRDB users whose EmpMonitor record shows they've exited. Never throws.
    scheduleEmpExitSync();
    DetectionSettingService.startDetectionScheduleRunner();
    startOneTimeScheduleRunner();
    scheduleMovementAutoClose();
    AttendanceAutoEmailReportService.startRunner();
    MeasurementAutoEmailReportService.startRunner();
    SolderAutoEmailReportService.startRunner();
    startMeasurementMediaRetryWorker();
    const { startCameraSnapshotRunner } = await import("./services/cameraSnapshots.service.js");
    startCameraSnapshotRunner();
    startSubscriptionRecoveryRunner();
    }
  } catch (error) {
    logger.error(`❗ Failed to start server: ${error.message}`);
    process.exit(1);
  }
};

// ------------------------
// 🔥 GLOBAL ERROR EVENTS
// ------------------------

process.on("unhandledRejection", (err) => {
  logger.error(`Unhandled Rejection: ${err.message}`);
  process.exit(1);
});

process.on("uncaughtException", (err) => {
  logger.error(`Uncaught Exception: ${err?.stack || err?.message || err}`);
  process.exit(1);
});

// Without these, a stop (pm2 stop/restart, systemd) exits silently and the
// log can't tell it apart from a hard kill (SIGKILL, which can't be caught).
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    logger.warn(`Received ${sig}, shutting down (pid ${process.pid})`);
    setTimeout(() => process.exit(0), 500); // let the log line flush; PM2 waits 1.6s before SIGKILL
  });
}

startServer();
