/** Browser speech playback shared by reply cards and voice chat. */
const femaleVoiceName = /\b(?:female|jenny|aria|ava|samantha|victoria|zira|karen|moira|tessa|hazel|heera|priya|emma|olivia|allison|libby|susan|kavya)\b/i;
const hasNativeVoice = () => Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
export const supportsSpeechPlayback = hasNativeVoice;

export function selectBrowserVoice() {
  const voices = window.speechSynthesis?.getVoices() || [];
  const english = voices.filter((voice) => /^en(?:[-_]|$)/i.test(voice.lang));
  const female = english.filter((voice) => femaleVoiceName.test(voice.name));
  return female.find((voice) => voice.localService)
    || female[0]
    || english.find((voice) => voice.localService)
    || english[0]
    || null;
}

export function createUtterance(text, voice = selectBrowserVoice()) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = voice?.lang || 'en-US';
  if (voice) utterance.voice = voice;
  return utterance;
}

export function speakUtterance(utterance) {
  window.speechSynthesis.speak(utterance);
}

const listeners = new Set();
let playback = { id: null, state: 'idle' };
let playToken = 0;
let startTimer;
let activeUtterance = null;

function setPlayback(next) {
  playback = next;
  listeners.forEach((listener) => listener());
}

export const getPlayback = () => playback;
export function subscribePlayback(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function stopSpeech() {
  playToken += 1;
  clearTimeout(startTimer);
  activeUtterance = null;
  const synth = window.speechSynthesis;
  synth?.cancel();
  if (synth?.paused) synth.resume();
  if (playback.state !== 'idle') setPlayback({ id: null, state: 'idle' });
}

export function pauseReadAloud() {
  if (playback.state !== 'speaking') return;
  window.speechSynthesis.pause();
  setPlayback({ ...playback, state: 'paused' });
}

export function resumeReadAloud() {
  if (playback.state !== 'paused') return;
  window.speechSynthesis.resume();
  setPlayback({ ...playback, state: 'speaking' });
}

export function readAloud(id, text) {
  stopSpeech();
  if (!supportsSpeechPlayback()) {
    setPlayback({ id, state: 'error' });
    return;
  }
  const words = String(text || '').match(/\S+/g) || [];
  if (!words.length) return;
  const token = playToken;
  const voice = selectBrowserVoice();
  let offset = 0;
  const fail = () => {
    if (token !== playToken) return;
    stopSpeech();
    setPlayback({ id, state: 'error' });
  };

  const playNext = () => {
    if (token !== playToken) return;
    if (offset === words.length) {
      activeUtterance = null;
      setPlayback({ id: null, state: 'idle' });
      return;
    }
    const first = offset;
    let segment = words[offset++];
    while (offset < words.length && segment.length + 1 + words[offset].length <= 220) {
      segment += ' ' + words[offset++];
    }
    const utterance = createUtterance(segment, voice);
    activeUtterance = utterance;
    const isCurrent = () => token === playToken && activeUtterance === utterance;
    utterance.onstart = () => {
      if (!isCurrent()) return;
      clearTimeout(startTimer);
      if (playback.state !== 'paused') setPlayback({ id, state: 'speaking', word: first });
    };
    utterance.onboundary = ({ name, charIndex }) => {
      if (!isCurrent() || playback.state !== 'speaking' || (name && name !== 'word')) return;
      const word = first + Math.max(0, (segment.slice(0, charIndex + 1).match(/\S+/g) || []).length - 1);
      if (word !== playback.word) setPlayback({ id, state: 'speaking', word });
    };
    utterance.onend = () => { if (isCurrent()) { clearTimeout(startTimer); playNext(); } };
    utterance.onerror = () => { if (isCurrent()) fail(); };
    startTimer = setTimeout(fail, 8_000);
    try { speakUtterance(utterance); } catch { fail(); }
  };
  setPlayback({ id, state: 'loading' });
  playNext();
}
