import IncidentLogsPage from '@/pages/IncidentLogs/IncidentLogsPage';

const config = {
  endpoint: '/incidents/logs/theft',
  title: 'Theft Detection Logs',
  statsLabel: 'Total Theft Logs',
  exportTitle: 'Theft Detection Logs',
  fileName: 'theft_detection_logs',
  sheetName: 'Theft Detection Logs',
  storagePrefix: 'theft_detection',
  permissionModule: 'incidents',
  accessDenied: "You don't have permission to view Theft Detection Logs.",
  showTheftFields: true,
  showDescription: true,
  showSeverity: true,
  showSeverityFilter: true,
  sortable: true,
  enableViewExports: true,
  gridVariant: 'details',
  timeLabel: 'Time of Incident',
  datePickerVariant: 'preset',
};

export default function TheftDetectionLogs() {
  return <IncidentLogsPage config={config} />;
}
