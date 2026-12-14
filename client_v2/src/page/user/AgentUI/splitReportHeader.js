import { drawReportLogo, REPORT_BRAND_NAME, drawWaveIqPdfHeader, reportPdfColor } from '@/lib/reportBranding';

export function drawSplitReportHeader(doc, { title, subtitle = 'Detection Report', logo }) {
  const width = doc.internal.pageSize.getWidth();
  const headerHeight = 27;
  const waveIq = drawWaveIqPdfHeader(doc, 0, 0, width, headerHeight);
  if (!waveIq) {
    doc.setFillColor(...reportPdfColor([112, 146, 234], ["#081a35"]));
    doc.rect(0, 0, width * .72, headerHeight, 'F');
    doc.setFillColor(...reportPdfColor([156, 104, 224], ["#245b89"]));
    doc.rect(width * .72, 0, width * .28, headerHeight, 'F');
  }
  if (logo) {
    drawReportLogo(doc, logo, 'PNG', 10, 4, 45, 19);
  } else {
    doc.setTextColor(255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text(REPORT_BRAND_NAME, 10, 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(239, 245, 255);
    doc.text('Smart Surveillance Powered by AI', 10, 19);
  }
  doc.setTextColor(waveIq ? "#172554" : "#ffffff");
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  const titleLines = doc.splitTextToSize(title, width * .28 - 15);
  if (titleLines.length > 2) {
    doc.setFontSize(Math.max(7, 12 * (width * .28 - 15) / doc.getTextWidth(title) * 2));
  }
  const fittedTitle = doc.splitTextToSize(title, width * .28 - 15);
  doc.text(fittedTitle, width - 10, fittedTitle.length > 1 ? 9 : 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.5);
  if (waveIq) doc.setTextColor("#172554");
  else doc.setTextColor(249, 242, 255);
  doc.text(subtitle, width - 10, 19, { align: 'right' });
  doc.setTextColor(32, 38, 68);
}
