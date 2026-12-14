import { Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { performance } from "node:perf_hooks";
import config from "config";
import multer from "multer";
import { transcribeAgentAudio } from "./agentSpeech.js";
import { createHash, randomBytes } from "node:crypto";
import InventoryExportGrant from './inventoryExportGrant.model.js';
import { formatAgentReportWorkbook } from './reportWorkbook.js';

const router = Router();
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1, fieldSize: 128 } }).single("audio");
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_MESSAGE_LENGTH = 16_000;
const MAX_CHAT_IMAGES = 10;
const MAX_CHAT_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_CHAT_IMAGE_TOTAL_BYTES = 30 * 1024 * 1024;
const chatImageSignatures = {
  'image/jpeg': (header) => header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/png': (header) => header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/webp': (header) => header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP',
  'image/gif': (header) => /^GIF8[79]a$/.test(header.toString('ascii', 0, 6)),
};

function chatImageSize(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_CHAT_IMAGE_BYTES / 3) * 4 + 32) return 0;
  const separator = value.indexOf(',');
  const mime = /^data:(image\/(?:jpeg|png|webp|gif));base64$/.exec(value.slice(0, separator))?.[1];
  if (!mime) return 0;
  const encoded = value.slice(separator + 1);
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return 0;
  if (!chatImageSignatures[mime](Buffer.from(encoded.slice(0, 16), 'base64'))) return 0;
  return encoded.length * 3 / 4 - (encoded.endsWith('==') ? 2 : Number(encoded.endsWith('=')));
}
// Agent voice transcription is the only Gemini-backed part of Voice Mode. Its
// credentials are deliberately independent from the Assistant provider.
const DEFAULT_TRANSCRIPTION_MODEL = "gemini-3.8-flash";
const TRANSCRIPTION_TLS_ERRORS = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID",
]);
const AGENT_PROXY_HEADER = 'X-Agent-Backend-Key';
const sessionCache = new Map();
const pendingSignIns = new Map();
const inventoryIdPattern = /^[a-f0-9]{32}$/i;
const inventoryFilePattern = /^[a-f0-9]{24}(?:-[a-z0-9]{1,80})?\.jpg$/i;
const exportKey = () => randomBytes(16).toString('hex');

function configured(name, fallback) {
  return process.env[name] ?? (config.has(name) ? config.get(name) : fallback);
}

function configuredAny(names, fallback) {
  for (const name of names) {
    const value = configured(name, undefined);
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return fallback;
}

function recordTiming(stage, started, ids = {}) {
  if (process.env.VIDEORAI_AGENT_TIMINGS !== 'true') return;
  console.info('[agent-chat timing]', { stage, duration_ms: Math.round(performance.now() - started), ...ids });
}

function timeout(name, fallback) {
  const value = Number(configured(name, fallback));
  return Number.isSafeInteger(value) && value >= 1_000 && value <= 300_000 ? value : fallback;
}

function error(res, status, errorCode, message) {
  return res.status(status).json({ errorCode, message });
}

function agentBaseUrl() {
  const raw = String(configured("DETECTION_AGENT_BASE_URL", configured("VIDEORAI_AGENT_BASE_URL", "")) || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const local = String(configured("APP_ENV", "")) === "local";
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
      || parsed.username || parsed.password || parsed.search || parsed.hash
      || parsed.pathname !== "/") return null;
    return parsed.origin;
  } catch { return null; }
}

function gatewayHeaders() {
  const key = String(configured('VIDEORAI_AGENT_PROXY_KEY', '') || '').trim();
  return key ? { [AGENT_PROXY_HEADER]: key } : {};
}

async function agentSession(token, baseUrl, refresh = false) {
  if (sessionCache.size > 1000) {
    for (const [cachedKey, value] of sessionCache) if (value.expiresAt <= Date.now()) sessionCache.delete(cachedKey);
  }
  const key = createHash('sha256').update(token).digest('hex');
  const cached = sessionCache.get(key);
  if (!refresh && cached?.expiresAt - 30_000 > Date.now()) return cached.session;
  if (pendingSignIns.has(key)) return pendingSignIns.get(key);
  const signIn = (async () => {
    const response = await fetch(`${baseUrl}/agent/sign-in`, {
      method: 'POST', headers: { ...gatewayHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(timeout('DETECTION_AGENT_TIMEOUT_MS', 25_000)),
    });
    if (!response.ok) {
      sessionCache.delete(key);
      const body = await response.json().catch(() => null);
      const error = new Error('Agent sign-in failed');
      error.status = response.status;
      error.proxyKeyRequired = body?.errorCode === 'UNAUTHENTICATED' && body?.message === 'Backend proxy key required';
      throw error;
    }
    const data = await response.json();
    const expiresAt = Date.parse(data.expires_at);
    if (!data.session || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new Error('Invalid agent session');
    sessionCache.set(key, { session: data.session, expiresAt });
    return data.session;
  })().finally(() => pendingSignIns.delete(key));
  pendingSignIns.set(key, signIn);
  return signIn;
}

function requireDashboardAccess(req, res, next) {
  if (String(configured("DETECTION_AGENT_ENABLED", configured("VIDEORAI_AGENT_ENABLED", false))) !== "true") {
    return error(res, 503, "AGENT_DISABLED", "VideoraAI chat is not enabled.");
  }
  if (!req.get('x-access-token') || req.verified?.userData?.tokenType === 'detection-agent') {
    return error(res, 401, 'UNAUTHENTICATED', 'A dashboard token is required.');
  }
  return next();
}

async function access(req, res, next) {
  const baseUrl = agentBaseUrl();
  if (!baseUrl) return error(res, 503, "AGENT_DISABLED", "VideoraAI chat is not configured.");
  const token = req.get('x-access-token');
  if (req.path === '/sign-out' && !sessionCache.has(createHash('sha256').update(token).digest('hex'))) return res.json({ signed_out: true });
  const started = performance.now();
  try {
    const session = await agentSession(token, baseUrl);
    res.locals.agentChat = { baseUrl, session, token };
    res.locals.agentSessionElapsed = performance.now() - started;
    return next();
  } catch (cause) {
    if (cause.proxyKeyRequired) {
      const keyConfigured = Boolean(configured('VIDEORAI_AGENT_PROXY_KEY', ''));
      return error(res, 502, keyConfigured ? 'AGENT_PROXY_KEY_REJECTED' : 'AGENT_PROXY_KEY_REQUIRED',
        keyConfigured ? 'Agent service gateway rejected the proxy key.' : 'Agent service gateway key is missing.');
    }
    const certificateError = cause?.cause?.code;
    if (["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT"].includes(certificateError)) {
      return error(res, 502, "AGENT_TLS_UNTRUSTED", "The backend could not verify the agent gateway certificate.");
    }
    if (cause?.name === "TimeoutError" || cause?.name === "AbortError") {
      return error(res, 504, "AGENT_TIMEOUT", "The agent gateway did not finish sign-in in time.");
    }
    const unauthorized = cause.status === 401 || cause.status === 403;
    return error(res, unauthorized ? 401 : 502, unauthorized ? 'UNAUTHENTICATED' : 'AGENT_UNAVAILABLE', 'Could not start an agent session.');
  }
}

function checkIds(req, res, next) {
  if ([req.params.cid, req.params.rid, req.params.aid].some((id) => id !== undefined && !ID.test(id))) {
    return error(res, 400, "INVALID_ID", "Invalid identifier.");
  }
  return next();
}

function agentError(res, upstream) {
  return upstream.json().then((body) => error(
    res, upstream.status,
    typeof body?.errorCode === "string" ? body.errorCode : "AGENT_ERROR",
    typeof body?.message === "string" ? body.message : "The agent request failed.",
  )).catch(() => error(res, 502, "AGENT_UNAVAILABLE", "The agent service returned an invalid response."));
}

async function forward(req, res, method, path, body, minimumTimeout = 0) {
  const started = performance.now();
  const trackRunRead = method === "GET" && Boolean(req.params.rid);
  const disconnected = trackRunRead ? new AbortController() : null;
  const onClose = () => disconnected.abort();
  if (disconnected) res.once("close", onClose);
  const upstreamSignal = () => {
    const deadline = AbortSignal.timeout(Math.max(minimumTimeout, timeout("DETECTION_AGENT_TIMEOUT_MS", timeout("VIDEORAI_AGENT_TIMEOUT_MS", 25_000))));
    return disconnected ? AbortSignal.any([deadline, disconnected.signal]) : deadline;
  };
  const ids = { request_id: body?.request_id, conversation_id: req.params.cid, run_id: req.params.rid };
  try {
    const send = () => fetch(`${res.locals.agentChat.baseUrl}${path}`, {
      method,
      headers: {
        ...gatewayHeaders(),
        Authorization: `Bearer ${res.locals.agentChat.session}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: upstreamSignal(),
    });
    let upstream = await send();
    if (disconnected?.signal.aborted) return;
    if (upstream.status === 401) {
      res.locals.agentChat.session = await agentSession(res.locals.agentChat.token, res.locals.agentChat.baseUrl, true);
      upstream = await send();
    }
    res.set("Cache-Control", "no-store");
    if (!upstream.ok) return agentError(res, upstream);
    if (!upstream.headers.get("content-type")?.includes("application/json")) {
      return error(res, 502, "AGENT_UNAVAILABLE", "The agent service returned an invalid response.");
    }
    const result = await upstream.json();
    if (disconnected?.signal.aborted) return;
    if (body?.request_id || trackRunRead) {
      const sessionMs = Math.round(res.locals.agentSessionElapsed || 0);
      const upstreamMs = Math.round(performance.now() - started);
      res.append("Server-Timing", `agent_session;dur=${sessionMs}, agent_upstream;dur=${upstreamMs}`);
    }
    if (body?.request_id || req.params.rid) {
      const runId = result?.run_id;
      if (typeof runId === 'string' && ID.test(runId)) ids.run_id = runId;
      if (body?.request_id && res.locals.agentSessionElapsed != null && process.env.VIDEORAI_AGENT_TIMINGS === 'true') {
        console.info('[agent-chat timing]', { stage: 'session', duration_ms: Math.round(res.locals.agentSessionElapsed), ...ids });
      }
    }
    return res.status(upstream.status).json(result);
  } catch (cause) {
    if (disconnected?.signal.aborted) return;
    const timedOut = cause?.name === "TimeoutError" || cause?.name === "AbortError";
    return error(res, timedOut ? 504 : 502, timedOut ? "AGENT_TIMEOUT" : "AGENT_UNAVAILABLE", "The agent service did not respond.");
  } finally {
    if (disconnected) res.off("close", onClose);
    if (body?.request_id || req.params.rid) recordTiming(body?.request_id ? 'agent_submit' : 'run_read', started, ids);
  }
}

router.use(requireDashboardAccess);
router.post("/transcribe", (req, res, next) => {
  res.locals.audioUploadStarted = performance.now();
  audioUpload(req, res, (cause) => {
    if (cause?.code === "LIMIT_FILE_SIZE") return error(res, 413, "AUDIO_TOO_LARGE", "Recording exceeds the 10 MB upload limit.");
    if (cause) return error(res, 400, "INVALID_AUDIO", "Upload one audio recording.");
    return next();
  });
}, async (req, res) => {
  const audio = req.file;
  if (!audio?.buffer.length || !/^audio\/(?:webm|mp4|ogg|wav|mpeg|flac|aac|x-wav|m4a|x-m4a)(?:;|$)/i.test(audio.mimetype)) {
    return error(res, 400, "INVALID_AUDIO", "Audio recording is required.");
  }
  const apiKey = String(configured("GEMINI_API_KEY", "") || "").trim();
  if (!apiKey) return error(res, 503, "VOICE_UNAVAILABLE", "Agent voice transcription is not configured on this server.");
  const requestId = typeof req.body?.request_id === 'string' && /^[a-f0-9]{32}$/i.test(req.body.request_id) ? req.body.request_id : undefined;
  const ids = { request_id: requestId };
  recordTiming('audio_upload', res.locals.audioUploadStarted, ids);
  const started = performance.now();
  const controller = new AbortController();
  const onClose = () => controller.abort();
  // Audio upload plus Gemini inference can legitimately take longer than the
  // Agent sign-in timeout. Reuse the configured stream timeout (60s in
  // development) unless a dedicated transcription timeout is provided.
  const transcriptionTimeout = timeout(
    "VIDEORAI_AGENT_TRANSCRIPTION_TIMEOUT_MS",
    timeout("VIDEORAI_AGENT_STREAM_TIMEOUT_MS", 60_000),
  );
  const deadline = AbortSignal.timeout(transcriptionTimeout);
  res.once('close', onClose);
  try {
    const text = await transcribeAgentAudio({
      audio, apiKey, signal: AbortSignal.any([controller.signal, deadline]),
      baseUrl: String(configured("GEMINI_BASE_URL", "") || "").trim(),
      model: String(configuredAny([
        "GEMINI_MODEL",
        "VIDEORAI_AGENT_TRANSCRIPTION_MODEL",
      ], DEFAULT_TRANSCRIPTION_MODEL) || "").trim() || DEFAULT_TRANSCRIPTION_MODEL,
      timeout: transcriptionTimeout,
    });
    if (controller.signal.aborted) return;
    if (deadline.aborted) return error(res, 504, "VOICE_TIMEOUT", "Voice transcription timed out. Try a shorter recording.");
    if (!text) return error(res, 422, "NO_SPEECH", "No speech was detected in the recording.");
    return res.set("Cache-Control", "no-store").json({ text });
  } catch (cause) {
    if (controller.signal.aborted) return;
    const providerStatus = Number(cause?.status);
    if (deadline.aborted || providerStatus === 504 || cause?.name === "TimeoutError" || cause?.name === "AbortError") {
      return error(res, 504, "VOICE_TIMEOUT", "Voice transcription timed out. Try a shorter recording.");
    }
    const tlsCode = cause?.cause?.code;
    if (TRANSCRIPTION_TLS_ERRORS.has(tlsCode)) {
      console.warn('[agent-chat] Transcription gateway certificate verification failed', { ...ids, tlsCode });
      return error(res, 503, "VOICE_UNAVAILABLE", "The server could not verify the transcription service certificate. Use Text chat or contact support.");
    }
    console.warn('[agent-chat] Transcription failed', { ...ids, providerStatus: Number.isInteger(providerStatus) ? providerStatus : undefined, invalidJson: cause instanceof SyntaxError });
    return error(res, 502, "VOICE_FAILED", "Server transcription failed. Try again or use Text chat.");
  } finally {
    res.removeListener('close', onClose);
    recordTiming('gemini_transcription', started, ids);
  }
});
router.use(access);
router.get('/nvr-forms/:aid', checkIds, (req, res) => forward(req, res, 'GET', `/agent/nvr-forms/${req.params.aid}`));
for (const step of ['connect', 'cameras', 'direct', 'cancel']) {
  router.post(`/nvr-forms/:aid/${step}`, checkIds, (req, res) => forward(
    req, res, 'POST', `/agent/nvr-forms/${req.params.aid}/${step}`, step === 'cancel' ? undefined : req.body, step === 'cancel' ? 10_000 : 130_000,
  ));
}
router.get('/commands', (req, res) => forward(req, res, 'GET', '/agent/commands', undefined, 60_000));
function runCommand(req, res) {
  const { command, request_id: requestId } = req.body || {};
  if (typeof command !== 'string' || command.length > MAX_MESSAGE_LENGTH
    || !/^\/[a-z][a-z0-9_-]*(?:\s|$)/i.test(command.trim()) || typeof requestId !== 'string' || !ID.test(requestId)) {
    return error(res, 400, 'INVALID_COMMAND', 'A valid slash command and request ID are required.');
  }
  const path = req.params.cid ? `/agent/conversations/${req.params.cid}/commands` : '/agent/commands';
  return forward(req, res, 'POST', path, { command: command.trim(), request_id: requestId }, 90_000);
}
router.post('/commands', runCommand);
router.post('/conversations/:cid/commands', checkIds, runCommand);
router.get('/conversations/:cid/export/:format', checkIds, (req, res) => {
  const { cid, format } = req.params;
  if (format !== 'md' && format !== 'pdf') return error(res, 400, 'INVALID_FORMAT', 'Choose Markdown or PDF.');
  return forwardAgentImage(res, `/agent/conversations/${cid}/export/${format}`,
    format === 'pdf' ? 'application/pdf' : ['text/markdown', 'text/plain'], 'The conversation export is unavailable.');
});
router.post("/conversations", (req, res) => forward(req, res, "POST", "/agent/conversations", undefined, 60_000));
router.get("/conversations", (req, res) => forward(req, res, "GET", "/agent/conversations", undefined, 60_000));
router.get("/conversations/:cid", checkIds, (req, res) => forward(req, res, "GET", `/agent/conversations/${req.params.cid}`, undefined, 60_000));
router.delete("/conversations/:cid", checkIds, (req, res) => forward(req, res, "DELETE", `/agent/conversations/${req.params.cid}`));
router.post("/conversations/:cid/messages", checkIds, (req, res) => {
  const { request_id: requestId, message } = req.body || {};
  if (typeof requestId !== "string" || !ID.test(requestId) || typeof message !== "string"
    || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
    return error(res, 400, "INVALID_MESSAGE", "A valid request_id and message are required.");
  }
  return forward(req, res, "POST", `/agent/conversations/${req.params.cid}/messages`, { request_id: requestId, message }, 90_000);
});
router.post('/conversations/:cid/image-messages', checkIds, (req, res) => {
  const { request_id: requestId, message, images } = req.body || {};
  if (typeof requestId !== 'string' || !ID.test(requestId) || typeof message !== 'string' || message.length > MAX_MESSAGE_LENGTH) {
    return error(res, 400, 'INVALID_MESSAGE', 'A valid request ID and message are required.');
  }
  if (!Array.isArray(images) || !images.length || images.length > MAX_CHAT_IMAGES) {
    return error(res, 400, 'INVALID_IMAGES', `Attach between 1 and ${MAX_CHAT_IMAGES} images.`);
  }
  let totalBytes = 0;
  for (const image of images) {
    const bytes = chatImageSize(image);
    if (!bytes || bytes > MAX_CHAT_IMAGE_BYTES) {
      return error(res, 400, 'INVALID_IMAGES', 'Attach valid JPG, PNG, WebP or GIF images up to 10 MB each.');
    }
    totalBytes += bytes;
    if (totalBytes > MAX_CHAT_IMAGE_TOTAL_BYTES) return error(res, 413, 'INVALID_IMAGES', 'Images must total 30 MB or less.');
  }
  return forward(req, res, 'POST', `/agent/conversations/${req.params.cid}/image-messages`, { request_id: requestId, message, images }, 90_000);
});
router.get('/conversations/:cid/images/:imageId', checkIds, (req, res) => {
  const { cid, imageId } = req.params;
  if (!ID.test(imageId)) return error(res, 400, 'INVALID_ID', 'Invalid image identifier.');
  return forwardAgentImage(res, `/agent/conversations/${cid}/images/${imageId}`, Object.keys(chatImageSignatures), 'The chat image is unavailable.', chatImageSignatures);
});
router.get("/runs/:rid", checkIds, (req, res) => forward(req, res, "GET", `/agent/runs/${req.params.rid}`, undefined, 60_000));
router.post("/runs/:rid/cancel", checkIds, (req, res) => forward(req, res, "POST", `/agent/runs/${req.params.rid}/cancel`));
router.post("/runs/:rid/recover", checkIds, (req, res) => forward(req, res, "POST", `/agent/runs/${req.params.rid}/recover`));

router.post('/actions/:aid/decision', checkIds, (req, res) => {
  const { decision, proposalVersion, digest } = req.body || {};
  if (!['approve', 'cancel'].includes(decision) || !Number.isSafeInteger(proposalVersion) || typeof digest !== 'string' || !digest)
    return error(res, 400, 'INVALID_REQUEST', 'Invalid decision.');
  return forward(req, res, 'POST', `/agent/actions/${req.params.aid}/decision`, { decision, proposalVersion, digest });
});
router.get('/capabilities', (req, res) => forward(req, res, 'GET', '/agent/capabilities'));
router.get('/guides/:name', (req, res) => {
  const { name } = req.params;
  if (/^[a-z0-9-]{1,60}\.png$/.test(name)) return forwardAgentImage(res, '/agent/guides/' + name, 'image/png');
  if (name === 'create-account' || name === 'login') return forward(req, res, 'GET', '/agent/guides/' + name);
  return error(res, 404, 'NOT_FOUND', 'Guide not found.');
});
router.get('/camera-inventory/:inventoryId', (req, res) => {
  const { inventoryId } = req.params;
  if (!/^[a-f0-9]{32}$/i.test(inventoryId)) return error(res, 404, 'ROUTE_NOT_ALLOWED', 'Invalid inventory path.');
  return forward(req, res, 'GET', '/agent/camera-inventory/' + inventoryId);
});
router.post('/camera-inventory/:inventoryId/export-links', async (req, res) => {
  const { inventoryId } = req.params;
  if (!inventoryIdPattern.test(inventoryId)) return error(res, 404, 'ROUTE_NOT_ALLOWED', 'Invalid inventory path.');
  const { baseUrl, token } = res.locals.agentChat;
  let { session } = res.locals.agentChat;
  const path = '/agent/camera-inventory/' + inventoryId;
  const read = () => fetch(baseUrl + path, {
    headers: { ...gatewayHeaders(), Authorization: `Bearer ${session}` },
    signal: AbortSignal.timeout(timeout('DETECTION_AGENT_TIMEOUT_MS', 25_000)),
  });
  res.set('Cache-Control', 'no-store');
  try {
    let upstream = await read();
    if (upstream.status === 401) {
      session = await agentSession(token, baseUrl, true);
      upstream = await read();
    }
    if (!upstream.ok) return agentError(res, upstream);
    const { nvrs } = await upstream.json();
    if (!Array.isArray(nvrs)) throw new Error('Invalid inventory');

    const prefix = path + '/images/';
    const hrefs = nvrs.flatMap(({ cameras }) => (cameras || []).flatMap((camera) =>
      [camera.image?.href, ...(camera.detections || []).map((item) => item.image)]));
    const files = new Set(hrefs.filter((href) => typeof href === 'string' && href.startsWith(prefix))
      .map((href) => href.slice(prefix.length)).filter((file) => inventoryFilePattern.test(file)));
    if (!files.size) return res.json({ images: {} });

    const cached = sessionCache.get(createHash('sha256').update(token).digest('hex'));
    if (cached?.session !== session || cached.expiresAt <= Date.now()) {
      return error(res, 401, 'UNAUTHENTICATED', 'The agent session has expired.');
    }
    const grant = exportKey();
    const images = [...files].map((file) => ({ file, key: exportKey() }));
    const expiresAt = new Date(Math.min(cached.expiresAt, Date.now() + 60 * 60_000));
    await InventoryExportGrant.create({ _id: grant, inventoryId, session, images, expiresAt });
    return res.json({ grant, images: Object.fromEntries(images.map(({ file, key }) => [file, key])) });
  } catch {
    return error(res, 502, 'AGENT_UNAVAILABLE', 'Could not create zone image links.');
  }
});
router.get('/reports/:reportId/:fileName', async (req, res) => {
  const reportId = String(req.params.reportId || '');
  const fileName = String(req.params.fileName || '');
  if (!/^[a-f0-9]{32}$/i.test(reportId) || !/^[a-z0-9][a-z0-9._-]{0,120}\.(pdf|xlsx|csv)$/i.test(fileName)) {
    return error(res, 404, 'ROUTE_NOT_ALLOWED', 'Invalid report path.');
  }
  try {
    const send = () => fetch(`${res.locals.agentChat.baseUrl}/agent/reports/${reportId}/${encodeURIComponent(fileName)}`, {
      headers: { ...gatewayHeaders(), Authorization: `Bearer ${res.locals.agentChat.session}` },
      signal: AbortSignal.timeout(timeout('DETECTION_AGENT_TIMEOUT_MS', 25_000)),
    });
    let upstream = await send();
    if (upstream.status === 401) {
      res.locals.agentChat.session = await agentSession(res.locals.agentChat.token, res.locals.agentChat.baseUrl, true);
      upstream = await send();
    }
    if (!upstream.ok) return agentError(res, upstream);
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const headers = { 'Cache-Control': 'no-store', 'Content-Type': contentType };
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) headers['Content-Disposition'] = disposition;
    headers['X-Content-Type-Options'] = 'nosniff';
    const bytes = Buffer.from(await upstream.arrayBuffer());
    const body = /\.xlsx$/i.test(fileName) ? await formatAgentReportWorkbook(bytes) : bytes;
    return res.status(200).set(headers).send(body);
  } catch { return error(res, 502, 'AGENT_UNAVAILABLE', 'The report is unavailable.'); }
});
async function forwardAgentImage(res, path, contentType = 'image/jpeg', failureMessage = 'The preview is unavailable.', signatures) {
  try {
    const send = () => fetch(res.locals.agentChat.baseUrl + path, {
      headers: { ...gatewayHeaders(), Authorization: `Bearer ${res.locals.agentChat.session}` },
      signal: AbortSignal.timeout(timeout('DETECTION_AGENT_TIMEOUT_MS', 25_000)),
    });
    let upstream = await send();
    if (upstream.status === 401 && res.locals.agentChat.token) {
      res.locals.agentChat.session = await agentSession(res.locals.agentChat.token, res.locals.agentChat.baseUrl, true);
      upstream = await send();
    }
    if (!upstream.ok) return agentError(res, upstream);
    const receivedType = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const allowedTypes = [contentType].flat();
    const genericImage = signatures && (!receivedType || receivedType === 'application/octet-stream');
    if (!genericImage && !allowedTypes.includes(receivedType)) return error(res, 502, 'AGENT_UNAVAILABLE', failureMessage);
    const bytes = Buffer.from(await upstream.arrayBuffer());
    const type = genericImage ? allowedTypes.find((mime) => signatures[mime](bytes.subarray(0, 12))) : receivedType;
    if (!type || (signatures && !signatures[type](bytes.subarray(0, 12)))) return error(res, 502, 'AGENT_UNAVAILABLE', failureMessage);
    return res.status(200).set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).type(type).send(bytes);
  } catch { return error(res, 502, 'AGENT_UNAVAILABLE', failureMessage); }
}
router.get('/actions/:aid/preview', checkIds, (req, res) =>
  forwardAgentImage(res, '/agent/actions/' + req.params.aid + '/preview'));

export async function serveInventoryExportImage(req, res) {
  const { grant, key } = req.params;
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  if (!inventoryIdPattern.test(grant) || !inventoryIdPattern.test(key)) return res.sendStatus(404);
  const baseUrl = agentBaseUrl();
  if (!baseUrl || String(configured("DETECTION_AGENT_ENABLED", configured("VIDEORAI_AGENT_ENABLED", false))) !== "true") {
    return res.sendStatus(503);
  }
  try {
    const record = await InventoryExportGrant.findOne({ _id: grant, expiresAt: { $gt: new Date() } }).lean();
    const image = record?.images.find((item) => item.key === key);
    if (!image) return res.sendStatus(404);
    res.locals.agentChat = { baseUrl, session: record.session };
    return forwardAgentImage(res, '/agent/camera-inventory/' + record.inventoryId + '/images/' + image.file);
  } catch {
    return res.sendStatus(502);
  }
}
router.get('/camera-inventory/:inventoryId/images/:fileName', (req, res) => {
  const { inventoryId, fileName } = req.params;
  if (!inventoryIdPattern.test(inventoryId) || !inventoryFilePattern.test(fileName)) {
    return error(res, 404, 'ROUTE_NOT_ALLOWED', 'Invalid inventory image path.');
  }
  return forwardAgentImage(res, '/agent/camera-inventory/' + inventoryId + '/images/' + fileName);
});
router.post('/sign-out', async (req, res) => {
  const { token, baseUrl, session } = res.locals.agentChat;
  try { await fetch(`${baseUrl}/agent/sign-out`, { method: 'POST', headers: { ...gatewayHeaders(), Authorization: `Bearer ${session}` }, signal: AbortSignal.timeout(5000) }); }
  catch { /* Clear the local session even if the agent is unavailable. */ }
  sessionCache.delete(createHash('sha256').update(token).digest('hex'));
  return res.json({ signed_out: true });
});

router.get("/runs/:rid/events", checkIds, async (req, res) => {
  const rawAfter = req.query.after ?? req.get("Last-Event-ID") ?? "0";
  if (!/^\d+$/.test(String(rawAfter)) || !Number.isSafeInteger(Number(rawAfter))) {
    return error(res, 400, "INVALID_ID", "Invalid event cursor.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout("VIDEORAI_AGENT_STREAM_TIMEOUT_MS", 60_000));
  res.once("close", () => controller.abort());
  try {
    const send = () => fetch(`${res.locals.agentChat.baseUrl}/agent/runs/${req.params.rid}/events?after=${rawAfter}`, {
      headers: { ...gatewayHeaders(), Authorization: `Bearer ${res.locals.agentChat.session}`, Accept: "text/event-stream" },
      signal: controller.signal,
    });
    let upstream = await send();
    if (upstream.status === 401) {
      res.locals.agentChat.session = await agentSession(res.locals.agentChat.token, res.locals.agentChat.baseUrl, true);
      upstream = await send();
    }
    if (!upstream.ok) return agentError(res, upstream);
    if (!upstream.body || !upstream.headers.get("content-type")?.includes("text/event-stream")) {
      return error(res, 502, "AGENT_UNAVAILABLE", "The agent service returned an invalid event stream.");
    }
    res.status(200).set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    if (!res.headersSent) error(res, controller.signal.aborted ? 504 : 502, controller.signal.aborted ? "AGENT_TIMEOUT" : "AGENT_UNAVAILABLE", "The agent event stream ended unexpectedly.");
    else res.end();
  } finally {
    clearTimeout(timer);
  }
});

export default router;
