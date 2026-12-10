import assert from 'node:assert/strict';
import test from 'node:test';
import { nearbyPlaybackPreview, requestPlaybackPreviewWithRetry, waitForPreviewRetry } from '../src/components/Playback/playbackPreviewRetry.js';

test('retries temporary failures with bounded exponential delays', async () => {
  let calls = 0;
  const delays = [];
  const image = new Blob(['preview'], { type: 'image/webp' });
  const result = await requestPlaybackPreviewWithRetry(async () => {
    if (++calls < 3) throw { response: { status: 503 } };
    return image;
  }, { wait: async ms => { delays.push(ms); } });
  assert.equal(result, image);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [500, 1000]);
});

test('stops after three empty/failed responses', async () => {
  let calls = 0;
  await assert.rejects(requestPlaybackPreviewWithRetry(async () => { calls++; return new Blob([]); }, { wait: async () => {} }), /Empty/);
  assert.equal(calls, 3);
});

test('does not retry authentication failures or missing recordings', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    let calls = 0;
    await assert.rejects(requestPlaybackPreviewWithRetry(async () => {
      calls++; throw Object.assign(new Error('request failed'), { response: { status } });
    }, { wait: async () => { throw new Error('unexpected retry'); } }));
    assert.equal(calls, 1);
  }
});

test('cancels retry waits when the hover ends', async () => {
  const controller = new AbortController();
  const waiting = waitForPreviewRetry(60000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
});

test('does not start a request after cancellation', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(requestPlaybackPreviewWithRetry(async () => { throw new Error('should not run'); }, { signal: controller.signal }), { name: 'AbortError' });
});

test('preserves the actual timestamp of a nearby fallback and rejects distant images', () => {
  const cache = new Map([[1000, 'near.jpg'], [300000, 'far.jpg']]);
  assert.deepEqual(nearbyPlaybackPreview(cache, 2000), { url: 'near.jpg', timeMs: 1000, still: true });
  assert.equal(nearbyPlaybackPreview(cache, 60000), null);
  assert.equal(nearbyPlaybackPreview(new Map(), 0), null);
});
