import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import moment from 'moment-timezone';
import { ImageOff } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@/context/PermissionContext';
import { useTimezone } from '@/context/TimezoneContext';
import useLogPolling from '@/hooks/useLogPolling';
import { getChannels } from '@/helpers/monitoring';
import getAccessToken from '@/utils/getAccessToken';
import { authorizedUsers } from '@/pages/RegisterUser/Api';
import ReusableTablePage, { DEFAULT_LOG_PAGE_SIZE } from '@/pages/AttendanceLogs/components/ReusableTablePage';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import ExportButton from '@/pages/AttendanceLogs/components/ExportButton';
import LogEmployeeProfileDialog from '@/pages/AttendanceLogs/components/LogEmployeeProfileDialog';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import IncidentPreviewModal from '@/page/user/Incidents/IncidentPreviewModal';
import { getchannels } from '@/pages/IncidentLogs/Api';
import { ACCESS_TYPES, cameraName, exportDoorAccessLogs } from './doorAccessFiles';

const endpoint = `${import.meta.env.VITE_BACKEND}/incidents/logs/door-access`;
const headers = () => ({ 'x-access-token': getAccessToken() });
const requestError = (error, fallback) => error?.response?.data?.body?.message || error.message || fallback;
const control = 'min-h-9 min-w-32 rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)] px-2 text-sm text-[var(--tx)]';
const action = 'font-semibold text-[var(--blue)] hover:underline disabled:opacity-50';
const REFRESH_KEY = 'door_access_auto_refresh_enabled';
const INTERVAL_KEY = 'door_access_auto_refresh_interval';
const imageUrl = value => /^https?:\/\//i.test(value) ? value : `${import.meta.env.VITE_INCIDENT_URL || ''}${value}`;

async function fetchRows(filters, skip, limit, signal) {
  const response = await axios.get(endpoint, { params: { ...filters, skip, limit }, headers: headers(), signal, dropdownCache: false });
  return response.data.body.data;
}

function Verification({ value }) {
  if (!value || !Object.values(value).some(Boolean)) return <span>—</span>;
  return <span className="flex gap-2">
    {[['embedding', 'Face'], ['jev', 'Jev'], ['gemma', 'Gemma']].map(([key, name]) => {
      const result = value[key];
      return <span key={key} aria-label={`${name} ${result === 'yes' ? 'passed' : result === 'no' ? 'failed' : 'skipped'}`}>
        {name} {result === 'yes' ? '✓' : result === 'no' ? '×' : '—'}
      </span>;
    })}
  </span>;
}

export default function DoorAccessLogs() {
  const { timezone } = useTimezone();
  const { permissions } = usePermissions();
  const logs = permissions?.logs;
  const can = action => (logs?.doorAccessLogs?.[action] ?? logs?.global?.[action] ?? logs?.[action]) === true;
  const [tab, setTab] = useState('authorized');
  const [dates, setDates] = useState(() => {
    const day = moment.tz(timezone).format('YYYY-MM-DD');
    return { startDate: day, endDate: day };
  });
  const [filters, setFilters] = useState({});
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [cameras, setCameras] = useState([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_LOG_PAGE_SIZE);
  const [autoRefresh, setAutoRefresh] = useState(() => localStorage.getItem(REFRESH_KEY) === 'true');
  const [refreshInterval, setRefreshInterval] = useState(() => {
    const stored = localStorage.getItem(INTERVAL_KEY);
    const seconds = Number(stored);
    return stored !== null && Number.isFinite(seconds) && seconds >= 0 ? seconds : 30;
  });
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState({ data: [], totalCount: 0 });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [fileAction, setFileAction] = useState('');
  const [reviewing, setReviewing] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [playback, setPlayback] = useState(null);
  const [profile, setProfile] = useState(null);
  const pollingRequest = useRef(null);
  const unauthorized = tab === 'unauthorized';
  const { zone, person, channelId, accessType, status } = filters;
  const { startDate, endDate } = dates;

  useEffect(() => {
    let active = true;
    getchannels({ nvrIds: [] }).then(response => {
      if (active) setCameras(response.data.body.data || []);
    }).catch(() => { if (active) toast.error('Could not load cameras for the Door Access filter.'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => localStorage.setItem(REFRESH_KEY, String(autoRefresh)), [autoRefresh]);
  useEffect(() => localStorage.setItem(INTERVAL_KEY, String(refreshInterval)), [refreshInterval]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const loadRows = async ({ background = false } = {}) => {
      try {
        const data = await fetchRows({ tab, startDate, endDate, zone, person, channelId, accessType, status, search: debouncedSearch },
          (page - 1) * limit, limit, controller.signal);
        if (!controller.signal.aborted) {
          setError('');
          setResult(data);
          const lastPage = Math.max(1, Math.ceil(data.totalCount / limit));
          if (page > lastPage) setPage(lastPage);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          if (!background) setResult({ data: [], totalCount: 0 });
          setError(requestError(error, 'Could not load Door Access Logs.'));
        }
      } finally {
        if (!controller.signal.aborted && !background) setLoading(false);
      }
    };
    pollingRequest.current = loadRows;
    const timer = setTimeout(loadRows, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
      pollingRequest.current = null;
    };
  }, [tab, startDate, endDate, zone, person, channelId, accessType, status, debouncedSearch, page, limit, refresh]);

  const pollRows = useCallback(options => pollingRequest.current?.(options), []);
  useLogPolling(pollRows, autoRefresh, refreshInterval, loading);

  const changeFilter = (key, value) => {
    setFilters(previous => ({ ...previous, [key]: value }));
    setPage(1);
  };

  async function exportRows(format) {
    setFileAction(format);
    try {
      const query = { tab, ...dates, ...filters, search: search.trim() };
      const rows = [];
      const batchSize = 200;
      for (let skip = 0; ; skip += batchSize) {
        const batch = await fetchRows(query, skip, batchSize);
        rows.push(...batch.data);
        if (batch.data.length < batchSize || rows.length >= batch.totalCount) break;
      }
      if (!rows.length) {
        toast.info('No matching records to export.');
        return;
      }
      await exportDoorAccessLogs(rows, format);
    } catch (error) {
      toast.error(requestError(error, 'Could not export Door Access Logs.'));
    } finally { setFileAction(''); }
  }

  async function markReviewed(id) {
    setReviewing(id);
    try {
      await axios.patch(`${endpoint}/${id}/review`, {}, { headers: headers() });
      setRefresh(value => value + 1);
    } catch (error) {
      toast.error(requestError(error, 'Could not review this record.'));
    } finally { setReviewing(null); }
  }

  async function openProfile(row) {
    try {
      const response = await authorizedUsers(0, 1, '', { personIds: [row.personId] });
      const person = response.body?.data?.users?.[0];
      if (!person) return toast.info('This person’s profile is unavailable.');
      setProfile({
        name: [person.firstName, person.lastName].filter(Boolean).join(' ') || row.personName,
        department: person.departmentId?.departmentName, location: person.location, email: person.email,
      });
    } catch {
      toast.error('Could not load this person’s profile.');
    }
  }

  async function openPlayback(row) {
    try {
      const [channel] = await getChannels({ camera: row.channelId, limit: 1 });
      if (!channel) return toast.error('This camera is unavailable for playback.');
      setPlayback({ row, channel });
    } catch {
      toast.error('Could not load this camera for playback.');
    }
  }

  const renderPhoto = (row, className) => (
    <button type="button" onClick={() => setPhoto(imageUrl(row.Image))} aria-label="View door access photo" className={className}>
      <img src={imageUrl(row.Image)} alt="" className="h-full w-full object-cover" loading="lazy" />
    </button>
  );
  const renderPersonOrType = row => unauthorized
    ? <>
        <span className={row.accessType === 'not_allowed' ? 'text-amber-600' : 'text-red-500'}>{ACCESS_TYPES[row.accessType]}</span>
        {(row.letInByName || row.personName) && <div className="text-xs text-[var(--tx3)]">
          {row.accessType === 'tailgating' && row.letInByName ? `After ${row.letInByName}` : row.personName}
        </div>}
      </>
    : row.personId
      ? <button type="button" className={action} onClick={() => openProfile(row)}>{row.personName || 'View profile'}</button>
      : row.personName || '—';
  const renderStatus = row => row.resolved ? 'Reviewed'
    : can('edit') ? <button type="button" className={action} disabled={reviewing !== null} onClick={() => markReviewed(row._id)}>
        {reviewing === row._id ? 'Saving…' : 'Mark as reviewed'}
      </button> : 'Open';
  const renderPlayback = row => row.playbackStart && row.playbackEnd
    ? <button type="button" className={action} onClick={() => openPlayback(row)}>Play clip</button> : null;
  const formatTime = row => moment(row.timeOfIncident).tz(timezone).format('DD MMM YYYY, HH:mm:ss');
  const source = row => row.incidentType === 'doorAccessImport' ? 'Imported' : 'Detection';

  const columns = [
    { id: 'photo', header: 'Photo', cell: ({ row }) => row.original.Image ? renderPhoto(row.original, 'block h-12 w-20 overflow-hidden rounded-md') : '—' },
    { id: unauthorized ? 'accessType' : 'person', header: unauthorized ? 'Access type' : 'Person', cell: ({ row }) => renderPersonOrType(row.original) },
    { id: 'door', header: 'Door', accessorFn: row => row.zoneName || row.zone || '—' },
    { id: 'camera', header: 'Camera', accessorFn: cameraName },
    { id: 'time', header: 'Time', accessorFn: formatTime },
    unauthorized
      ? { id: 'status', header: 'Status', cell: ({ row }) => renderStatus(row.original) }
      : { id: 'verification', header: 'Verified by', cell: ({ row: { original: row } }) => <Verification value={row.verification} /> },
    { id: 'playback', header: 'Playback', cell: ({ row }) => renderPlayback(row.original) || '—' },
    { id: 'source', header: 'Source', accessorFn: source },
  ];

  const gridCard = row => (
    <article className="h-full overflow-hidden rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)]">
      {row.Image
        ? renderPhoto(row, 'block aspect-video w-full overflow-hidden')
        : <div className="flex aspect-video items-center justify-center gap-2 bg-[var(--bg2)] text-sm text-[var(--tx3)]">
            <ImageOff size={16} /> No photo
          </div>}
      <div className="space-y-2 p-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="font-semibold">{renderPersonOrType(row)}</div>
          <span className="text-xs text-[var(--tx3)]">{source(row)}</span>
        </div>
        <div>{row.zoneName || row.zone || '—'}</div>
        <div className="text-xs text-[var(--tx3)]">{cameraName(row)} · {formatTime(row)}</div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bd)] pt-2 text-xs">
          {unauthorized ? renderStatus(row) : <Verification value={row.verification} />}
          {renderPlayback(row)}
        </div>
      </div>
    </article>
  );

  return (
    <div className="space-y-4 p-4 text-[var(--tx)] sm:p-6">
      <h1 className="text-xl font-semibold">Door Access Logs</h1>
      <div className="flex flex-wrap gap-2" aria-label="Access filters">
        {[['authorized', 'Authorized Access'], ['unauthorized', 'Unauthorized Access']].map(([value, label]) => (
          <button type="button" key={value} aria-pressed={tab === value}
            className={`${control} ${tab === value ? 'border-[var(--blue)] font-semibold text-[var(--blue)]' : ''}`}
            onClick={() => {
              if (tab === value) return;
              setTab(value);
              setPage(1);
              setFilters({ channelId, zone });
              setResult({ data: [], totalCount: 0 });
            }}>{label}</button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <ReusableTablePage data={result.data} columns={columns} gridCard={gridCard} searchQuery={search} onSearchChange={setSearch}
        startDate={startDate} endDate={endDate} onDateRangeChange={({ start, end }) => {
          if (!start || !end) return;
          setDates({ startDate: moment(start).format('YYYY-MM-DD'), endDate: moment(end).format('YYYY-MM-DD') });
          setPage(1);
        }} attendanceLogsCount={result.totalCount} currentPage={page} setCurrentPage={setPage}
        limit={limit} onLimitChange={setLimit} loading={loading}
        secondaryToolbar={<div className="flex flex-wrap gap-2 py-2">
          <select aria-label="Camera" className={control} value={channelId || ''} onChange={event => changeFilter('channelId', event.target.value)}>
            <option value="">All cameras</option>
            {cameras.map(camera => <option key={camera._id} value={camera._id}>{camera.customName || camera.name}</option>)}
          </select>
          <input aria-label="Door" placeholder="Door name" className={control} value={zone || ''} onChange={event => changeFilter('zone', event.target.value)} />
          {unauthorized ? <>
            <select aria-label="Unauthorized access type" className={control} value={accessType || ''} onChange={event => changeFilter('accessType', event.target.value)}>
              <option value="">All access types</option>
              {Object.entries(ACCESS_TYPES).filter(([value]) => value !== 'authorized').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select aria-label="Review status" className={control} value={status || ''} onChange={event => changeFilter('status', event.target.value)}>
              <option value="">All statuses</option><option value="open">Open</option><option value="reviewed">Reviewed</option>
            </select>
          </> : <input aria-label="Person" placeholder="Person name" className={control} value={person || ''} onChange={event => changeFilter('person', event.target.value)} />}
        </div>}>
        {[['csv', 'CSV'], ['xlsx', 'Excel'], ['pdf', 'PDF']].map(([format, label]) => (
          <ExportButton key={format} disabled={!!fileAction || loading || !result.totalCount} onClick={() => exportRows(format)}>
            {fileAction === format ? 'Exporting…' : label}
          </ExportButton>
        ))}
        <AutoRefreshComponent isActive={autoRefresh} onActiveChange={setAutoRefresh}
          refreshInterval={refreshInterval} onIntervalChange={setRefreshInterval}
          onManualRefresh={() => setRefresh(value => value + 1)} />
      </ReusableTablePage>
      {photo && <ImagePreviewModal previewImage={photo} onClose={() => setPhoto(null)} />}
      {profile && <LogEmployeeProfileDialog open module="accessLog" profile={profile} onClose={() => setProfile(null)} />}
      {playback && <IncidentPreviewModal item={playback.row} channel={playback.channel} channelId={playback.row.channelId}
        at={playback.row.timeOfIncident} useEventWindow onClose={() => setPlayback(null)} />}
    </div>
  );
}
