import React, { useMemo } from 'react';
import Chart from 'react-apexcharts';
import { Panel } from '@/components/primitives';
import { Empty } from '@/components/States';
import { dateLabel, displayText, numberLabel } from './personCountData';

const purple = '#8054e9';
const baseOptions = {
  chart: { fontFamily: 'inherit', toolbar: { show: false }, animations: { enabled: false }, foreColor: 'var(--tx2)' },
  grid: { borderColor: 'var(--bd)', strokeDashArray: 3 },
  legend: { show: false }, dataLabels: { enabled: false },
};

function trendTooltip(point, session) {
  if (!point || !session) return '';
  const tooltip = document.createElement('div');
  tooltip.className = 'space-y-1 px-3 py-2 text-xs';
  const title = document.createElement('strong');
  title.textContent = dateLabel(point.x);
  tooltip.append(title);
  for (const value of [
    numberLabel(point.y) + ' people',
    'Camera · ' + displayText(session.cameraName || (session.camera && 'Unnamed camera')),
    'NVR · ' + displayText(session.nvrName || (session.nvr && 'Unnamed NVR')),
    'Zone · ' + displayText(session.zone),
  ]) {
    const line = document.createElement('div');
    line.textContent = value;
    tooltip.append(line);
  }
  return tooltip;
}

export const PersonCountTrend = React.memo(function PersonCountTrend({ sessions, incident = false }) {
  const { options, series } = useMemo(() => {
    const series = sessions.map((session) => ({ name: 'Person count', data: session.points }));
    const singlePoints = sessions.flatMap((session, seriesIndex) => session.points.length === 1
      ? [{ seriesIndex, dataPointIndex: 0, size: 5, fillColor: purple, strokeColor: '#fff' }] : []);
    const pointCount = sessions.reduce((total, session) => total + session.points.length, 0);
    const firstTimestamp = sessions[0]?.points[0]?.x;
    const singleTimestamp = sessions.length > 0 && sessions.every(({ points }) => points[0].x === firstTimestamp && points.at(-1).x === firstTimestamp);
    return {
      series,
      options: {
        ...baseOptions,
        colors: [purple],
        chart: { ...baseOptions.chart, toolbar: { show: true, tools: { download: false, selection: false } }, zoom: { enabled: true, type: 'x', autoScaleYaxis: true, allowMouseWheelZoom: false } },
        stroke: { curve: 'monotoneCubic', width: 2 },
        markers: { size: pointCount <= 180 ? 3 : 0, hover: { size: 6 }, discrete: singlePoints },
        xaxis: { type: 'datetime', ...(singleTimestamp && { min: firstTimestamp - 30000, max: firstTimestamp + 30000 }), title: { text: 'Timestamp' }, labels: { formatter: (_, value) => dateLabel(value, incident ? 'HH:mm:ss' : 'DD MMM HH:mm') } },
        yaxis: { min: 0, decimalsInFloat: 0, title: { text: 'People detected' } },
        tooltip: { shared: false, intersect: false, custom: ({ seriesIndex, dataPointIndex }) => trendTooltip(sessions[seriesIndex]?.points[dataPointIndex], sessions[seriesIndex]) },
      },
    };
  }, [sessions, incident]);
  return series.length ? <Chart options={options} series={series} type="line" height={incident ? 250 : 300} /> : <Empty minH={125} label="No timestamped people counts for this selection." />;
});

export function ComparisonChart({ groups, selected, onSelect }) {
  const names = new Map();
  const categories = groups.map(({ name }) => {
    const count = (names.get(name) || 0) + 1;
    names.set(name, count);
    return count > 1 ? name + ' (' + count + ')' : name;
  });
  const options = {
    ...baseOptions,
    chart: { ...baseOptions.chart, zoom: { enabled: false, allowMouseWheelZoom: false }, events: { dataPointSelection: (_, __, { dataPointIndex }) => { const group = groups[dataPointIndex]; if (group) onSelect(group.id); } } },
    colors: [purple], plotOptions: { bar: { borderRadius: 4, columnWidth: '58%', distributed: true } }, fill: { opacity: 1 },
    xaxis: { categories, title: { text: 'Camera' }, labels: { trim: true, hideOverlappingLabels: true, maxHeight: 65 } },
    yaxis: { min: 0, title: { text: 'Average people' }, labels: { formatter: numberLabel } },
    tooltip: { custom: ({ dataPointIndex }) => { const group = groups[dataPointIndex]; if (!group) return ''; const tooltip = document.createElement('div'); tooltip.className = 'px-3 py-2 text-xs'; tooltip.textContent = categories[dataPointIndex] + ' · ' + numberLabel(group.average) + ' people per observation (' + numberLabel(group.observations) + ' observations)'; return tooltip; } },
    states: { active: { filter: { type: 'none' } } },
  };
  return (
    <Panel className="min-w-0 p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Camera-wise Person Count</h2><p className="mt-1 text-xs text-[var(--tx3)]">Average people per observation</p></div>
        <select aria-label="Focus camera trend" value={selected} onChange={(event) => onSelect(event.target.value)} className="max-w-44 rounded-lg border border-[var(--bd)] bg-[var(--bg1)] px-2.5 py-1.5 text-xs"><option value="">All cameras</option>{groups.map(({ id }, index) => <option key={id} value={id}>{categories[index]}</option>)}</select>
      </div>
      {groups.length ? <div className="overflow-x-auto"><div style={{ minWidth: Math.max(0, groups.length * 64) }}><Chart type="bar" height={233} options={options} series={[{ name: 'Average people', data: groups.map(({ id, average }, index) => ({ x: categories[index], y: average, fillColor: !selected || selected === id ? purple : '#a1a1aa' })) }]} /></div></div> : <Empty minH={150} label="No observations linked to a camera." />}
    </Panel>
  );
}
