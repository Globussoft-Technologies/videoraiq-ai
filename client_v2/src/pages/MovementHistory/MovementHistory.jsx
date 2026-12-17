import React, { useCallback, useEffect, useRef, useState } from 'react';
import moment from 'moment-timezone';
import { useSearchParams } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Clock3, Download, EyeOff, ShieldCheck, Users, Filter, Loader2, RefreshCw, ScanFace, Search, SearchX, UserRound, Video, X } from 'lucide-react';
import api, { unwrap } from '@/helpers/client';
import { getEveryChannel } from '@/helpers/monitoring';
import { getAuthorizedUsers } from '@/api/administer';
import { useTimezone } from '@/context/TimezoneContext';
import PresetDateRangePicker from '@/components/PresetDateRangePicker';
import { mediaUrl } from '@/lib/format';
import PaginationBar from '@/pages/DetectedUsers/components/PaginationBar';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import MultiSelect from '@/pages/AttendanceLogs/components/MultiSelect';
import { Popover, PopoverTrigger, PopoverContent } from '@/pages/AttendanceLogs/components/Popover';
import { ANONYMOUS_TRACKING, FACE_TRACKING, PERSON_INTELLIGENCE, TRACKING_MODES } from '@/lib/personMovement';
import { formatDuration } from './movementHistoryFormat';
import CameraJourney, { AnonymousCameraJourney, snapshotEmployeeKey } from './CameraJourney';
import PersonIntelligenceSearch from './PersonIntelligenceSearch';
import './movementHistory.css';
import AnonymousPeople, { PersonVisits } from './AnonymousPeople';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import { useTheme } from '@/theme/ThemeContext';
import { toast } from 'sonner';

/**
 * Movement History (Person Movement Tracking). Reads visits the AI already
 * recorded: GET /movement?date&tz, optionally filtered by userId. Selecting an employee does not start
 * tracking. Times come back formatted in the site time zone, so they are shown
 * as-is (parseZone), never re-converted.
 */
const MOVEMENT_REQUEST_TIMEOUT_MS = 20000;
const RETENTION_DAYS = 90; // server keeps visits this long (movement.model.js)
const DEFAULT_PAGE_SIZE = 12;

async function fetchEmployeePage({ skip, limit, userId, startDate, endDate, timezone, search, nvrIds, cameraIds, signal }) {
  return unwrap(await api.get('/movement', {
    // Repeat array keys so the v2 query parser passes arrays directly to Joi.
    paramsSerializer: { indexes: null },
    params: {
      groupBy: 'employee', skip, limit, userId, startDate, date: endDate, tz: timezone,
      search: search || undefined, searchBy: search ? 'identity' : undefined, nvrIds, cameraIds,
    },
    signal,
    timeout: MOVEMENT_REQUEST_TIMEOUT_MS,
  }));
}

const knownCameraName = value => {
  const name = String(value ?? '').trim();
  return /^(?:unknown|camera unavailable|(?:camera )?[a-f0-9]{24})$/i.test(name) ? '' : name;
};

async function resolveCameraNames(days) {
  const names = new Map();
  const missing = new Set();
  for (const day of days) {
    for (const camera of [...(day.visits || []), ...(day.timePerCamera || [])]) {
      const name = knownCameraName(camera.cameraName);
      if (name) names.set(camera.cameraId, name);
      else if (camera.cameraId) missing.add(camera.cameraId);
    }
  }
  const unresolved = [...missing].filter(id => !names.has(id));
  for (let offset = 0; offset < unresolved.length; offset += 50) {
    try {
      const channels = await getEveryChannel({ camera: unresolved.slice(offset, offset + 50) });
      for (const channel of channels) {
        const name = knownCameraName(channel.customName) || knownCameraName(channel.name);
        if (name) names.set(String(channel._id), name);
      }
    } catch {
      // Movement history remains available if the inventory request fails.
    }
  }
  const withName = camera => ({
    ...camera,
    cameraName: knownCameraName(camera.cameraName) || names.get(camera.cameraId) || 'unknown',
  });
  return days.map(day => ({
    ...day,
    visits: (day.visits || []).map(withName),
    timePerCamera: (day.timePerCamera || []).map(withName),
    currentLocation: day.currentLocation && withName(day.currentLocation),
  }));
}

function mergeMovementDays(days) {
  const visits = new Map();
  const cameras = new Map();
  for (const day of days) {
    for (const visit of day.visits || []) {
      const earlier = visits.get(visit.visitId);
      visits.set(visit.visitId, earlier ? {
        ...earlier,
        end: visit.end,
        durationSec: earlier.durationSec + visit.durationSec,
        clippedEnd: visit.clippedEnd,
        status: visit.status,
      } : visit);
    }
    for (const camera of day.timePerCamera || []) {
      const totalSec = (cameras.get(camera.cameraId)?.totalSec ?? 0) + camera.totalSec;
      cameras.set(camera.cameraId, { ...camera, totalSec });
    }
  }
  return {
    ...days.at(-1),
    visits: [...visits.values()],
    timePerCamera: [...cameras.values()].sort((a, b) => b.totalSec - a.totalSec),
    totalTrackedSec: days.reduce((sum, day) => sum + (day.totalTrackedSec ?? 0), 0),
  };
}

const CAMERA_JOURNEY_VIEWS = [
  { id: 'classic', label: 'Classic journey', light: ['#4f8cff', '#14c28f', '#ff9a3d'], dark: ['#38bdf8', '#10b981', '#f59e0b'] },
  { id: 'snapshots', label: 'Camera journey', light: ['#0f8f83', '#ee9232', '#9147d6', '#2563a8', '#c0407a'], dark: ['#32d6c9', '#fbbf24', '#b198ff', '#60a5fa', '#f472b6'] },
];
const HISTORY_TRACKING_MODES = [...TRACKING_MODES, { value: PERSON_INTELLIGENCE, label: 'Person Intelligence' }];
const sightingColumns = 'px-3 sm:px-4 lg:grid-cols-[56px_minmax(0,1.5fr)_minmax(0,1fr)_76px] lg:gap-4';
const surface = 'border border-[#e4dcfa] bg-white/80 shadow-[0_10px_30px_-14px_#5a32c859] dark:border-[#263653] dark:bg-[#111c35] dark:shadow-[0_10px_30px_-14px_#000]';
const pill = 'inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-full border px-4 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500';

export { formatDuration } from './movementHistoryFormat';
const employeeName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.userName || 'Unnamed';
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

function CameraJourneyDay({ day, transitions, children }) {
  const [page, setPage] = useState(0);
  const pageSize = 25;
  const lastPage = Math.ceil(transitions.length / pageSize) - 1;
  const current = Math.min(page, lastPage);
  const start = current * pageSize;
  return (
    <details className="rounded-md border border-violet-200 p-2 dark:border-violet-400/25">
      <summary className="cursor-pointer text-xs font-semibold">
        {moment(day, 'YYYY-MM-DD').format('DD MMM YYYY')} · {transitions.length} camera stops
      </summary>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {transitions.slice(start, start + pageSize).map(children)}
      </div>
      {lastPage > 0 && (
        <div className="mt-2 flex items-center gap-3 text-xs">
          <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="cursor-pointer rounded border border-[var(--bd)] px-2 py-1 disabled:opacity-40">Previous</button>
          <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, transitions.length)} of {transitions.length}</span>
          <button type="button" disabled={current === lastPage} onClick={() => setPage(current + 1)} className="cursor-pointer rounded border border-[var(--bd)] px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      )}
    </details>
  );
}

function EmployeePicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const close = (event) => ref.current && !ref.current.contains(event.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let stale = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const { users: found } = await getAuthorizedUsers({ search, limit: 50 });
        if (!stale) setUsers(found);
      } catch {
        if (!stale) setUsers([]);
      } finally {
        if (!stale) setLoading(false);
      }
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [open, search]);

  return (
    <div className="relative min-w-0" ref={ref}>
      <span id="movement-employee-label" className="sr-only">Employee</span>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-labelledby="movement-employee-label movement-employee-value"
          aria-expanded={open}
          className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-full border border-[#e4dcfa] bg-white/80 px-3 text-xs dark:border-[#263653] dark:bg-[#111c35]"
        >
          <UserRound size={15} aria-hidden="true" />
          <span id="movement-employee-value" className={`flex-1 truncate text-left ${value ? 'pr-7' : ''}`}>
            {value ? `${employeeName(value)}${value.emp_id ? ` (${value.emp_id})` : ''}` : 'Select an employee'}
          </span>
          <ChevronDown className={`w-4 h-4 text-[var(--tx3)] transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {value && (
          <button
            type="button"
            onClick={() => { onChange(null); setOpen(false); setSearch(''); }}
            aria-label="Clear selected employee"
            title="Clear selected employee"
            className="absolute right-8 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--tx3)] hover:text-[var(--tx)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)]"
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {open && (
        <div className="absolute left-0 z-50 mt-2 w-[min(19rem,calc(100vw-2rem))] rounded-2xl border border-violet-200 bg-white p-2 shadow-xl dark:border-[#323050] dark:bg-[#111c35]">
          <input
            autoFocus
            type="text"
            placeholder="Search by name or ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="mb-2 w-full rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-[var(--tx)] outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-violet-400/30 dark:bg-[#20183b]"
          />
          <div className="max-h-60 overflow-y-auto customscrollbar">
            {loading && <div className="px-3 py-2 text-xs text-[var(--tx3)]">Loading...</div>}
            {!loading && users.length === 0 && <div className="px-3 py-2 text-xs text-[var(--tx3)]">No employees found</div>}
            {!loading && users.map((user) => (
              <button
                type="button"
                key={user._id}
                aria-pressed={value?._id === user._id}
                onClick={() => { onChange(user); setOpen(false); }}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-left text-xs text-[var(--tx)] hover:bg-violet-50 aria-pressed:bg-violet-100 dark:hover:bg-violet-500/15 dark:aria-pressed:bg-violet-500/25"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-100 text-[10px] font-bold text-violet-700 dark:bg-violet-500/20 dark:text-violet-200" aria-hidden="true">{initials(employeeName(user))}</span>
                <span className="min-w-0 flex-1 break-words"><strong className="block">{employeeName(user)}</strong>{user.emp_id && <span className="block text-[var(--tx2)]">{user.emp_id}</span>}</span>
                {value?._id === user._id && <span className="text-[11px] font-semibold text-violet-700 dark:text-violet-200">Selected</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


function snapshotUrls(images, grid = false) {
  return [...new Set((grid
    ? [images?.frame, images?.person, images?.face]
    : [images?.face, images?.person, images?.frame]
  ).filter(url => typeof url === 'string' && url.trim()).map(url => url.trim()))];
}

function VisitSnapshot({ images, name, onPreview, grid = false }) {
  const urls = snapshotUrls(images, grid);
  return <SnapshotImage key={JSON.stringify(urls)} urls={urls} name={name} onPreview={onPreview} grid={grid} />;
}

function EmployeeAvatar({ name, urls, onPreview }) {
  const [index, setIndex] = useState(0);
  const url = urls[index];
  return (
    <button type="button" disabled={!url} aria-label={url ? `Preview photo for ${name}` : `No photo available for ${name}`} onClick={() => onPreview(url, name)} className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-gradient-to-br from-[#7c3aed] to-[#b45cf6] text-base font-extrabold text-white ring-1 ring-violet-200 enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 lg:size-[50px] dark:from-[#8b5cf6] dark:to-[#6d5df5] dark:ring-violet-400/30">
      <span aria-hidden="true">{initials(name)}</span>
      {url && <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" onError={() => setIndex(current => current === index ? current + 1 : current)} />}
    </button>
  );
}

function SnapshotImage({ urls, name, onPreview, grid }) {
  const [index, setIndex] = useState(0);
  const url = urls[index];
  const thumbnailClass = 'relative grid h-9 w-11 place-items-center overflow-hidden rounded-md bg-[var(--bg2)]';

  if (!url) {
    return grid ? (
      <div className="grid aspect-video place-content-center gap-2 bg-violet-100 text-center dark:bg-[#172442]">
        <Video size={26} aria-hidden="true" />
        <span>{urls.length ? 'Snapshot could not be loaded' : 'No snapshot was saved'}</span>
      </div>
    ) : <span className={thumbnailClass} title={urls.length ? 'Snapshot could not be loaded' : 'No snapshot was saved'}>{initials(name)}</span>;
  }

  return (
    <button type="button" className={`${grid ? 'relative grid aspect-video w-full place-items-center overflow-hidden' : thumbnailClass} cursor-pointer`} onClick={() => onPreview(url)} aria-label={`Preview capture for ${name}`}>
      <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer"
        className={grid ? undefined : 'absolute inset-0 size-full object-cover'}
        onError={() => setIndex(current => current === index ? current + 1 : current)} />
    </button>
  );
}


const Message = ({ children }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[var(--tx2)]">{children}</div>
);

export default function MovementHistory() {
  const { theme } = useTheme();
  const { timezone } = useTimezone();
  const [searchParams, setSearchParams] = useSearchParams();
  const personId = searchParams.get('personId') || '';
  const linkedDate = /^\d{4}-\d{2}-\d{2}-\d+$/.test(personId) && personId.slice(0, 10);
  const hasLinkedPerson = Boolean(linkedDate && moment(linkedDate, 'YYYY-MM-DD', true).isValid());
  const [selectedMode, setMode] = useState(FACE_TRACKING);
  const [journeyView, setJourneyView] = useState('classic');
  const [snapshotMode, setSnapshotMode] = useState(FACE_TRACKING);
  const [snapshotDateRange, setSnapshotDateRange] = useState(null);
  const [snapshotEmployee, setSnapshotEmployee] = useState(null);
  const [snapshotPerson, setSnapshotPerson] = useState(null);
  const snapshotTab = useRef(null);
  const snapshotJourney = journeyView === 'snapshots' && !hasLinkedPerson;
  const mode = hasLinkedPerson ? ANONYMOUS_TRACKING : snapshotJourney ? snapshotMode : selectedMode;
  const intelligence = mode === PERSON_INTELLIGENCE;
  const [photoMatch, setPhotoMatch] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const activeMatch = intelligence && photoMatch?.status === 'found' ? photoMatch : null;
  const photoSearchEmpty = intelligence && (photoMatch?.status === 'not_found' || photoMatch?.status === 'no_person_in_image');
  const clearLinkedPerson = () => {
    if (!hasLinkedPerson) return;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('personId');
      return next;
    });
  };
  const [employee, setEmployee] = useState(null);
  const [expandedEmployees, setExpandedEmployees] = useState(() => new Set());
  const [collapsedCameraEmployees, setCollapsedCameraEmployees] = useState(() => new Set());
  const [page, setPage] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [serverSearch, setServerSearch] = useState('');
  const [cameraFilter, setCameraFilter] = useState([]);
  const [nvrFilter, setNvrFilter] = useState([]);
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_PAGE_SIZE);
  const [dateRange, setDateRange] = useState(null);
  const [anonymousFilterReset, setAnonymousFilterReset] = useState(0);
  const [anonymousFiltersActive, setAnonymousFiltersActive] = useState(false);
  const [anonymousSummaryTarget, setAnonymousSummaryTarget] = useState(null);
  const [anonymousToolbarTarget, setAnonymousToolbarTarget] = useState(null);
  const [anonymousSearchTarget, setAnonymousSearchTarget] = useState(null);
  const [photoFeedbackTarget, setPhotoFeedbackTarget] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState({ status: 'idle' });
  const [preview, setPreview] = useState(null);
  const [lastViewed, setLastViewed] = useState(null);
  const lastViewedRow = useRef(null);
  useEffect(() => {
    if (lastViewed) lastViewedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [lastViewed]);
  const movementRequest = useRef(null);
  const cachedDays = useRef(null);
  const [autoRefreshPreference, setAutoRefresh] = useState(null);
  const [refreshInterval, setRefreshInterval] = useState(60);

  const anonymous = mode === ANONYMOUS_TRACKING;
  const serverPaged = !anonymous && !intelligence && !snapshotJourney;
  const displayTimezone = anonymous ? 'Asia/Kolkata' : timezone;
  const today = moment.tz(displayTimezone).format('YYYY-MM-DD');
  const activeDateRange = snapshotJourney ? snapshotDateRange : dateRange;
  const endDate = hasLinkedPerson ? linkedDate : activeDateRange?.end || today;
  const startDate = hasLinkedPerson ? linkedDate : activeDateRange?.start || today;
  const day = endDate;
  const isToday = endDate === today;
  const autoRefresh = autoRefreshPreference ?? (intelligence || isToday);
  const selectedId = intelligence ? activeMatch?.person.userId : anonymous || snapshotJourney ? null : employee?._id;
  const pageKey = serverPaged ? JSON.stringify([page, rowsPerPage, serverSearch, nvrFilter, cameraFilter]) : '';
  const resultKey = `${mode}:${selectedId || ''}:${startDate}:${endDate}:${displayTimezone}:${activeMatch?.person.matchedBy || ''}:${pageKey}`;
  const classicResultKey = `${intelligence}:${selectedMode}:${employee?._id || ''}:${dateRange?.start || ''}:${dateRange?.end || ''}:${timezone}:${personId}`;
  const [filterScope, setFilterScope] = useState(classicResultKey);
  useEffect(() => {
    if (filterScope === classicResultKey) return;
    setPage(0);
    setCameraFilter([]);
    setNvrFilter([]);
    setExpandedEmployees(new Set());
    setCollapsedCameraEmployees(new Set());
    setFilterScope(classicResultKey);
  }, [classicResultKey, filterScope]);

  useEffect(() => {
    if (!serverPaged || serverSearch === searchQuery.trim()) return undefined;
    const timer = setTimeout(() => {
      setServerSearch(searchQuery.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [serverPaged, serverSearch, searchQuery]);

  const getEmployeePage = useCallback((skip, limit, signal) => fetchEmployeePage({
    skip, limit, signal, userId: selectedId || undefined, startDate, endDate, timezone: displayTimezone,
    search: serverSearch, nvrIds: nvrFilter, cameraIds: cameraFilter,
  }), [selectedId, startDate, endDate, displayTimezone, serverSearch, nvrFilter, cameraFilter]);

  const load = useCallback(async ({ quiet = false, latestOnly = false } = {}) => {
    if (filterScope !== classicResultKey || anonymous || (quiet && movementRequest.current)) return;
    movementRequest.current?.abort();
    const request = new AbortController();
    movementRequest.current = request;
    if (!quiet) setResult({ status: 'loading', key: resultKey });
    try {
      if (intelligence) {
        const data = unwrap(await api.get('/person-intelligence', {
          params: {
            userId: selectedId || undefined, tz: displayTimezone,
            from: startDate, to: endDate,
          },
          signal: request.signal,
          timeout: MOVEMENT_REQUEST_TIMEOUT_MS,
        }));
        if (!request.signal.aborted) setResult({ status: 'ready', key: resultKey, data });
        return;
      }
      if (serverPaged) {
        const data = await getEmployeePage(page * rowsPerPage, rowsPerPage, request.signal);
        if (!request.signal.aborted) {
          const lastPage = Math.max(0, Math.ceil(data.pagination.totalCount / rowsPerPage) - 1);
          if (page > lastPage) setPage(lastPage);
          else setResult({ status: 'ready', key: resultKey, data });
        }
        return;
      }
      const reuseHistory = latestOnly && cachedDays.current?.key === resultKey;
      const days = reuseHistory ? cachedDays.current.days.slice(0, -1) : [];
      // Keep today's response separate so auto-refresh can reuse the historical range.
      const ranges = !reuseHistory && isToday && startDate < endDate
        ? [[startDate, moment(endDate).subtract(1, 'day').format('YYYY-MM-DD')], [endDate, endDate]]
        : [[reuseHistory ? endDate : startDate, endDate]];
      days.push(...await Promise.all(ranges.map(async ([rangeStart, date]) => unwrap(await api.get('/movement', {
        params: { userId: selectedId || undefined, startDate: rangeStart, date, tz: displayTimezone },
        signal: request.signal,
        timeout: MOVEMENT_REQUEST_TIMEOUT_MS,
      })))));
      if (request.signal.aborted) return;
      const namedDays = await resolveCameraNames(days);
      if (request.signal.aborted) return;
      cachedDays.current = { key: resultKey, days: namedDays };
      setResult({ status: 'ready', key: resultKey, data: mergeMovementDays(namedDays) });
    } catch (error) {
      if (request.signal.aborted) return;
      const denied = error?.response?.status === 403;
      if (quiet && !denied) return; // a failed background refresh keeps the last data on screen
      setResult({ status: denied ? 'denied' : 'error', key: resultKey });
    } finally {
      if (movementRequest.current === request) movementRequest.current = null;
      request.abort();
    }
  }, [anonymous, intelligence, activeMatch, selectedId, startDate, endDate, displayTimezone, resultKey, serverPaged, getEmployeePage, page, rowsPerPage, filterScope, classicResultKey, isToday]);

  useEffect(() => {
    load();
    return () => movementRequest.current?.abort();
  }, [load, refreshVersion]);
  useEffect(() => {
    if (anonymous || !autoRefresh || refreshInterval <= 0) return undefined;
    let stopped = false;
    let timer;
    const tick = async () => {
      if (serverPaged || intelligence || cachedDays.current?.key === resultKey) await load({ quiet: true, latestOnly: isToday });
      if (!stopped) timer = setTimeout(tick, refreshInterval * 1000);
    };
    timer = setTimeout(tick, refreshInterval * 1000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [anonymous, intelligence, isToday, autoRefresh, refreshInterval, load, resultKey, serverPaged]);

  const status = result.key === resultKey ? result.status : 'loading';
  const data = status === 'ready' ? result.data : null;
  const cameras = data?.timePerCamera || [];
  const matchedVisitIds = new Set(activeMatch?.visits.map(visit => visit.visitId));
  const allVisits = (data?.visits || []).filter(visit => activeMatch?.person.matchedBy !== 'appearance' || matchedVisitIds.has(visit.visitId));
  const matchedName = activeMatch && (allVisits[0]?.employeeName || activeMatch.person.personName);
  const [cameraSearch, setCameraSearch] = useState('');
  const employeeTotals = new Map();
  for (const visit of allVisits) {
    const key = visit.employeeId || selectedId || visit.employeeName || visit.visitId;
    const total = employeeTotals.get(key) || {
      name: visit.employeeName || data?.personName || employeeName(employee),
      duration: 0,
      sightings: 0,
    };
    total.duration += Number(visit.durationSec) || 0;
    total.sightings += 1;
    employeeTotals.set(key, total);
  }
  const busiestCamera = cameras.reduce((best, camera) => !best || camera.totalSec > best.totalSec ? camera : best, null);
  const topEmployee = serverPaged ? data?.topEmployee : [...employeeTotals.values()].reduce((best, person) => !best || person.duration > best.duration ? person : best, null);
  const cameraShare = busiestCamera && data.totalTrackedSec > 0 ? Math.round(busiestCamera.totalSec / data.totalTrackedSec * 100) : 0;
  const visibleCameras = cameras.filter(camera => (camera.cameraName || '').toLowerCase().includes(cameraSearch.trim().toLowerCase()));
  const nvrKey = visit => String(visit.nvrId ?? visit.nvrName ?? '');
  const filterOptions = serverPaged ? data?.cameraOptions || [] : allVisits;
  const nvrOptions = new Map(filterOptions.filter(visit => nvrKey(visit)).map(visit => [nvrKey(visit), visit.nvrName || nvrKey(visit)]));
  const byNvr = visit => !nvrFilter.length || nvrFilter.includes(nvrKey(visit));
  const nvrVisits = allVisits.filter(byNvr);
  const cameraOptions = new Map(filterOptions.filter(visit => byNvr(visit) && visit.cameraId != null)
    .map(visit => [String(visit.cameraId), visit.cameraName]));
  const activeFilterCount = nvrFilter.length + cameraFilter.length;
  const query = searchQuery.trim().toLocaleLowerCase();
  const searchTerms = query.split(/\s+/).filter(Boolean);
  const personName = visit => visit.employeeName || data?.personName || (intelligence ? visit.employeeId : employeeName(employee));
  const hasActiveFilters = hasLinkedPerson || startDate !== today || endDate !== today ||
    (anonymous ? anonymousFiltersActive : Boolean(query || employee || activeFilterCount));
  const localVisits = (activeMatch ? allVisits : nvrVisits).filter(visit => {
    if (activeMatch) return true;
    if (cameraFilter.length && !cameraFilter.includes(String(visit.cameraId))) return false;
    if (!searchTerms.length) return true;
    const identity = [personName(visit), visit.employeeId, selectedId].filter(Boolean).join(' ').toLocaleLowerCase();
    return searchTerms.every(term => identity.includes(term));
  });
  const visits = photoSearchEmpty ? [] : serverPaged ? allVisits : localVisits;
  const logStatus = photoSearchEmpty ? 'ready' : status;
  const isEmpty = !anonymous && logStatus === 'ready' && visits.length === 0;
  const groupedVisits = new Map();
  for (const visit of [...visits].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const key = visit.employeeId || selectedId || visit.employeeName || visit.visitId;
    if (!groupedVisits.has(key)) groupedVisits.set(key, []);
    groupedVisits.get(key).push(visit);
  }
  // Rank people by their latest sighting and keep the camera timeline chronological.
  const latestStart = sightings => Date.parse(sightings[sightings.length - 1].start) || 0;
  const firstVisits = [...groupedVisits]
    .sort(([, a], [, b]) => latestStart(b) - latestStart(a))
    .map(([employeeKey, sightings]) => ({ ...sightings[0], employeeKey }));
  const orderedVisits = serverPaged ? (data?.employeeIds || []).map(key => {
    const first = groupedVisits.get(key)?.[0];
    return first && { ...first, employeeKey: key };
  }).filter(Boolean) : firstVisits;
  const pageCount = Math.max(1, Math.ceil((serverPaged ? data?.pagination.totalCount ?? 0 : firstVisits.length) / rowsPerPage));
  const visiblePage = Math.min(page, pageCount - 1);
  const totalVisits = serverPaged ? data?.pagination.totalVisits ?? 0 : visits.length;
  const matchingPeople = serverPaged ? data?.pagination.totalCount ?? 0 : groupedVisits.size;
  const dateRangeLabel = startDate === endDate ? moment(startDate).format('DD MMM YYYY') : `${moment(startDate).format('DD MMM YYYY')} – ${moment(endDate).format('DD MMM YYYY')}`;
  const rangeLabel = activeMatch ? 'Photo search' : dateRangeLabel;
  const timePattern = startDate === endDate && !activeMatch ? 'h:mm:ss A' : 'DD MMM YYYY, h:mm:ss A';
  const exportLogs = async format => {
    setExporting(true);
    try {
      const headers = [intelligence ? 'Person' : 'Employee', 'NVR', 'Camera', 'Start', 'End', 'Duration', 'Snapshot'];
      let exportGroups = orderedVisits.map(first => groupedVisits.get(first.employeeKey));
      if (serverPaged) {
        exportGroups = [];
        for (let skip = 0; ; skip += 100) {
          const reportPage = await getEmployeePage(skip, 100);
          const groups = new Map(reportPage.employeeIds.map(id => [id, []]));
          for (const visit of reportPage.visits) groups.get(visit.employeeId).push(visit);
          exportGroups.push(...groups.values());
          if (!reportPage.pagination.hasMore) break;
        }
      }
      const exportVisits = exportGroups.flat();
      const links = exportVisits.map(visit => {
        for (const url of snapshotUrls(visit.images, true)) {
          try {
            const target = new URL(url, window.location.origin);
            if (target.protocol === 'https:' || target.protocol === 'http:') return target.href;
          } catch {
            continue;
          }
        }
        return null;
      });
      const rows = exportVisits.map((visit, index) => [
        visit.employeeName || data?.personName || employeeName(employee),
        visit.nvrName || '',
        visit.cameraName || '',
        moment.parseZone(visit.start).format('DD MMM YYYY, h:mm:ss A'),
        moment.parseZone(visit.end).format('DD MMM YYYY, h:mm:ss A'),
        formatDuration(visit.durationSec, { showSeconds: true }),
        links[index] ? 'View snapshot' : 'Unavailable',
      ]);
      const filename = `movement-history-${startDate}-to-${endDate}`;
      const subtitle = `${startDate} to ${endDate} | ${rows.length} sightings | ${displayTimezone}`;
      if (format === 'Excel') {
        const module = await import('xlsx-js-style');
        const XLSX = module.default || module;
        const workbook = XLSX.utils.book_new();
        const sheet = XLSX.utils.aoa_to_sheet([['Movement History'], [subtitle], headers, ...rows]);
        const snapshotColumn = headers.length - 1;
        sheet['!merges'] = [0, 1].map(row => ({ s: { r: row, c: 0 }, e: { r: row, c: snapshotColumn } }));
        sheet['!cols'] = [26, 14, 23, 29, 29, 13, 18].map(wch => ({ wch }));
        sheet['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 22 }];
        sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 2, c: 0 }, e: { r: rows.length + 2, c: snapshotColumn } }) };
        sheet.A1.s = { font: { bold: true, sz: 18, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '31205C' } }, alignment: { vertical: 'center' } };
        sheet.A2.s = { font: { color: { rgb: '513F76' } }, fill: { patternType: 'solid', fgColor: { rgb: 'F0EAFE' } }, alignment: { vertical: 'center' } };
        headers.forEach((_, c) => {
          sheet[XLSX.utils.encode_cell({ r: 2, c })].s = {
            font: { bold: true, color: { rgb: 'FFFFFF' } },
            fill: { patternType: 'solid', fgColor: { rgb: '5B38A6' } },
            alignment: { vertical: 'center' },
          };
        });
        links.forEach((url, index) => {
          if (!url) return;
          const cell = sheet[XLSX.utils.encode_cell({ r: index + 3, c: snapshotColumn })];
          cell.l = { Target: url, Tooltip: 'Open captured snapshot' };
          cell.s = { font: { color: { rgb: '4F26A2' }, underline: true } };
        });
        XLSX.utils.book_append_sheet(workbook, sheet, 'Movement history');
        XLSX.writeFile(workbook, `${filename}.xlsx`);
      } else {
        const [{ jsPDF }, { default: autoTable }, { drawReportHeader, reportTableOptions }] = await Promise.all([
          import('jspdf'),
          import('jspdf-autotable'),
          import('@/pages/IncidentLogs/pdfReportTemplate'),
        ]);
        const doc = new jsPDF({ orientation: 'landscape' });
        await drawReportHeader(doc, { title: 'Movement History Report', subtitle });
        const serials = exportGroups.flatMap((group, index) =>
          group.map((_, visitIndex) => visitIndex === 0 ? index + 1 : ''));
        const pdfHeaders = ['S No', ...headers];
        const snapshotColumn = pdfHeaders.length - 1;
        autoTable(doc, {
          ...reportTableOptions,
          head: [pdfHeaders],
          body: rows.map((row, index) => [serials[index], ...row]),
          didParseCell: ({ section, column, row, cell }) => {
            if (section === 'body' && column.index === snapshotColumn && links[row.index]) {
              cell.styles.textColor = [79, 38, 162];
              cell.styles.fontStyle = 'bold';
            }
          },
          didDrawCell: ({ section, column, row, cell }) => {
            const url = links[row.index];
            if (section === 'body' && column.index === snapshotColumn && url) doc.link(cell.x, cell.y, cell.width, cell.height, { url });
          },
        });
        doc.save(`${filename}.pdf`);
      }
    } catch {
      toast.error('Could not export movement history.');
    } finally {
      setExporting(false);
    }
  };
  const previewVisits = orderedVisits.flatMap(first => groupedVisits.get(first.employeeKey)).flatMap(visit => {
    const [url] = snapshotUrls(visit.images, true);
    return url ? [{ visitId: visit.visitId, url }] : [];
  });
  // A profile photo is not a sighting; it anchors to the person's first sighting so next/previous still work.
  const previewIndex = preview ? previewVisits.findIndex(visit => visit.visitId === (preview.visitId ?? preview.anchorVisitId)) : -1;
  const movePreview = offset => {
    // From a profile photo, Next opens the anchor sighting itself rather than skipping it.
    const step = preview?.profileName && offset > 0 ? 0 : offset;
    const next = previewIndex >= 0 ? previewVisits[previewIndex + step] : null;
    if (next) setPreview(next);
  };
  const closePreview = () => {
    if (previewIndex >= 0) {
      const groupIndex = orderedVisits.findIndex(first =>
        groupedVisits.get(first.employeeKey).some(visit => visit.visitId === preview.visitId)
      );
      if (groupIndex >= 0) {
        const key = orderedVisits[groupIndex].employeeKey;
        setExpandedEmployees(current => new Set([...current, key]));
        if (!serverPaged) setPage(Math.floor(groupIndex / rowsPerPage));
        setLastViewed({ visitId: preview.visitId, resultKey });
      }
    }
    setPreview(null);
  };
  const pageEmployees = serverPaged ? orderedVisits : orderedVisits.slice(visiblePage * rowsPerPage, (visiblePage + 1) * rowsPerPage);
  const selectedJourney = CAMERA_JOURNEY_VIEWS.find(view => view.id === journeyView);
  const palette = theme === 'dark' ? selectedJourney.dark : selectedJourney.light;
  const cameraColors = new Map(cameras.map((camera, index) => [String(camera.cameraId), palette[index % palette.length]]));
  const cameraColor = visit => cameraColors.get(String(visit.cameraId)) || palette[0];
  const bounds = serverPaged && data?.bounds ? {
    first: Date.parse(data.bounds.first), last: Date.parse(data.bounds.last),
  } : visits.reduce(({ first, last }, visit) => ({
    first: Math.min(first, Date.parse(visit.start)),
    last: Math.max(last, Date.parse(visit.end)),
  }), { first: Infinity, last: -Infinity });
  const rangeStart = Number.isFinite(bounds.first) ? moment.tz(bounds.first, displayTimezone).startOf('hour').valueOf() : moment.tz(startDate, displayTimezone).valueOf();
  const rangeEnd = Number.isFinite(bounds.last) ? moment.tz(bounds.last, displayTimezone).startOf('hour').add(1, 'hour').valueOf() : moment.tz(endDate, displayTimezone).add(1, 'day').valueOf();
  const timelinePercent = value => Math.max(0, Math.min(100, (Date.parse(value) - rangeStart) / (rangeEnd - rangeStart) * 100));
  const toggleEmployee = key => setExpandedEmployees(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const toggleCameraActivity = key => setCollapsedCameraEmployees(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const currentLocation = data?.currentLocation;
  const openEmployeeSnapshotJourney = visit => {
    setSnapshotEmployee(snapshotEmployeeKey(visit));
    setSnapshotMode(intelligence ? PERSON_INTELLIGENCE : FACE_TRACKING);
    setSnapshotDateRange({ start: startDate, end: endDate });
    setPhotoMatch(null);
    setJourneyView('snapshots');
    snapshotTab.current?.focus();
  };
  const openAnonymousSnapshotJourney = person => {
    if (hasLinkedPerson) {
      setMode(ANONYMOUS_TRACKING);
      setDateRange({ start: startDate, end: endDate });
    }
    clearLinkedPerson();
    setSnapshotPerson(person);
    setSnapshotMode(ANONYMOUS_TRACKING);
    setSnapshotDateRange({ start: startDate, end: endDate });
    setJourneyView('snapshots');
    requestAnimationFrame(() => snapshotTab.current?.focus());
  };
  const selectJourneyView = view => {
    if (view !== journeyView) {
      setSnapshotEmployee(null);
      setSnapshotPerson(null);
      setPhotoMatch(null);
    }
    setJourneyView(view);
  };
  const selectTrackingMode = value => {
    clearLinkedPerson();
    if (value !== mode && (value === PERSON_INTELLIGENCE || intelligence)) {
      setPhotoMatch(null);
      setSearchQuery('');
    }
    setMode(value);
  };

  const photoSearch = intelligence && (
    <PersonIntelligenceSearch key={`${startDate}:${endDate}`}
      from={startDate} to={endDate} feedbackTarget={photoFeedbackTarget} match={activeMatch}
      matchedName={matchedName}
      movementStatus={status}
      hasSightings={(snapshotJourney ? allVisits : visits).length > 0}
      onMatch={match => { setPhotoMatch(match); setPage(0); }} />
  );

  return (
    <div className={`flex w-full min-w-0 flex-auto flex-col p-3 text-sm leading-[1.45] sm:p-5 ${snapshotJourney
      ? 'bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100'
      : 'bg-[linear-gradient(160deg,#f8f5ff,#eceeff_55%,#faf2ff)] text-[#1b1540] dark:bg-[linear-gradient(160deg,#1b1450,#0b1220_34%)] dark:text-[#f8fafc]'}`}>
      {(!hasLinkedPerson || snapshotJourney) && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
        {!hasLinkedPerson && (
          <div role="tablist" aria-label="Camera journey view" className="inline-flex w-fit flex-wrap gap-1 rounded-xl border border-violet-200 bg-white/80 p-1 dark:border-[#263653] dark:bg-[#111c35]">
            {CAMERA_JOURNEY_VIEWS.map(({ id, label }, index) => (
            <button key={id} ref={id === 'snapshots' ? snapshotTab : undefined} id={`movement-journey-${id}`} type="button" role="tab"
                aria-selected={journeyView === id} aria-controls="movement-journey-panel" tabIndex={journeyView === id ? 0 : -1}
                className="min-h-8 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold text-violet-800 hover:bg-violet-50 focus-visible:outline-2 focus-visible:outline-violet-500 aria-selected:bg-violet-700 aria-selected:text-white dark:text-violet-200 dark:hover:bg-violet-900 dark:aria-selected:bg-violet-700"
              onClick={() => selectJourneyView(id)}
                onKeyDown={event => {
                  const keys = { ArrowLeft: (index + CAMERA_JOURNEY_VIEWS.length - 1) % CAMERA_JOURNEY_VIEWS.length, ArrowRight: (index + 1) % CAMERA_JOURNEY_VIEWS.length, Home: 0, End: CAMERA_JOURNEY_VIEWS.length - 1 };
                  const target = CAMERA_JOURNEY_VIEWS[keys[event.key]];
                  if (!target) return;
                  event.preventDefault();
                selectJourneyView(target.id);
                  event.currentTarget.parentElement?.querySelector(`#movement-journey-${target.id}`)?.focus();
                }}>
                {label}
              </button>
            ))}
          </div>
        )}
          {snapshotJourney && (
          <div className="flex flex-wrap items-center gap-3" aria-label="Camera journey filters" role="group">
            <fieldset>
              <legend className="sr-only">Tracking mode</legend>
              <div className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
                {HISTORY_TRACKING_MODES.map(({ value, label }) => (
                    <button key={value} type="button" aria-pressed={snapshotMode === value} onClick={() => {
                      if (value !== snapshotMode) {
                        setSnapshotEmployee(null);
                        setPhotoMatch(null);
                      }
                      setSnapshotMode(value);
                    }}
                    className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600 aria-pressed:bg-teal-700 aria-pressed:text-white dark:text-slate-200 dark:hover:bg-slate-800 dark:aria-pressed:bg-teal-700">
                    {value === FACE_TRACKING ? <ShieldCheck size={15} aria-hidden="true" />
                      : value === PERSON_INTELLIGENCE ? <ScanFace size={15} aria-hidden="true" />
                        : <EyeOff size={15} aria-hidden="true" />}
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <PresetDateRangePicker startDate={startDate} endDate={endDate} timezone={displayTimezone}
              maxDate={today} minDate={moment.tz(displayTimezone).subtract(RETENTION_DAYS, 'days').format('YYYY-MM-DD')}
                onRangeChange={({ start, end }) => {
                  if (intelligence) setPhotoMatch(null);
                  setSnapshotDateRange(start && end ? {
                    start: moment.tz(start, displayTimezone).format('YYYY-MM-DD'),
                    end: moment.tz(end, displayTimezone).format('YYYY-MM-DD'),
                  } : null);
                }} />
            {photoSearch}
          </div>
          )}
        </div>
      )}
      <div className="flex w-full min-w-0 flex-auto flex-col" role={hasLinkedPerson ? undefined : 'tabpanel'}
        id={hasLinkedPerson ? undefined : 'movement-journey-panel'} aria-labelledby={hasLinkedPerson ? undefined : `movement-journey-${journeyView}`}>
        {snapshotJourney ? (
          <>
            {intelligence && <div ref={setPhotoFeedbackTarget} />}
            {anonymous ? <AnonymousCameraJourney key={resultKey} startDate={startDate} endDate={endDate} palette={palette}
              initialPerson={snapshotPerson?.trackingDate >= startDate && snapshotPerson?.trackingDate <= endDate ? snapshotPerson : null} />
              : photoSearchEmpty ? null
              : status === 'ready' && allVisits.length > 0 ? (
                <CameraJourney key={resultKey} visits={[...allVisits].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))}
                  cameraColor={cameraColor} initialEmployeeKey={snapshotEmployee} />
              ) : (
                <Message>
                  {status === 'loading' || status === 'idle' ? 'Loading camera journey…'
                    : status === 'denied' ? 'You don’t have permission to view this movement history.'
                      : status === 'error' ? <button type="button" className="cursor-pointer underline" onClick={() => load()}>Could not load the camera journey. Retry</button>
                        : activeMatch ? 'No matching sightings in the selected date range.' : 'No movement was recorded for the selected dates.'}
                </Message>
              )}
          </>
        ) : <>
        {anonymous && !hasLinkedPerson && <div ref={setAnonymousSummaryTarget} />}
        {!anonymous && !activeMatch && (
          <section className="mb-[18px] grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Movement summary" aria-busy={status === 'loading'}>
            {[
              { label: intelligence ? 'People tracked' : 'Employees tracked', value: serverPaged ? data?.employeeCount ?? 0 : employeeTotals.size, caption: intelligence ? 'People detected' : 'Employees detected', Icon: Users, tone: 'from-white to-[#eff6ff] border-blue-100 border-t-blue-400 dark:from-[#111c35] dark:to-[#172b4d] dark:border-[#263653] dark:border-t-sky-500', ink: 'text-blue-800 dark:text-sky-200', tint: 'bg-blue-100 text-blue-700 dark:bg-sky-400/15 dark:text-sky-300' },
              { label: 'Cameras visited', value: cameras.length, caption: 'Cameras with recorded activity', Icon: Video, tone: 'from-white to-[#fff7ed] border-orange-100 border-t-orange-400 dark:from-[#111c35] dark:to-[#35271f] dark:border-[#263653] dark:border-t-amber-500', ink: 'text-orange-800 dark:text-amber-200', tint: 'bg-orange-100 text-orange-700 dark:bg-amber-400/15 dark:text-amber-300' },
              { label: 'Busiest camera', value: busiestCamera ? formatDuration(busiestCamera.totalSec, { showSeconds: true }) : '—', caption: busiestCamera ? `${busiestCamera.cameraName} · ${cameraShare}% of tracked time` : 'No camera activity', Icon: Video, tone: 'from-white to-[#ecfdf5] border-emerald-100 border-t-emerald-400 dark:from-[#111c35] dark:to-[#142e30] dark:border-[#263653] dark:border-t-emerald-500', ink: 'text-emerald-800 dark:text-emerald-200', tint: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300' },
              { label: 'Most time on camera', value: topEmployee ? formatDuration(topEmployee.duration, { showSeconds: true }) : '—', caption: topEmployee ? `${topEmployee.name} · ${topEmployee.sightings} ${topEmployee.sightings === 1 ? 'sighting' : 'sightings'}` : 'No employee sightings', Icon: Clock3, tone: 'from-white to-[#f5f0ff] border-violet-100 border-t-violet-500 dark:from-[#111c35] dark:to-[#281e47] dark:border-[#263653] dark:border-t-violet-500', ink: 'text-violet-800 dark:text-violet-200', tint: 'bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300' },
            ].map(({ label, value, caption, Icon, tint, tone, ink }, index) => (
              <div key={label} style={{ '--movement-entry-delay': `${index * 45}ms` }} className={`movement-entry relative isolate min-w-0 rounded-[20px] border border-t-2 bg-gradient-to-br p-5 shadow-sm transition-shadow hover:shadow-md ${tone}`}>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="pt-1 text-sm font-bold text-[#51496e] dark:text-[#becae0]">{label}</h2>
                  <span className={`grid size-[42px] shrink-0 place-items-center rounded-xl ring-1 ring-inset ring-current/10 ${tint}`}><Icon size={20} aria-hidden="true" /></span>
                </div>
                <strong className={`mt-2 block text-[32px] leading-none font-extrabold tracking-tight tabular-nums ${ink}`}>{status === 'ready' ? value : '—'}</strong>
                <p className="mt-1 break-words text-xs text-[#6b6590] dark:text-[#94a3b8]">{status === 'ready' ? caption : '\u00a0'}</p>
                {label === 'Cameras visited' && cameras.length > 0 && (
                  <Popover onOpenChange={open => { if (!open) setCameraSearch(''); }}>
                    <PopoverTrigger asChild>
                      <button type="button" className="mt-2 cursor-pointer text-xs font-bold text-violet-700 hover:underline dark:text-violet-300">View all cameras</button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] rounded-2xl p-3">
                      <label className="flex items-center gap-2 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] px-3 transition-colors focus-within:border-violet-400 dark:focus-within:border-violet-300/70">
                        <Search size={15} aria-hidden="true" />
                        <input type="search" aria-label="Search cameras" placeholder="Search cameras…" value={cameraSearch} onChange={event => setCameraSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-sm focus:outline-none focus-visible:outline-none focus-visible:ring-0" />
                      </label>
                      <ul className="mt-2 max-h-[min(16rem,40vh)] divide-y divide-[var(--bd)] overflow-y-auto overscroll-contain [scrollbar-color:#a78bfa_transparent] [scrollbar-width:thin]" aria-label="Camera durations">
                        {visibleCameras.map(camera => (
                          <li key={camera.cameraId} className="flex items-center gap-2 py-2 text-sm">
                            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: cameraColor(camera) }} aria-hidden="true" />
                            <span className="min-w-0 flex-1 break-words">{camera.cameraName}</span>
                            <strong className="whitespace-nowrap tabular-nums">{formatDuration(camera.totalSec, { showSeconds: true })}</strong>
                          </li>
                        ))}
                      </ul>
                      {!visibleCameras.length && <p className="px-1 py-3 text-sm text-[var(--tx2)]">No cameras match your search.</p>}
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            ))}
          </section>
        )}
        <div className="flex min-w-0 flex-auto flex-col">
        <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-2.5 dark:border-[#263653] dark:bg-[#111c35]/75 ${anonymous ? 'border-blue-200/80 bg-blue-50/55' : 'border-violet-200/70 bg-white/55'}`}>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {anonymous && !hasLinkedPerson && <div ref={setAnonymousSearchTarget} />}
            {!anonymous && !activeMatch && (
              <div role="search" aria-label="Movement history" className="flex h-12 w-full items-center gap-2 rounded-xl border border-violet-200 bg-white px-2.5 shadow-sm transition-shadow focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20 sm:w-72 dark:border-[#354566] dark:bg-[#111c35]">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200"><Search size={16} aria-hidden="true" /></span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={event => { setSearchQuery(event.target.value); if (!serverPaged) setPage(0); }}
                  aria-label={intelligence ? 'Find people by name or ID' : 'Find employees by name or ID'}
                  placeholder={intelligence ? 'Find people by name or ID' : 'Find employees by name or ID'}
                  className="movement-person-search w-full min-w-0 bg-transparent text-sm text-[var(--tx)] outline-none placeholder:text-[var(--tx3)]"
                />
                {searchQuery && (
                  <button type="button" aria-label="Clear people search" onClick={event => {
                    event.currentTarget.previousElementSibling.focus();
                    setSearchQuery('');
                    if (!serverPaged) setPage(0);
                  }} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-[var(--tx2)] hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-violet-500/20"><X size={16} aria-hidden="true" /></button>
                )}
              </div>
            )}
            <fieldset>
                    <legend className="sr-only">Tracking mode</legend>
              <div className={`inline-flex flex-wrap gap-1 rounded-xl border p-1 dark:border-[#263653] dark:bg-[#111c35] ${anonymous ? 'border-blue-200 bg-blue-50/80' : 'border-violet-200 bg-white/80'}`}>
                {HISTORY_TRACKING_MODES.map(({ value, label }) => (
                  <button key={value} type="button" aria-pressed={mode === value} onClick={() => selectTrackingMode(value)} className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors aria-pressed:text-white aria-pressed:shadow-sm dark:text-violet-200 ${anonymous ? 'text-blue-900 hover:bg-blue-100 aria-pressed:bg-gradient-to-r aria-pressed:from-blue-600 aria-pressed:to-sky-500 dark:text-blue-100 dark:hover:bg-blue-500/20' : 'text-violet-900 hover:bg-violet-100 aria-pressed:bg-gradient-to-r aria-pressed:from-[#7c3aed] aria-pressed:to-[#a855f7] dark:hover:bg-violet-500/20'}`}>
                    {value === FACE_TRACKING && <ShieldCheck size={17} aria-hidden="true" />}
                    {value === ANONYMOUS_TRACKING && <EyeOff size={17} aria-hidden="true" />}
                    {value === PERSON_INTELLIGENCE && <ScanFace size={17} aria-hidden="true" />}
                    {value === FACE_TRACKING ? 'With face auth' : value === ANONYMOUS_TRACKING ? 'Without face auth' : label}
                  </button>
                ))}
              </div>
            </fieldset>
            {!anonymous && !intelligence && <div className="w-52"><EmployeePicker value={employee} onChange={setEmployee} /></div>}
          <div role="group" aria-labelledby="movement-date-filter-label" className={anonymous ? '[&_button:first-child]:rounded-full [&_button:first-child]:border-blue-200 [&_button:first-child]:bg-blue-50 [&_button:first-child]:text-blue-900 [&_button:first-child_svg]:text-blue-600 dark:[&_button:first-child]:border-blue-400/35 dark:[&_button:first-child]:bg-[#122548] dark:[&_button:first-child]:text-blue-100 dark:[&_button:first-child_svg]:text-blue-300' : '[&_button:first-child]:rounded-full [&_button:first-child]:border-violet-200 [&_button:first-child]:bg-violet-50 [&_button:first-child]:text-violet-900 [&_button:first-child_svg]:text-violet-500 dark:[&_button:first-child]:border-violet-400/35 dark:[&_button:first-child]:bg-[#22183e] dark:[&_button:first-child]:text-violet-100 dark:[&_button:first-child_svg]:text-violet-300'}>
            <span id="movement-date-filter-label" className="sr-only">Date</span>
            <PresetDateRangePicker
              startDate={startDate}
              endDate={endDate}
              maxDate={today}
              minDate={intelligence ? undefined : moment.tz(displayTimezone).subtract(RETENTION_DAYS, 'days').format('YYYY-MM-DD')}
              onRangeChange={({ start, end }) => {
                clearLinkedPerson();
                if (intelligence) setPhotoMatch(null);
                else setMode(mode);
                setDateRange(start && end ? { start: moment(start).format('YYYY-MM-DD'), end: moment(end).format('YYYY-MM-DD') } : null);
              }}
            />
          </div>
            {photoSearch}
            {hasActiveFilters && !activeMatch && <button type="button" className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${anonymous ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 focus-visible:outline-blue-500 dark:border-blue-400/35 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-900/50' : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 focus-visible:outline-rose-500 dark:border-rose-400/35 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-900/50'}`} onClick={() => {
              clearLinkedPerson();
              if (!intelligence) setMode(mode);
              setSearchQuery('');
              setEmployee(null);
              setDateRange(null);
              setNvrFilter([]);
              setCameraFilter([]);
              setPage(0);
              setAnonymousFilterReset(current => current + 1);
            }}><X size={14} aria-hidden="true" /> Clear</button>}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {anonymous && !hasLinkedPerson && <div ref={setAnonymousToolbarTarget} />}
            {!anonymous && (
              <div className="[&>div>div]:rounded-xl [&>div>div]:border-violet-200 [&>div>div]:bg-violet-50 [&_button_svg]:text-violet-600 [&_button:hover]:bg-violet-100 dark:[&>div>div]:border-violet-400/35 dark:[&>div>div]:bg-[#22183e] dark:[&_button_svg]:text-violet-300 dark:[&_button:hover]:bg-violet-500/20">
                <AutoRefreshComponent isActive={autoRefresh} onActiveChange={setAutoRefresh} refreshInterval={refreshInterval} onIntervalChange={setRefreshInterval} onManualRefresh={() => load()} />
              </div>
            )}
            {!anonymous && ['PDF', 'Excel'].map(format => (
              <button key={format} type="button" disabled={exporting || !visits.length} onClick={() => exportLogs(format)} className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl px-4 text-xs font-bold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 ${format === 'PDF' ? 'bg-gradient-to-br from-[#ff6b66] to-[#d94343]' : 'bg-gradient-to-br from-[#008c60] to-[#007348]'}`}>
                <Download size={15} aria-hidden="true" />{format}
              </button>
            ))}
            {!anonymous && !activeMatch && <Popover>
              <PopoverTrigger asChild>
                <button type="button" className={`${pill} border-[#b45cf6] bg-white/80 text-[#7a2fdc] hover:bg-violet-100 dark:border-[#6d5df5] dark:bg-[#111c35] dark:text-[#c4b5fd] dark:hover:bg-[#1c2a4d]`}>
                  <Filter size={15} aria-hidden="true" /> Filters
                  {activeFilterCount > 0 && <span className="rounded-full bg-[var(--bg1solid)] px-1.5">{activeFilterCount}</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] rounded-xl p-4">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-semibold text-[var(--tx)]">Filters</h2>
                  {activeFilterCount > 0 && <button type="button" className="cursor-pointer text-xs font-semibold text-[var(--brand)] hover:underline" onClick={() => { setNvrFilter([]); setCameraFilter([]); setPage(0); }}>Clear filters</button>}
                </div>
                <div className="space-y-3">
                  <MultiSelect
                    options={[...nvrOptions].map(([id, label]) => ({ id, label }))}
                    value={nvrFilter}
                    onChange={ids => { setNvrFilter(ids); setCameraFilter([]); setPage(0); }}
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
                    value={cameraFilter}
                    onChange={ids => { setCameraFilter(ids); setPage(0); }}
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
            </Popover>}
          </div>
        </div>
        {intelligence && <div ref={setPhotoFeedbackTarget} />}
        <div className={anonymous ? 'flex min-w-0 flex-auto flex-col' : `${surface} flex flex-auto flex-col rounded-[22px] p-3 sm:p-[18px]`}>
        {!anonymous && (
          <header className="mb-3 flex flex-wrap items-center gap-2.5">
            <Users size={22} className="text-[#7c3aed] dark:text-[#a78bfa]" aria-hidden="true" />
            <h2 id="movement-employee-title" className="text-[19px] font-extrabold">Movement log</h2>
            <span role="status" className="empty:hidden rounded-full bg-[#efe5ff] px-3 py-1 text-xs font-bold text-[#7a2fdc] dark:bg-[#1c2a4d] dark:text-[#c4b5fd]">
              {logStatus === 'ready' && <>{(serverPaged ? serverSearch : query) && !activeMatch && !photoSearchEmpty && `${matchingPeople} ${matchingPeople === 1 ? 'person' : 'people'} · `}
                {totalVisits} {totalVisits === 1 ? 'sighting' : 'sightings'}
              </>}
            </span>
          </header>
        )}
        {isEmpty && (
          <section className="flex min-h-72 flex-auto flex-col items-center justify-center px-4 py-12 text-center" aria-labelledby="movement-empty-title">
            <div className="mb-4 grid size-16 place-items-center rounded-full border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx3)]">
              <SearchX size={26} aria-hidden="true" />
            </div>
            <h2 id="movement-empty-title" className="text-lg font-semibold text-[var(--tx)]">No movement found</h2>
            <p className="mt-1.5 max-w-sm text-sm text-[var(--tx3)]">
              {activeMatch || photoSearchEmpty ? `No matching sightings in the selected date range (${dateRangeLabel}). Try selecting another date range or using another photo.` : query ? 'No people match that name or ID in the current filters.' : <>No movement was recorded{employee && !intelligence ? ` for ${data.personName || employeeName(employee)}` : ''} for {rangeLabel}. {activeFilterCount ? 'Try changing the NVR or camera filters.' : 'Try selecting another date range.'}</>}
            </p>
          </section>
        )}
        {hasLinkedPerson && (
          <section className="mt-3 rounded-[22px] border border-[#e4dcfa] bg-white/80 p-4 dark:border-[#263653] dark:bg-[#111c35]">
            <button type="button" className="mb-3 text-sm text-[var(--brand)] underline"
              onClick={() => { setMode(ANONYMOUS_TRACKING); setDateRange({ start: day, end: day }); clearLinkedPerson(); }}>
              All tracked people
            </button>
            <PersonVisits key={personId} person={{ personId }} date={day} isToday={isToday} onOpenCameraJourney={openAnonymousSnapshotJourney} />
          </section>
        )}
        {anonymous && !hasLinkedPerson && (
          <AnonymousPeople key={`${startDate}:${endDate}:${anonymousFilterReset}`} startDate={startDate} date={endDate} isToday={isToday} summaryTarget={anonymousSummaryTarget} toolbarTarget={anonymousToolbarTarget} searchTarget={anonymousSearchTarget} onFiltersActiveChange={setAnonymousFiltersActive} onOpenCameraJourney={openAnonymousSnapshotJourney} />
        )}
        {!anonymous && logStatus === 'loading' && (
          <Message><Loader2 className="w-7 h-7 text-[var(--brand)] motion-safe:animate-spin" /><span role="status">Loading movement history…</span></Message>
        )}
        {!anonymous && logStatus === 'denied' && (
          <Message>You don&apos;t have permission to view this movement history.</Message>
        )}

        {!anonymous && logStatus === 'error' && (
          <Message>
            Couldn&apos;t load movement data.
            <button
              type="button"
              onClick={() => load()}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--bd)] text-xs text-[var(--tx)] cursor-pointer hover:bg-[var(--bg2)]"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </Message>
        )}


        {!anonymous && status === 'ready' && visits.length > 0 && (
          <section className={`min-w-0 ${activeMatch ? '' : 'mt-4'}`} key={resultKey} aria-labelledby="movement-employee-title">
            {!intelligence && employee && isToday && (
              <div className={`mb-3 inline-flex items-center gap-2 rounded-full bg-[var(--bg2)] px-3 py-1.5 text-xs text-[var(--tx)]`}>
                {currentLocation ? (
                  <>
                    <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />
                    <span>Currently in: <strong>{currentLocation.cameraName}</strong> (since <time dateTime={currentLocation.since}>{moment.parseZone(currentLocation.since).format('h:mm A')}</time>)</span>
                  </>
                ) : <span>Not currently seen on any camera</span>}
              </div>
            )}

            <ul className={`grid gap-2.5 ${activeMatch ? '' : 'mt-3'}`}>
              {pageEmployees.map((first, index) => {
                const sightings = groupedVisits.get(first.employeeKey);
                const name = personName(first);
                const profilePhoto = first.employeeProfilePhoto || (!intelligence && employee?.profilePics?.find(Boolean));
                const unknown = first.personType === 'unknown';
                // Unregistered people have no profile photo: try every face, body and frame snapshot,
                // newest first, so one broken link does not leave the avatar blank.
                const avatarUrls = unknown ? [...new Set([...sightings].reverse().flatMap(visit => snapshotUrls(visit.images)).map(mediaUrl))] : [...new Set([
                  ...(profilePhoto ? [mediaUrl(profilePhoto)] : []),
                  ...[...sightings].reverse().flatMap(visit => snapshotUrls(visit.images)),
                ].filter(Boolean))];
                const expanded = expandedEmployees.has(first.employeeKey) || Boolean(activeMatch);
                const duration = sightings.reduce((sum, visit) => sum + visit.durationSec, 0);
                const cameraTotals = new Map();
                const cameraJourney = [];
                sightings.forEach(visit => {
                  const cameraId = String(visit.cameraId ?? visit.cameraName ?? 'unknown');
                  const cameraName = visit.cameraName;
                  const current = cameraTotals.get(cameraId) || { cameraId, cameraName, totalSec: 0 };
                  current.totalSec += Number(visit.durationSec) || 0;
                  cameraTotals.set(cameraId, current);
                  const day = visit.start.slice(0, 10);
                  const previous = cameraJourney.at(-1);
                  if (previous?.cameraId !== cameraId || (!intelligence && previous.day !== day)) {
                    cameraJourney.push({ cameraId, cameraName, day, start: visit.start });
                  }
                });
                const journeyByDay = new Map();
                for (const stop of cameraJourney) {
                  if (!journeyByDay.has(stop.day)) journeyByDay.set(stop.day, []);
                  journeyByDay.get(stop.day).push(stop);
                }
                const renderCameraStop = (camera, index) => (
                  <React.Fragment key={`${camera.cameraId}-${index}`}>
                    {index > 0 && <span className="text-violet-400" aria-hidden="true">→</span>}
                    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-violet-200 bg-white px-2 py-1 text-[11px] font-semibold text-violet-800 dark:border-violet-400/25 dark:bg-[#111c35] dark:text-violet-200" title={camera.cameraName}>
                      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: cameraColor(camera) }} aria-hidden="true" />
                      {camera.cameraName}
                      <time className="font-normal" dateTime={camera.start}>{moment.parseZone(camera.start).format('h:mm:ss A')}</time>
                    </span>
                  </React.Fragment>
                );
                const timePerCamera = [...cameraTotals.values()].sort((a, b) => b.totalSec - a.totalSec);
                const longestCameraSeconds = timePerCamera[0]?.totalSec || 1;
                const cameraActivityCollapsed = collapsedCameraEmployees.has(first.employeeKey);
                return (
                  <li key={first.employeeKey} style={{ '--movement-entry-delay': `${Math.min(index, 5) * 35}ms` }} className={`movement-entry rounded-2xl border bg-[var(--bg1solid)] shadow-sm transition-[border-color,box-shadow] focus-within:border-violet-400 hover:border-violet-300 hover:shadow-md dark:hover:border-violet-500/55 ${activeMatch ? 'ring-2 ring-violet-500' : ''} ${expanded ? 'border-violet-300 shadow-lg shadow-violet-500/10 dark:border-violet-500/55' : 'border-[var(--bd)]'}`}>
                    <div className={`flex min-w-0 items-center gap-3 rounded-2xl px-3 sm:px-4 ${expanded ? 'bg-violet-100/65 dark:bg-violet-500/15' : 'hover:bg-[var(--bg2)]'}`}>
                      <EmployeeAvatar key={JSON.stringify(avatarUrls)} name={name} urls={avatarUrls} onPreview={(url, name) => {
                        if (mode === FACE_TRACKING) {
                          setPreview({ url, profileName: name, anchorVisitId: sightings.find(visit => snapshotUrls(visit.images, true).length)?.visitId });
                          return;
                        }
                        const match = sightings.find(visit => snapshotUrls(visit.images).some(src => src === url || mediaUrl(src) === url));
                        const capture = match || sightings.find(visit => visit.images?.frame?.trim());
                        setPreview(capture
                          ? { visitId: capture.visitId, url: capture.images?.frame?.trim() || url }
                          : { url, profileName: name, anchorVisitId: sightings[0]?.visitId });
                      }} />
                    <button type="button" aria-expanded={expanded} aria-disabled={Boolean(activeMatch)} onClick={() => { if (!activeMatch) toggleEmployee(first.employeeKey); }} className="grid min-h-16 min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl py-3 text-left focus-visible:outline-2 focus-visible:outline-violet-500 sm:min-h-[76px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_20px]">
                      <span className="min-w-0">
                        <strong className="block break-words text-sm text-[var(--tx)]">{name}</strong>
                        {unknown && <span className="my-0.5 inline-block rounded-md bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-500/20 dark:text-violet-200">Unregistered</span>}
                        <span className="block text-xs text-[var(--tx2)]">{sightings.length} {sightings.length === 1 ? 'sighting' : 'sightings'}, latest at {moment.parseZone(sightings.at(-1).start).format(timePattern)}</span>
                      </span>
                      <span className="hidden min-w-0 gap-2 lg:grid" aria-hidden="true">
                        <span className="relative mx-1.5 block h-2 rounded-full bg-violet-200/65 dark:bg-violet-400/20">
                          {sightings.map(visit => (
                            <span key={visit.visitId} title={`${visit.cameraName} · ${moment.parseZone(visit.start).format(timePattern)}`} className="absolute -inset-y-1 w-2.5 rounded-full hover:z-10 hover:brightness-125" style={{ left: `clamp(0px, calc(${timelinePercent(visit.start)}% - 5px), calc(100% - 10px))`, backgroundColor: cameraColor(visit) }} />
                          ))}
                        </span>
                        <span className="flex justify-between gap-2 text-[11px] tabular-nums text-[var(--tx2)]">
                          {[0, 1 / 3, 2 / 3, 1].map(fraction => <span key={fraction}>{moment.tz(rangeStart + (rangeEnd - rangeStart) * fraction, displayTimezone).format(startDate === endDate && !activeMatch ? 'h:mm A' : 'DD MMM, h:mm A')}</span>)}
                        </span>
                      </span>
                      <span className="text-right text-sm font-extrabold tabular-nums text-[var(--tx)]">{formatDuration(duration, { showSeconds: true })}<span className="block text-xs font-medium text-[var(--tx2)]">on camera</span></span>
                      <ChevronDown size={18} className={`motion-safe:transition-transform ${expanded ? 'rotate-180 text-[#8468ff]' : 'text-[var(--tx3)]'}`} aria-hidden="true" />
                    </button>
                    </div>
                    {expanded && (
                      <div className="rounded-b-2xl border-t border-[var(--bd)] bg-violet-50/45 px-3 dark:bg-[#131f39] sm:px-4">
                      {timePerCamera.length > 0 && (
                        <section className="my-3 rounded-xl border border-violet-200/80 bg-white/70 p-3.5 shadow-sm dark:border-violet-400/20 dark:bg-[#172442]/70" aria-label={`Time spent per camera for ${name}`}>
                          <div className="flex items-center gap-2">
                            <button type="button" aria-expanded={!cameraActivityCollapsed} onClick={() => toggleCameraActivity(first.employeeKey)} className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500">
                              <div className="min-w-0">
                                <h3 className="text-xs font-extrabold uppercase tracking-[0.1em] text-[var(--tx)]">Camera activity</h3>
                                <p className="mt-0.5 text-[11px] text-[var(--tx2)]">Where {name} was seen during this period</p>
                              </div>
                              <span className="flex items-center gap-2">
                                <span className="rounded-full bg-violet-100 px-2.5 py-1 text-[11px] font-bold tabular-nums text-violet-800 dark:bg-violet-400/15 dark:text-violet-200">{formatDuration(duration, { showSeconds: true })} total</span>
                                <ChevronDown size={16} className={`text-violet-500 transition-transform ${cameraActivityCollapsed ? '' : 'rotate-180'}`} aria-hidden="true" />
                              </span>
                            </button>
                            <button type="button" aria-label={`Open Camera journey for ${name}`} title="Open Camera journey"
                              onClick={() => openEmployeeSnapshotJourney(first)}
                              className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-violet-200 bg-white text-violet-700 hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/25">
                              <ArrowUpRight size={15} aria-hidden="true" />
                            </button>
                          </div>

                          {!cameraActivityCollapsed && (
                            <div>
                              <div className="mt-3 rounded-lg border border-violet-100 bg-violet-50/75 px-2.5 py-2 dark:border-violet-400/15 dark:bg-violet-400/10">
                                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--tx2)]">Camera journey</div>
                                {cameraJourney.length > 25 ? (
                                  <div className="grid gap-2">
                                    <p className="text-xs text-[var(--tx2)]">{cameraJourney.length} camera stops across {journeyByDay.size} {journeyByDay.size === 1 ? 'day' : 'days'}</p>
                                    {[...journeyByDay].map(([day, transitions]) => (
                                      <CameraJourneyDay key={day} day={day} transitions={transitions}>{renderCameraStop}</CameraJourneyDay>
                                    ))}
                                  </div>
                                ) : <div className="flex flex-wrap items-center gap-1.5" aria-label="Camera journey">
                                  {cameraJourney.map((camera, index) => (
                                    <React.Fragment key={`${camera.cameraId}-${index}`}>
                                      {index > 0 && <span className="px-0.5 text-xs font-bold text-violet-400" aria-hidden="true">→</span>}
                                      <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-violet-200 bg-white px-2 py-1 text-[11px] font-semibold text-violet-800 shadow-sm dark:border-violet-400/25 dark:bg-[#111c35] dark:text-violet-200" title={camera.cameraName}>
                                        <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: cameraColor(camera) }} aria-hidden="true" />
                                        <span className="max-w-[14rem] truncate">{camera.cameraName}</span>
                                      </span>
                                    </React.Fragment>
                                  ))}
                                </div>}
                              </div>

                              <div className="mt-3 flex items-center gap-2">
                                <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--tx2)]">Time by camera</span>
                                <span className="h-px flex-1 bg-violet-100 dark:bg-violet-400/15" aria-hidden="true" />
                              </div>
                              <div className="mt-2 grid gap-2.5">
                                {timePerCamera.map(camera => {
                                  const share = duration > 0 ? Math.round((camera.totalSec / duration) * 100) : 0;
                                  return (
                                    <div key={camera.cameraId} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2.5 text-xs">
                                      <span className="min-w-0 truncate font-semibold text-[var(--tx)]" title={camera.cameraName}>{camera.cameraName}</span>
                                      <span className="h-2.5 overflow-hidden rounded-full bg-violet-100 dark:bg-violet-400/15" aria-hidden="true">
                                        <span className="block h-full rounded-full transition-[width]" style={{ width: `${Math.max(3, (camera.totalSec / longestCameraSeconds) * 100)}%`, backgroundColor: cameraColor(camera) }} />
                                      </span>
                                      <span className="flex min-w-[5.8rem] items-center justify-end gap-1.5 whitespace-nowrap text-right tabular-nums">
                                        <strong className="text-[var(--tx)]">{formatDuration(camera.totalSec, { showSeconds: true })}</strong>
                                        <span className="text-[10px] text-[var(--tx2)]">({share}%)</span>
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </section>
                      )}
                      <div
                        className="max-h-[min(50dvh,30rem)] overflow-y-auto rounded-sm px-3 focus-visible:outline-2 focus-visible:outline-violet-500"
                        role="region"
                        aria-label={`Sightings for ${name}`}
                        tabIndex={0}
                      >
                      <div className={`sticky top-0 z-10 hidden items-center border-b border-[var(--bd)] bg-[var(--bg1solid)] py-2 text-[10px] font-bold tracking-wide text-[var(--tx2)] uppercase lg:grid ${sightingColumns}`} aria-hidden="true">
                        <span>Image</span><span>Time range</span><span>Camera / NVR</span><span className="text-right">Duration</span>
                      </div>
                      <ul className="divide-y divide-[var(--bd)]">
                        {sightings.slice().reverse().map(visit => {
                          const highlighted = !preview && lastViewed?.resultKey === resultKey && lastViewed.visitId === visit.visitId;
                          const live = isToday && visit.status === 'open' && moment.parseZone(visit.end).format('YYYY-MM-DD') === today;
                          return (
                            <li key={visit.visitId} ref={highlighted ? lastViewedRow : undefined} className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 py-2.5 text-xs text-[var(--tx)] transition-colors hover:bg-violet-100/60 dark:hover:bg-violet-400/10 ${sightingColumns} ${highlighted ? 'log-row-flash' : ''} ${matchedVisitIds.has(visit.visitId) ? 'bg-violet-100 dark:bg-violet-500/25' : ''}`}>
                              <VisitSnapshot images={visit.images} name={name} onPreview={url => setPreview({ visitId: visit.visitId, url: visit.images?.frame?.trim() || url })} />
                              <span className="font-semibold tabular-nums"><time dateTime={visit.start}>{moment.parseZone(visit.start).format(timePattern)}</time>{' – '}{live ? 'now' : <time dateTime={visit.end}>{moment.parseZone(visit.end).format(timePattern)}</time>}
                                {(visit.clippedStart || visit.clippedEnd) && <span className="block font-normal text-[var(--tx2)]">{visit.clippedStart ? 'Continued from previous day' : 'Continues next day'}</span>}
                              </span>
                              <span className="col-start-2 row-start-2 flex min-w-0 items-center gap-2 lg:col-auto lg:row-auto"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: cameraColor(visit) }} aria-hidden="true" /><span className="break-words">{visit.cameraName}{visit.nvrName && <small className="block text-[var(--tx2)]">{visit.nvrName}</small>}</span></span>
                              <strong className="col-start-3 row-start-1 text-right tabular-nums lg:col-auto lg:row-auto">{formatDuration(visit.durationSec, { showSeconds: true })}</strong>
                            </li>
                          );
                        })}
                      </ul>
                      </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <nav aria-label="Movement history pagination" className="mt-4 border-t border-[var(--bd)] pt-3">
              <PaginationBar
                page={visiblePage + 1}
                totalPages={pageCount}
                onPageChange={nextPage => setPage(nextPage - 1)}
                limit={rowsPerPage}
                onLimitChange={limit => { setRowsPerPage(limit); setPage(0); }}
                totalCount={totalVisits}
                totalLabel="Total logs"
                rowsOptions={[12, 24, 48]}
              />
            </nav>
          </section>
        )}
        </div>
        </div>
        <ImagePreviewModal
          allowZoomOut={false}
          previewImage={preview?.url}
          imageKey={preview?.visitId}
          onClose={closePreview}
          onPrevious={() => movePreview(-1)}
          onNext={() => movePreview(1)}
          hasPrevious={previewIndex > 0}
          hasNext={previewIndex >= 0 && previewIndex < previewVisits.length - 1}
          position={previewIndex + 1}
          total={previewIndex >= 0 ? previewVisits.length : 0}
          imageAlt={preview?.profileName ? `Photo of ${preview.profileName}` : 'Movement history capture'}
        />
        </>}
      </div>
    </div>
  );
}
