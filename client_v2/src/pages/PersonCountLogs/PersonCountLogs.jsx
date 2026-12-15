import { useEffect, useCallback, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import moment from 'moment-timezone';
import { Loader2, RefreshCw, SearchX } from 'lucide-react';
import { usePermissions } from '@/context/PermissionContext';
import { useTimezone } from '@/context/TimezoneContext';
import AccessDenied from '@/components/AccessDenied';
import MultiSelect from '@/components/MultiSelect';

import { fetchPersonCountAnalytics } from './Api';
import PersonCountAnalytics from './PersonCountAnalytics';
import DateRangePicker from '@/components/PresetDateRangePicker';
import { getNvrs, getCamerasByNvr } from '@/helpers/configure';

const ANALYTICS_PRESETS = [2, 6, 12].map(months => ({
  key: `person-count-${months}-months`,
  label: `Last ${months} Months`,
  range: () => [moment().subtract(months, 'months').add(1, 'day'), moment()],
}));

function PersonCountPage({ initialFilter }) {
  const navigate = useNavigate();
  const { permissions, loading: permissionsLoading } = usePermissions();
  const { timezone } = useTimezone();

  // Resolve in order: section-specific (personCountLogs) → accessLogs (legacy
  // shared key, kept for roles seeded before personCountLogs existed) → global.
  const resolveLogPerm = (action) => {
    const logs = permissions?.logs;
    if (!logs) return false;
    if (typeof logs.personCountLogs?.[action] === 'boolean') return logs.personCountLogs[action];
    if (typeof logs.accessLogs?.[action] === 'boolean') return logs.accessLogs[action];
    if (typeof logs.global?.[action] === 'boolean') return logs.global[action];
    if (typeof logs[action] === 'boolean') return logs[action];
    return false;
  };
  const canView = resolveLogPerm('view');

  const maxDateDefault = moment().endOf('day').toDate();

  const [interval, setChartInterval] = useState('');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [startDate, setStartDate] = useState(() => initialFilter.date || '');
  const [endDate, setEndDate] = useState(() => initialFilter.date || '');

  const [nvrOptions, setNvrOptions] = useState([]);
  const [cameraOptions, setCameraOptions] = useState([]);
  const [selectedNvrIds, setSelectedNvrIds] = useState(() => initialFilter.nvrIds || []);
  const [selectedCameraIds, setSelectedCameraIds] = useState(() => initialFilter.channelIds || []);

  useEffect(() => {
    let cancelled = false;
    getNvrs()
      .then(({ nvrs }) => {
        if (!cancelled) setNvrOptions(Array.isArray(nvrs) ? nvrs : []);
      })
      .catch(() => {
        if (!cancelled) setNvrOptions([]);
      });
    return () => { cancelled = true; };
  }, []);

  // Camera list is the union of the selected NVRs' cameras; drop any camera
  // pick that no longer belongs to the current NVR selection.
  useEffect(() => {
    let cancelled = false;
    if (!selectedNvrIds.length) {
      setCameraOptions([]);
      return;
    }
    Promise.all(selectedNvrIds.map((id) => getCamerasByNvr(id)))
      .then((results) => {
        if (cancelled) return;
        const flat = results.flat().filter(Boolean);
        setCameraOptions(flat);
        const validIds = new Set(flat.map((c) => c._id || c.id));
        setSelectedCameraIds(previous => {
          const validSelection = previous.filter(id => validIds.has(id));
          return validSelection.length === previous.length ? previous : validSelection;
        });
      })
      .catch(() => {
        if (!cancelled) setCameraOptions([]);
      });
    return () => { cancelled = true; };
  }, [selectedNvrIds]);

  const [manualTrigger, setManualTrigger] = useState(0);
  const today = moment.tz(timezone).format('YYYY-MM-DD');
  const rangeStart = startDate;
  const rangeEnd = endDate || rangeStart;
  const summaryKey = JSON.stringify([rangeStart, rangeEnd, selectedNvrIds, selectedCameraIds, timezone]);
  const currentSummary = summary?.key === summaryKey ? summary.data : null;

  const fetchTrend = useCallback(({ date, interval: trendInterval, profile, signal }) =>
    fetchPersonCountAnalytics({
      startDate: date || rangeStart, endDate: date || rangeEnd, nvrIds: selectedNvrIds, channelIds: selectedCameraIds,
      interval: trendInterval, trendProfile: profile, signal,
    }), [rangeStart, rangeEnd, selectedNvrIds, selectedCameraIds]);

  useEffect(() => {
    if (!canView || permissionsLoading) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchTrend({ interval, signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      setSummary({ key: summaryKey, data });
      if (interval && !data.allowedIntervals.includes(interval)) setChartInterval('');
    }).catch(err => {
      if (!controller.signal.aborted) setError(err);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [canView, permissionsLoading, fetchTrend, interval, summaryKey, manualTrigger]);

  const propStart = rangeStart ? moment(rangeStart).startOf('day').toDate() : null;
  const propEnd = rangeEnd ? moment(rangeEnd).startOf('day').toDate() : null;
  const chartStart = currentSummary?.rangeStart || rangeStart || today;
  const chartEnd = currentSummary?.rangeEnd || rangeEnd || chartStart;

  if (permissionsLoading) return null;
  if (!canView) {
    return (
      <AccessDenied
        message="You don't have permission to view Person Count Analytics."
        onBack={() => navigate(-1)}
      />
    );
  }

  return (
    <div className="p-3 sm:p-4 lg:p-[22px] flex flex-col gap-3 sm:gap-[18px] min-h-full">
      <div className="w-full flex flex-1 flex-col bg-[var(--bg1)] border border-[var(--bd)] rounded-[16px] p-4 sm:p-5 space-y-4">
        {/* Toolbar */}
        <h1 className="text-xl font-bold text-[var(--tx)]">Person Count Analytics</h1>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker
            additionalPresets={ANALYTICS_PRESETS}
            allowLifetime
            compact
            startDate={propStart}
            endDate={propEnd}
            maxDate={maxDateDefault}
            onRangeChange={(range) => {
              if (!range) return;
              const toIso = (d) =>
                d instanceof Date ? moment(d).format('YYYY-MM-DD') : d;
              let s = range.start ? toIso(range.start) : null;
              let e = range.end ? toIso(range.end) : null;
              if (s && !e) e = s;
              if (!s && e) s = e;
              setStartDate(s);
              setEndDate(e);
              setChartInterval('');
            }}
          />

          <div className="w-full sm:w-48">
            <MultiSelect
              options={nvrOptions.map((n) => ({ id: n._id || n.id, label: n.nvrName || n.name }))}
              value={selectedNvrIds}
              onChange={ids => {
                setSelectedNvrIds(ids);
                if (!ids.length) setSelectedCameraIds([]);
              }}
              placeholder="Select NVR"
              searchPlaceholder="Search NVR..."
              maxHeight="max-h-48"
              msg="No NVR found"
            />
          </div>

          <div className="w-full sm:w-48">
            <MultiSelect
              options={cameraOptions.map((c) => ({ id: c._id || c.id, label: c.customName || c.name }))}
              value={selectedCameraIds}
              onChange={setSelectedCameraIds}
              placeholder={selectedNvrIds.length ? 'Select Camera' : 'Select NVR first'}
              searchPlaceholder="Search camera..."
              maxHeight="max-h-48"
              msg="No camera found"
            />
          </div>

          <div className="w-full md:flex md:items-center md:ml-auto md:w-auto gap-3 flex flex-wrap">
            <button type="button" disabled={loading} aria-label="Refresh analytics" title="Refresh analytics"
              className="grid size-10 place-items-center rounded-lg border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] enabled:cursor-pointer enabled:hover:bg-[var(--bg1)] disabled:opacity-50"
              onClick={() => setManualTrigger(prev => prev + 1)}>
              <RefreshCw size={17} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Content */}
        {currentSummary && !error ? (
          <PersonCountAnalytics key={summaryKey} analytics={currentSummary} interval={interval} onIntervalChange={setChartInterval}
            fetchTrend={fetchTrend} rangeStart={chartStart} rangeEnd={chartEnd} />
        ) : !error ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="w-10 h-10 text-[var(--brand)] animate-spin" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center py-16">
            <div className="w-16 h-16 rounded-full bg-[var(--crit)]/10 border border-[var(--crit)]/20 flex items-center justify-center mb-4">
              <SearchX className="w-7 h-7 text-[var(--crit)]" />
            </div>
            <p className="text-[18px] font-semibold text-[var(--tx)]" style={{ fontFamily: 'var(--disp)' }}>
              Failed to load
            </p>
            <p className="text-sm text-[var(--tx3)] mt-1.5 max-w-[320px] text-center">
              Could not load person count analytics. Try refreshing.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PersonCountLogs() {
  const location = useLocation();
  return <PersonCountPage key={location.key} initialFilter={location.state || {}} />;
}
