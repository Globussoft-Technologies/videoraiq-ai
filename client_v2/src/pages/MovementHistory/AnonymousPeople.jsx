import { useEffect, useId, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Image, Server, UserRound, Video } from 'lucide-react';
import moment from 'moment-timezone';
import api, { unwrap } from '@/helpers/client';
import { useApi } from '@/hooks/useApi';
import { mediaUrl } from '@/lib/format';

const PAGE_SIZE = 25;

function PersonSnapshot({ url }) {
  const imageUrl = mediaUrl(url);
  return (
    <span className="movement-person-snapshot" aria-hidden="true">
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

function PersonVisits({ person, date, cameraId, live, isToday, open }) {
  const { data, loading, error, refetch } = useApi(async () => unwrap(await api.get(
    `/movement/people/${encodeURIComponent(person.personId)}`,
    { params: { date, cameraId: cameraId || undefined, live } },
  )), [date, person.personId, cameraId, live], { enabled: open, pollMs: open && isToday ? 60_000 : 0, pollSilent: true });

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
    <div className="movement-person-journey">
      <div className="movement-journey-header">
        <h3>Camera journey</h3>
        {data.snapshotUrl && (
          <a href={mediaUrl(data.snapshotUrl)} target="_blank" rel="noreferrer" className="movement-snapshot-link">
            <Image size={15} aria-hidden="true" /> View snapshot
          </a>
        )}
      </div>
      <ol className="movement-journey-list" aria-label={`Visits for ${person.personLabel} (${person.personId})`}>
        {data.visits.map((visit, index) => {
          const isLive = isToday && visit.status === 'open';
          return (
            <li key={visit.visitId} className="movement-journey-stop" data-live={isLive}
              style={{ '--movement-delay': `${Math.min(index, 8) * 55}ms` }}>
              <div className="movement-journey-place">
                <span className="movement-journey-camera"><Video size={16} aria-hidden="true" /> {visit.cameraName || '—'}</span>
                <span className="movement-nvr-chip"><Server size={13} aria-hidden="true" /> {visit.nvrName || 'NVR unavailable'}</span>
                {isLive && <span className="movement-journey-live">Live</span>}
              </div>
              <div className="movement-journey-meta">
                <span>Start <VisitTime value={visit.start} /></span>
                <ArrowRight size={14} className="movement-journey-arrow" aria-hidden="true" />
                <span>End <VisitTime value={visit.end} /></span>
                {visit.cameFromCameraName && (
                  <span className="movement-journey-from">From <strong>{visit.cameFromCameraName}</strong></span>
                )}
                {visit.personLabel && visit.personLabel !== person.personLabel && <span>{visit.personLabel}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PersonGroup({ person, date, cameraId, live, isToday }) {
  // A previously opened journey stays mounted for the closing animation.
  const [expanded, setExpanded] = useState(null);
  const open = expanded === true;
  const visitsId = useId();
  return (
    <div className="movement-person-group" data-open={open}>
      <button type="button" className="movement-person-toggle" aria-expanded={open} aria-controls={visitsId}
        onClick={() => setExpanded(!open)}>
        <PersonSnapshot url={person.snapshotUrl} />
        <span className="movement-person-identity">
          <span className="movement-person-name">{person.personLabel}</span>
          <span className="movement-person-id">{person.personId}</span>
        </span>
        <span className="movement-person-activity">
          {person.lastSeen && <span>Last seen <VisitTime value={person.lastSeen} /></span>}
          {person.cameraCount > 0 && <span>{person.cameraCount} {person.cameraCount === 1 ? 'camera' : 'cameras'}</span>}
        </span>
        <ChevronDown size={16} className="movement-person-chevron" aria-hidden="true" />
      </button>
      <div id={visitsId} className="movement-person-collapse" inert={!open} aria-hidden={!open}>
        <div className="movement-person-clip">
          {expanded !== null && <PersonVisits person={person} date={date} cameraId={cameraId} live={live} isToday={isToday} open={open} />}
        </div>
      </div>
    </div>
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
    <section className="movement-section movement-anonymous-people mt-3">
      <div className="movement-people-header">
        <h2 className="movement-section-heading">
          <UserRound size={17} aria-hidden="true" />Tracked people
          {!loading && !error && <span className="movement-people-count">{total}</span>}
        </h2>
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
          {people.map((person, index) => (
            <li key={person.personId} style={{ '--movement-delay': `${Math.min(index, 8) * 55}ms` }}>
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
