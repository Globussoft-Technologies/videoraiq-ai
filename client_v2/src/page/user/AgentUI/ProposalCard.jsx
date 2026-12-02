import { useEffect, useState } from 'react';
import { ArrowRight, Clock3, Server } from 'lucide-react';
import { targetLines } from './ApprovalDialog';

const words = (value) => String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
export default function ProposalCard({ proposal, onReview, onNewChat, entityNames = new Map() }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const expiry = Date.parse(proposal.expiresAt);
  const remaining = Math.max(0, Math.ceil((expiry - now) / 1000));
  const expired = !Number.isFinite(expiry) || remaining === 0;
  if (proposal.kind === 'nvr') {
    return <section className="my-3 overflow-hidden rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg3)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--agent-line)] px-4 py-2.5 text-xs font-medium">
        <span>{expired ? 'NVR setup expired' : 'Waiting for your review'}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-1 text-amber-800 dark:text-amber-200">
          <Clock3 size={12} aria-hidden="true" />
          {expired ? 'Expired' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} left`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-9 place-items-center rounded-lg bg-indigo-500/10 text-indigo-500"><Server size={17} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Add NVR</h3>
          <p className="text-xs text-[var(--agent-muted)]">{expired ? 'Start a new chat to request a fresh setup form.' : 'Review the request to open the recorder setup form.'}</p>
        </div>
        <button type="button" onClick={expired ? onNewChat : onReview} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2">
          {expired ? 'Start new chat' : 'Review & decide'}<ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </section>;
  }
  const targets = proposal.targets || [];
  return <div className="agent-proposal-card"><strong>⚠ {expired ? 'Proposal expired · nothing has changed yet' : 'Waiting for your approval · nothing has changed yet'}</strong><span>{expired ? 'Expired' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} left`}</span><h3>{words(proposal.operation)} · {targets.length} targets</h3><ul>{targets.slice(0, 5).map((target, index) => {
    const cameraId = target.channelId || target.cameraId || target.camera_id;
    const camera = target.cameraName || target.before?.cameraName || entityNames.get(String(cameraId || '').toLowerCase()) || (cameraId ? 'Camera ID: ' + cameraId : 'Camera name unavailable');
    const detector = words(target.detectionType || proposal.impact?.detection || 'Detection');
    const lines = targetLines(proposal, target, entityNames);
    const admin = proposal.kind === 'admin' || proposal.operation?.startsWith('create_');
    const details = admin ? lines.slice(1) : lines;
    return <li key={index}><strong>{admin ? lines[0] : `${detector} · ${camera}`}</strong>{details.slice(0, 4).map((line, lineIndex) => <small key={lineIndex}>{line}</small>)}{details.length > 4 && <small>+ {details.length - 4} more in the review</small>}</li>;
  })}</ul>{targets.length > 5 && <small>+ {targets.length - 5} more in the review</small>}<footer><small>Expires {Number.isFinite(expiry) ? new Date(expiry).toLocaleString() : 'unknown'}</small><button type="button" onClick={expired ? onNewChat : onReview}>{expired ? 'Start new chat' : 'Review & decide'}</button></footer></div>;
}
