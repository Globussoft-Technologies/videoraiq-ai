import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ImagePlus, Mic, Send, Square, X } from 'lucide-react';
import { agentApi } from './agentApi';
import AgentImagePreview from './AgentImagePreview';
import { imageFileSizeLabel, readChatImage } from './chatImageFiles';
import { credentialKind } from './credentialGuard';
import { commandName } from './slashCommands';
import { prompts } from './data';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const drafts = new Map();
const imageDrafts = new Map();
const draftKey = (id) => id || 'new';
export const clearNewChatDraft = () => {
  drafts.delete('new');
  imageDrafts.delete('new');
};
export function copyDraftToNewChat(conversationId) {
  const text = drafts.get(draftKey(conversationId));
  const images = imageDrafts.get(draftKey(conversationId));
  clearNewChatDraft();
  if (text) drafts.set('new', text);
  if (images?.length) imageDrafts.set('new', images);
}

export default function ChatInput({ onSend, sending, lockReason, submissionLocked, conversationId, commands = [], imageLimits, onToast }) {
  const existingChat = Boolean(conversationId);
  const [value, setValue] = useState(() => drafts.get(draftKey(conversationId)) || '');
  const [error, setError] = useState('');
  useEffect(() => { if (error) onToast?.(error); }, [error]);
  useEffect(() => {
    const key = draftKey(conversationId);
    if (value && !credentialKind(value)) drafts.set(key, value);
    else drafts.delete(key);
  }, [conversationId, value]);
  const [voiceState, setVoiceState] = useState('idle');
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [promptIndex, setPromptIndex] = useState(0);
  const placeholder = existingChat ? 'Ask a follow-up question' : prompts[promptIndex];
  useEffect(() => {
    if (existingChat || value || voiceState !== 'idle') return;
    const timer = window.setInterval(() => setPromptIndex((index) => (index + 1) % prompts.length), 4000);
    return () => window.clearInterval(timer);
  }, [existingChat, value, voiceState]);
  const [focused, setFocused] = useState(false);
  const textInput = useRef(null);
  useEffect(() => {
    const input = textInput.current;
    if (input?.value === '') {
      input.focus({ preventScroll: true });
      input.setSelectionRange(0, 0);
    }
  }, []);
  const imageInput = useRef(null);
  const key = draftKey(conversationId);
  const [images, setImages] = useState(() => imageDrafts.get(key) || []);
  const updateImages = (next) => {
    if (next.length) imageDrafts.set(key, next);
    else imageDrafts.delete(key);
    setImages(next);
  };
  const [previewId, setPreviewId] = useState(null);
  const previewImage = images.find(({ id }) => id === previewId);
  const [readingImages, setReadingImages] = useState(false);
  const [isDragging, setDragging] = useState(false);
  const mounted = useRef(false);
  const reading = useRef(false);
  const submitting = useRef(false);
  const dragDepth = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const recorderRef = useRef(null); const streamRef = useRef(null); const chunksRef = useRef([]);
  const audioRef = useRef(null); const frameRef = useRef(null); const abortRef = useRef(null);
  const cancelledRef = useRef(false); const requestRef = useRef(0); const conversationRef = useRef(conversationId);
  const [commandIndex, setCommandIndex] = useState(0);
  const activeCommandRef = useRef(null);
  const [dismissCommands, setDismissCommands] = useState(false);
  const typedCommand = value.match(/^\/([a-z0-9_-]*)$/i)?.[1].toLowerCase();
  const matches = focused && !dismissCommands && typedCommand !== undefined ? commands.filter((entry) =>
    [entry.name, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].some((name) => String(name).replace(/^\//, '').toLowerCase().startsWith(typedCommand))) : [];
  const commandInput = commandName(value) !== null;
  const activeCommandIndex = matches.length ? commandIndex % matches.length : -1;
  useEffect(() => {
    activeCommandRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeCommandIndex, typedCommand]);
  const busy = sending || Boolean(lockReason) || ['starting', 'recording', 'processing'].includes(voiceState);
  const addFiles = async (files) => {
    if (!imageLimits || busy || reading.current || submitting.current || !files.length) return;
    reading.current = true;
    setReadingImages(true);
    const { types, formatLabel, maxImages, maxBytes, maxTotalBytes } = imageLimits;
    const added = [];
    let problem = '';
    let totalBytes = images.reduce((sum, image) => sum + image.size, 0);
    for (const file of files) {
      if (images.length + added.length >= maxImages) {
        problem ||= `You can attach up to ${maxImages} ${maxImages === 1 ? 'image' : 'images'} per message.`;
        break;
      }
      if (!file.size || !types.includes(file.type)) {
        problem ||= `Choose a supported image (${formatLabel}).`;
      } else if (file.size > maxBytes) {
        problem ||= `Each image must be ${imageFileSizeLabel(maxBytes)} or smaller.`;
      } else if (totalBytes + file.size > maxTotalBytes) {
        problem ||= `Images must total ${imageFileSizeLabel(maxTotalBytes)} or less.`;
      } else {
        try {
          added.push(await readChatImage(file));
          totalBytes += file.size;
        } catch {
          problem ||= 'Could not read an image. Choose the file again.';
        }
        if (!mounted.current) return;
      }
    }
    if (added.length) updateImages([...images, ...added]);
    if (problem) onToast?.(problem);
    reading.current = false;
    setReadingImages(false);
  };

  const handlePaste = (event) => {
    if (!imageLimits) return;
    const clipboard = event.clipboardData;
    const files = Array.from(clipboard.files || []);
    if (!files.length) {
      for (const item of clipboard.items || []) {
        const file = item.kind === 'file' && item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    if (!clipboard.getData('text/plain')) event.preventDefault();
    void addFiles(files);
  };

  const handleDrag = (event) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    const canDrop = Boolean(imageLimits && !busy && !reading.current && !submitting.current);
    if (event.type === 'dragenter') {
      dragDepth.current += 1;
      setDragging(canDrop);
    } else if (event.type === 'dragleave') {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    } else if (event.type === 'dragover') {
      event.dataTransfer.dropEffect = canDrop ? 'copy' : 'none';
    } else {
      dragDepth.current = 0;
      setDragging(false);
      if (canDrop) void addFiles(Array.from(event.dataTransfer.files));
    }
  };

  useEffect(() => {
    const chooseFromPanel = (event) => {
      const text = String(event.detail || '');
      if (!text) return;
      setValue(text);
      setDismissCommands(true);
      window.setTimeout(() => textInput.current?.focus(), 0);
    };
    window.addEventListener('agent-command-prefill', chooseFromPanel);
    return () => window.removeEventListener('agent-command-prefill', chooseFromPanel);
  }, []);

  useLayoutEffect(() => {
    const resize = () => {
      const input = textInput.current;
      if (!input) return;
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 180, window.innerHeight * .3)}px`;
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [value, conversationId, voiceState]);


  const stopTracks = () => { streamRef.current?.getTracks().forEach((track) => track.stop()); streamRef.current = null; if (frameRef.current) cancelAnimationFrame(frameRef.current); frameRef.current = null; audioRef.current?.close?.().catch(() => {}); audioRef.current = null; setVoiceLevel(0); };
  const cancelVoice = () => { cancelledRef.current = true; requestRef.current += 1; abortRef.current?.abort(); abortRef.current = null; if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); stopTracks(); setVoiceState('idle'); };
  useEffect(() => { if (conversationRef.current !== conversationId) { conversationRef.current = conversationId; cancelVoice(); setValue(drafts.get(draftKey(conversationId)) || ''); } }, [conversationId]);
  useEffect(() => () => { cancelledRef.current = true; abortRef.current?.abort(); if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); stopTracks(); }, []);

  const submit = async (event, chosen = value) => {
    event?.preventDefault();
    const text = chosen.trim();
    const isCommand = commandName(text) !== null;
    const attachments = !isCommand && imageLimits ? images : [];
    if (submissionLocked || (!text && !attachments.length) || (!isCommand && (busy || (images.length && !imageLimits))) || reading.current || submitting.current || text.length > 16000) return;
    submitting.current = true;
    setError('');
    drafts.delete(draftKey(conversationId));
    setValue('');
    if (attachments.length) updateImages([]);
    try {
      const result = await onSend(text, attachments.length ? { attachments } : undefined);
      if (!result) throw new Error('Message could not be sent. Try again.');
    } catch (failure) {
      if (mounted.current) {
        if (attachments.length) updateImages(attachments);
        setValue((current) => current || (credentialKind(text) ? '' : text));
        if (failure?.code !== 'EXPIRED_PROPOSAL_BLOCKED') setError(failure?.message || 'Message could not be sent. Try again.');
      }
    } finally {
      submitting.current = false;
    }
  };

  const startVoice = async () => {
    if (busy) return; setError(''); cancelledRef.current = false; const request = ++requestRef.current; const chatId = conversationId; setVoiceState('starting');
    try {
      if (!window.isSecureContext) throw new Error('Voice input requires HTTPS or localhost.');
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser does not support microphone recording.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: { ideal: 1 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      } });
      if (cancelledRef.current || request !== requestRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((type) => MediaRecorder.isTypeSupported(type)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined); recorderRef.current = recorder; chunksRef.current = [];
      recorder.ondataavailable = (chunk) => { if (chunk.data?.size) chunksRef.current.push(chunk.data); };
      recorder.onerror = () => { stopTracks(); setVoiceState('idle'); setError('Recording failed. Please try again.'); };
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' }); stopTracks();
        if (cancelledRef.current || request !== requestRef.current) return;
        if (!blob.size) { setVoiceState('idle'); setError('No audio was recorded. Please try again.'); return; }
        if (blob.size > MAX_FILE_BYTES) { setVoiceState('idle'); setError('Recording exceeds the 10 MB upload limit.'); return; }
        setVoiceState('processing'); const controller = new AbortController(); abortRef.current = controller;
        const extension = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
        try { const result = await agentApi.transcribe({ audio: new File([blob], `voice-${Date.now()}.${extension}`, { type: blob.type }), signal: controller.signal }); if (cancelledRef.current || request !== requestRef.current || chatId !== conversationRef.current) return; const transcript = String(result?.text || '').trim(); if (!transcript) throw new Error('No speech was detected. Please try again.'); setValue((current) => current.trim() ? `${current.trim()} ${transcript}` : transcript); setVoiceState('idle'); window.setTimeout(() => textInput.current?.focus(), 0); }
        catch (failure) { if (failure?.name !== 'AbortError' && request === requestRef.current) { setError(failure?.response?.data?.body?.message || failure?.response?.data?.message || failure?.message || 'Transcription failed. Please try again.'); setVoiceState('idle'); } }
        finally { if (abortRef.current === controller) abortRef.current = null; }
      };
      recorder.start(); setVoiceState('recording');
      try { const AudioContext = window.AudioContext || window.webkitAudioContext; if (AudioContext) { const context = new AudioContext(); const analyser = context.createAnalyser(); analyser.fftSize = 64; context.createMediaStreamSource(stream).connect(analyser); audioRef.current = context; const samples = new Uint8Array(analyser.fftSize); const update = () => { analyser.getByteTimeDomainData(samples); setVoiceLevel(Math.min(1, samples.reduce((sum, sample) => sum + Math.abs(sample - 128), 0) / samples.length / 32)); frameRef.current = requestAnimationFrame(update); }; update(); } } catch { /* Recording works without the optional waveform. */ }
    } catch (failure) {
      stopTracks(); setVoiceState('idle');
      if (failure?.name === 'NotFoundError' && onToast) onToast('No microphone was found.');
      else setError(failure?.name === 'NotAllowedError' ? 'Allow microphone access in your browser and try again.' : failure?.name === 'NotFoundError' ? 'No microphone was found.' : failure?.message || 'Microphone could not start.');
    }
  };
  const chooseCommand = (command, run = false) => {
    const text = '/' + command.name;
    if (run && !command.usage?.includes('<')) submit(null, text);
    else setValue(text + ' ');
    setDismissCommands(true);
    textInput.current?.focus();
  };
  const commandKeys = (event) => {
    if (event.isComposing) return;
    if (matches.length && ['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(event.key)) {
      if (event.key === 'Tab' && event.shiftKey) return;
      event.preventDefault();
      if (event.key === 'Escape') setDismissCommands(true);
      else if (event.key === 'Tab') chooseCommand(matches[commandIndex % matches.length]);
      else setCommandIndex((current) => (current + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (matches.length) {
        event.preventDefault();
        chooseCommand(matches[activeCommandIndex], true);
      } else submit(event);
    }
  };
  const stopVoice = () => { if (recorderRef.current?.state === 'recording') { setVoiceState('processing'); recorderRef.current.stop(); } };

  return <form className={`relative agent-composer ${existingChat ? 'agent-composer-existing' : ''}`} onSubmit={submit}>
    {matches.length > 0 && <div className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] shadow-xl" aria-label="Slash commands">
      <div className="max-h-[min(20rem,42dvh)] overflow-y-auto overscroll-contain p-1">
      {matches.map((entry, index) => <button key={entry.name} type="button" tabIndex={-1} ref={index === activeCommandIndex ? activeCommandRef : null} onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => { if (index !== activeCommandIndex) setCommandIndex(index); }}
        onClick={() => chooseCommand(entry, true)} className={`grid w-full grid-cols-[minmax(0,clamp(5.5rem,17%,8.25rem))_minmax(0,1fr)] items-start gap-x-2 rounded-lg px-3 py-2 text-left ${index === activeCommandIndex ? 'bg-[var(--agent-bg2)]' : ''}`}>
        <code className="break-words text-xs font-semibold text-[var(--agent-command-ink,var(--agent-purple))]">{entry.usage || '/' + entry.name}</code>
        <span className="break-words text-[12.5px] leading-snug text-[var(--agent-muted)]">{entry.summary}</span>
      </button>)}
      </div>
      <p className="px-4 pb-2 pt-1 text-[11px] text-[var(--agent-muted)]">↑ ↓ to pick · Enter to run · Tab to complete · Esc to close</p>
    </div>}
    <div className={`agent-input${isDragging ? ' agent-input-dragging' : ''}`} onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrag}>
      {voiceState !== 'idle' ? <div className={`agent-voice-state ${voiceState}`} role="status"><span className="agent-voice-dot" /><span>{voiceState === 'starting' ? 'Starting microphone…' : voiceState === 'recording' ? 'Listening…' : 'Processing…'}</span><div className="agent-waveform" aria-label="Audio activity">{Array.from({ length: 10 }, (_, index) => <i key={index} style={{ height: `${5 + voiceLevel * (8 + (index % 4) * 3)}px`, animationDelay: `${index * .07}s` }} />)}</div>{voiceState === 'recording' && <button type="button" onClick={stopVoice} aria-label="Stop recording"><Square size={14} />Stop</button>}<button type="button" onClick={cancelVoice} aria-label="Cancel recording"><X size={15} /></button></div> : <>
        {images.length > 0 && <ul className="agent-attachments" aria-label="Images to send">
          {images.map((image, index) => <li key={image.id} className="agent-attachment">
            <button type="button" className="agent-attachment-preview" aria-label={`Preview image ${index + 1}`} onClick={() => setPreviewId(image.id)}>
              <img src={image.url} alt="" />
            </button>
            <button type="button" className="agent-attachment-remove" aria-label={`Remove image ${index + 1}`} disabled={busy || readingImages} onClick={() => updateImages(images.filter(({ id }) => id !== image.id))}><X size={12} /></button>
          </li>)}
        </ul>}
        {readingImages && <span className="agent-image-reading" role="status">Reading images…</span>}
        <textarea ref={textInput} onPaste={handlePaste} value={value} rows={1} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChange={(event) => { setValue(event.target.value); setCommandIndex(0); setDismissCommands(false); }} onKeyDown={commandKeys} placeholder={placeholder} aria-label="Message VideoraAI" />
        <div className="agent-input-actions">
          {imageLimits && <div className="agent-input-tools">
            <button type="button" className="agent-tool" title="Attach images, or paste or drop them here" aria-label="Attach images" disabled={busy || readingImages} onClick={() => imageInput.current?.click()}><ImagePlus size={18} /></button>
            <input ref={imageInput} type="file" accept={imageLimits.types.join(',')} multiple={imageLimits.maxImages > 1} hidden onChange={(event) => {
              void addFiles(Array.from(event.currentTarget.files || []));
              event.currentTarget.value = '';
            }} />
          </div>}
          <div className="agent-input-submit ml-auto">{!submissionLocked && <span className="agent-input-hint">Enter to send</span>}<button type="button" className="agent-tool" title="Record voice" aria-label="Start voice recording" disabled={busy || readingImages} onClick={startVoice}><Mic size={18} /></button><button className="agent-send" type="submit" title="Send message" aria-label="Send message" disabled={submissionLocked || (!value.trim() && !(imageLimits && images.length)) || value.trim().length > 16000 || readingImages || (!commandInput && (busy || Boolean(images.length && !imageLimits)))}>{sending ? <span className="agent-send-spinner" /> : <Send size={18} />}</button></div>
        </div>
      </>}
    </div>
    {previewImage && <AgentImagePreview image={previewImage.url} title="Image preview" onClose={() => setPreviewId(null)} />}
    <p className="agent-composer-note"><strong>Type / for commands</strong>{' \u00b7 '}AI can make mistakes. Changes require your approval.</p>
    {(lockReason || sending) && <p className="agent-composer-note" role="status">{lockReason || 'Sending\u2026'}</p>}
    {value.length > 12800 && <small>{value.length}/16,000 characters</small>}
  </form>;
}
