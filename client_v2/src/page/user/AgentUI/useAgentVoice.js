import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { WhisperRecognition, isSpeechSupported, preloadSpeechModel } from './whisperRecognition';
import { createUtterance, selectBrowserVoice, speakUtterance, stopSpeech, supportsSpeechPlayback } from './kokoroSpeech';

const SILENCE_MS = 1400;
const BARGE_IN_LEVEL = 0.04;
const BARGE_IN_HOLD_MS = 160;
const SPEECH_LEVEL = 0.018;
const SPEECH_CONTINUATION_LEVEL = 0.009;
const VOICE_REPLY_WAIT_MS = 30_000;
const PLAYBACK_START_MS = 8_000;
const TABLE = /^[^\n]*\n\s*\|?\s*:?-{3,}:?\s*\|[^\n]*(?:\n[^\n]*\|[^\n]*)*/gm;
const pendingStatuses = new Set(['queued', 'running', 'verification_pending']);
const getSpeechRecognition = () => (isSpeechSupported() ? WhisperRecognition : null);

function stopRecognition(session) {
  const recognition = session.recognition;
  session.recognition = null;
  if (!recognition) return;
  recognition.onresult = recognition.onerror = recognition.onend = null;
  try { recognition.abort(); } catch { /* already stopped */ }
}

function measureTurn(turn, stage, start) {
  if (!turn || start == null) return;
  performance.measure('videoraiq.voice.' + stage, {
    start, end: performance.now(),
    detail: { request_id: turn.requestId, conversation_id: turn.conversationId, run_id: turn.runId },
  });
}

export function spokenReply(message) {
  if (message.status === 'approval_required') return 'This action needs your approval. Please review the proposal on screen.';
  const answer = message.errorMessage || message.report?.summary || message.text || message.report?.clarification || message.report?.findings?.[0]?.statement || '';
  let tableRows = 0;
  const withoutTables = answer.replace(TABLE, (table) => {
    tableRows += table.trim().split('\n').length - 2;
    return '';
  });
  const plain = withoutTables
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?:^|\s+)The full (?:reply|result|answer) is (?:available )?in Text chat[.!]?\s*$/i, '')
    .trim();
  if (tableRows || message.ui || message.report?.findings?.length || message.report?.recommendations?.length || message.report?.total_matching != null) {
    const excerpt = plain.match(/^.{1,240}?[.!?](?=\s|$)/)?.[0]
      || (plain.length <= 240 ? plain : `${plain.slice(0, 240).replace(/\s+\S*$/, '')}.`);
    const summary = excerpt || (tableRows ? `The table has ${tableRows} ${tableRows === 1 ? 'row' : 'rows'}.` : '');
    return summary || 'I don’t have a spoken summary for this result.';
  }
  if (plain.length > 300) {
    const excerpt = plain.slice(0, 275);
    const sentences = excerpt.match(/^.*[.!?](?=\s|$)/)?.[0];
    const opening = sentences && sentences.length >= 60 ? sentences : excerpt.replace(/\s+\S*$/, '');
    return `${opening.replace(/[,;:]$/, '')}${/[.!?]$/.test(opening) ? '' : '.'}`;
  }
  return plain || 'I don’t have a spoken summary for this result.';
}

export function useAgentVoice({ activeId, messages, sending, lockReason, uncertain, blocked, send, onNvrRequest, onToast }) {
  const sessionRef = useRef(null);
  const latest = useRef(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [status, setStatus] = useState('');
  const [reply, setReply] = useState(null);
  const [captions, setCaptions] = useState([]);
  const [spokenOffset, setSpokenOffset] = useState(-1);
  const [question, setQuestion] = useState('');

  useLayoutEffect(() => {
    latest.current = { activeId, sending, lockReason, blocked, send, onNvrRequest };
  });

  const release = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    clearInterval(session.meter);
    clearInterval(session.captionTimer);
    clearInterval(session.interruptionMeter);
    clearTimeout(session.playbackTimer);
    clearTimeout(session.replyTimer);
    session.controller?.abort();
    stopRecognition(session);
    session.stream?.getTracks().forEach((track) => track.stop());
    session.context?.close().catch(() => {});
    if (session.utterance) stopSpeech();
  }, []);

  const end = useCallback(() => {
    release();
    setStatus('');
    setReply(null);
    setCaptions([]);
    setQuestion('');
  }, [release]);

  const interrupt = useCallback(() => {
    const session = sessionRef.current;
    if (!session?.utterance) return;
    session.utterance = null;
    clearInterval(session.captionTimer);
    clearInterval(session.interruptionMeter);
    clearTimeout(session.playbackTimer);
    clearTimeout(session.replyTimer);
    session.previousTurn = session.turn;
    session.listenSince = performance.now();
    stopSpeech();
    setSpokenOffset(-1);
    setReply(null);
    setStatus('Waiting to listen');
  }, []);

  useLayoutEffect(() => release, [release]);

  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || session.chatId === activeId) return;
    // The first voice message can create the conversation.
    if (!session.chatId && session.submitting && activeId) session.chatId = activeId;
    else end();
  }, [activeId, end]);

  function fail(session, error) {
    if (sessionRef.current !== session) return;
    end();
    const message = error?.name === 'NotAllowedError'
      ? 'Allow microphone access in your browser and try again.'
      : error?.name === 'NotFoundError' ? 'No microphone was found.'
        : error?.response?.data?.body?.message || error?.message || 'Voice mode could not continue.';
    const payload = error?.response?.data;
    if (error?.name === 'NotFoundError' && onToast) {
      setErrorMessage('');
      onToast(message);
      return;
    }
    setErrorMessage(payload?.body?.message || payload?.message || message);
  }

  function startReplyDeadline(session) {
    clearTimeout(session.replyTimer);
    session.replyTimer = setTimeout(() => {
      if (sessionRef.current !== session) return;
      const message = session.submitting || session.turn?.acceptedAt != null
        ? 'Voice reached its 30-second limit. Check Text chat for the request status.'
        : 'No voice reply within 30 seconds. Try again.';
      fail(session, new Error(message));
    }, VOICE_REPLY_WAIT_MS);
  }

  async function submitTranscript(session, text) {
    const transcript = String(text || '').trim();
    if (!transcript) {
      clearTimeout(session.replyTimer);
      setStatus('Waiting to listen');
      return;
    }
    if (latest.current.onNvrRequest?.(transcript)) {
      end();
      return;
    }
    setErrorMessage('');
    setCaptions([]);
    setQuestion(transcript);
    startReplyDeadline(session);
    setStatus('Thinking');
    session.submitting = true;
    const turn = session.turn ??= { requestId: crypto.randomUUID().replace(/-/g, ''), conversationId: session.chatId };
    const submitted = performance.now();
    const accepted = await latest.current.send(transcript, {
      voiceTurn: true, voiceRequestId: turn.requestId,
      canSubmit: () => sessionRef.current === session,
    });
    if (sessionRef.current !== session) return;
    session.submitting = false;
    if (!accepted) throw new Error('Voice message could not be sent. Try again.');
    session.chatId ??= accepted.conversationId;
    turn.conversationId = accepted.conversationId;
    turn.runId = accepted.run_id;
    turn.acceptedAt = performance.now();
    measureTurn(turn, accepted.uncertain ? 'submission_uncertain' : 'agent_acceptance', submitted);
    setReply(accepted);
  }

  // Speech-to-text runs in the browser with Whisper.
  // The level meter still decides when the user has finished speaking.
  function listen(session) {
    if (sessionRef.current !== session) return;
    const { analyser, samples, stream } = session;
    const Recognition = getSpeechRecognition();
    const recognition = new Recognition({ stream, context: session.context });
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    session.recognition = recognition;
    let finalText = '';
    let interimText = '';
    let submit = false;
    let heardSpeech = false;
    let speechStarted = 0;
    let lastSpeech = 0;
    let aboveThreshold = null;
    const started = performance.now();
    const turn = { requestId: crypto.randomUUID().replace(/-/g, ''), conversationId: session.chatId };
    session.turn = turn;
    const isCurrent = () => sessionRef.current === session && session.recognition === recognition;
    const transcript = () => [finalText, interimText].filter(Boolean).join(' ').trim();

    recognition.onresult = (event) => {
      if (!isCurrent()) return;
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const words = result[0]?.transcript?.trim() || '';
        if (result.isFinal) finalText = [finalText, words].filter(Boolean).join(' ');
        else interim += `${words} `;
      }
      interimText = interim.trim();
      const live = transcript();
      if (!live || submit) return;
      // Recognised words also count as speech, in case the level meter missed a quiet voice.
      const now = performance.now();
      if (!heardSpeech) speechStarted = now;
      heardSpeech = true;
      lastSpeech = now;
      setQuestion(live);
    };
    recognition.onerror = (event) => {
      if (!isCurrent() || event.error === 'no-speech' || event.error === 'aborted') return;
      fail(session, new Error(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'Allow microphone access in your browser and try again.'
        : event.error === 'audio-capture' ? 'No microphone was found.'
          : event.error === 'model-unavailable' ? 'The speech model could not load. Check your connection and try again.'
              : 'Speech recognition stopped. Please try again.'));
    };
    recognition.onend = () => {
      if (!isCurrent()) return;
      if (!submit) {
        // Browsers end recognition after a pause; keep listening until the user finishes a question.
        finalText = transcript();
        interimText = '';
        try { recognition.start(); return; } catch (error) { fail(session, error); return; }
      }
      session.recognition = null;
      measureTurn(turn, 'transcription_roundtrip', started);
      submitTranscript(session, transcript()).catch((error) => fail(session, error));
    };

    stream.getAudioTracks().forEach((track) => { track.enabled = true; });
    try { recognition.start(); } catch (error) { session.recognition = null; throw error; }
    measureTurn(session.previousTurn, 'microphone_ready', session.listenSince);
    session.listenSince = null;
    setStatus('Listening');

    session.meter = setInterval(() => {
      const now = performance.now();
      if (sessionRef.current !== session) return;
      if (latest.current.sending || latest.current.lockReason || latest.current.blocked) {
        clearInterval(session.meter);
        stopRecognition(session);
        stream.getAudioTracks().forEach((track) => { track.enabled = false; });
        setStatus('Waiting to listen');
        return;
      }
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      if (heardSpeech && rms >= SPEECH_CONTINUATION_LEVEL) {
        lastSpeech = now;
      } else if (!heardSpeech && rms >= SPEECH_LEVEL) {
        aboveThreshold ??= now;
        if (now - aboveThreshold >= 120) {
          if (!heardSpeech) speechStarted = aboveThreshold;
          heardSpeech = true;
          lastSpeech = now;
        }
      } else aboveThreshold = null;

      if (heardSpeech && (now - lastSpeech >= SILENCE_MS || now - speechStarted >= 30000)) {
        clearInterval(session.meter);
        submit = true;
        stream.getAudioTracks().forEach((track) => { track.enabled = false; });
        setStatus('Transcribing');
        measureTurn(turn, 'recording', started);
        try { recognition.stop(); } catch { recognition.onend?.(); }
      }
    }, 40);
  }

  async function start() {
    if (sessionRef.current || sending || lockReason || blocked) return;
    setErrorMessage('');
    setCaptions([]);
    setQuestion('');
    const session = { chatId: activeId };
    sessionRef.current = session;
    setStatus('Starting microphone');
    try {
      if (!window.isSecureContext) throw new Error('Voice mode requires HTTPS or localhost.');
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices?.getUserMedia || !getSpeechRecognition() || !AudioContext || !supportsSpeechPlayback()) {
        throw new Error('This browser does not support voice mode.');
      }
      preloadSpeechModel().catch(() => {});
      const context = new AudioContext();
      session.context = context;
      // Resume from the mic button's user gesture.
      const resumed = context.resume();
      resumed.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (sessionRef.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      stream.getTracks().forEach((track) => {
        track.enabled = false;
        track.onended = () => fail(session, new Error('The microphone was disconnected.'));
      });
      await resumed;
      if (sessionRef.current !== session) return;
      session.analyser = context.createAnalyser();
      session.analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(session.analyser);
      session.samples = new Float32Array(session.analyser.fftSize);
      setStatus('Waiting to listen');
    } catch (error) {
      fail(session, error);
    }
  }

  useEffect(() => {
    const session = sessionRef.current;
    if (!session || !reply || session.utterance || reply.conversationId !== activeId) return;
    if (uncertain?.requestId === reply.requestId) {
      clearTimeout(session.replyTimer);
      setStatus('Waiting for delivery review');
      return;
    }
    const message = messages.find((entry) => entry.id === `${reply.requestId}-agent`
      || (reply.run_id && entry.role === 'assistant' && entry.runId === reply.run_id));
    if (sending || pendingStatuses.has(message?.status)) {
      setStatus(message?.reconnecting ? 'Reconnecting' : 'Thinking');
      return;
    }
    if (!message && !reply.uncertain && !messages.some((entry) => entry.id === `${reply.requestId}-user`)) return;

    if (message?.status === 'approval_required' && session.announcedApproval === reply) {
      if (lockReason || blocked) setStatus('Waiting for approval');
      else { setReply(null); setStatus('Waiting to listen'); }
      return;
    }
    if (!message && reply.uncertain) {
      clearTimeout(session.replyTimer);
      setReply(null);
      setStatus('Waiting to listen');
      return;
    }
    if (message?.status === 'approval_required') session.announcedApproval = reply;
    const text = message ? spokenReply(message) : 'The result is available in Text chat.';
    const turn = session.turn;
    if (turn && message?.runId) turn.runId = message.runId;
    measureTurn(turn, 'terminal_delivery', turn?.acceptedAt);
    const queuedAt = performance.now();
    const segments = text.trim().match(/.{1,200}(?=\s|$)|\S{1,200}/g) || [];
    const spokenLines = [];
    const voice = selectBrowserVoice();
    const speakNext = () => {
      if (sessionRef.current !== session) return;
      const segment = segments.shift();
      if (!segment) {
        clearTimeout(session.replyTimer);
        clearInterval(session.interruptionMeter);
        session.stream?.getAudioTracks().forEach((track) => { track.enabled = false; });
        session.utterance = null;
        session.previousTurn = turn;
        session.listenSince = performance.now();
        measureTurn(turn, 'playback_complete', queuedAt);
        if (message?.status !== 'approval_required') setReply(null);
        setStatus(message?.status === 'approval_required' ? 'Waiting for approval' : 'Waiting to listen');
        return;
      }
      const utterance = createUtterance(segment.trim(), voice);
      session.utterance = utterance;
      spokenLines.push(segment.trim());
      setCaptions([...spokenLines]);
      setSpokenOffset(-1);
      utterance.onstart = () => {
        if (sessionRef.current !== session || session.utterance !== utterance) return;
        clearTimeout(session.playbackTimer);
        clearTimeout(session.replyTimer);
        session.playbackTimer = setTimeout(playbackFailed, Math.max(12_000, utterance.text.length * 200));
        if (spokenLines.length === 1) measureTurn(turn, 'playback_start', queuedAt);
        const offsets = Array.from(utterance.text.matchAll(/\S+/g), (word) => word.index);
        let word = 0;
        session.captionTimer = setInterval(() => {
          setSpokenOffset(offsets[word++]);
          if (word >= offsets.length) clearInterval(session.captionTimer);
        }, 330);
      };
      utterance.onboundary = (event) => {
        if (sessionRef.current !== session || session.utterance !== utterance || (event.name && event.name !== 'word')) return;
        if (!Number.isInteger(event.charIndex) || event.charIndex < 0) return;
        const nextWord = utterance.text.slice(event.charIndex).search(/\S/);
        if (nextWord < 0) return;
        clearInterval(session.captionTimer);
        setSpokenOffset(event.charIndex + nextWord);
      };
      utterance.onend = () => {
        if (sessionRef.current !== session || session.utterance !== utterance) return;
        clearInterval(session.captionTimer);
        clearTimeout(session.playbackTimer);
        speakNext();
      };
      const playbackFailed = () => {
        if (sessionRef.current !== session || session.utterance !== utterance) return;
        session.utterance = null;
        clearInterval(session.interruptionMeter);
        session.stream?.getAudioTracks().forEach((track) => { track.enabled = false; });
        clearTimeout(session.replyTimer);
        clearTimeout(session.playbackTimer);
        clearInterval(session.captionTimer);
        stopSpeech();
        session.previousTurn = turn;
        session.listenSince = performance.now();
        setErrorMessage('Playback was interrupted. The reply is available in Text chat.');
        setCaptions([...spokenLines, ...segments]);
        if (message?.status !== 'approval_required') setReply(null);
        setStatus(message?.status === 'approval_required' ? 'Waiting for approval' : 'Waiting to listen');
      };
      utterance.onerror = playbackFailed;
      session.playbackTimer = setTimeout(playbackFailed, PLAYBACK_START_MS);
      try { speakUtterance(utterance); } catch { playbackFailed(); }
    };
    setStatus('Speaking');
    speakNext();
    // Monitor echo-cancelled input during playback without recording or uploading it.
    const track = session.stream?.getAudioTracks()[0];
    if (session.utterance && message?.status !== 'approval_required' && track?.getSettings().echoCancellation === true) {
      track.enabled = true;
      let speechSince;
      const monitorStarted = performance.now();
      session.interruptionMeter = setInterval(() => {
        if (sessionRef.current !== session || !session.utterance) {
          clearInterval(session.interruptionMeter);
          track.enabled = false;
          return;
        }
        const now = performance.now();
        if (now - monitorStarted < 250 || latest.current.blocked || latest.current.lockReason) return;
        session.analyser.getFloatTimeDomainData(session.samples);
        const rms = Math.sqrt(session.samples.reduce((sum, sample) => sum + sample * sample, 0) / session.samples.length);
        if (rms < BARGE_IN_LEVEL) { speechSince = undefined; return; }
        speechSince ??= now;
        if (now - speechSince >= BARGE_IN_HOLD_MS) interrupt();
      }, 40);
    }
  }, [activeId, blocked, interrupt, lockReason, messages, question, reply, sending, status, uncertain]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session || reply || status !== 'Waiting to listen' || sending || lockReason || blocked) return;
    try {
      listen(session);
    } catch (error) { fail(session, error); }
  }, [blocked, lockReason, reply, sending, status]);

  return { status, errorMessage, question, captions, spokenOffset, start, end, interrupt };
}
