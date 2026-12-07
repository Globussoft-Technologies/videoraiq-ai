import { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, UserRound } from 'lucide-react';
import moment from 'moment-timezone';
import api, { unwrap } from '@/helpers/client';
import { useApi } from '@/hooks/useApi';

const PAGE_SIZE = 25;

function PersonSnapshot({ url }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="movement-person-snapshot" aria-label="View snapshot">
      <UserRound size={17} aria-hidden="true" />
      <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />
    </a>
  );
}

function VisitTime({ value }) {
  if (!value) return '—';
  const time = moment.parseZone(value, moment.ISO_8601, true);
  return time.isValid() ? <time dateTime={value} title={time.format('DD MMM YYYY, HH:mm:ss Z')}>{time.format('HH:mm:ss')}</time> : '—';
}

function PersonVisits({ person, date, cameraId, live, isToday }) {
  const { data, loading, error, refetch } = useApi(async () => unwrap(await api.get(
    `/movement/people/${encodeURIComponent(person.personId)}`,
    { params: { date, cameraId: cameraId || undefined, live } },
  )), [date, person.personId, cameraId, live], { pollMs: isToday ? 60_000 : 0, pollSilent: true });

  if (loading) return <p className="movement-person-message" role="status">Loading visits…</p>;
  if (error?.response?.status === 404 || (!error && !data?.visits?.length)) {
    return <p className="movement-person-message">No visits for these filters.</p>;
  }
  if (error) return (
    <p className="movement-person-message" role="alert">
      Could not load visits.{' '}
      <button type="button" className="text-[var(--brand)]" onClick={() => refetch()}>Retry</button>
    </p>
  );

  return (
    <div className="overflow-x-auto">
      <table className="movement-people-table" aria-label={`Visits for ${person.personLabel} (${person.personId})`}>
        <thead>
          <tr>
            <th scope="col">Person Label</th>
            <th scope="col">NVR Name</th>
            <th scope="col">Camera Name</th>
            <th scope="col">Start</th>
            <th scope="col">End</th>
            <th scope="col">Came From Camera</th>
            <th scope="col">Snapshot</th>
          </tr>
        </thead>
        <tbody>
          {data.visits.map(visit => (
            <tr key={visit.visitId}>
              <td>{visit.personLabel || person.personLabel}</td>
              <td>{visit.nvrName || '—'}</td>
              <td>{visit.cameraName || '—'}</td>
              <td><VisitTime value={visit.start} /></td>
              <td><VisitTime value={visit.end} /></td>
              <td>{visit.cameFromCameraName || '—'}</td>
              <td>{data.snapshotUrl ? <PersonSnapshot url={data.snapshotUrl} /> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PersonGroup({ person, date, cameraId, live, isToday }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="movement-person-group" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="movement-person-name">{person.personLabel}</span>
        <span className="movement-person-id">{person.personId}</span>
        <ChevronDown size={16} className="movement-person-chevron" aria-hidden="true" />
      </summary>
      {open && <PersonVisits person={person} date={date} cameraId={cameraId} live={live} isToday={isToday} />}
    </details>
  );
}

export default function AnonymousPeople({ date, isToday }) {
  const [cameraId, setCameraId] = useState('');
  const [live, setLive] = useState(false);
  const [page, setPage] = useState(0);
  const { data, loading, error, refetch } = useApi(async () => unwrap(await api.get('/movement/people', {
    params: { date, cameraId: cameraId || undefined, live, skip: page * PAGE_SIZE, limit: PAGE_SIZE },
  })), [date, cameraId, live, page], { pollMs: isToday ? 60_000 : 0, pollSilent: true });
  const people = data?.people || [];
  const cameras = data?.cameras || [];
  const total = data?.total || 0;
  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  const visiblePage = Math.min(page, lastPage);
  useEffect(() => {
    if (!loading && !error && page > lastPage) setPage(lastPage);
  }, [loading, error, page, lastPage]);

  return (
    <section className="movement-section mt-3">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="movement-section-heading !mb-2"><UserRound size={17} aria-hidden="true" />Tracked people</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-[var(--tx2)]">
            Camera
            <select className="movement-select" value={cameraId} onChange={event => { setCameraId(event.target.value); setPage(0); }}>
              <option value="">All cameras</option>
              {cameras.map(camera => <option key={camera.cameraId} value={camera.cameraId}>{camera.cameraName}</option>)}
            </select>
          </label>
          {isToday && (
            <label className="flex min-h-10 items-center gap-2 text-xs text-[var(--tx2)]">
              <input type="checkbox" checked={live} onChange={event => { setLive(event.target.checked); setPage(0); }} />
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
        <div className="py-5 text-sm text-[var(--tx2)]">No tracked people for these filters.</div>
      )}
      {!loading && !error && people.length > 0 && (
        <ul className="movement-person-groups">
          {people.map(person => (
            <li key={person.personId}>
              <PersonGroup person={person} date={date} cameraId={cameraId} live={live} isToday={isToday} />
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
