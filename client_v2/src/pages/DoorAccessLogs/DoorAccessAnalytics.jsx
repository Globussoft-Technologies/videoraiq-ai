import { useEffect, useId, useRef, useState } from 'react';
import moment from 'moment-timezone';
import { Activity, Check, ChevronDown, ChevronUp, ShieldAlert, Video } from 'lucide-react';
import { cameraName, nvrName } from './doorAccessFiles';
import DoorAccessExplorer from './DoorAccessExplorer';

const number = new Intl.NumberFormat();
const cameraChartColors = ['#6366f1', '#06b6d4', '#f59e0b', '#ec4899', '#10b981', '#3b82f6', '#8b5cf6', '#f97316'];
const card = 'min-w-0 rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-4 shadow-sm';
const muted = 'text-[var(--tx2)]';
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500';
const categories = [
  { key: 'all', title: 'Total door events', icon: Activity, gradient: 'from-indigo-600 to-violet-600', accent: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' },
  { key: 'authorized', title: 'Authorized events', icon: Check, gradient: 'from-emerald-700 to-teal-700', accent: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  { key: 'unauthorized', title: 'Unauthorized events', icon: ShieldAlert, gradient: 'from-rose-700 to-orange-700', accent: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
];

function percent(value, total) {
  return total ? value / total * 100 : 0;
}

function Meter({ value, gradient }) {
  return <span aria-hidden="true" className="block h-2.5 overflow-hidden rounded-full bg-[var(--bg2)] ring-1 ring-inset ring-[var(--bd)]">
    <span className={`block h-full rounded-full bg-linear-to-r ${gradient}`} style={{ width: `${value}%` }} />
  </span>;
}

function Panel({ title, detail, className = '', children }) {
  return <section className={`${card} ${className}`}>
    <h2 className="text-base font-bold">{title}</h2>
    <p className={`mb-3 mt-1 text-xs ${muted}`}>{detail}</p>
    {children}
  </section>;
}

function utcTime(value) {
  return value == null || value === '' ? moment.invalid() : moment.utc(value);
}

function timelineRange(dates, timezone) {
  const start = moment.tz(dates.startDate, 'YYYY-MM-DD', timezone).startOf('day');
  const end = moment.tz(dates.endDate, 'YYYY-MM-DD', timezone).startOf('day').add(1, 'day');
  const days = end.diff(start, 'days');
  const unit = days === 1 ? 'hour' : days <= 31 ? 'day' : days <= 93 ? 'week' : 'month';
  const first = unit === 'month' ? start.clone().startOf('month') : start;
  const step = unit === 'month' ? Math.max(1, Math.ceil(end.diff(first, 'months', true) / 24)) : 1;
  const buckets = [];
  for (let cursor = first.clone(); cursor.isBefore(end); cursor.add(step, unit)) {
    buckets.push({
      start: Math.max(cursor.valueOf(), start.valueOf()),
      end: Math.min(cursor.clone().add(step, unit).valueOf(), end.valueOf()),
      count: 0, entries: 0, alerts: 0,
    });
  }
  return {
    buckets,
    interval: `${step} ${unit}${step > 1 ? 's' : ''} per bar`,
    dateRange: `${start.format('DD MMM YYYY')}${days > 1 ? ` – ${end.clone().subtract(1, 'day').format('DD MMM YYYY')}` : ''}`,
    bucketLabel: bucket => {
      const from = moment.tz(bucket.start, timezone);
      const to = moment.tz(bucket.end - 1, timezone);
      if (unit === 'hour') return `${from.format('DD MMM · HH:mm')}–${to.format('HH:mm z')}`;
      if (unit === 'day') return from.format('DD MMM YYYY');
      return `${from.format('DD MMM YYYY')} – ${to.format('DD MMM YYYY')}`;
    },
    axisLabel: bucket => moment.tz(bucket.start, timezone).format(unit === 'hour' ? 'HH:mm' : unit === 'month' ? 'MMM YY' : 'DD MMM'),
  };
}

function AccessTrend({ authorized, unauthorized, dates, timezone }) {
  const gradientId = useId();
  const plotContainer = useRef(null);
  const [plotWidth, setPlotWidth] = useState(0);
  const [activeStart, setActiveStart] = useState(null);
  const entryGradientId = `${gradientId}-entries`;
  const dated = rows => rows.map(row => utcTime(row.timeOfIncident).valueOf()).filter(Number.isFinite);
  const series = [
    { key: 'entries', label: 'Authorized', times: dated(authorized), swatch: 'bg-emerald-600' },
    { key: 'alerts', label: 'Unauthorized', times: dated(unauthorized), swatch: 'bg-linear-to-b from-pink-500 to-purple-700' },
  ];
  const title = 'Door activity timeline';
  const { buckets: chartBuckets, bucketLabel, axisLabel, interval: intervalLabel, dateRange } = timelineRange(dates, timezone);
  series.forEach(({ key, times: timestamps }) => timestamps.forEach(time => {
    const bucket = chartBuckets.find(({ start, end }) => time >= start && time < end);
    if (!bucket) return;
    bucket[key]++;
    bucket.count++;
  }));
  const peak = chartBuckets.reduce((best, bucket) => Math.max(best, bucket.count), 0);
  const hasChart = chartBuckets.length > 0;

  useEffect(() => {
    const container = plotContainer.current;
    if (!container) return;

    const measure = () => setPlotWidth(container.clientWidth);
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasChart]);

  const chartWidth = Math.max(plotWidth, 320, 22 * chartBuckets.length + 52);
  const chartHeight = 256;
  const plotRight = chartWidth - 16;
  const barWidth = (plotRight - 36) / Math.max(1, chartBuckets.length);
  const chartMax = Math.max(2, Math.ceil(peak / 2) * 2);
  const plotBottom = chartHeight - 36;
  const plotHeight = plotBottom - 26;
  const activeIndex = chartBuckets.findIndex(bucket => bucket.start === activeStart);
  const activeBucket = chartBuckets[activeIndex];
  const tooltipWidth = 278;
  const tooltipX = Math.min(chartWidth - tooltipWidth - 8, Math.max(8, 36 + (activeIndex + 0.5) * barWidth - tooltipWidth / 2));
  const activeBarTop = activeBucket ? plotBottom - activeBucket.count / chartMax * plotHeight : 0;
  const tooltipY = activeBarTop >= 108 ? activeBarTop - 108 : activeBarTop + 8;

  return <Panel title={title} detail={dateRange} className="flex flex-col lg:col-span-8">
    <ul className={`mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs ${muted}`}>
      {series.map(({ key, label, swatch, times: timestamps }) => <li key={key} className="flex items-center gap-1.5">
        <span className={`size-2.5 rounded-sm ${swatch}`} aria-hidden="true" />
        {label} <strong>{number.format(timestamps.length)}</strong>
      </li>)}
    </ul>
    {hasChart ? <div ref={plotContainer} className="mb-3 overflow-x-auto rounded-2xl border border-violet-200 bg-violet-50 dark:border-violet-400/15 dark:bg-[#201737]">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} width={chartWidth} height={chartHeight} role="group" aria-label={`${title}. ${intervalLabel}.`} className="block max-w-none">
        <defs>
          <linearGradient id={gradientId} x2="0" y2="100%">
            <stop offset="0" stopColor="#ec4899" />
            <stop offset="1" stopColor="#8200db" />
          </linearGradient>
          <linearGradient id={entryGradientId} x2="0" y2="100%">
            <stop offset="0" stopColor="#34d399" />
            <stop offset="1" stopColor="#047857" />
          </linearGradient>
        </defs>
        {[0, chartMax / 2, chartMax].map(value => {
          const y = plotBottom - value / chartMax * plotHeight;
          return <g key={value}>
            <line x1="36" x2={plotRight} y1={y} y2={y} className="stroke-violet-200 dark:stroke-violet-400/20" />
            <text x="26" y={y + 4} textAnchor="end" className="fill-violet-800 text-xs dark:fill-violet-300">{value}</text>
          </g>;
        })}
        {chartBuckets.map((bucket, index) => {
          const x = 36 + (index + 0.5) * barWidth;
          const height = bucket.count / chartMax * plotHeight;
          const entryHeight = bucket.entries / chartMax * plotHeight;
          const width = Math.min(barWidth * 0.76, 48);
          return <g key={bucket.start} role="img" tabIndex={0}
            aria-label={`${bucketLabel(bucket)}. Total events: ${bucket.count}. Authorized: ${bucket.entries}. Unauthorized: ${bucket.alerts}.`}
            onPointerEnter={() => setActiveStart(bucket.start)} onPointerLeave={() => setActiveStart(null)}
            onFocus={() => setActiveStart(bucket.start)} onBlur={() => setActiveStart(null)}>
            <rect x={x - barWidth / 2} y="26" width={barWidth} height={plotHeight} fill="transparent" />
            {bucket.entries > 0 && <rect x={x - width / 2} y={plotBottom - entryHeight} width={width} height={entryHeight} rx="5" fill={`url(#${entryGradientId})`} />}
            {bucket.alerts > 0 && <rect x={x - width / 2} y={plotBottom - height} width={width} height={height - entryHeight} rx="5" fill={`url(#${gradientId})`} />}
            {!bucket.count && <rect x={x - width / 2} y={plotBottom - 3} width={width} height="3" rx="1" className="fill-violet-200 dark:fill-violet-400/20" />}
            {bucket.count > 0 && <text x={x} y={plotBottom - height - 7} textAnchor="middle" pointerEvents="none" className="fill-violet-950 text-xs font-bold dark:fill-white">{bucket.count}</text>}
            {(index % Math.ceil(chartBuckets.length / 7) === 0 || index === chartBuckets.length - 1) &&
              <text x={x} y={plotBottom + 20} textAnchor={index === 0 ? 'start' : index === chartBuckets.length - 1 ? 'end' : 'middle'} pointerEvents="none"
                className="fill-violet-800 text-[10px] dark:fill-violet-300">{axisLabel(bucket)}</text>}
          </g>;
        })}
        {activeBucket && <g pointerEvents="none" aria-hidden="true" transform={`translate(${tooltipX}, ${tooltipY})`}>
          <rect width={tooltipWidth} height="92" rx="8" className="fill-white stroke-violet-200 dark:fill-[#201737] dark:stroke-violet-400/40" />
          <text x="12" y="20" className="fill-violet-950 text-xs font-semibold dark:fill-white">{bucketLabel(activeBucket)}</text>
          <text x="12" y="40" className="fill-violet-950 text-xs dark:fill-white">Total events: {activeBucket.count}</text>
          <text x="12" y="58" className="fill-emerald-800 text-xs dark:fill-emerald-300">Authorized: {activeBucket.entries}</text>
          <text x="12" y="76" className="fill-purple-800 text-xs dark:fill-fuchsia-300">Unauthorized: {activeBucket.alerts}</text>
        </g>}
      </svg>
    </div> : <p className={`mb-3 text-sm ${muted}`}>No recorded events in this time range.</p>}
    <p className={`mt-auto text-xs ${muted}`}>{intervalLabel} · {timezone}</p>
  </Panel>;
}

function EventMix({ counts, total }) {
  const authorizedShare = percent(counts.authorized, total);
  const unauthorizedMidpoint = (100 + authorizedShare) / 2;
  const ring = total
    ? `conic-gradient(#10b981 0%, #06b6d4 ${authorizedShare}%, #f43f5e ${authorizedShare}%, #f97316 ${unauthorizedMidpoint}%, #f59e0b 100%)`
    : 'var(--bg2)';
  const legend = [
    { key: 'unauthorized', label: 'Unauthorized events', swatch: 'from-amber-400 to-rose-500' },
    { key: 'authorized', label: 'Authorized events', swatch: 'from-emerald-500 to-cyan-500' },
  ];

  return <Panel title="Door access breakdown" detail="Share of events by access outcome" className="lg:col-span-4">
    <div className="mx-auto mb-6 mt-5 grid aspect-square w-full max-w-48 place-items-center rounded-full" style={{ background: ring }}>
      <div className="grid aspect-square w-3/4 content-center rounded-full bg-[var(--bg1solid)] text-center">
        <strong className="text-3xl font-extrabold leading-none tracking-tight sm:text-4xl">{number.format(total)}</strong>
        <span className={`mt-1 text-xs sm:text-sm ${muted}`}>door events</span>
      </div>
    </div>
    <ul className="space-y-2">
      {legend.map(({ key, label, swatch }) => <li key={key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-[var(--bg2)] px-3 py-2.5 text-sm">
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className={`size-3 shrink-0 rounded-sm bg-linear-to-br ${swatch}`} />
          {label}
        </span>
        <span className="ml-auto whitespace-nowrap">
          <strong className="text-base">{number.format(counts[key])}</strong>
          <span className={muted}> · {percent(counts[key], total).toFixed(1)}%</span>
        </span>
      </li>)}
    </ul>
  </Panel>;
}

function CameraIncidents({ authorized, unauthorized }) {
  const [showAllCameras, setShowAllCameras] = useState(false);
  const cameras = new Map();
  const series = [{ type: 'authorized', rows: authorized }, { type: 'unauthorized', rows: unauthorized }];
  for (const { type, rows } of series) {
    for (const row of rows) {
      const name = cameraName(row);
      const id = row.channelData?._id || row.channelId?._id || row.channelId;
      const key = id ? 'channel:' + id : 'camera:' + JSON.stringify([row.nvrId, row.cameraId || name]);
      const camera = cameras.get(key) || { key, name: name || 'Unknown camera', nvr: nvrName(row), authorized: 0, unauthorized: 0, total: 0 };
      camera[type]++;
      camera.total++;
      cameras.set(key, camera);
    }
  }
  const ranked = [...cameras.values()].sort((a, b) => b.total - a.total || a.nvr.localeCompare(b.nvr) || a.name.localeCompare(b.name));
  const totals = ranked.reduce((sum, camera) => ({
    total: sum.total + camera.total,
    authorized: sum.authorized + camera.authorized,
    unauthorized: sum.unauthorized + camera.unauthorized,
  }), { total: 0, authorized: 0, unauthorized: 0 });
  let angle = 0;
  const cameraSegments = ranked.map((camera, index) => {
    const start = angle;
    angle += percent(camera.total, totals.total);
    return { ...camera, color: cameraChartColors[index % cameraChartColors.length], start, end: angle };
  });
  const donut = totals.total
    ? `conic-gradient(${cameraSegments.map(camera => `${camera.color} ${camera.start}% ${camera.end}%`).join(', ')})`
    : 'var(--bg2)';

  return <section aria-label="Camera-wise incidents" className="min-w-0 overflow-hidden rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] shadow-sm lg:col-span-12">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-500/10 bg-linear-to-r from-indigo-500/10 via-cyan-500/5 to-transparent px-5 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-indigo-600 to-cyan-500 text-white shadow-sm shadow-indigo-600/20">
          <Video size={19} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight">Camera-wise incidents</h2>
          <p className={`mt-0.5 text-xs ${muted}`}>Access activity and outcomes grouped by camera</p>
        </div>
      </div>
      <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-indigo-500/20 bg-[var(--bg1solid)] px-3 py-1.5 text-xs font-semibold text-indigo-800 shadow-sm dark:text-indigo-200">
        <span aria-hidden="true" className="size-2 rounded-full bg-indigo-500" />
        {number.format(ranked.length)} active {ranked.length === 1 ? 'camera' : 'cameras'}
      </span>
    </header>
    {ranked.length ? <div className="grid gap-5 p-4 sm:p-5 md:grid-cols-[minmax(190px,0.8fr)_minmax(0,2fr)] md:gap-6">
      <section aria-label="Overall event totals" className="flex flex-col items-center justify-center border-b border-[var(--bd)] pb-5 md:border-b-0 md:border-r md:pb-0 md:pr-6">
        <div role="img" aria-label={`${number.format(totals.total)} total logs across ${number.format(ranked.length)} cameras`}
          className="grid size-44 shrink-0 place-items-center rounded-full p-4" style={{ background: donut }}>
          <div className="grid size-full content-center rounded-full bg-[var(--bg1solid)] text-center shadow-inner">
            <strong className="text-3xl font-extrabold leading-none tabular-nums">{number.format(totals.total)}</strong>
            <span className={`mt-1 text-xs ${muted}`}>Total Logs</span>
          </div>
        </div>
        <ul aria-label="Logs by camera" className={`mt-4 w-full max-w-xs space-y-1.5 pr-1 text-xs tabular-nums ${showAllCameras ? 'max-h-40 overflow-y-auto' : ''}`}>
          {cameraSegments.slice(0, showAllCameras ? undefined : 3).map(camera => <li key={camera.key} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: camera.color }} />
              <span className="truncate">{camera.name}</span>
            </span>
            <strong className="shrink-0">{number.format(camera.total)} <span className={`font-normal ${muted}`}>({percent(camera.total, totals.total).toFixed(1)}%)</span></strong>
          </li>)}
        </ul>
        {ranked.length > 3 && <button type="button" aria-expanded={showAllCameras} onClick={() => setShowAllCameras(value => !value)}
          className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-500/10 dark:text-indigo-300">
          {showAllCameras ? <>Show fewer <ChevronUp size={14} aria-hidden="true" /></>
            : <>Show all {number.format(ranked.length)} cameras <ChevronDown size={14} aria-hidden="true" /></>}
        </button>}
      </section>
      <section className="min-w-0">
        <ul aria-label="Camera incident breakdown" className="min-w-0 max-h-[60vh] overflow-y-scroll overscroll-contain pr-2 md:max-h-80">
        {ranked.map(camera => <li key={camera.key} className="flex min-w-0 gap-3 border-b border-[var(--bd)] py-4 last:border-b-0 first:pt-1">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-violet-700 dark:text-violet-300"><Video size={20} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold">{camera.name}</h3>
                <p className={`mt-0.5 truncate text-xs ${muted}`}>{camera.nvr || 'NVR unavailable'}</p>
              </div>
              <strong aria-label={`${number.format(camera.total)} total events`} className="shrink-0 text-lg font-extrabold tabular-nums">{number.format(camera.total)}</strong>
            </div>
            <div aria-label={`${number.format(camera.total)} events: ${number.format(camera.authorized)} authorized, ${number.format(camera.unauthorized)} unauthorized`} role="img"
              className="mt-3 flex h-3 overflow-hidden rounded-full bg-[var(--bg2)] p-px shadow-inner ring-1 ring-inset ring-[var(--bd)]">
              {camera.authorized > 0 && <span className="h-full rounded-l-full bg-linear-to-r from-emerald-400 to-teal-500 shadow-sm" style={{ width: `${percent(camera.authorized, camera.total)}%` }} />}
              {camera.unauthorized > 0 && <span className={`h-full bg-linear-to-r from-rose-400 to-pink-500 shadow-sm ${camera.authorized ? 'rounded-r-full' : 'rounded-full'}`} style={{ width: `${percent(camera.unauthorized, camera.total)}%` }} />}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-600/15 bg-teal-500/10 px-2 py-1 text-teal-800 dark:text-teal-200">
                <span aria-hidden="true" className="size-2 rounded-full bg-teal-500" />
                <span className="font-medium">Authorized</span><strong>{number.format(camera.authorized)}</strong>
                {camera.authorized > 0 && <span className="opacity-75">({percent(camera.authorized, camera.total).toFixed(2)}%)</span>}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-600/15 bg-rose-500/10 px-2 py-1 text-rose-800 dark:text-rose-200">
                <span aria-hidden="true" className="size-2 rounded-full bg-rose-500" />
                <span className="font-medium">Unauthorized</span><strong>{number.format(camera.unauthorized)}</strong>
                {camera.unauthorized > 0 && <span className="opacity-75">({percent(camera.unauthorized, camera.total).toFixed(2)}%)</span>}
              </span>
            </div>
          </div>
        </li>)}
        </ul>
      </section>
    </div> : <p className={`p-5 text-sm ${muted}`}>No camera events in this selection.</p>}
  </section>;
}

async function fetchAnalyticsRows(fetchRows, query, signal) {
  const batchSize = 200;
  const first = await fetchRows(query, 0, batchSize, signal);
  const rows = [...first.data];
  for (let skip = rows.length; skip < first.totalCount;) {
    const batch = await fetchRows(query, skip, batchSize, signal);
    if (!batch.data.length) break;
    rows.push(...batch.data);
    skip += batch.data.length;
  }
  return { ...first, data: rows };
}

export default function DoorAccessAnalytics({ fetchRows, dates, timezone, nvrIds, channelIds, refresh }) {
  const { startDate, endDate } = dates;
  const [response, setResponse] = useState(null);
  const requestKey = JSON.stringify([startDate, endDate, timezone, nvrIds, channelIds, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    const query = { startDate, endDate, nvrIds, channelIds, sortField: 'timeOfIncident', sortOrder: 'desc' };
    Promise.all([
      fetchAnalyticsRows(fetchRows, { ...query, tab: 'unauthorized' }, controller.signal),
      fetchAnalyticsRows(fetchRows, { ...query, tab: 'authorized' }, controller.signal),
    ])
      .then(([unauthorized, authorized]) => {
        if (controller.signal.aborted) return;
        const counts = unauthorized.doorAccessCounts;
        if (!counts) throw new Error('Door access totals are unavailable.');
        setResponse({ key: requestKey, counts, unauthorized: unauthorized.data, authorized: authorized.data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, error: 'Could not load door access analytics. Use Refresh to try again.' });
      });
    return () => controller.abort();
  }, [fetchRows, requestKey, startDate, endDate, nvrIds, channelIds]);

  const current = response?.key === requestKey ? response : null;
  const counts = current?.counts;
  const total = counts ? counts.authorized + counts.unauthorized : 0;
  return <div className="flex w-full min-w-0 flex-col gap-3 tabular-nums sm:gap-4" aria-busy={!current}>
    {!current && <p role="status" className={`${card} ${muted}`}>Loading door access analytics…</p>}
    {current?.error && <p role="alert" className={`${card} text-rose-700 dark:text-rose-300`}>{current.error}</p>}
    {counts && <>
      <p aria-live="polite" className="sr-only">
        {number.format(total)} door events in this selection
      </p>
      <div className="grid auto-rows-fr gap-3 sm:grid-cols-3 sm:gap-4">
        {categories.map(({ key, title, icon: Icon, gradient, accent }) => {
          const value = key === 'all' ? total : counts[key];
          const share = percent(value, total);
          return <div key={key} className={`${card} flex min-h-36 w-full flex-col sm:p-5`}>
            <span className={`flex w-full items-center justify-between gap-2 text-sm font-semibold ${muted}`}>
              {title}<span className={`grid size-8 shrink-0 place-items-center rounded-lg ${accent}`}><Icon size={16} aria-hidden="true" /></span>
            </span>
            <span className="mb-2 block text-3xl font-extrabold leading-none tracking-tight">{number.format(value)}</span>
            <span className="mt-auto block w-full"><Meter value={share} gradient={gradient} /></span>
            <span className={`mt-1.5 block text-xs ${muted}`}>{key === 'all' ? 'Authorized and unauthorized' : `${share.toFixed(1)}% of matching events`}</span>
          </div>;
        })}
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <AccessTrend authorized={current.authorized} unauthorized={current.unauthorized} dates={dates} timezone={timezone} />
        <EventMix counts={counts} total={total} />
        <DoorAccessExplorer authorized={current.authorized} unauthorized={current.unauthorized}
          timezone={timezone} />

        <CameraIncidents authorized={current.authorized} unauthorized={current.unauthorized} />
      </div>
      <p className={`pb-4 text-xs leading-relaxed ${muted}`}>
        Totals cover the full date and device selection.
      </p>
    </>}
  </div>;
}
