import { useEffect, useId, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Image, SearchX, Server, UserRound, Video } from 'lucide-react';
import moment from 'moment-timezone';
import api, { unwrap } from '@/helpers/client';
import { useApi } from '@/hooks/useApi';
import { mediaUrl } from '@/lib/format';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';
import { getDemoPeople, getDemoPersonVisits } from './anonymousMovementDemo';

const PAGE_SIZE = 25;

function PersonSnapshot({ url }) {
  const imageUrl = mediaUrl(url);
  return (
    <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-violet-100 text-violet-700 dark:bg-[#1c2a4d] dark:text-[#c4b5fd] [&_img]:absolute [&_img]:size-full [&_img]:object-cover" aria-hidden="true">
      <UserRound size={20} />
      {imageUrl && <img key={imageUrl} src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
    </span>
  );
}

function VisitTime({ value }) {
  if (!value) return '—';
  const time = moment.parseZone(value, moment.ISO_8601, true);
  return time.isValid() ? <time dateTime={value} title={time.format('DD MMM YYYY, HH:mm:ss Z')}>{time.format('HH:mm:ss')}</time> : '—';
}

export function PersonVisits({ person, date, cameraId, live = false, isToday, open = true, demo = false }) {
  const { data, loading, error, refetch } = useApi(async () => demo ? getDemoPersonVisits({ date, personId: person.personId, cameraId, live }) : unwrap(await api.get(
    `/movement/people/${encodeURIComponent(person.personId)}`,
    { params: { date, cameraId: cameraId || undefined, live } },
  )), [date, person.personId, cameraId, live, demo], { enabled: open, pollMs: open && isToday && !demo ? 60_000 : 0, pollSilent: true });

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

  return (
    <div className="space-y-3 border-t border-[var(--bd)] bg-[var(--bg2)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 font-semibold">
        <h3>{person.personLabel ? 'Camera journey' : `${data.personLabel} ? Camera journey`}</h3>
        {data.snapshotUrl && (
          <a href={mediaUrl(data.snapshotUrl)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-[var(--bd)] px-2 py-1 text-violet-600 dark:text-violet-300">
            <Image size={15} aria-hidden="true" /> View snapshot
          </a>
        )}
      </div>
      <ol className="grid gap-2" aria-label={`Visits for ${data.personLabel} (${person.personId})`}>
        {data.visits.map(visit => {
          const isLive = isToday && visit.status === 'open';
          return (
            <li key={visit.visitId} className="rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-2 font-semibold"><Video size={16} aria-hidden="true" /> {visit.cameraName || '—'}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg2)] px-2 py-1 text-xs"><Server size={13} aria-hidden="true" /> {visit.nvrName || 'NVR unavailable'}</span>
                {isLive && <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">Live</span>}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--tx2)]">
                <span>Start <VisitTime value={visit.start} /></span>
                <ArrowRight size={14} className="text-violet-500" aria-hidden="true" />
                <span>End <VisitTime value={visit.end} /></span>
                {visit.cameFromCameraName && (
                  <span className="text-[var(--tx2)]">From <strong>{visit.cameFromCameraName}</strong></span>
                )}
                {visit.personLabel && visit.personLabel !== data.personLabel && <span>{visit.personLabel}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PersonGroup({ person, date, cameraId, live, isToday, demo }) {
  // A previously opened journey stays mounted for the closing animation.
  const [expanded, setExpanded] = useState(null);
  const open = expanded === true;
  const visitsId = useId();
  return (
    <div className="group overflow-hidden rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] data-[open=true]:border-violet-400" data-open={open}>
      <button type="button" className="flex w-full cursor-pointer flex-wrap items-center gap-3 p-3 text-left hover:bg-[var(--bg2)] group-data-[open=true]:bg-violet-100/60 dark:group-data-[open=true]:bg-violet-500/15" aria-expanded={open} aria-controls={visitsId}
        onClick={() => setExpanded(!open)}>
        <PersonSnapshot url={person.snapshotUrl} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="break-words font-bold">{person.personLabel}</span>
          <span className="text-xs text-[var(--tx2)]">{person.personId}</span>
        </span>
        <span className="grid gap-0.5 text-xs text-[var(--tx2)]">
          {person.lastSeen && <span>Last seen <VisitTime value={person.lastSeen} /></span>}
          {person.cameraCount > 0 && <span>{person.cameraCount} {person.cameraCount === 1 ? 'camera' : 'cameras'}</span>}
        </span>
        <ChevronDown size={16} className="group-data-[open=true]:rotate-180" aria-hidden="true" />
      </button>
      <div id={visitsId} className="hidden group-data-[open=true]:block" inert={!open} aria-hidden={!open}>
        <div className="min-w-0">
          {expanded !== null && <PersonVisits person={person} date={date} cameraId={cameraId} live={live} isToday={isToday} open={open} demo={demo} />}
        </div>
      </div>
    </div>
  );
}

export default function AnonymousPeople({ date, isToday, demo = false, onFiltersActiveChange }) {
  const [cameraId, setCameraId] = useState('');
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [live, setLive] = useState(false);
  useEffect(() => {
    onFiltersActiveChange?.(Boolean(cameraId || live));
    return () => onFiltersActiveChange?.(false);
  }, [cameraId, live, onFiltersActiveChange]);
  const [page, setPage] = useState(0);
  const { data, loading, error, refetch } = useApi(async () => demo
    ? getDemoPeople({ date, cameraId, live, skip: page * PAGE_SIZE, limit: PAGE_SIZE })
    : unwrap(await api.get('/movement/people', {
    params: { date, cameraId: cameraId || undefined, live, skip: page * PAGE_SIZE, limit: PAGE_SIZE },
  })), [date, cameraId, live, page, demo], { pollMs: isToday && !demo ? 60_000 : 0, pollSilent: true });
  const people = data?.people || [];
  const cameras = data?.cameras || [];
  const total = data?.total || 0;
  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  const visiblePage = Math.min(page, lastPage);
  useEffect(() => {
    if (!loading && !error && page > lastPage) setPage(lastPage);
  }, [loading, error, page, lastPage]);

  return (
    <section className="flex min-w-0 flex-auto flex-col rounded-[22px] border border-[#e4dcfa] bg-white/80 p-4 shadow-sm dark:border-[#263653] dark:bg-[#111c35]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <UserRound size={19} className="text-violet-600 dark:text-violet-300" aria-hidden="true" />Tracked people
          {demo && <span className="rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-900 dark:bg-amber-400/20 dark:text-amber-200">Demo data</span>}
          {!loading && !error && <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs text-violet-800 dark:bg-[#1c2a4d] dark:text-[#c4b5fd]">{total} {total === 1 ? 'person' : 'people'}</span>}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <Popover open={cameraMenuOpen} onOpenChange={setCameraMenuOpen}>
            <PopoverTrigger asChild>
              <button type="button" aria-expanded={cameraMenuOpen} className="inline-flex h-10 max-w-56 cursor-pointer items-center gap-2 rounded-full border border-violet-200 bg-violet-50 px-3 text-xs font-semibold text-violet-900 focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-violet-400/30 dark:bg-[#22183e] dark:text-violet-100">
                <Video size={15} aria-hidden="true" />
                <span className="truncate">{cameraId ? cameras.find(camera => camera.cameraId === cameraId)?.cameraName || 'Selected camera' : 'All cameras'}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="max-h-64 w-56 overflow-y-auto rounded-xl p-1.5">
              {[{ cameraId: '', cameraName: 'All cameras' }, ...cameras].map(camera => (
                <button key={camera.cameraId} type="button" aria-pressed={camera.cameraId === cameraId} onClick={() => { setCameraId(camera.cameraId); setPage(0); setCameraMenuOpen(false); }} className="block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-xs hover:bg-violet-50 aria-pressed:bg-violet-100 aria-pressed:font-semibold dark:hover:bg-violet-400/10 dark:aria-pressed:bg-violet-400/20">
                  {camera.cameraName}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          {isToday && (
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-[var(--bd)] bg-[var(--bg2)] px-3 text-xs text-[var(--tx2)]">
              <input type="checkbox" className="size-4 accent-violet-600" checked={live} onChange={event => { setLive(event.target.checked); setPage(0); }} />
              Live visits only
            </label>
          )}
        </div>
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
          <span className="mb-2 grid size-14 place-items-center rounded-full border border-violet-200 bg-violet-50 text-violet-500 dark:border-violet-400/30 dark:bg-violet-400/10 dark:text-violet-300"><SearchX size={24} aria-hidden="true" /></span>
          <h3 className="text-base font-semibold text-[var(--tx)]">No tracked people found</h3>
          <p className="max-w-sm text-sm text-[var(--tx2)]">{live ? 'Turn off Live visits only to include completed visits.' : 'Try another date or camera to see recorded visits.'}</p>
        </div>
      )}
      {!loading && !error && people.length > 0 && (
        <ul className="grid gap-2.5">
          {people.map(person => (
            <li key={person.personId}>
              <PersonGroup person={person} date={date} cameraId={cameraId} live={live} isToday={isToday} demo={demo} />
            </li>
          ))}
        </ul>
      )}
      {!loading && !error && total > PAGE_SIZE && (
        <div className="mt-3 flex items-center justify-end gap-3 text-xs text-[var(--tx2)]">
          <span>{visiblePage * PAGE_SIZE + 1}–{Math.min((visiblePage + 1) * PAGE_SIZE, total)} of {total}</span>
          <button type="button" aria-label="Previous page" disabled={page === 0} className="disabled:opacity-30" onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></button>
          <button type="button" aria-label="Next page" disabled={page >= lastPage} className="disabled:opacity-30" onClick={() => setPage(page + 1)}><ChevronRight size={17} /></button>
        </div>
      )}
    </section>
  );
}
