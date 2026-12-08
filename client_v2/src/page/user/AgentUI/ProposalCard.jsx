import { useEffect, useState } from 'react';
import { ArrowRight, Clock3, Server } from 'lucide-react';
import { summarizeTarget } from './ApprovalDialog';

const words = (value) => String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
export default function ProposalCard({ proposal, onReview, onContinueExpired, entityNames = new Map() }) {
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
          <p className="text-xs text-[var(--agent-muted)]">{expired ? 'Clear the expired setup to continue in this chat.' : 'Review the request to open the recorder setup form.'}</p>
        </div>
        <button type="button" onClick={expired ? () => onContinueExpired(proposal) : onReview} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2">
          {expired ? 'Continue chat' : 'Review & decide'}<ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </section>;
  }
  const targets = proposal.targets || [];
  return <div className="agent-proposal-card"><strong>⚠ {expired ? 'Proposal expired · nothing has changed yet' : 'Waiting for your approval · nothing has changed yet'}</strong><span>{expired ? 'Expired' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} left`}</span><h3>{words(proposal.operation)} · {targets.length} targets</h3><ul>{targets.slice(0, 5).map((target, index) => {
    const { title, rows } = summarizeTarget(proposal, target, entityNames);
    return <li key={index}><strong>{title}</strong>{rows.slice(0, 4).map(({ label, before, after }) => <small key={label}>{label}: {before != null && before + ' \u2192 '}{after}</small>)}{rows.length > 4 && <small>+ {rows.length - 4} more in the review</small>}</li>;
  })}</ul>{targets.length > 5 && <small>+ {targets.length - 5} more in the review</small>}<footer><small>Expires {Number.isFinite(expiry) ? new Date(expiry).toLocaleString() : 'unknown'}</small><button type="button" onClick={expired ? () => onContinueExpired(proposal) : onReview}>{expired ? 'Continue chat' : 'Review & decide'}</button></footer></div>;
}
