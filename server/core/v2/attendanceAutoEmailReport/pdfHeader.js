import { isNwTech, nwTechLogo, NWTECH_NAVY, NWTECH_BLUE } from '../../../utils/branding.js';
import axios from "axios";
import logger from "../../../utils/logger.js";
import { allWaveLogo, fillWaveIqPdfHeader, isAllWave } from "../../../utils/reportBranding.js";

const LEGACY_LOGO_URL = "https://stagingv2.videoraiq.com/src/assets/videoraiq-logo-color.png";
const ATTENDANCE_PAGE_WIDTH = 1190.55;

export async function loadReportHeaderLogo(allWave = isAllWave()) {
  if (isNwTech()) return nwTechLogo(true);
  if (allWave) return allWaveLogo(true);
  try {
    const response = await axios.get(LEGACY_LOGO_URL, { responseType: "arraybuffer", timeout: 7000 });
    return Buffer.from(response.data);
  } catch (error) {
    logger.warn(`[AUTO_EMAIL_REPORT] Logo unavailable: ${error.message}`);
    return null;
  }
}

export function drawEmailReportBanner(document, { logo, title, subtitle, metadata, allWave = isAllWave() }) {
  const pageWidth = document.page.width;
  const scale = Math.min(1, pageWidth / ATTENDANCE_PAGE_WIDTH);
  const height = 102 * scale;
  const titleBlockWidth = 300 * scale;
  const titleX = pageWidth - titleBlockWidth;
  if (!fillWaveIqPdfHeader(document, 0, 0, pageWidth, height, 0, allWave)) {
    document.rect(0, 0, pageWidth, height).fill(isNwTech() ? NWTECH_NAVY : "#609ff7");
    document.rect(titleX, 0, titleBlockWidth, height).fill(isNwTech() ? NWTECH_BLUE : "#9274f5");
  }
  if (logo) {
    const placement = allWave
      ? { fit: [124 * scale, 64 * scale], align: "left", valign: "center" }
      : { fit: [145 * scale, 48 * scale] };
    document.image(logo, 36 * scale, (allWave ? 19 : 25) * scale, placement);
  }
  const options = { width: titleBlockWidth - 32 * scale, align: "right", height: 28 * scale, ellipsis: true };
  document.fillColor(allWave ? "#172554" : "#ffffff").font("Helvetica-Bold").fontSize(20 * scale)
    .text(title, titleX, 29 * scale, options);
  if (metadata) {
    const metadataX = pageWidth * 0.36;
    document.font("Helvetica").fontSize(11 * scale).text(metadata, metadataX, 57 * scale, {
      ...options,
      width: pageWidth - metadataX - 32 * scale,
      height: 14 * scale,
    });
  } else if (subtitle) {
    document.font("Helvetica").fontSize(9 * scale).text(subtitle, titleX, 57 * scale, options);
  }
  return height;
}
