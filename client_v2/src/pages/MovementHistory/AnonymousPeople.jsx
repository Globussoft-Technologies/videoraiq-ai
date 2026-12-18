import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, ArrowRight, ArrowUpRight, ChevronDown, Download, Filter, Search, SearchX, Server, UserRound, Users, Video } from 'lucide-react';
import { toast } from 'sonner';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import moment from 'moment-timezone';
import api, { unwrap } from '@/helpers/client';
import { useApi } from '@/hooks/useApi';
import { mediaUrl } from '@/lib/format';
import { formatDuration } from './movementHistoryFormat';
import { sightingGallery } from './movementPreview';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import MultiSelect from '@/pages/AttendanceLogs/components/MultiSelect';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';
import PaginationBar from '@/pages/DetectedUsers/components/PaginationBar';

const PAGE_SIZES = [6, 12, 25, 50];
const peopleColumns = 'grid-cols-[46px_minmax(0,1fr)_20px] lg:grid-cols-[52px_minmax(260px,1.55fr)_minmax(120px,.65fr)_minmax(140px,.75fr)_minmax(200px,1fr)_34px]';

export function snapshotValue(record) {
  if (!record) return '';
  return record.snapshotUrl || record.latestSnapshotUrl || record.imageUrl || record.image || record.personImage || record.profileImage || record.profilePicture || record.captureUrl || record.frameUrl || '';
}

function previewSnapshotValue(record) {
  return record?.frameUrl || record?.images?.frame || snapshotValue(record);
}

function visitPreviewUrls(visit) {
  return [previewSnapshotValue(visit), snapshotValue(visit), visit.images?.person, visit.images?.face].map(mediaUrl);
}

export function TrackedPersonPreview({ personId, label, url, cameraIds, nvrIds, live, onClose }) {
  const [index, setIndex] = useState(0);
  const { data } = useApi(async () => unwrap(await api.get(
    `/movement/people/${encodeURIComponent(personId)}`,
    { params: { date: personId.slice(0, 10), cameraIds, nvrIds, live } },
  )), [personId, cameraIds, nvrIds, live]);
  const visits = data?.personId === personId ? data.visits || [] : [];
  const items = [
    { url },
    ...sightingGallery([...visits].reverse(), visitPreviewUrls).filter(item => item.url !== url),
  ];
  const current = items[index] || items[0];
  return createPortal(
    <ImagePreviewModal previewImage={current.url} allowZoomOut={false}
      imageAlt={`Photo of ${label || personId}`} onClose={onClose}
      hasPrevious={index > 0} hasNext={index < items.length - 1}
      onPrevious={() => setIndex(current => Math.max(0, current - 1))}
      onNext={() => setIndex(current => Math.min(items.length - 1, current + 1))}
      position={index + 1} total={items.length} />,
    document.body,
  );
}

function initialsFor(label) {
  return String(label || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase() || '?';
}

export function PersonSnapshot({ url, fallbackLabel, onPreview, label, featured = false }) {
  const imageUrl = mediaUrl(url);
  const [failedUrl, setFailedUrl] = useState(null);
  const available = imageUrl && failedUrl !== imageUrl;
  const thumbnail = (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden font-bold ${featured ? 'aspect-[1.45] w-full bg-gradient-to-br from-blue-700 to-sky-500 text-2xl text-white [&_img]:object-top' : 'size-11 rounded-xl bg-blue-100 text-sm text-blue-700 dark:bg-[#1c2a4d] dark:text-blue-300'} [&_img]:absolute [&_img]:size-full [&_img]:object-cover`} aria-hidden="true">
      {initialsFor(fallbackLabel)}
      {available && <img key={imageUrl} src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(imageUrl)} />}
    </span>
  );
  return onPreview && available ? (
    <button type="button" aria-label={label} onClick={() => onPreview(imageUrl)} className={`block shrink-0 cursor-pointer hover:ring-2 hover:ring-blue-400 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500 ${featured ? 'w-full' : 'rounded-xl'}`}>
      {thumbnail}
    </button>
  ) : thumbnail;
}

function VisitTime({ value }) {
  if (!value) return '—';
  const time = moment.parseZone(value, moment.ISO_8601, true);
  return time.isValid() ? <time dateTime={value} title={time.format('DD MMM YYYY, HH:mm:ss Z')}>{time.format('HH:mm:ss')}</time> : '—';
}

function LiveBadge({ live }) {
  return live ? <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold leading-none text-white shadow-sm shadow-red-600/25"><span className="size-1.5 rounded-full bg-white" />Live</span> : null;
}

function visitCameraBounds(visits = []) {
  const first = visits.reduce((best, visit) => !best || Date.parse(visit.start) < Date.parse(best.start) ? visit : best, null);
  const last = visits.reduce((best, visit) => !best || Date.parse(visit.end) >= Date.parse(best.end) ? visit : best, null);
  return { first: first?.cameraName, last: last?.cameraName };
}

export function PersonVisits({ person, date, cameraIds, nvrIds, live = false, isToday, open = true, inDialog = false, onLiveVisit, onSnapshot, onCameraBounds, onOpenCameraJourney }) {
  const [preview, setPreview] = useState(null);
  const [lastViewedVisitId, setLastViewedVisitId] = useState(null);
  const openVisitPreview = item => {
    setPreview(item);
    setLastViewedVisitId(item.visit.visitId);
  };
  const [showAllVisits, setShowAllVisits] = useState(false);
  const { data, loading, error, refetch } = useApi(async () => unwrap(await api.get(
    `/movement/people/${encodeURIComponent(person.personId)}`,
    { params: { date, cameraIds, nvrIds, live } },
  )), [date, person.personId, cameraIds, nvrIds, live], { enabled: open, pollMs: open && isToday ? 60_000 : 0, pollSilent: true });
  useEffect(() => {
    if (!open || loading || error || !data?.visits) return;
    const visit = data.visits.findLast(entry => entry.status === 'open' && entry.cameraId);
    onLiveVisit?.(person.personId, visit);
    const latestCapture = [...data.visits]
      .sort((a, b) => Date.parse(b.end || b.start) - Date.parse(a.end || a.start))
      .find(entry => previewSnapshotValue(entry));
    if (latestCapture) onSnapshot?.(snapshotValue(latestCapture) || previewSnapshotValue(latestCapture), previewSnapshotValue(latestCapture));
    onCameraBounds?.(person.personId, visitCameraBounds(data.visits));
  }, [open, loading, error, data, person.personId, onLiveVisit, onSnapshot, onCameraBounds]);

  if (loading) return <p className="px-4 py-3 text-sm text-[var(--tx2)]" role="status">Loading visits…</p>;
  if (error?.response?.status === 404 || (!error && !data?.visits?.length)) {
    return <p className="px-4 py-3 text-sm text-[var(--tx2)]">No visits for these filters.</p>;
  }
  if (error) return (
    <p className="px-4 py-3 text-sm text-[var(--tx2)]" role="alert">
      Could not load visits.{' '}
      <button type="button" className="text-[var(--brand)]" onClick={() => refetch()}>Retry</button>
    </p>
  );

  {
    const cameraTotals = new Map();
    for (const visit of data.visits) {
      const key = String(visit.cameraId);
      const camera = cameraTotals.get(key) || { id: key, name: visit.cameraName || 'Camera unavailable', total: 0 };
      camera.total += visit.durationSec || 0;
      cameraTotals.set(key, camera);
    }
    const cameraList = [...cameraTotals.values()].sort((a, b) => b.total - a.total);
    const colors = ['#14b8a6', '#2563eb', '#38bdf8', '#1d4ed8'];
    const colorFor = id => colors[cameraList.findIndex(camera => camera.id === String(id)) % colors.length];
    const filtered = [...data.visits]
      .sort((a, b) => Date.parse(b.end) - Date.parse(a.end) || Date.parse(b.start) - Date.parse(a.start));
    const gallery = sightingGallery(filtered, visitPreviewUrls);
    const previewIndex = gallery.findIndex(item => item.visit.visitId === preview?.visit.visitId && item.url === preview.url);
    const previewItem = gallery[previewIndex];
    const journey = data.visits.filter((visit, index, visits) =>
      index === 0 || String(visit.cameraId) !== String(visits[index - 1].cameraId));
    const tracked = data.totalTrackedSec ?? data.visits.reduce((sum, visit) => sum + (visit.durationSec || 0), 0);
    return (
      <div className={`space-y-4 p-4 sm:p-5 ${inDialog ? "bg-white dark:bg-[#111c35]" : "border-t border-[var(--bd)] bg-blue-500/[0.04] dark:bg-blue-400/[0.06]"}`}>
        <div className="relative">
        <details open className="group/activity rounded-2xl border border-blue-200 bg-[var(--bg1solid)] p-3 shadow-sm dark:border-blue-400/25">
          <summary className={`flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden ${onOpenCameraJourney ? 'min-h-8 pr-10' : ''}`}>
            <div className="flex-1"><h4 className="text-xs font-bold uppercase tracking-wider">Camera activity</h4>
              <p className="text-xs text-[var(--tx2)]">Where {person.personLabel} was seen during this period</p></div>
            <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-500/20 dark:text-blue-200">{formatDuration(tracked, { showSeconds: true })} total</span>
            <ChevronDown size={14} className="text-blue-500 group-open/activity:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-3 space-y-3">
          <div className="rounded-xl bg-blue-500/5 p-2.5">
            <h5 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[var(--tx2)]">Camera journey</h5>
            <ol className="flex flex-wrap items-center gap-2">
              {journey.map((visit, index) => <li key={visit.visitId} className="flex items-center gap-2">
                {index > 0 && <ArrowRight size={12} className="text-blue-500" aria-hidden="true" />}
                <span className="rounded-lg border border-blue-200 bg-[var(--bg1solid)] px-2 py-1 text-xs font-semibold dark:border-blue-400/25"><span className="mr-1.5 inline-block size-1.5 rounded-full" style={{ backgroundColor: colorFor(visit.cameraId) }} />{visit.cameraName || 'Camera unavailable'}</span>
              </li>)}
            </ol>
          </div>
          <h5 className="text-[10px] font-bold uppercase tracking-wider text-[var(--tx2)]">Time by camera</h5>
          <ul className="space-y-2">
            {cameraList.map(camera => <li key={camera.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,3fr)_auto] items-center gap-3 text-xs">
              <span className="break-words font-semibold">{camera.name}</span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-blue-500/10"><span className="block h-full rounded-full" style={{ width: `${camera.total / (cameraList[0].total || 1) * 100}%`, backgroundColor: colorFor(camera.id) }} /></span>
              <span className="whitespace-nowrap tabular-nums"><strong>{formatDuration(camera.total, { showSeconds: true })}</strong> <span className="text-[var(--tx2)]">({tracked ? Math.round(camera.total / tracked * 100) : 0}%)</span></span>
            </li>)}
          </ul>
          </div>
        </details>
        {onOpenCameraJourney && (
          <button type="button" aria-label="Open Camera journey" title="Open Camera journey"
            onClick={() => onOpenCameraJourney({ ...person, personLabel: data.personLabel || person.personLabel, trackingDate: date, snapshotUrl: snapshotValue(person) || snapshotValue(data) })}
            className="absolute top-3 right-3 grid size-8 cursor-pointer place-items-center rounded-lg border border-blue-200 bg-[var(--bg1solid)] text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-blue-400/25 dark:text-blue-200 dark:hover:bg-blue-500/20">
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        )}
        </div>
      <div>
        <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-sm font-bold">Camera visits ({filtered.length})</h4>
          <span className="text-xs text-[var(--tx2)]">Newest first</span>
        </div>
        <div className="max-h-[55dvh] overflow-y-auto overscroll-contain rounded-sm px-3">
        <div aria-hidden="true" className="sticky top-0 z-10 hidden grid-cols-[3rem_minmax(0,1.2fr)_minmax(0,1fr)_4rem_7rem] gap-3 border-b border-[var(--bd)] bg-[var(--bg1solid)] px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-[var(--tx2)] sm:grid sm:px-4">
          <span>Image</span><span>Time range</span><span>Camera / NVR</span><span className="col-span-2 text-right">Duration</span>
        </div>
        <ul aria-label="Camera visits, newest first" className="divide-y divide-[var(--bd)]">
          {(showAllVisits ? filtered : filtered.slice(0, 6)).map((visit, index) => {
            const currentVisit = visit.status === 'open';
            return <li key={visit.visitId} aria-current={currentVisit ? 'true' : undefined} className={`grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-xs transition-colors sm:grid-cols-[3rem_minmax(0,1.2fr)_minmax(0,1fr)_4rem_7rem] sm:px-4 hover:bg-blue-500/5 ${!previewItem && lastViewedVisitId === visit.visitId ? 'log-row-flash' : ''}`}>
                <PersonSnapshot url={snapshotValue(visit) || previewSnapshotValue(visit)} fallbackLabel={person.personLabel} onPreview={() => openVisitPreview({ visit, url: visitPreviewUrls(visit).find(Boolean) })} label={`Preview capture from ${visit.cameraName || 'camera'}`} />
                <span className="font-semibold tabular-nums"><VisitTime value={visit.start} /> &ndash; <VisitTime value={visit.end} /></span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 font-bold"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colorFor(visit.cameraId) }} />{visit.cameraName || 'Camera unavailable'}{index === 0 && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] text-blue-800 dark:bg-blue-900 dark:text-blue-100">Latest</span>}</span>
                  {visit.nvrName && <span className="block break-words text-[var(--tx2)]">{visit.nvrName}</span>}
                </span>
              <span className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
                  {currentVisit && <LiveBadge live />}
                  <strong className="tabular-nums">{visit.durationSec == null ? '—' : formatDuration(visit.durationSec, { showSeconds: true })}</strong>
                </span>
            </li>;
          })}
          {!showAllVisits && filtered.length > 6 && <li><button type="button" onClick={() => setShowAllVisits(true)} className="w-full cursor-pointer rounded-xl border border-dashed border-blue-300 p-2 text-xs font-bold text-blue-700 dark:text-blue-300">Show all {filtered.length} visits</button></li>}
        </ul>
        </div>
        {previewItem && createPortal(
          <ImagePreviewModal previewImage={previewItem.url} allowZoomOut={false}
            imageAlt={`Capture from ${previewItem.visit.cameraName || 'camera'}`}
            onClose={() => setPreview(null)}
            hasPrevious={previewIndex > 0} hasNext={previewIndex < gallery.length - 1}
            position={previewIndex + 1} total={gallery.length}
            onPrevious={() => openVisitPreview(gallery[previewIndex - 1] || previewItem)}
            onNext={() => openVisitPreview(gallery[previewIndex + 1] || previewItem)} />,
          document.body
        )}
        </div>
      </div>
      </div>
    );
  }

}

function PersonGroup({ person, date, cameraIds, nvrIds, live, isToday, card, journeyOpen, journeyId, onJourneyOpen, onLiveVisit, onProfilePreview, onProfileSnapshot, onCameraBounds, onOpenCameraJourney }) {
  // Keep a previously opened journey mounted while collapsed.
  const [expanded, setExpanded] = useState(null);
  const [snapshotOverride, setSnapshotOverride] = useState('');
  const open = card ? journeyOpen : expanded === true;
  const visitsId = useId();
  const trackedTime = person.totalTrackedSec == null ? '—' : formatDuration(person.totalTrackedSec, { showSeconds: true });
  const personIsLive = Boolean(person.isLive);
  const profileSnapshot = snapshotValue(person) || snapshotOverride;
  const firstSeenCamera = person.firstSeenCameraName || person.firstCameraName || person.firstCamera || '—';
  const lastSeenCamera = person.lastSeenCameraName || person.lastCameraName || person.lastCamera || '—';
  return (
    <div className={`group overflow-hidden border transition-colors ${card ? 'rounded-[20px] border-[#dbe5f1] bg-white shadow-sm transition-[transform,box-shadow] motion-safe:hover:-translate-y-0.5 hover:shadow-lg data-[open=true]:border-blue-500 dark:border-[#263653] dark:bg-[#111c35]' : 'rounded-2xl border-[var(--bd)] bg-[var(--bg1solid)] data-[open=true]:border-blue-400'}`} data-open={open}>
      {card && (
        <div>
          <div className="relative">
            <PersonSnapshot featured url={profileSnapshot} fallbackLabel={person.personLabel} onPreview={url => onProfilePreview?.(person.personId, url)} label={`Preview photo of ${person.personLabel}`} />
            <div className="absolute left-2.5 top-2.5"><LiveBadge live={personIsLive} /></div>
            <div className="pointer-events-none absolute inset-x-2 bottom-2 flex flex-wrap items-end justify-between gap-1 text-[10px] font-semibold text-white">
              {person.lastSeen && <span className="rounded-md bg-slate-950/75 px-2 py-1">Last seen <VisitTime value={person.lastSeen} /></span>}
              <span className="ml-auto rounded-full bg-blue-600 px-2.5 py-1">{person.cameraCount ?? 0} {person.cameraCount === 1 ? 'camera' : 'cameras'}</span>
            </div>
          </div>
          <div className="space-y-2 p-3">
            <div>
              <h3 className="break-words font-bold">{person.personLabel}</h3>
              <p className="text-xs text-[var(--tx2)]">{person.personId}</p>
            </div>
            <dl className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-[#eef4fc] px-3 py-1.5 dark:bg-[#172442]"><dt className="text-[11px] text-[var(--tx2)]">Tracked</dt><dd className="font-bold tabular-nums">{person.totalTrackedSec == null ? '—' : formatDuration(person.totalTrackedSec, { showSeconds: true })}</dd></div>
              <div className="rounded-xl bg-[#eef4fc] px-3 py-1.5 dark:bg-[#172442]"><dt className="text-[11px] text-[var(--tx2)]">First seen</dt><dd className="font-bold tabular-nums"><VisitTime value={person.firstSeen} /></dd></div>
            </dl>
            <button type="button" aria-expanded={open} aria-controls={open ? journeyId : undefined} onClick={event => onJourneyOpen(person.personId, event.currentTarget)} className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-bold text-blue-800 shadow-sm transition-colors hover:border-transparent hover:bg-[linear-gradient(120deg,#2563eb,#0ea5e9)] hover:text-white aria-expanded:border-transparent aria-expanded:bg-[linear-gradient(120deg,#2563eb,#0ea5e9)] aria-expanded:text-white dark:border-[#263653] dark:bg-[#1a2c52] dark:text-blue-200">
              <span className="inline-flex items-center gap-2"><Video size={15} aria-hidden="true" />Camera journey</span>
              <ChevronDown size={15} className={open ? 'rotate-180' : ''} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {!card && (
      <div className={`grid items-center gap-4 px-3 hover:bg-blue-500/5 group-data-[open=true]:bg-blue-500/[0.07] sm:px-[18px] ${peopleColumns}`}>
        <PersonSnapshot url={profileSnapshot} fallbackLabel={person.personLabel} onPreview={url => onProfilePreview?.(person.personId, url)} label={`Preview photo of ${person.personLabel}`} />
      <button type="button" className="col-span-2 grid min-w-0 cursor-pointer grid-cols-subgrid items-center py-3 text-left focus-visible:outline-2 focus-visible:outline-blue-500 lg:col-span-5" aria-expanded={open} aria-controls={visitsId}
        onClick={() => setExpanded(!open)}>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="break-words font-bold">{person.personLabel}</span><LiveBadge live={personIsLive} /></span>
          <span className="text-xs text-[var(--tx2)]">{person.personId}</span>
        </span>
        <span className="hidden text-xs lg:grid"><strong>{trackedTime}</strong></span>
        <span className="hidden min-w-0 text-xs lg:grid"><strong><VisitTime value={person.firstSeen} /></strong><span className="truncate text-[var(--tx2)]" title={firstSeenCamera}>{firstSeenCamera}</span></span>
        <span className="hidden gap-0.5 text-right text-xs text-[var(--tx2)] lg:grid">
          <strong className="text-[var(--tx)]"><VisitTime value={person.lastSeen} /></strong>
          <span className="truncate" title={lastSeenCamera}>{lastSeenCamera}</span>
        </span>
        <ChevronDown size={16} className="group-data-[open=true]:rotate-180" aria-hidden="true" />
      </button>
      </div>
      )}
      {!card && <div id={visitsId} className="hidden group-data-[open=true]:block" inert={!open} aria-hidden={!open}>
        <div className="min-w-0">
          {expanded !== null && <PersonVisits person={person} date={date} cameraIds={cameraIds} nvrIds={nvrIds} live={live} isToday={isToday} open={open} onLiveVisit={onLiveVisit} onCameraBounds={onCameraBounds} onOpenCameraJourney={onOpenCameraJourney} onSnapshot={(thumbnail, fullImage) => { setSnapshotOverride(thumbnail); onProfileSnapshot?.(person.personId, fullImage); }} />}
        </div>
      </div>}
    </div>
  );
}

export default function AnonymousPeople({ date, startDate = date, isToday, summaryTarget, toolbarTarget, searchTarget, onFiltersActiveChange, onOpenCameraJourney }) {
  const view = 'list';
  const [autoRefresh, setAutoRefresh] = useState(isToday);
  const [refreshInterval, setRefreshInterval] = useState(15);
  const [exporting, setExporting] = useState(false);
  const [cameraSelection, setCameraSelection] = useState([]);
  const [nvrSelection, setNvrSelection] = useState([]);
  const cameraIds = cameraSelection.join(',') || undefined;
  const nvrIds = nvrSelection.join(',') || undefined;
  const rangeStart = startDate === date ? undefined : startDate;
  const [personSearch, setPersonSearch] = useState('');
  const [serverSearch, setServerSearch] = useState('');
  const [journeyPersonId, setJourneyPersonId] = useState(null);
  const journeyId = useId();
  const journeyTrigger = useRef(null);
  const [live, setLive] = useState(false);
  const [journeyLive, setJourneyLive] = useState({});
  const rememberLiveVisit = useCallback((personId, visit) => {
    setJourneyLive(previous => ({
      ...previous,
      [personId]: visit ? { visit, expiresAt: Date.now() + 65_000 } : null,
    }));
  }, []);
  useEffect(() => setJourneyLive({}), [date, cameraIds, nvrIds, live]);
  useEffect(() => {
    onFiltersActiveChange?.(Boolean(cameraIds || nvrIds || live || personSearch.trim()));
    return () => onFiltersActiveChange?.(false);
  }, [cameraIds, nvrIds, live, personSearch, onFiltersActiveChange]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  useEffect(() => {
    const search = personSearch.trim();
    if (search === serverSearch) return undefined;
    const timer = setTimeout(() => {
      setServerSearch(search);
      setPage(0);
      setJourneyPersonId(null);
    }, 250);
    return () => clearTimeout(timer);
  }, [personSearch, serverSearch]);
  const { data, loading, error, refetch } = useApi(async () => {
    const params = { date, startDate: rangeStart, cameraIds, nvrIds, live, search: serverSearch || undefined, skip: page * pageSize, limit: pageSize };
    return unwrap(await api.get('/movement/people', { params }));
  }, [date, rangeStart, cameraIds, nvrIds, live, page, pageSize, serverSearch], { pollMs: autoRefresh ? refreshInterval * 1000 : 0, pollSilent: true });
  const people = data?.people || [];
  const [profilePreview, setProfilePreview] = useState(null);
  const [profileSnapshots, setProfileSnapshots] = useState({});
  const [cameraBounds, setCameraBounds] = useState({});
  const openProfilePreview = (personId, url) => {
    const person = people.find(item => item.personId === personId);
    const fullImage = person?.frameUrl || person?.images?.frame || profileSnapshots[personId];
    setProfilePreview({ personId, label: person?.personLabel, url: mediaUrl(fullImage) || url });
  };
  const rememberProfileSnapshot = useCallback((personId, url) => {
    if (url) setProfileSnapshots(previous => ({ ...previous, [personId]: url }));
  }, []);
  const rememberCameraBounds = useCallback((personId, bounds) => {
    setCameraBounds(previous => ({ ...previous, [personId]: bounds }));
  }, []);
  const journeyPerson = view === 'cards' ? people.find(person => person.personId === journeyPersonId) : null;
  const closeJourney = () => {
    setJourneyPersonId(null);
  };
  const cameras = data?.cameras || [];
  const nvrOptions = new Map(cameras.filter(camera => camera.nvrId).map(camera => [camera.nvrId, camera.nvrName || camera.nvrId]));
  const cameraOptions = new Map(cameras.filter(camera => !nvrIds || nvrSelection.includes(camera.nvrId)).map(camera => [camera.cameraId, camera.cameraName]));
  const activeFilterCount = nvrSelection.length + cameraSelection.length;
  const total = data?.total || 0;
  const exportVisits = async format => {
    setExporting(true);
    const progress = toast.loading(`Preparing ${format} export…`);
    try {
      const filters = { date, cameraIds, nvrIds, live };
      const rows = [];
      const images = [];
      const formatTime = value => value ? moment.parseZone(value).tz('Asia/Kolkata').format('DD MMM YYYY, h:mm:ss A') : '—';
      let serial = 0;
      let processed = 0;
      for (let skip = 0; skip < total; skip += 25) {
        const params = { ...filters, startDate: rangeStart, search: serverSearch || undefined, skip, limit: 25 };
        const result = unwrap(await api.get('/movement/people', { params }));
        for (const person of result?.people || []) {
          let visits;
          const personFilters = { ...filters, date: person.trackingDate || person.personId.slice(0, 10) };
          try {
            const detail = unwrap(await api.get(`/movement/people/${encodeURIComponent(person.personId)}`, { params: personFilters }));
            visits = detail?.visits || [];
          } catch (error) {
            if (error.response?.status === 404) continue;
            throw error;
          } finally {
            processed += 1;
            toast.loading(`Export: ${Math.min(99, Math.floor(processed / total * 100))}% · ${processed} of ${total} people processed`, { id: progress });
          }
          if (!visits.length) continue;
          const personSerial = ++serial;
          for (const [visitIndex, visit] of visits.entries()) {
            const path = mediaUrl(snapshotValue(visit));
            const url = path ? new URL(path, window.location.origin) : null;
            const link = url && ['http:', 'https:'].includes(url.protocol) ? url.href : null;
            images.push(link);
            rows.push([visitIndex === 0 ? personSerial : '', person.personLabel, person.personId, visit.cameraName || '', visit.nvrName || '', formatTime(visit.start), formatTime(visit.end), formatDuration(visit.durationSec, { showSeconds: true }), link ? 'View image' : 'Unavailable']);
          }
        }
      }
      if (!rows.length) {
        toast.info('No camera visits match the current filters.', { id: progress });
        return;
      }
      const headers = ['S No', 'Tracked person', 'Tracking ID', 'Camera', 'NVR', 'Visit start', 'Visit end', 'Duration', 'Image'];
      const title = 'Movement History Report (Without Face Auth)';
      const range = startDate === date ? date : `${startDate} to ${date}`;
      const filename = `tracked-people-${startDate}${startDate === date ? "" : `-to-${date}`}`;
      const subtitle = `${range} | ${serial} people | ${rows.length} visits | Asia/Kolkata`;
      if (format === 'Excel') {
        const module = await import('xlsx-js-style');
        const xlsx = module.default || module;
        const book = xlsx.utils.book_new();
        const sheet = xlsx.utils.aoa_to_sheet([[title], [subtitle], headers, ...rows]);
        const endColumn = headers.length - 1;
        sheet['!merges'] = [0, 1].map(row => ({ s: { r: row, c: 0 }, e: { r: row, c: endColumn } }));
        sheet['!cols'] = [8, 22, 24, 20, 22, 30, 30, 14, 18].map(wch => ({ wch }));
        sheet['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 22 }];
        sheet['!autofilter'] = { ref: xlsx.utils.encode_range({ s: { r: 2, c: 0 }, e: { r: rows.length + 2, c: endColumn } }) };
        sheet.A1.s = { font: { bold: true, sz: 18, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '244A80' } }, alignment: { vertical: 'center' } };
        sheet.A2.s = { font: { color: { rgb: '365778' } }, fill: { patternType: 'solid', fgColor: { rgb: 'EAF2FF' } }, alignment: { vertical: 'center' } };
        headers.forEach((_, column) => {
          sheet[xlsx.utils.encode_cell({ r: 2, c: column })].s = {
            font: { bold: true, color: { rgb: 'FFFFFF' } },
            fill: { patternType: 'solid', fgColor: { rgb: '356DA8' } },
            alignment: { vertical: 'center' },
          };
        });
        images.forEach((url, index) => {
          if (url) sheet[xlsx.utils.encode_cell({ r: index + 3, c: endColumn })].l = { Target: url };
        });
        xlsx.utils.book_append_sheet(book, sheet, 'Tracked people');
        xlsx.writeFile(book, `${filename}.xlsx`);
      } else {
        const [{ jsPDF }, { default: autoTable }, { drawReportHeader, reportTableOptions }] = await Promise.all([
          import('jspdf'), import('jspdf-autotable'), import('@/pages/IncidentLogs/pdfReportTemplate'),
        ]);
        const doc = new jsPDF({ orientation: 'landscape' });
        await drawReportHeader(doc, { title, subtitle });
        autoTable(doc, {
          ...reportTableOptions, head: [headers], body: rows,
          didDrawCell: ({ section, column, row, cell }) => {
            const url = images[row.index];
            if (section === 'body' && column.index === headers.length - 1 && url) {
              doc.link(cell.x, cell.y, cell.width, cell.height, { url });
            }
          },
        });
        doc.save(`${filename}.pdf`);
      }
      toast.success(`${format} export ready · 100% · ${rows.length} visits`, { id: progress });
    } catch {
      toast.error('Could not export tracked people.', { id: progress });
    } finally {
      setExporting(false);
    }
  };
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const visiblePage = Math.min(page, lastPage);
  useEffect(() => {
    if (!loading && !error && page > lastPage) setPage(lastPage);
  }, [loading, error, page, lastPage]);

  return (
    <section className="flex min-w-0 flex-auto flex-col rounded-[28px] border border-[#dbe5f1] bg-gradient-to-br from-[#f6faff] via-[#e9f1fb] to-[#f2f8ff] p-4 text-[#0f2038] shadow-sm sm:p-6 dark:border-[#263653] dark:from-[#0f2a52] dark:via-[#0b1220] dark:to-[#0b1220] dark:text-[#f8fafc]">
      {summaryTarget && createPortal(
      <section aria-label="Movement summary" aria-busy={loading} className="mb-[18px] grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Tracked people', total, Users, 'bg-blue-100 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300'],
          ['Busiest camera', data?.metrics?.busiestCamera?.name, Video, 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300', data?.metrics?.busiestCamera &&
            `${formatDuration(data.metrics.busiestCamera.durationSec, { showSeconds: true })} tracked`],
          ['Cameras visited', data?.metrics?.camerasVisited, Video, 'bg-orange-100 text-orange-700 dark:bg-orange-400/15 dark:text-orange-300', 'Cameras with recorded activity'],
          ['People live now', data?.metrics?.livePeople, Activity, 'bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'],
        ].map(([label, value, Icon, tint, caption]) => (
          <div key={label} className="flex min-h-32 min-w-0 flex-col justify-between rounded-[20px] border border-t-2 border-blue-100 border-t-blue-400 bg-gradient-to-br from-white to-blue-50 p-4 shadow-sm dark:border-[#263653] dark:border-t-sky-500 dark:from-[#111c35] dark:to-[#172b4d]">
            <div className="flex items-start justify-between gap-2">
              <h2 className="pt-1 text-sm font-semibold text-[var(--tx2)]">{label}</h2>
              <span className={`grid size-[42px] shrink-0 place-items-center rounded-xl ring-1 ring-inset ring-current/10 ${tint}`}>
                <Icon size={20} aria-hidden="true" />
              </span>
            </div>
            <p className="break-words text-3xl font-bold tabular-nums text-blue-800 dark:text-sky-200">{loading || error ? '—' : value ?? '—'}</p>
            {!loading && !error && caption && <p className="text-xs text-[var(--tx2)]">{caption}</p>}
          </div>
        ))}
      </section>, summaryTarget)}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <UserRound size={24} className="text-blue-600 dark:text-sky-300" aria-hidden="true" />Tracked people
          {!loading && !error && <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs text-blue-800 dark:bg-[#1a2c52] dark:text-blue-200">{total} {total === 1 ? 'person' : 'people'}</span>}
        </h2>
        {searchTarget && createPortal(
          <label className="flex h-10 items-center gap-2 rounded-xl border border-[#dbe5f1] bg-white px-3 focus-within:border-blue-500 dark:border-[#263653] dark:bg-[#111c35]">
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Search person" placeholder="Search person" maxLength={100} value={personSearch} onChange={event => setPersonSearch(event.target.value)} className="w-36 min-w-0 bg-transparent text-sm focus:outline-none" />
          </label>, searchTarget)}
        {toolbarTarget && createPortal(
        <div className="flex flex-wrap items-center justify-end gap-3">
          <AutoRefreshComponent isActive={autoRefresh} onActiveChange={setAutoRefresh} refreshInterval={refreshInterval} onIntervalChange={setRefreshInterval} onManualRefresh={refetch} />
          {['PDF', 'Excel'].map(format => <button key={format} type="button" disabled={exporting || loading || !total} onClick={() => exportVisits(format)} className={`inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-bold text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${format === 'PDF' ? 'bg-red-600' : 'bg-emerald-700'}`}><Download size={15} aria-hidden="true" />{format}</button>)}
          <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-blue-200 bg-[var(--bg1solid)] px-4 text-xs font-bold text-blue-800 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-blue-400/30 dark:text-blue-200 dark:hover:bg-blue-950">
                  <Filter size={15} aria-hidden="true" /> Filters
                  {activeFilterCount > 0 && <span className="rounded-full bg-[var(--bg1solid)] px-1.5">{activeFilterCount}</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] rounded-xl p-4">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-semibold text-[var(--tx)]">Filters</h2>
                  {activeFilterCount > 0 && <button type="button" className="cursor-pointer text-xs font-semibold text-[var(--brand)] hover:underline" onClick={() => { setNvrSelection([]); setCameraSelection([]); setPage(0); }}>Clear filters</button>}
                </div>
                <div className="space-y-3">
                  <MultiSelect
                    options={[...nvrOptions].map(([id, label]) => ({ id, label }))}
                    value={nvrSelection}
                    onChange={ids => { setNvrSelection(ids); setCameraSelection([]); setPage(0); }}
                    placeholder="All NVRs"
                    searchPlaceholder="Search NVRs..."
                    searchable
                    className="w-full"
                    maxHeight="max-h-40"
                    inlineDropdown
                    msg="No NVRs found"
                  />
                  <MultiSelect
                    options={[...cameraOptions].map(([id, label]) => ({ id, label: label || id }))}
                    value={cameraSelection}
                    onChange={ids => { setCameraSelection(ids); setPage(0); }}
                    placeholder="All cameras"
                    searchPlaceholder="Search cameras..."
                    searchable
                    className="w-full"
                    maxHeight="max-h-40"
                    inlineDropdown
                    msg="No cameras found"
                  />
                </div>
              </PopoverContent>
            </Popover>
          {isToday && (
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#dbe5f1] bg-white px-3 text-xs font-semibold text-[#172442] shadow-sm transition-colors hover:border-[#596cf2] dark:border-[#263653] dark:bg-[#111c35] dark:text-slate-100">
              <input type="checkbox" className="peer sr-only" checked={live} onChange={event => { setLive(event.target.checked); setPage(0); }} />
              <span aria-hidden="true" className="relative h-5 w-9 rounded-full bg-[#dbe5f1] transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:bg-red-600 peer-checked:after:translate-x-4 dark:bg-[#34456a]" />
              Live visits only
            </label>
          )}
        </div>, toolbarTarget)}
      </div>
      {loading && <div className="py-5 text-sm text-[var(--tx2)]" role="status">Loading tracked people…</div>}
      {!loading && error && (
        <div className="py-5 text-sm text-[var(--tx2)]" role="alert">
          {error.response?.status === 403 ? 'Movement History is unavailable for this account.' : 'Could not load tracked people.'}
          {' '}<button type="button" className="text-[var(--brand)]" onClick={() => refetch()}>Retry</button>
        </div>
      )}
      {!loading && !error && people.length === 0 && (
        <div className="flex min-h-64 flex-auto flex-col items-center justify-center gap-2 px-4 py-10 text-center">
          <span className="mb-2 grid size-14 place-items-center rounded-full border border-blue-200 bg-blue-50 text-blue-500 dark:border-blue-400/30 dark:bg-blue-400/10 dark:text-blue-300"><SearchX size={24} aria-hidden="true" /></span>
          <h3 className="text-base font-semibold text-[var(--tx)]">No tracked people found</h3>
          <p className="max-w-sm text-sm text-[var(--tx2)]">{live ? 'Turn off Live visits only to include completed visits.' : 'Try another date or camera to see recorded visits.'}</p>
        </div>
      )}
      {journeyPerson && (
        <Dialog open onOpenChange={open => { if (!open) closeJourney(); }}>
          <DialogContent id={journeyId} aria-describedby={undefined} onCloseAutoFocus={event => { event.preventDefault(); journeyTrigger.current?.focus(); }} className="left-1/2 top-1/2 max-h-[90dvh] w-[calc(100%-2rem)] max-w-[620px] -translate-x-1/2 -translate-y-1/2 gap-0 overflow-y-auto rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-0 text-[var(--tx)]">
            <div className="h-1 bg-gradient-to-r from-blue-600 to-cyan-500" />
            <div className="flex items-center gap-3 border-b border-blue-100 bg-gradient-to-r from-indigo-50 to-white px-5 py-4 pr-14 dark:border-[#263653] dark:from-[#172442] dark:to-[#111c35]">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[linear-gradient(120deg,#4f46e5,#3299de)] text-white"><Video size={20} aria-hidden="true" /></span>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">Camera journey</p>
                <DialogTitle className="text-xl font-bold">{journeyPerson.personLabel}</DialogTitle>
                <p className="text-xs text-[var(--tx2)]"><VisitTime value={journeyPerson.firstSeen} /> &ndash; <VisitTime value={journeyPerson.lastSeen} /></p>
              </div>
            </div>
            <PersonVisits key={journeyPerson.personId} person={journeyPerson} date={journeyPerson.trackingDate || journeyPerson.personId.slice(0, 10)} cameraIds={cameraIds} nvrIds={nvrIds} live={live} isToday={isToday} inDialog onLiveVisit={rememberLiveVisit} onOpenCameraJourney={onOpenCameraJourney} />
          </DialogContent>
        </Dialog>
      )}
      {!loading && !error && people.length > 0 && view === 'list' && (
        <div className={`mb-2 hidden items-center gap-4 px-[19px] text-[11px] font-bold tracking-wide text-[#5d7088] uppercase lg:grid dark:text-slate-400 ${peopleColumns}`} aria-hidden="true">
          <span /><span>Person</span><span>Tracked</span><span>First seen</span><span className="text-right">Last seen</span><span />
        </div>
      )}
      {!loading && !error && people.length > 0 && (
        <ul className={`grid items-start ${view === 'cards' ? 'grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4' : 'gap-2.5'}`}>
          {people.map(person => {
            const cached = journeyLive[person.personId];
            const visit = cached?.expiresAt > Date.now() ? cached.visit : null;
            const profile = visit && !person.liveCameraId ? {
              ...person, isLive: true, liveCameraId: visit.cameraId,
              liveCameraName: visit.cameraName, liveStartedAt: visit.start,
              snapshotUrl: snapshotValue(visit) || snapshotValue(person),
            } : person;
            return (
            <li key={person.personId}>
              <PersonGroup person={{ ...profile, firstSeenCameraName: profile.firstSeenCameraName || cameraBounds[person.personId]?.first, lastSeenCameraName: profile.lastSeenCameraName || cameraBounds[person.personId]?.last }} date={person.trackingDate || person.personId.slice(0, 10)} cameraIds={cameraIds} nvrIds={nvrIds} live={live} isToday={isToday} card={view === 'cards'} journeyOpen={journeyPersonId === person.personId} journeyId={journeyId} onProfilePreview={openProfilePreview} onProfileSnapshot={rememberProfileSnapshot} onCameraBounds={rememberCameraBounds} onOpenCameraJourney={onOpenCameraJourney} onJourneyOpen={(id, trigger) => {
                if (journeyPersonId === id) closeJourney();
                else { journeyTrigger.current = trigger; setJourneyPersonId(id); }
              }} onLiveVisit={rememberLiveVisit} />
            </li>
            );
          })}
        </ul>
      )}
      {!loading && !error && total > 0 && (
        <nav aria-label="Tracked people pagination" className="mt-4 border-t border-[var(--bd)] pt-3">
          <PaginationBar
            page={visiblePage + 1}
            totalPages={lastPage + 1}
            onPageChange={next => { setJourneyPersonId(null); setPage(next - 1); }}
            limit={pageSize}
            onLimitChange={limit => { setJourneyPersonId(null); setPageSize(limit); setPage(0); }}
            totalCount={total}
            totalLabel="Tracked people"
            rowsOptions={PAGE_SIZES}
          />
        </nav>
      )}
      {profilePreview && <TrackedPersonPreview key={profilePreview.personId} {...profilePreview}
        cameraIds={cameraIds} nvrIds={nvrIds} live={live} onClose={() => setProfilePreview(null)} />}
    </section>
  );
}
