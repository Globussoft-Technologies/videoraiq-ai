import moment from 'moment-timezone';
import { getConfiguredTimezone } from '@/utils/timezone';
import { fetchPersonCountLogs } from './Api';

const BATCH_SIZE = 200;
const text = (value) => typeof value === 'string' ? value.trim() : '';
const id = (value) => text(value) || text(value?._id) || text(value?.id);

export const formatNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
export const numberLabel = (value) => value == null ? '—' : formatNumber.format(value);
export const displayText = (value) => value || '—';

export function timestamp(value) {
  if (value == null || value === '') return NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  return moment.utc(value, moment.ISO_8601, true).valueOf();
}

export const dateLabel = (value, format = 'DD MMM YYYY, HH:mm:ss') => Number.isFinite(value)
  ? moment.tz(value, getConfiguredTimezone()).format(format)
  : '—';

function personCount(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value.trim()))) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function normalizeIncident(record) {
  const samples = Array.isArray(record.timeSeries) ? record.timeSeries : [];
  const points = samples.flatMap((sample) => {
    const x = timestamp(sample?.timestamp);
    const y = personCount(sample?.count);
    return Number.isFinite(x) && y !== null ? [{ x, y }] : [];
  }).sort((a, b) => a.x - b.x);
  const severity = text(record.severity).toLowerCase();
  const camera = id(record.channelId) || id(record.cameraId) || id(record.channelData);
  const nvr = id(record.nvrId) || id(record.nvrData);
  return {
    id: record._id,
    time: timestamp(record.timeOfIncident),
    count: personCount(record.count) ?? points.at(-1)?.y ?? null,
    points,
    camera,
    cameraAlias: id(record.cameraId),
    cameraName: text(record.channelData?.customName) || text(record.channelData?.name) ||
      text(record.channelId?.customName) || text(record.channelId?.name) || text(record.cameraName),
    nvr,
    nvrName: text(record.nvrData?.nvrName) || text(record.nvrData?.name) || text(record.nvrId?.nvrName) ||
      text(record.nvrId?.name) || text(record.nvrName),
    zone: text(record.zone),
    confidence: Number.isFinite(record.ConfidenceScoreInPercentage) ? record.ConfidenceScoreInPercentage : null,
    severity,
    severityLabel: severity ? severity[0].toUpperCase() + severity.slice(1) : '',
    status: record.resolved === true ? 'Resolved' : record.resolved === false ? 'Open' : 'Unknown',
    description: text(record.description),
    image: text(record.Image || record.image),
    video: text(record.videoLink || record.videoUrl || record.video),
  };
}

export function resolveDeviceNames(records, catalogue) {
  const nvrs = new Map();
  const cameras = new Map();
  for (const nvr of catalogue) {
    const nvrId = id(nvr);
    const nvrName = text(nvr.nvrName) || text(nvr.name);
    if (nvrId && nvrName) nvrs.set(nvrId, nvrName);
    for (const camera of nvr.channels || []) {
      const cameraId = id(camera);
      const name = text(camera.customName) || text(camera.name);
      if (cameraId && name) cameras.set(cameraId, name);
    }
  }
  return records.map((record) => ({
    ...record,
    cameraName: record.cameraName || cameras.get(record.camera) || cameras.get(record.cameraAlias) || '',
    nvrName: record.nvrName || nvrs.get(record.nvr) || '',
  }));
}

async function readPages(params) {
  const incidents = new Map();
  let first;
  for (let skip = 0; ; skip += BATCH_SIZE) {
    const response = await fetchPersonCountLogs({ ...params, skip, limit: BATCH_SIZE, sortField: 'timeOfIncident' });
    const page = response?.data?.body?.data;
    if (!Array.isArray(page?.data) || !Number.isSafeInteger(page.totalCount) || page.totalCount < 0) {
      throw new Error('The Person Count API returned an invalid response.');
    }
    first ??= page;
    for (const record of page.data) {
      if (record?._id) incidents.set(record._id, record);
    }
    if (page.totalCount !== first.totalCount || page.data.length !== Math.min(BATCH_SIZE, first.totalCount - skip)) return null;
    if (skip + BATCH_SIZE >= first.totalCount) break;
  }
  if (incidents.size !== first.totalCount) return null;
  return { totalCount: first.totalCount, severityCounts: first.severityCounts, records: [...incidents.values()].map(normalizeIncident) };
}

export async function loadPersonCounts(params) {
  const result = await readPages(params) ?? await readPages(params);
  if (!result) throw new Error('Detection records changed during loading. Refresh to try again.');
  return result;
}

function addCounts(groups, key, name, values) {
  if (!key || !values.length) return;
  const group = groups.get(key) || { id: key, name, sum: 0, observations: 0 };
  group.sum += values.reduce((total, value) => total + value, 0);
  group.observations += values.length;
  groups.set(key, group);
}

export function summarize(records, range) {
  const timezone = getConfiguredTimezone();
  const start = moment.tz(range[0], timezone).startOf('day').valueOf();
  const end = moment.tz(range[1], timezone).endOf('day').valueOf();
  let latest = null;
  const severityCounts = { moderate: 0, high: 0 };
  const cameras = new Map();
  const sessions = [];
  for (const record of records) {
    const points = record.points.filter(({ x }) => x >= start && x <= end);
    if (points.length) sessions.push({ ...record, points });
    const last = points.at(-1) ?? (!record.points.length && record.count != null && Number.isFinite(record.time)
      ? { x: record.time, y: record.count } : null);
    if (last && (!latest || last.x > latest.x)) latest = last;
    if (Object.hasOwn(severityCounts, record.severity)) severityCounts[record.severity] += 1;
    const values = points.length ? points.map(({ y }) => y) : record.count == null ? [] : [record.count];
    addCounts(cameras, record.camera, record.cameraName || 'Unnamed camera', values);
  }
  const rankedCameras = [...cameras.values()].map((group) => ({ ...group, average: group.sum / group.observations }))
    .sort((a, b) => b.average - a.average || a.name.localeCompare(b.name));
  return { latest, severityCounts, sessions, cameras: rankedCameras };
}

export function filterOptions(records, key, label = key, missingName = '') {
  const options = new Map();
  for (const row of records) {
    if (row[key] && (!options.has(row[key]) || row[label])) options.set(row[key], row[label] || missingName);
  }
  const labels = new Map();
  return [...options].sort((a, b) => a[1].localeCompare(b[1])).map(([value, name]) => {
    const count = (labels.get(name) || 0) + 1;
    labels.set(name, count);
    return { id: value, label: count > 1 ? name + ' (' + count + ')' : name };
  });
}
