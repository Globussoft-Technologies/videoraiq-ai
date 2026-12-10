import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const source = await readFile(new URL('../src/lib/branding.js', import.meta.url), 'utf8');

async function loadBranding(env, document) {
  const context = createContext({ document });
  const module = new SourceTextModule(source, {
    context,
    initializeImportMeta(meta) { meta.env = env; },
  });
  await module.link((asset) => new SyntheticModule(['default'], function () {
    this.setExport('default', asset);
  }, { context }));
  await module.evaluate();
  return module.namespace;
}

test('RapidConnectX uses its own wordmark and hides the copyright', async () => {
  const brand = await loadBranding({ VITE_RAPIDCONNECTX: 'true' });
  assert.equal(brand.IS_RAPIDCONNECTX, true);
  assert.equal(brand.BRAND_NAME, 'RAPIDCONNECTX');
  assert.equal(brand.HIDE_BRAND_COPYRIGHT, true);
});

test('an off or missing RapidConnectX flag preserves each existing brand', async () => {
  for (const env of [{}, { VITE_RAPIDCONNECTX: 'false' }]) {
    const brand = await loadBranding(env);
    assert.equal(brand.IS_RAPIDCONNECTX, false);
    assert.equal(brand.BRAND_NAME, 'VideoraIQ');
    assert.equal(brand.HIDE_BRAND_COPYRIGHT, false);
  }
  const wave = await loadBranding({ VITE_ALLWAVE: 'true', VITE_RAPIDCONNECTX: 'false' });
  assert.equal(wave.BRAND_NAME, 'waveIQ');
  assert.equal(wave.HIDE_BRAND_COPYRIGHT, true);
  const khanbas = await loadBranding({ VITE_KHANBAS: 'true', VITE_RAPIDCONNECTX: 'false' });
  assert.equal(khanbas.BRAND_NAME, 'KHANBAS');
});

test('RapidConnectX replaces the browser title and removes the default favicon', async () => {
  const icon = { href: 'videoraiq.svg' };
  const document = {
    title: 'VideoraIQ 2.0',
    querySelector: () => icon,
  };
  const brand = await loadBranding({ VITE_RAPIDCONNECTX: 'true' }, document);

  brand.applyBrowserBranding();

  assert.equal(document.title, 'RAPIDCONNECTX');
  assert.equal(icon.href, 'data:,');
});
