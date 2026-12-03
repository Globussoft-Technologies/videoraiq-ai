import whiteLogo from '@/assets/videoraiq-logo-white.png';
import colorLogo from '@/assets/videoraiq-logo-color.png';
import darkWaveLogo from '@/assets/waveiq-logo-transparent.png';
import { allwaveLogo, IS_ALLWAVE } from './branding';

export const REPORT_BRAND_NAME = IS_ALLWAVE ? 'waveIQ' : 'VideoraIQ';
export const reportCsvFilename = (filename) => IS_ALLWAVE ? `${REPORT_BRAND_NAME}-${filename}` : filename;
export const reportLogoOnDark = IS_ALLWAVE ? darkWaveLogo : whiteLogo;
export const reportLogoOnLight = IS_ALLWAVE ? allwaveLogo : colorLogo;
export const reportLogoOnPdfGradient = IS_ALLWAVE ? darkWaveLogo : colorLogo;

export function drawReportLogo(doc, data, format, x, y, width, height, ...options) {
  if (!IS_ALLWAVE) {
    doc.addImage(data, format, x, y, width, height, ...options);
    return;
  }
  const image = doc.getImageProperties(data);
  const scale = Math.min(width / image.width, height / image.height);
  const imageHeight = image.height * scale;
  doc.addImage(data, format, x, y + (height - imageHeight) / 2, image.width * scale, imageHeight, ...options);
}

export function reportLogoDimensions(widthPx, heightPx) {
  if (!IS_ALLWAVE) return { widthPx, heightPx };
  const scale = Math.min(widthPx / 1681, heightPx / 936);
  return { widthPx: Math.round(1681 * scale), heightPx: Math.round(936 * scale) };
}

const logoBytes = new Map();

export function drawWaveIqReportBanner(doc, { title, subtitle, logo, height = 25, margin = 14 }) {
  const width = doc.internal.pageSize.getWidth();
  if (!drawWaveIqPdfHeader(doc, 0, 0, width, height)) return false;

  if (logo) {
    drawReportLogo(doc, logo, 'PNG', margin, (height - 17) / 2, 42, 17);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor('#ffffff');
    doc.text(REPORT_BRAND_NAME, margin, 15);
  }

  doc.setTextColor('#172554');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(title, width - margin, 11, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(subtitle, width - margin, 18, { align: 'right' });
  return true;
}

export function loadAllWaveReportLogo(onDark = false) {
  if (!IS_ALLWAVE) return Promise.resolve(null);
  const url = onDark ? reportLogoOnDark : reportLogoOnLight;
  if (!logoBytes.has(url)) {
    logoBytes.set(url, fetch(url).then(async (response) => {
      if (!response.ok) throw new Error('Report logo unavailable');
      return new Uint8Array(await response.arrayBuffer());
    }).catch((error) => {
      logoBytes.delete(url);
      console.warn('Could not load the report logo', error);
      return null;
    }));
  }
  return logoBytes.get(url);
}

// Small vector strips keep the gradient compatible with jsPDF's normal API.
export function drawWaveIqPdfHeader(doc, x, y, width, height, radius = 0) {
  if (!IS_ALLWAVE) return false;
  const start = [23, 37, 84];
  const end = [250, 125, 46];
  const steps = 96;
  const strip = width / steps;
  doc.saveGraphicsState();
  if (radius) {
    doc.roundedRect(x, y, width, height, radius, radius, null);
    doc.clip().discardPath();
  }
  for (let index = 0; index < steps; index++) {
    const fraction = index / (steps - 1);
    doc.setFillColor(...start.map((channel, i) => Math.round(channel + (end[i] - channel) * fraction)));
    doc.rect(x + index * strip, y, index === steps - 1 ? strip : strip + 0.03, height, 'F');
  }
  doc.restoreGraphicsState();
  return true;
}
