import { defaultBrandName } from '@/lib/branding';
import { ArrowUpRight, MessageSquare, Mic } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import VoiceParticles from './VoiceParticles';
import { AGENT_WORKING_LOCK } from './useAgentConversations';

function SpeakingWaves() {
  return <svg className="agent-voice-speaking-waves" viewBox="0 0 56 54" aria-hidden="true">
    <path d="M47 15Q39 27 47 39" />
    <path d="M35 10Q24 27 35 44" />
    <path d="M23 5Q9 27 23 49" />
    <path d="M11 1Q-4 27 11 53" />
  </svg>;
}

export default function VoicePanel({ voice, busy, lockReason, onShowChat }) {
  const { status, errorMessage, question, captions, spokenOffset } = voice;
  const captionRef = useRef(null);
  const activeWord = useRef(null);
  const speaking = status === 'Speaking';
  const currentLine = captions.at(-1);
  useLayoutEffect(() => {
    const caption = captionRef.current;
    if (!caption || !speaking) return;
    const word = activeWord.current;
    if (!word) { caption.scrollTop = 0; return; }
    const lowerEdge = word.getBoundingClientRect().bottom - caption.getBoundingClientRect().bottom;
    if (lowerEdge > 0) caption.scrollTop += lowerEdge + 4;
  }, [speaking, currentLine, spokenOffset]);
  const statusLabel = {
    Transcribing: 'Preparing a reply…',
    Thinking: 'Preparing a reply…',
    Reconnecting: 'Reconnecting to the agent',
  }[status] || status;
  const waiting = ['Transcribing', 'Thinking', 'Reconnecting'].includes(status);
  const reply = speaking ? captions.slice(-1) : waiting ? [] : captions;
  const hasReply = reply.length > 0;
  const visibleLockReason = lockReason === AGENT_WORKING_LOCK ? '' : lockReason;
  const notice = errorMessage || visibleLockReason || statusLabel || (busy ? 'Waiting for the conversation' : '');
  const showNotice = notice && (errorMessage || visibleLockReason || (!speaking && !waiting && (question || hasReply || !status)));
  const showChatLink = hasReply && status !== 'Speaking';
  const canStart = !status && !busy && !lockReason;

  return <section className="agent-voice-panel" aria-label="Voice chat">
    <div className="agent-voice-stage">
      <VoiceParticles phase={waiting ? 'thinking' : status.toLowerCase()} />
    </div>
    <div className="agent-voice-bottom">
      <div className="agent-voice-card" data-speaking={speaking} data-has-reply={hasReply}>
        <div className="agent-voice-speaker">
          {speaking && <SpeakingWaves />}
          <span className="agent-voice-speaker-label">
            {question && !hasReply && !speaking && !waiting ? 'You' : <span className="agent-voice-assistant-label">Assistant</span>}
            {speaking && <><span className="agent-voice-speaking-dot" aria-hidden="true" /><span className="agent-voice-speaking-badge">Speaking</span></>}
          </span>
          {speaking && <SpeakingWaves />}
        </div>
        {hasReply ? <div ref={captionRef} className="agent-voice-caption agent-voice-reply" role="region" aria-label="Agent reply" data-speaking={speaking} tabIndex={speaking ? undefined : 0}>
          {speaking ? <p key={captions.length}>{Array.from(currentLine.matchAll(/\s+|\S+/g), ({ 0: part, index: offset }) => {
            if (!part.trim()) return part;
            const active = spokenOffset >= offset && spokenOffset < offset + part.length;
            return <span key={offset} ref={active ? activeWord : null} className="agent-voice-word" data-progress={active ? 'current' : spokenOffset > offset ? 'spoken' : 'upcoming'}>{part}</span>;
          })}</p> : reply.map((line, index) => <p key={index}>{line}</p>)}
        </div> : <p className="agent-voice-caption">{waiting ? statusLabel : question || (status ? statusLabel : `Hi! Ask me about ${defaultBrandName}.`)}</p>}
        {status && !question && !hasReply && <span className="agent-voice-status-reader" role="status">{statusLabel}</span>}
        {(showNotice || showChatLink) && <div className="agent-voice-card-footer">
          {showNotice && <p className="agent-voice-notice" data-state={status} role="status">{notice}</p>}
          {showChatLink && <button className="agent-voice-open-chat" type="button" onClick={onShowChat}>
            <MessageSquare size={14} aria-hidden="true" />View in Text chat<ArrowUpRight size={14} aria-hidden="true" />
          </button>}
        </div>}
      </div>
      <div className="agent-voice-controls">
        <button className="agent-voice-start" type="button" onClick={speaking ? voice.interrupt : voice.start} disabled={!canStart && (!speaking || busy || Boolean(lockReason))}>
          <Mic size={17} aria-hidden="true" />{speaking ? 'Ask a follow-up' : 'Start voice chat'}
        </button>
        <button className="agent-voice-stop" type="button" onClick={voice.end} disabled={!status}>Stop</button>
      </div>
    </div>
  </section>;
}
