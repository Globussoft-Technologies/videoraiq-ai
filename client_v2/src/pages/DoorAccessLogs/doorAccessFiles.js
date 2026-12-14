import moment from 'moment-timezone';

export const ACCESS_TYPES = {
  authorized: 'Authorized',
  unknown_person: 'Unknown person',
  tailgating: 'Tailgating',
  not_allowed: 'Not allowed',
};

export const cameraName = row => row.channelData?.customName || row.channelData?.name || row.cameraId;

const columns = ['Record ID', 'Camera ID', 'Camera', 'Door', 'Time (UTC)', 'Access type', 'Person', 'After person', 'Status'];

function sheetRows(rows) {
  return rows.map(row => [
    row._id, row.cameraId || row.channelId, cameraName(row), row.zoneName || row.zone,
    moment.utc(row.timeOfIncident).toISOString(), row.accessType || 'authorized', row.personName,
    row.letInByName, (row.accessType || 'authorized') === 'authorized' ? '' : row.resolved ? 'Reviewed' : 'Open',
  ]);
}

export async function exportDoorAccessLogs(rows, format) {
  const values = sheetRows(rows);
  if (format === 'pdf') {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.text('Door Access Logs', 14, 16);
    autoTable(doc, {
      startY: 22,
      head: [columns.slice(2)],
      body: values.map(row => row.slice(2).map((value, index) => index === 3 ? ACCESS_TYPES[value] || value : value || '')),
    });
    doc.save('door-access-logs.pdf');
    return;
  }
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const data = format === 'csv'
    ? values.map(row => row.map(value => typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value))
    : values;
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([columns, ...data]), 'Door Access');
  XLSX.writeFile(workbook, `door-access-logs.${format}`);
}
