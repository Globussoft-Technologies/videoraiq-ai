import axios from 'axios';
import getAccessToken from '@/utils/getAccessToken';

const Api_url = import.meta.env.VITE_BACKEND;

const unwrap = (res) => {
  const body = res?.data?.body;
  if (body == null) return res?.data;
  if (Object.prototype.hasOwnProperty.call(body, 'data')) return body.data;
  return body;
};

export const getNvrs = async (skip = 0, limit = 100) => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/nvr/?skip=${skip}&limit=${limit}`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  if (Array.isArray(data)) return { nvrs: data, total: data.length };
  return { nvrs: data?.nvrs ?? data?.data ?? [], total: data?.total ?? data?.totalCount ?? 0 };
};

export const getCamerasByNvr = async (nvrId) => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/channel/nvr/${nvrId}`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  if (Array.isArray(data)) return data;
  return data?.channels ?? data?.data ?? [];
};

export const getChannels = async ({ skip = 0, limit = 100, nvrId = '', search = '', camType = '', engines = '', view = '' } = {}) => {
  const token = getAccessToken();
  const params = new URLSearchParams({
    nvrId,
    skip: String(skip),
    limit: String(limit),
    search,
  });
  if (camType) params.set('camType', Array.isArray(camType) ? camType.filter(Boolean).join(',') : camType);
  if (engines) params.set('engines', Array.isArray(engines) ? engines.filter(Boolean).join(',') : engines);
  if (view) params.set('view', view);
  const res = await axios.get(`${Api_url}/channel/?${params.toString()}`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  if (Array.isArray(data)) return { channels: data, total: data.length };
  return { channels: data?.channels ?? [], total: data?.total ?? data?.totalCount ?? 0 };
};

/** `search` is forwarded to the API, which matches it against each type's
 * display name and its settingType key. Omit it for the full licensed
 * catalogue. */
// GET /detection-settings/types is read by ~7 independent components (Detections,
// DetectionZoneMarking, AlertRecipients, SystemControls, SystemSettings,
// DetectionSettings, IncidentCenter), each via its own useApi — and every mount
// double-fires under React StrictMode in dev. The catalogue changes rarely, so a
// short-lived shared cache + in-flight dedupe collapses that burst into one
// request without any component needing to know.
const DETECTION_TYPES_TTL = 30_000;
let _detectionTypesCache = null; // { at: number, data: object }
let _detectionTypesInFlight = null;

export const getDetectionTypes = async ({ force = false } = {}) => {
  if (!force && _detectionTypesCache && Date.now() - _detectionTypesCache.at < DETECTION_TYPES_TTL) {
    return _detectionTypesCache.data;
  }
  if (!force && _detectionTypesInFlight) return _detectionTypesInFlight;

  _detectionTypesInFlight = (async ({ search = '' } = {}) => {
    const token = getAccessToken();
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    const queryString = params.toString();
    const res = await axios.get(
      `${Api_url}/detection-settings/types${queryString ? `?${queryString}` : ''}`,
      { headers: { 'x-access-token': token } },
    );
    const data = unwrap(res);
    const detectionTypes = data?.detectionTypes ?? data ?? {};
    _detectionTypesCache = { at: Date.now(), data: detectionTypes };
    return detectionTypes;
  })();

  try {
    return await _detectionTypesInFlight;
  } finally {
    _detectionTypesInFlight = null;
  }
};

export const getDetectionSettings = async ({
  skip = 0,
  limit = 50,
  nvrIds = '',
  channelIds = '',
  name = '',
  settingType = '',
} = {}) => {
  const token = getAccessToken();
  const params = new URLSearchParams({
    skip: String(skip),
    limit: String(limit),
  });
  if (nvrIds) params.set('nvrIds', nvrIds);
  if (channelIds) params.set('channelIds', channelIds);
  if (name) params.set('name', name);
  if (settingType) params.set('settingType', settingType);

  const res = await axios.get(`${Api_url}/detection-settings/?${params.toString()}`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  if (Array.isArray(data)) return { settings: data, total: data.length };
  return {
    settings: data?.detectionSettings ?? data?.settings ?? data?.data ?? [],
    total: data?.total ?? data?.totalCount ?? data?.count ?? 0,
  };
};

export const updateDetectionSetting = async (id, data) => {
  const token = getAccessToken();
  const res = await axios.put(`${Api_url}/detection-settings/${id}`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

export const resetDetectionThresholds = async (id) => {
  const token = getAccessToken();
  const res = await axios.put(`${Api_url}/detection-settings/${id}/reset-thresholds`, {}, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

export const resetDetectionThresholdsBatch = async ({ channelId, detectionSettingIds }) => {
  const token = getAccessToken();
  const res = await axios.put(`${Api_url}/detection-settings/reset-thresholds/batch`, {
    channelId,
    detectionSettingIds,
  }, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

const resetAdminConfiguration = async (action, resetToken) => {
  const res = await axios.post(`${Api_url}/detection-settings/${action}`, { confirm: true, resetToken }, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': getAccessToken() },
  });
  if (res.data?.body?.status !== 'success') {
    throw new Error(res.data?.body?.message || 'Failed to reset all detections.');
  }
  window.dispatchEvent(new Event('vq-detection-toggle-change'));
  return unwrap(res);
};

export const resetAllDetections = (token) => resetAdminConfiguration('reset-all', token);
export const resetAllCameraTypes = (token) => resetAdminConfiguration('reset-camera-types', token);
export const verifyDetectionResetPassword = async (password) => {
  const res = await axios.post(`${Api_url}/detection-settings/verify-reset-password`, { password }, {
    headers: { 'x-access-token': getAccessToken() },
  });
  return unwrap(res);
};
export const getBulkDetectionState = async () => {
  const res = await axios.get(`${Api_url}/detection-settings/bulk-control`, {
    headers: { 'x-access-token': getAccessToken() }, timeout: 15000,
  });
  return unwrap(res);
};
export const bulkDetectionControl = async (action, resetToken) => {
  const res = await axios.post(`${Api_url}/detection-settings/bulk-control`, { action, confirm: true, resetToken }, {
    headers: { 'x-access-token': getAccessToken() }, timeout: 30000,
  });
  window.dispatchEvent(new Event('vq-detection-toggle-change'));
  return unwrap(res);
};

/** Create a brand-new DetectionSetting for a camera that has never had this
 * type configured — same POST /detection-settings V1 uses on first save. */
export const createDetectionSetting = async (data) => {
  const token = getAccessToken();
  const res = await axios.post(`${Api_url}/detection-settings`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

/**
 * Reset one camera's DetectionSetting link. The backend deletes the shared
 * setting document only when this was its final linked camera.
 */
export const deleteDetectionSetting = async (id, channelId) => {
  const token = getAccessToken();
  const res = await axios.delete(`${Api_url}/detection-settings/${id}`, {
    headers: { 'x-access-token': token },
    params: channelId ? { channelId } : undefined,
  });
  return unwrap(res);
};

/* ── Global time zone (Detection zone scheduling) ─────────────────────────
 * Same endpoints V1 uses: the admin has ONE saved timezone, and zone schedules
 * (startTime/endTime per zone_config) are interpreted against it. */
export const getTimezones = async () => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/admin/timezones`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  return data?.timezones ?? (Array.isArray(data) ? data : []);
};

export const getSavedTimezone = async () => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/admin/timezone`, {
    headers: { 'x-access-token': token },
  });
  const data = unwrap(res);
  return data?.timezone ?? '';
};

export const updateSavedTimezone = async (timezone) => {
  const token = getAccessToken();
  const res = await axios.put(`${Api_url}/admin/timezone`, { timezone }, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

export const getNvrsWithChannels = async (settingType = '') => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/nvr/with-channels?settingType=${settingType}`, {
    headers: { 'x-access-token': token },
  });
  return unwrap(res) || [];
};

/* ── NVR connect / onboard cameras ──────────────────────────────────────── */
export const registerAndFetchCameras = async (data) => {
  const token = getAccessToken();
  return axios.post(`${Api_url}/nvr/register-and-fetch`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

export const createDirectNvr = async (data) => {
  const token = getAccessToken();
  return axios.post(`${Api_url}/nvr/direct`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

export const addSelectedCameras = async (data) => {
  const token = getAccessToken();
  return axios.post(`${Api_url}/nvr/add-cameras`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

export const updateNvrById = async (id, data) => {
  const token = getAccessToken();
  return axios.patch(`${Api_url}/nvr/${id}`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

export const updateDirectNvr = async (id, data) => {
  const token = getAccessToken();
  return axios.patch(`${Api_url}/nvr/direct/${id}`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

export const deleteNvrById = async (id) => {
  const token = getAccessToken();
  return axios.delete(`${Api_url}/nvr/${id}`, {
    headers: { 'x-access-token': token },
  });
};

export const getNvrCamerasForEdit = async (nvrId) => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/nvr/edit/${nvrId}`, {
    headers: { 'x-access-token': token },
  });
  return res?.data?.body;
};

export const removeNvrCamera = async (cameraId) => {
  const token = getAccessToken();
  return axios.delete(`${Api_url}/nvr/camera/${cameraId}`, {
    headers: { 'x-access-token': token },
  });
};

export const refetchNvrChannels = async (nvrId) => {
  const token = getAccessToken();
  return axios.patch(`${Api_url}/nvr/refetch/${nvrId}`, {}, {
    headers: { 'x-access-token': token },
  });
};

/* ── Camera Settings page (per-NVR channel + department assignment) ────── */
export const getNvrChannelDetails = async (nvrId) => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/channel/nvr/${nvrId}`, {
    headers: { 'x-access-token': token },
  });
  return res?.data?.body;
};

export const updateChannel = async (channelId, data) => {
  const token = getAccessToken();
  return axios.put(`${Api_url}/channel/${channelId}`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
};

/**
 * Enable/disable one detection type on one camera — the same single endpoint
 * V1's "Applied Types" popover uses for both directions. Returns a 404 if the
 * type has never been linked to this camera (no auto-create, matching V1).
 */
export const toggleChannelDetection = async ({ channelId, detectionType, enable }) => {
  const token = getAccessToken();
  try {
    const res = await axios.put(`${Api_url}/channel/detection/toggle`, { channelId, detectionType, enable }, {
      headers: { 'Content-Type': 'application/json', 'x-access-token': token },
    });
    window.dispatchEvent(new CustomEvent('vq-detection-toggle-change', {
      detail: { channelId, detectionType, enable },
    }));
    return res;
  } catch (err) {
    const isSpecialType =
      detectionType === 'fireSmokeDetectionSettings' ||
      detectionType === 'personFallSickDetectionSettings';

    const isDsFailure =
      err?.response?.status >= 500 ||
      err?.response?.data?.message?.toLowerCase()?.includes('failed to start detection') ||
      err?.response?.data?.body?.message?.toLowerCase()?.includes('failed to start detection') ||
      !err?.response;

    if (isSpecialType && isDsFailure && err?.response?.status !== 503) {
      const fallbackRes = await axios.put(`${Api_url}/channel/${channelId}`, {
        detections: {
          [detectionType]: {
            enabled: enable,
          },
        },
      }, {
        headers: { 'Content-Type': 'application/json', 'x-access-token': token },
      });
      window.dispatchEvent(new CustomEvent('vq-detection-toggle-change', {
        detail: { channelId, detectionType, enable },
      }));
      return fallbackRes;
    }
    throw err;
  }
};

/** Get schedule for one camera linked to a detection setting */
export const getDetectionSchedule = async (settingId, channelId) => {
  const token = getAccessToken();
  const res = await axios.get(`${Api_url}/detection-settings/${settingId}/schedule/${channelId}`, {
    headers: { 'x-access-token': token },
  });
  return unwrap(res);
};

/** Update schedule for one camera linked to a detection setting */
export const updateDetectionSchedule = async (settingId, channelId, data) => {
  const token = getAccessToken();
  const res = await axios.put(`${Api_url}/detection-settings/${settingId}/schedule/${channelId}`, data, {
    headers: { 'Content-Type': 'application/json', 'x-access-token': token },
  });
  return unwrap(res);
};

/** Delete schedule for one camera linked to a detection setting */
export const deleteDetectionSchedule = async (settingId, channelId) => {
  const token = getAccessToken();
  const res = await axios.delete(`${Api_url}/detection-settings/${settingId}/schedule/${channelId}`, {
    headers: { 'x-access-token': token },
  });
  return unwrap(res);
};
