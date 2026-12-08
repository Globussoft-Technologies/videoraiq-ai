import { useEffect, useId, useRef, useState } from 'react';
import { Activity, CalendarDays, CheckCircle2, ChevronRight, CircleGauge, Command, Download, FileCode2, FileText, Gauge, LoaderCircle, MessageSquare, Search, ShieldCheck, Terminal, Video, X } from 'lucide-react';
import { visibleCommands } from './slashCommands';
import AgentMarkdown from './AgentMarkdown';
import GuideSlides from './GuideSlides';
import SingleDatePicker from '@/components/SingleDatePicker';

const action = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-50';
const secondary = action + ' border-[var(--agent-line)] bg-[var(--agent-bg3)] hover:bg-[var(--agent-bg2)]';
const primary = action + ' border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700';
const field = 'min-h-10 rounded-lg border border-[var(--agent-line)] bg-[var(--agent-bg3)] px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-indigo-500';

function helpData(result) {
  const fromApi = Array.isArray(result.commands) ? result.commands.map((command) => ({
    name: command.name,
    usage: command.usage || `/${command.name}`,
    summary: command.summary || 'Run this command.',
    aliases: Array.isArray(command.aliases) ? command.aliases : [],
  })) : [];
  const lines = String(result.message || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pattern = /^(\/[-a-z0-9_]+(?:\s+<[^>]+>)?)\s+(.+)$/i;
  const fromMessage = lines.flatMap((line) => {
    const match = line.match(pattern);
    return match ? [{ name: match[1].slice(1).split(/\s/)[0], usage: match[1], summary: match[2], aliases: [] }] : [];
  });
  const fromTable = [...String(result.message || '').matchAll(/\|\s*`?(\/[-a-z0-9_]+(?:\s+<[^>`|]+>)?)`?\s*\|\s*([^|\r\n]+)\s*\|/gi)].map((match) => ({
    name: match[1].slice(1).split(/\s/)[0], usage: match[1], summary: match[2].trim(), aliases: [],
  }));
  const entries = fromApi.length ? fromApi : fromMessage.length ? fromMessage : fromTable;
  const commands = visibleCommands(entries);
  const commandLines = new Set(entries.map((command) => `${command.usage} ${command.summary}`));
  let intro = lines.filter((line) => !commandLines.has(line) && !/^\|?\s*-{2,}/.test(line)).join('\n');
  const tableStart = intro.search(/\|\s*command\s*\|/i);
  if (tableStart >= 0) intro = intro.slice(0, tableStart).trim();
  return { commands, intro };
}

function HelpCards({ result, onRunCommand }) {
  const { commands, intro } = helpData(result);
  const [query, setQuery] = useState('');
  const filtered = commands.filter((command) => `${command.usage} ${command.summary} ${command.aliases.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-3" aria-label="Available slash commands">
    {intro && <div className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] px-3.5 py-3 text-sm leading-relaxed"><AgentMarkdown text={intro} /></div>}
    <div className="flex items-center gap-2 rounded-xl border border-[var(--agent-line)] bg-white/60 px-3 py-2 dark:bg-black/10">
      <Search size={16} className="shrink-0 text-[var(--agent-muted)]" aria-hidden="true" />
      <input className="min-w-0 flex-1 border-0 bg-transparent text-sm outline-none placeholder:text-[var(--agent-muted)]" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a command…" aria-label="Find a command" />
      <span className="text-xs text-[var(--agent-muted)]">{filtered.length}/{commands.length}</span>
    </div>
    {filtered.length ? <div className="grid gap-2 sm:grid-cols-2">
      {filtered.map((command) => <button key={command.name} type="button" aria-label={`Use ${command.usage}`} title={`Use ${command.usage}`} className="group w-full rounded-xl border border-[var(--agent-line)] bg-white/75 p-3 text-left transition-all hover:-translate-y-0.5 hover:border-[var(--agent-purple)] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--agent-purple)] dark:bg-black/10" onClick={() => onRunCommand?.(command)}>
        <span className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--agent-bg2)] text-[var(--agent-purple)]"><Command size={16} aria-hidden="true" /></span>
          <span className="min-w-0 flex-1">
            <code className="inline-block rounded-md bg-[var(--agent-bg2)] px-2 py-1 text-xs font-semibold text-[var(--agent-command-ink,var(--agent-purple))]">{command.usage}</code>
            <span className="mt-2 block text-[13px] leading-relaxed text-[var(--agent-muted)]">{command.summary}</span>
            {command.aliases.length > 0 && <span className="mt-2 flex flex-wrap gap-1">{command.aliases.map((alias) => <span key={alias} className="rounded-full border border-[var(--agent-line)] px-2 py-0.5 text-[10px] text-[var(--agent-muted)]">/{alias}</span>)}</span>}
          </span>
        </span>
      </button>)}
    </div> : <p className="rounded-xl border border-dashed border-[var(--agent-line)] px-4 py-8 text-center text-sm text-[var(--agent-muted)]">No commands match “{query}”.</p>}
  </section>;
}

const numberValue = (value) => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString();
const percentValue = (value) => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(0, Math.min(100, Number(value)));
const ratioPercent = (value, max) => Number.isFinite(Number(value)) && Number(max) > 0 ? Math.round((Number(value) / Number(max)) * 100) : null;

function CommandMessageCard({ result, title, subtitle, Icon = Activity }) {
  return <section className="overflow-hidden rounded-2xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] shadow-sm">
    <header className="flex items-center gap-3 border-b border-[var(--agent-line)] bg-[var(--agent-bg2)] px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-indigo-500/10 text-indigo-600"><Icon size={18} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{title}</h3><p className="mt-0.5 text-xs text-[var(--agent-muted)]">{subtitle}</p></span>
    </header>
    <div className="px-4 py-4"><AgentMarkdown text={result.message || 'No details were returned.'} /></div>
  </section>;
}

function MetricTile({ label, value, detail, Icon }) {
  return <div className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] px-3 py-3">
    <div className="flex items-center gap-2 text-xs font-medium text-[var(--agent-muted)]"><Icon size={14} className="text-indigo-600" aria-hidden="true" />{label}</div>
    <div className="mt-1 text-lg font-semibold tracking-tight">{value}</div>
    {detail && <div className="mt-0.5 text-[11px] text-[var(--agent-muted)]">{detail}</div>}
  </div>;
}

function ContextCard({ result }) {
  const context = result.context;
  const hourly = result.hourly;
  if (!context && !hourly) return null;
  const messagePercent = percentValue(context?.percent);
  const derivedMessagePercent = messagePercent === null ? ratioPercent(context?.messages, context?.max_messages) : messagePercent;
  const characterPercent = ratioPercent(context?.characters, context?.max_characters);
  const usage = derivedMessagePercent === null ? characterPercent : derivedMessagePercent;
  return <section className="space-y-3">
    <div className="overflow-hidden rounded-2xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] shadow-sm">
      <header className="flex items-center gap-3 border-b border-[var(--agent-line)] bg-[var(--agent-bg2)] px-4 py-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-indigo-500/10 text-indigo-600"><CircleGauge size={18} aria-hidden="true" /></span>
        <span className="min-w-0 flex-1"><h3 className="text-sm font-semibold">Chat context</h3><p className="mt-0.5 text-xs text-[var(--agent-muted)]">Chat usage and message limits</p></span>
        {usage !== null && <span className="rounded-full bg-indigo-500/10 px-2 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">{usage}% used</span>}
      </header>
      <div className="space-y-3 p-4">
        <div className="grid gap-2 sm:grid-cols-3">
          <MetricTile Icon={MessageSquare} label="Messages" value={context ? `${numberValue(context.messages)} / ${numberValue(context.max_messages)}` : '—'} detail="in this chat" />
          <MetricTile Icon={FileText} label="Characters" value={context ? `${numberValue(context.characters)} / ${numberValue(context.max_characters)}` : '—'} detail="context budget" />
          <MetricTile Icon={Gauge} label="This hour" value={hourly ? `${numberValue(hourly.used)} / ${numberValue(hourly.limit)}` : '—'} detail={hourly ? `${numberValue(hourly.left)} left` : 'message limit'} />
        </div>
        {usage !== null && <div className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] p-3">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs"><span className="font-medium">Context capacity</span><span className="text-[var(--agent-muted)]">{usage}%</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-indigo-500/10"><div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-[width]" style={{ width: `${usage}%` }} /></div>
          {characterPercent !== null && <p className="mt-2 text-[11px] text-[var(--agent-muted)]">Characters are at {characterPercent}% of the available context.</p>}
        </div>}
        {context?.auto_compact && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] px-3 py-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-medium ${context.auto_compact.enabled ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-slate-500/10 text-[var(--agent-muted)]'}`}><CheckCircle2 size={13} aria-hidden="true" />Automatic summaries {context.auto_compact.enabled ? 'on' : 'off'}</span>
          <span className="text-[var(--agent-muted)]">{context.auto_compact.enabled ? `Summarizes earlier messages at ${context.auto_compact.at_percent}% capacity and keeps the latest ${context.auto_compact.keep_turns} exchanges.` : 'Use /compact to summarize earlier messages.'}</span>
          <span className="ml-auto text-[var(--agent-muted)]">Summaries {numberValue(context.compactions)}×</span>
        </div>}
      </div>
    </div>
    {result.message && <div className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] px-4 py-3"><AgentMarkdown text={result.message} /></div>}
  </section>;
}

export default function CommandPanel({ result, onClose, onOpenChat, onDownload, onReport, onRunCommand }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [portalContainer, setPortalContainer] = useState(null);
  const [guide, setGuide] = useState(result.guide);
  const [picked, setPicked] = useState([]);
  const [detectionQuery, setDetectionQuery] = useState('');
  const [period, setPeriod] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [downloading, setDownloading] = useState(null);
  const width = result.command === 'guide' ? 'max-w-4xl' : result.command === 'help' || result.command === 'license' || result.command === 'licence' || result.command === 'cameras' ? 'max-w-3xl' : 'max-w-2xl';
  const options = result.form === 'report' ? result.options : null;
  const periodOptions = options ? [...(options.periods || []), ...((options.periods || []).some((item) => item.key === 'custom') ? [] : [{ key: 'custom', name: 'Custom dates' }])] : [];
  const limit = options?.max_detections || 1;
  const range = period === 'custom';
  const ready = picked.length > 0 && (range ? start && end && start <= end : period);
  const selectCommand = (command) => {
    if (onRunCommand) {
      onRunCommand(command);
    } else {
      window.dispatchEvent(new CustomEvent('agent-command-prefill', { detail: `/${command.name} ` }));
      onClose();
    }
  };
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    setPortalContainer(element);
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}
    className={`fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-auto rounded-2xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] p-0 text-[var(--agent-ink)] shadow-xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-[2px] ${width}`}>
    <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--agent-line)] bg-[var(--agent-bg3)] px-5 py-3">
      <h2 id={titleId} className="flex items-center gap-2 font-mono text-sm font-semibold"><Terminal size={16} className="text-[var(--agent-purple)]" aria-hidden="true" />/{result.command}</h2>
      <div className="flex items-center gap-3">
        <button type="button" className="rounded-lg p-2 text-[var(--agent-muted)] hover:bg-[var(--agent-bg2)]" aria-label="Close command result" onClick={onClose}><X size={16} /></button>
      </div>
    </header>
    <div className="space-y-4 p-5">
      {result.command === 'export' ? <h3 className="text-base font-semibold">Download this conversation</h3> :
        result.command === 'help' ? <HelpCards result={result} onRunCommand={selectCommand} /> :
        result.command === 'context' && (result.context || result.hourly) ? <ContextCard result={result} /> :
        result.command === 'license' || result.command === 'licence' ? <CommandMessageCard result={result} title="License overview" subtitle="Camera capacity and detection allowances" Icon={ShieldCheck} /> :
        result.command === 'cameras' ? <CommandMessageCard result={result} title="Camera inventory" subtitle="Coverage and camera health across your sites" Icon={Video} /> :
        result.message && <div className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] px-4 py-3"><AgentMarkdown text={result.message} /></div>}
      {Array.isArray(result.items) && <div className="grid gap-2">{result.items.length === 0 ? <p className="rounded-xl border border-dashed border-[var(--agent-line)] p-5 text-center text-sm text-[var(--agent-muted)]">No chats yet.</p> :
        result.items.map((chat) => <button key={chat.id} type="button" className={secondary + ' w-full text-left'} onClick={() => onOpenChat(chat.id)}>
          <MessageSquare size={16} aria-hidden="true" className="shrink-0 text-[var(--agent-purple)]" />
          <span className="min-w-0 flex-1 truncate">{chat.title || 'New chat'}</span>
          <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-[var(--agent-muted)]" />
        </button>)}</div>}
      {result.command === 'export' && <div className="grid gap-3 sm:grid-cols-2">{[
        { format: 'pdf', label: 'PDF', description: 'Formatted transcript', icon: FileText, colors: 'bg-rose-700 hover:bg-rose-800 border-rose-800' },
        { format: 'md', label: 'Markdown (.md)', description: 'Editable transcript', icon: FileCode2, colors: 'bg-indigo-700 hover:bg-indigo-800 border-indigo-800' },
      ].map(({ format, label, description, icon: FormatIcon, colors }) => {
        const pending = downloading === format;
        return <button key={format} type="button" className={action + ' justify-start gap-3 rounded-xl px-4 py-3 text-left text-white ' + colors} disabled={Boolean(downloading)} aria-busy={pending} onClick={async () => {
          setDownloading(format);
          try { await onDownload(format); } finally { setDownloading(null); }
        }}>
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/15">{pending ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <FormatIcon size={17} aria-hidden="true" />}</span>
          <span className="flex-1"><strong className="block">{label}</strong><span className="block text-xs">{pending ? 'Preparing download' : description}</span></span>
          <Download size={15} aria-hidden="true" />
        </button>;
      })}</div>}
      {result.guides?.length > 0 && <div role="group" aria-label="Pick a guide" className="flex flex-wrap gap-2">
        {result.guides.map((item) => {
          const selected = guide === item.guide;
          return <button type="button" key={item.guide} aria-pressed={selected} onClick={() => setGuide(item.guide)}
            className={selected ? primary : secondary}>
            <FileText size={15} aria-hidden="true" />
            {item.title}
          </button>;
        })}
      </div>}
      {guide && <GuideSlides key={guide} guide={guide} />}
      {options && <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (ready) onReport(`/report ${picked.join(',')} ${range ? start + '..' + end : period}`);
      }}>
        <section className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] p-3 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold">Detections</h3><p className="mt-0.5 text-xs text-[var(--agent-muted)]">Choose up to {limit} detection{limit === 1 ? '' : 's'}.</p></div><span className="rounded-full border border-[var(--agent-line)] bg-[var(--agent-bg2)] px-2.5 py-1 text-xs font-semibold text-[var(--agent-muted)]">{picked.length} <span className="font-normal">/ {limit}</span></span></div>
          <div className="relative"><Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-[var(--agent-muted)]" /><input className={field + ' w-full pl-9'} type="search" aria-label="Find a detection" placeholder="Find a detection…" value={detectionQuery} onChange={(event) => setDetectionQuery(event.target.value)} /></div>
          <fieldset className="mt-2 grid max-h-52 gap-1 overflow-auto rounded-lg border border-[var(--agent-line)] bg-[var(--agent-bg2)] p-1.5"><legend className="sr-only">Detections</legend>
            {options.detections.filter((item) => item.name.toLowerCase().includes(detectionQuery.trim().toLowerCase())).map((item) => <label className="flex min-h-9 items-center gap-2 rounded-md border border-transparent px-2.5 py-1.5 text-sm transition-colors hover:bg-[var(--agent-bg3)] has-[:checked]:border-indigo-500/30 has-[:checked]:bg-indigo-500/10 has-[:disabled]:opacity-50" key={item.key}><input className="size-4 accent-indigo-600" type="checkbox" checked={picked.includes(item.key)} disabled={item.key !== 'all' && !picked.includes(item.key) && !picked.includes('all') && picked.length >= limit}
            onChange={(event) => setPicked((current) => {
              if (!event.target.checked) return current.filter((key) => key !== item.key);
              return item.key === 'all' ? ['all'] : [...current.filter((key) => key !== 'all'), item.key];
            })} />{item.name}</label>)}
          </fieldset>
        </section>
        <section className="rounded-xl border border-[var(--agent-line)] bg-[var(--agent-bg2)] p-3">
          <div className="mb-3 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-lg bg-indigo-500/10 text-indigo-600"><CalendarDays size={15} aria-hidden="true" /></span><div><h3 className="text-sm font-semibold">Report period</h3><p className="text-xs text-[var(--agent-muted)]">Select a date range for the report.</p></div></div>
          <div role="radiogroup" aria-label="Report period" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {periodOptions.map((item) => <button key={item.key} type="button" role="radio" aria-checked={period === item.key} onClick={() => { setPeriod(item.key); if (item.key !== 'custom') { setStart(''); setEnd(''); } }} className={period === item.key ? primary : secondary}>{item.name}</button>)}
          </div>
          {range && <div className="mt-3 grid gap-3 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Start date
            <SingleDatePicker value={start} portalContainer={portalContainer} placeholder="Select start date" clearable onChange={(date) => { setStart(date); if (date && end && end < date) setEnd(''); }} />
          </label><label className="grid gap-1 text-xs font-semibold">End date
            <SingleDatePicker value={end} portalContainer={portalContainer} minDate={start || undefined} placeholder={start ? 'Select end date' : 'Pick a start date first'} clearable onChange={(date) => start && setEnd(date)} />
          </label></div>}
        </section>
        <div className="flex justify-end border-t border-[var(--agent-line)] pt-3">
          <button type="submit" className={primary} disabled={!ready}><FileText size={15} aria-hidden="true" />Generate report</button>
        </div>
      </form>}
    </div>
  </dialog>;
}
