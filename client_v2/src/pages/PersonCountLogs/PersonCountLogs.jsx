import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import moment from 'moment-timezone';
import { Activity, AlertCircle, ShieldAlert, Users } from 'lucide-react';
import AccessDenied from '@/components/AccessDenied';
import MultiSelect from '@/components/MultiSelect';
import DateRangePicker from '@/components/PresetDateRangePicker';
import { Panel } from '@/components/primitives';
import { Empty, ErrorState } from '@/components/States';
import { usePermissions } from '@/context/PermissionContext';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import useLogPolling from '@/hooks/useLogPolling';
import useMetadataEffect from '@/hooks/useMetadataEffect';
import { getCamerasByNvr, getNvrs, getNvrsWithChannels } from '@/helpers/configure';
import { getConfiguredTimezone } from '@/utils/timezone';
import { ComparisonChart, PersonCountTrend } from './PersonCountCharts';
import PersonCountHistory, { matchingHistory } from './PersonCountHistory';
import { dateLabel, filterOptions, loadPersonCounts, numberLabel, resolveDeviceNames, summarize } from './personCountData';

const REFRESH_KEY = 'person_count_auto_refresh_enabled';
const INTERVAL_KEY = 'person_count_auto_refresh_interval';
const DATE_FORMAT = 'YYYY-MM-DD';
const EMPTY_RECORDS = [];

function mergeDeviceOptions(options, devices, nameOf) {
  const names = new Map(options.map(({ id, label }) => [id, label]));
  for (const device of devices) {
    const id = device._id || device.id;
    const name = nameOf(device);
    if (id && name) names.set(id, name);
  }
  return [...names].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
}

function Kpis({ total, latest, moderate, high, loading }) {
  const cards = [
    { label: 'Total Incidents', Icon: Activity, color: 'var(--violet)', value: total },
    { label: 'Latest Person Count', Icon: Users, color: 'var(--ok)', value: latest?.y, caption: latest && dateLabel(latest.x) },
    { label: 'Moderate Severity Incidents', Icon: AlertCircle, color: 'var(--warn)', value: moderate },
    { label: 'High Severity Incidents', Icon: ShieldAlert, color: 'var(--crit)', value: high },
  ];
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy={loading}>{cards.map(({ label, Icon, color, value, caption }) => <Panel key={label} className="flex min-w-0 items-start gap-3 p-3 shadow-sm sm:p-4"><div className="hidden rounded-lg p-2.5 sm:block" style={{ color, background: 'color-mix(in srgb, ' + color + ' 12%, transparent)' }}><Icon size={18} aria-hidden="true" /></div><div className="min-w-0"><h2 className="text-xs font-medium text-[var(--tx2)] sm:text-sm">{label}</h2>{loading ? <div className="mt-2 h-7 w-16 animate-pulse rounded bg-[var(--bg3)]" /> : <><p className="mt-1 text-2xl font-semibold tabular-nums sm:text-3xl">{numberLabel(value)}</p>{caption && <p className="mt-1 text-xs text-[var(--tx3)]">{caption}</p>}</>}</div></Panel>)}</div>;
}

function Dashboard({ initial }) {
  const timezone = getConfiguredTimezone();
  const today = moment.tz(timezone).format(DATE_FORMAT);
  const defaultStart = moment.tz(timezone).subtract(6, 'days').format(DATE_FORMAT);
  const [range, setRange] = useState(() => initial.date ? [initial.date, initial.date] : [defaultStart, today]);
  const [nvrIds, setNvrIds] = useState(() => initial.nvrIds || []);
  const [cameraIds, setCameraIds] = useState(() => initial.channelIds || []);
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [request, setRequest] = useState(null);
  const [catalogue, setCatalogue] = useState(EMPTY_RECORDS);
  const [nvrs, setNvrs] = useState(EMPTY_RECORDS);
  const [selectedNvrChannels, setSelectedNvrChannels] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(() => localStorage.getItem(REFRESH_KEY) !== 'false');
  const [interval, setInterval] = useState(() => { const saved = Number.parseInt(localStorage.getItem(INTERVAL_KEY), 10); return Number.isFinite(saved) && saved >= 0 ? saved : 30; });
  useEffect(() => { localStorage.setItem(REFRESH_KEY, String(autoRefresh)); }, [autoRefresh]);
  useEffect(() => { localStorage.setItem(INTERVAL_KEY, String(interval)); }, [interval]);
  useMetadataEffect(() => { let active = true; getNvrs().then(({ nvrs: values }) => { if (active) setNvrs(values); }).catch(() => {}); getNvrsWithChannels('countPersonsSettings').then((data) => { if (active) setCatalogue(Array.isArray(data?.nvrs) ? data.nvrs : Array.isArray(data) ? data : EMPTY_RECORDS); }).catch(() => {}); return () => { active = false; }; }, [], ['nvrs', 'cameras']);
  useMetadataEffect(() => { if (!nvrIds.length) return undefined; let active = true; Promise.allSettled(nvrIds.map(getCamerasByNvr)).then((results) => { if (!active) return; setSelectedNvrChannels({ nvrIds, devices: results.flatMap((result, index) => result.status === 'fulfilled' ? [{ _id: nvrIds[index], channels: result.value }] : []) }); }); return () => { active = false; }; }, [nvrIds], ['nvrs', 'cameras']);
  const refreshNow = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => { const controller = new AbortController(); loadPersonCounts({ startDate: range[0], endDate: range[1], signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setRequest({ range, refresh, data }); }, (error) => { if (!controller.signal.aborted) setRequest((previous) => ({ range, refresh, error, data: previous?.range === range ? previous.data : undefined })); }); return () => controller.abort(); }, [range, refresh]);
  const current = request?.range === range ? request : null;
  const pending = current?.refresh !== refresh;
  const loading = !current?.data && (pending || !current);
  useLogPolling(refreshNow, autoRefresh && range[1] === today, interval, pending);
  const rawRecords = current?.data?.records || EMPTY_RECORDS;
  const currentChannels = selectedNvrChannels?.nvrIds === nvrIds ? selectedNvrChannels.devices : EMPTY_RECORDS;
  const records = useMemo(() => resolveDeviceNames(rawRecords, [...catalogue, ...nvrs, ...currentChannels]), [rawRecords, catalogue, nvrs, currentChannels]);
  const nvrOptions = useMemo(() => mergeDeviceOptions(filterOptions(records, 'nvr', 'nvrName', 'Unnamed NVR'), [...catalogue, ...nvrs], (device) => device.nvrName || device.name), [records, catalogue, nvrs]);
  const nvrRecords = useMemo(() => nvrIds.length ? records.filter(({ nvr }) => nvrIds.includes(nvr)) : records, [records, nvrIds]);
  const cameraOptions = useMemo(() => mergeDeviceOptions(filterOptions(nvrRecords, 'camera', 'cameraName', 'Unnamed camera'), [...catalogue, ...currentChannels].filter((nvr) => !nvrIds.length || nvrIds.includes(nvr._id || nvr.id)).flatMap((nvr) => nvr.channels || []), (device) => device.customName || device.name), [nvrRecords, catalogue, currentChannels, nvrIds]);
  const scoped = useMemo(() => cameraIds.length ? nvrRecords.filter(({ camera, cameraAlias }) => cameraIds.includes(camera) || cameraIds.includes(cameraAlias)) : nvrRecords, [nvrRecords, cameraIds]);
  const metrics = useMemo(() => summarize(scoped, range), [scoped, range]);
  const filtered = nvrIds.length > 0 || cameraIds.length > 0;
  const total = filtered ? scoped.length : current?.data?.totalCount;
  const severityCounts = filtered ? metrics.severityCounts : current?.data?.severityCounts || metrics.severityCounts;
  const activeSeverity = scoped.some((row) => row.severity === severity) ? severity : '';
  const history = useMemo(() => matchingHistory(scoped, query, activeSeverity), [scoped, query, activeSeverity]);
  const pickerStart = useMemo(() => moment.tz(range[0], timezone).toDate(), [range, timezone]);
  const pickerEnd = useMemo(() => moment.tz(range[1], timezone).toDate(), [range, timezone]);
  const changeRange = ({ start, end }) => { const calendarDate = (date) => moment(date).format(DATE_FORMAT); setRange(start || end ? [calendarDate(start || end), calendarDate(end || start)] : [defaultStart, today]); setSeverity(''); };
  return <main className="flex min-w-0 flex-col gap-4 p-3 text-[var(--tx)] sm:p-5 lg:p-[22px]"><Panel className="flex flex-wrap items-center gap-2.5 p-3 shadow-sm"><DateRangePicker startDate={pickerStart} endDate={pickerEnd} maxDate={moment.tz(today, timezone).endOf('day').toDate()} onRangeChange={changeRange} /><div className="w-full sm:w-40"><MultiSelect value={nvrIds} options={nvrOptions} placeholder={nvrIds.length ? 'NVR filter applied' : 'All NVRs'} msg="No NVRs in this range" onChange={(ids) => { setNvrIds(ids); setCameraIds([]); setSeverity(''); }} /></div><div className="w-full sm:w-44"><MultiSelect value={cameraIds} options={cameraOptions} placeholder={cameraIds.length ? 'Camera filter applied' : 'All cameras'} msg="No cameras in this selection" onChange={setCameraIds} /></div>{filtered && <button type="button" className="px-2 text-sm font-medium text-[var(--violet)] hover:underline" onClick={() => { setNvrIds([]); setCameraIds([]); setSeverity(''); }}>Clear filters</button>}<div className="ml-auto flex flex-wrap items-center gap-2"><span role="status" className="text-xs text-[var(--tx3)]">{pending ? 'Loading records…' : ''}</span><AutoRefreshComponent isActive={autoRefresh} onActiveChange={setAutoRefresh} refreshInterval={interval} onIntervalChange={setInterval} onManualRefresh={refreshNow} /></div></Panel>{current?.error && <Panel><ErrorState error={current.error} onRetry={refreshNow} /></Panel>}{(loading || current?.data) && <Kpis loading={loading} total={total} latest={metrics.latest} moderate={severityCounts.moderate ?? metrics.severityCounts.moderate} high={severityCounts.high ?? metrics.severityCounts.high} />}{loading ? <Panel className="p-4" aria-busy="true" aria-label="Loading analytics"><div className="mb-4 h-4 w-44 animate-pulse rounded bg-[var(--bg3)]" /><div className="h-52 animate-pulse rounded-lg bg-[var(--bg2)]" /></Panel> : current?.data && (scoped.length === 0 ? <Panel><Empty label="No person count incidents match this selection. Widen the date range or clear the filters." /></Panel> : <><Panel className="min-w-0 p-4 shadow-sm"><h2 className="font-semibold">Person Count Trend</h2><p className="mt-1 text-xs text-[var(--tx3)]">Each line is one detection session. All times shown in {timezone}.</p><PersonCountTrend sessions={metrics.sessions} /></Panel><ComparisonChart groups={metrics.cameras} selected={cameraIds.length === 1 ? cameraIds[0] : ''} onSelect={(id) => setCameraIds(id && !cameraIds.includes(id) ? [id] : [])} /><PersonCountHistory key={JSON.stringify([range, nvrIds, cameraIds])} records={scoped} matching={history} query={query} setQuery={setQuery} severity={activeSeverity} setSeverity={setSeverity} /></>)} </main>;
}

export default function PersonCountLogs() {
  const navigate = useNavigate();
  const location = useLocation();
  const { permissions, loading } = usePermissions();
  const logs = permissions?.logs;
  const allowed = [logs?.personCountLogs?.view, logs?.accessLogs?.view, logs?.global?.view, logs?.view].find((value) => typeof value === 'boolean');
  if (loading) return null;
  if (!allowed) return <AccessDenied message="You don't have permission to view Person Count Logs." onBack={() => navigate(-1)} />;
  return <Dashboard key={location.key} initial={location.state || {}} />;
}
