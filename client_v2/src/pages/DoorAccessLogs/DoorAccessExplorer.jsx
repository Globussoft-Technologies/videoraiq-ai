import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import moment from 'moment-timezone';
import { Activity, ChevronDown, ChevronLeft, ChevronRight, DoorOpen, Search, ShieldAlert, ShieldOff, UserRound, UserRoundSearch, UsersRound } from 'lucide-react';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import ImageWithLoader from '@/pages/AttendanceLogs/components/ImageWithLoader';
import { authorizedUsers } from '@/pages/RegisterUser/Api';
import { ACCESS_TYPES, cameraName, doorAccessImageUrl, doorAccessProfileImage, nvrName } from './doorAccessFiles';

const muted = 'text-[var(--tx2)]';
const field = 'min-w-0 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-violet-500';
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500';
const count = new Intl.NumberFormat();
const doorName = row => row.zoneName || row.zone || 'Door unavailable';
const LOG_PAGE_SIZE = 10;
const incidentIcons = {
  unknown_person: UserRoundSearch,
  not_allowed: ShieldOff,
  tailgating: UsersRound,
};

function PreviewOverlay(props) {
  return createPortal(<div className="relative z-[10040]"><ImagePreviewModal {...props} /></div>, document.body);
}

function ExplorerAvatar({ sources, icon: Icon, incidents, initials, label }) {
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState(null);
  const src = sources[index];
  return src ? <>
    <button type="button" aria-label={`Preview picture of ${label}`} title="Preview picture" onClick={event => setPreview({ src, trigger: event.currentTarget })}
      className={`size-10 shrink-0 cursor-pointer rounded-xl ${focus}`}>
      <ImageWithLoader key={src} src={src} alt="" onError={() => setIndex(value => value + 1)}
        className="size-full rounded-xl" imgClassName="size-full object-cover" />
    </button>
    {preview && <PreviewOverlay previewImage={preview.src} imageAlt={`Picture of ${label}`} onClose={() => {
      setPreview(null);
      preview.trigger.focus();
    }} />}
  </> : (
    <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-br text-xs font-bold text-white ${incidents ? 'from-rose-600 to-fuchsia-700' : 'from-emerald-600 to-cyan-700'}`}>
      {initials || <Icon size={16} />}
    </span>
  );
}

function buildGroups(rows, unauthorized, door, search) {
  const groups = new Map();
  for (const row of rows) {
    if (door && doorName(row) !== door) continue;
    if (row.timeOfIncident == null || row.timeOfIncident === '') continue;
    const time = moment.utc(row.timeOfIncident).valueOf();
    if (!Number.isFinite(time)) continue;
    const reason = row.accessType && row.accessType !== 'authorized' && Object.hasOwn(ACCESS_TYPES, row.accessType)
      ? row.accessType : 'unclassified';
    const key = unauthorized ? reason : row.personId ? `person:${row.personId}` : `event:${row._id}`;
    const label = unauthorized ? ACCESS_TYPES[reason] || 'Unclassified incident' : row.personName?.trim() || 'Employee name unavailable';
    const group = groups.get(key) || { key, label, personId: unauthorized ? null : row.personId, events: [], doors: new Set() };
    group.events.push({ row, time });
    group.doors.add(doorName(row));
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => [group.label, group.personId].filter(Boolean).join(' ').toLowerCase().includes(search));
}

const doorColors = ['#8200db', '#047857', '#0369a1', '#be185d', '#b45309'];
const dayBands = [
  { label: 'Morning', start: 0, end: 12, style: 'bg-orange-500/15' },
  { label: 'Afternoon', start: 12, end: 16, style: 'bg-sky-500/20' },
  { label: 'Evening', start: 16, end: 24, style: 'bg-purple-500/25' },
];

function DayActivity({ events, timezone, unauthorized }) {
  const [selectedDay, setSelectedDay] = useState(null);
  const [activeGroup, setActiveGroup] = useState(null);
  const [page, setPage] = useState(0);
  const [focusedRow, setFocusedRow] = useState(null);
  const days = new Map();
  for (const event of events) {
    const day = moment.tz(event.time, timezone).format('YYYY-MM-DD');
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(event);
  }
  const day = days.has(selectedDay) ? selectedDay : [...days.keys()].at(-1);
  const visible = days.get(day);
  const hour = time => {
    const local = moment.tz(time, timezone);
    return local.hour() + local.minute() / 60 + local.second() / 3600;
  };
  let start = 8;
  let end = 20;
  for (const { time } of visible) {
    const pair = Math.floor(hour(time) / 2) * 2;
    start = Math.min(start, pair);
    end = Math.max(end, pair + 2);
  }
  const position = value => (value - start) / (end - start) * 100;
  const doors = [...new Set(visible.map(({ row }) => doorName(row)))];
  const colors = new Map(doors.map((door, index) => [door, doorColors[index % doorColors.length]]));
  const dots = visible.map(({ row, time }, index) => ({ row, time, index, x: position(hour(time)) }))
    .sort((a, b) => a.x - b.x);
  const groups = [];
  for (const dot of dots) {
    const previous = groups.at(-1);
    if (previous && dot.x - previous.x < 14) previous.dots.push(dot);
    else groups.push({ x: dot.x, dots: [dot] });
  }
  const ticks = Array.from({ length: (end - start) / 2 + 1 }, (_, index) => start + index * 2);
  const active = groups.find(group => group.dots[0].row._id === activeGroup);
  const activeEvents = new Set(active?.dots.map(({ row }) => row._id));
  const focusGroup = group => {
    setActiveGroup(group.dots[0].row._id);
    const first = group.dots.reduce((earliest, dot) => dot.index < earliest.index ? dot : earliest);
    setPage(Math.floor(first.index / LOG_PAGE_SIZE));
    setFocusedRow(first.row._id);
  };

  return <>
    <section className="min-w-0 px-4 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold">Day timeline</h4>
        {days.size > 1 && <select aria-label="Timeline day" className={field} value={day} onChange={event => {
          setSelectedDay(event.target.value);
          setActiveGroup(null);
          setPage(0);
          setFocusedRow(null);
        }}>
          {[...days.keys()].reverse().map(value => <option key={value} value={value}>{moment(value, 'YYYY-MM-DD').format('DD MMM YYYY')}</option>)}
        </select>}
      </div>
      <p className={`mt-1 text-xs ${muted}`}>Select a numbered dot for one event or an event-count badge for nearby events.</p>
      <div className="mt-3 overflow-x-auto">
        <div className="min-w-[560px]">
          <div className="relative rounded-2xl border border-violet-500/20 bg-violet-500/5">
            <div className="pointer-events-none absolute inset-y-0 inset-x-7 overflow-hidden" aria-hidden="true">
              {dayBands.map(band => {
                const left = Math.max(start, band.start);
                const right = Math.min(end, band.end);
                return right > left && <div key={band.label} className={`absolute inset-y-0 px-2 pt-2 text-[11px] font-semibold ${muted} ${band.style}`}
                  style={{ left: `${position(left)}%`, width: `${position(right) - position(left)}%` }}>{band.label}</div>;
              })}
            </div>
            <div className="relative mt-7 px-7">
              <div className="relative h-14">
                <div aria-hidden="true" className="absolute inset-x-0 top-[23px] h-1 rounded-full bg-violet-500/20" />
                {dots.length > 1 && <div aria-hidden="true" className="absolute top-[23px] h-1 rounded-full bg-linear-to-r from-emerald-500 via-cyan-500 to-violet-600"
                  style={{ left: `${dots[0].x}%`, right: `${100 - dots.at(-1).x}%` }} />}
                {groups.map(group => {
                  const { row, time, index } = group.dots[0];
                  const single = group.dots.length === 1;
                  const firstTime = moment.tz(time, timezone).format('HH:mm:ss');
                  const lastTime = moment.tz(group.dots.at(-1).time, timezone).format('HH:mm:ss');
                  const label = single ? `Event ${index + 1} · ${firstTime} · ${doorName(row)}`
                    : `${group.dots.length} events · ${firstTime}–${lastTime}`;
                  return <button type="button" key={row._id} aria-label={label} title={label} aria-pressed={activeGroup === row._id}
                    onClick={() => focusGroup(group)}
                    className={`absolute top-[11px] grid h-7 min-w-7 -translate-x-1/2 cursor-pointer place-items-center whitespace-nowrap rounded-full border-2 border-white px-1 text-[9px] font-bold text-white shadow-md ring-1 ring-violet-800 aria-pressed:ring-4 ${focus}`}
                    style={{ left: `${group.x}%`, backgroundColor: single ? colors.get(doorName(row)) : '#6d28d9' }}>
                    {single ? index + 1 : `${count.format(group.dots.length)} events`}
                  </button>;
                })}
              </div>
            </div>
          </div>
          <div className={`relative mx-7 mt-2 h-4 text-[11px] ${muted}`} aria-hidden="true">
            {ticks.map(tick => <span key={tick} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${position(tick)}%` }}>
              {String(tick).padStart(2, '0')}:00
            </span>)}
          </div>
        </div>
      </div>
      <ul aria-label="Door colors" className="mt-3 flex flex-wrap gap-2">
        {doors.map(door => <li key={door} className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
          style={{ borderColor: colors.get(door), backgroundColor: `${colors.get(door)}18` }}>
          <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: colors.get(door) }} />{door}
        </li>)}
      </ul>
    </section>
    <AccessLog key={day} events={visible} timezone={timezone} unauthorized={unauthorized} activeEvents={activeEvents} doorColorMap={colors}
      page={page} focusedRow={focusedRow} onPageChange={value => { setPage(value); setFocusedRow(null); }}
      summary={`${count.format(visible.length)} ${unauthorized ? 'incidents' : 'detections'} · ${moment(day, 'YYYY-MM-DD').format('DD MMM YYYY')}${activeEvents.size ? ` · ${count.format(activeEvents.size)} highlighted` : ''}`} />
  </>;
}

function AccessLog({ events, timezone, unauthorized, summary, activeEvents, doorColorMap, page, focusedRow, onPageChange }) {
  const [preview, setPreview] = useState(null);
  const pageCount = Math.ceil(events.length / LOG_PAGE_SIZE);
  const currentPage = Math.min(page, pageCount - 1);
  const offset = currentPage * LOG_PAGE_SIZE;
  const snapshots = events.flatMap(({ row }, index) => {
    const src = doorAccessImageUrl(row.Image);
    return src ? [{ id: row._id, src, number: index + 1 }] : [];
  });
  const previewIndex = preview ? snapshots.findIndex(({ id }) => id === preview.id) : -1;
  const photo = snapshots[previewIndex];
  useEffect(() => {
    if (focusedRow != null) document.getElementById(`door-access-row-${focusedRow}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [focusedRow, currentPage]);
  return <section className="border-t border-[var(--bd)] p-4">
    <h3 className="font-bold">{unauthorized ? 'Incident log' : 'Detection log'}</h3>
    <p className={`mt-1 text-xs ${muted}`} aria-live="polite">{summary}</p>
    <div key={currentPage} className="mt-3 max-h-80 overflow-auto">
      <table className="w-full min-w-[560px] border-separate border-spacing-y-1 text-left text-sm">
        <thead className={`sticky top-0 z-10 bg-[var(--bg1solid)] text-xs ${muted}`}>
          <tr>{['S.No.', 'Time', 'Door and device', 'Since previous', 'Snapshot'].map(label => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr>
        </thead>
        <tbody>
          {events.slice(offset, offset + LOG_PAGE_SIZE).map(({ row, time }, pageIndex) => {
            const index = offset + pageIndex;
            const stamp = moment.tz(time, timezone);
            const snapshot = doorAccessImageUrl(row.Image);
            const device = [cameraName(row), nvrName(row)].filter(Boolean).join(' · ');
            const door = doorName(row);
            const color = doorColorMap.get(door);
            const elapsed = index ? moment.duration(time - events[index - 1].time) : null;
            const gap = elapsed && (elapsed.asHours() >= 1
              ? `${Math.floor(elapsed.asHours())}h ${elapsed.minutes()}m`
              : `${elapsed.minutes() ? `${elapsed.minutes()}m ` : ''}${elapsed.seconds()}s`);
            return <tr key={row._id} id={`door-access-row-${row._id}`}
              className={`scroll-mt-10 ${activeEvents.has(row._id) ? 'bg-violet-500/25' : 'bg-violet-500/[0.08]'}`}>
              <td className="rounded-l-xl px-2 py-2">
                <span className="inline-grid size-7 place-items-center rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: color }}>{index + 1}</span>
              </td>
              <td className="whitespace-nowrap px-2 py-2 font-bold"><time dateTime={stamp.toISOString()}>{stamp.format('HH:mm:ss')}</time></td>
              <td className="px-2 py-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium" style={{ borderColor: color, backgroundColor: `${color}18` }}>
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />{door}
                </span>
                {device && <span className={`mt-0.5 block text-xs ${muted}`}>{device}</span>}
              </td>
              <td className={`whitespace-nowrap px-2 py-2 text-xs ${muted}`}>
                <span className={`rounded-full px-2 py-0.5 font-semibold ${index ? 'bg-amber-500/20' : 'bg-emerald-500/20'}`}>
                  {index ? `+${gap}` : unauthorized ? 'First incident' : 'First entry'}
                </span>
              </td>
              <td className="rounded-r-lg px-2 py-2">
                {snapshot && <button type="button" aria-label={`Preview event ${index + 1} snapshot`}
                  className={`block cursor-pointer rounded-md ${focus}`}
                  onClick={event => setPreview({ id: row._id, trigger: event.currentTarget })}>
                  <ImageWithLoader src={snapshot} alt="" className="h-8 w-11 rounded-md" imgClassName="size-full object-cover" />
                </button>}
              </td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    <nav aria-label="Log pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bd)] pt-3">
      <p aria-live="polite" className={`text-xs ${muted}`}>{offset + 1}–{Math.min(offset + LOG_PAGE_SIZE, events.length)} of {count.format(events.length)} events</p>
      <div className="flex items-center gap-2">
        <button type="button" disabled={currentPage === 0} onClick={() => onPageChange(currentPage - 1)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--bd)] px-2 py-1.5 text-xs font-semibold hover:bg-[var(--bg2)] disabled:cursor-not-allowed disabled:opacity-40 ${focus}`}>
          <ChevronLeft size={14} aria-hidden="true" />Previous
        </button>
        <span className={`text-xs tabular-nums ${muted}`}>{currentPage + 1} / {pageCount}</span>
        <button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => onPageChange(currentPage + 1)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--bd)] px-2 py-1.5 text-xs font-semibold hover:bg-[var(--bg2)] disabled:cursor-not-allowed disabled:opacity-40 ${focus}`}>
          Next<ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
    </nav>
    {photo && <PreviewOverlay previewImage={photo.src} imageKey={photo.id} imageAlt={`Door access snapshot for event ${photo.number}`}
      position={previewIndex + 1} total={snapshots.length} hasPrevious={previewIndex > 0} hasNext={previewIndex + 1 < snapshots.length}
      onPrevious={() => setPreview(current => ({ ...current, id: snapshots[previewIndex - 1].id }))}
      onNext={() => setPreview(current => ({ ...current, id: snapshots[previewIndex + 1].id }))}
      onClose={() => {
      setPreview(null);
      preview.trigger.focus();
    }} />}
  </section>;
}

export default function DoorAccessExplorer({ authorized, unauthorized, timezone }) {
  const [mode, setMode] = useState('authorized');
  const [query, setQuery] = useState('');
  const [door, setDoor] = useState('');
  const [selectedKey, setSelectedKey] = useState(null);
  const [profilePhotos, setProfilePhotos] = useState({});
  useEffect(() => {
    let active = true;
    const ids = [...new Set(authorized.map(row => String(row.personId || '')).filter(id => /^[a-f0-9]{24}$/i.test(id)))];
    async function loadPhotos() {
      const photos = {};
      for (let offset = 0; active && offset < ids.length; offset += 100) {
        const personIds = ids.slice(offset, offset + 100);
        try {
          const result = await authorizedUsers(0, personIds.length, '', { personIds });
          for (const person of result.body?.data?.users || []) {
            const src = doorAccessProfileImage(person);
            if (src) photos[person._id] = src;
          }
        } catch {
          break;
        }
      }
      if (active) setProfilePhotos(photos);
    }
    if (ids.length) loadPhotos();
    return () => { active = false; };
  }, [authorized]);
  const incidents = mode === 'unauthorized';
  const rows = incidents ? unauthorized : authorized;
  const doors = useMemo(() => [...new Set(rows.map(doorName))].sort((a, b) => a.localeCompare(b)), [rows]);
  const selectedDoor = doors.includes(door) ? door : '';
  const groups = useMemo(() => {
    const items = buildGroups(rows, incidents, selectedDoor, query.trim().toLowerCase());
    for (const item of items) item.events.sort((a, b) => a.time - b.time);
    return items.sort((a, b) => b.events.length - a.events.length || a.label.localeCompare(b.label));
  }, [rows, incidents, selectedDoor, query]);
  const selected = groups.find(group => group.key === selectedKey) || groups[0];

  return <section className="grid min-w-0 self-start overflow-hidden rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] shadow-sm lg:col-span-12" aria-label="Door access event explorer">
    <header className="flex flex-wrap items-center justify-between gap-3 bg-linear-to-r from-violet-800 via-fuchsia-800 to-rose-800 p-3 text-white sm:px-4">
      <div className="flex items-center gap-3">
        <Activity aria-hidden="true" size={22} />
        <div><h2 className="text-lg font-bold">Access event explorer</h2><p className="text-xs text-white/85">Timeline and event logs · {timezone}</p></div>
      </div>
      <div role="group" aria-label="Access outcome" className="flex flex-wrap gap-1 rounded-xl bg-black/15 p-1">
        {['authorized', 'unauthorized'].map(value => <button key={value} type="button" aria-pressed={mode === value}
          onClick={() => { if (mode !== value) { setMode(value); setQuery(''); setDoor(''); setSelectedKey(null); } }}
          className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${focus} ${mode === value ? 'bg-white text-violet-950' : 'text-white hover:bg-white/15'}`}>
          {value}
        </button>)}
      </div>
    </header>
    <div className="grid min-w-0 min-[900px]:grid-cols-[minmax(220px,1fr)_minmax(0,2.65fr)]">
      <section className="min-w-0 border-b border-[var(--bd)] p-4 min-[900px]:border-b-0 min-[900px]:border-r">
        <h3 className="font-bold">{incidents ? 'Incident reasons' : 'Employees'}</h3>
        <div className="relative mt-3">
          <Search size={15} aria-hidden="true" className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${muted}`} />
          <input type="search" value={query} onChange={event => setQuery(event.target.value)}
            aria-label={incidents ? 'Search incident reasons' : 'Search employees by name or ID'}
            placeholder={incidents ? 'Search reasons' : 'Search name or ID'} className={`${field} w-full pl-9`} />
        </div>
        <div className="mb-3 mt-2">
          <div className="relative min-w-0">
            <DoorOpen size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-violet-600 dark:text-violet-300" />
            <select aria-label="Filter by door" className={`${field} w-full cursor-pointer appearance-none truncate pl-8 pr-7 hover:border-violet-400`} value={selectedDoor} onChange={event => setDoor(event.target.value)}>
              <option value="">All doors</option>
              {doors.map(value => <option key={value}>{value}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 ${muted}`} />
          </div>
        </div>
        <ul className="max-h-96 space-y-2 overflow-y-auto p-1">
          {groups.map(group => {
            const snapshot = incidents ? '' : group.events.findLast(({ row }) => doorAccessImageUrl(row.Image))?.row.Image;
            const sources = [...new Set([profilePhotos[group.personId], doorAccessImageUrl(snapshot)].filter(Boolean))];
            const initials = !incidents && group.label !== 'Employee name unavailable'
              ? group.label.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() : '';
            return <li key={group.key}
              className={`flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 ${selected?.key === group.key ? 'border-violet-500 bg-violet-500/10' : 'border-[var(--bd)] bg-[var(--bg2)] hover:border-violet-400'}`}>
              <ExplorerAvatar key={JSON.stringify(sources)} sources={sources} icon={incidents ? incidentIcons[group.key] || ShieldAlert : UserRound}
                incidents={incidents} initials={initials} label={group.label} />
              <button type="button" aria-pressed={selected?.key === group.key} onClick={() => setSelectedKey(group.key)}
                className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg text-left ${focus}`}>
                <span className="min-w-0 flex-1"><strong className="block break-words text-sm">{group.label}</strong><span className={`block text-xs ${muted}`}>{group.doors.size} {group.doors.size === 1 ? 'door' : 'doors'}</span></span>
                <strong className={`rounded-full px-2 py-1 text-xs text-white ${incidents ? 'bg-rose-700' : 'bg-teal-700'}`}>{count.format(group.events.length)}</strong>
              </button>
            </li>;
          })}
          {!groups.length && <li className={`text-sm ${muted}`}>No matching events.</li>}
        </ul>
      </section>
      {selected ? <div className="min-w-0">
        <section className="min-w-0 p-4">
          <h3 className="break-words font-bold">{selected.label}</h3>
        </section>
        <DayActivity key={`${mode}:${selected.key}:${selectedDoor}`} events={selected.events} timezone={timezone} unauthorized={incidents} />
      </div> : <p className={`self-center p-4 text-center text-sm ${muted}`}>No activity to display for this selection.</p>}
    </div>
  </section>;
}
