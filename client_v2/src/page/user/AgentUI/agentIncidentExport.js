import moment from 'moment-timezone';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx-js-style';
import { fetchIncidents } from '@/helpers/incidents';
import { detectionLabel, mediaUrl } from '@/lib/format';
import { drawReportHeader, reportTableOptions } from '@/pages/IncidentLogs/pdfReportTemplate';

const columns = ['#', 'Incident', 'Detection', 'NVR', 'Camera', 'Zone', 'Severity', 'Status', 'Time of Incident', 'Image'];
const pageSize = 500;

async function readIncidents(filters, onProgress) {
  const records = [];
  let total;
  while (total == null || records.length < total) {
    const page = await fetchIncidents({ skip: records.length, limit: pageSize }, filters);
    const items = page.items || [];
    if (!items.length) break;
    records.push(...items);
    total = Number(page.totalCount) || (items.length < pageSize ? records.length : undefined);
    onProgress?.({ phase: 'preparing', loaded: records.length, total, unit: 'records' });
  }
  return records;
}

function toRow(record, index, timezone) {
  const type = detectionLabel(record.incidentType) || record.incidentType || 'Incident';
  const time = record.timeOfIncident || record.createdAt;
  const date = time ? moment.utc(time).tz(timezone) : null;
  const nvr = record.nvrData || record.nvr;
  const camera = record.channelData || record.channel;
  const status = record.resolved ? 'Resolved' : record.report?.status === true ? 'Reported' : 'New';
  return [
    index + 1,
    record.incidentName || type,
    type,
    nvr?.nvrName || nvr?.name || record.nvrName || '--',
    camera?.name || camera?.cameraName || camera?.channelName || record.cameraName || record.channelName || '--',
    record.zoneName || '--',
    String(record.severity || '--').replace(/^moderate$/i, 'Medium'),
    status,
    date?.isValid() ? date.format('DD/MM/YYYY hh:mm:ss A') : '--',
    mediaUrl(record.Image || record.incidentImageUrl || record.imageUrl || record.image) || '',
  ];
}

export async function exportAgentIncidents(ui, format, { onProgress } = {}) {
  const range = ui.dateRange?.resolved || ui.dateRange || ui;
  const startDate = range.startDate || range.start;
  const endDate = range.endDate || range.end;
  const timezone = range.timezone || ui.timezone || 'Asia/Kolkata';
  const filters = {
    ...ui.filters,
    ...(startDate ? { startDate: String(startDate).slice(0, 10) } : {}),
    ...(endDate ? { endDate: String(endDate).slice(0, 10) } : {}),
  };
  const records = ui.records ?? await readIncidents(filters, onProgress);
  if (!records.length) throw new Error('No matching incidents were found.');
  const rows = records.map((record, index) => toRow(record, index, timezone));
  const title = filters.incidentTypeFilter?.length === 1 && ui.title ? ui.title : 'Incident Center Report';
  const filename = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'incident-center-report';
  onProgress?.({ phase: 'generating', loaded: rows.length, total: rows.length, unit: 'records' });

  if (format === 'xlsx') {
    const sheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
    sheet['!cols'] = [6, 30, 24, 18, 22, 18, 12, 12, 26, 22].map((wch) => ({ wch }));
    sheet['!autofilter'] = { ref: sheet['!ref'] };
    for (let i = 0; i < columns.length; i++) {
      sheet[XLSX.utils.encode_cell({ r: 0, c: i })].s = {
        font: { bold: true, color: { rgb: 'FFFFFF' } },
        fill: { patternType: 'solid', fgColor: { rgb: '3B82F6' } },
      };
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Incidents');
    XLSX.writeFile(workbook, filename + '.xlsx');
  } else if (format === 'pdf') {
    const doc = new jsPDF('landscape');
    const period = [startDate, endDate].filter(Boolean).map((date) => String(date).slice(0, 10)).join(' - ');
    const subtitle = [period, 'Records: ' + rows.length, 'Generated: ' + moment().tz(timezone).format('DD/MM/YYYY hh:mm A')].filter(Boolean).join('  |  ');
    await drawReportHeader(doc, { title, subtitle });
    const imageColumn = columns.length - 1;
    autoTable(doc, {
      ...reportTableOptions,
      startY: 44,
      head: [columns],
      body: rows.map((row) => [...row.slice(0, imageColumn), row[imageColumn] ? 'View image' : '--']),
      didDrawCell: ({ section, column, row, cell }) => {
        const url = section === 'body' && column.index === imageColumn ? rows[row.index][imageColumn] : null;
        if (url) doc.link(cell.x, cell.y, cell.width, cell.height, { url });
      },
    });
    doc.setProperties({ title });
    doc.save(filename + '.pdf');
  } else {
    throw new Error('Unsupported incident export format.');
  }
  onProgress?.({ phase: 'complete', progress: 1 });
}
