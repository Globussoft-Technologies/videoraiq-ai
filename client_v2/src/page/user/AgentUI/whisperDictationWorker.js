import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;
let model;

let queue = Promise.resolve();

self.onmessage = ({ data: { id, audio } }) => {
  queue = queue.then(() => transcribeRequest(id, audio));
};

async function transcribeRequest(id, audio) {
  try {
    model ??= pipeline('automatic-speech-recognition', 'Xenova/whisper-small.en', {
      device: 'wasm',
      dtype: 'q8',
    }).catch((error) => { model = null; throw error; });
    const transcribe = await model;
    if (!audio) { self.postMessage({ id }); return; }
    const result = await transcribe(audio, { chunk_length_s: 25, stride_length_s: 4 });
    self.postMessage({ id, text: result.text.trim() });
  } catch {
    self.postMessage({ id, error: true });
  }
}
