import api, { unwrap } from '@/helpers/client';
import moment from 'moment';
import { measurementRecordMediaUrls } from './mediaUrls';

const BASE = '/measurement-logs';

export function toIsoWindow({ from, to } = {}) {
  return {
    ...(from && { fromDate: moment(from, 'YYYY-MM-DD').startOf('day').toISOString() }),
    ...(to && { toDate: moment(to, 'YYYY-MM-DD').endOf('day').toISOString() }),
  };
}

/**
 * Fetch mattress QC measurement records. Server derives Pass / Mismatch /
 * QR-error from the raw `measurement_incidents` status + per-axis deviation
 * and returns rows already in the table's shape.
 */
export async function getMeasurementRecords(params = {}, { signal } = {}) {
  const res = await api.get(BASE, { params, signal });
  const data = unwrap(res) || {};
  return {
    rows: (data.rows ?? []).map(row => measurementRecordMediaUrls(row, import.meta.env.VITE_BACKEND)),
    total: data.total ?? 0,
    totalGroups: data.totalGroups,
    stats: data.stats ?? null,
    skus: data.skus ?? [],
    stations: data.stations ?? [],
  };
}

export async function getMeasurementExportRows(filters) {
  const { rows } = await getMeasurementRecords({ ...filters, all: true });
  return rows;
}

/**
 * KPI row + the three analytics cards (deviation by axis, hourly throughput /
 * failures, mismatch rate by SKU). Same filters as getMeasurementRecords,
 * plus optional fromDate / toDate (ISO). Defaults server-side to the last 24h.
 */
export async function getMeasurementAnalytics(params = {}) {
  const res = await api.get(`${BASE}/analytics`, { params });
  const data = unwrap(res) || {};
  return {
    window: data.window ?? null,
    kpis: data.kpis ?? null,
    deviationByAxis: data.deviationByAxis ?? [],
    throughput: data.throughput ?? [],
    throughputUnit: data.throughputUnit ?? 'hour',
    mismatchBySku: data.mismatchBySku ?? [],
  };
}

/**
 * Server-side search for the "Mismatch Rate by SKU" modal.
 * `q` filters by SKU / model text; `fromDate` / `toDate` (ISO) scope the window
 * (defaults server-side to the last 24h, matching the analytics card).
 */
export async function searchMismatchBySku(params = {}) {
  const res = await api.get(`${BASE}/mismatch-by-sku`, { params });
  const data = unwrap(res) || {};
  return {
    rows: data.rows ?? [],
    total: data.total ?? (data.rows ?? []).length,
    q: data.q ?? '',
  };
}
