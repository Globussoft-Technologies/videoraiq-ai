export const WHISPER_TIMEOUT_MS = 120_000;
const SAMPLE_RATE = 16_000;
let worker;
let nextId = 0;
const pending = new Map();

function resetWorker(error) {
  worker?.terminate();
  worker = null;
  for (const request of pending.values()) request.reject(error);
  pending.clear();
}

function request(audio, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!worker) {
    worker = new Worker(new URL('./whisperDictationWorker.js', import.meta.url), { type: 'module' });
    worker.onerror = () => resetWorker(new Error('Whisper worker failed.'));
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (data.error) job?.reject(new Error('Whisper could not transcribe.'));
      else job?.resolve(data.text);
    };
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const abort = () => finish(reject, signal.reason);
    const timer = setTimeout(() => resetWorker(new Error('Whisper timed out.')), WHISPER_TIMEOUT_MS);
    function finish(callback, value) {
      clearTimeout(timer);
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      callback(value);
    }
    pending.set(id, { resolve: (text) => finish(resolve, text), reject: (error) => finish(reject, error) });
    signal?.addEventListener('abort', abort, { once: true });
    try { worker.postMessage({ id, audio }, audio ? [audio.buffer] : []); }
    catch (error) { finish(reject, error); }
  });
}

let preload;
export async function preloadSpeechModel() {
  preload ??= request().finally(() => { preload = null; });
  return preload;
}

export const isSpeechSupported = () => Boolean(
  window.Worker && window.WebAssembly && navigator.mediaDevices?.getUserMedia
  && (window.AudioContext || window.webkitAudioContext)
  && window.OfflineAudioContext,
);

async function resample(samples, rate) {
  if (rate === SAMPLE_RATE) return samples;
  const context = new OfflineAudioContext(1, Math.ceil(samples.length * SAMPLE_RATE / rate), SAMPLE_RATE);
  const buffer = context.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  return (await context.startRendering()).getChannelData(0);
}

export class WhisperRecognition {
  constructor({ stream, context } = {}) {
    this.sharedStream = stream;
    this.sharedContext = context;
  }

  start() {
    if (this.session) throw new DOMException('Recognition is already active.', 'InvalidStateError');
    const session = { controller: new AbortController(), chunks: [], length: 0, peak: 0 };
    this.session = session;
    void preloadSpeechModel().catch(() => {});
    void this.capture(session);
  }

  async capture(session) {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      const context = this.sharedContext || new Context();
      session.context = context;
      const resumed = context.resume();
      void resumed.catch(() => {});
      const stream = this.sharedStream || await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      } });
      if (this.session !== session || session.stopping) {
        if (!this.sharedStream) stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      await resumed;
      if (this.session !== session || session.stopping) return;
      session.source = context.createMediaStreamSource(stream);
      session.processor = context.createScriptProcessor(4096, 1, 1);
      session.processor.onaudioprocess = ({ inputBuffer }) => {
        if (session.stopping || this.session !== session) return;
        const limit = context.sampleRate * 60;
        const samples = inputBuffer.getChannelData(0).slice(0, limit - session.length);
        for (const sample of samples) session.peak = Math.max(session.peak, Math.abs(sample));
        session.chunks.push(samples);
        session.length += samples.length;
        if (session.length >= limit) this.stop();
      };
      session.source.connect(session.processor);
      session.processor.connect(context.destination);
      this.onstart?.();
    } catch (error) {
      if (this.session !== session || session.stopping) return;
      const code = error.name === 'NotAllowedError' || error.name === 'SecurityError' ? 'not-allowed' : 'audio-capture';
      this.finish(session, code);
    }
  }

  stop() {
    const session = this.session;
    if (!session || session.stopping) return;
    session.stopping = true;
    this.releaseCapture(session);
    void this.transcribe(session);
  }

  async transcribe(session) {
    try {
      if (session.length && session.peak >= 0.002) {
        const samples = new Float32Array(session.length);
        let offset = 0;
        for (const chunk of session.chunks) {
          samples.set(chunk, offset);
          offset += chunk.length;
        }
        session.chunks.length = 0;
        const audio = await resample(samples, session.context.sampleRate);
        const text = await request(audio, session.controller.signal);
        if (this.session !== session) return;
        if (text) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      }
      this.finish(session);
    } catch {
      this.finish(session, 'model-unavailable');
    }
  }

  releaseCapture(session) {
    if (session.processor) session.processor.onaudioprocess = null;
    session.source?.disconnect();
    session.processor?.disconnect();
    if (!this.sharedStream) session.stream?.getTracks().forEach((track) => track.stop());
    if (!this.sharedContext && session.context && session.context.state !== 'closed') {
      void session.context.close().catch(() => {});
    }
  }

  finish(session, error) {
    if (this.session !== session) return;
    this.session = null;
    if (!session.stopping) this.releaseCapture(session);
    if (error) this.onerror?.({ error });
    this.onend?.();
  }

  abort() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.controller.abort();
    if (!session.stopping) this.releaseCapture(session);
  }
}
