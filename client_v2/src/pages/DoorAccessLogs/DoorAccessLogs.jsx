import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import moment from 'moment-timezone';
import { ChartColumn, Clock, DoorOpen, FileText, Filter, Image as ImageIcon, RefreshCw, RotateCcw, Server, ShieldAlert, User, Video } from 'lucide-react';
import { toast } from 'sonner';
import { useTimezone } from '@/context/TimezoneContext';
import useLogPolling from '@/hooks/useLogPolling';
import getAccessToken from '@/utils/getAccessToken';
import { authorizedUsers } from '@/pages/RegisterUser/Api';
import ReusableTablePage, { DEFAULT_LOG_PAGE_SIZE } from '@/pages/AttendanceLogs/components/ReusableTablePage';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import MultiSelect from '@/pages/AttendanceLogs/components/MultiSelect';
import ExportButton from '@/pages/AttendanceLogs/components/ExportButton';
import ImageWithLoader from '@/pages/AttendanceLogs/components/ImageWithLoader';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';
import LogEmployeeProfileDialog from '@/pages/AttendanceLogs/components/LogEmployeeProfileDialog';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import { getchannels, getNVRs } from '@/pages/IncidentLogs/Api';
import { InlineSelect } from '@/pages/IncidentLogs/components/IncidentFilterPopover';
import { IncidentCardRow, sortableHeader } from '@/pages/IncidentLogs/components/IncidentLogPresentation';
import PresetDateRangePicker from '@/components/PresetDateRangePicker';
import DoorAccessAnalytics from './DoorAccessAnalytics';
import { ACCESS_TYPES, cameraName, doorAccessImageUrl, doorAccessProfileImage, exportDoorAccessLogs, formatDoorAccessTime, nvrName } from './doorAccessFiles';

const endpoint = `${import.meta.env.VITE_BACKEND}/incidents/logs/door-access`;
const headers = () => ({ 'x-access-token': getAccessToken() });
const requestError = (error, fallback) => error?.response?.data?.body?.message || error.message || fallback;
const action = 'cursor-pointer font-semibold text-[var(--blue)] hover:underline disabled:opacity-50';
const REFRESH_KEY = 'door_access_auto_refresh_enabled';
const INTERVAL_KEY = 'door_access_auto_refresh_interval';

async function fetchRows(filters, skip, limit, signal) {
  const response = await axios.get(endpoint, { params: { ...filters, skip, limit }, headers: headers(), signal, dropdownCache: false });
  return response.data.body.data;
}

const EMPTY_IDS = [];
const ACCESS_TYPE_OPTIONS = Object.entries(ACCESS_TYPES)
  .filter(([value]) => value !== 'authorized')
  .map(([value, label]) => ({ value, label }));
const ACCESS_TYPE_STYLES = {
  unknown_person: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  tailgating: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  not_allowed: 'bg-red-500/10 text-red-700 dark:text-red-300',
};

function DoorAccessFilters({ nvrs, cameras, filters, unauthorized, onChange, onNvrChange, onReset }) {
  const { nvrIds = EMPTY_IDS, channelIds = EMPTY_IDS, accessType = '' } = filters;
  const activeCount = [nvrIds.length, channelIds.length, accessType].filter(Boolean).length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-[var(--violet)]/30 bg-[var(--violet)]/10 px-3 text-sm font-semibold text-[var(--violet)] hover:bg-[var(--violet)]/15">
          <Filter className="h-4 w-4" />
          Filters
          {activeCount > 0 && (
            <span className="vq-primary-gradient flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] px-1.5 text-[10px] font-bold text-white">
              {activeCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[calc(100vh-16px)] w-[320px] max-w-[calc(100vw-16px)] space-y-4 overflow-y-auto rounded-xl p-4">
        <div className="flex items-center justify-between border-b border-[var(--bd)] pb-2">
          <h2 className="font-semibold text-[var(--tx)]">Filters</h2>
          {activeCount > 0 && (
            <button type="button" onClick={onReset} className="flex cursor-pointer items-center gap-1 text-xs text-[var(--brand)] hover:underline">
              <RotateCcw className="h-3 w-3" /> Reset all
            </button>
          )}
        </div>
        <MultiSelect options={nvrs} value={nvrIds} onChange={onNvrChange}
          placeholder="Select NVR" searchPlaceholder="Search NVR..." searchable inlineDropdown
          className="w-full" maxHeight="max-h-40" msg="No NVR Found" />
        <MultiSelect options={cameras} value={channelIds} onChange={value => onChange('channelIds', value)}
          placeholder="Select Camera" searchPlaceholder="Search camera..." searchable inlineDropdown
          className="w-full" maxHeight="max-h-40" msg="No Camera Found" />
        {unauthorized && (
          <div>
            <span id="door-access-type-label" className="mb-2 block text-sm font-medium text-[var(--tx)]">Access type</span>
            <InlineSelect labelledBy="door-access-type-label" value={accessType}
              onChange={value => onChange('accessType', value)} options={ACCESS_TYPE_OPTIONS}
              placeholder="All access types" allLabel="All access types" inlineDropdown />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export default function DoorAccessLogs() {
  const { timezone } = useTimezone();
  const [view, setView] = useState('logs');
  const [logViewMode, setLogViewMode] = useState('table');
  const analytics = view === 'analytics';
  const [tab, setTab] = useState('authorized');
  const [sort, setSort] = useState({ sortField: 'timeOfIncident', sortOrder: 'desc' });
  const [selectedDates, setDates] = useState(null);
  const today = moment.tz(timezone).format('YYYY-MM-DD');
  const dates = selectedDates ?? { startDate: today, endDate: today };
  const [filters, setFilters] = useState({});
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [nvrs, setNvrs] = useState([]);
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
  const [photo, setPhoto] = useState(null);
  const [recentlyViewed, setRecentlyViewed] = useState({ id: null, pulse: 0 });
  const [navigatingPhoto, setNavigatingPhoto] = useState(false);
  const photoRequest = useRef(null);
  const [profile, setProfile] = useState(null);
  const pollingRequest = useRef(null);
  const unauthorized = tab === 'unauthorized';
  const { nvrIds = EMPTY_IDS, channelIds = EMPTY_IDS, accessType } = filters;
  const nvrFilter = nvrIds.join(',') || undefined;
  const cameraFilter = channelIds.join(',') || undefined;
  const { startDate, endDate } = dates;
  const { sortField, sortOrder } = sort;

  useEffect(() => () => photoRequest.current?.abort(), []);

  useEffect(() => {
    let active = true;
    getNVRs().then(response => {
      if (active) setNvrs((response.data.body.data || []).map(nvr => ({ id: nvr._id || nvr.id, label: nvr.nvrName })));
    }).catch(() => { if (active) toast.error('Could not load NVRs for the Door Access filter.'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getchannels({ nvrIds }).then(response => {
      if (active) setCameras((response.data.body.data || []).map(camera => ({ id: camera._id || camera.id, label: camera.customName || camera.name })));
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
    if (analytics) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const loadRows = async ({ background = false } = {}) => {
      try {
        const data = await fetchRows({ tab, startDate, endDate, nvrIds: nvrFilter, channelIds: cameraFilter, accessType, search: debouncedSearch, sortField, sortOrder },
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
  }, [analytics, tab, startDate, endDate, nvrFilter, cameraFilter, accessType, debouncedSearch, sortField, sortOrder, page, limit, refresh]);

  const pollRows = useCallback(options => pollingRequest.current?.(options), []);
  useLogPolling(pollRows, autoRefresh && !analytics, refreshInterval, loading);

  const changeFilter = (key, value) => {
    setFilters(previous => ({ ...previous, [key]: value }));
    setPage(1);
  };

  function changeDateRange({ start, end }) {
    const firstDay = start ? moment(start).format('YYYY-MM-DD') : '';
    setDates({ startDate: firstDay, endDate: end ? moment(end).format('YYYY-MM-DD') : firstDay });
    setPage(1);
  }

  function changeNvrFilter(value) {
    setFilters(previous => ({ ...previous, nvrIds: value, channelIds: EMPTY_IDS }));
    setCameras([]);
    setPage(1);
  }

  function resetFilters() {
    if (nvrIds.length) setCameras([]);
    setFilters({});
    setPage(1);
  }

  async function exportRows(format) {
    setFileAction(format);
    try {
      const query = { tab, ...dates, ...sort, nvrIds: nvrFilter, channelIds: cameraFilter, accessType, search: search.trim() };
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
      await exportDoorAccessLogs(rows, format, { ...dates, timezone, tab });
    } catch (error) {
      toast.error(requestError(error, 'Could not export Door Access Logs.'));
    } finally { setFileAction(''); }
  }

  async function openProfile(row) {
    try {
      const response = await authorizedUsers(0, 1, '', { personIds: [row.personId] });
      const person = response.body?.data?.users?.[0];
      if (!person) return toast.info('This person’s profile is unavailable.');
      setProfile({
        logId: row._id,
        name: [person.firstName, person.lastName].filter(Boolean).join(' ') || row.personName,
        image: doorAccessProfileImage(person) || doorAccessImageUrl(row.Image),
        department: person.departmentId?.departmentName, location: person.location, email: person.email,
      });
    } catch {
      toast.error('Could not load this person’s profile.');
    }
  }

  function openPhoto(row) {
    const rows = result.data.filter(item => doorAccessImageUrl(item.Image));
    setPhoto({
      rows,
      index: rows.findIndex(item => item._id === row._id),
      page,
      lastPage: Math.ceil(result.totalCount / limit),
      limit,
      query: { tab, startDate, endDate, nvrIds: nvrFilter, channelIds: cameraFilter, accessType, search: debouncedSearch, sortField, sortOrder },
    });
  }

  function highlightLog(id) {
    if (id != null) setRecentlyViewed(previous => ({ id, pulse: previous.pulse + 1 }));
  }

  function closePhoto() {
    photoRequest.current?.abort();
    photoRequest.current = null;
    setNavigatingPhoto(false);
    if (photo) {
      setPage(photo.page);
      highlightLog(photo.rows[photo.index]?._id);
    }
    setPhoto(null);
  }

  async function movePhoto(direction) {
    if (!photo || photoRequest.current) return;
    const nextIndex = photo.index + direction;
    if (nextIndex >= 0 && nextIndex < photo.rows.length) {
      setPhoto({ ...photo, index: nextIndex });
      return;
    }

    const controller = new AbortController();
    photoRequest.current = controller;
    setNavigatingPhoto(true);
    try {
      for (let nextPage = photo.page + direction; nextPage >= 1 && nextPage <= photo.lastPage; nextPage += direction) {
        const next = await fetchRows(photo.query, (nextPage - 1) * photo.limit, photo.limit, controller.signal);
        if (controller.signal.aborted) return;
        const rows = next.data.filter(row => doorAccessImageUrl(row.Image));
        if (!rows.length) continue;
        setPhoto({ ...photo, rows, page: nextPage, index: direction > 0 ? 0 : rows.length - 1 });
        return;
      }
      setPhoto(direction > 0 ? { ...photo, lastPage: photo.page } : { ...photo, firstPage: photo.page });
    } catch {
      if (!controller.signal.aborted) toast.error('Could not load more Door Access photos.');
    } finally {
      if (photoRequest.current === controller) {
        photoRequest.current = null;
        setNavigatingPhoto(false);
      }
    }
  }

  const renderPhoto = (row, className) => doorAccessImageUrl(row.Image) ? (
    <button type="button" onClick={() => openPhoto(row)} aria-label="View door access photo"
      className={`block cursor-pointer overflow-hidden ${className}`}>
      <ImageWithLoader src={doorAccessImageUrl(row.Image)} alt="" className="h-full w-full" imgClassName="h-full w-full object-cover" />
    </button>
  ) : (
    <span className={`flex items-center justify-center ${className}`} title="No snapshot">
      <ImageIcon className="h-4 w-4 text-[var(--tx3)]" aria-hidden="true" />
    </span>
  );
  const renderPersonOrType = row => unauthorized
    ? <>
        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${ACCESS_TYPE_STYLES[row.accessType] || 'bg-[var(--bg2)] text-[var(--tx2)]'}`}>
          {ACCESS_TYPES[row.accessType] || 'Unknown access type'}
        </span>
        {(row.letInByName || row.personName) && <span className="block text-xs text-[var(--tx3)]">
          {row.accessType === 'tailgating' && row.letInByName ? `After ${row.letInByName}` : row.personName}
        </span>}
      </>
    : row.personId
      ? <button type="button" className={action} onClick={() => openProfile(row)}>{row.personName || 'View profile'}</button>
      : row.personName || '—';
  const formatTime = row => formatDoorAccessTime(row.timeOfIncident, timezone) || '—';
  const doorName = row => row.zoneName || row.zone || '—';
  const onSort = field => {
    setSort({ sortField: field, sortOrder: field === sortField && sortOrder === 'asc' ? 'desc' : 'asc' });
    setPage(1);
  };
  const sortHeader = (label, field) => sortableHeader(label, field, onSort, true, sortField, sortOrder);

  const columns = [
    { id: 'photo', header: 'Image', cell: ({ row }) => renderPhoto(row.original, 'h-9 w-11 rounded-md border border-[var(--bd)] bg-[var(--bg2)] hover:border-[var(--bd2)]') },
    { id: unauthorized ? 'accessType' : 'person', header: unauthorized ? sortHeader('Access type', 'accessType') : sortHeader('Person', 'personName'), cell: ({ row }) => renderPersonOrType(row.original) },
    { id: 'door', header: sortHeader('Door Name', 'doorName'), accessorFn: doorName },
    { id: 'nvr', header: sortHeader('NVR Name', 'nvrName'), accessorFn: row => nvrName(row) || '—' },
    { id: 'camera', header: sortHeader('Camera Name', 'cameraName'), accessorFn: cameraName },
    { id: 'time', header: sortHeader('Time of Incident', 'timeOfIncident'), accessorFn: formatTime },
    { id: 'description', header: sortHeader('Description', 'description'), cell: ({ row }) => (
      <span className="block max-w-xs whitespace-pre-line break-words">{row.original.description || '—'}</span>
    ) },
  ];

  const gridCard = row => (
    <article className="h-full min-w-0 overflow-hidden rounded-[13px] border border-[var(--bd)] bg-[var(--bg1solid)] transition-colors hover:border-[var(--bd2)]">
        <div className="relative aspect-video overflow-hidden bg-[#0a0e15]">
        {renderPhoto(row, 'h-full w-full')}
      </div>
      <div className="space-y-2.5 p-3.5">
        <IncidentCardRow icon={unauthorized ? ShieldAlert : User} label={unauthorized ? 'Access type' : 'Person'} value={renderPersonOrType(row)} />
        <IncidentCardRow icon={DoorOpen} label="Door Name" value={doorName(row)} />
        <IncidentCardRow icon={Server} label="NVR Name" value={nvrName(row) || '—'} />
        <IncidentCardRow icon={Video} label="Camera" value={cameraName(row) || '—'} />
        <IncidentCardRow icon={Clock} label="Time of Incident" value={formatTime(row)} />
        <div className="border-t border-[var(--bd)] pt-2.5">
          <div className="mb-1 flex items-center gap-2 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--tx)]">
            <FileText className="size-4 shrink-0 text-[var(--tx2)]" aria-hidden="true" />
            Description
          </div>
          <p className="whitespace-pre-line break-words text-xs leading-relaxed text-[var(--tx2)]">{row.description || '—'}</p>
        </div>
      </div>
    </article>
  );

  const counts = result.doorAccessCounts;
  const statValue = value => loading || error ? '—' : value ?? '—';
  const stats = [
    { label: 'Total Logs', value: statValue(counts && counts.authorized + counts.unauthorized), color: 'var(--blue)' },
    { label: 'Authorized Access', value: statValue(counts?.authorized), color: 'var(--ok)' },
    { label: 'Unauthorized Access', value: statValue(counts?.unauthorized), color: 'var(--warn)' },
  ];

  return (
    <div className="flex min-h-full min-w-0 flex-col gap-3 p-3 text-[var(--tx)] sm:gap-4 sm:p-4 lg:p-[22px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Door access view" className="flex min-h-10 w-fit flex-wrap gap-1 rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] p-[3px]">
          {[['logs', 'Logs', FileText], ['analytics', 'Analytics', ChartColumn]].map(([value, label, Icon]) => (
            <button type="button" key={value} aria-pressed={view === value} onClick={() => setView(value)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-violet-500 ${view === value ? 'bg-linear-to-br from-indigo-600 to-violet-600 text-white' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}>
              <Icon size={16} aria-hidden="true" />{label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          <div data-tour="log-daterange" className="w-full sm:w-auto">
            <PresetDateRangePicker compact startDate={startDate} endDate={endDate} onRangeChange={changeDateRange} />
          </div>
          {analytics && <>
            <DoorAccessFilters nvrs={nvrs} cameras={cameras} filters={{ nvrIds, channelIds }} onChange={changeFilter}
              onNvrChange={changeNvrFilter} onReset={resetFilters} />
            <button type="button" onClick={() => setRefresh(value => value + 1)}
              aria-label="Refresh analytics" title="Refresh analytics"
              className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] transition-colors hover:border-[var(--violet)] hover:text-[var(--tx)] focus-visible:outline-2 focus-visible:outline-violet-500">
              <RefreshCw size={17} aria-hidden="true" />
            </button>
          </>}
        </div>
      </div>
      {analytics ? (
        <DoorAccessAnalytics fetchRows={fetchRows} dates={dates} timezone={timezone} nvrIds={nvrFilter}
          channelIds={cameraFilter} refresh={refresh} />
      ) : <>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <ReusableTablePage stats={stats} searchPlaceholder="Search by door or person name" data={result.data} columns={columns} gridCard={gridCard} searchQuery={search} onSearchChange={setSearch}
        viewMode={logViewMode} onViewModeChange={setLogViewMode}
        recentlyViewedId={photo || profile ? null : recentlyViewed.id}
        recentlyViewedPulse={recentlyViewed.pulse}
        startDate={startDate} endDate={endDate} showDateRange={false}
        attendanceLogsCount={result.totalCount} currentPage={page} setCurrentPage={setPage}
        limit={limit} onLimitChange={setLimit} loading={loading}
        dateFilterActions={(
          <div role="group" aria-label="Door access" className="flex min-h-10 flex-wrap items-stretch gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1">
            {[['authorized', 'Authorized Access'], ['unauthorized', 'Unauthorized Access']].map(([value, label]) => (
              <button type="button" key={value} aria-pressed={tab === value}
                className={`cursor-pointer rounded-[7px] px-3 py-1 text-xs font-semibold transition-colors ${tab === value
                  ? 'vq-primary-gradient bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm'
                  : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}
                onClick={() => {
                  if (tab === value) return;
                  setTab(value);
                  setSort({ sortField: 'timeOfIncident', sortOrder: 'desc' });
                  setPage(1);
                  setRecentlyViewed({ id: null, pulse: 0 });
                  setFilters({ nvrIds, channelIds });
                  setResult({ data: [], totalCount: 0 });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      >
        {[['xlsx', 'Excel'], ['pdf', 'PDF']].map(([format, label]) => (
          <ExportButton key={format} disabled={!!fileAction || loading || !result.totalCount} onClick={() => exportRows(format)}>
            {fileAction === format ? 'Exporting…' : label}
          </ExportButton>
        ))}
        <DoorAccessFilters nvrs={nvrs} cameras={cameras} filters={filters} unauthorized={unauthorized} onChange={changeFilter}
          onNvrChange={changeNvrFilter} onReset={resetFilters} />
        <AutoRefreshComponent isActive={autoRefresh} onActiveChange={setAutoRefresh}
          refreshInterval={refreshInterval} onIntervalChange={setRefreshInterval}
          onManualRefresh={() => setRefresh(value => value + 1)} />
      </ReusableTablePage>
      </>}
      {photo && (
        <ImagePreviewModal
          previewImage={doorAccessImageUrl(photo.rows[photo.index]?.Image)}
          imageKey={photo.rows[photo.index]?._id}
          hasPrevious={!navigatingPhoto && (photo.index > 0 || photo.page > (photo.firstPage ?? 1))}
          hasNext={!navigatingPhoto && (photo.index < photo.rows.length - 1 || photo.page < photo.lastPage)}
          onPrevious={() => movePhoto(-1)}
          onNext={() => movePhoto(1)}
          onClose={closePhoto}
        />
      )}
      {profile && <LogEmployeeProfileDialog open module="accessLog" profile={profile} onClose={() => {
        highlightLog(profile.logId);
        setProfile(null);
      }} />}
    </div>
  );
}
