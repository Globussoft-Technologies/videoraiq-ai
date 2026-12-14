import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHealthResponse, createServiceHealthMonitor, probeServiceHealth } from '../src/helpers/serviceHealth.js';

test('only the health contract confirms availability; auth and proxy responses do not trigger outages', () => {
  assert.equal(classifyHealthResponse(200, { status: 'ok' }), 'healthy');
  for (const status of [200, 301, 400, 401, 403, 404, 429]) {
    assert.equal(classifyHealthResponse(status, null), 'unsupported');
  }
  for (const status of [500, 502, 503, 504]) assert.equal(classifyHealthResponse(status, null), 'unavailable');
});

test('maintenance requires an explicit 503 maintenance code', () => {
  assert.equal(classifyHealthResponse(503, { code: 'MAINTENANCE_MODE' }), 'maintenance');
  assert.equal(classifyHealthResponse(503, { body: { code: 'MAINTENANCE' } }), 'maintenance');
  assert.equal(classifyHealthResponse(503, { code: 'SUBSCRIPTION_EXPIRED' }), 'unavailable');
  assert.equal(classifyHealthResponse(403, { code: 'MAINTENANCE' }), 'unsupported');
});

test('isolated failures leave the page alone; three consecutive failures show an outage', async () => {
  const states = [];
  const monitor = createServiceHealthMonitor({ probe: async () => 'unavailable', onChange: state => states.push(state) });
  await monitor.check();
  await monitor.check();
  assert.deepEqual(states, []);
  await monitor.check();
  assert.deepEqual(states, ['unavailable']);
  monitor.stop();
});

test('recovery clears the outage and resets the failure counter', async () => {
  let result = 'unavailable';
  const states = [];
  const monitor = createServiceHealthMonitor({ probe: async () => result, onChange: state => states.push(state) });
  await monitor.check(); await monitor.check(); await monitor.check();
  result = 'healthy'; await monitor.check();
  assert.deepEqual(states, ['unavailable', null]);
  result = 'unavailable'; await monitor.check(); await monitor.check();
  assert.deepEqual(states, ['unavailable', null]);
  monitor.stop();
});

test('a successful or unsupported probe interrupts consecutive failures', async () => {
  for (const recovery of ['healthy', 'unsupported']) {
    const results = ['unavailable', 'unavailable', recovery, 'unavailable', 'unavailable'];
    const states = [];
    const monitor = createServiceHealthMonitor({ probe: async () => results.shift(), onChange: state => states.push(state) });
    for (let i = 0; i < 5; i++) await monitor.check();
    assert.deepEqual(states, [null]);
    monitor.stop();
  }
});

test('maintenance appears immediately and resumes on recovery', async () => {
  const states = [];
  const results = ['maintenance', 'healthy'];
  const monitor = createServiceHealthMonitor({ probe: async () => results.shift(), onChange: state => states.push(state) });
  await monitor.check(); await monitor.check();
  assert.deepEqual(states, ['maintenance', null]);
  monitor.stop();
});

test('focus/online checks share the in-flight probe rather than flooding the server', async () => {
  let resolve;
  let calls = 0;
  const monitor = createServiceHealthMonitor({ probe: () => { calls++; return new Promise(done => { resolve = done; }); }, onChange() {} });
  const first = monitor.check();
  const second = monitor.check();
  assert.equal(calls, 1);
  assert.equal(first, second);
  resolve('healthy'); await first;
  monitor.stop();
});

test('unmount aborts the probe and ignores late responses', async () => {
  let resolve;
  let signal;
  const states = [];
  const monitor = createServiceHealthMonitor({ probe: input => { signal = input; return new Promise(done => { resolve = done; }); }, onChange: state => states.push(state) });
  const pending = monitor.check(); monitor.stop();
  assert.equal(signal.aborted, true);
  resolve('maintenance'); await pending;
  await monitor.check();
  assert.deepEqual(states, []);
});

test('health probes use no session credentials and bypass caches', async () => {
  const controller = new AbortController();
  const result = await probeServiceHealth('/api/v2/health', controller.signal, async (url, options) => {
    assert.equal(url, '/api/v2/health');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers, undefined);
    return { status: 200, json: async () => ({ status: 'ok' }) };
  });
  assert.equal(result, 'healthy');
});

test('invalid response bodies and network exceptions are handled without leaking errors', async () => {
  const signal = new AbortController().signal;
  assert.equal(await probeServiceHealth('/health', signal, async () => ({ status: 200, json: async () => { throw Error('HTML'); } })), 'unsupported');
  assert.equal(await probeServiceHealth('/health', signal, async () => { throw Error('network'); }), 'unavailable');
});

test('cancelling a probe propagates to the actual request', async () => {
  const controller = new AbortController();
  const pending = probeServiceHealth('/health', controller.signal, async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
  }));
  controller.abort();
  assert.equal(await pending, 'unavailable');
});
