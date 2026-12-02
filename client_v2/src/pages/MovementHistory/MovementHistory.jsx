import React, { useCallback, useEffect, useRef, useState } from 'react';
import moment from 'moment-timezone';
import { ChevronDown, Loader2, MapPin, RefreshCw, ScanFace, Shirt } from 'lucide-react';
import api, { unwrap } from '@/helpers/client';
import { getAuthorizedUsers } from '@/api/administer';
import { useTimezone } from '@/context/TimezoneContext';
import SingleDatePicker from '@/components/SingleDatePicker';

/**
 * Movement History (Person Movement Tracking). Reads visits the AI already
 * recorded: GET /movement?userId&date&tz. Selecting an employee does not start
 * tracking. Times come back formatted in the site time zone, so they are shown
 * as-is (parseZone), never re-converted.
 */
const REFRESH_MS = 60_000; // today only
const RETENTION_DAYS = 90; // server keeps visits this long (movement.model.js)

export function formatDuration(totalSec) {
  if (totalSec < 60) return `${totalSec}s`;
  const minutes = Math.floor(totalSec / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
const hhmm = (iso) => moment.parseZone(iso).format('HH:mm');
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
    <div className="relative w-full md:w-72" ref={ref}>
      <label className="text-xs text-[var(--tx3)] block mb-1">Employee</label>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full h-10 px-3 rounded-md bg-[var(--bg1solid)] border border-[var(--bd)] text-xs flex justify-between items-center text-[var(--tx)] cursor-pointer"
      >
        <span className="truncate">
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
      <Icon className="w-3.5 h-3.5" />
    </span>
  );
}

const Section = ({ title, children }) => (
  <div className="bg-[var(--bg2)] border border-[var(--bd)] rounded-lg p-4">
    <h3 className="text-xs font-semibold tracking-wide text-[var(--tx3)] uppercase mb-3">{title}</h3>
    {children}
  </div>
);

const Message = ({ children }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[var(--tx2)]">{children}</div>
);

export default function MovementHistory() {
  const { timezone } = useTimezone();
  const [employee, setEmployee] = useState(null);
  const [pickedDate, setPickedDate] = useState(null); // null = today, which follows the site time zone
  const [result, setResult] = useState({ status: 'idle' });
  const requestId = useRef(0);

  const today = moment.tz(timezone).format('YYYY-MM-DD');
  const day = pickedDate || today;
  const isToday = day === today;

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!employee) return;
    const id = ++requestId.current;
    if (!quiet) setResult({ status: 'loading' });
    try {
      const res = await api.get('/movement', { params: { userId: employee._id, date: day, tz: timezone } });
      if (id === requestId.current) setResult({ status: 'ready', data: unwrap(res) });
    } catch (error) {
      if (id !== requestId.current) return;
      const denied = error?.response?.status === 403;
      if (quiet && !denied) return; // a failed background refresh keeps the last data on screen
      setResult({ status: denied ? 'denied' : 'error' });
    }
  }, [employee, day, timezone]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!employee || !isToday) return undefined;
    const timer = setInterval(() => load({ quiet: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [employee, isToday, load]);

  const data = result.data;
  const zoneLabel = moment.tz(timezone).zoneAbbr();
  const maxCameraSec = Math.max(1, ...(data?.timePerCamera || []).map((c) => c.totalSec));
  const path = (data?.visits || [])
    .map((v) => v.cameraName)
    .filter((name, i, names) => name !== names[i - 1]);

  return (
    <div className="p-3 sm:p-4 lg:p-[22px] flex flex-col gap-3 sm:gap-[18px] min-h-full">
      <div className="w-full flex flex-1 flex-col bg-[var(--bg1)] border border-[var(--bd)] rounded-[16px] p-4 sm:p-5 space-y-4">
        <div className="bg-[var(--bg2)] border border-[var(--bd)] p-3 rounded-lg flex flex-col md:flex-row md:items-end gap-3">
          <EmployeePicker value={employee} onChange={setEmployee} />
          <div className="w-full md:w-44">
            <label className="text-xs text-[var(--tx3)] block mb-1">Date</label>
            <SingleDatePicker
              value={day}
              maxDate={today}
              minDate={moment.tz(timezone).subtract(RETENTION_DAYS, 'days').format('YYYY-MM-DD')}
              onChange={(date) => setPickedDate(date === today ? null : date)}
            />
          </div>
          <span className="text-[11px] text-[var(--tx3)] md:ml-auto md:mb-3">Times in {zoneLabel}</span>
        </div>

        {!employee && <Message>Select an employee to see their movement.</Message>}

        {employee && result.status === 'loading' && (
          <Message><Loader2 className="w-7 h-7 text-[var(--brand)] animate-spin" /></Message>
        )}

        {employee && result.status === 'denied' && (
          <Message>You don&apos;t have permission to view this employee&apos;s movement.</Message>
        )}

        {employee && result.status === 'error' && (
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

        {employee && result.status === 'ready' && data.visits.length === 0 && (
          <Message>
            <span>No movement recorded for {data.personName || employeeName(employee)} on {moment(day).format('DD MMM YYYY')}.</span>
            <span className="text-xs text-[var(--tx3)]">The person is tracked after being identified at an entrance camera.</span>
          </Message>
        )}

        {employee && result.status === 'ready' && data.visits.length > 0 && (
          <>
            {isToday && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] text-sm text-[var(--tx)]">
                <MapPin className="w-4 h-4 text-[var(--brand)]" />
                {data.currentLocation
                  ? <span>Currently in: <b>{data.currentLocation.cameraName}</b> (since {hhmm(data.currentLocation.since)})</span>
                  : <span className="text-[var(--tx3)]">Not currently seen on any camera</span>}
              </div>
            )}

            <Section title="Movement timeline">
              <div className="divide-y divide-[var(--bd)]">
                {data.visits.map((visit) => {
                  const stillHere = isToday && visit.status === 'open';
                  return (
                    <div key={visit.visitId} className="py-2 grid grid-cols-[110px_1fr_auto] sm:grid-cols-[130px_1fr_auto] items-center gap-3 text-sm">
                      <span className="tabular-nums text-[var(--tx2)]">{hhmm(visit.start)} – {stillHere ? 'now' : hhmm(visit.end)}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[var(--tx)] min-w-0">
                        <span className="truncate">{visit.cameraName}</span>
                        <SourceIcon source={visit.source} />
                        {visit.clippedStart && <span className="text-[11px] text-[var(--tx3)]">continued from previous day</span>}
                        {visit.clippedEnd && <span className="text-[11px] text-[var(--tx3)]">continues next day</span>}
                      </span>
                      <span className="tabular-nums text-[var(--tx2)] text-right">
                        {formatDuration(visit.durationSec)}
                        {stillHere && <span className="text-[11px] text-[var(--tx3)]"> (still here)</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-[var(--tx3)] break-words">{path.join(' → ')}</p>
            </Section>

            <Section title="Time spent per camera">
              <div className="space-y-2">
                {data.timePerCamera.map((camera) => (
                  <div key={camera.cameraId} className="grid grid-cols-[minmax(90px,160px)_1fr_auto] items-center gap-3 text-sm">
                    <span className="truncate text-[var(--tx)]" title={camera.cameraName}>{camera.cameraName}</span>
                    <div className="h-2.5 rounded-full bg-[var(--bg1)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[var(--blue)] to-[var(--violet)]"
                        style={{ width: `${Math.max(1, (camera.totalSec / maxCameraSec) * 100)}%` }}
                      />
                    </div>
                    <span className="tabular-nums text-[var(--tx2)] text-right">{formatDuration(camera.totalSec)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-[var(--tx2)]">Total tracked: <b>{formatDuration(data.totalTrackedSec)}</b></p>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
