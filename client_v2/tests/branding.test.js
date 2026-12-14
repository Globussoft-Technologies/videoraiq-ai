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

test('NWTech takes precedence and applies the logo and theme marker in the browser', async () => {
  const icon = {};
  const document = { documentElement: { dataset: {} }, querySelector: () => icon };
  const brand = await loadBranding({
    IS_NWTECHS: 'true', VITE_ALLWAVE: 'true', VITE_RAPIDCONNECTX: 'true', VITE_KHANBAS: 'true',
  }, document);

  brand.applyBrowserBranding();

  assert.equal(brand.BRAND_NAME, 'NWTech LMT');
  assert.equal(brand.IS_ALLWAVE, false);
  assert.equal(brand.IS_RAPIDCONNECTX, false);
  assert.equal(brand.IS_KHANBAS, false);
  assert.equal(document.title, 'NWTech LMT');
  assert.equal(document.documentElement.dataset.vqBrand, 'nwtech');
  assert.equal(icon.href, '@/assets/nwtech-favicon-gears-light.png?no-inline');
  assert.equal(icon.type, 'image/png');
  assert.equal(icon.sizes, '64x64');
  assert.equal(brand.brandLogoOnLight, '@/assets/nwtech-logo.png');
  assert.equal(brand.brandLogoOnDark, '@/assets/nwtech-logo-on-dark.png');

  brand.applyBrowserThemeBranding('dark');
  assert.equal(icon.href, '@/assets/nwtech-favicon-gears-dark.png?no-inline');
  brand.applyBrowserThemeBranding('light');
  assert.equal(icon.href, '@/assets/nwtech-favicon-gears-light.png?no-inline');
});

test('an explicit false NWTech setting picks the VideoraIQ branding', async () => {
  const brand = await loadBranding({ IS_NWTECHS: 'false' });
  assert.equal(brand.BRAND_NAME, 'VideoraIQ');
  assert.equal(brand.brandLogoOnLight, '@/assets/videoraiq-logo-color.png');
  assert.equal(brand.brandLogoOnDark, '@/assets/videoraiq-logo-white.png');
});
