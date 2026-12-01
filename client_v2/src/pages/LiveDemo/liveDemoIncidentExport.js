import * as XLSX from 'xlsx-js-style';
import { unzipSync, zipSync } from 'fflate';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatUtcInConfiguredTimezone } from '@/utils/timezone';
import logoUrl from '@/assets/videoraiq-logo-color.png';
import { embedImagesInWorksheet } from './xlsxImageEmbed';
import { loadReportImages } from './reportImage';
import { formatDemoSeverity } from './formatDemoSeverity.js';

const timestamp = (value) => value ? formatUtcInConfiguredTimezone(value, 'DD MMM YYYY, hh:mm:ss A') : '--';
const safeName = (value) => String(value || 'live-demo').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 70);
const color = { blue: [59, 130, 246], ink: [15, 23, 42], muted: [100, 116, 139] };
const baseStyle = { font: { name: 'Arial', sz: 10, color: { rgb: '0F172A' } }, alignment: { vertical: 'center', wrapText: true } };
const cellBorder = { top: { style: 'thin', color: { rgb: 'D7DFEA' } }, bottom: { style: 'thin', color: { rgb: 'D7DFEA' } }, left: { style: 'thin', color: { rgb: 'D7DFEA' } }, right: { style: 'thin', color: { rgb: 'D7DFEA' } } };
const headerStyle = { ...baseStyle, font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '101527' } } };
const titleStyle = { ...baseStyle, font: { name: 'Arial', sz: 18, bold: true, color: { rgb: '4F46E5' } } };
const linkStyle = { ...baseStyle, border: cellBorder, font: { name: 'Arial', sz: 10, color: { rgb: '2563EB' }, underline: true } };
const imageLinkStyle = { ...linkStyle, font: { ...linkStyle.font, color: { rgb: '6D28D9' } } };

function underlinePdfLink(doc, text, x, y) {
  doc.setDrawColor(...color.blue);
  doc.setLineWidth(0.25);
  doc.line(x, y + 0.6, x + doc.getTextWidth(text), y + 0.6);
}

function saveBytes(bytes, type, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function reportImages(reports, format, pdfView) {
  if (format === 'excel') return loadReportImages([logoUrl]);
  if (pdfView !== 'grid') return loadReportImages([logoUrl]);
  const images = await loadReportImages([logoUrl, ...reports.flatMap((report) => report.events.map((event) => event.imageUrl))]);
  await Promise.all([...images.entries()].filter(([url, image]) => url !== logoUrl && image).map(async ([, image]) => {
    try {
      const source = new Image();
      source.src = image.dataUrl;
      await source.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 593;
      canvas.height = 300;
      const sourceRatio = source.width / source.height;
      const targetRatio = canvas.width / canvas.height;
      const cropWidth = sourceRatio > targetRatio ? source.height * targetRatio : source.width;
      const cropHeight = sourceRatio > targetRatio ? source.height : source.width / targetRatio;
      canvas.getContext('2d').drawImage(source, (source.width - cropWidth) / 2, (source.height - cropHeight) / 2, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      image.coverDataUrl = canvas.toDataURL('image/png');
    } catch { /* retain the original image if cropping fails */ }
  }));
  return images;
}

function setLink(sheet, address, label, url, style = linkStyle) {
  if (!url) return;
  sheet[address] = { t: 's', v: label, l: { Target: url, Tooltip: url }, s: style };
}

function styleRow(sheet, row, count, style) {
  for (let col = 0; col < count; col += 1) {
    const address = XLSX.utils.encode_cell({ r: row, c: col });
    if (sheet[address]) sheet[address].s = style;
  }
}

async function exportExcel(reports, filename, images) {
  const workbook = XLSX.utils.book_new();
  const rows = [
    ['', '', 'Live Demo Report'],
    ['', '', 'Smart Surveillance Powered by AI'],
    ['Generated', timestamp(new Date())],
    ['Demo runs', reports.length],
    ['Events', reports.reduce((sum, report) => sum + report.events.length, 0)],
    [],
    ['Original video', 'Processed video', 'Detection'],
  ];
  const videoHeaderIndex = rows.length - 1;
  const videoLinks = reports.map((report) => {
    const row = rows.length + 1;
    rows.push([report.originalUrl ? 'Original video' : '--', report.processedUrl ? 'Processed video' : '--', report.title]);
    return { row, report };
  });
  rows.push([]);
  rows.push(['Event Log']);
  const eventTitleIndex = rows.length - 1;
  rows.push(['Detection', 'Event', 'Description', 'Time', 'Zone Name', 'Severity', 'Image']);
  const eventHeaderIndex = rows.length - 1;
  const links = [];
  const eventGroups = [];
  for (const report of reports) {
    eventGroups.push(rows.length);
    rows.push([report.title]);
    if (!report.events.length) {
      rows.push(['No saved events for this demo report.']);
    }
    for (const event of report.events) {
      links.push({ row: rows.length + 1, event });
      rows.push([
        report.detectionName, event.incidentName || report.detectionName,
        event.description || '--', timestamp(event.timeOfIncident || event.createdAt), event.zone || '--',
        formatDemoSeverity(event.severity) || '--', event.imageUrl ? 'View image' : '--',
      ]);
    }
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [28, 32, 55, 27, 22, 14, 18].map((wch) => ({ wch }));
  sheet['!rows'] = [{ hpx: 50 }, { hpx: 22 }, { hpx: 26 }, { hpx: 26 }, { hpx: 26 }];
  sheet['!rows'][videoHeaderIndex] = { hpx: 28 };
  sheet['!rows'][eventHeaderIndex] = { hpx: 28 };
  sheet['!merges'] = [{ s: { r: 0, c: 2 }, e: { r: 0, c: 6 } }];
  sheet.C1.s = titleStyle;
  sheet.C2.s = { ...baseStyle, font: { name: 'Arial', sz: 9, color: { rgb: '6366F1' } } };
  sheet[`A${eventTitleIndex + 1}`].s = { ...baseStyle, font: { name: 'Arial', sz: 13, bold: true, color: { rgb: '111B4A' } } };
  for (let row = 2; row <= 4; row += 1) {
    sheet[`A${row + 1}`].s = { ...headerStyle, border: cellBorder };
    sheet[`B${row + 1}`].s = { ...baseStyle, border: cellBorder, fill: { fgColor: { rgb: 'F2F5FB' } }, alignment: { vertical: 'center', horizontal: row === 2 ? 'left' : 'right' } };
  }
  styleRow(sheet, videoHeaderIndex, 3, headerStyle);
  styleRow(sheet, eventHeaderIndex, 7, headerStyle);
  for (const row of eventGroups) {
    sheet['!merges'].push({ s: { r: row, c: 0 }, e: { r: row, c: 6 } });
    sheet['!rows'][row] = { hpx: 26 };
    sheet[`A${row + 1}`].s = {
      ...baseStyle,
      fill: { fgColor: { rgb: 'E9EDFF' } },
      font: { ...baseStyle.font, bold: true, color: { rgb: '111B4A' } },
    };
  }
  videoLinks.forEach(({ row, report }) => {
    styleRow(sheet, row - 1, 3, { ...baseStyle, border: cellBorder });
    setLink(sheet, `A${row}`, 'Original video', report.originalUrl);
    setLink(sheet, `B${row}`, 'Processed video', report.processedUrl);
  });
  links.forEach(({ row, event }, index) => {
    const fill = { fgColor: { rgb: index % 2 === 0 ? 'F2F5FB' : 'FFFFFF' } };
    styleRow(sheet, row - 1, 7, { ...baseStyle, border: cellBorder, fill });
    sheet['!rows'][row - 1] = { hpx: String(event.description || '').length > 90 ? 58 : 42 };
    const severity = formatDemoSeverity(event.severity).toLowerCase();
    if (severity === 'medium') sheet[`F${row}`].s = { ...baseStyle, border: cellBorder, fill: { fgColor: { rgb: 'FFF2A8' } }, font: { ...baseStyle.font, bold: true } };
    else if (severity === 'high') sheet[`F${row}`].s = { ...baseStyle, border: cellBorder, fill: { fgColor: { rgb: 'FEE2E2' } }, font: { ...baseStyle.font, bold: true } };
    else if (severity === 'low') sheet[`F${row}`].s = { ...baseStyle, border: cellBorder, fill: { fgColor: { rgb: 'DCFCE7' } }, font: { ...baseStyle.font, bold: true } };
    setLink(sheet, `G${row}`, 'View image', event.imageUrl, { ...imageLinkStyle, fill });
  });
  XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
  const zip = unzipSync(new Uint8Array(XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })));
  const logo = images.get(logoUrl);
  if (logo) embedImagesInWorksheet(zip, 1, [{ row: 0, col: 0, bytes: logo.bytes, widthPx: 144, heightPx: 40 }]);
  saveBytes(zipSync(zip), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename);
}

function fitPdfText(doc, value, width) {
  const text = String(value || '--').replace(/\s+/g, ' ');
  if (doc.getTextWidth(text) <= width) return text;
  let shortened = text;
  while (shortened.length && doc.getTextWidth(`${shortened}...`) > width) shortened = shortened.slice(0, -1);
  return `${shortened}...`;
}

function drawGridFieldIcon(doc, label, x, y) {
  doc.setFillColor(237, 230, 253);
  doc.roundedRect(x - 2, y - 2, 4, 4, 0.9, 0.9, 'F');
  doc.setDrawColor(99, 30, 205);
  doc.setLineWidth(0.25);
  if (label === 'Time') {
    doc.roundedRect(x - 1.2, y - 0.9, 2.4, 2.1, 0.3, 0.3, 'S');
    doc.line(x - 1.2, y - 0.2, x + 1.2, y - 0.2);
    doc.line(x - 0.6, y - 1.3, x - 0.6, y - 0.6);
    doc.line(x + 0.6, y - 1.3, x + 0.6, y - 0.6);
  } else if (label === 'Severity') {
    doc.triangle(x, y - 1.4, x + 1.4, y + 1.1, x - 1.4, y + 1.1, 'S');
    doc.line(x, y - 0.5, x, y + 0.2);
    doc.circle(x, y + 0.6, 0.1, 'S');
  } else if (label === 'Zone Name') {
    doc.rect(x - 1.1, y - 1.1, 2.2, 2.2, 'S');
    doc.circle(x, y, 0.45, 'S');
  } else if (label === 'Plate') {
    doc.roundedRect(x - 1.4, y - 0.8, 2.8, 1.6, 0.3, 0.3, 'S');
    doc.line(x - 0.7, y, x + 0.7, y);
  } else if (label === 'Detail') {
    doc.roundedRect(x - 1, y - 1.3, 2, 2.6, 0.3, 0.3, 'S');
    doc.line(x - 0.55, y - 0.35, x + 0.55, y - 0.35);
    doc.line(x - 0.55, y + 0.35, x + 0.55, y + 0.35);
  } else {
    doc.circle(x, y, 1.25, 'S');
    doc.circle(x, y, 0.55, 'S');
  }
}

// Match the split-color header in the scheduled attendance PDF.
function drawPdfHeader(doc, { logo, margin, view, generatedAt }) {
  const width = doc.internal.pageSize.getWidth();
  const split = width * 0.75;
  const right = width - margin;
  doc.setFillColor('#609ff7');
  doc.rect(0, 0, width, 25, 'F');
  doc.setFillColor('#9274f5');
  doc.rect(split, 0, width - split, 25, 'F');
  if (logo) {
    doc.addImage(logo.dataUrl, 'PNG', margin, 7, 39, 11);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor('#273657');
    doc.text('VideoraIQ', margin, 15);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor('#ffffff');
  doc.text('Live Demo Event Log', right, 10, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(view, right, 15, { align: 'right' });
  doc.text(`Generated ${generatedAt}`, right, 20, { align: 'right' });
}

function drawGridPdf(reports, filename, images, generatedAt) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const purple = [99, 30, 205];
  const violet = [126, 55, 239];
  const muted = [105, 102, 142];
  const cardGap = 4;
  const cardX = 8;
  const cardY = 48;
  const cardWidth = (pageWidth - cardX * 2 - cardGap * 3) / 4;
  const cardHeight = 69;
  const header = { logo: images.get(logoUrl), margin: cardX, view: 'Grid View', generatedAt };
  let firstPage = true;

  for (const report of reports) {
    const pageCount = Math.max(1, Math.ceil(report.events.length / 8));
    for (let part = 0; part < pageCount; part += 1) {
      if (!firstPage) doc.addPage();
      firstPage = false;
      drawPdfHeader(doc, header);

      doc.setDrawColor(215, 205, 234);
      doc.setFillColor(248, 245, 254);
      doc.roundedRect(cardX, 28, pageWidth - cardX * 2, 16, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(...purple);
      doc.text(fitPdfText(doc, report.title, 158), 12, 34.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...muted);
      doc.text(fitPdfText(doc, `Original clip: ${report.clipName || '--'}`, 158), 12, 40);
      doc.setTextColor(...purple);
      doc.text(`${report.events.length} event${report.events.length === 1 ? '' : 's'}`, 196, 37, { align: 'right' });
      for (const [x, label, url] of [[201, 'Original video', report.originalUrl], [244, 'Processed video', report.processedUrl]]) {
        doc.setDrawColor(215, 205, 234);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, 31.5, 41, 9, 1.5, 1.5, 'FD');
        doc.setTextColor(...(url ? purple : muted));
        doc.text(url ? label : `No ${label.toLowerCase()}`, x + 20.5, 37, { align: 'center' });
        if (url) {
          doc.link(x, 31.5, 41, 9, { url });
        }
      }

      const pageEvents = report.events.slice(part * 8, (part + 1) * 8);
      if (!pageEvents.length) {
        doc.setTextColor(...muted);
        doc.setFontSize(10);
        doc.text('No saved incidents are linked to this video ID.', cardX, cardY + 5);
      }
      for (const [index, event] of pageEvents.entries()) {
        const x = cardX + (index % 4) * (cardWidth + cardGap);
        const y = cardY + Math.floor(index / 4) * (cardHeight + cardGap);

        doc.setDrawColor(205, 199, 224);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, y, cardWidth, cardHeight, 2, 2, 'FD');
        doc.setFillColor(243, 243, 251);
        doc.rect(x + 1, y + 1, cardWidth - 2, 34, 'F');
        const image = images.get(event.imageUrl);
        let imageDrawn = false;
        if (image) {
          try {
            doc.addImage(image.coverDataUrl || image.dataUrl, 'PNG', x + 2, y + 2, cardWidth - 4, 32);
            imageDrawn = true;
          } catch { /* display the unavailable label */ }
        }
        if (!imageDrawn) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9);
          doc.setTextColor(...muted);
          doc.text(event.imageUrl ? 'Image unavailable' : 'No image', x + cardWidth / 2, y + 19, { align: 'center' });
        }
        if (imageDrawn && event.imageUrl) {
          doc.link(x + 2, y + 2, cardWidth - 4, 32, { url: event.imageUrl });
        }
        const severityKey = formatDemoSeverity(event.severity).toLowerCase();
        const severity = (severityKey.charAt(0).toUpperCase() + severityKey.slice(1)) || 'Unknown';
        const badgeColor = /high|critical/i.test(severity) ? [254, 226, 226] : /low/i.test(severity) ? [220, 252, 231] : severity === 'Medium' ? [254, 243, 199] : [226, 232, 240];
        doc.setFillColor(...badgeColor);
        doc.roundedRect(x + cardWidth - 24, y + 3, 21, 7, 2, 2, 'F');
        doc.setTextColor(21, 25, 38);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.text(fitPdfText(doc, severity, 17), x + cardWidth - 13.5, y + 7.7, { align: 'center' });
        doc.setDrawColor(215, 205, 234);
        doc.line(x + 2, y + 36, x + cardWidth - 2, y + 36);

        const detail = event.vehicleNumber || event.licensePlate || event.plateNumber
          ? ['Plate', event.vehicleNumber || event.licensePlate || event.plateNumber]
          : ['Detail', event.description || '--'];
        const fields = [
          ['Detection', event.incidentName || report.detectionName],
          detail,
          ['Time', timestamp(event.timeOfIncident || event.createdAt)],
          ['Zone Name', event.zone || '--'],
          ['Severity', severity],
        ];
        fields.forEach(([label, value], fieldIndex) => {
          const fieldY = y + 42 + fieldIndex * 4.7;
          drawGridFieldIcon(doc, label, x + 5, fieldY - 1);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.2);
          doc.setTextColor(74, 69, 100);
          doc.text(label, x + 10.5, fieldY);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.7);
          doc.setTextColor(...color.ink);
          doc.text(fitPdfText(doc, value, cardWidth - 29), x + 27, fieldY);
        });
      }
    }
  }
  const totalPages = doc.internal.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(218, 212, 229);
    doc.line(8, pageHeight - 15, pageWidth - 8, pageHeight - 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - 8, pageHeight - 9, { align: 'right' });
    doc.setFillColor(47, 8, 91);
    doc.rect(0, pageHeight - 3, pageWidth - 7, 3, 'F');
    doc.setFillColor(...violet);
    doc.rect(pageWidth - 7, pageHeight - 3, 7, 3, 'F');
  }
  doc.save(filename);
}

async function exportPdf(reports, filename, images, pdfView) {
  const generatedAt = timestamp(new Date());
  if (pdfView === 'grid') {
    drawGridPdf(reports, filename, images, generatedAt);
    return;
  }
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const header = { logo: images.get(logoUrl), margin: 12, view: 'List View', generatedAt };
  for (const [reportIndex, report] of reports.entries()) {
    if (reportIndex) doc.addPage();
    drawPdfHeader(doc, header);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...color.blue);
    doc.text(fitPdfText(doc, report.title, pageWidth - 24), 12, 34);
    autoTable(doc, {
      startY: 38,
      margin: { left: 12, right: 12 },
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: { 0: { cellWidth: 38, fontStyle: 'bold' } },
      body: [
        ['Original clip', report.clipName],
        ['Processed at', timestamp(report.generatedAt)],
        ['Events', String(report.events.length)],
        ['Original video', report.originalUrl ? 'Original video' : 'Unavailable'],
        ['Processed video', report.processedUrl ? 'Processed video' : 'Unavailable'],
      ],
      didParseCell: ({ section, row, column, cell }) => {
        if (section === 'body' && column.index === 1 && row.index >= 3 && (row.index === 3 ? report.originalUrl : report.processedUrl)) {
          cell.styles.textColor = color.blue;
        }
      },
      didDrawCell: ({ section, row, column, cell }) => {
        if (section === 'body' && column.index === 1 && row.index >= 3) {
          const url = row.index === 3 ? report.originalUrl : report.processedUrl;
          if (url) {
            doc.link(cell.x, cell.y, cell.width, cell.height, { url });
            underlinePdfLink(doc, row.index === 3 ? 'Original video' : 'Processed video', cell.x + 2, cell.y + cell.height / 2 + 1);
          }
        }
      },
    });
    const startY = doc.lastAutoTable.finalY + 6;
    if (!report.events.length) {
      doc.setFontSize(9);
      doc.setTextColor(...color.muted);
      doc.text('No saved incidents are linked to this video ID.', 12, startY + 4);
      continue;
    }
    autoTable(doc, {
        startY,
        margin: { top: 38, left: 12, right: 12, bottom: 15 },
        willDrawPage: ({ pageNumber }) => {
          if (pageNumber === 1) return;
          drawPdfHeader(doc, header);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(12);
          doc.setTextColor(...color.blue);
          doc.text(fitPdfText(doc, report.title, pageWidth - 24), 12, 34);
        },
        head: [['Image', 'Event / description', 'Time', 'Zone Name', 'Severity']],
        body: report.events.map((event) => [
          event.imageUrl ? 'Image view' : 'No image',
          `${event.incidentName || report.detectionName}\n${event.description || 'No description provided'}`,
          timestamp(event.timeOfIncident || event.createdAt), event.zone || '--', formatDemoSeverity(event.severity) || '--',
        ]),
        styles: { fontSize: 8, cellPadding: 2.5, valign: 'middle', overflow: 'linebreak' },
        headStyles: { fillColor: [16, 21, 39], textColor: 255 },
        alternateRowStyles: { fillColor: [246, 248, 252] },
        columnStyles: { 0: { cellWidth: 26 }, 1: { cellWidth: 112 }, 2: { cellWidth: 48 }, 3: { cellWidth: 48 }, 4: { cellWidth: 39 } },
        didParseCell: ({ section, row, column, cell }) => {
          if (section === 'body' && column.index === 0 && report.events[row.index]?.imageUrl) cell.styles.textColor = color.blue;
        },
        didDrawCell: ({ section, row, column, cell }) => {
          if (section === 'body' && column.index === 0 && report.events[row.index]?.imageUrl) {
            doc.link(cell.x, cell.y, cell.width, cell.height, { url: report.events[row.index].imageUrl });
            underlinePdfLink(doc, 'Image view', cell.x + 2.5, cell.y + cell.height / 2 + 1);
          }
        },
    });
  }
  const pages = doc.internal.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFontSize(8);
    doc.setTextColor(...color.muted);
    doc.text(`VideoraIQ | Live Demo   ${page} / ${pages}`, pageWidth - 12, doc.internal.pageSize.getHeight() - 6, { align: 'right' });
  }
  doc.save(filename);
}

export async function downloadIncidentReports(format, input, { pdfView = 'list' } = {}) {
  const reports = (Array.isArray(input) ? input : [input]).map((report, index) => ({
    ...report,
    title: `Demo Report ${report.reportNumber ?? index + 1} - ${report.detectionName}`,
  }));
  if (!reports.length) return;
  const suffix = Array.isArray(input)
    ? 'all-demos'
    : safeName(`Report-${input.reportNumber ?? 1}-${input.detectionName}`);
  const filename = `VideoraIQ-Live-Demo-${suffix}.${format === 'excel' ? 'xlsx' : 'pdf'}`;
  const images = await reportImages(reports, format, pdfView);
  if (format === 'excel') await exportExcel(reports, filename, images);
  else await exportPdf(reports, filename, images, pdfView);
}
