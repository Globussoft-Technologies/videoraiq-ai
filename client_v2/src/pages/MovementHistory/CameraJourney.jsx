import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, UserRound, ZoomIn, ZoomOut } from 'lucide-react';
import moment from 'moment-timezone';
import api, { unwrap } from '@/helpers/client';
import { useApi } from '@/hooks/useApi';
import { mediaUrl } from '@/lib/format';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import { formatDuration } from './movementHistoryFormat';
import { sightingGallery } from './movementPreview';
import { PersonSnapshot, TrackedPersonPreview, snapshotValue } from './AnonymousPeople';

// gap: space between cards for the connector; footer: height of the text under each snapshot.
const ZOOM_LEVELS = [
  { label: 'Mini', width: 104, gap: 36, footer: 58, compact: true },
  { label: 'Compact', width: 130, gap: 36, footer: 58, compact: true },
  { label: 'Overview', width: 170, gap: 60, footer: 94 },
  { label: 'Standard', width: 207, gap: 60, footer: 94 },
  { label: 'Detail', width: 280, gap: 60, footer: 94 },
];
const DEFAULT_ZOOM = 2;
// Zoom is shown as card size relative to the default level.
const zoomPercent = level => Math.round(level.width / ZOOM_LEVELS[DEFAULT_ZOOM].width * 100);
const employeeColors = ['#0f8f83', '#ee9232', '#9147d6', '#2563a8', '#c0407a'];
const buttonClass = 'cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 shadow-xs hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-default disabled:opacity-45 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700';
const cameraKey = visit => visit.cameraId || visit.cameraName;
const cameraLabel = visit => visit.cameraName && visit.cameraName.toLowerCase() !== 'unknown'
  ? visit.cameraName
  : visit.cameraId ? `Camera …${String(visit.cameraId).slice(-4)}` : 'Camera unavailable';
const employeeKey = visit => String(visit.employeeId || visit.employeeName || 'unknown');
export { employeeKey as snapshotEmployeeKey };
const employeeLabel = visit => visit.employeeName || 'Unknown employee';
const initials = label => label.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

function EmployeeAvatar({ label, photos, className = '', onPreview }) {
  const [failed, setFailed] = useState([]);
  const photo = photos?.find(url => !failed.includes(url));

  const avatar = (
    <span aria-hidden="true" className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--employee-color)] text-[11px] font-bold text-white ${className}`}>
      {initials(label)}
      {photo && <img key={photo} src={photo} alt="" loading="lazy" referrerPolicy="no-referrer"
        className="absolute inset-0 size-full object-cover object-top" onError={() => setFailed(previous => [...previous, photo])} />}
    </span>
  );
  return photo && onPreview ? (
    <button type="button" aria-label={`Preview photo of ${label}`} title={`Preview photo of ${label}`}
      onClick={() => onPreview(photo)}
      className="relative shrink-0 cursor-pointer rounded-full hover:ring-2 hover:ring-teal-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600">
      {avatar}
    </button>
  ) : avatar;
}

function snapshotUrls(visit) {
  return [...new Set([visit.images?.frame, visit.images?.person, visit.images?.face]
    .filter(url => typeof url === 'string' && url.trim()).map(url => url.trim()))];
}

function JourneyCard({ visit, index, latest, viewed, previewed, color, compact, onPreview }) {
  const [failed, setFailed] = useState([]);
  const url = snapshotUrls(visit).find(src => !failed.includes(src));
  const camera = cameraLabel(visit);
  const seen = moment.parseZone(visit.start);
  const fullTime = seen.format('DD MMM YYYY, h:mm:ss A');
  const duration = formatDuration(visit.durationSec || 0, { showSeconds: true });
  const summary = `Camera: ${camera} · Seen at: ${fullTime} · Duration: ${duration}`;

  return (
    <article data-journey-card={index} data-visit-id={visit.visitId} aria-current={previewed || undefined}
      className={`group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-[box-shadow,translate] duration-150 hover:-translate-y-0.5 hover:shadow-md dark:border-slate-700 dark:bg-slate-900${viewed
        ? ' border-[#b026ff]! motion-safe:animate-[camera-journey-last-viewed_1.7s_ease-in-out_forwards] motion-reduce:shadow-[0_0_0_2px_#b026ff]'
        : previewed ? ' border-violet-600! ring-2 ring-violet-500 dark:border-violet-400!'
          : latest ? ' border-pink-500! dark:border-pink-500! motion-safe:animate-[camera-journey-last-seen_1.4s_ease-in-out_infinite] motion-reduce:shadow-[0_0_0_2px_#ec4899]' : ''}`}
      style={{ '--camera-color': color }}>
      {url && <button type="button" title={summary} className="absolute inset-0 z-10 cursor-[inherit] rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-600"
        onClick={event => onPreview(event, visit, url)} aria-label={`Preview snapshot from ${camera}`} />}
      <div className="relative grid aspect-[7/5] max-h-[var(--journey-image-height,10rem)] w-full shrink-0 place-items-center overflow-hidden bg-slate-100 dark:bg-slate-800">
        {url ? (
          <img src={url} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover"
            onError={() => setFailed(current => [...current, url])} />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-[10px] font-medium text-slate-400 dark:text-slate-500">
            <span className="flex flex-col items-center gap-0.5" aria-hidden="true">
              <span className="size-4 rounded-full bg-current" />
              <span className="h-3.5 w-8 rounded-t-full bg-current" />
            </span>
            {compact || 'No snapshot'}
          </div>
        )}
        <span className={`pointer-events-none absolute rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-white tabular-nums backdrop-blur-sm ${compact ? 'top-1 right-1' : 'top-2 right-2'}`}>#{index + 1}</span>
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-[var(--camera-color)]" />
      </div>
      <div className={`flex min-w-0 flex-1 flex-col gap-0.5 ${compact ? 'px-2 py-1.5' : 'px-3 py-2'}`}>
        <dl className={`grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-1.5 gap-y-0.5 ${compact ? 'text-[10px]' : 'text-[11px]'} leading-snug [&>dt]:font-semibold [&>dt]:text-blue-950 dark:[&>dt]:text-sky-200`}>
          <dt>Camera</dt>
          <dd className="flex min-w-0 items-center gap-1 font-semibold text-slate-900 dark:text-slate-100" title={camera}>
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--camera-color)]" />
            <span className="truncate">{camera}</span>
          </dd>
          <dt>Seen at</dt>
          <dd className="truncate tabular-nums text-slate-700 dark:text-slate-300" title={fullTime}>
            <time dateTime={visit.start}>{seen.format(compact ? 'h:mm A' : 'DD MMM, h:mm:ss A')}</time>
          </dd>
          <dt>Duration</dt>
          <dd className="truncate font-medium tabular-nums text-slate-700 dark:text-slate-300" title={duration}>{duration}</dd>
        </dl>
        {latest && !compact && <span className="mt-1 inline-flex items-center gap-1 self-start rounded-md bg-pink-50 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-pink-700 uppercase ring-1 ring-pink-200 dark:bg-pink-950 dark:text-pink-300 dark:ring-pink-800">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />Last seen</span>}
      </div>
    </article>
  );
}

function JourneyLink({ previous, visit, wraps, returnInset, singleColumn, compact, collapsed }) {
  const moved = cameraKey(previous) !== cameraKey(visit);
  const gap = Math.round((Date.parse(visit.start) - Date.parse(previous.end)) / 1000);
  const distance = Math.abs(gap);
  const days = Math.floor(distance / 86400);
  const elapsed = days ? `${days}d ${Math.floor(distance % 86400 / 3600)}h` : formatDuration(distance, { showSeconds: true });
  const tone = collapsed ? 'text-violet-600 dark:text-violet-300' : moved ? 'text-teal-700 dark:text-teal-300' : 'text-slate-500 dark:text-slate-400';
  return (
    <div className={`relative grid place-items-center ${tone} ${wraps ? 'col-span-full h-16' : 'h-full min-w-0'}`}>
      {wraps && singleColumn ? (
        <span className="absolute inset-y-0 left-1/2 border-l-2 border-dotted border-current" aria-hidden="true" />
      ) : wraps ? (
        <svg className="absolute top-0 h-full" style={{ left: returnInset, width: `calc(100% - 2 * ${returnInset})` }}
          viewBox="0 0 1000 64" preserveAspectRatio="none" aria-hidden="true">
          <path d="M1000 0 V32 H0 V55" fill="none" stroke="currentColor" strokeWidth="2"
            strokeDasharray="1 5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <svg className="absolute inset-x-0 top-1/2 h-2.5 w-full -translate-y-1/2" viewBox="0 0 64 10" preserveAspectRatio="none" aria-hidden="true">
          <path d="M5 5H56" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="1 4" strokeLinecap="round" />
          <circle cx="3" cy="5" r="2" fill="white" stroke="currentColor" />
          <path d="M56 1V9L63 5Z" fill="currentColor" />
        </svg>
      )}
      {wraps && <span aria-hidden="true" className="absolute bottom-0 h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-current" style={{ left: returnInset, transform: 'translateX(-50%)' }} />}
      {collapsed || (compact && !wraps) || <div className={`pointer-events-none relative flex items-center gap-1.5 ${wraps ? 'rounded-full bg-white px-2 dark:bg-slate-950' : 'h-full w-full flex-col justify-center gap-3.5'}`}>
        <span className={`rounded-full border bg-white px-1.5 text-[9px] leading-tight font-semibold whitespace-nowrap dark:bg-slate-900 ${moved ? 'border-teal-200 dark:border-teal-700' : 'border-slate-200 dark:border-slate-700'}`}>{moved ? '● Moved' : 'Same cam'}</span>
        {Number.isFinite(gap) && <span className="text-[9px] leading-tight whitespace-nowrap tabular-nums" title={`${gap < 0 ? 'Overlap' : 'Gap'} ${formatDuration(distance, { showSeconds: true })}`}>{gap < 0 ? '−' : '+'}{elapsed}</span>}
      </div>}
    </div>
  );
}

export default function CameraJourney({ visits, cameraColor, personName, personId, sidebar, statusMessage, initialEmployeeKey, profilePreviewOpen }) {
  const [employee, setEmployee] = useState(() => initialEmployeeKey || (visits.length ? employeeKey(visits[0]) : ''));
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [size, setSize] = useState({ width: 760, height: 500 });
  const [fullscreen, setFullscreen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [preview, setPreview] = useState(null);
  const [employeePreview, setEmployeePreview] = useState(null);
  // The snapshot the user was on when they closed the preview; its card blinks so they can see where they left off.
  const [lastViewed, setLastViewed] = useState(null);
  const [viewedPulse, setViewedPulse] = useState(0);
  const viewedTimer = useRef(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);
  const suppressClick = useRef(false);
  const stage = useRef(null);
  const viewport = useRef(null);
  const previewTrigger = useRef(null);
  const employees = [...new Map(visits.map(visit => [employeeKey(visit), employeeLabel(visit)]))];
  const employeePhotos = new Map();
  if (!sidebar) {
    for (const visit of visits) {
      const id = employeeKey(visit);
      const photos = employeePhotos.get(id) || { profiles: new Set(), faces: new Set(), people: new Set() };
      const profile = mediaUrl(visit.employeeProfilePhoto);
      if (profile) photos.profiles.add(profile);
      if (visit.images?.face) photos.faces.add(visit.images.face);
      if (visit.images?.person) photos.people.add(visit.images.person);
      employeePhotos.set(id, photos);
    }
  }
  const photosFor = id => {
    const photos = employeePhotos.get(id);
    return photos && [...new Set([...photos.profiles, ...photos.faces, ...photos.people])];
  };
  const [query, setQuery] = useState('');
  const sightingCounts = visits.reduce((counts, visit) => counts.set(employeeKey(visit), (counts.get(employeeKey(visit)) || 0) + 1), new Map());
  const shownEmployees = employees.map((entry, index) => [...entry, employeeColors[index % employeeColors.length]])
    .filter(([, label]) => label.toLowerCase().includes(query.trim().toLowerCase()));
  // One employee is always shown; fall back to the first if the chosen one is not in the data.
  const selected = employees.find(([id]) => id === employee) || employees[0];
  const sightings = selected ? visits.filter(visit => employeeKey(visit) === selected[0]) : [];
  const level = ZOOM_LEVELS[zoom];
  const { gap, footer } = level;
  // Fit as many cards of the zoom level's size as the row allows, then stretch them to use the full width.
  const columns = Math.max(1, Math.floor((size.width + gap) / (level.width + gap)));
  const cardWidth = (size.width - (columns - 1) * gap) / columns;
  const idealImageHeight = Math.min(240, Math.ceil(cardWidth * 5 / 7));
  // Fill the panel height: shrink snapshots (down to 60%) to fit more rows, but use only the rows the cards need.
  const minImageHeight = Math.max(48, Math.round(idealImageHeight * 0.6));
  const rowsThatFit = Math.max(1, Math.floor((size.height + 64) / (minImageHeight + footer + 64)));
  const rows = Math.min(rowsThatFit, Math.max(1, Math.ceil(sightings.length / columns)));
  const imageHeight = Math.max(32, Math.min(idealImageHeight, Math.floor((size.height - (rows - 1) * 64) / rows) - footer));
  const capacity = rows * columns;
  // Only fold when the sightings truly do not fit: first cards, a "+N" marker, then the last sighting.
  const folded = !showAll && sightings.length > capacity && capacity > 1;
  const hiddenCount = folded ? sightings.length - capacity : 0;
  const slots = folded
    ? [...sightings.slice(0, capacity - 1).map((visit, index) => ({ visit, index })), { visit: sightings[sightings.length - 1], index: sightings.length - 1 }]
    : sightings.map((visit, index) => ({ visit, index }));
  const toggleShowAll = value => { setShowAll(value); viewport.current?.scrollTo({ top: 0, left: 0 }); };
  const foldMarker = (
    <button type="button" onClick={() => toggleShowAll(true)} aria-label={`See ${hiddenCount} more sightings`} title={`See ${hiddenCount} more`}
      className="relative z-10 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full border border-dashed border-violet-500 bg-violet-100 text-xs font-bold tabular-nums text-violet-800 shadow-sm hover:bg-violet-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-200 dark:hover:bg-violet-900">
      +{hiddenCount}
    </button>
  );
  const track = 'minmax(0, 1fr)';
  const gridColumns = Array.from({ length: columns }, () => track).join(` ${gap}px `);
  const returnInset = `calc((100% - ${(columns - 1) * gap}px) / ${columns * 2})`;
  const resetPan = () => viewport.current?.scrollTo({ top: 0, left: 0 });
  const startDrag = event => {
    if (event.button !== 0 || !slots.length) return;
    const element = viewport.current;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, moved: false };
  };
  const moveDrag = event => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      current.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    viewport.current.scrollTo({ left: current.left - dx, top: current.top - dy });
  };
  const endDrag = event => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    if (!current.moved) return;
    setDragging(false);
    // A drag that ends over a card must not open its preview.
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
  };
  const blockClickAfterDrag = event => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  useEffect(() => () => clearTimeout(viewedTimer.current), []);

  useLayoutEffect(() => {
    viewport.current?.scrollTo({ top: 0, left: 0 });
  }, [personId]);

  // Escape leaves full view, unless the snapshot preview is open (it handles Escape itself).
  useEffect(() => {
    if (!fullscreen || preview || employeePreview || profilePreviewOpen) return undefined;
    const onKey = event => { if (event.key === 'Escape') setFullscreen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullscreen, preview, employeePreview, profilePreviewOpen]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !stage.current) return undefined;
    const measure = () => {
      const width = stage.current.clientWidth;
      const height = Math.max(0, element.clientHeight - 32);
      setSize(current => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const selectEmployee = id => {
    setEmployee(id);
    setShowAll(false);
    setLastViewed(null);
    resetPan();
  };
  const changeZoom = offset => {
    setZoom(current => Math.min(ZOOM_LEVELS.length - 1, Math.max(0, current + offset)));
    resetPan();
  };
  const openPreview = (event, visit, url) => {
    const items = sightingGallery(sightings, snapshotUrls);
    const index = items.findIndex(item => item.visit === visit && item.url === url);
    previewTrigger.current = event.currentTarget;
    setPreview({ items, index });
  };
  const movePreview = offset => setPreview(current => {
    const index = current.index + offset;
    return current.items[index] ? { ...current, index } : current;
  });
  const openEmployeePreview = (id, label, url) => {
    const personVisits = visits.filter(visit => employeeKey(visit) === id);
    const items = [{ url }, ...sightingGallery(personVisits, snapshotUrls).filter(item => item.url !== url)];
    setEmployeePreview({ label, items, index: 0 });
  };
  const moveEmployeePreview = offset => setEmployeePreview(current => {
    if (!current) return current;
    const index = current.index + offset;
    return current.items[index] ? { ...current, index } : current;
  });
  const currentPreview = preview?.items[preview.index];
  const previewVisitId = currentPreview?.visit.visitId;
  const previewCardVisible = slots.some(({ visit }) => visit.visitId === previewVisitId);

  useLayoutEffect(() => {
    if (previewVisitId == null) return;
    if (folded && !previewCardVisible) {
      setShowAll(true);
      return;
    }
    const panel = viewport.current;
    const card = [...(stage.current?.querySelectorAll('[data-visit-id]') || [])]
      .find(element => element.dataset.visitId === String(previewVisitId));
    if (!panel || !card) return;

    const frame = panel.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    if (bounds.top < frame.top + 8) panel.scrollTop += bounds.top - frame.top - 8;
    else if (bounds.bottom > frame.bottom - 8) panel.scrollTop += bounds.bottom - frame.bottom + 8;
  }, [previewVisitId, previewCardVisible, folded]);

  const closePreview = () => {
    const id = currentPreview?.visit.visitId;
    setLastViewed(id ?? null);
    // Remounting the card restarts the two-blink flash used on the log pages.
    setViewedPulse(pulse => pulse + 1);
    // Blink twice, then drop the mark so later re-renders do not replay it.
    clearTimeout(viewedTimer.current);
    viewedTimer.current = setTimeout(() => setLastViewed(null), 1800);
    setPreview(null);
    // Return to the card that was last shown in the preview, falling back to the one that opened it.
    requestAnimationFrame(() => {
      const card = id != null && [...(stage.current?.querySelectorAll('[data-visit-id]') || [])].find(element => element.dataset.visitId === String(id));
      const target = card?.querySelector('button') || previewTrigger.current;
      target?.focus({ preventScroll: true });
      (card || target)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  return (
    <section className={`grid min-w-0 max-w-full grid-cols-1 items-start gap-4 ${railCollapsed ? 'xl:grid-cols-[3.75rem_minmax(0,1fr)]' : 'xl:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]'} ${fullscreen
      ? 'fixed inset-0 z-[150] w-auto overflow-auto bg-slate-50 p-4 dark:bg-slate-950'
      : 'mb-4 w-full'}`} aria-label="Camera journey">
      <aside className="w-full min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        {!sidebar && railCollapsed ? (
          <div className="flex flex-col items-center gap-1.5 p-2">
            <button type="button" onClick={() => setRailCollapsed(false)} aria-label="Expand employees panel" title="Expand employees panel"
              className="grid size-9 cursor-pointer place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600 dark:text-slate-300 dark:hover:bg-slate-800">
              <PanelLeftOpen size={18} aria-hidden="true" />
            </button>
            <span aria-hidden="true" className="h-px w-8 bg-slate-200 dark:bg-slate-700" />
            <div className="flex max-h-[min(16rem,42dvh)] w-full flex-col items-center gap-1.5 overflow-y-auto overscroll-y-contain py-1 [scrollbar-width:thin] [scrollbar-color:#94a3b8_transparent] dark:[scrollbar-color:#64748b_transparent]" role="group" aria-label="Filter by employee">
              {employees.map(([id, label], index) => (
                <button key={id} type="button" aria-pressed={selected?.[0] === id} onClick={() => selectEmployee(id)} title={label} aria-label={label}
                  style={{ '--employee-color': employeeColors[index % employeeColors.length] }}
                  className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-[var(--employee-color)] text-[11px] font-bold text-white opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-[var(--employee-color)] aria-pressed:ring-offset-2 dark:ring-offset-slate-900">
                  <EmployeeAvatar label={label} photos={photosFor(id)} className="size-full" />
                </button>
              ))}
            </div>
          </div>
        ) : sidebar || <>
          <div className="border-b border-slate-200 bg-linear-to-br from-teal-50 to-white px-4 pt-3.5 pb-3 dark:border-slate-700 dark:from-teal-950/60 dark:to-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                Employees
                <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-semibold text-teal-800 tabular-nums dark:bg-teal-900 dark:text-teal-200">{employees.length}</span>
              </h3>
              <button type="button" onClick={() => setRailCollapsed(true)} aria-label="Collapse employees panel" title="Collapse employees panel"
                className="hidden size-7 cursor-pointer place-items-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-600 xl:grid dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100">
                <PanelLeftClose size={16} aria-hidden="true" />
              </button>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Pick a person to follow their journey</p>
            {employees.length > 0 && (
              <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search employees" aria-label="Search employees"
                className="mt-2.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100" />
            )}
          </div>
          <div className="flex max-h-[min(16rem,42dvh)] flex-col gap-1 overflow-y-auto overscroll-y-contain p-2 [scrollbar-width:thin] [scrollbar-color:#94a3b8_transparent] dark:[scrollbar-color:#64748b_transparent]" role="group" aria-label="Filter by employee">
            {shownEmployees.map(([id, label, color]) => (
              <div key={id} data-selected={selected?.[0] === id} style={{ '--employee-color': color }}
                className="flex w-full min-w-0 shrink-0 items-center gap-2.5 rounded-xl px-2.5 transition-colors hover:bg-slate-50 data-[selected=true]:bg-[color-mix(in_srgb,var(--employee-color)_12%,white)] data-[selected=true]:ring-1 data-[selected=true]:ring-[color-mix(in_srgb,var(--employee-color)_45%,white)] dark:hover:bg-slate-800 dark:data-[selected=true]:bg-[color-mix(in_srgb,var(--employee-color)_22%,#0f172a)] dark:data-[selected=true]:ring-[color-mix(in_srgb,var(--employee-color)_55%,#0f172a)]">
                <EmployeeAvatar label={label} photos={photosFor(id)} className="size-8"
                  onPreview={url => openEmployeePreview(id, label, url)} />
                <button type="button" aria-pressed={selected?.[0] === id} onClick={() => selectEmployee(id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg py-2 text-left focus-visible:outline-2 focus-visible:outline-teal-600">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100" title={label}>{label}</span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">{sightingCounts.get(id)} {sightingCounts.get(id) === 1 ? 'sighting' : 'sightings'}</span>
                </span>
                {selected?.[0] === id && <span aria-hidden="true" className="text-sm font-bold text-[var(--employee-color)]">✓</span>}
                </button>
              </div>
            ))}
            {!shownEmployees.length && <p className="px-2.5 py-3 text-center text-xs text-slate-500 dark:text-slate-400">No employees match “{query}”</p>}
          </div>
        </>}
      </aside>

      <div className={`flex ${fullscreen ? 'h-[calc(100dvh-2rem)]' : 'h-[min(44rem,calc(100dvh-16rem))]'} w-full min-h-72 min-w-0 max-w-full flex-col overflow-clip rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950`}>
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-linear-to-r from-teal-100 via-violet-100 to-pink-100 px-4 py-3.5 dark:border-slate-700 dark:from-teal-950 dark:via-violet-950 dark:to-fuchsia-950">
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="text-base font-bold text-slate-900 sm:text-lg dark:text-slate-100">{personName || selected?.[1] || 'Employee'} · Camera journey</h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {sightings.length} {sightings.length === 1 ? 'sighting' : 'sightings'}
              {sightings.length > 0 && <span className="ml-2 text-slate-500 dark:text-slate-400">· Scroll or drag to move</span>}
            </p>
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            {folded && (
              <button type="button" onClick={() => toggleShowAll(true)} className={buttonClass}>See more <span className="text-slate-500 tabular-nums dark:text-slate-400">(+{hiddenCount})</span></button>
            )}
            {showAll && sightings.length > capacity && (
              <button type="button" onClick={() => toggleShowAll(false)} className={buttonClass}>View less</button>
            )}
            <button type="button" onClick={() => setFullscreen(value => !value)} aria-pressed={fullscreen}
              aria-label={fullscreen ? 'Exit full view' : 'Open full view'} title={fullscreen ? 'Exit full view (Esc)' : 'Open full view'}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white/90 px-3 text-xs font-semibold text-slate-700 shadow-sm backdrop-blur hover:bg-teal-50 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-600 dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-teal-950 dark:hover:text-teal-200">
              {fullscreen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
              {fullscreen ? 'Exit full view' : 'Full view'}
            </button>
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white/90 p-1 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-slate-900/90" role="group" aria-label="Zoom">
              {[-1, 1].map(step => {
                const target = ZOOM_LEVELS[zoom + step];
                const change = target ? zoomPercent(target) - zoomPercent(level) : 0;
                const Icon = step < 0 ? ZoomOut : ZoomIn;
                const button = (
                  <button key={step} type="button" onClick={() => changeZoom(step)} disabled={!sightings.length || !target}
                    aria-label={target ? `${step < 0 ? 'Zoom out' : 'Zoom in'} to ${zoomPercent(target)}%` : step < 0 ? 'Zoom out' : 'Zoom in'}
                    title={target ? `${target.label} · ${change > 0 ? '+' : '−'}${Math.abs(change)}%` : undefined}
                    className="group/zoom inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-teal-50 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-600 disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-slate-700 dark:text-slate-200 dark:hover:bg-teal-950 dark:hover:text-teal-200">
                    <Icon size={16} aria-hidden="true" />
                    {target && <span className="text-[10px] text-slate-500 tabular-nums group-hover/zoom:text-current dark:text-slate-400">{change > 0 ? '+' : '−'}{Math.abs(change)}%</span>}
                  </button>
                );
                return step < 0 ? [button, (
                  <span key="level" className="mx-1 flex min-w-24 flex-col items-center border-x border-slate-200 px-3 leading-tight dark:border-slate-700" aria-live="polite">
                    <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Card size</span>
                    <span className="text-sm font-bold whitespace-nowrap text-slate-900 tabular-nums dark:text-slate-100">
                      {zoomPercent(level)}%<span className="ml-1 text-xs font-medium text-slate-600 dark:text-slate-300">· {level.label}</span>
                    </span>
                  </span>
                )] : button;
              })}
            </div>
          </div>
        </header>
        <div ref={viewport} role="region" aria-label="Camera journey"
          onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onClickCapture={blockClickAfterDrag}
          className={`min-h-0 min-w-0 flex-1 touch-none overflow-auto overscroll-contain bg-local select-none [scrollbar-color:#94a3b8_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin] dark:[scrollbar-color:#475569_transparent] ${dragging ? 'cursor-grabbing' : 'cursor-grab'} bg-[radial-gradient(circle_at_center,#cbd5e1_0.75px,transparent_0.9px)] bg-size-[16px_16px] px-4 py-3 sm:px-8 sm:py-4 xl:px-12 dark:bg-[radial-gradient(circle_at_center,#334155_0.75px,transparent_0.9px)]`}>
          {statusMessage && <p role="status" className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">{statusMessage}</p>}
          <ol ref={stage} className="grid w-full min-w-0 justify-center"
            style={{ gridTemplateColumns: gridColumns, '--journey-image-height': `${imageHeight}px` }} aria-label="Camera sightings in chronological order">
            {slots.map(({ visit, index }, position) => {
              const previous = slots[position - 1]?.visit;
              const wraps = position % columns === 0 && position > 0;
              return (
                <li key={visit.visitId} className="contents">
                  {previous && <JourneyLink previous={previous} visit={visit} wraps={wraps} returnInset={returnInset}
                    singleColumn={columns === 1} compact={level.compact} collapsed={folded && position === slots.length - 1 ? foldMarker : null} />}
                  <JourneyCard key={visit.visitId === lastViewed ? `viewed-${viewedPulse}` : 'card'} visit={visit} index={index} latest={index === sightings.length - 1} viewed={visit.visitId === lastViewed} previewed={visit.visitId === previewVisitId} color={cameraColor(visit)}
                    compact={level.compact} onPreview={openPreview} />
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {currentPreview && createPortal(
        <ImagePreviewModal previewImage={currentPreview.url} allowZoomOut={false}
          imageAlt={`Snapshot from ${cameraLabel(currentPreview.visit)}`} position={preview.index + 1} total={preview.items.length}
          hasPrevious={preview.index > 0} hasNext={preview.index < preview.items.length - 1}
          onPrevious={() => movePreview(-1)} onNext={() => movePreview(1)}
          onClose={closePreview} />,
        document.body,
      )}
      {employeePreview && createPortal(
        <ImagePreviewModal previewImage={employeePreview.items[employeePreview.index].url} allowZoomOut={false}
          imageAlt={`Photo of ${employeePreview.label}`} onClose={() => setEmployeePreview(null)}
          hasPrevious={employeePreview.index > 0} hasNext={employeePreview.index < employeePreview.items.length - 1}
          onPrevious={() => moveEmployeePreview(-1)} onNext={() => moveEmployeePreview(1)}
          position={employeePreview.index + 1} total={employeePreview.items.length} />,
        document.body,
      )}
    </section>
  );
}

export function AnonymousCameraJourney({ startDate, endDate, palette, initialPerson }) {
  const [page, setPage] = useState(0);
  const [personId, setPersonId] = useState(initialPerson?.personId || '');
  const [profilePreview, setProfilePreview] = useState(null);
  const limit = 50;
  const list = useApi(async () => {
    const skip = page * limit;
    const result = unwrap(await api.get('/movement/people', { params: { startDate, date: endDate, skip, limit } }));
    const previous = page > 0 ? list.data?.people || [] : [];
    const peopleById = new Map([...previous, ...(result.people || [])].map(entry => [entry.personId, entry]));
    return { ...result, people: [...peopleById.values()], page };
  }, [startDate, endDate, page]);
  const loadedPeople = list.data?.people || [];
  const people = initialPerson && !loadedPeople.some(entry => entry.personId === initialPerson.personId)
    ? [initialPerson, ...loadedPeople]
    : loadedPeople;
  const loadMorePeople = event => {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight <= 48 && !list.loading && !list.error &&
      list.data?.page === page && (page + 1) * limit < list.data.total) {
      setPage(page + 1);
    }
  };
  const person = people.find(entry => entry.personId === personId) || people[0];
  const detail = useApi(async () => unwrap(await api.get(`/movement/people/${encodeURIComponent(person.personId)}`, {
    params: { date: person.trackingDate || person.personId.slice(0, 10) },
  })), [person?.personId, person?.trackingDate], { enabled: Boolean(person) });
  const visits = person && detail.data?.personId === person.personId && !detail.error ? (detail.data.visits || []).map(visit => ({
    ...visit,
    images: {
      frame: mediaUrl(visit.frameUrl || visit.images?.frame || visit.snapshotUrl),
      person: mediaUrl(visit.images?.person || visit.snapshotUrl),
      face: mediaUrl(visit.images?.face),
    },
  })) : [];
  const colors = new Map([...new Set(visits.map(cameraKey))].map((key, index) => [key, palette[index % palette.length]]));
  const error = (page === 0 && list.error) || detail.error;
  let message = '';
  if (error) {
    message = error.response?.status === 403
      ? 'You don’t have permission to view this movement history.'
      : 'Could not load the camera journey.';
  } else if ((page === 0 && list.loading) || (person && (detail.loading || detail.data?.personId !== person.personId))) {
    message = 'Loading camera journey…';
  } else if (!visits.length) {
    message = 'No movement was recorded for this selection.';
  }

  return (
    <>
    <CameraJourney personId={person?.personId} visits={visits} personName={person?.personLabel || person?.personId || 'Tracked people'} statusMessage={message}
      profilePreviewOpen={Boolean(profilePreview)}
      cameraColor={visit => colors.get(cameraKey(visit)) || palette[0]}
      sidebar={
        <>
          <div className="flex items-center gap-2.5 border-b border-slate-200 bg-linear-to-br from-teal-50 to-white px-3.5 py-3 dark:border-slate-700 dark:from-teal-950/60 dark:to-slate-900">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200">
              <UserRound size={16} aria-hidden="true" />
            </span>
            <h3 className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              Tracked people
              {list.data && <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-800 tabular-nums dark:bg-teal-900 dark:text-teal-200">{list.data.total}</span>}
            </h3>
          </div>
          <div className="space-y-2.5 p-3.5">
          {people.length ? (
            <ul aria-label="Tracked people" onScroll={loadMorePeople} className="max-h-[min(24rem,42dvh)] space-y-1 overflow-y-auto overscroll-y-contain p-0.5 [scrollbar-width:thin]">
              {people.map(entry => {
                const label = entry.personLabel || entry.personId;
                return (
                  <li key={entry.personId} data-selected={person?.personId === entry.personId}
                    className="flex min-w-0 items-center gap-1 rounded-xl border border-transparent p-1.5 hover:bg-slate-50 data-[selected=true]:border-teal-300 data-[selected=true]:bg-teal-50 dark:hover:bg-slate-800 dark:data-[selected=true]:border-teal-700 dark:data-[selected=true]:bg-teal-950">
                    <PersonSnapshot url={snapshotValue(entry)} fallbackLabel={label} label={`Preview photo of ${label}`}
                      onPreview={url => setProfilePreview({ url, label, personId: entry.personId })} />
                    <button type="button" aria-pressed={person?.personId === entry.personId} onClick={() => setPersonId(entry.personId)}
                      className="min-h-11 min-w-0 flex-1 cursor-pointer truncate rounded-lg px-1 text-left text-xs font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-600 dark:text-slate-100"
                      title={label}>
                      {label}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-xs font-medium text-slate-700 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-200">
              {list.loading ? 'Loading tracked people…' : list.error ? 'Tracked people unavailable' : 'No tracked people for these dates'}
            </div>
          )}
          {page > 0 && list.loading && (
            <p role="status" className="px-1 text-xs text-slate-600 dark:text-slate-300">Loading more people…</p>
          )}
          {(list.error || detail.error) && (
            <button type="button" className={buttonClass} onClick={() => list.error ? list.refetch() : detail.refetch()}>Retry</button>
          )}
          </div>
        </>
      } />
    {profilePreview && <TrackedPersonPreview key={profilePreview.personId} {...profilePreview} onClose={() => setProfilePreview(null)} />}
    </>
  );
}
