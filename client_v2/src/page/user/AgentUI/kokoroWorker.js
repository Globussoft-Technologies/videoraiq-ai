// Runs Kokoro-82M text-to-speech off the main thread. Free, local, no API key.
import { KokoroTTS } from 'kokoro-js';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let ttsPromise = null;

const loadModel = (id) => {
  const progress_callback = ({ status }) => {
    if (status === 'progress' || status === 'done') self.postMessage({ id, type: 'progress' });
  };
  ttsPromise ??= KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm', progress_callback })
    .catch(() => KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm', progress_callback }))
    .catch((error) => { ttsPromise = null; throw error; });
  return ttsPromise;
};

self.onmessage = async ({ data }) => {
  const { id, type, text, voice } = data || {};
  try {
    const tts = await loadModel(id);
    if (type === 'load') {
      self.postMessage({ id, type: 'ready' });
      return;
    }
    const audio = await tts.generate(text, { voice });
    const samples = audio.audio;
    self.postMessage({ id, type: 'audio', samples, sampleRate: audio.sampling_rate }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ id, type: 'error', message: String(error?.message || error) });
  }
};
