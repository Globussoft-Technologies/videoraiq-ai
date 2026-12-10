import React, { useCallback, useEffect, useRef, useState } from 'react';
import moment from 'moment-timezone';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Clock3, LayoutGrid, List, Loader2, RefreshCw, ScanFace, Server, Shirt, UserRound, Video, X } from 'lucide-react';
import api, { unwrap } from '@/helpers/client';
import { getAuthorizedUsers } from '@/api/administer';
import { useTimezone } from '@/context/TimezoneContext';
import SingleDatePicker from '@/components/SingleDatePicker';
import { ANONYMOUS_TRACKING, FACE_TRACKING, TRACKING_MODES } from '@/lib/personMovement';
import { formatDuration, hhmm } from './movementHistoryFormat';
import AnonymousPeople from './AnonymousPeople';
import './movementHistory.css';

/**
 * Movement History (Person Movement Tracking). Reads visits the AI already
 * recorded: GET /movement?date&tz, optionally filtered by userId. Selecting an employee does not start
 * tracking. Times come back formatted in the site time zone, so they are shown
 * as-is (parseZone), never re-converted.
 */
const REFRESH_MS = 60_000; // today only
const RETENTION_DAYS = 90; // server keeps visits this long (movement.model.js)
const DEFAULT_PAGE_SIZE = 12;

export { formatDuration } from './movementHistoryFormat';
const employeeName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.userName || 'Unnamed';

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
      <span id="movement-employee-label" className="movement-filter-label">Employee</span>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-labelledby="movement-employee-label movement-employee-value"
          aria-expanded={open}
          className="movement-employee-button"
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
        <div className="absolute left-0 mt-1 w-full bg-[var(--bg1solid)] border border-[var(--bd)] rounded-md shadow-lg z-50">
          <input
            autoFocus
            type="text"
            placeholder="Search by name or ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full px-3 py-2 bg-[var(--bg2)] text-xs border-b border-[var(--bd)] outline-none text-[var(--tx)]"
          />
          <div className="max-h-60 overflow-y-auto customscrollbar">
            {loading && <div className="px-3 py-2 text-xs text-[var(--tx3)]">Loading...</div>}
            {!loading && users.length === 0 && <div className="px-3 py-2 text-xs text-[var(--tx3)]">No employees found</div>}
            {!loading && users.map((user) => (
              <button
                type="button"
                key={user._id}
                onClick={() => { onChange(user); setOpen(false); }}
                className="w-full text-left px-3 py-2 text-xs text-[var(--tx)] hover:bg-[var(--bg2)] cursor-pointer flex justify-between gap-2"
              >
                <span className="truncate">{employeeName(user)}</span>
                {user.emp_id && <span className="text-[var(--tx3)] shrink-0">{user.emp_id}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SourceIcon({ source }) {
  const face = source === 'FACE';
  const Icon = face ? ScanFace : Shirt;
  const label = face ? 'Identified by face' : 'Identified by appearance';
  return (
    <span title={label} aria-label={label} className="text-[var(--tx3)] inline-flex">
      <Icon size={14} aria-hidden="true" />
    </span>
  );
}

// The AI's photo for a visit: face (or person) thumbnail; clicking opens the full camera frame.
function VisitPhoto({ images }) {
  const thumb = images?.face || images?.person || images?.frame;
  if (!thumb) return null;
  return (
    <a href={images.frame || thumb} target="_blank" rel="noreferrer" className="movement-visit-photo" title="Open camera frame" aria-label="Open camera frame">
      <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.parentElement.hidden = true; }} />
    </a>
  );
}

function MovementGridCard({ visit, employee, isToday }) {
  const image = visit.images?.frame || visit.images?.person || visit.images?.face;
  const live = isToday && visit.status === 'open';
  const details = [
    { label: 'Employee', value: visit.employeeName || employeeName(employee), Icon: UserRound },
    { label: 'Camera', value: visit.cameraName, Icon: Video },
    { label: 'NVR', value: visit.nvrName || '—', Icon: Server },
    { label: 'Identified by', value: visit.source === 'FACE' ? 'Face' : 'Appearance', Icon: visit.source === 'FACE' ? ScanFace : Shirt },
    { label: 'Start', value: moment.parseZone(visit.start).format('DD MMM YYYY, HH:mm:ss'), Icon: Clock3 },
    { label: 'End', value: live ? 'Now' : moment.parseZone(visit.end).format('DD MMM YYYY, HH:mm:ss'), Icon: Clock3 },
    { label: 'Duration', value: formatDuration(visit.durationSec), Icon: Clock3 },
  ];
  return (
    <li className="movement-grid-card">
      {image ? (
        <a className="movement-grid-image" href={image} target="_blank" rel="noreferrer" aria-label={`Open movement image for ${details[0].value}`}>
          <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </a>
      ) : (
        <div className="movement-grid-image movement-grid-image-empty"><UserRound size={32} aria-hidden="true" /><span>No image available</span></div>
      )}
      <div className="movement-grid-details">
        {details.map(({ label, value, Icon }) => (
          <div className="movement-grid-detail" key={label}>
            <span className="movement-grid-detail-label"><Icon size={14} aria-hidden="true" /> {label}</span>
            <span className="movement-grid-detail-value">{value}</span>
          </div>
        ))}
        <div className="movement-grid-detail">
          <span className="movement-grid-detail-label">Status</span>
          <span className="movement-grid-detail-value">{live ? 'Live' : visit.status === 'cancelled' ? 'Cancelled' : 'Closed'}</span>
        </div>
        {(visit.clippedStart || visit.clippedEnd) && <p className="movement-grid-note">
          {visit.clippedStart ? 'Continued from previous day' : 'Continues next day'}
        </p>}
      </div>
    </li>
  );
}

const ResultSection = ({ title, children }) => (
  <section className="movement-result-section">
    <h3>{title}</h3>
    {children}
  </section>
);

const Message = ({ children }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[var(--tx2)]">{children}</div>
);

export default function MovementHistory() {
  const { timezone } = useTimezone();
  const [mode, setMode] = useState(FACE_TRACKING);
  const [employee, setEmployee] = useState(null);
  const [viewMode, setViewMode] = useState('grid');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_PAGE_SIZE);
  const [goToPage, setGoToPage] = useState('');
  const [pickedDate, setPickedDate] = useState(null); // null = today, which follows the site time zone
  const [result, setResult] = useState({ status: 'idle' });
  const requestId = useRef(0);

  const anonymous = mode === ANONYMOUS_TRACKING;
  const displayTimezone = anonymous ? 'Asia/Kolkata' : timezone;
  const today = moment.tz(displayTimezone).format('YYYY-MM-DD');
  const day = pickedDate && pickedDate <= today ? pickedDate : today;
  const isToday = day === today;
  const selectedId = anonymous ? null : employee?._id;
  const resultKey = `${mode}:${selectedId || ''}:${day}:${displayTimezone}`;
  useEffect(() => { setPage(0); setGoToPage(''); }, [resultKey]);

  const load = useCallback(async ({ quiet = false } = {}) => {
    const id = ++requestId.current;
    if (anonymous) return;
    if (!quiet) setResult({ status: 'loading', key: resultKey });
    try {
      const res = await api.get('/movement', { params: { userId: selectedId || undefined, date: day, tz: displayTimezone } });
      if (id === requestId.current) setResult({ status: 'ready', key: resultKey, data: unwrap(res) });
    } catch (error) {
      if (id !== requestId.current) return;
      const denied = error?.response?.status === 403;
      if (quiet && !denied) return; // a failed background refresh keeps the last data on screen
      setResult({ status: denied ? 'denied' : 'error', key: resultKey });
    }
  }, [anonymous, selectedId, day, displayTimezone, resultKey]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (anonymous || !isToday) return undefined;
    const timer = setInterval(() => load({ quiet: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [anonymous, isToday, load]);

  const status = result.key === resultKey ? result.status : 'loading';
  const data = status === 'ready' ? result.data : null;
  const zoneLabel = anonymous ? 'IST' : moment.tz(displayTimezone).zoneAbbr();
  const cameras = data?.timePerCamera || [];
  const maxCameraSec = Math.max(1, ...cameras.map((camera) => camera.totalSec));
  const visits = data?.visits || [];
  const pageCount = Math.max(1, Math.ceil(visits.length / rowsPerPage));
  const visiblePage = Math.min(page, pageCount - 1);
  const pageVisits = visits.slice(visiblePage * rowsPerPage, (visiblePage + 1) * rowsPerPage);
  const firstPageButton = Math.max(0, Math.min(visiblePage - 2, pageCount - 5));
  const pageButtons = Array.from({ length: Math.min(5, pageCount) }, (_, index) => firstPageButton + index);
  const path = visits.filter((visit, index) => visit.cameraId !== visits[index - 1]?.cameraId);
  const currentLocation = data?.currentLocation;

  return (
    <div className="movement-history" data-face-auth={!anonymous}>
      <div className="movement-history-content">
        <div className="movement-filters movement-mode-filters" data-anonymous={anonymous}>
          <label className="min-w-0">
            <span className="movement-filter-label">Tracking mode</span>
            <select className="movement-select w-full" value={mode} onChange={event => setMode(event.target.value)}>
              {TRACKING_MODES.map(({ value, label }) => <option key={value} value={value}>{value === FACE_TRACKING ? 'With Face Auth' : label}</option>)}
            </select>
          </label>
          {!anonymous && <EmployeePicker value={employee} onChange={setEmployee} />}
          <div className="min-w-0" role="group" aria-labelledby="movement-date-label">
            <span id="movement-date-label" className="movement-filter-label">Date</span>
            <SingleDatePicker
              value={day}
              maxDate={today}
              minDate={moment.tz(displayTimezone).subtract(RETENTION_DAYS, 'days').format('YYYY-MM-DD')}
              onChange={(date) => setPickedDate(date === today ? null : date)}
            />
          </div>
          <span className="movement-timezone"><Clock3 size={14} aria-hidden="true" /> Times in {zoneLabel}</span>
        </div>

        {anonymous && <AnonymousPeople key={day} date={day} isToday={isToday} />}
        {!anonymous && status === 'loading' && (
          <Message><Loader2 className="w-7 h-7 text-[var(--brand)] motion-safe:animate-spin" /><span role="status">Loading movement history…</span></Message>
        )}

        {!anonymous && status === 'denied' && (
          <Message>You don&apos;t have permission to view this movement history.</Message>
        )}

        {!anonymous && status === 'error' && (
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

        {!anonymous && status === 'ready' && visits.length === 0 && (
          <Message>
            <span>{employee
              ? `No movement recorded for ${data.personName || employeeName(employee)} on ${moment(day).format('DD MMM YYYY')}.`
              : `No employee movement recorded on ${moment(day).format('DD MMM YYYY')}.`}</span>
            <span className="text-xs text-[var(--tx3)]">The person is tracked after being identified at an entrance camera.</span>
          </Message>
        )}

        {!anonymous && status === 'ready' && visits.length > 0 && (
          <section className="movement-section movement-results" key={resultKey} aria-labelledby="movement-employee-title">
            <div className="movement-results-header">
              <h2 id="movement-employee-title">{employee ? `${data.personName || employeeName(employee)}’s movement` : 'All employees’ movement'}</h2>
              <div className="movement-view-switch" role="group" aria-label="Movement view">
                <button type="button" aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')}>
                  <LayoutGrid size={15} aria-hidden="true" /> Grid
                </button>
                <button type="button" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>
                  <List size={15} aria-hidden="true" /> List
                </button>
              </div>
            </div>
            {employee && isToday && (
              <div className={`movement-location${currentLocation ? ' movement-location-active' : ''}`}>
                {currentLocation ? (
                  <>
                    <span className="movement-live-dot" aria-hidden="true" />
                    <span>Currently in: <strong>{currentLocation.cameraName}</strong> (since <time dateTime={currentLocation.since}>{hhmm(currentLocation.since)}</time>)</span>
                  </>
                ) : <span>Not currently seen on any camera</span>}
              </div>
            )}

            <ResultSection title="Movement timeline">
              {viewMode === 'grid' ? (
                <>
                  <ol className="movement-card-grid" aria-label="Movement visits">
                    {pageVisits.map((visit) => <MovementGridCard key={visit.visitId} visit={visit} employee={employee} isToday={isToday} />)}
                  </ol>
                </>
              ) : <ol className="movement-timeline">
                {pageVisits.map((visit, index) => {
                  const stillHere = isToday && visit.status === 'open';
                  const start = moment.parseZone(visit.start);
                  const end = moment.parseZone(visit.end);
                  const timeFormat = !stillHere && start.isSame(end, 'minute') ? 'HH:mm:ss' : 'HH:mm';
                  return (
                    <li key={visit.visitId} className="movement-visit" style={{
                      '--movement-delay': `${Math.min(index, 8) * 32}ms`,
                    }}>
                      <span className="movement-visit-time">
                        <time dateTime={visit.start}>{start.format(timeFormat)}</time> – {stillHere ? 'now' : <time dateTime={visit.end}>{end.format(timeFormat)}</time>}
                      </span>
                      <span className="movement-visit-camera">
                        <VisitPhoto images={visit.images} />
                        {!employee && <><strong>{visit.employeeName}</strong><span aria-hidden="true">·</span></>}
                        <strong>{visit.cameraName}</strong>
                        <SourceIcon source={visit.source} />
                        {visit.clippedStart && <span className="movement-visit-note">Continued from previous day</span>}
                        {visit.clippedEnd && <span className="movement-visit-note">Continues next day</span>}
                      </span>
                      <span className="movement-visit-duration">
                        <strong>{formatDuration(visit.durationSec)}</strong>
                        {stillHere && <span className="movement-still-here"><span className="movement-live-dot" aria-hidden="true" />Still here</span>}
                      </span>
                    </li>
                  );
                })}
              </ol>}
              {employee && <ol className="movement-path" aria-label="Camera path">
                {path.map((visit, index) => (
                  <li key={visit.visitId}>
                    {index > 0 && <ArrowRight size={13} aria-hidden="true" />}
                    <span>{visit.cameraName}</span>
                  </li>
                ))}
              </ol>}
            </ResultSection>

            <ResultSection title="Time spent per camera">
              <ul className="movement-camera-times">
                {cameras.map((camera, index) => (
                  <li key={camera.cameraId} style={{
                    '--movement-delay': `${Math.min(index, 8) * 38}ms`,
                  }}>
                    <span className="movement-camera-label">{camera.cameraName}</span>
                    <div className="movement-camera-track" aria-hidden="true">
                      <div className="movement-camera-bar" style={{ width: `${Math.min(100, camera.totalSec / maxCameraSec * 100)}%` }} />
                    </div>
                    <strong className="movement-camera-duration">{formatDuration(camera.totalSec)}</strong>
                  </li>
                ))}
              </ul>
              <div className="movement-total">
                <span>Total tracked: </span>
                <strong>{formatDuration(data.totalTrackedSec)}</strong>
              </div>
            </ResultSection>
            <div className="movement-results-footer">
              <span className="movement-total-logs">Total Logs <strong>{visits.length}</strong></span>
              <nav className="movement-page-buttons" aria-label="Movement pages">
                <button type="button" aria-label="Previous page" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}><ChevronLeft size={16} /></button>
                {pageButtons.map((number) => (
                  <button type="button" key={number} aria-label={`Page ${number + 1}`} aria-current={number === visiblePage ? 'page' : undefined}
                    onClick={() => setPage(number)}>{number + 1}</button>
                ))}
                <button type="button" aria-label="Next page" disabled={visiblePage >= pageCount - 1} onClick={() => setPage(visiblePage + 1)}><ChevronRight size={16} /></button>
              </nav>
              <div className="movement-page-options">
                <form onSubmit={(event) => {
                  event.preventDefault();
                  const target = Number(goToPage);
                  if (Number.isInteger(target) && target >= 1 && target <= pageCount) {
                    setPage(target - 1);
                    setGoToPage('');
                  }
                }}>
                  <label htmlFor="movement-go-to-page">Go to:</label>
                  <input id="movement-go-to-page" type="number" min="1" max={pageCount} value={goToPage}
                    onChange={(event) => setGoToPage(event.target.value)} placeholder="Page" />
                  <button type="submit" disabled={!goToPage}>Go</button>
                </form>
                <label htmlFor="movement-rows-per-page">Rows:</label>
                <select id="movement-rows-per-page" value={rowsPerPage} onChange={(event) => {
                  setRowsPerPage(Number(event.target.value));
                  setPage(0);
                  setGoToPage('');
                }}>
                  {[12, 24, 48].map((count) => <option key={count} value={count}>{count}</option>)}
                </select>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
