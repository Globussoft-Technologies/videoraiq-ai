import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react';
import { Panel } from '@/components/primitives';
import { Empty } from '@/components/States';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import ImageWithLoader from '@/pages/AttendanceLogs/components/ImageWithLoader';
import { mediaUrl } from '@/lib/format';
import { PersonCountTrend } from './PersonCountCharts';
import { dateLabel, displayText, numberLabel } from './personCountData';

const controlClass = 'rounded-lg border border-[var(--bd)] bg-[var(--bg1)] px-3 py-2 text-sm text-[var(--tx)] focus-visible:outline-2 focus-visible:outline-[var(--violet)] disabled:opacity-45';
const PAGE_SIZE = 10;
const columns = ['Incident timestamp', 'Camera name', 'NVR name', 'Zone', 'Person count', 'Confidence score', 'Severity', 'Resolution status', 'Actions'];
const severityStyles = { low: 'bg-[var(--ok)]/10 text-[var(--ok)]', moderate: 'bg-[var(--warn)]/15 text-[var(--tx)]', high: 'bg-[var(--crit)]/10 text-[var(--crit)]' };

export function recordCells(record) {
  return [dateLabel(record.time), record.cameraName || (record.camera && 'Unnamed camera'), record.nvrName || (record.nvr && 'Unnamed NVR'), record.zone, record.count, record.confidence == null ? '' : numberLabel(record.confidence) + '%', record.severityLabel, record.status];
}

export function matchingHistory(records, query, severity) {
  const search = query.trim().toLowerCase();
  return records.filter((record) => {
    if (severity && record.severity !== severity) return false;
    return !search || [...recordCells(record), record.description].some((value) => String(value ?? '').toLowerCase().includes(search));
  });
}

function IncidentDetails({ record, onClose, trigger }) {
  const sessions = useMemo(() => record?.points.length ? [record] : [], [record]);
  const playback = record?.video ? mediaUrl(record.video) : '';
  const values = record ? recordCells(record) : [];
  return <Dialog open={Boolean(record)} onOpenChange={(open) => { if (!open) onClose(); }}>{record && <DialogContent className="left-1/2 top-1/2 max-h-[90dvh] w-11/12 max-w-[760px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto border border-[var(--bd)] bg-[var(--bg1)] p-5 text-[var(--tx)] sm:p-6" onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
    <div className="pr-8"><DialogTitle>Detection details</DialogTitle><DialogDescription className="mt-2">{dateLabel(record.time)}</DialogDescription></div>
    <dl className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--bg2)] p-3 sm:grid-cols-4">{columns.slice(1, -1).map((label, index) => <div key={label} className="min-w-0"><dt className="text-xs text-[var(--tx3)]">{label}</dt><dd className="break-words text-sm font-medium">{values[index + 1] === 0 ? 0 : displayText(values[index + 1])}</dd></div>)}</dl>
    {record.description && <p className="text-sm text-[var(--tx2)]">{record.description}</p>}
    {record.image && <ImageWithLoader src={mediaUrl(record.image)} alt="Person detection image" className="mx-auto w-full max-w-lg rounded-lg" imgClassName="max-h-64 w-full object-contain" />}
    {playback && <a href={playback} target="_blank" rel="noopener noreferrer" className={controlClass + ' inline-flex w-fit items-center gap-2'}>Open playback <ExternalLink size={14} /></a>}
    <section><h3 className="font-semibold">Incident time series</h3><PersonCountTrend sessions={sessions} incident />{record.points.length > 0 && <details className="rounded-lg border border-[var(--bd)] p-3 text-sm"><summary className="cursor-pointer">{numberLabel(record.points.length)} timestamped observations</summary><div className="mt-2 max-h-48 overflow-auto"><table className="w-full text-left"><thead><tr><th scope="col">Timestamp</th><th scope="col">People detected</th></tr></thead><tbody className="divide-y divide-[var(--bd)]">{record.points.map(({ x, y }, index) => <tr key={index}><td className="py-1">{dateLabel(x, 'DD MMM YYYY, HH:mm:ss.SSS')}</td><td>{y}</td></tr>)}</tbody></table></div></details>}</section>
  </DialogContent>}</Dialog>;
}

export default function PersonCountHistory({ records, matching, query, setQuery, severity, setSeverity }) {
  const [page, setPage] = useState(1);
  const [details, setDetails] = useState(null);
  const trigger = useRef(null);
  const severities = [...new Map(records.filter((row) => row.severity).map((row) => [row.severity, row.severityLabel]))];
  const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, matching.length);
  return <Panel className="min-w-0 overflow-hidden shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bd)] p-4"><h2 className="font-semibold">Detailed Incident History</h2><div className="flex flex-wrap gap-2"><label className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-2.5 text-[var(--tx3)]" /><input value={query} aria-label="Search incident history" placeholder="Search incidents" className={controlClass + ' w-52 pl-9'} onChange={(event) => { setPage(1); setQuery(event.target.value); }} /></label><select value={severity} aria-label="Filter history by severity" className={controlClass} onChange={(event) => { setPage(1); setSeverity(event.target.value); }}><option value="">All severities</option>{severities.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></div>
    {matching.length ? <><div className="max-h-[min(28rem,60vh)] overflow-auto" role="region" aria-label="Scrollable incident history table" tabIndex={0}><table className="w-full text-left text-sm"><thead className="sticky top-0 z-10 bg-[var(--bg2)] text-xs text-[var(--tx2)]"><tr>{columns.map((name) => <th key={name} scope="col" className="whitespace-nowrap px-4 py-3">{name}</th>)}</tr></thead><tbody className="divide-y divide-[var(--bd)]">{matching.slice(start, end).map((record) => <tr key={record.id} className="hover:bg-[var(--bg2)] [&>td]:px-4 [&>td]:py-3">{recordCells(record).slice(0, 6).map((value, index) => <td key={index} className={index === 0 ? 'whitespace-nowrap tabular-nums' : 'max-w-44 break-words'}>{value === 0 ? '0' : displayText(value)}</td>)}<td><span className={'rounded-full px-2 py-1 text-xs font-medium ' + (severityStyles[record.severity] || '')}>{displayText(record.severityLabel)}</span></td><td className={record.status === 'Resolved' ? 'text-[var(--ok)]' : ''}>{record.status}</td><td><button type="button" className="whitespace-nowrap font-medium text-[var(--violet)] hover:underline" onClick={(event) => { trigger.current = event.currentTarget; setDetails(record); }}>View details</button></td></tr>)}</tbody></table></div><footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--bd)] px-4 py-3 text-sm text-[var(--tx2)]"><span aria-live="polite">{start + 1}–{end} of {numberLabel(matching.length)} incidents</span><div className="flex items-center gap-2"><button type="button" className={controlClass} aria-label="Previous page" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button><span>Page {current} of {totalPages}</span><button type="button" className={controlClass} aria-label="Next page" disabled={current === totalPages} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button></div></footer></> : <Empty label="No incidents match the history filters." />}<IncidentDetails record={details} trigger={trigger} onClose={() => setDetails(null)} /></Panel>;
}
