import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { detectionEnabled, mergeCameraDetectionStatus } from '../src/helpers/cameraDetectionStatus.js';

const source = await readFile(new URL('../src/page/user/Configure/Detections/Detections.jsx', import.meta.url), 'utf8');
const hydrate = runInNewContext(`(${source.slice(source.indexOf('function mergeDetectionSetting('), source.indexOf('\nfunction settingFromEntry('))})`, {
  findSettingForCamera: result => result.settings[0],
  getLinkedCameras: item => item.cameras,
  getDetectionSetting: item => item.setting,
  getSettingUiData: () => null,
  cameraWithNvr: camera => camera,
  mergeCameraStreamFields: camera => camera,
  detectionEnabled,
});

for (const enabled of [true, false]) {
  test(`detail hydration retains camera enabled=${enabled} despite conflicting nested/shared settings`, () => {
    const camera = { _id: 'camera', detections: { crowd: { enabled, id: 's' }, other: { enabled } } };
    const setting = { _id: 's', enabled: !enabled };
    const hydrated = hydrate(camera, 'nvr', 'crowd', { settings: [{
      setting, cameras: [{ _id: 'camera', detections: { crowd: { enabled: !enabled, id: 's' }, other: { enabled: !enabled } } }],
    }] });
    assert.equal(hydrated.detections.crowd.enabled, enabled);
    assert.equal(hydrated.detections.other.enabled, enabled);
    assert.equal(hydrated.detections.crowd.id, setting);
  });
}

test('camera running status takes precedence over shared setting status in both directions', () => {
  assert.equal(detectionEnabled({ enabled: true }, false), true);
  assert.equal(detectionEnabled({ enabled: false }, true), false);
  assert.equal(detectionEnabled(true, false), true);
  assert.equal(detectionEnabled(false, true), false);
  assert.equal(detectionEnabled({ id: 'setting' }, true), true);
});

test('renewal updates paused status while keeping the populated setting and draft references', () => {
  const setting = { _id: 'setting', settings: { threshold: 0.6 }, zones: [] };
  const current = { _id: 'camera', subscriptionPaused: true, detections: {
    crowd: { id: setting, enabled: false, subscriptionPaused: true },
    other: { id: 'other', enabled: false },
  } };
  const fresh = { _id: 'camera', subscriptionPaused: false, detections: {
    crowd: { id: { _id: 'setting', settings: { threshold: 0.3 } }, enabled: true, subscriptionPaused: false },
  } };
  const merged = mergeCameraDetectionStatus(current, fresh);
  assert.equal(merged.detections.crowd.enabled, true);
  assert.equal(merged.subscriptionPaused, false);
  assert.equal(merged.detections.crowd.subscriptionPaused, false);
  assert.equal(merged.detections.crowd.id, setting);
  assert.equal(merged.detections.other, current.detections.other);
  assert.equal(current.detections.crowd.enabled, false);
});

test('normal remote pause/resume reconciles even when shared configuration says the opposite', () => {
  const setting = { _id: 's', enabled: true };
  const running = { _id: 'camera', detections: { crowd: { id: setting, enabled: true } } };
  const paused = mergeCameraDetectionStatus(running, { _id: 'camera', detections: { crowd: { enabled: false } } });
  assert.equal(paused.detections.crowd.enabled, false);
  assert.equal(paused.detections.crowd.id, setting);
  const resumed = mergeCameraDetectionStatus(paused, { _id: 'camera', detections: { crowd: { enabled: true } } });
  assert.equal(resumed.detections.crowd.enabled, true);
});

test('unchanged or incomplete responses do not remount configuration editors', () => {
  const current = { _id: 'camera', detections: { crowd: { id: { _id: 's' }, enabled: true } } };
  assert.equal(mergeCameraDetectionStatus(current, { _id: 'camera', detections: { crowd: { enabled: true } } }), current);
  assert.equal(mergeCameraDetectionStatus(current, { _id: 'camera', detections: { crowd: { id: null } } }), current);
  assert.equal(mergeCameraDetectionStatus(current, null), current);
});

test('a delayed response for a different camera is ignored', () => {
  const current = { _id: 'new-camera', detections: { crowd: { enabled: false } } };
  assert.equal(mergeCameraDetectionStatus(current, { _id: 'old-camera', detections: { crowd: { enabled: true } } }), current);
  assert.equal(mergeCameraDetectionStatus(null, { _id: 'camera' }), null);
});

function statusEffect(fetchCameras) {
  let current = { _id: 'camera', detections: { crowd: { id: { _id: 's' }, enabled: false } } };
  const listeners = new Map();
  const socketListeners = new Map();
  const version = { current: 0 };
  let cleanup;
  let poll;
  const target = {
    addEventListener: (event, fn) => listeners.set(event, fn),
    removeEventListener: event => listeners.delete(event),
  };
  const document = { ...target, hidden: false };
  runInNewContext(source.slice(source.indexOf('  // Renewal and changes'), source.indexOf('  const handleZoneCameraTypeChange')), {
    useEffect: fn => { cleanup = fn(); },
    enteredDetections: true, zoneCamera: current, zoneCameraNvrId: 'nvr',
    detectionToggleLoading: '', resettingSetting: false,
    cameraReadVersionRef: version,
    document, window: target,
    socket: { on: (event, fn) => socketListeners.set(event, fn), off: event => socketListeners.delete(event) },
    setInterval: fn => { poll = fn; return 1; }, clearInterval: () => { poll = null; },
    getCamerasByNvr: fetchCameras,
    mergeCameraDetectionStatus,
    setZoneCamera: update => { current = update(current); },
  });
  return { listeners, socketListeners, version, document, cleanup, get current() { return current; }, get poll() { return poll; } };
}

test('background refresh does not overlap requests, and cleans up every event handler', async () => {
  let resolve;
  let calls = 0;
  const effect = statusEffect(() => { calls++; return new Promise(done => { resolve = done; }); });
  const refresh = effect.listeners.get('focus');
  const request = refresh();
  await effect.poll();
  await effect.socketListeners.get('connect')();
  assert.equal(calls, 1);
  resolve([{ _id: 'camera', detections: { crowd: { enabled: true } } }]);
  await request;
  assert.equal(effect.current.detections.crowd.enabled, true);
  effect.cleanup();
  assert.equal(effect.listeners.size, 0);
  assert.equal(effect.socketListeners.size, 0);
  assert.equal(effect.poll, null);
});

for (const reason of ['mutation', 'unmount']) {
  test(`in-flight background response cannot overwrite state after ${reason}`, async () => {
    let resolve;
    const effect = statusEffect(() => new Promise(done => { resolve = done; }));
    const before = effect.current;
    const request = effect.poll();
    if (reason === 'mutation') effect.version.current++;
    else effect.cleanup();
    resolve([{ _id: 'camera', detections: { crowd: { enabled: true } } }]);
    await request;
    assert.equal(effect.current, before);
    effect.cleanup();
  });
}

test('hidden tabs skip polling and transient failures preserve last known status', async () => {
  let calls = 0;
  const effect = statusEffect(async () => { calls++; throw new Error('network unavailable'); });
  const before = effect.current;
  effect.document.hidden = true;
  await effect.poll();
  assert.equal(calls, 0);
  effect.document.hidden = false;
  await effect.listeners.get('visibilitychange')();
  assert.equal(calls, 1);
  assert.equal(effect.current, before);
  effect.cleanup();
});
