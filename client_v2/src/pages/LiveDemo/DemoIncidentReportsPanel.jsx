import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock3, Download, FileText, Film, LayoutGrid, List, Loader } from 'lucide-react';
import { toast } from 'sonner';
import { mediaUrl } from '@/lib/format';
import { formatUtcInConfiguredTimezone } from '@/utils/timezone';
import { getDemoIncidents } from './api/post';
import { getVideoRecords } from './api/get';
import { downloadIncidentReports } from './liveDemoIncidentExport';
import PresetDateRangePicker from '@/components/PresetDateRangePicker';

function videoUrl(path) {
  if (!path) return '';
  if (/^(https?:)?\/\//i.test(path)) return path;
  const base = import.meta.env.VITE_INCIDENT_URL || import.meta.env.VITE_BACKEND || '';
  return `${String(base).replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`;
}

function clipName(path) {
  const lastPart = String(path || '').split('/').pop() || 'Demo clip';
  let name = lastPart;
  try { name = decodeURIComponent(lastPart); } catch { /* keep the stored filename */ }
  return name.replace(/^\d+-[0-9a-f-]{36}-/i, '') || 'Demo clip';
}

function detectionLabel(record, options) {
  const settingType = Object.entries(record?.detections || {}).find(([, enabled]) => enabled)?.[0];
  return options.find((option) => option.settingType === settingType)?.name
    || String(settingType || 'Detection').replace(/Settings$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

export default function DemoIncidentReportsPanel({ history, filters, sourceLoading, detections }) {
  const [allHistory, setAllHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pdfSelection, setPdfSelection] = useState(null);
  const [range, setRange] = useState({ start: null, end: null });
  const pdfDialogRef = useRef(null);

  useEffect(() => {
    const dialog = pdfDialogRef.current;
    if (pdfSelection && !dialog.open) dialog.showModal();
    if (!pdfSelection && dialog.open) dialog.close();
  }, [pdfSelection]);

  useEffect(() => {
    let cancelled = false;
    if (sourceLoading) {
      setAllHistory([]);
      setHistoryLoading(true);
      return undefined;
    }
    const firstPage = Array.isArray(history) ? history : [];
    setAllHistory(firstPage);
    setHistoryError(false);
    if (firstPage.length < 100) {
      setHistoryLoading(false);
      return undefined;
    }
    setHistoryLoading(true);
    const loadRemaining = async () => {
      try {
        const records = [...firstPage];
        let total = Infinity;
        while (records.length < total) {
          const page = await getVideoRecords({ skip: records.length, limit: 100, ...filters });
          records.push(...page.records);
          total = Number(page.total) || records.length;
          if (!page.records.length) break;
        }
        if (!cancelled) setAllHistory(records);
      } catch (loadError) {
        console.error('Failed to load remaining Live Demo reports', loadError);
        if (!cancelled) setHistoryError(true);
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };
    loadRemaining();
    return () => { cancelled = true; };
  }, [history, filters, sourceLoading]);

  const runs = useMemo(() => allHistory
    .filter((record) => record?.detections?.faceAuthenticationSettings !== true)
    .flatMap((record) => (record?.videos || [])
      .filter((video) => video?.dsVideoUrl)
      .map((video) => ({
        id: String(video._id || video.id || record._id || record.id),
        detectionName: detectionLabel(record, detections),
        clipName: clipName(video.videoUrl),
        generatedAt: record.updatedAt || record.createdAt,
        originalUrl: videoUrl(video.videoUrl),
        processedUrl: videoUrl(video.dsVideoUrl),
      })))
    .sort((a, b) => new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0)), [allHistory, detections]);

  useEffect(() => {
    let cancelled = false;
    if (historyLoading) {
      setIncidents([]);
      return undefined;
    }
    if (!runs.length) {
      setIncidents([]);
      setLoading(false);
      setError(false);
      return undefined;
    }
    setLoading(true);
    setError(false);
    const load = async () => {
      try {
        const all = [];
        const pageSize = 200;
        let total = Infinity;
        while (all.length < total) {
          const page = await getDemoIncidents({
            skip: all.length,
            limit: pageSize,
            eventSource: 'live_demo',
            statusFilter: ['new', 'reported', 'resolved'],
          });
          all.push(...page.items);
          total = Number(page.totalCount) || all.length;
          if (!page.items.length) break;
        }
        if (!cancelled) setIncidents(all);
      } catch (loadError) {
        console.error('Failed to load Live Demo incidents for reports', loadError);
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [runs, historyLoading]);

  const reports = useMemo(() => {
    const byVideoId = new Map();
    for (const incident of incidents) {
      const key = String(incident?.videoId || '');
      if (!key) continue;
      if (!byVideoId.has(key)) byVideoId.set(key, []);
      byVideoId.get(key).push({ ...incident, imageUrl: mediaUrl(incident.Image) });
    }
    return runs.map((run, index) => ({
      ...run,
      reportNumber: index + 1,
      events: byVideoId.get(run.id) || [],
    }));
  }, [runs, incidents]);
  const hasRange = Boolean(range.start && range.end);
  const start = hasRange ? new Date(range.start).setHours(0, 0, 0, 0) : null;
  const end = hasRange ? new Date(range.end).setHours(23, 59, 59, 999) : null;
  const visibleReports = hasRange ? reports.filter((report) => {
    const time = new Date(report.generatedAt).getTime();
    return Number.isFinite(time) && time >= start && time <= end;
  }) : reports;

  const download = async (format, selection, pdfView = 'list') => {
    setExporting(true);
    try {
      await downloadIncidentReports(format, selection, { pdfView });
    } catch (exportError) {
      console.error('Failed to export Live Demo report', exportError);
      toast.error(`Could not create the ${format === 'excel' ? 'Excel' : 'PDF'} report`);
    } finally {
      setExporting(false);
    }
  };
  const disabled = historyLoading || loading || historyError || error || exporting;

  const downloadPdf = (view) => {
    setPdfSelection(null);
    download('pdf', pdfSelection, view);
  };

  return (
    <section className="rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-sm font-bold text-[var(--tx)]">Demo reports</h2>
          {visibleReports.length > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] px-1.5 text-[11px] font-bold text-white">
              {visibleReports.length}
            </span>
          )}
          <span className="truncate text-[11px] text-[var(--tx3)]">Every processed demo is kept here for this selection.</span>
          {(historyLoading || loading) && <Loader className="h-3.5 w-3.5 animate-spin text-[var(--blue)]" />}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="w-[240px] max-w-full [&>div]:!w-full">
            <PresetDateRangePicker
              startDate={range.start}
              endDate={range.end}
              maxDate={new Date()}
              onRangeChange={({ start: nextStart, end: nextEnd }) => setRange({ start: nextStart, end: nextEnd })}
            />
          </div>
          <button type="button" disabled={disabled || !visibleReports.length} onClick={() => download('excel', visibleReports)}
            className="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-[9px] bg-gradient-to-br from-[#14b8a6] to-[#22c55e] px-[15px] text-xs font-semibold text-white shadow-[0_6px_16px_rgba(34,197,94,0.28)] transition-shadow hover:shadow-[0_8px_22px_rgba(34,197,94,0.45)] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">
            <Download className="h-3.5 w-3.5" /> All · Excel
          </button>
          <button type="button" disabled={disabled || !visibleReports.length} onClick={() => setPdfSelection(visibleReports)}
            className="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-[9px] bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] px-[15px] text-xs font-semibold text-white shadow-[0_6px_16px_rgba(99,102,241,0.3)] transition-shadow hover:shadow-[0_8px_22px_rgba(124,92,255,0.45)] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none">
            <Download className="h-3.5 w-3.5" /> All · PDF
          </button>
        </div>
      </div>
      {historyError || error ? (
        <div className="rounded-lg border border-dashed border-[var(--bd2)] bg-[var(--bg2)] p-6 text-center text-xs text-[var(--tx3)]">
          Reports could not be loaded. Please refresh to try again.
        </div>
      ) : visibleReports.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--bd2)] bg-[var(--bg2)] p-6 text-center text-xs text-[var(--tx3)]">
          {historyLoading || loading ? 'Loading reports…' : hasRange ? 'No processed demos in this date range.' : 'No processed demos in this selection yet.'}
        </div>
      ) : (
        <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
          {visibleReports.map((report) => (
            <div key={report.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] px-3 py-3 sm:px-4">
              <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[var(--blue)]" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-[var(--tx)]" title={report.detectionName}>{report.detectionName}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--tx2)]">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <Clock3 aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--tx3)]" />
                      {report.generatedAt ? formatUtcInConfiguredTimezone(report.generatedAt, 'DD MMM YYYY, hh:mm A') : 'Processed'}
                    </span>
                    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5" title={report.clipName}>
                      <Film aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--tx3)]" />
                      <span className="truncate">{report.clipName}</span>
                    </span>
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-md border border-[var(--bd)] bg-[var(--bg1solid)] px-2 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--tx3)]">
                {report.events.length} event{report.events.length === 1 ? '' : 's'}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" disabled={disabled} onClick={() => download('excel', report)}
                  className="inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[rgba(34,197,94,0.45)] px-3 text-[11.5px] font-semibold text-[var(--ok)] transition-colors hover:bg-[rgba(34,197,94,0.1)] disabled:cursor-not-allowed disabled:opacity-40">
                  <Download className="h-3 w-3" /> Excel
                </button>
                <button type="button" disabled={disabled} onClick={() => setPdfSelection(report)}
                  className="inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[rgba(59,130,246,0.4)] px-3 text-[11.5px] font-semibold text-[var(--blue)] transition-colors hover:bg-[rgba(59,130,246,0.1)] disabled:cursor-not-allowed disabled:opacity-40">
                  <Download className="h-3 w-3" /> PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <dialog
        ref={pdfDialogRef}
        aria-labelledby="demo-pdf-view-title"
        aria-describedby="demo-pdf-view-description"
        onCancel={(event) => {
          event.preventDefault();
          setPdfSelection(null);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setPdfSelection(null);
        }}
        className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-sm select-none rounded-xl border border-[var(--bd2)] bg-[var(--bg1solid)] p-0 text-[var(--tx)] shadow-2xl backdrop:bg-slate-950/60"
      >
        <div className="p-4 sm:p-[18px]">
          <div className="relative isolate -mx-4 -mt-4 flex items-center gap-3 overflow-hidden rounded-t-xl bg-gradient-to-r from-[var(--bg1solid)] to-[var(--violet)]/10 px-4 pt-3.5 sm:-mx-[18px] sm:-mt-[18px] sm:px-[18px]">
            <span aria-hidden="true" className="pointer-events-none absolute -right-5 -top-10 -z-10 h-16 w-28 -rotate-12 rounded-[45%] bg-gradient-to-br from-[var(--blue)]/10 to-[var(--violet)]/35" />
            <span aria-hidden="true" className="pointer-events-none absolute -right-9 -top-7 -z-10 h-14 w-24 -rotate-12 rounded-[45%] bg-[var(--violet)]/10" />
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[var(--blue)]/10 to-[var(--violet)]/20">
              <span className="relative grid h-8 w-6 place-items-center rounded bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm">
                <FileText className="mb-2 h-3.5 w-3.5" />
                <span className="absolute bottom-0.5 text-[7px] font-bold leading-none">PDF</span>
              </span>
            </span>
            <div className="min-w-0 border-l border-[var(--blue)]/40 pl-3">
              <h3 id="demo-pdf-view-title" className="text-sm font-bold">
                {Array.isArray(pdfSelection) ? 'Download all reports as PDF' : 'Download PDF'}
              </h3>
              <p id="demo-pdf-view-description" className="mt-0.5 text-xs text-[var(--tx2)]">Choose how events appear in the report.</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {[
              { view: 'grid', Icon: LayoutGrid, label: 'Grid view', description: 'Images shown directly' },
              { view: 'list', Icon: List, label: 'List view', description: 'Clickable image links' },
            ].map(({ view, Icon, label, description }) => (
              <button
                key={view}
                type="button"
                disabled={disabled}
                onClick={() => downloadPdf(view)}
                className="group relative cursor-pointer rounded-xl border border-[var(--bd2)] bg-[var(--bg2)] p-3 text-left transition-colors enabled:hover:border-[var(--blue)] enabled:hover:bg-[var(--blue)]/10 focus-visible:border-[var(--blue)] focus-visible:bg-[var(--blue)]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span aria-hidden="true" className="absolute right-2 top-2 grid h-4 w-4 place-items-center rounded-full bg-[var(--blue)] text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-disabled:opacity-0">
                  <Check className="h-3 w-3" />
                </span>
                <Icon aria-hidden="true" className="mb-2 h-5 w-5 text-[var(--blue)]" />
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-0.5 block text-xs text-[var(--tx2)]">{description}</span>
              </button>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <button type="button" onClick={() => setPdfSelection(null)} className="cursor-pointer rounded-full border border-[var(--bd2)] bg-[var(--bg2)] px-4 py-1.5 text-xs font-semibold text-[var(--tx2)] transition-colors hover:border-[var(--blue)] hover:bg-[var(--blue)]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue)]">Cancel</button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
