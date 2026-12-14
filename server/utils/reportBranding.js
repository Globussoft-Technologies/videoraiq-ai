import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync } from 'node:fs';
import config from 'config';
import { appBrandName, isNwTech, nwTechEmailLogo } from './branding.js';

const deliveryBrand = new AsyncLocalStorage();
export const isAllWave = () => !isNwTech() && deliveryBrand.getStore() === true;

export function isAllWaveRequest(req) {
  const allWaveOrigin = config.has('allWaveOrigin') ? config.get('allWaveOrigin') : null;
  if (!allWaveOrigin) return false;
  const { origin, referer, host } = req.headers ?? {};
  if (origin !== undefined) return origin === allWaveOrigin;
  if (referer) {
    try {
      return new URL(referer).origin === allWaveOrigin;
    } catch {
      return false;
    }
  }
  return req.secure === true && Boolean(host) && `https://${host.toLowerCase()}` === allWaveOrigin;
}

export function withRequestedReportBrand(req, deliver) {
  return deliveryBrand.run(isAllWaveRequest(req), deliver);
}

export function withScheduledReportBrand(report, deliver) {
  return deliveryBrand.run(report.allWaveBrand === true, deliver);
}
export const reportBrandName = (allWave = isAllWave()) => appBrandName(allWave ? 'waveIQ' : 'VideoraIQ');
export const hasCustomReportBrand = () => isNwTech() || isAllWave();
export const reportEmailLogo = () => isNwTech() ? nwTechEmailLogo(145, true) : allWaveEmailLogo();

const reportAssetDir = new URL('../assets/', import.meta.url);
const waveIqLogoNames = new Set(['waveiq-logo-transparent.png', 'waveIQ Tech-Eye Logo with Tagline.png']);
const legacyLogoDirs = [
  new URL('../../client_v2/src/assets/', import.meta.url),
  new URL('../../../client_v2/src/assets/', import.meta.url),
];
const logos = {};
export function readReportLogo(filename) {
  if (!logos[filename]) {
    const dirs = waveIqLogoNames.has(filename) ? [reportAssetDir] : legacyLogoDirs;
    const source = dirs.map((dir) => new URL(encodeURIComponent(filename), dir)).find((url) => existsSync(url));
    if (!source) throw new Error(`Missing report logo asset: ${filename}`);
    logos[filename] = readFileSync(source);
  }
  return logos[filename];
}

export function allWaveLogo(onDark = false) {
  return readReportLogo(onDark ? 'waveiq-logo-transparent.png' : 'waveIQ Tech-Eye Logo with Tagline.png');
}

const LOGO_CID = 'waveiq-brand@videoraiq';
export const allWaveEmailLogo = (width = 116) =>
  `<img src="cid:${LOGO_CID}" alt="waveIQ" width="${width}" style="max-width:${width}px;height:auto;display:block;border:0;">`;

export function attachAllWaveEmailLogo(email, onDark = true) {
  if (!isAllWave() || !email.html?.includes(`cid:${LOGO_CID}`)) return;
  email.attachments = [...(email.attachments || []), {
    content: allWaveLogo(onDark).toString('base64'),
    filename: 'waveiq.png',
    type: 'image/png',
    disposition: 'inline',
    content_id: LOGO_CID,
  }];
}

export function fillWaveIqPdfHeader(doc, x, y, width, height, radius = 0, allWave = isAllWave()) {
  if (isNwTech() || !allWave) return false;
  const gradient = doc.linearGradient(x, y, x + width, y)
    .stop(0, '#172554')
    .stop(1, '#FA7D2E');
  if (radius) doc.roundedRect(x, y, width, height, radius);
  else doc.rect(x, y, width, height);
  doc.fill(gradient);
  return true;
}
