import { readFileSync } from 'node:fs';

export const isNwTech = () => process.env.IS_NWTECHS === 'true';
export const NWTECH_NAME = 'NWTech LMT';
export const appBrandName = (fallback = 'VideoraIQ') => isNwTech() ? NWTECH_NAME : fallback;
export const NWTECH_NAVY = '#081a35';
export const NWTECH_BLUE = '#245b89';

const logoVariants = {
  light: { filename: 'nwtech-logo.png', cid: 'nwtech-brand@inline' },
  dark: { filename: 'nwtech-logo-on-dark.png', cid: 'nwtech-brand-on-dark@inline' },
};
const logos = new Map();

export function nwTechLogo(onDark = false) {
  const { filename } = onDark ? logoVariants.dark : logoVariants.light;
  if (!logos.has(filename)) logos.set(filename, readFileSync(new URL(`../assets/${filename}`, import.meta.url)));
  return logos.get(filename);
}

export function nwTechEmailLogo(width = 180, onDark = false) {
  const { cid } = onDark ? logoVariants.dark : logoVariants.light;
  return `<img src="cid:${cid}" alt="${NWTECH_NAME}" width="${width}" style="max-width:${width}px;height:auto;display:block;border:0;">`;
}

const legacyLogos = new Set([
  'https://stagingv2.videoraiq.com/src/assets/videoraiq-logo-color.png',
  'https://videoraiq.com/wp-content/uploads/2025/06/videoraiq-dark-blue.webp',
  'https://i.postimg.cc/cl6ws6bk/videora-iqlogo.png',
  'https://i.postimg.cc/rycwbgmj/videora_iqlogo.png',
]);
const navy = new Set(['#4f46e5', '#123476', '#173b8d', '#4338ca', '#4c1d95']);
const blue = new Set(['#3b82f6', '#609ff7', '#6366f1', '#7c3aed', '#8b5cf6', '#9274f5', '#a855f7']);

export function applyNwTechEmailBranding(email) {
  if (!isNwTech()) return;
  if (email.from && typeof email.from === 'object') email.from = { ...email.from, name: NWTECH_NAME };
  if (typeof email.html !== 'string') return;

  email.html = email.html.replace(/<img\b[^>]*\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi, (tag, _quote, src) =>
    legacyLogos.has(src.toLowerCase()) ? nwTechEmailLogo() : tag);
  email.html = email.html.replace(/\b(?:style|bgcolor)=(["'])([^"']*)\1/gi, (attribute) =>
    attribute.replace(/#[0-9a-f]{6}\b/gi, (color) => {
      const hex = color.toLowerCase();
      if (navy.has(hex)) return NWTECH_NAVY;
      if (blue.has(hex)) return NWTECH_BLUE;
      return color;
    }));

  for (const [surface, { filename, cid }] of Object.entries(logoVariants)) {
    if (!email.html.includes(`cid:${cid}`) || email.attachments?.some(({ content_id }) => content_id === cid)) continue;
    email.attachments = [...(email.attachments || []), {
      content: nwTechLogo(surface === 'dark').toString('base64'),
      filename,
      type: 'image/png',
      disposition: 'inline',
      content_id: cid,
    }];
  }
}
