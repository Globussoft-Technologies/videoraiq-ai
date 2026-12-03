import { handleAttendanceExport } from '@/pages/AttendanceLogs/attendanceExport';

export function handleAssistantAttendanceExport(format, params = {}) {
  if (!['pdf', 'excel', 'xlsx', 'csv'].includes(format)) {
    throw new Error(`Unsupported attendance export format: ${format}`);
  }
  return handleAttendanceExport(format, params);
}
