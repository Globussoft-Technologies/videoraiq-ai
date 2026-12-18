import api, { unwrap, unwrapWithMessage } from './client';

const BASE = '/attendance-auto-email-reports';

const listData = (res) => {
  const data = unwrap(res) || {};
  const reports = data?.reports ?? data?.data ?? data?.items ?? (Array.isArray(data) ? data : []);
  return {
    reports,
    total: data?.total ?? data?.totalCount ?? data?.count ?? reports.length,
  };
};

export async function getAutoEmailReports({ page = 1, limit = 10, search = '' } = {}) {
  const res = await api.get(BASE, { params: { page, limit, search } });
  return listData(res);
}

export async function getAutoEmailReport(id) {
  const res = await api.get(`${BASE}/${id}`);
  return unwrap(res);
}

export async function createAutoEmailReport(payload) {
  const res = await api.post(BASE, payload);
  return unwrapWithMessage(res);
}

export async function updateAutoEmailReport(id, payload) {
  const res = await api.put(`${BASE}/${id}`, payload);
  return unwrapWithMessage(res);
}

export async function deleteAutoEmailReport(id) {
  const res = await api.delete(`${BASE}/${id}`);
  return unwrap(res);
}

export async function getAttendanceAudienceOptions({ search = '' } = {}) {
  const res = await api.get(`${BASE}/audience-options`, { params: { search } });
  const data = unwrap(res) || {};
  return {
    employees: data?.employees ?? [],
    departments: data?.departments ?? [],
    shifts: data?.shifts ?? [],
    cameras: data?.cameras ?? [],
    attendanceColumns: data?.attendanceColumns ?? [],
    nvrs: data?.nvrs ?? [],
    vehicleLocations: data?.vehicleLocations ?? [],
    vehicleColumns: data?.vehicleColumns ?? [],
    breakColumns: data?.breakColumns ?? [],
  };
}

export async function previewAutoEmailReport(id) {
  const res = await api.post(`${BASE}/${id}/preview`);
  return unwrap(res);
}

export async function sendAutoEmailReportNow(id, payload = undefined) {
  const res = await api.post(`${BASE}/${id}/send-now`, payload);
  return unwrap(res);
}

export async function downloadVehicleAutoEmailReport(id, format) {
  const res = await api.get(BASE + '/' + id + '/download/' + format, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const link = document.createElement('a');
  const filename = res.headers['content-disposition']?.match(/filename="([^"]+)"/i)?.[1];
  link.href = url;
  link.download = filename || 'vehicle-check-in-out.' + format;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
