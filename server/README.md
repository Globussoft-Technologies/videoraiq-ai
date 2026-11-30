# VideoraIQ — Backend (`server/`)

Node.js 22 control plane: REST API, Socket.IO, RBAC, notifications, scheduled jobs.

For the full system picture, start at the [repository root README](../README.md). For the complete API surface see [docs/api-reference.md](../docs/api-reference.md).

---

## At a Glance

| Property | Value |
|---|---|
| Runtime | Node.js 22 LTS (`type: module`) |
| HTTP framework | Express 4.21 |
| ODM | Mongoose 8.13 |
| Realtime | Socket.IO 4.8 |
| Queue | BullMQ 5 on ioredis 5 |
| Auth | JWT (HS512, 24h) + aMember |
| API modules | 28 |
| Endpoints | 189 |
| Default port | 5000 (configurable via `config.port`) |

---

## Shared API read cache

`services/apiCache.service.js` provides one cache implementation and expiry policy
for v1 and v2. Authentication and permission checks still run on every request.
Successful JSON responses are cached for selected department/shift/NVR/camera
list reads (15 minutes), attendance lists (15 seconds), and dashboard charts and
header summaries (10 seconds). Exports, playback endpoints, errors, responses over
512 KiB, and camera lists with missing streaming URLs bypass caching.

Keys include the API version/path, verified user and access scope, effective admin
timezone/local calendar date, query filters, and request body. Timezone calculation
and response formats are unchanged. The cache connection uses the existing `Redis`
configuration with short timeouts and no offline command queue; failures fall back
to the existing database flow. BullMQ/session Redis connections are unchanged.
Reconnecting rotates the cache epoch so pre-outage entries are not reused.

Shared model hooks invalidate dependent read caches after saves, query updates,
deletes, inserts, and bulk writes, including v1 writes consumed by v2 and scheduled
jobs. Revisions are collection-wide: a write can evict other tenants' entries, but
cached responses remain isolated by tenant/access scope. This conservative first
version prioritizes correctness; it does not promise a cache hit between writes.
Writes through raw MongoDB drivers, other services without these hooks, or future
transactions require explicit invalidation **after the write/commit** via
`await apiCache.invalidate(["shifts"])` (use the affected domain names in the service),
or cached results can remain until expiry. These hooks do not implement database
change streams. Invalidation during a Redis/network failure is best effort;
expiry bounds stale entries on other backend instances until reconnection.

Caching is enabled by default outside tests. Set `API_CACHE_ENABLED=false` and
restart to disable it. Tests use an injected Redis transport; ordinary regression
tests bypass caching unless explicitly enabled. Live Redis throughput/latency
still needs deployment measurement.

## Quick Start (Dev)

```bash
npm install
mkdir -p config
# write config/localDev.json — see docs/development.md §2.2 for template

NODE_ENV=localDev npm run dev
```

Visit `http://localhost:5000/` to confirm the welcome message; Swagger UI is at `/api-doc` (basic auth).

---

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Regenerate Swagger then run nodemon |
| `npm run swagger` | Regenerate Swagger JSON only |
| `npm start` | Sequential: `node server.js && node ./core/v1/jobs/utils/worker.js` (see [docs/deployment.md §2.6](../docs/deployment.md#26-bullmq-worker) — run the worker as a sidecar in prod) |
| `npm run obfuscate` | Copy → obfuscate sources into `dist/` |
| `npm run build:assets` | Copy required static runtime assets into `dist/` after obfuscation |
| `npm run encrypt` | AES-encrypt `config/*.json` using `$MK` |
| `npm run build` | `obfuscate` + `encrypt` |
| `npm run production` | `node bootstrap.js` — **container-only** |

---

## Layout

```
server/
├── bootstrap.js            # Prod entry: decrypts config, regenerates Swagger, imports server.js
├── server.js               # Express app, middleware stack, route mount, error handler
├── socket.js               # Socket.IO server, JWT middleware, Redis session map
├── core/v1/                # 28 API modules (Auth, NVR, Channels, Incidents, ...)
│   └── <module>/
│       ├── <module>.controller.js
│       ├── <module>.routes.js
│       ├── <module>.service.js
│       ├── <module>.model.js
│       └── <module>.validation.js
├── routes/
│   ├── index.js            # Mounts /api/v1
│   └── v1/v1.js            # Per-module mount table — authoritative
├── middlewares/
│   ├── verifyToken.js
│   ├── decodeToken.js
│   ├── permissionMiddleware.js
│   ├── permissionConfigChecker.js
│   ├── checkActivePlan.js
│   ├── xssSanitizer.js
│   └── errorMiddleware.js
├── services/               # python.service.js, telegram.service.js, delete.service.js
├── utils/                  # database, logger, crypto, helpers, SFTP, RTSP
├── mailService/            # SendGrid templates
├── messagingService/       # Twilio (SMS / WhatsApp)
├── constants/              # detectionTypes.js (single source of truth for AI types)
├── language/               # i18n strings
├── views/                  # Swagger JSON + basic auth
├── scripts/                # build helpers: copy_for_obfuscation, encrypt, decrypt, check
├── obfuscator-strong.json  # javascript-obfuscator config
└── Dockerfile
```

---

## Module Map

The 28 API modules under [`core/v1/`](core/v1/) mount through [`routes/v1/v1.js`](routes/v1/v1.js):

| Module | Mount | Auth |
|---|---|---|
| `Auth` | `/auth` | public |
| `Admin` | `/admin` | per-route |
| `NVR` | `/nvr` | mount-level `verifyToken` |
| `channels` | `/channel` | mount-level `verifyToken` |
| `incidents` | `/incidents` | mount-level `verifyToken` |
| `alerts` | `/alert` | mount-level `verifyToken` |
| `verifyRecipients` | `/recipients` | per-route |
| `dashboard` | `/dashboard` | mount-level `verifyToken` |
| `authorizedUsers` | `/authorizedUsers` | mount-level `verifyToken` |
| `authorizedObjects` | `/authorizedObjects` | mount-level `verifyToken` |
| `cameraRestrictions` | `/authorizedChannels` | per-route |
| `detectionSettings` | `/detection-settings` | mount-level `verifyToken` |
| `detectionObjects` | `/detection-objects` | mount-level `verifyToken` |
| `Uploads` | `/uploads` | public ⚠ |
| `storage` | `/storage` | per-route (mostly public ⚠) |
| `profiles` | `/profiles` | mount-level `verifyToken` |
| `attendance` | `/attendance` | mount-level `verifyToken` |
| `roles` | `/roles` | mount-level `verifyToken` |
| `departments` | `/departments` | mount-level `verifyToken` |
| `accesslogs` | `/accessLogs` | mount-level `verifyToken` |
| `permission` | `/permissions` | mount-level `verifyToken` |
| `users` | `/users` | per-route |
| `domain` | `/domain` | public |
| `shifts` | `/shifts` | mount-level `verifyToken` |
| `autoEmailReport` | `/auto-email-report` | mount-level `verifyToken` |
| `jobs` | `/jobs` | mount-level `verifyToken` |
| `entry` | `/entry` | mount-level `verifyToken` |
| `vehicle` | `/vehicle` | mount-level `verifyToken` |
| `locations` | `/locations` | mount-level `verifyToken` |

⚠ flags surfaces with weakened auth — see [docs/security.md §8](../docs/security.md#8-known-gaps).

---

## Middleware Stack ([server.js](server.js))

In application order:

1. `morgan('dev')` — when `NODE_ENV=localDev`
2. `helmet()` — security headers
3. `express.json({ limit: "50mb" })`
4. `express.urlencoded({ extended: true, limit: "50mb" })`
5. `cookieParser()`
6. `mongoSanitize()` — strip `$`/`.` from keys
7. `xss({ allowedKeys: [password, ...] })` — sanitize HTML in body keys (passes through password fields)
8. `cors({ origin: "*", ... })` ⚠ wildcard — tighten for prod
9. `bodyParser.text({ type: "application/xml" })` — for NVR webhook XML payloads
10. `compression()`
11. `express.static('public')`
12. Routes (`/api/v1/...`)
13. Swagger UI on `/api-doc` (basic auth)
14. Global error handler

`express-rate-limit` is installed but the production limiter is commented out — re-enable before public exposure.

---

## Socket.IO

[`socket.js`](socket.js) initializes Socket.IO on the same HTTP server. Authentication is required on every connection:

```js
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const decoded = jwt.verify(token, secret);
  socket.user = decoded;
  checkActivePlanSocket(socket, next);
});
```

On connect, the server stores `socket:<userId>` → `<socketId>` in Redis. The exported `sendPayloadToUser(userId, channel, payload)` currently broadcasts via `io.emit` regardless of `userId` — see the commented per-user variant for the original intent.

---

## Database

MongoDB via Mongoose 8.13. 24 collections, multi-tenant by `adminId`. Incidents use Mongoose discriminators for 18+ detection-type variants.

See [docs/database.md](../docs/database.md) for the full schema map.

---

## Authentication & Authorization

| Concern | Implementation |
|---|---|
| Login | `POST /api/v1/users/login` (sub-users), `POST /api/v1/auth/by-login-pass` (aMember) |
| JWT verify | [`middlewares/verifyToken.js`](middlewares/verifyToken.js) — HS512, 24h |
| Plan check | [`middlewares/checkActivePlan.js`](middlewares/checkActivePlan.js) — aMember subscription |
| RBAC | [`middlewares/permissionMiddleware.js`](middlewares/permissionMiddleware.js) — `viewAccessCheck`, `createAccessCheck`, `editAccessCheck`, `deleteAccessCheck` |
| Camera scope | `AuthorizedChannels` collection filters which cameras a user can see |
| Password storage | Salted hash via [`utils/passwordEncoderDecoder.js`](utils/passwordEncoderDecoder.js) |

---

## Notifications

| Channel | Provider | Location |
|---|---|---|
| Email | SendGrid | [`mailService/`](mailService/) |
| SMS / WhatsApp | Twilio | [`messagingService/`](messagingService/) |
| Telegram | Bot API | [`services/telegram.service.js`](services/telegram.service.js) |
| In-app | Socket.IO | [`socket.js`](socket.js) |

The notification fan-out flow is documented in [docs/architecture.md §3.2](../docs/architecture.md#32-incident-detection).

---

## Background Jobs (BullMQ)

Queues under `core/v1/jobs/`. The worker lives in `core/v1/jobs/utils/worker.js`. Active queues:

- `autoEmailReport` — scheduled report generation + email
- `delete` — retention-driven deletion
- Ad-hoc queues per module as needed

In production, run the worker as a sidecar — **don't** rely on the `npm start` chain (`node server.js && node worker.js` runs the worker only after the server exits).

---

## Production Build

Three-stage pipeline:

```bash
npm run obfuscate                          # → dist/
MK=<base64-key> npm run encrypt            # config/*.json → config/*.json.enc
docker build -t videora-server:latest .
```

`npm run obfuscate` finishes by running `build:assets`. This explicitly copies
`views/attendance-openapi.json` into `dist/views/`: the JavaScript obfuscator
does not emit JSON, and Docker packages only `dist/`. The Docker build validates
that this file exists and parses before the image can be published.

If an older image fails with `ENOENT /app/views/attendance-openapi.json`, rebuild
and publish the backend image, then pull and recreate the backend service on the
installation machine. Restarting the old image or regenerating legacy Swagger
does not add this separate static specification. Run Docker commands from the
host terminal, not from a shell inside the backend container.

At runtime in a container:

```bash
NODE_ENV=production MK=<base64-key> T=D npm run production
# bootstrap.js decrypts config, regenerates Swagger, imports dist/server.js
```

`T=D` enables the container guard ([`scripts/check.js`](scripts/check.js)) — boot aborts if the process isn't in a container.

Full deployment guide: [docs/deployment.md](../docs/deployment.md).

---

## Configuration

Dev:
- File: `config/<NODE_ENV>.json` (cleartext, gitignored)
- Read by the [`config`](https://www.npmjs.com/package/config) package

Prod:
- File: `config/<NODE_ENV>.json.enc` (encrypted)
- Decrypted at boot by [`bootstrap.js`](bootstrap.js)
- Injected into `process.env.NODE_CONFIG` before any `import config from "config"`

Required top-level keys (verify in [`config/example.json`](config/example.json) if present, or build from [docs/development.md](../docs/development.md#22-backend-server)):

```
port, mongoURI, redis.{host,port}, jwt.{secretKey,expiresIn},
sendgrid.apiKey, twilio.{accountSid,authToken,from},
amember.{url,apiKey}, swagger.{user,pass},
storage.{s3,googleDrive,sftp}, telegram.botToken
```

### Mail provider switch

SendGrid remains the default. Select the provider at process startup:

```env
MAIL_PROVIDER=sendgrid
# or
MAIL_PROVIDER=smtp
```

For SMTP, either add an `smtp` object to the active `config/<NODE_ENV>.json`
or set the equivalent environment variables:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=mailer@example.com
SMTP_PASSWORD=change-me
SMTP_FROM_NAME=VideoRAIQ
SMTP_FROM_EMAIL=mailer@example.com
SMTP_REQUIRE_TLS=false
SMTP_TLS_REJECT_UNAUTHORIZED=true
```

Equivalent config shape:

```json
{
  "smtp": {
    "host": "smtp.example.com",
    "port": 587,
    "secure": false,
    "user": "mailer@example.com",
    "password": "change-me",
    "fromName": "VideoRAIQ",
    "fromEmail": "mailer@example.com",
    "requireTls": false,
    "tlsRejectUnauthorized": true
  }
}
```

Environment variables take precedence over config values. Port `465` normally
uses `SMTP_SECURE=true`; port `587` normally uses `false` and upgrades with
STARTTLS. Restart the server after changing the provider.

---

## General file uploads

`POST /api/v2/uploads/media?mediaType=file&folderName=documents` accepts any file
type, including files without an extension. Send one multipart field named `file`
and authenticate with `x-access-token`. The maximum size is 25 MiB per file;
oversized uploads return HTTP 413. The response includes `originalName` and
`remotePath`, using the organisation's configured storage and a generated key.

Download using `GET /api/v2/uploads/<remotePath>` (remove the leading slash from
`remotePath`). These links are public: anyone with the link can download the file.
General files are served as attachments with `application/octet-stream` and
`X-Content-Type-Options: nosniff`, including through compatible v1 upload URLs.
Add `?download=<filename>` to choose the saved filename. Cloud objects also carry
attachment metadata. Files are stored without parsing or executing their contents;
there is no malware scanning. Existing `mediaType=image` and `mediaType=video`
validation is retained.

## AI service authentication

Set these runtime environment variables on the backend and any workers that call
the object-detection or face-auth APIs:

```dotenv
API_AUTH_BEARER=<value supplied by the AI team>
ADMIN_API_SECRET=<separate provisioning secret supplied by the AI team>
```

If an environment value is missing or blank, the backend reads the same top-level
key from its config. Nonblank environment values take precedence.

`API_AUTH_BEARER` is sent as `Authorization: Bearer ...` on AI control requests.
License provisioning also sends `X-Admin-Secret`. Face-auth license registration
uses `PythonService.attendanceUrl` (including its `/face-auth` suffix); object
registration uses `PythonService.detectionUrl`. Per-admin URL overrides apply.

Production bootstrap loads the service's `.env`; containers can receive the
variables through `environment` or `env_file`. Keep actual values out of source
control and frontend configuration. Restart/recreate backend and worker processes
after setting them. Configure both `server` and `server-superadmin` deployments.

Unset values omit the corresponding headers for compatibility with AI servers
in off/observe mode. The bearer token must be configured before enforce mode;
the admin secret is required now wherever provisioning is already enforced.
A successful response in off mode does not validate the bearer token: have the
AI team verify it in observe mode before enforcement. A 401 indicates invalid or
missing credentials; a provisioning 503 indicates missing AI-server configuration.

---

## Logging

Winston with `winston-daily-rotate-file` ([`utils/logger.js`](utils/logger.js)). Logs land under `logs/` (gitignored). Levels:

- `error` — uncaught exceptions, failed external calls, auth failures
- `warn` — degraded states (Redis miss, retry pending)
- `info` — request lifecycle, queue activity
- `debug` — verbose (disable in prod)

---

## Common Tasks

- **Add a new endpoint:** see [docs/development.md §3.1](../docs/development.md#31-module-structure-server).
- **Add a new detection type:** see [docs/development.md §6](../docs/development.md#6-adding-a-new-detection-type).
- **Investigate failed login:** check `logs/`, then aMember API status, then `users` collection lookup logs.
- **Reset BullMQ queues:** flush Redis or use BullMQ's CLI; remember this also clears Socket.IO session keys.

---

## Known Gaps

See [docs/security.md §8](../docs/security.md#8-known-gaps) for the curated list — wildcard CORS, disabled rate limit, several unauthenticated endpoints, broadcast-only socket fan-out.


### WhatsApp incident alerts (v2)

Own-key accounts configure their sender under **Alert Recipients > WhatsApp**.
The two fixed templates are `videoraiq_incident_alert_v2` (image and dynamic
incident details) and `videoraiq_incident_text_v2` (text-only, with "Snapshot
unavailable"). The approval button submits both using the bundled sample image;
approval status is then synced from Meta. Custom templates are not selectable.
Recipients must opt in and can be selected by name in each detection zone.

Live snapshots are read through the existing storage reader and uploaded to Meta
as media IDs. The image link is an incident-specific signed URL valid for seven
days. Missing/unreadable images use the approved text fallback. Definitive media
rejections may retry with text; unknown message-send outcomes are not retried.
Delivery history is not stored. Immediate failures and accepted requests are
logged without sender credentials. Automated tests mock Meta calls.

## Shared WhatsApp sender approvals and settings

1. In `react-admin`, open **WhatsApp Sender** (`/whatsapp-sender`).
2. Enter Phone Number ID, Business Account ID, API version, access token, and App
   Secret. **Verify and save sender** validates sender/business membership.
3. Submit the two default templates, then **Sync approval status** after review.
4. Account owners use **Request Admin Keys**. Super Admins review requests under
   **WhatsApp Key Requests**; its header badge refreshes every 30 seconds.

The central sender is stored in `whatsapp_shared_senders`, with encrypted secrets.
Secret fields are never returned to either browser. Blank secret fields retain
saved values. The main backend and Super Admin backend must share the same tenant
database and the same backend `ENCRYPTION_KEY` so encrypted credentials can be read
by both services. Deploy both backends and both frontends together. The Super Admin
build copies the approval sample into `dist` using `npm run build:assets`.

Approved accounts use central credentials and template status immediately, without
copying keys into their tenant rows. Their configuration and template controls
are hidden, but recipients, zones, default test alerts, and pause/resume remain.
Sender changes clear central template status until a fresh sync. Concurrent syncs
cannot overwrite newer sender credentials. Existing own-key accounts are unchanged.

Cancellation requires Super Admin approval. While pending, the shared sender
remains active. Approval restores own-key configuration and requires verification
before resuming. Recipients and zone selections are retained. Rejections preserve
the existing sender mode.

Legacy `WhatsApp` config / `WHATSAPP_*` environment settings remain a fallback for
already-approved accounts only while no central sender record exists. Once a
central sender is saved, it is authoritative; errors do not fall back to ENV or
the account's own keys. Shared template management belongs only to Super Admin.


## Client V2 refresh authentication

`client_v2` opts in with `x-auth-refresh: 1` on V2 password/member login and
aMember SSO. The new model is `core/v2/Auth/refreshToken.model.js`; existing
V1 models remain unchanged. Legacy API consumers retain their current tokens.

- Access JWT: 15 minutes by default, bound to the existing device session.
- Refresh: server-set, host-only HttpOnly cookie; 7 days, or 30 days when
  Remember me is selected. These are absolute lifetimes, not sliding expiry.
- MongoDB stores SHA-256 token hashes, session IDs, credential versions and
  claim snapshots. The expiry index removes expired records; endpoints also
  explicitly reject expired records before MongoDB TTL cleanup runs.
- `POST /api/v2/auth/refresh` rotates the cookie and returns a new access JWT.
  It validates active sessions/devices, current accounts, member credentials
  and current aMember/bypass subscription eligibility. Upstream outages return
  503 without consuming the refresh credential.
- `POST /api/v2/auth/logout` revokes refresh access and logs out its session
  using the refresh cookie, even after the access JWT expires.
- Refresh rotation uses an atomic claim. A concurrent use within ten seconds
  gets 409 `REFRESH_RETRY`; later reuse revokes the session. Client V2 shares
  in-flight refreshes and uses Web Locks where available to coordinate tabs.
- Client V2 renews Axios, its shared Axios instance, authenticated native fetch
  calls, initial page restoration and socket reconnects. It retries an expired
  request once. External services and mobile embeds keep their own auth.
- Impersonation, registration links, delegated tokens and service tokens do not
  receive browser refresh credentials. Successful impersonation clears any old
  browser refresh cookie to prevent restoring a previous account.
- Remember-me cookies now retain only the username preference, never passwords.
  Existing password-bearing preference cookies are replaced when the form opens.

Additional frontend origins can be set in each backend configuration file
(`config/development.json`, `config/onprem.json`, or `config/flomattress.json`):

```json
"auth": {
  "allowedOrigins": [
    "http://localhost:5173",
    "https://your-v2-frontend.example.com"
  ]
}
```

The array is optional: `frontend.baseUrl` and `webUrl` are accepted automatically.
Use exact frontend origins, including local ports. Restart the backend after
changing the config. No environment variable is required for this setup.

Optional backend environment overrides (not client_v2/.env):

```dotenv
# Optional extra origins, additive to auth.allowedOrigins and the frontend URLs.
AUTH_ALLOWED_ORIGINS=http://localhost:5173,https://your-v2-frontend.example.com
# Optional: default 900 seconds, constrained to 60..3600.
AUTH_ACCESS_TOKEN_SECONDS=900
# Default lax. Use none only for genuinely cross-site HTTPS deployments.
AUTH_REFRESH_SAME_SITE=lax
```

Configured `frontend.baseUrl` and `webUrl` origins are also accepted. Same-origin
requests are supported without an extra origin entry. Credentialed CORS replies
use exact allowed origins. Requests from unrelated origins cannot refresh or log
out cookie sessions. HTTPS sets Secure; HTTPS reverse proxies must forward the
protocol correctly (the server already trusts one proxy hop). Cross-site cookie
blocking can still require a same-site reverse proxy; SameSite=None alone cannot
bypass browser third-party-cookie restrictions.

Deploy backend and client_v2 together and restart the backend after configuring
origins. Existing sessions continue until their old access JWT expires, then need
one new login to obtain refresh credentials. No manual collection migration is
required; MongoDB creates the new model collection/indexes in the usual way.

Validation:

```powershell
# Run from server/
npx vitest run tests/integration/services/refreshToken.v2.test.js tests/unit/auth/clientV2.refresh.test.js
# Run from client_v2/
npm run build
```
