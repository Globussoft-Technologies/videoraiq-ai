import moment from 'moment-timezone';
import { REPORT_BRAND_NAME } from '@/lib/reportBranding';
import { drawReportHeader, reportSubtitle, reportTableOptions } from '@/pages/IncidentLogs/pdfReportTemplate';

export const ACCESS_TYPES = {
  authorized: 'Authorized',
  unknown_person: 'Unknown person',
  tailgating: 'Tailgating',
  not_allowed: 'Not allowed',
};

export const cameraName = row => row.channelData?.customName || row.channelData?.name || row.cameraId;
export const nvrName = row => row.nvrData?.nvrName || '';
export function doorAccessProfileImage(person) {
  const path = person?.profilePics?.find(Boolean);
  if (!path) return '';
  return /^https?:\/\//i.test(path) ? path : `${import.meta.env.VITE_BACKEND}/uploads/${path}`;
}

export const doorAccessImageUrl = value => {
  if (!value || value === 'https://') return '';
  return /^https?:\/\//i.test(value) ? value : `${import.meta.env.VITE_INCIDENT_URL || ''}${value}`;
};

const columns = ['S No', 'Record ID', 'Camera ID', 'NVR Name', 'Camera', 'Door', 'Time of Incident', 'Access type', 'Person', 'Description', 'Image'];

export function formatDoorAccessTime(value, timezone) {
  if (value == null || value === '') return '';
  const time = moment.utc(value).tz(timezone);
  return time.isValid() ? time.format('HH:mm:ss') : '';
}

function sheetRows(rows, imageUrls, timezone) {
  return rows.map((row, index) => [
    index + 1, row._id, row.cameraId || row.channelId, nvrName(row), cameraName(row), row.zoneName || row.zone,
    formatDoorAccessTime(row.timeOfIncident, timezone), row.accessType || 'authorized', row.personName, row.description || '',
    imageUrls[index],
  ]);
}

export async function exportDoorAccessLogs(rows, format, { startDate, endDate, timezone, tab }) {
  const imageUrls = rows.map(row => doorAccessImageUrl(row.Image));
  const values = sheetRows(rows, imageUrls, timezone);
  const scope = tab === 'unauthorized' ? 'Unauthorized Access' : 'Authorized Access';
  const title = `Door Access Logs - ${scope}`;
  const generated = moment.tz(timezone);
  if (format === 'pdf') {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'), import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape' });
    await drawReportHeader(doc, {
      title,
      subtitle: reportSubtitle({
        startDate, endDate, allVehicles: timezone, total: rows.length,
        generatedAt: generated.format('DD/MM/YYYY hh:mm A'),
      }),
    });
    const pdfColumns = [columns[0], ...columns.slice(3)];
    const imageColumn = pdfColumns.length - 1;
    autoTable(doc, {
      ...reportTableOptions,
      rowPageBreak: 'avoid',
      head: [pdfColumns],
      body: values.map(([serial, , , nvr, camera, door, time, type, person, description], index) => [
        serial, nvr, camera || '', door || '', time || '', ACCESS_TYPES[type] || type, person || '', description,
        imageUrls[index] ? 'View image' : '—',
      ]),
      columnStyles: { [imageColumn]: { cellWidth: 30 } },
      didParseCell: ({ section, column, row, cell }) => {
        if (section === 'body' && column.index === imageColumn && imageUrls[row.index]) {
          cell.styles.textColor = [5, 99, 193];
        }
      },
      didDrawCell: ({ section, column, row, cell }) => {
        if (section !== 'body' || column.index !== imageColumn || !imageUrls[row.index]) return;
        doc.link(cell.x, cell.y, cell.width, cell.height, { url: imageUrls[row.index] });
      },
    });
    doc.save('door-access-logs.pdf');
    return;
  }
  if (format === 'xlsx') {
    const { default: XLSX } = await import('xlsx-js-style');
    const header = [
      [`${REPORT_BRAND_NAME} • ${title}`],
      ['Period', `${moment(startDate).format('DD MMM YYYY')} - ${moment(endDate).format('DD MMM YYYY')}`],
      ['Timezone', timezone],
      ['Records', rows.length],
      ['Generated', generated.format('DD MMM YYYY hh:mm A')],
      [],
    ];
    const worksheet = XLSX.utils.aoa_to_sheet([
      ...header, columns, ...values.map(row => [...row.slice(0, -1), row.at(-1) ? 'View image' : '']),
    ]);
    const lastColumn = columns.length - 1;
    worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastColumn } }];
    worksheet['!cols'] = [8, 26, 26, 24, 26, 24, 27, 20, 24, 45, 16].map(wch => ({ wch }));
    worksheet['!rows'] = [{ hpt: 26 }];
    worksheet['!autofilter'] = { ref: `A${header.length + 1}:${XLSX.utils.encode_col(lastColumn)}${header.length + 1 + rows.length}` };
    worksheet.A1.s = {
      font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 16 },
      fill: { patternType: 'solid', fgColor: { rgb: '4F81BD' } },
    };
    columns.forEach((_, c) => {
      worksheet[XLSX.utils.encode_cell({ r: header.length, c })].s = {
        font: { bold: true, color: { rgb: 'FFFFFF' } },
        fill: { patternType: 'solid', fgColor: { rgb: '1F4E78' } },
      };
    });
    imageUrls.forEach((url, index) => {
      if (!url) return;
      const cell = worksheet[XLSX.utils.encode_cell({ r: header.length + 1 + index, c: lastColumn })];
      cell.l = { Target: url, Tooltip: 'Open door access image' };
      cell.s = { font: { color: { rgb: '0563C1' }, underline: true } };
    });
    rows.forEach((_, index) => {
      const cell = worksheet[XLSX.utils.encode_cell({ r: header.length + 1 + index, c: lastColumn - 1 })];
      if (cell) cell.s = { alignment: { vertical: 'top', wrapText: true } };
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Door Access');
    XLSX.writeFile(workbook, 'door-access-logs.xlsx');
    return;
  }
  throw new Error('Unsupported Door Access Logs export format.');
}
