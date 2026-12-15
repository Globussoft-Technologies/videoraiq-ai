import { useEffect, useMemo, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import moment from 'moment-timezone';
import { Activity, Clock, Users, Video, TrendingUp } from 'lucide-react';
import { useTheme } from '@/theme/ThemeContext';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat();
const panel = 'min-w-0 rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-4 sm:p-5';
const secondary = 'text-[var(--tx2)]';
const intervalLabels = { '1m': '1 min', '5m': '5 min', '15m': '15 min', '1h': '1 hour', '1d': '1 day', '1w': '1 week', '1mo': '1 month' };
const intervalSteps = { '1m': [1, 'minute'], '5m': [5, 'minute'], '15m': [15, 'minute'], '1h': [1, 'hour'], '1d': [1, 'day'], '1w': [1, 'week'], '1mo': [1, 'month'] };
const bands = [['zero', '0 people'], ['low', '1–2 people'], ['medium', '3–5 people'], ['high', '6–10 people'], ['veryHigh', '11+ people']];
const views = [['trend', 'Occupancy trend'], ['comparison', 'Comparison']];
const hourLabels = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

const divide = (sum, count) => count ? sum / count : 0;

function Metric({ icon: Icon, value, title, detail, blue = false }) {
  return <section className={`${panel} flex items-start gap-3`}>
    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${blue ? 'bg-sky-500/15 text-[var(--blue)]' : 'bg-violet-500/15 text-[var(--violet)]'}`}>
      <Icon size={20} aria-hidden="true" />
    </span>
    <div className="min-w-0">
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <h2 className={`text-sm font-medium ${secondary}`}>{title}</h2>
      {detail && <p className="mt-1 break-words text-xs text-[var(--tx3)]">{detail}</p>}
    </div>
  </section>;
}

function chartSeries(streams, interval, timezone, view) {
  if (view === 'comparison') {
    return [{ name: 'Average occupancy', data: streams.map(stream => ({
      x: stream.label, y: Number(divide(stream.sum, stream.samples).toFixed(2)),
    })) }];
  }
  const times = [...new Set(streams.flatMap(stream => stream.buckets.map(bucket => bucket.time)))].sort((a, b) => a - b);
  const timeline = times.flatMap((time, index) => {
    if (!index) return [time];
    const next = moment.tz(times[index - 1], timezone).add(...intervalSteps[interval]).valueOf();
    return next < time ? [next, time] : [time];
  });
  return streams.map(stream => {
    const buckets = new Map(stream.buckets.map(bucket => [bucket.time, bucket]));
    return {
      name: stream.label,
      data: timeline.map(time => {
        const bucket = buckets.get(time);
        return {
          x: time, y: bucket ? divide(bucket.sum, bucket.samples) : null,
          samples: bucket?.samples, peak: bucket?.peak,
        };
      }),
    };
  });
}

export default function PersonCountAnalytics({ analytics, interval, onIntervalChange, fetchTrend, rangeStart, rangeEnd }) {
  const [view, setView] = useState('trend');
  const [trendScope, setTrendScope] = useState(() => rangeStart === rangeEnd ? '' : 'profile');
  const [detailInterval, setDetailInterval] = useState('');
  const [trendResult, setTrendResult] = useState(null);
  const { theme } = useTheme();
  const dark = theme === 'dark';
  const { events, cameras, observations, sum, distribution, series, timezone, daysWithReadings = [] } = analytics;
  const detailKey = `${trendScope}:${detailInterval}`;
  const result = trendResult?.key === detailKey ? trendResult : null;
  const comparison = view === 'comparison';
  const detail = !comparison && !!trendScope;
  const profile = detail && trendScope === 'profile';
  const trendSummary = detail ? result?.data : analytics;
  const resolution = trendSummary?.interval ?? '5m';
  const allowedIntervals = trendSummary?.allowedIntervals ?? [];

  useEffect(() => {
    if (!detail) return undefined;
    const controller = new AbortController();
    fetchTrend({ date: profile ? null : trendScope, interval: detailInterval, profile, signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setTrendResult({ key: detailKey, data });
    }).catch(() => {
      if (!controller.signal.aborted) setTrendResult({ key: detailKey, failed: true });
    });
    return () => controller.abort();
  }, [detail, trendScope, detailInterval, detailKey, fetchTrend, profile]);

  const streams = useMemo(() => {
    const names = new Map();
    series.forEach(stream => names.set(stream.cameraName, (names.get(stream.cameraName) ?? 0) + 1));
    return series.map(stream => ({
      ...stream,
      label: names.get(stream.cameraName) > 1
        ? `${stream.cameraName} · ${stream.zone || stream.cameraId?.slice(-6) || 'No zone'}`
        : stream.cameraName,
    }));
  }, [series]);
  const peak = streams.reduce((max, stream) => !max || stream.peak.count > max.peak.count ? stream : max, null);
  // The clock-time profile uses a fixed day and UTC so a DST transition
  // cannot add, duplicate or remove a clock interval on the chart.
  const profileAnchor = Date.UTC(2000, 0, 1);
  const chartTimezone = profile ? 'UTC' : timezone;
  const chartStreams = useMemo(() => {
    if (!detail) return streams;
    const byId = new Map((trendSummary?.series ?? []).map(stream => [stream.id, stream]));
    return streams.flatMap(stream => {
      const match = byId.get(stream.id);
      return match ? [{
        ...match,
        label: stream.label,
        buckets: profile ? match.buckets.map(bucket => ({ ...bucket, time: profileAnchor + bucket.time * 60000 })) : match.buckets,
      }] : [];
    });
  }, [detail, profile, profileAnchor, streams, trendSummary]);
  const plotted = useMemo(() => chartSeries(chartStreams, resolution, chartTimezone, view), [chartStreams, resolution, chartTimezone, view]);
  const palette = dark ? ['#a879ff', '#38bdf8', '#fb7185', '#34d399', '#fbbf24'] : ['#6d35d7', '#0879b7', '#be315d', '#087b5c', '#a95a09'];
  const colors = (chartStreams.length ? chartStreams : streams).map(stream =>
    palette[streams.findIndex(fullRangeStream => fullRangeStream.id === stream.id) % palette.length]);
  const distributionColors = dark ? ['#4f9afb', '#6266f5', '#933ff4', '#ce55ec', '#f1849d'] : ['#2074cd', '#484fd2', '#7833d5', '#a727ba', '#b93e65'];
  const ink = dark ? '#e2e8f9' : '#26324b';
  const chartStart = profile ? moment.utc(profileAnchor) : moment.tz(detail ? trendScope : rangeStart, 'YYYY-MM-DD', timezone).startOf('day');
  const chartEnd = profile ? moment.utc(profileAnchor).endOf('day') : moment.tz(detail ? trendScope : rangeEnd, 'YYYY-MM-DD', timezone).endOf('day');
  const singleDay = chartStart.isSame(chartEnd, 'day');
  const wholeDays = ['1d', '1w', '1mo'].includes(resolution);
  const formatTime = value => moment.tz(value, timezone).format('DD MMM YYYY, HH:mm z');
  const tickLabel = (_, time) => moment.tz(time, chartTimezone)
    .format(resolution === '1mo' ? 'MMM YY' : wholeDays ? 'DD MMM' : singleDay ? 'HH:mm' : 'DD MMM HH:mm');
  const observedBuckets = [...new Set(chartStreams.flatMap(stream => stream.buckets.map(bucket => bucket.time)))].sort((a, b) => a - b);
  const periodsWithReadings = observedBuckets.length;
  const sparse = !comparison && !profile && periodsWithReadings <= 8;
  const sparseLabel = time => moment.tz(time, timezone)
    .format(resolution === '1mo' ? 'MMM YYYY' : wholeDays ? 'DD MMM YYYY' : singleDay ? 'HH:mm z' : 'DD MMM, HH:mm z');
  const sparseSeries = sparse ? plotted.map(({ name, data }) => ({
    name,
    data: data.filter(point => observedBuckets.includes(point.x)).map(point => ({
      ...point, time: point.x, x: sparseLabel(point.x),
    })),
  })) : plotted;
  const firstBucket = observedBuckets[0];
  const lastBucket = observedBuckets.at(-1);
  const intervalSize = periodsWithReadings ? moment.tz(firstBucket, chartTimezone).add(...intervalSteps[resolution]).valueOf() - firstBucket : 0;
  const chartBounds = periodsWithReadings ? {
    min: Math.min(firstBucket, Math.max(chartStart.valueOf(), firstBucket - intervalSize / 2)),
    max: Math.min(chartEnd.valueOf(), lastBucket + intervalSize / 2),
  } : {};
  if (chartBounds.max <= chartBounds.min) chartBounds.max = chartBounds.min + intervalSize / 2;
  const discrete = sparse || comparison ? [] : plotted.flatMap(({ data }, seriesIndex) =>
    data.flatMap((point, dataPointIndex) => point.y !== null && data[dataPointIndex - 1]?.y == null && data[dataPointIndex + 1]?.y == null
      ? [{ seriesIndex, dataPointIndex, size: 4, fillColor: colors[seriesIndex % colors.length], strokeColor: colors[seriesIndex % colors.length] }]
      : []));
  const peakPoints = [];
  if (!comparison && !sparse) {
    const separation = (lastBucket - firstBucket) / 6;
    const ranked = chartStreams.map((stream, index) => ({
      index, bucket: stream.buckets.find(bucket => bucket.peak?.timestamp === stream.peak.timestamp),
    })).filter(({ bucket }) => bucket).sort((a, b) => b.bucket.peak.count - a.bucket.peak.count);
    for (const point of ranked) {
      if (peakPoints.length === 2) break;
      if (peakPoints.every(({ bucket }) => Math.abs(bucket.time - point.bucket.time) > separation)) peakPoints.push(point);
    }
  }
  const coverageStart = daysWithReadings[0];
  const coverageEnd = daysWithReadings.at(-1);
  const dateLabel = value => moment.tz(value, 'YYYY-MM-DD', timezone).format('DD MMM YYYY');
  const totalDays = moment.tz(rangeEnd, 'YYYY-MM-DD', timezone).diff(moment.tz(rangeStart, 'YYYY-MM-DD', timezone), 'days') + 1;

  function trendTooltip({ dataPointIndex, w }) {
    const points = sparseSeries.map(({ name, data }, index) => ({ name, point: data[dataPointIndex], index }))
      .filter(({ point, index }) => point?.y != null && !w.globals.collapsedSeriesIndices?.includes(index));
    if (!points.length) return '';
    const bucketTime = points[0].point.time ?? points[0].point.x;
    const bucketStart = moment.tz(bucketTime, chartTimezone);
    const from = moment.max(bucketStart, chartStart);
    const to = moment.min(bucketStart.clone().add(...intervalSteps[resolution]).subtract(1, 'millisecond'), chartEnd);
    const box = document.createElement('div');
    box.className = 'min-w-48 space-y-2 rounded-lg bg-[var(--bg1solid)] p-3 text-xs text-[var(--tx)]';
    const heading = document.createElement('div');
    heading.className = 'border-b border-[var(--bd)] pb-1 font-semibold';
    heading.textContent = profile ? `${from.format('HH:mm')} – ${to.format('HH:mm')} · ${timezone}` : wholeDays
      ? (from.isSame(to, 'day') ? from.format('DD MMM YYYY') : `${from.format('DD MMM YYYY')} – ${to.format('DD MMM YYYY')}`)
      : `${from.format('DD MMM YYYY, HH:mm')} – ${to.format('HH:mm z')}`;
    box.append(heading);
    for (const { name, point, index } of points) {
      const row = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'font-semibold';
      title.style.color = colors[index % colors.length];
      title.textContent = name;
      const info = document.createElement('div');
      const max = point.peak ? ` · Peak ${number.format(point.peak.count)}` : '';
      info.textContent = `Avg ${number.format(point.y)}${max} · ${whole.format(point.samples)} readings`;
      row.append(title, info);
      if (profile && point.peak) {
        const peakTime = document.createElement('div');
        peakTime.className = 'text-[var(--tx2)]';
        peakTime.textContent = `Peak recorded ${formatTime(point.peak.timestamp)}`;
        row.append(peakTime);
      }
      box.append(row);
    }
    return box;
  }

  const options = {
    chart: { background: 'transparent', foreColor: ink, animations: { enabled: false }, toolbar: { show: false }, zoom: { enabled: false } },
    theme: { mode: theme },
    colors,
    legend: { show: !comparison, labels: { colors: ink }, position: 'bottom',
      formatter: (name, { seriesIndex }) => {
        const stream = chartStreams[seriesIndex];
        return stream ? `${name} · Avg ${number.format(divide(stream.sum, stream.samples))}` : name;
      } },
    grid: { borderColor: dark ? '#3d425e' : '#dbe2ef', strokeDashArray: 4, padding: { top: 20, right: 16, left: 8 },
      xaxis: { lines: { show: !comparison && !sparse } } },
    dataLabels: {
      enabled: sparse && chartStreams.reduce((total, stream) => total + stream.buckets.length, 0) <= 24,
      formatter: value => value == null ? '' : number.format(value),
      offsetY: -7, style: { colors: [ink] }, background: { enabled: false },
    },
    stroke: { curve: 'straight', width: comparison || sparse ? 0 : 2 },
    markers: { size: 0, showNullDataPoints: false, discrete },
    fill: { type: comparison || sparse ? 'solid' : 'gradient',
      gradient: { opacityFrom: dark ? 0.58 : 0.34, opacityTo: 0.04, stops: [0, 100] } },
    xaxis: comparison ? { type: 'category', labels: { formatter: value => number.format(value) } } : sparse ? {
      type: 'category', labels: { hideOverlappingLabels: true }, tooltip: { enabled: false },
    } : {
      type: 'datetime', labels: { formatter: tickLabel }, tooltip: { enabled: false },
      ...chartBounds,
    },
    yaxis: comparison ? {} : { min: 0, title: { text: 'Average people' }, labels: { formatter: value => number.format(value) } },
    plotOptions: { bar: { horizontal: comparison, borderRadius: 4, columnWidth: '55%', dataLabels: { position: 'top' } } },
    tooltip: {
      theme, shared: !comparison, intersect: false,
      ...(comparison ? {} : { custom: trendTooltip }),
      y: { formatter: value => value == null ? 'No readings' : number.format(value) },
    },
    annotations: { points: peakPoints.map(({ index, bucket }) => ({
      x: bucket.time, y: divide(bucket.sum, bucket.samples), seriesIndex: index,
      marker: { size: 5, fillColor: colors[index], strokeColor: dark ? '#e2e8f9' : '#fff' },
      label: { text: `Peak ${number.format(bucket.peak.count)} · ${moment.tz(bucket.peak.timestamp, timezone).format(singleDay ? 'HH:mm' : 'DD MMM HH:mm')}`,
        borderColor: colors[index], style: { background: colors[index], color: dark ? '#12162d' : '#fff' } },
    })) },
    noData: { text: 'No readings for the selected range' },
  };
  const activeShare = divide(observations - distribution.zero, observations);
  let nextStop = 0;
  const segments = bands.map(([key], index) => {
    const start = nextStop;
    nextStop += divide(distribution[key], observations) * 100;
    return `${distributionColors[index]} ${start}% ${nextStop}%`;
  });

  return <div className="space-y-4 text-[var(--tx)]">
    <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 xl:grid-cols-5">
      <Metric icon={Activity} title="Detection events" value={whole.format(events)} detail="Matching log records" />
      <Metric icon={Video} title="Cameras with readings" value={whole.format(cameras)} blue />
      <Metric icon={Users} title="Peak occupancy" value={peak ? whole.format(peak.peak.count) : '—'} detail={peak && `${peak.label} · ${formatTime(peak.peak.timestamp)}`} />
      <Metric icon={TrendingUp} title="Average occupancy" value={observations ? number.format(sum / observations) : '—'} blue />
      <Metric icon={Clock} title="Active observations" value={observations ? `${(activeShare * 100).toFixed(1)}%` : '—'} detail="Readings with at least one person" />
    </div>

    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Chart view" className="flex flex-wrap gap-1 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] p-1">
          {views.map(([key, label]) => <button key={key} type="button" aria-pressed={view === key}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${view === key ? 'bg-violet-600 text-white' : 'cursor-pointer hover:bg-[var(--bg1)]'}`}
            onClick={() => setView(key)}>{label}</button>)}
        </div>
        {!comparison && <div className={`flex flex-wrap gap-3 text-xs ${secondary}`}>
          {totalDays > 1 && <label className="flex items-center gap-2">
            Trend view
            <select value={trendScope} onChange={event => { setTrendScope(event.target.value); setDetailInterval(''); }}
              className="rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-sm text-[var(--tx)]">
              <option value="profile">Typical day</option>
              <option value="">By date</option>
              {daysWithReadings.map(day => <option key={day} value={day}>{dateLabel(day)}</option>)}
            </select>
          </label>}
          <label className="flex items-center gap-2">
            Interval
            <select value={detail ? detailInterval : interval} disabled={detail && !result?.data}
              onChange={event => (detail ? setDetailInterval : onIntervalChange)(event.target.value)}
              className="rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-sm text-[var(--tx)]">
              <option value="">Auto ({intervalLabels[resolution]})</option>
              {allowedIntervals.map(key => <option key={key} value={key}>{intervalLabels[key]}</option>)}
            </select>
          </label>
        </div>}
      </div>
      {!comparison && observations > 0 && <p className={`mt-3 text-xs ${secondary}`}>
        {profile ? `Average occupancy by local time across ${whole.format(daysWithReadings.length)} of ${whole.format(totalDays)} selected days with readings · ${timezone}.`
          : detail ? `Readings on ${dateLabel(trendScope)}. Summary cards, heatmap and distribution cover the selected range.`
          : `Readings on ${whole.format(daysWithReadings.length)} of ${whole.format(totalDays)} selected days${coverageStart
            ? ` · ${dateLabel(coverageStart)}${coverageStart === coverageEnd ? '' : ` – ${dateLabel(coverageEnd)}`}` : ''}.`}
        {' '}{sparse && periodsWithReadings > 0 ? 'Bars show camera averages for intervals with readings.' : 'Gaps indicate intervals with no readings.'}
      </p>}
      {detail && !result ? <p role="status" className={`py-12 text-center text-sm ${secondary}`}>Loading occupancy trend…</p>
        : detail && result?.failed ? <p role="alert" className={`py-12 text-center text-sm ${secondary}`}>Could not load the occupancy trend.</p>
        : chartStreams.length ? <ReactApexChart key={comparison ? 'comparison' : sparse ? 'sparse-trend' : 'trend'} type={comparison || sparse ? 'bar' : 'area'}
        height={comparison ? Math.max(260, streams.length * 34 + 45) : 320}
        options={options} series={sparseSeries} /> : <p className={`py-12 text-center text-sm ${secondary}`}>No readings for the selected range.</p>}
    </section>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={panel}>
        <h2 className="text-base font-semibold">Hourly occupancy heatmap</h2>
        <p className={`mt-1 text-xs ${secondary}`}>Average for each hour of day across the selected dates · {timezone}</p>
        {streams.length > 0 && <div className="mt-4 overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-xs">
            <thead><tr>
              <th scope="col" className="sticky left-0 z-10 bg-[var(--bg1solid)] p-2 text-left">Camera</th>
              {hourLabels.map(hour => <th key={hour} scope="col" className={`px-1 py-2 ${secondary}`}>{hour}</th>)}
            </tr></thead>
            <tbody>{streams.map(stream => <tr key={stream.id}>
              <th scope="row" className="sticky left-0 z-10 min-w-32 bg-[var(--bg1solid)] p-2 text-left">{stream.label}</th>
              {stream.hours.map(({ sum: hourSum, samples }, hour) => {
                const average = divide(hourSum, samples);
                return <td key={hour} title={samples ? `${whole.format(samples)} readings` : 'No readings'}
                  className="rounded-md px-2 py-2 text-center font-medium tabular-nums"
                  style={{ background: samples ? `color-mix(in srgb, var(--violet) ${12 + Math.min(average * 6, 48)}%, var(--bg2))` : 'var(--bg2)' }}>
                  {samples ? average.toFixed(2) : '—'}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
      <section className={panel}>
        <h2 className="text-base font-semibold">Occupancy distribution</h2>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-5">
          <div className="grid size-36 shrink-0 place-items-center rounded-full" aria-hidden="true"
            style={{ background: observations ? `conic-gradient(${segments.join(', ')})` : 'var(--bg2)' }}>
            <div className="grid size-27 content-center rounded-full bg-[var(--bg1solid)] text-center">
              <strong className="text-lg tabular-nums">{whole.format(observations)}</strong>
              <span className={`text-xs ${secondary}`}>Observations</span>
            </div>
          </div>
          <ul className="min-w-40 flex-1 space-y-2 text-sm">
            {bands.map(([key, label], index) => <li key={key} className={`flex items-center gap-2 ${secondary}`}>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: distributionColors[index] }} aria-hidden="true" />
              {label}
              <strong className="ml-auto tabular-nums text-[var(--tx)]">{(divide(distribution[key], observations) * 100).toFixed(1)}%</strong>
            </li>)}
          </ul>
        </div>
      </section>
    </div>
  </div>;
}
