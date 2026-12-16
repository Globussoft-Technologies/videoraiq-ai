import axios from 'axios';
import moment from 'moment-timezone';
import getAccessToken from '@/utils/getAccessToken';
import { getSessionId } from '@/utils/sessionIdentity';
import { createPendingRead } from '../utils/pendingRead';

const Api_url = import.meta.env.VITE_BACKEND;
const pendingDashboardRead = createPendingRead();

export function recentIncidentDateRange(timezone) {
  const today = moment.tz(timezone);
  return {
    startDate: today.clone().subtract(29, 'days').format('YYYY-MM-DD'),
    endDate: today.format('YYYY-MM-DD'),
  };
}

const unwrap = (res) => {
  const body = res?.data?.body;
  if (body == null) return res?.data;
  if (Object.prototype.hasOwnProperty.call(body, 'data')) return body.data;
  return body;
};

export const fetchIncidents = async ({ skip = 0, limit = 12 } = {}, filter = {}, { sharePending = false } = {}) => {
  const token = getAccessToken();
  const url = `${Api_url}/incidents?skip=${skip}&limit=${limit}`;
  const read = async () => (await axios.post(
    url,
    filter,
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  ))?.data;
  const responseData = sharePending
    ? await pendingDashboardRead(JSON.stringify([url, token, getSessionId(), filter]), read)
    : await read();
  const d = responseData || {};
  const body = d.body || {};
  const bodyData = body.data || {};
  const items =
    (Array.isArray(d.data) && d.data) ||
    (Array.isArray(body.data) && body.data) ||
    (Array.isArray(bodyData.result) && bodyData.result) ||
    (Array.isArray(bodyData.items) && bodyData.items) ||
    [];
  return {
    items,
    totalCount: d.totalCount ?? body.totalCount ?? bodyData.totalCount ?? bodyData.count ?? items.length,
    counts: d.counts || body.counts || bodyData.counts || null,
  };
};

const SPECIAL_LOG_ENDPOINTS = {
  personPostureDetection: 'person-posture-detection',
  personSittingOnCan: 'person-sitting-on-can',
  personUnderSuspendedLoad: 'suspended-load',
  cansStackDetection: 'cans-stack-detection',
};

export const fetchDetectionLogs = async ({ incidentType, skip = 0, limit = 12, filter = {} } = {}) => {
  const endpoint = SPECIAL_LOG_ENDPOINTS[incidentType];
  if (!endpoint) return fetchIncidents({ skip, limit }, filter);
  const token = getAccessToken();
  const params = new URLSearchParams({ skip: String(skip), limit: String(limit) });
  const query = {
    channelId: filter.channelId?.[0],
    startDate: filter.startDate,
    endDate: filter.endDate,
    severity: filter.severity?.[0],
    posture: filter.posture,
    observedLayers: filter.observedLayers,
  };
  Object.entries(query).forEach(([key, value]) => {
    if (value) params.set(key, String(value));
  });
  const res = await axios.get(`${Api_url}/incidents/logs/${endpoint}?${params.toString()}`, {
    headers: { 'x-access-token': token },
  });
  const payload = unwrap(res) || {};
  const items = Array.isArray(payload.data) ? payload.data : (Array.isArray(payload.items) ? payload.items : []);
  return { items, totalCount: payload.totalCount ?? items.length, counts: payload.severityCounts || null };
};

// Fetches a single incident by id — used to deep-link a notification straight
// to its alert, since the general feed may not include it (older, or filtered
// out by the current severity/status/date tabs).
export const fetchIncidentById = async (incidentId) => {
  const token = getAccessToken();
  const res = await axios.get(
    `${Api_url}/incidents/getIncident`,
    { params: { incidentId }, headers: { 'x-access-token': token } }
  );
  const d = res?.data || {};
  const items = Array.isArray(d.data) ? d.data : [];
  return items[0] || null;
};

export const fetchIncidentStats = async (filter = {}) => {
  const token = getAccessToken();
  const res = await axios.post(
    `${Api_url}/dashboard/headerStats`,
    filter,
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return unwrap(res) || {};
};

export const fetchDetectionTypes = async ({ skip = 0, limit = 100, includeDoorAccess = false } = {}) => {
  const token = getAccessToken();
  const res = await axios.get(
    `${Api_url}/incidents/getIncidentLists?skip=${skip}&limit=${limit}`,
    { headers: { 'x-access-token': token }, params: includeDoorAccess ? { includeDoorAccess } : undefined }
  );
  const body = res?.data?.body;
  const result = body?.data?.result || body?.data || body || [];
  return Array.isArray(result) ? result : [];
};

export const fetchIncidentsByType = async ({ incidentType, skip = 0, limit = 12 } = {}) => {
  const token = getAccessToken();
  const res = await axios.get(
    `${Api_url}/dashboard/getIncidentsByType`,
    { params: { incidentType, skip, limit }, headers: { 'x-access-token': token } }
  );
  return unwrap(res) || {};
};

export const updateReportStatus = async (payload) => {
  const token = getAccessToken();
  const res = await axios.post(
    `${Api_url}/incidents/update-report-status`,
    payload,
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return unwrap(res);
};
export const updateIncidentResolved = async ({ incidentId, incidentType, resolved = true }) => {
  const token = getAccessToken();
  const res = await axios.put(
    `${Api_url}/incidents/${incidentId}`,
    { resolved, incidentType },
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return unwrap(res);
};

export const bulkResolveIncidents = async ({ mode, incidentIds = [], filters = {} }) => {
  const token = getAccessToken();
  const res = await axios.put(
    `${Api_url}/incidents/bulk`,
    { mode, incidentIds, filters, resolved: true },
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return unwrap(res) || {};
};

export const deleteIncidents = async (incidentIds = []) => {
  const token = getAccessToken();
  const res = await axios.delete(
    `${Api_url}/incidents/delete-by-incidentIds`,
    { data: { incidentIds }, headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return unwrap(res);
};
