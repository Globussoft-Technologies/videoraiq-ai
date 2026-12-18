import { IS_ALLWAVE, IS_RAPIDCONNECTX } from '@/lib/branding';
import { REPORT_BRAND_NAME, reportLogoOnDark } from '@/lib/reportBranding';
import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import moment from 'moment-timezone';
import { getConfiguredTimezone } from '@/utils/timezone';
import {
  Clock3,
  Edit3,
  Eye,
  FileText,
  Mail,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApi } from '../../../hooks/useApi';
import { usePermissions } from '../../../context/PermissionContext';
import MultiSelect from '../../../components/MultiSelect';
import ConfirmationModal from '../../../components/DeleteConfirmation';
import AccessDenied from '../../../components/AccessDenied';
import SingleDatePicker from '../../../components/SingleDatePicker';
import PageLoader from '../../../components/PageLoader';
import { getRecipients } from '../../../api/administer';
import { fetchTimezone, getTimezones, updateTimezone } from '../../../helpers/administer';
import { fetchDetectionTypes } from '../../../helpers/incidents';
import {
  createAutoEmailReport,
  deleteAutoEmailReport,
  getAttendanceAudienceOptions,
  getAutoEmailReport,
  getAutoEmailReports,
  previewAutoEmailReport,
  downloadVehicleAutoEmailReport,
  sendAutoEmailReportNow,
  updateAutoEmailReport,
} from '../../../helpers/autoEmailReports';

const PAGE_SIZE = 10;
const REPORT_TITLE_MAX_LENGTH = 120;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FREQUENCIES = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
];
const FILTERS = [
  { value: 'organization', label: 'Whole Organization' },
  { value: 'employees', label: 'Specific Employee' },
  { value: 'departments', label: 'Specific Department' },
  { value: 'shifts', label: 'Specific Shift' },
  { value: 'cameras', label: 'Specific Camera' },
];

const reportActionStyle = {
  minHeight: 32, padding: '0 12px', border: '1px solid var(--bd)', borderRadius: 8,
  background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
};

const emptyForm = () => ({
  title: '',
  contentTypes: ['attendance'],
  incidentTypes: [],
  selectedColumns: [],
  selectedBreakColumns: [],
  selectedVehicleColumns: null,
  csv: false,
  pdfLayout: 'list',
  recipients: [],
  frequency: 'weekly',
  time: '00:00',
  weekday: 1,
  dayOfMonth: 1,
  startDate: '',
  endDate: '',
  scope: 'organization',
  selectedLocations: [],
  vehicleNvrIds: [],
  vehicleCameraIds: [],
  employeeIds: [],
  departmentIds: [],
  shiftIds: [],
  cameraIds: [],
  pdf: true,
  xlsx: false,
  breakPdf: false,
  breakXlsx: false,
  enabled: true,
  sendTestMail: false,
});

const errorMessage = (error, fallback) => {
  const body = error?.response?.data?.body;
  const detail = body?.error;
  const detailText = Array.isArray(detail) ? detail.join(', ') : typeof detail === 'string' ? detail : '';
  if (body?.message === 'Validation failed' && detailText) return detailText;
  return body?.message || detailText || error?.response?.data?.message || error?.message || fallback;
};

function recipientValue(recipient) {
  return recipient?.email || recipient?.Email || recipient?.emailId || recipient?.value || '';
}

function employeeLabel(user) {
  return user?.name || user?.userName || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Unnamed employee';
}

function departmentLabel(department) {
  return department?.name || department?.departmentName || department?.title || 'Unnamed department';
}

function scheduleTimezone(timezone) {
  return timezone && moment.tz.zone(timezone) ? timezone : getConfiguredTimezone();
}

function formatCustomDate(value, timezone) {
  if (!value) return '-';
  const zone = scheduleTimezone(timezone);
  const parsed = moment.utc(value).tz(zone);
  return parsed.isValid() ? parsed.format('D MMM YYYY') : String(value);
}

function dateInputValue(value, timezone) {
  if (!value) return '';
  const zone = scheduleTimezone(timezone);
  const parsed = moment.utc(value).tz(zone);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : '';
}

function frequencyLabel(schedule = {}, timezone) {
  const frequency = FREQUENCIES.find((item) => item.value === schedule.frequency)?.label || 'Not set';
  const timeLabel = moment(schedule.time || '00:00', 'HH:mm').format('hh:mm A');
  if (schedule.frequency === 'daily') return `${frequency}, ${timeLabel}`;
  if (schedule.frequency === 'weekly') return `${frequency}, ${WEEKDAYS[Number(schedule.weekday) || 0]} ${moment(schedule.time || '00:00', 'HH:mm').format('hh:mm A')}`;
  if (schedule.frequency === 'monthly') return `${frequency}, day ${schedule.dayOfMonth || 1} ${moment(schedule.time || '00:00', 'HH:mm').format('hh:mm A')}`;
  if (schedule.frequency === 'custom') {
    const zone = scheduleTimezone(timezone);
    return `${formatCustomDate(schedule.startDate, zone)} – ${formatCustomDate(schedule.endDate, zone)}, ${moment(schedule.time || '00:00', 'HH:mm').format('hh:mm A')} (${moment.tz(zone).format('z')})`;
  }
  return `${frequency}, ${timeLabel}`;
}

function recipientsLabel(recipients = []) {
  if (!recipients.length) return 'No recipients';
  return recipients.length === 1 ? recipients[0] : `${recipients[0]} +${recipients.length - 1} more`;
}

function formatsLabel(formats = []) {
  if (!formats.length) return 'Not set';
  return formats.map((item) => item.toUpperCase()).join(', ');
}

function scheduledSendStatus(report) {
  if (typeof report.lastError === 'string' && report.lastError.trim()) {
    return { label: 'Failed', detail: report.lastError.trim(), color: 'var(--crit)' };
  }
  if (report.lastSentAt) {
    const sentAt = moment(report.lastSentAt);
    const timezone = report.timezone;
    const detail = sentAt.isValid()
      ? timezone && moment.tz.zone(timezone)
        ? sentAt.tz(timezone).format('D MMM YYYY, hh:mm A')
        : sentAt.utc().format('D MMM YYYY, hh:mm A [UTC]')
      : 'Time unavailable';
    return { label: 'Sent', detail, color: 'var(--ok)' };
  }
  return { label: 'Pending', detail: 'No scheduled send recorded', color: 'var(--tx3)' };
}

function reportContentTypes(report = {}) {
  if (Array.isArray(report.contentTypes) && report.contentTypes.length) return report.contentTypes;
  return [report.contentType === 'incidents' ? 'incidents' : 'attendance'];
}

function includesContent(report, contentType) {
  return reportContentTypes(report).includes(contentType);
}

function preparesIncidentGridPdf(report = {}) {
  return includesContent(report, 'incidents')
    && report.pdfLayout === 'grid'
    && Array.isArray(report.formats)
    && report.formats.includes('pdf');
}

function formFromReport(report = {}) {
  const schedule = report.schedule || {};
  const target = report.target || {};
  const formats = Array.isArray(report.formats) ? report.formats : [];
  const timezone = report.timezone;

  return {
    title: report.title || '',
    contentTypes: reportContentTypes(report),
    incidentTypes: Array.isArray(report.incidentTypes) ? report.incidentTypes : [],
    selectedColumns: Array.isArray(report.selectedColumns) ? report.selectedColumns : [],
    selectedBreakColumns: Array.isArray(report.selectedBreakColumns) ? report.selectedBreakColumns : [],
    pdfLayout: report.pdfLayout === 'grid' ? 'grid' : 'list',
    recipients: Array.isArray(report.recipients) ? report.recipients : [],
    frequency: schedule.frequency || 'weekly',
    time: schedule.time || '00:00',
    weekday: Number.isInteger(schedule.weekday) ? schedule.weekday : 1,
    dayOfMonth: schedule.dayOfMonth || 1,
    startDate: dateInputValue(schedule.startDate, timezone),
    endDate: dateInputValue(schedule.endDate, timezone),
    scope: target.scope === 'location' ? 'organization' : target.scope || 'organization',
    selectedLocations: target.scope === 'location'
      ? (target.locations?.length ? target.locations : [target.location].filter(Boolean))
      : [],
    employeeIds: (target.employeeIds || []).map(String),
    departmentIds: (target.departmentIds || []).map(String),
    shiftIds: (target.shiftIds || []).map(String),
    cameraIds: (target.cameraIds || []).map(String),
    vehicleNvrIds: (target.nvrIds || []).map(String),
    vehicleCameraIds: target.scope === 'location' ? (target.cameraIds || []).map(String) : [],
    selectedVehicleColumns: report.selectedVehicleColumns ?? null,
    csv: formats.includes('csv'),
    pdf: formats.includes('pdf'),
    xlsx: formats.includes('xlsx'),
    breakPdf: formats.includes('breakPdf'),
    breakXlsx: formats.includes('breakXlsx'),
    enabled: report.enabled !== false,
    sendTestMail: false,
  };
}

function buildPayload(form) {
  const hasAttendance = form.contentTypes.includes('attendance');
  const hasIncidents = form.contentTypes.includes('incidents');
  const hasVehicles = form.contentTypes.includes('vehicles');
  const schedule = {
    frequency: form.frequency,
    time: form.time || '00:00',
  };
  if (form.frequency === 'weekly') schedule.weekday = Number(form.weekday);
  if (form.frequency === 'monthly') schedule.dayOfMonth = Number(form.dayOfMonth);
  if (form.frequency === 'custom') {
    schedule.startDate = form.startDate;
    schedule.endDate = form.endDate;
  }

  const target = { scope: hasAttendance ? form.scope : 'organization' };
  if (hasVehicles) {
    target.scope = 'location';
    target.locations = form.selectedLocations;
    target.nvrIds = form.vehicleNvrIds;
    target.cameraIds = form.vehicleCameraIds;
  }
  if (hasAttendance && form.scope === 'employees') target.employeeIds = form.employeeIds;
  if (hasAttendance && form.scope === 'departments') target.departmentIds = form.departmentIds;
  if (hasAttendance && form.scope === 'shifts') target.shiftIds = form.shiftIds;
  if (hasAttendance && form.scope === 'cameras') target.cameraIds = form.cameraIds;

  const payload = {
    title: form.title.trim(),
    contentTypes: form.contentTypes,
    contentType: form.contentTypes.length === 1 ? form.contentTypes[0] : 'attendance',
    pdfLayout: form.pdfLayout,
    recipients: form.recipients,
    schedule,
    target,
    selectedColumns: hasAttendance ? form.selectedColumns : [],
    selectedBreakColumns: hasAttendance ? form.selectedBreakColumns : [],
    ...(hasVehicles && form.selectedVehicleColumns ? { selectedVehicleColumns: form.selectedVehicleColumns } : {}),
    formats: [hasVehicles && form.csv && 'csv', form.pdf && 'pdf', form.xlsx && 'xlsx', hasAttendance && form.breakPdf && 'breakPdf', hasAttendance && form.breakXlsx && 'breakXlsx'].filter(Boolean),
    enabled: form.enabled,
    sendTestMail: Boolean(form.sendTestMail),
  };
  payload.incidentTypes = hasIncidents ? form.incidentTypes : [];
  return payload;
}

function reportFormError(form, adminTimezone) {
  const hasAttendance = form.contentTypes.includes('attendance');
  const hasIncidents = form.contentTypes.includes('incidents');
  const hasVehicles = form.contentTypes.includes('vehicles');
  if (!adminTimezone) return 'Timezone setup required.';
  if (form.title.trim().length < 2) return 'Report title must contain at least 2 characters.';
  if (form.title.length > REPORT_TITLE_MAX_LENGTH) return `Report title cannot exceed ${REPORT_TITLE_MAX_LENGTH} characters.`;
  if (!/^[A-Za-z0-9 ]+$/.test(form.title.trim())) return 'Emojis and special characters are not allowed in the report title. Use only letters, numbers, and spaces.';
  if (!form.recipients.length) return 'Select at least one verified email recipient.';
  if (!form.contentTypes.length) return 'Select at least one content type.';
  if (hasIncidents && !form.incidentTypes.length) return 'Select at least one incident type.';
  if (hasIncidents && !form.pdf && !form.xlsx) return 'Incident reports require PDF or Excel format.';
  if (hasVehicles && !form.selectedLocations.length) return 'Select at least one location.';
  if (hasVehicles && form.selectedVehicleColumns?.length === 0) return 'Select at least one vehicle report column.';
  if (!form.pdf && !form.xlsx && !(hasVehicles && form.csv) && !(hasAttendance && (form.breakPdf || form.breakXlsx))) return 'Select at least one report format.';
  if (hasAttendance && form.scope === 'employees' && !form.employeeIds.length) return 'Select at least one employee.';
  if (hasAttendance && form.scope === 'departments' && !form.departmentIds.length) return 'Select at least one department.';
  if (hasAttendance && form.scope === 'shifts' && !form.shiftIds.length) return 'Select at least one shift.';
  if (hasAttendance && form.scope === 'cameras' && !form.cameraIds.length) return 'Select at least one camera.';
  if (form.frequency === 'monthly' && (!Number.isInteger(Number(form.dayOfMonth)) || Number(form.dayOfMonth) < 1 || Number(form.dayOfMonth) > 28)) return 'Monthly day must be between 1 and 28.';
  if (form.frequency === 'custom' && (!form.startDate || !form.endDate)) return 'Select the custom report start and end dates.';
  return '';
}

function diffPayload(base, next) {
  return Object.entries(next).reduce((diff, [key, value]) => {
    if (JSON.stringify(base?.[key]) !== JSON.stringify(value)) diff[key] = value;
    return diff;
  }, {});
}

function FieldLabel({ children, required = false }) {
  return (
    <label style={{ display: 'block', marginBottom: 7, fontSize: 12, fontWeight: 700, color: 'var(--tx2)' }}>
      {children}{required && <span style={{ color: 'var(--crit)', marginLeft: 3 }}>*</span>}
    </label>
  );
}

function Section({ title, icon: Icon, children }) {
  return (
    <section style={{ padding: '15px 0', borderTop: '1px solid var(--bd)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 12, color: 'var(--tx)' }}>
        <Icon size={15} style={{ color: 'var(--blue)' }} />
        <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 700 }}>{title}</h3>
      </div>
      {children}
    </section>
  );
}

function TimezoneSetup({ timezoneValue, setTimezoneValue, timezones, onSave, saving }) {
  const timezoneOptions = timezones.map((timezone) => ({ id: timezone, label: timezone }));
  return (
    <div style={{ margin: '10px 0 4px', padding: 12, border: '1px solid rgba(245,158,11,.35)', borderRadius: 9, background: 'rgba(245,158,11,.1)' }}>
      <FieldLabel required>Admin timezone</FieldLabel>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 8 }}>
        <MultiSelect
          options={timezoneOptions}
          value={timezoneValue ? [timezoneValue] : []}
          onChange={(value) => setTimezoneValue(value[value.length - 1] || '')}
          placeholder="Select timezone"
          searchPlaceholder="Search timezone..."
          msg="No timezones found"
          maxHeight="max-h-52"
        />
        <button
          type="button"
          disabled={!timezoneValue || saving}
          onClick={onSave}
          style={{ minHeight: 40, padding: '0 14px', border: 0, borderRadius: 8, background: timezoneValue && !saving ? 'var(--blue)' : 'var(--bg3)', color: timezoneValue && !saving ? '#fff' : 'var(--tx3)', cursor: timezoneValue && !saving ? 'pointer' : 'not-allowed', fontSize: 12, fontWeight: 700 }}
        >
          {saving ? 'Saving...' : 'Save Timezone'}
        </button>
      </div>
    </div>
  );
}

function ReportFormModal({
  form,
  setForm,
  report,
  onClose,
  onSave,
  saving,
  recipients,
  employees,
  departments,
  shifts,
  cameras,
  attendanceColumns = [],
  breakColumns = [],
  vehicleColumns = [],
  vehicleLocations = [],
  nvrs = [],
  incidentTypes,
  adminTimezone,
  timezoneValue,
  setTimezoneValue,
  timezones,
  onSaveTimezone,
  savingTimezone,
}) {
  const labels = useDetectionLabels();
  const employeeOptions = employees.map((user) => ({ id: String(user._id || user.id), label: employeeLabel(user) })).filter((item) => item.id);
  const departmentOptions = departments.map((department) => ({ id: String(department._id || department.id), label: departmentLabel(department) })).filter((item) => item.id);
  const shiftOptions = shifts.map((shift) => ({ id: String(shift._id || shift.id), label: shift.name })).filter((item) => item.id);
  const cameraOptions = cameras.map((camera) => ({ id: String(camera._id || camera.id), label: camera.customName || camera.name || 'Unnamed camera' })).filter((item) => item.id);
  const recipientOptions = recipients.map((recipient) => ({ id: recipientValue(recipient), label: recipientValue(recipient) })).filter((item) => item.id);
  const incidentOptions = incidentTypes.map((incident) => ({
    id: String(incident.incidentType || incident.value || incident._id || ''),
    label: labels.label(incident.incidentType || incident.value || incident._id, incident.incidentName || incident.label || incident.incidentType || 'Unnamed incident'),
  })).filter((item) => item.id);
  form.incidentTypes.forEach((incidentType) => {
    if (!incidentOptions.some((option) => option.id === incidentType)) {
      incidentOptions.push({ id: incidentType, label: labels.label(incidentType) });
    }
  });
  const hasAttendance = form.contentTypes.includes('attendance');
  const hasIncidents = form.contentTypes.includes('incidents');
  const hasVehicles = form.contentTypes.includes('vehicles');
  const selectedLocations = form.selectedLocations.filter((location) => vehicleLocations.includes(location));
  const selectedSites = new Set(selectedLocations.map((location) => location.trim().toLowerCase()));
  const locationNvrs = nvrs.filter((nvr) => selectedSites.has(nvr.location?.trim().toLowerCase()));
  const vehicleNvrOptions = locationNvrs.map((nvr) => ({ id: String(nvr._id), label: nvr.nvrName || nvr.location }));
  const cameraNvrIds = new Set(form.vehicleNvrIds.length ? form.vehicleNvrIds : vehicleNvrOptions.map((nvr) => nvr.id));
  const vehicleCameraOptions = cameras.filter((camera) => cameraNvrIds.has(String(camera.nvrId)))
    .map((camera) => ({ id: String(camera._id), label: camera.customName || camera.name || 'Unnamed camera' }));

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="auto-report-title" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: 'rgba(2,6,23,.68)', backdropFilter: 'blur(5px)' }}>
      <div style={{ width: 'min(100%, 760px)', maxHeight: 'min(900px, calc(100vh - 32px))', display: 'flex', flexDirection: 'column', background: 'var(--bg1solid)', border: '1px solid var(--bd2)', borderRadius: 14, boxShadow: '0 24px 70px rgba(0,0,0,.42)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '15px 18px', background: 'linear-gradient(135deg,var(--blue),var(--violet))', color: '#fff' }}>
          <div>
            <h2 id="auto-report-title" style={{ margin: 0, fontFamily: 'var(--disp)', fontSize: 17, fontWeight: 700 }}>{report ? 'Edit Auto Email Report' : 'New Auto Email Report'}</h2>
            <p style={{ margin: '3px 0 0', fontSize: 11.5, opacity: .86 }}>Selected records are delivered using the saved admin timezone.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close report form" title="Close" style={{ width: 30, height: 30, display: 'grid', placeItems: 'center', padding: 0, border: 0, borderRadius: 8, background: 'rgba(255,255,255,.16)', color: '#fff', cursor: 'pointer' }}><X size={17} /></button>
        </div>

        <div className="vq-scroll" style={{ padding: '8px 20px 18px', overflowY: 'auto' }}>
          {!adminTimezone && (
            <TimezoneSetup
              timezoneValue={timezoneValue}
              setTimezoneValue={setTimezoneValue}
              timezones={timezones}
              onSave={onSaveTimezone}
              saving={savingTimezone}
            />
          )}

          {adminTimezone && (
            <div style={{ margin: '10px 0 4px', padding: '10px 12px', border: '1px solid rgba(59,130,246,.28)', borderRadius: 9, background: 'rgba(59,130,246,.08)', color: 'var(--tx2)', fontSize: 11.5, lineHeight: 1.5 }}>
              Timezone: <strong style={{ color: 'var(--tx)' }}>{adminTimezone}</strong>
            </div>
          )}

          <div style={{ padding: '15px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <FieldLabel required>Reports Title</FieldLabel>
              <span style={{ marginBottom: 7, color: form.title.length >= REPORT_TITLE_MAX_LENGTH ? 'var(--crit)' : 'var(--tx3)', fontSize: 10.5 }}>{form.title.length}/{REPORT_TITLE_MAX_LENGTH}</span>
            </div>
            <input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="Enter report title" maxLength={REPORT_TITLE_MAX_LENGTH} style={{ width: '100%', height: 38, padding: '0 11px', border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg2)', color: 'var(--tx)', outline: 'none', fontSize: 12.5 }} />
          </div>

          <Section title="Frequency" icon={Clock3}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {FREQUENCIES.map((frequency) => (
                <label key={frequency.value} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, padding: '0 11px', border: `1px solid ${form.frequency === frequency.value ? 'rgba(59,130,246,.5)' : 'var(--bd)'}`, borderRadius: 8, background: form.frequency === frequency.value ? 'rgba(59,130,246,.1)' : 'var(--bg2)', color: form.frequency === frequency.value ? 'var(--blue)' : 'var(--tx2)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                  <input type="radio" name="auto-report-frequency" checked={form.frequency === frequency.value} onChange={() => setForm((current) => ({ ...current, frequency: frequency.value }))} />
                  {frequency.label}
                </label>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: form.frequency === 'custom' ? 'repeat(3,minmax(0,1fr))' : 'repeat(2,minmax(0,1fr))', gap: 10, marginTop: 12 }}>
              <div>
                <FieldLabel required>Send time</FieldLabel>
                <input type="time" value={form.time} onChange={(event) => setForm((current) => ({ ...current, time: event.target.value }))} style={inputStyle} />
              </div>
              {form.frequency === 'weekly' && (
                <div>
                  <FieldLabel required>Weekly day</FieldLabel>
                  <select value={form.weekday} onChange={(event) => setForm((current) => ({ ...current, weekday: Number(event.target.value) }))} style={inputStyle}>
                    {WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
                  </select>
                </div>
              )}
              {form.frequency === 'monthly' && (
                <div>
                  <FieldLabel required>Monthly day</FieldLabel>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={2}
                    aria-describedby="monthly-day-hint"
                    value={form.dayOfMonth}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === '' || (/^[1-9][0-9]?$/.test(value) && Number(value) <= 28)) {
                        setForm((current) => ({ ...current, dayOfMonth: value }));
                      }
                    }}
                    onBlur={() => setForm((current) => current.dayOfMonth === '' ? { ...current, dayOfMonth: 1 } : current)}
                    style={inputStyle}
                  />
                  <p id="monthly-day-hint" style={{ margin: '6px 0 0', color: 'var(--tx3)', fontSize: 11 }}>(Monthly day must be between 1 and 28)</p>
                </div>
              )}
              {form.frequency === 'custom' && (
                <>
                  <div>
                    <FieldLabel required>Start date</FieldLabel>
                    <SingleDatePicker
                      value={form.startDate}
                      maxDate={form.endDate || undefined}
                      placeholder="Start date"
                      onChange={(date) => setForm((current) => ({ ...current, startDate: date }))}
                    />
                  </div>
                  <div>
                    <FieldLabel required>End date</FieldLabel>
                    <SingleDatePicker
                      value={form.endDate}
                      minDate={form.startDate || undefined}
                      placeholder="End date"
                      onChange={(date) => setForm((current) => ({ ...current, endDate: date }))}
                    />
                  </div>
                </>
              )}
            </div>
          </Section>

          <Section title="Recipients" icon={Mail}>
            <FieldLabel required>Verified email recipients</FieldLabel>
            <MultiSelect options={recipientOptions} value={form.recipients} onChange={(value) => setForm((current) => ({ ...current, recipients: value }))} placeholder="Select verified recipients" searchPlaceholder="Search verified recipients..." msg="No verified email recipients found" maxHeight="max-h-48" />
          </Section>

          <Section title="Content" icon={FileText}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
              {[['attendance', 'Attendance logs'], ['incidents', 'Incident logs'], ['vehicles', 'Vehicle Check-In/Check-Out']].map(([value, label]) => {
                const selected = form.contentTypes.includes(value);
                return (
                <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '0 11px', border: `1px solid ${selected ? 'rgba(59,130,246,.5)' : 'var(--bd)'}`, borderRadius: 8, background: selected ? 'rgba(59,130,246,.1)' : 'var(--bg2)', color: selected ? 'var(--blue)' : 'var(--tx2)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => setForm((current) => ({
                      ...current,
                      contentTypes: selected
                        ? current.contentTypes.filter((item) => item !== value)
                        : value === 'vehicles'
                          ? ['vehicles']
                          : [...current.contentTypes.filter((item) => item !== 'vehicles'), value],
                    }))}
                  />
                  {label}
                </label>
                );
              })}
            </div>
            {hasIncidents && (
              <div style={{ marginTop: 12 }}>
                <FieldLabel required>Select Incident</FieldLabel>
                <MultiSelect
                  options={incidentOptions}
                  value={form.incidentTypes}
                  onChange={(value) => setForm((current) => ({ ...current, incidentTypes: value }))}
                  placeholder="Select Incident"
                  searchPlaceholder="Search incidents..."
                  msg="No incidents found"
                  maxHeight="max-h-64"
                />
              </div>
            )}
          </Section>

          <Section title="Report format" icon={FileText}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
              {([['pdf', 'PDF'], ['xlsx', 'Download Excel'], ...(hasVehicles ? [['csv', 'CSV']] : []), ...(hasAttendance ? [['breakPdf', 'Download Break Log PDF'], ['breakXlsx', 'Download Break Log Excel']] : [])]).map(([key, label]) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, padding: '0 11px', border: `1px solid ${form[key] ? 'rgba(59,130,246,.5)' : 'var(--bd)'}`, borderRadius: 8, background: form[key] ? 'rgba(59,130,246,.1)' : 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer', fontSize: 12.5 }}>
                  <input type="checkbox" checked={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.checked }))} />
                  {label}
                </label>
              ))}
            </div>
            {hasIncidents && form.pdf && (
              <div style={{ marginTop: 12 }}>
                <FieldLabel required>PDF layout</FieldLabel>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
                  {[['list', 'List View PDF'], ['grid', 'Grid View PDF']].map(([value, label]) => (
                    <label key={value} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, padding: '0 11px', border: `1px solid ${form.pdfLayout === value ? 'rgba(59,130,246,.5)' : 'var(--bd)'}`, borderRadius: 8, background: form.pdfLayout === value ? 'rgba(59,130,246,.1)' : 'var(--bg2)', color: form.pdfLayout === value ? 'var(--blue)' : 'var(--tx2)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                      <input type="radio" name="auto-report-pdf-layout" checked={form.pdfLayout === value} onChange={() => setForm((current) => ({ ...current, pdfLayout: value }))} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </Section>

          {hasVehicles && (
            <Section title="Select Report Columns" icon={FileText}>
              <MultiSelect
                options={vehicleColumns.map((column) => ({ id: column, label: column }))}
                value={form.selectedVehicleColumns ?? vehicleColumns}
                onChange={(value) => setForm((current) => ({ ...current, selectedVehicleColumns: value }))}
                placeholder="Select vehicle columns"
                searchPlaceholder="Search columns..."
                msg="No columns found"
                maxHeight="max-h-64"
              />
            </Section>
          )}

          {hasAttendance && (
            <Section title="Report columns (optional)" icon={FileText}>
              <p style={{ margin: '0 0 10px', color: 'var(--tx3)', fontSize: 12 }}>
                Leave a selection empty to include all columns. Selected columns apply to both Excel and PDF.
              </p>
              {(form.pdf || form.xlsx) && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ marginBottom: 6, color: 'var(--tx2)', fontSize: 12 }}>Attendance columns</div>
                  <MultiSelect options={attendanceColumns.map((column) => ({ id: column, label: column }))} value={form.selectedColumns} onChange={(value) => setForm((current) => ({ ...current, selectedColumns: value }))} placeholder="All attendance columns" searchPlaceholder="Search columns..." msg="No columns found" maxHeight="max-h-64" />
                  <p style={{ margin: '6px 0 0', color: 'var(--tx3)', fontSize: 11 }}>Choosing columns uses the attendance table layout for multi-day Excel reports.</p>
                </div>
              )}
              {(form.breakPdf || form.breakXlsx) && (
                <div>
                  <div style={{ marginBottom: 6, color: 'var(--tx2)', fontSize: 12 }}>Break-log columns</div>
                  <MultiSelect options={breakColumns.map((column) => ({ id: column, label: column }))} value={form.selectedBreakColumns} onChange={(value) => setForm((current) => ({ ...current, selectedBreakColumns: value }))} placeholder="All break-log columns" searchPlaceholder="Search columns..." msg="No columns found" maxHeight="max-h-64" />
                </div>
              )}
            </Section>
          )}

          {hasVehicles && (
            <Section title="Filter" icon={Search}>
              <div style={{ marginBottom: 6, color: 'var(--tx2)', fontSize: 12 }}>Location Name</div>
              <MultiSelect
                ariaLabel="Location Name"
                options={vehicleLocations.map((location) => ({ id: location, label: location }))}
                value={selectedLocations}
                onChange={(selectedLocations) => setForm((current) => ({ ...current, selectedLocations, vehicleNvrIds: [], vehicleCameraIds: [] }))}
                placeholder="Select locations"
                searchPlaceholder="Search locations..."
                msg="No locations found"
                maxHeight="max-h-48"
                inlinePanel
              />
              <div style={{ margin: '10px 0 6px', color: 'var(--tx2)', fontSize: 12 }}>NVRs</div>
              <MultiSelect
                ariaLabel="Vehicle report NVRs"
                options={vehicleNvrOptions}
                value={form.vehicleNvrIds}
                onChange={(vehicleNvrIds) => setForm((current) => ({ ...current, vehicleNvrIds, vehicleCameraIds: [] }))}
                disabled={!selectedLocations.length}
                placeholder="All NVRs at selected locations"
                searchPlaceholder="Search NVRs..."
                msg="No NVRs found"
                maxHeight="max-h-48"
                inlinePanel
              />
              <div style={{ margin: '10px 0 6px', color: 'var(--tx2)', fontSize: 12 }}>Cameras</div>
              <MultiSelect
                ariaLabel="Vehicle report cameras"
                options={vehicleCameraOptions}
                value={form.vehicleCameraIds}
                onChange={(vehicleCameraIds) => setForm((current) => ({ ...current, vehicleCameraIds }))}
                disabled={!selectedLocations.length}
                placeholder="All cameras in scope"
                searchPlaceholder="Search cameras..."
                msg="No cameras found"
                maxHeight="max-h-48"
                inlinePanel
              />
            </Section>
          )}

          {hasAttendance && (
            <Section title="Filter" icon={Search}>
              <div style={{ display: 'grid', gap: 7 }}>
                {FILTERS.map((filter) => (
                  <div key={filter.value}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, padding: '0 11px', border: `1px solid ${form.scope === filter.value ? 'rgba(59,130,246,.4)' : 'var(--bd)'}`, borderRadius: form.scope === filter.value && filter.value !== 'organization' ? '8px 8px 0 0' : 8, background: form.scope === filter.value ? 'rgba(59,130,246,.09)' : 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                      <input type="radio" name="auto-report-filter" checked={form.scope === filter.value} onChange={() => setForm((current) => ({ ...current, scope: filter.value }))} />
                      {filter.label}
                    </label>
                    {form.scope === filter.value && filter.value === 'employees' && <div style={{ padding: 10, border: '1px solid var(--bd)', borderTop: 0, borderRadius: '0 0 8px 8px', background: 'var(--bg1)' }}><MultiSelect options={employeeOptions} value={form.employeeIds} onChange={(value) => setForm((current) => ({ ...current, employeeIds: value }))} placeholder="Select employees" searchPlaceholder="Search employees..." msg="No employees found" maxHeight="max-h-48" /></div>}
                    {form.scope === filter.value && filter.value === 'departments' && <div style={{ padding: 10, border: '1px solid var(--bd)', borderTop: 0, borderRadius: '0 0 8px 8px', background: 'var(--bg1)' }}><MultiSelect options={departmentOptions} value={form.departmentIds} onChange={(value) => setForm((current) => ({ ...current, departmentIds: value }))} placeholder="Select departments" searchPlaceholder="Search departments..." msg="No departments found" maxHeight="max-h-48" /></div>}
                    {form.scope === filter.value && filter.value === 'shifts' && <div style={{ padding: 10, border: '1px solid var(--bd)', borderTop: 0, borderRadius: '0 0 8px 8px', background: 'var(--bg1)' }}><MultiSelect options={shiftOptions} value={form.shiftIds} onChange={(value) => setForm((current) => ({ ...current, shiftIds: value }))} placeholder="Select shifts" searchPlaceholder="Search shifts..." msg="No shifts found" maxHeight="max-h-48" /></div>}
                    {form.scope === filter.value && filter.value === 'cameras' && <div style={{ padding: 10, border: '1px solid var(--bd)', borderTop: 0, borderRadius: '0 0 8px 8px', background: 'var(--bg1)' }}><MultiSelect options={cameraOptions} value={form.cameraIds} onChange={(value) => setForm((current) => ({ ...current, cameraIds: value }))} placeholder="Select cameras" searchPlaceholder="Search cameras..." msg="No cameras found" maxHeight="max-h-48" /></div>}
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section title="Delivery" icon={Send}>
            <div style={{ display: 'grid', gap: 8 }}>
              <label style={checkboxRowStyle}>
                <input type="checkbox" checked={form.enabled} onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))} />
                Enabled
              </label>
              <label style={checkboxRowStyle}>
                <input type="checkbox" checked={form.sendTestMail} onChange={(event) => setForm((current) => ({ ...current, sendTestMail: event.target.checked }))} />
                Send Test Mail
              </label>
            </div>
          </Section>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 9, padding: '13px 18px', borderTop: '1px solid var(--bd)', background: 'var(--bg1)' }}>
          <button type="button" onClick={onClose} style={{ minHeight: 36, padding: '0 14px', border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>Cancel</button>
          <button type="button" className={!report && !saving ? 'vq-primary-gradient' : undefined} disabled={saving} onClick={() => { const nextForm = { ...form, selectedLocations }; const message = reportFormError(nextForm, adminTimezone); if (message) toast.error(message); else onSave(buildPayload(nextForm)); }} style={{ minHeight: 36, padding: '0 16px', border: 0, borderRadius: 8, background: !saving ? 'linear-gradient(135deg,var(--blue),var(--violet))' : 'var(--bg3)', color: !saving ? '#fff' : 'var(--tx3)', cursor: !saving ? 'pointer' : 'not-allowed', fontSize: 12.5, fontWeight: 700 }}>{saving ? 'Saving...' : report ? 'Update Report' : 'Save Report'}</button>
        </div>
      </div>
    </div>
  );
}

// Fallback column list, only used if the server response predates `headers`.
const PREVIEW_HEADERS_FALLBACK = [
  'ID', 'Name', 'Department', 'Date', 'Location', 'Check in', 'Check out',
  'Duration', 'Total Working Hrs (Day)', 'Total Break Hrs (Day)',
  'Total Working Hrs (Period)', 'Checkin Camera', 'Checkout Camera', 'View Image',
];

// The server sends the same expanded line list the PDF/CSV render: each entry is
// { kind, cells }, where kind is 'day' | 'session' | 'total' | 'grand' and a
// cell is either a string or an image link { text, link }.
function previewCellContent(cell) {
  if (cell && typeof cell === 'object' && cell.link) {
    return (
      <a href={String(cell.link)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--blue)', fontWeight: 600 }}>
        {cell.thumbnail && <img
          src={String(cell.link)}
          alt="Vehicle snapshot"
          loading="lazy"
          onError={(event) => { event.currentTarget.hidden = true; }}
          style={{ width: 84, height: 52, objectFit: 'cover', borderRadius: 4 }}
        />}
        {cell.text || 'View Image'}
      </a>
    );
  }
  const text = cell && typeof cell === 'object' ? cell.text : cell;
  return text === '' || text === null || text === undefined ? '' : String(text);
}

const PREVIEW_LINE_STYLE = {
  day: { fontWeight: 700, background: 'var(--bg2)' },
  session: {},
  total: { fontWeight: 700, background: 'rgba(59,130,246,.08)' },
  grand: { fontWeight: 700, background: 'var(--bg2)', borderTop: '2px solid var(--bd2)' },
};

// Backward-compatible flat renderer for a server response that only has `rows`.
function flatCell(row, header, index) {
  if (header === 'ID') return index + 1;
  const map = {
    Name: 'employee', Department: 'department', Date: 'date', Location: 'location',
    'Check in': 'checkIn', 'Check out': 'checkOut', Duration: 'workingHoursDay',
    'Total Working Hrs (Day)': 'workingHoursDay', 'Total Break Hrs (Day)': 'breakHoursDay',
    'Total Working Hrs (Period)': 'workingHoursPeriod', 'Checkin Camera': 'checkInCamera',
    'Checkout Camera': 'checkOutCamera', 'View Image': 'viewImage',
  };
  const value = row?.[map[header]];
  if (header === 'View Image') {
    return value && value !== '-'
      ? <a href={String(value)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--blue)', fontWeight: 600 }}>View Image</a>
      : '-';
  }
  return value === null || value === undefined || value === '' || value === '-' ? '-' : String(value);
}

function isBoxPackingPreview(section, rows) {
  return section?.contentType === 'incidents' && rows.some((row) => row?.incidentType === 'boxPackingDetection' || row?.boxId || /box\s*packing/i.test(row?.incidentName || row?.description || ''));
}

function boxPackingPreviewRow(row, index) {
  const zone = row?.zones?.[0] || {};
  const image = row?.Image || row?.image || row?.imageUrl || row?.incidentImageUrl;
  const review = row?.severity === 'moderate' || row?.severity === 'high' || /review|variance|awaiting|new/i.test(`${row?.confirmationReason || ''} ${row?.status || ''}`);
  const time = row?.timeOfIncident || row?.time || row?.createdAt;
  return {
    id: row?._id || row?.id || index + 1,
    boxId: row?.boxId || row?._id || '—',
    operator: row?.completedBy || 'Completed by not provided',
    zone: zone?.zone || row?.zone || 'Packing Zone',
    boxes: Number(zone?.boxNumber ?? row?.boxNumber) || 0,
    cycle: Number(zone?.timeTakenSec ?? row?.timeTakenSec) || 0,
    status: review ? 'Needs review' : 'Completed',
    source: row?.detectedVia || 'Camera',
    camera: row?.channelData?.customName || row?.channelData?.name || row?.camera || row?.cameraName || 'Packing camera',
    time: time ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(time)) : '—',
    image,
    notes: row?.confirmationReason || row?.description || (review ? 'Count variance detected' : 'Box count matched'),
  };
}

function BoxPackingPreview({ section, rows }) {
  const records = rows.map(boxPackingPreviewRow);
  const boxes = records.reduce((sum, row) => sum + row.boxes, 0);
  const review = records.filter((row) => row.status === 'Needs review').length;
  const avgCycle = records.length ? Math.round(records.reduce((sum, row) => sum + row.cycle, 0) / records.length) : 0;
  const cardStyle = { padding: '10px 12px', border: '1px solid var(--bd)', borderRadius: 9, background: 'var(--bg2)' };
  const cardLabelStyle = { fontSize: 10, fontWeight: 700, letterSpacing: '0.05em' };
  const headers = ['Log ID', 'Box ID', 'Completed By', 'Zone', 'Boxes', 'Cycle', 'Status', 'Source', 'Camera', 'Time', 'Snapshot', 'Notes'];
  return <div style={{ minWidth: 1080 }}>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10, marginBottom: 14 }}>
      {[['EVENTS', records.length, '#4f46e5'], ['BOXES PACKED', boxes, '#059669'], ['NEEDS REVIEW', review, '#d97706'], ['AVG CYCLE', `${avgCycle}s`, '#7e22ce']].map(([title, value, color]) => <div key={title} style={cardStyle}><div style={{ ...cardLabelStyle, color }}>{title}</div><div style={{ fontSize: 20, fontWeight: 700, marginTop: 5, color: 'var(--tx)' }}>{value}</div></div>)}
    </div>
    {section?.title && <div style={{ margin: '0 0 9px', color: 'var(--tx)', fontSize: 13, fontWeight: 700 }}>Packing alerts and confirmation evidence</div>}
    <div style={{ overflowX: 'auto', border: '1px solid var(--bd)', borderRadius: 9 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--tx)', fontSize: 11 }}>
        <thead><tr>{headers.map((header) => <th key={header} style={{ ...tableHeadStyle, whiteSpace: 'nowrap' }}>{header}</th>)}</tr></thead>
        <tbody>{records.map((row) => <tr key={row.id}>{[row.id, row.boxId, row.operator, row.zone, row.boxes, row.cycle, row.status, row.source, row.camera, row.time, row.image ? <a href={String(row.image)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--blue)', fontWeight: 600 }}>View image</a> : 'No snapshot', row.notes].map((cell, index) => <td key={`${row.id}-${index}`} style={{ ...tableCellStyle, color: index === 6 ? (row.status === 'Completed' ? '#047857' : '#b45309') : undefined }}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </div>;
}

function PreviewSection({ section }) {
  const rows = Array.isArray(section?.rows) ? section.rows : [];
  const tableRows = Array.isArray(section?.tableRows) ? section.tableRows : null;
  const headers = Array.isArray(section?.headers) && section.headers.length ? section.headers : PREVIEW_HEADERS_FALLBACK;
  if (isBoxPackingPreview(section, rows)) return <BoxPackingPreview section={section} rows={rows} />;
  return (
    <div>
      {section?.title && <div style={{ marginBottom: 9, color: 'var(--tx)', fontSize: 13, fontWeight: 700 }}>{section.title}</div>}
      {(tableRows ? !tableRows.length : !rows.length) ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--tx3)', fontSize: 12.5 }}>No preview rows returned.</div>
      ) : (
        <table style={{ minWidth: 'max-content', borderCollapse: 'collapse', color: 'var(--tx)', fontSize: 12 }}>
          <thead><tr>{headers.map((label) => <th key={label} style={tableHeadStyle}>{label}</th>)}</tr></thead>
          <tbody>
            {tableRows
              ? tableRows.map((line, index) => (
                <tr key={index}>{line.cells.map((cell, cellIndex) => <td key={cellIndex} style={{ ...tableCellStyle, ...(PREVIEW_LINE_STYLE[line.kind] || {}) }}>{previewCellContent(cell)}</td>)}</tr>
              ))
              : rows.map((row, index) => (
                <tr key={row?._id || index}>{headers.map((label) => <td key={label} style={tableCellStyle}>{flatCell(row, label, index)}</td>)}</tr>
              ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PreviewModal({ preview, onClose }) {
  const [downloading, setDownloading] = useState('');
  const download = async (format) => {
    setDownloading(format);
    try {
      await downloadVehicleAutoEmailReport(preview.reportId, format);
    } catch {
      toast.error('Failed to download the vehicle report.');
    } finally {
      setDownloading('');
    }
  };
  const sections = Array.isArray(preview?.sections) && preview.sections.length ? preview.sections : [preview];
  const totalRows = preview?.rowCount ?? sections.reduce((sum, section) => sum + (section?.rowCount ?? section?.rows?.length ?? 0), 0);
  const boxPacking = sections.some((section) => isBoxPackingPreview(section, Array.isArray(section?.rows) ? section.rows : []));
  return (
    <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: 'rgba(2,6,23,.68)' }}>
      <div style={{ width: 'min(100%, 1200px)', maxHeight: 'min(820px, calc(100vh - 32px))', display: 'flex', flexDirection: 'column', background: 'var(--bg1solid)', border: '1px solid var(--bd2)', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px', borderBottom: '1px solid var(--bd)' }}>
          <div>
            <div style={{ fontFamily: 'var(--disp)', fontSize: 16, fontWeight: 700, color: 'var(--tx)' }}>{boxPacking ? 'Box Packing Alert Logs' : preview?.label || 'Preview'}</div>
            {preview?.locationNames?.length > 0 && <div style={{ marginTop: 3, color: 'var(--tx2)', fontSize: 12 }}>Locations: {preview.locationNames.join(', ')}</div>}
            <div style={{ marginTop: 3, color: 'var(--tx3)', fontSize: 11.5 }}>{boxPacking ? 'Packing alerts and confirmation evidence' : `${preview?.timezone || sections[0]?.timezone || 'Timezone not set'} - ${totalRows} report record${totalRows === 1 ? '' : 's'}`}</div>
          </div>
          {(IS_ALLWAVE || IS_RAPIDCONNECTX) && <div className="ml-auto"><img src={reportLogoOnDark} alt={REPORT_BRAND_NAME} className="block h-10 w-auto max-w-48 rounded bg-[#123475] px-2 object-contain" /></div>}
          <button type="button" onClick={onClose} aria-label="Close preview" style={{ width: 30, height: 30, display: 'grid', placeItems: 'center', border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer' }}><X size={16} /></button>
        </div>
        <div style={{ overflow: 'auto', padding: 16, display: 'grid', gap: 24 }}>
          {preview?.contentType === 'vehicles' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries({ xlsx: 'Excel', csv: 'CSV', pdf: 'PDF' }).map(([format, label]) => (
                <button key={format} type="button" style={reportActionStyle} disabled={Boolean(downloading)} onClick={() => download(format)}>
                  {downloading === format ? 'Preparing?' : 'Download ' + label}
                </button>
              ))}
            </div>
          )}
          {sections.map((section, index) => <PreviewSection key={section?.contentType || index} section={section} />)}
        </div>
      </div>
    </div>
  );
}

function SendHistoryModal({ report, onClose }) {
  const entries = Array.isArray(report.history) ? report.history : [];
  const timezone = report.timezone && moment.tz.zone(report.timezone) ? report.timezone : null;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Send history for ${report.title}`} style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: 'rgba(2,6,23,.68)' }}>
      <div style={{ width: 'min(100%, 720px)', maxHeight: 'min(820px, calc(100vh - 32px))', display: 'flex', flexDirection: 'column', background: 'var(--bg1solid)', border: '1px solid var(--bd2)', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px', borderBottom: '1px solid var(--bd)' }}>
          <div>
            <div style={{ fontFamily: 'var(--disp)', fontSize: 16, fontWeight: 700, color: 'var(--tx)' }}>Send History · {report.title}</div>
            <div style={{ marginTop: 3, color: 'var(--tx3)', fontSize: 11.5 }}>Recent successful send records · {timezone || 'UTC'} · Inbox delivery is not confirmed</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close send history" style={{ width: 30, height: 30, flexShrink: 0, display: 'grid', placeItems: 'center', border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer' }}><X size={16} /></button>
        </div>
        <div style={{ overflowY: 'auto', padding: 16 }}>
          {entries.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--tx3)', fontSize: 12.5 }}>No successful sends recorded.</div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {entries.map((entry, index) => {
                const sentAt = moment(entry.sentAt);
                const sentAtLabel = sentAt.isValid() ? timezone ? sentAt.tz(timezone).format('D MMM YYYY, hh:mm:ss A') : sentAt.utc().format('D MMM YYYY, hh:mm:ss A [UTC]') : 'Time unavailable';
                const recipients = Array.isArray(entry.recipients) ? entry.recipients.join(', ') : '';
                const files = Array.isArray(entry.files) ? entry.files.map((file) => file.format).filter(Boolean).join(', ') : '';
                return (
                  <div key={entry._id || `${entry.sentAt || 'send'}-${index}`} style={{ padding: '12px 14px', border: '1px solid var(--bd)', borderRadius: 9, background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 11.5, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}><strong style={{ color: 'var(--ok)' }}>Sent</strong><strong style={{ color: 'var(--tx)' }}>{sentAtLabel}</strong></div>
                    <div>Period: {entry.period || 'Not recorded'}</div>
                    <div>Recipients: {recipients || 'Not recorded'}</div>
                    <div>Records: {Number.isFinite(entry.rowCount) ? entry.rowCount : 'Not recorded'}</div>
                    {files && <div>Files: {files}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AutoEmailReports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editingReport, setEditingReport] = useState(null);
  const [editingBasePayload, setEditingBasePayload] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [timezoneValue, setTimezoneValue] = useState('');
  const [savingTimezone, setSavingTimezone] = useState(false);
  const [preview, setPreview] = useState(null);
  const [historyTarget, setHistoryTarget] = useState(null);
  const [busyActionId, setBusyActionId] = useState('');

  const { permissions, loading: permissionsLoading } = usePermissions();
  const canViewReports = permissions?.autoEmailReports?.view === true;
  const canCreateReports = permissions?.autoEmailReports?.create === true;
  const canEditReports = permissions?.autoEmailReports?.edit === true;
  const canDeleteReports = permissions?.autoEmailReports?.delete === true;

  const reportsApi = useApi(() => getAutoEmailReports({ page, limit: PAGE_SIZE, search }), [page, search], { enabled: canViewReports, pollMs: 60000, pollSilent: true });
  const recipientsApi = useApi(() => getRecipients({ alertType: 'email', filterByStatus: 'verified', skip: 0, limit: 100 }), [], { enabled: canViewReports });
  const timezoneApi = useApi(() => fetchTimezone(), [], { enabled: canViewReports });
  const timezonesApi = useApi(() => getTimezones('asia'), [], { enabled: canViewReports && !timezoneApi.data });
  const audienceApi = useApi(() => getAttendanceAudienceOptions({ search: '' }), [formOpen], { enabled: formOpen && (canCreateReports || canEditReports) });
  const incidentTypesApi = useApi(() => fetchDetectionTypes({ limit: 100 }), [formOpen], { enabled: formOpen && (canCreateReports || canEditReports) });

  const reports = reportsApi.data?.reports || [];
  const total = reportsApi.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const recipients = recipientsApi.data?.recipients || [];
  const employees = audienceApi.data?.employees || [];
  const departments = audienceApi.data?.departments || [];
  const shifts = audienceApi.data?.shifts || [];
  const cameras = audienceApi.data?.cameras || [];
  const incidentTypes = Array.isArray(incidentTypesApi.data) ? incidentTypesApi.data : [];
  const adminTimezone = timezoneApi.data || '';
  const timezones = Array.isArray(timezonesApi.data) ? timezonesApi.data : [];

  useEffect(() => {
    if (searchParams.get('preset') !== 'box-packing' || !canCreateReports || formOpen) return;
    setEditingReport(null);
    setEditingBasePayload(null);
    setForm({ ...emptyForm(), title: 'Box Packing Alert Report', contentTypes: ['incidents'], incidentTypes: ['boxPackingDetection'], pdf: true, xlsx: true });
    setTimezoneValue('');
    setFormOpen(true);
    setSearchParams({}, { replace: true });
  }, [canCreateReports, formOpen, searchParams, setSearchParams]);

  const tableRows = useMemo(() => reports.map((report) => {
    const contentTypes = reportContentTypes(report);
    const contentLabels = [
      contentTypes.includes('attendance') && 'Attendance',
      contentTypes.includes('vehicles') && 'Vehicle Check-In/Check-Out',
      contentTypes.includes('incidents') && `Incidents (${report.incidentTypes?.length || 0}) · ${report.pdfLayout === 'grid' ? 'Grid' : 'List'}`,
    ].filter(Boolean);
    return {
      ...report,
      frequencyLabel: frequencyLabel(report.schedule, report.timezone || adminTimezone),
      recipientsLabel: recipientsLabel(report.recipients),
      contentLabel: `${contentLabels.join(' + ')} · ${formatsLabel(report.formats)}`,
      sendStatus: scheduledSendStatus(report),
    };
  }), [reports, adminTimezone]);

  if (permissionsLoading) return <PageLoader />;
  if (!canViewReports) return <AccessDenied message="You don't have permission to view Auto Email Reports." />;

  const openCreate = () => {
    if (!canCreateReports) return;
    setEditingReport(null);
    setEditingBasePayload(null);
    setForm(emptyForm());
    setTimezoneValue('');
    setFormOpen(true);
  };

  const openEdit = async (report) => {
    if (!canEditReports) return;
    setBusyActionId(`edit:${report._id}`);
    try {
      const detail = await getAutoEmailReport(report._id);
      const hydratedReport = detail?.report || detail;
      const nextForm = formFromReport(hydratedReport);
      setEditingReport(hydratedReport);
      setEditingBasePayload(buildPayload(nextForm));
      setForm(nextForm);
      setTimezoneValue('');
      setFormOpen(true);
    } catch (error) {
      toast.error(errorMessage(error, 'Failed to load report details.'));
    } finally {
      setBusyActionId('');
    }
  };

  const saveTimezone = async () => {
    if (!canCreateReports && !canEditReports) return;
    if (!timezoneValue) return;
    setSavingTimezone(true);
    try {
      await updateTimezone(timezoneValue);
      await timezoneApi.refetch();
      toast.success('Timezone saved.');
    } catch (error) {
      toast.error(errorMessage(error, 'Failed to save timezone.'));
    } finally {
      setSavingTimezone(false);
    }
  };

  const saveReport = async (payload) => {
    if (editingReport?._id ? !canEditReports : !canCreateReports) return;
    if (!adminTimezone) {
      toast.error('Timezone setup required.');
      return;
    }
    setSaving(true);
    const progressToastId = payload.sendTestMail && preparesIncidentGridPdf(payload)
      ? toast.loading('Preparing grid PDF...')
      : null;
    try {
      let result;
      if (editingReport?._id) {
        const changes = diffPayload(editingBasePayload, payload);
        if (!Object.keys(changes).length) {
          toast.info('No report changes to save.');
          setSaving(false);
          return;
        }
        result = await updateAutoEmailReport(editingReport._id, changes);
      } else {
        result = await createAutoEmailReport(payload);
      }
      if (result?.data?.testMailError) {
        toast.warning(result.message, progressToastId ? { id: progressToastId } : undefined);
      } else {
        toast.success(result?.message, progressToastId ? { id: progressToastId } : undefined);
      }
      setFormOpen(false);
      await reportsApi.refetch();
    } catch (error) {
      toast.error(
        errorMessage(error, 'Failed to save auto email report.'),
        progressToastId ? { id: progressToastId } : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  const deleteReport = async () => {
    if (!canDeleteReports) return;
    if (!deleteTarget?._id) return;
    setDeleting(true);
    try {
      await deleteAutoEmailReport(deleteTarget._id);
      toast.success('Auto email report deleted.');
      setDeleteTarget(null);
      if (reports.length === 1 && page > 1) setPage((current) => current - 1);
      else await reportsApi.refetch();
    } catch (error) {
      toast.error(errorMessage(error, 'Failed to delete auto email report.'));
    } finally {
      setDeleting(false);
    }
  };

  const toggleReport = async (report) => {
    if (!canEditReports) return;
    setBusyActionId(`toggle:${report._id}`);
    try {
      await updateAutoEmailReport(report._id, { enabled: !report.enabled });
      toast.success(report.enabled ? 'Report paused.' : 'Report enabled.');
      await reportsApi.refetch({ silent: true });
    } catch (error) {
      toast.error(errorMessage(error, 'Failed to update report status.'));
    } finally {
      setBusyActionId('');
    }
  };

  const sendNow = async (report) => {
    if (!canEditReports) return;
    setBusyActionId(`send:${report._id}`);
    const progressToastId = preparesIncidentGridPdf(report)
      ? toast.loading('Preparing grid PDF...')
      : null;
    try {
      await sendAutoEmailReportNow(report._id);
      toast.success('Test mail sent.', progressToastId ? { id: progressToastId } : undefined);
      await reportsApi.refetch({ silent: true });
    } catch (error) {
      toast.error(
        errorMessage(error, 'Failed to send test mail.'),
        progressToastId ? { id: progressToastId } : undefined,
      );
    } finally {
      setBusyActionId('');
    }
  };

  const previewReport = async (report) => {
    if (!canViewReports) return;
    setBusyActionId(`preview:${report._id}`);
    try {
      const data = await previewAutoEmailReport(report._id);
      setPreview({ ...(data?.preview || data), reportId: report._id });
    } catch (error) {
      toast.error(errorMessage(error, 'Failed to load preview.'));
    } finally {
      setBusyActionId('');
    }
  };

  const historyReport = historyTarget && (reports.find((report) => report._id === historyTarget._id) || historyTarget);

  return (
    <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      <div className="vq-auto-report-toolbar" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {canCreateReports && (
          <button type="button" data-tour="reports-create" className="vq-primary-gradient" onClick={openCreate} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 36, padding: '0 15px', border: 0, borderRadius: 9, background: 'linear-gradient(135deg,var(--blue),var(--violet))', color: '#fff', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, boxShadow: '0 8px 18px rgba(59,130,246,.22)' }}>
            <Plus size={15} /> Create New Report
          </button>
        )}
        <div style={{ flex: 1 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, width: 'min(100%, 330px)', height: 36, padding: '0 11px', border: '1px solid var(--bd)', borderRadius: 9, background: 'var(--bg2)' }}>
          <Search size={14} style={{ color: 'var(--tx3)', flexShrink: 0 }} />
          <input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder="Search by title or recipients..." style={{ width: '100%', border: 0, outline: 0, background: 'transparent', color: 'var(--tx)', fontSize: 12.5 }} />
        </div>
      </div>

      <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 13, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px', borderBottom: '1px solid var(--bd)' }}>
          <div><div style={{ fontFamily: 'var(--disp)', fontSize: 15, fontWeight: 700, color: 'var(--tx)' }}>Auto Email Reports</div><div style={{ marginTop: 3, fontSize: 11, color: 'var(--tx3)' }}>Attendance and incident reports delivered on a schedule.</div></div>
          <span style={{ fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--tx3)' }}>{total} report{total === 1 ? '' : 's'}</span>
        </div>

        <div className="vq-auto-report-table-scroll" style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 1080 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1.3fr .9fr 1.1fr 90px 180px', gap: 12, alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid var(--bd)', fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.07em', color: 'var(--tx3)' }}>
              <span>TITLE</span><span>FREQUENCY</span><span>RECIPIENTS</span><span>CONTENT</span><span title="Latest scheduled send result; test mails are separate">SEND STATUS</span><span>HISTORY</span><span>ACTION</span>
            </div>
            {reportsApi.loading ? <div style={{ padding: 38, textAlign: 'center', color: 'var(--tx3)', fontSize: 12.5 }}>Loading reports...</div> : reportsApi.error ? <div style={{ padding: 38, textAlign: 'center', color: 'var(--crit)', fontSize: 12.5 }}>Failed to load reports. <button type="button" onClick={reportsApi.refetch} style={{ border: 0, background: 'transparent', color: 'var(--blue)', cursor: 'pointer', fontWeight: 700 }}>Retry</button></div> : tableRows.length === 0 ? <div style={{ padding: 44, textAlign: 'center', color: 'var(--tx3)', fontSize: 12.5 }}>No auto email reports found.</div> : tableRows.map((report) => (
              <div key={report._id} style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1.3fr .9fr 1.1fr 90px 180px', gap: 12, alignItems: 'center', minHeight: 64, padding: '10px 16px', borderBottom: '1px solid var(--bd)', color: 'var(--tx)', fontSize: 12.5 }}>
                <div style={{ minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}><span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={report.title}>{report.title}</span><span style={{ flexShrink: 0, padding: '2px 7px', borderRadius: 999, background: report.enabled ? 'rgba(34,197,94,.12)' : 'rgba(148,163,184,.16)', color: report.enabled ? 'var(--ok)' : 'var(--tx3)', fontSize: 10, fontWeight: 700 }}>{report.enabled ? 'Enabled' : 'Paused'}</span></div><div style={{ marginTop: 3, fontSize: 10.5, color: 'var(--tx3)' }}>{report.timezone || adminTimezone || 'Timezone not set'}</div></div>
                <span style={{ color: 'var(--tx2)' }}>{report.frequencyLabel}</span>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--tx2)' }} title={Array.isArray(report.recipients) ? report.recipients.join(', ') : ''}>{report.recipientsLabel}</span>
                <span style={{ color: 'var(--tx2)' }} title={includesContent(report, 'incidents') ? (report.incidentTypes || []).join(', ') : ''}>{report.contentLabel}</span>
                <div style={{ minWidth: 0 }} title={report.sendStatus.detail}>
                  <strong style={{ color: report.sendStatus.color, fontSize: 11.5 }}>{report.sendStatus.label}</strong>
                  <div style={{ color: 'var(--tx3)', fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{report.sendStatus.detail}</div>
                </div>
                <button type="button" onClick={() => setHistoryTarget(report)} aria-label={`View send history for ${report.title}`} style={{ justifySelf: 'start', border: '1px solid var(--bd)', borderRadius: 7, background: 'var(--bg2)', color: 'var(--blue)', padding: '5px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>View ({Array.isArray(report.history) ? report.history.length : 0})</button>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <IconButton data-tour="reports-preview" title="Preview" busy={busyActionId === `preview:${report._id}`} onClick={() => previewReport(report)}><Eye size={14} /></IconButton>
                  {canEditReports && (
                    <>
                      <IconButton data-tour="reports-send" title="Send test mail" busy={busyActionId === `send:${report._id}`} onClick={() => sendNow(report)}><Send size={14} /></IconButton>
                      <IconButton data-tour="reports-toggle" title={report.enabled ? 'Pause report' : 'Enable report'} busy={busyActionId === `toggle:${report._id}`} onClick={() => toggleReport(report)}>{report.enabled ? <PauseCircle size={14} /> : <PlayCircle size={14} />}</IconButton>
                      <IconButton data-tour="reports-edit" title="Edit report" busy={busyActionId === `edit:${report._id}`} onClick={() => openEdit(report)}><Edit3 size={14} /></IconButton>
                    </>
                  )}
                  {canDeleteReports && (
                    <button type="button" data-tour="reports-delete" onClick={() => setDeleteTarget(report)} title="Delete report" aria-label={`Delete ${report.title}`} style={{ ...iconButtonStyle, border: '1px solid rgba(255,77,77,.25)', background: 'rgba(255,77,77,.08)', color: 'var(--crit)', cursor: 'pointer' }}><Trash2 size={14} /></button>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '12px 16px', color: 'var(--tx3)', fontSize: 11.5 }}>
          <span>{total ? `Showing ${(page - 1) * PAGE_SIZE + 1} to ${Math.min(page * PAGE_SIZE, total)} of ${total}` : 'Showing 0 to 0 of 0'}</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button type="button" disabled={page === 1} onClick={() => setPage(1)} title="First page" style={{ ...paginationButton, opacity: page === 1 ? .45 : 1 }}>{'<<'}</button>
            <button type="button" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))} title="Previous page" style={{ ...paginationButton, opacity: page === 1 ? .45 : 1 }}>{'<'}</button>
            <span style={{ minWidth: 76, textAlign: 'center', fontFamily: 'var(--mono)', fontSize: 10.5 }}>Page {page} of {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((current) => Math.min(pages, current + 1))} title="Next page" style={{ ...paginationButton, opacity: page >= pages ? .45 : 1 }}>{'>'}</button>
            <button type="button" disabled={page >= pages} onClick={() => setPage(pages)} title="Last page" style={{ ...paginationButton, opacity: page >= pages ? .45 : 1 }}>{'>>'}</button>
          </div>
        </div>
      </div>

      {formOpen && (
        <ReportFormModal
          form={form}
          setForm={setForm}
          report={editingReport}
          onClose={() => setFormOpen(false)}
          onSave={saveReport}
          saving={saving}
          recipients={recipients}
          employees={employees}
          departments={departments}
          shifts={shifts}
          cameras={cameras}
          attendanceColumns={audienceApi.data?.attendanceColumns || []}
          breakColumns={audienceApi.data?.breakColumns || []}
          vehicleColumns={audienceApi.data?.vehicleColumns || []}
          vehicleLocations={audienceApi.data?.vehicleLocations || []}
          nvrs={audienceApi.data?.nvrs || []}
          incidentTypes={incidentTypes}
          adminTimezone={adminTimezone}
          timezoneValue={timezoneValue}
          setTimezoneValue={setTimezoneValue}
          timezones={timezones}
          onSaveTimezone={saveTimezone}
          savingTimezone={savingTimezone}
        />
      )}
      {preview && <PreviewModal preview={preview} onClose={() => setPreview(null)} />}
      {historyReport && <SendHistoryModal report={historyReport} onClose={() => setHistoryTarget(null)} />}
      {canDeleteReports && (
        <ConfirmationModal open={!!deleteTarget} title="Delete Auto Email Report" message={<>Delete <strong>{deleteTarget?.title}</strong>? This action cannot be undone.</>} confirmLabel="Delete" onClose={() => setDeleteTarget(null)} onConfirm={deleteReport} loading={deleting} />
      )}
    </div>
  );
}

function IconButton({ children, title, onClick, busy, ...props }) {
  return (
    <button type="button" {...props} disabled={busy} onClick={onClick} title={title} aria-label={title} style={{ ...iconButtonStyle, opacity: busy ? .55 : 1, cursor: busy ? 'wait' : 'pointer' }}>
      {children}
    </button>
  );
}

const inputStyle = {
  width: '100%',
  height: 38,
  padding: '0 11px',
  border: '1px solid var(--bd)',
  borderRadius: 8,
  background: 'var(--bg2)',
  color: 'var(--tx)',
  outline: 'none',
  fontSize: 12.5,
};

const checkboxRowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minHeight: 38,
  padding: '0 11px',
  border: '1px solid var(--bd)',
  borderRadius: 8,
  background: 'var(--bg2)',
  color: 'var(--tx2)',
  cursor: 'pointer',
  fontSize: 12.5,
  fontWeight: 600,
};

const iconButtonStyle = {
  width: 28,
  height: 28,
  display: 'grid',
  placeItems: 'center',
  border: '1px solid var(--bd)',
  borderRadius: 7,
  background: 'var(--bg2)',
  color: 'var(--blue)',
};

const paginationButton = {
  width: 28,
  height: 28,
  border: '1px solid var(--bd)',
  borderRadius: 7,
  background: 'var(--bg2)',
  color: 'var(--tx2)',
  cursor: 'pointer',
  fontSize: 12,
  lineHeight: 1,
};

const tableHeadStyle = {
  padding: 9,
  border: '1px solid var(--bd)',
  background: 'var(--bg2)',
  color: 'var(--tx2)',
  textAlign: 'left',
  fontWeight: 700,
  whiteSpace: 'nowrap',
  position: 'sticky',
  top: 0,
};

const tableCellStyle = {
  padding: 9,
  border: '1px solid var(--bd)',
  color: 'var(--tx2)',
  whiteSpace: 'nowrap',
};
