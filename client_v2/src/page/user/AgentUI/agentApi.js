import { api } from '@/helpers/client';

const backend = String(import.meta.env.VITE_BACKEND || '').replace(/\/+$/, '');
const base = /\/api\/v2$/i.test(backend) ? '/agent-chat' : '/api/v2/agent-chat';
const endpoint = (path = '') => `${base}${path}`;
const data = (response) => response.data;

export const agentApi = {
  transcribe: ({ audio, signal, requestId, onUploadProgress }) => {
    const form = new FormData();
    form.append('audio', audio);
    if (requestId) form.append('request_id', requestId);
    return api.post(endpoint('/transcribe'), form, { signal, timeout: 65_000, onUploadProgress, headers: { 'Content-Type': undefined } }).then(data);
  },
  list: () => api.get(endpoint('/conversations')).then(data),
  commands: () => api.get(endpoint('/commands')).then(data),
  nvrForm: (id) => api.get(endpoint(`/nvr-forms/${encodeURIComponent(id)}`)).then(data),
  nvrStep: (id, step, body) => api.post(endpoint(`/nvr-forms/${encodeURIComponent(id)}/${step}`), body, { timeout: step === 'cancel' ? 10_000 : 150_000 }).then(data),
  command: (id, command, requestId = crypto.randomUUID().replaceAll('-', '')) => api.post(endpoint(id ? `/conversations/${encodeURIComponent(id)}/commands` : '/commands'), {
    command, request_id: requestId,
  }).then(data),
  exportConversation: (id, format) => api.get(endpoint(`/conversations/${encodeURIComponent(id)}/export/${format}`), { responseType: 'blob' }).then(data),
  create: (options) => api.post(endpoint('/conversations'), undefined, options).then(data),
  get: (id) => api.get(endpoint(`/conversations/${encodeURIComponent(id)}`)).then(data),
  remove: (id) => api.delete(endpoint(`/conversations/${encodeURIComponent(id)}`)).then(data),
  send: (id, message, requestId, options) => api.post(endpoint(`/conversations/${encodeURIComponent(id)}/messages`), { request_id: requestId, message }, options).then(data),
  sendImageMessage: (id, message, images, requestId) => api.post(endpoint(`/conversations/${encodeURIComponent(id)}/image-messages`), {
    request_id: requestId, message, images,
  }, { timeout: 95_000 }).then(data),
  chatImage: (id, imageId, signal) => api.get(endpoint(`/conversations/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`), {
    responseType: 'blob', signal,
  }).then(data),
  run: (id, signal, timeout = 35_000) => api.get(endpoint(`/runs/${encodeURIComponent(id)}`), { timeout, signal }).then(data),
  cancel: (id) => api.post(endpoint(`/runs/${encodeURIComponent(id)}/cancel`)).then(data),
  recover: (id) => api.post(endpoint(`/runs/${encodeURIComponent(id)}/recover`)).then(data),
  decision: (id, proposal) => api.post(endpoint(`/actions/${encodeURIComponent(id)}/decision`), proposal).then(data),
  preview: (id) => api.get(endpoint(`/actions/${encodeURIComponent(id)}/preview`), { responseType: 'blob' }).then(data),
  reportFile: (reportId, fileName, { onProgress } = {}) => api.get(endpoint(`/reports/${encodeURIComponent(reportId)}/${encodeURIComponent(fileName)}`), {
    responseType: 'blob',
    onDownloadProgress: (event) => onProgress?.({
      phase: 'downloading',
      loadedBytes: event.loaded,
      totalBytes: event.total || 0,
    }),
  }).then((response) => response.data),
  capabilities: (signal) => api.get(endpoint('/capabilities'), { signal }).then(data),
  guide: (name, signal) => api.get(endpoint('/guides/' + encodeURIComponent(name)), { signal, timeout: 10_000 }).then(data),
  guideImage: (file, signal) => api.get(endpoint('/guides/' + encodeURIComponent(file)), { responseType: 'blob', signal, timeout: 12_000 }).then(data),
  cameraInventory: (id, signal) => api.get(endpoint('/camera-inventory/' + encodeURIComponent(id)), { signal }).then(data),
  cameraInventoryExportLinks: async (id) => {
    const response = await api.post(endpoint('/camera-inventory/' + encodeURIComponent(id) + '/export-links'));
    const { grant, images } = response.data;
    const keyPattern = /^[a-f0-9]{32}$/i;
    return new Map(Object.entries(images || {}).flatMap(([file, key]) => {
      if (typeof grant !== 'string' || !keyPattern.test(grant) || typeof key !== 'string' || !keyPattern.test(key)) return [];
      const url = new URL(api.getUri({ url: endpoint('/export-image/' + grant + '/' + key) }), window.location.origin);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? [[file, url.href]] : [];
    }));
  },
  cameraInventoryImage: (id, fileName, signal) => api.get(
    endpoint('/camera-inventory/' + encodeURIComponent(id) + '/images/' + encodeURIComponent(fileName)),
    { responseType: 'blob', signal, timeout: 15_000 },
  ).then(data),
  events: (id, after, signal) => api.get(endpoint(`/runs/${encodeURIComponent(id)}/events`), {
    params: { after }, responseType: 'text', headers: { Accept: 'text/event-stream' }, signal,
  }).then(data),
};
