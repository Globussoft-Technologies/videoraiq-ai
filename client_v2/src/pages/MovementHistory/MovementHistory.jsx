import React, { useCallback, useEffect, useRef, useState } from 'react';
import moment from 'moment-timezone';
import { ArrowRight, ChartBar, ChevronDown, Clock3, Footprints, Loader2, MapPin, RefreshCw, ScanFace, Shirt, UserRound } from 'lucide-react';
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
 * recorded: GET /movement?userId&date&tz. Selecting an employee does not start
 * tracking. Times come back formatted in the site time zone, so they are shown
 * as-is (parseZone), never re-converted.
 */
const REFRESH_MS = 60_000; // today only
const RETENTION_DAYS = 90; // server keeps visits this long (movement.model.js)

export { formatDuration } from './movementHistoryFormat';
const employeeName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.userName || 'Unnamed';
const cameraColors = ['var(--blue)', 'var(--violet)', '#0d9488', '#db2777', '#d97706'];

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
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-labelledby="movement-employee-label movement-employee-value"
        aria-expanded={open}
        className="movement-employee-button"
      >
        <UserRound size={15} aria-hidden="true" />
        <span id="movement-employee-value" className="flex-1 truncate text-left">
          {value ? `${employeeName(value)}${value.emp_id ? ` (${value.emp_id})` : ''}` : 'Select an employee'}
        </span>
        <ChevronDown className={`w-4 h-4 text-[var(--tx3)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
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

const Section = ({ title, icon: Icon, children }) => (
  <section className="movement-section">
    <h2 className="movement-section-heading"><Icon size={17} aria-hidden="true" />{title}</h2>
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

  const load = useCallback(async ({ quiet = false } = {}) => {
    const id = ++requestId.current;
    if (!selectedId) return;
    if (!quiet) setResult({ status: 'loading', key: resultKey });
    try {
      const res = await api.get('/movement', { params: { userId: selectedId, date: day, tz: displayTimezone } });
      if (id === requestId.current) setResult({ status: 'ready', key: resultKey, data: unwrap(res) });
    } catch (error) {
      if (id !== requestId.current) return;
      const denied = error?.response?.status === 403;
      if (quiet && !denied) return; // a failed background refresh keeps the last data on screen
      setResult({ status: denied ? 'denied' : 'error', key: resultKey });
    }
  }, [selectedId, day, displayTimezone, resultKey]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!selectedId || !isToday) return undefined;
    const timer = setInterval(() => load({ quiet: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [selectedId, isToday, load]);

  const status = result.key === resultKey ? result.status : 'loading';
  const data = status === 'ready' ? result.data : null;
  const zoneLabel = anonymous ? 'IST' : moment.tz(displayTimezone).zoneAbbr();
  const cameras = data?.timePerCamera || [];
  const maxCameraSec = Math.max(1, ...cameras.map((camera) => camera.totalSec));
  const visits = data?.visits || [];
  const cameraVisitOrder = new Set(visits.map((visit) => visit.cameraId));
  const colorsByCamera = new Map(Array.from(cameraVisitOrder, (cameraId, index) => [
    cameraId, cameraColors[index % cameraColors.length],
  ]));
  const path = visits.filter((visit, index) => visit.cameraId !== visits[index - 1]?.cameraId);
  const currentLocation = data?.currentLocation;

  return (
    <div className="movement-history">
      <div className="movement-history-content">
        <div className="movement-filters movement-mode-filters" data-anonymous={anonymous}>
          <label className="min-w-0">
            <span className="movement-filter-label">Tracking mode</span>
            <select className="movement-select w-full" value={mode} onChange={event => setMode(event.target.value)}>
              {TRACKING_MODES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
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
        {!anonymous && !employee && <Message>Select an employee to see their movement.</Message>}

        {selectedId && status === 'loading' && (
          <Message><Loader2 className="w-7 h-7 text-[var(--brand)] motion-safe:animate-spin" /><span role="status">Loading movement history…</span></Message>
        )}

        {selectedId && status === 'denied' && (
          <Message>You don&apos;t have permission to view this movement history.</Message>
        )}

        {selectedId && status === 'error' && (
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

        {selectedId && status === 'ready' && visits.length === 0 && (
          <Message>
            <span>No movement recorded for {data.personName || employeeName(employee)} on {moment(day).format('DD MMM YYYY')}.</span>
            <span className="text-xs text-[var(--tx3)]">The person is tracked after being identified at an entrance camera.</span>
          </Message>
        )}

        {selectedId && status === 'ready' && visits.length > 0 && (
          <div className="movement-results" key={resultKey}>
            {isToday && (
              <div className={`movement-location${currentLocation ? ' movement-location-active' : ''}`}>
                <span className="movement-location-icon"><MapPin size={19} aria-hidden="true" /></span>
                {currentLocation ? (
                  <div className="min-w-0">
                    <div className="movement-location-label"><span className="movement-live-dot" />Currently in</div>
                    <strong>{currentLocation.cameraName}</strong>
                    <span className="movement-location-since">Since {hhmm(currentLocation.since)}</span>
                  </div>
                ) : <span>Not currently seen on any camera</span>}
              </div>
            )}

            <Section title="Movement timeline" icon={Footprints}>
              <ol className="movement-timeline">
                {data.visits.map((visit, index) => {
                  const stillHere = isToday && visit.status === 'open';
                  const start = moment.parseZone(visit.start);
                  const end = moment.parseZone(visit.end);
                  const timeFormat = !stillHere && start.isSame(end, 'minute') ? 'HH:mm:ss' : 'HH:mm';
                  return (
                    <li key={visit.visitId} className="movement-visit" style={{
                      '--camera-color': colorsByCamera.get(visit.cameraId),
                      '--movement-delay': `${Math.min(index, 8) * 32}ms`,
                    }}>
                      <span className="movement-visit-marker" aria-hidden="true" />
                      <span className="movement-visit-time">
                        <time dateTime={visit.start}>{start.format(timeFormat)}</time> – {stillHere ? 'now' : <time dateTime={visit.end}>{end.format(timeFormat)}</time>}
                      </span>
                      <span className="movement-visit-camera">
                        <strong>{visit.cameraName}</strong>
                        <SourceIcon source={visit.source} />
                        {visit.clippedStart && <span className="movement-visit-note">Continued from previous day</span>}
                        {visit.clippedEnd && <span className="movement-visit-note">Continues next day</span>}
                      </span>
                      <span className="movement-visit-duration">
                        <strong>{formatDuration(visit.durationSec)}</strong>
                        {stillHere && <span className="movement-still-here">Still here</span>}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <ol className="movement-path" aria-label="Camera path">
                {path.map((visit, index) => (
                  <li key={visit.visitId} style={{ '--camera-color': colorsByCamera.get(visit.cameraId) }}>
                    {index > 0 && <ArrowRight size={13} aria-hidden="true" />}
                    <span>{visit.cameraName}</span>
                  </li>
                ))}
              </ol>
            </Section>

            <Section title="Time spent per camera" icon={ChartBar}>
              <ul className="movement-camera-times">
                {cameras.map((camera, index) => (
                  <li key={camera.cameraId} style={{
                    '--camera-color': colorsByCamera.get(camera.cameraId),
                    '--movement-delay': `${Math.min(index, 8) * 38}ms`,
                  }}>
                    <span className="movement-camera-label"><span className="movement-camera-dot" />{camera.cameraName}</span>
                    <div className="movement-camera-track" aria-hidden="true">
                      <div className="movement-camera-bar" style={{ width: `${Math.min(100, camera.totalSec / maxCameraSec * 100)}%` }} />
                    </div>
                    <strong className="movement-camera-duration">{formatDuration(camera.totalSec)}</strong>
                  </li>
                ))}
              </ul>
              <div className="movement-total">
                <span><Clock3 size={16} aria-hidden="true" />Total tracked</span>
                <strong>{formatDuration(data.totalTrackedSec)}</strong>
              </div>
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
