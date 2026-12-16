import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { useLogsConfig } from '../../../context/LogsConfigContext';
import moment from 'moment-timezone';
import { useTimezone } from '@/context/TimezoneContext';
import { Search, X, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ArrowUpDown, ArrowUp, ArrowDown, SlidersHorizontal, Maximize2, Minimize2, Flag, Trash2, Check, Clock, Car, Building2, CalendarClock, Hash, Server, Video, Minus, Plus, RotateCcw, LayoutGrid, List, FileText, FileSpreadsheet, Loader2, ImageOff, PlayCircle, ShieldCheck, EyeOff, ScanFace } from 'lucide-react';
import { toast } from 'sonner';
import { AsyncBoundary } from '../../../components/States';
import DraggableZoomControls from '../../../components/DraggableZoomControls';
import SharedMultiSelect from '../../../components/MultiSelect';
import { fmt } from '../../../components/DateRangePicker';
import PresetDateRangePicker from '../../../components/PresetDateRangePicker';
import {
  generateHourOptions,
  generateMinuteOptions,
  generatePeriodOptions,
  parseTime,
  formatTime,
} from '../../../pages/AttendanceLogs/components/timeUtils';
import IncidentCard, { apiMarkResolved, apiReport, formatDoorStatus, ReportModal, VehicleTagStrip } from './IncidentCard';
import IncidentZoneDetails from './IncidentZoneDetails';
import IncidentSummary from './IncidentSummary';
import IncidentReportMessage from './IncidentReportMessage';
import IncidentPreviewModal from './IncidentPreviewModal';
import LateArrivalDetails, { IN_TIME_LABEL, lateArrivalDescription } from './LateArrivalDetails';
import { packingIncidentDetails } from '../../../helpers/packingIncidentDetails.js';
import TagUserModal, { UntagUserModal } from '../../../components/TagUserModal';
import TagStatusFilter from '../../../components/TagStatusFilter';
import StockModeFilter from '../../../components/StockModeFilter';
import CashZoneRoleSelect from '../../../components/CashZoneRoleSelect';
import { CASH_MOVEMENT_INCIDENT, CASH_ZONE_ROLE_LABELS } from '../../../helpers/cashMovement';
import TaggedUserDetailsModal from '../../../components/TaggedUserDetailsModal';
import { formatPlate, PLATE_BEARING_TYPES } from '../../../helpers/vehicleTagging';
import RefreshControl from '../../../components/RefreshControl';
import DeleteConfirmation from '../../../components/DeleteConfirmation';
import { useApi } from '../../../hooks/useApi';
import { num, detectionLabel, shortDateTime, mediaUrl } from '../../../lib/format';
import { fetchIncidents, fetchIncidentById, fetchIncidentStats, fetchDetectionTypes, recentIncidentDateRange, deleteIncidents, bulkResolveIncidents } from '../../../helpers/incidents';
import { getLocations, getChannels } from '../../../helpers/monitoring';
import { getNvrs } from '../../../helpers/configure';
import axios from 'axios';
import getAccessToken from '../../../utils/getAccessToken';
import { exportIncidentCenter } from './incidentCenterExport';
import { doorDurationLabel } from '../../../pages/IncidentLogs/doorIncident';
import { machineOpsRuntimeText } from '../../../helpers/machineOpsDetection';

const PAGE_SIZE_OPTIONS = [12, 20, 60, 100];
const STOCK_INCIDENT_TYPE = 'loadingUnloadingStockCountingDetection';
const DOOR_ACCESS_FILTER = 'doorAccess';
const DOOR_ACCESS_MODES = [
  { value: 'all', label: 'All' },
  { value: 'authorizedAccess', label: 'Authorized Access' },
  { value: 'doorAccessUnauthorized', label: 'Unauthorized Access' },
];
// Person Movement groups incidents by tracking mode, like Door Access. Each mode maps to the incident
// types it raises: "without face auth" raises Potential Theft, and Person Intelligence visits are
// mirrored in as records by the server. Face-auth movement only records visits in Movement History.
const PERSON_MOVEMENT_FILTER = 'personMovement';
const PERSON_INTELLIGENCE_INCIDENT = 'personTrackingIntelligenceSettings';
const NO_MOVEMENT_INCIDENTS = 'personMovementNoIncidents'; // matches no incident, so the list is empty
const PERSON_MOVEMENT_MODES = [
  { value: 'all', label: 'All', incidentTypes: ['potentialTheft', PERSON_INTELLIGENCE_INCIDENT] },
  { value: 'faceAuth', label: 'With face auth', Icon: ShieldCheck, incidentTypes: [] },
  { value: 'noFaceAuth', label: 'Without face auth', Icon: EyeOff, incidentTypes: ['potentialTheft'] },
  { value: 'intelligence', label: 'Person Intelligence', Icon: ScanFace, incidentTypes: [PERSON_INTELLIGENCE_INCIDENT] },
];
const PERSON_MOVEMENT_INCIDENT_TYPES = ['potentialTheft', PERSON_INTELLIGENCE_INCIDENT];
const INCIDENT_LIST_DETAILS = {
  [CASH_MOVEMENT_INCIDENT]: [
    { field: 'zone', label: 'Zone Name', width: 145 },
    { field: 'zoneRole', label: 'Zone Role', width: 130 },
  ],
  lateArrival: [
    { field: 'departmentName', label: 'Department', width: 130 },
    { field: 'shiftName', label: 'Shift Name', width: 130 },
  ],
  emotionDetection: [
    { field: 'emotionGroup', label: 'Emotion Group', width: 140 },
    { field: 'emotion', label: 'Emotion', width: 120 },
  ],
  doorDetection: [
    { field: 'zone', label: 'Door Name', width: 140 },
    { field: 'presenceSec', label: 'Duration', width: 170 },
    { field: 'done', label: 'Door Status', width: 120 },
  ],
  deskSolarShoulderDetection: [
    { field: 'zone', label: 'Zone', width: 140 },
    { field: 'presenceSec', label: 'Presence (s)', width: 110 },
    { field: 'done', label: 'Done', width: 70 },
  ],
  boxPackingDetection: [
    { field: 'completedBy', label: 'Completed by', width: 120 },
    { field: 'startTime', label: 'Start time', width: 105 },
    { field: 'endTime', label: 'End time', width: 105 },
    { field: 'packingTime', label: 'Time to complete', width: 120 },
  ],
  hygieneSanitationFoodSafetyDetection: [
    { field: 'issueCount', label: 'Issues Detected', width: 120 },
    { field: 'violation', label: 'Hygiene Violations', width: 310 },
    { field: 'zone', label: 'Zone Name', width: 140 },
  ],
  lightingVisibilitySiteConditionsDetection: [
    { field: 'issueCount', label: 'Issues Detected', width: 120 },
    { field: 'violation', label: 'Lighting Violations', width: 310 },
    { field: 'zone', label: 'Zone Name', width: 140 },
  ],
  personPostureDetection: [
    { field: 'posture', label: 'Posture', width: 120 },
  ],
  // Sitting-on-can incidents expose both zone and detected people count in list view.
  personSittingOnCan: [
    { field: 'zone', label: 'Zone Name', width: 140 },
    { field: 'count', label: 'People Detected', width: 130 },
  ],
  cansStackDetection: [
    { field: 'observedLayers', label: 'Observed Layers', width: 140 },
  ],
};
const LATE_ARRIVAL_LIST_FIELDS = new Set(INCIDENT_LIST_DETAILS.lateArrival.map(({ field }) => field));
const incidentListColumnValue = (item, field) => {
  if (!item) return undefined;
  if (LATE_ARRIVAL_LIST_FIELDS.has(field)) return item.incidentType === 'lateArrival' ? item[field] : undefined;
  if (field === 'zone') return item.zoneName || item.zone;
  if (field === 'presenceSec') return item.durationSec;
  if (field === 'done') return formatDoorStatus(item);
  if (field === 'zoneRole') return CASH_ZONE_ROLE_LABELS[item.zoneRole];
  if (field === 'issueCount') {
    if (Number.isInteger(item.violationCount) && item.violationCount >= 0) return item.violationCount;
    return Array.isArray(item.violations) && item.violations.length ? item.violations.length : undefined;
  }
  if (field === 'violation') {
    if (Array.isArray(item.violations) && item.violations.length) return item.violations;
    if (Array.isArray(item.selectedCategories) && item.selectedCategories.length) return item.selectedCategories;
    return item.description;
  }
  if (field === 'completedBy' || field === 'startTime' || field === 'endTime' || field === 'packingTime') {
    return packingIncidentDetails(item)?.[field];
  }
  return item[field];
};
const hasIncidentListValue = (value) => {
  if (Array.isArray(value)) return value.length > 0;
  if (value === null || value === undefined) return false;
  return String(value).trim() !== '' && String(value).trim() !== '--';
};
const incidentListDetailsFor = (types, items = null) => {
  const columns = new Map();
  types.forEach((type) => {
    const details = INCIDENT_LIST_DETAILS[type]
      || (PLATE_BEARING_TYPES.includes(type) ? [{ field: 'vehicleNumber', label: 'Vehicle Number', width: 140 }] : []);
    details.forEach(({ field, label, width }) => {
      const current = columns.get(field);
      if (current) {
        if (!current.labels.includes(label)) current.labels.push(label);
        current.width = Math.max(current.width, width);
      } else {
        columns.set(field, { field, labels: [label], width });
      }
    });
  });
  const details = [...columns.values()].map(({ field, labels, width }) => ({
    field,
    label: field === 'violation' && labels.length > 1 ? 'Hygiene Violations / Lighting Violations' : labels.join(' / '),
    width: labels.length > 1 ? Math.max(width, 190) : width,
  }));
  if (!items?.length) return details;
  const hasLateArrivals = items.some((item) => item.incidentType === 'lateArrival');
  return details.filter(({ field }) => (
    (hasLateArrivals && LATE_ARRIVAL_LIST_FIELDS.has(field))
    || items.some((item) => hasIncidentListValue(incidentListColumnValue(item, field)))
  ));
};
const incidentListColumns = (details, showDescription = true) => [
  '34px', '94px', 'minmax(190px,1.5fr)', ...(showDescription ? ['minmax(220px,1.35fr)'] : []), 'minmax(150px,1fr)',
  ...details.map(({ width }) => `${width}px`),
  '90px', '100px', '135px', '90px', '160px',
].join(' ');
const incidentListMinWidth = (details, showDescription = true) => (
  1390 - (showDescription ? 0 : 220) + details.reduce((total, { width }) => total + width + 12, 0)
);
const DELETE_BATCH_SIZE = 250;

const formatDoorDuration = (seconds) => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '--';
  const totalMinutes = Math.floor(value / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours) parts.push(`${hours} hr${hours === 1 ? '' : 's'}`);
  if (minutes) parts.push(`${minutes} min${minutes === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' ') : `${Math.floor(value)} sec${Math.floor(value) === 1 ? '' : 's'}`;
};

const SEVERITIES = [
  { key: 'high',     label: 'High'   },
  { key: 'moderate', label: 'Medium' },
  { key: 'low',      label: 'Low'    },
];

const STATUSES = [
  { key: 'resolved',     label: 'Resolved' },
  { key: 'reported',     label: 'Reported' },
];
const ALL_INCIDENT_STATUSES = ['new', 'resolved', 'reported'];

const chip = (active, color = 'var(--blue)') => ({
  fontSize: 12, fontWeight: 500,
  padding: '5px 14px', borderRadius: 7, cursor: 'pointer',
  background: active ? color : 'var(--bg2)',
  color: active ? '#fff' : 'var(--tx2)',
  border: `1px solid ${active ? color : 'var(--bd2)'}`,
  transition: 'all .15s',
  userSelect: 'none',
});

const filterInput = {
  height: 36,
  padding: '0 12px',
  borderRadius: 8,
  background: 'var(--bg2)',
  border: '1px solid var(--bd2)',
  fontSize: 12.5,
  color: 'var(--tx)',
  outline: 'none',
  cursor: 'pointer',
};

/* ── Multi-select dropdown ─────────────────────────────────────────────────── */
function MultiSelect({ options, selected, onChange, placeholder = 'Select' }) {
  const [open, setOpen]     = useState(false);
  const [search, setSearch] = useState('');
  const ref                 = useRef(null);

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = useMemo(() =>
    options.filter((o) => o.label.toLowerCase().includes(search.toLowerCase())),
    [options, search]
  );

  const toggle = (val) => {
    const next = new Set(selected);
    next.has(val) ? next.delete(val) : next.add(val);
    onChange(next);
  };

  const selectAll = () => onChange(new Set(options.map((o) => o.value)));
  const clearAll  = () => onChange(new Set());

  const label = selected.size === 0
    ? placeholder
    : selected.size === 1
      ? options.find((option) => selected.has(option.value))?.label || detectionLabel([...selected][0])
      : `${selected.size} selected`;

  return (
    <div ref={ref} className="vq-inc-detection-control" style={{ position: 'relative', userSelect: 'none' }}>
      <div
        onClick={() => setOpen((o) => !o)}
        style={{
          ...filterInput,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          minWidth: 180, gap: 8, paddingRight: 10,
          border: open ? '1px solid var(--blue)' : '1px solid var(--bd2)',
          boxShadow: open ? '0 0 0 3px rgba(59,130,246,.15)' : 'none',
        }}
      >
        <span style={{ fontSize: 12.5, color: selected.size ? 'var(--tx)' : 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {label}
        </span>
        {open ? <ChevronUp size={14} style={{ color: 'var(--blue)', flexShrink: 0 }} />
               : <ChevronDown size={14} style={{ color: 'var(--tx3)', flexShrink: 0 }} />}
      </div>

      {open && (
        <div className="vq-inc-multiselect" style={{
          position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 200,
          width: 240, maxWidth: 'min(240px, calc(100vw - 24px))', background: 'var(--bg1solid)',
          border: '1px solid var(--bd)',
          borderRadius: 10,
          boxShadow: '0 8px 24px rgba(0,0,0,.18)',
          overflow: 'hidden',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 14px 6px', borderBottom: '1px solid var(--bd)' }}>
            <button onClick={selectAll} style={{ fontSize: 12, color: 'var(--blue)', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              Select All
            </button>
            <button onClick={clearAll} style={{ fontSize: 12, color: 'var(--crit)', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
              Clear All
            </button>
          </div>

          <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--bd)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'var(--bg2)', borderRadius: 7, padding: '6px 10px', border: '1px solid var(--bd)' }}>
              <Search size={13} style={{ color: 'var(--tx3)', flexShrink: 0 }} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                style={{ border: 0, outline: 'none', background: 'transparent', fontSize: 12, color: 'var(--tx)', width: '100%' }}
              />
            </div>
          </div>

          <div style={{ maxHeight: 220, overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div style={{ padding: '12px 14px', fontSize: 12, color: 'var(--tx3)', textAlign: 'center' }}>No results</div>
            ) : (
              filtered.map((opt) => {
                const checked = selected.has(opt.value);
                return (
                  <div
                    key={opt.value}
                    onClick={() => toggle(opt.value)}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 10,
                      padding: '9px 14px', cursor: 'pointer',
                      background: checked ? 'rgba(59,130,246,.08)' : 'transparent',
                      transition: 'background .1s',
                    }}
                    onMouseEnter={e => { if (!checked) e.currentTarget.style.background = 'rgba(99,102,241,.10)'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = checked ? 'rgba(59,130,246,.08)' : 'transparent'; }}
                  >
                    <div style={{
                      width: 16, height: 16, borderRadius: 4, flexShrink: 0, marginTop: 1,
                      border: `1.5px solid ${checked ? 'var(--blue)' : 'var(--bd2)'}`,
                      background: checked ? 'var(--blue)' : 'var(--bg1solid)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {checked && (
                        <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
                          <path d="M1 3.5L3.5 6L8 1" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </div>
                    <span style={{ fontSize: 12.5, color: 'var(--tx2)', lineHeight: 1.4 }}>{opt.label}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Compact single-value dropdown ─────────────────────────────────────────
   A native <select> can't be restyled cross-browser — its open listbox
   renders every option at full native size (e.g. all 60 minutes), which is
   what made the time picker's dropdowns huge and unscrollable-looking. This
   portals a small, height-capped, scrollable panel instead, positioned off
   the trigger the same way MultiSelect.jsx does (fixed coords from
   getBoundingClientRect, flips upward if it won't fit below). */
function CompactSelect({ value, options, placeholder, onChange, isDisabled }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [hover, setHover] = useState(false);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    const onClick = (e) => {
      if (
        triggerRef.current && !triggerRef.current.contains(e.target) &&
        panelRef.current && !panelRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const panelHeight = panelRef.current?.offsetHeight || 220;
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const openUpward = spaceBelow < panelHeight && spaceAbove > spaceBelow;
      setPos(openUpward
        ? { position: 'fixed', bottom: Math.max(8, window.innerHeight - rect.top + 4), left: rect.left, width: Math.max(rect.width, 64) }
        : { position: 'fixed', top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 64) });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          ...filterInput, width: '100%', minWidth: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4,
          padding: '0 8px',
          border: `1px solid ${hover || open ? 'var(--brand)' : 'var(--bd2)'}`,
        }}
      >
        <span style={{ color: value ? 'var(--tx)' : 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {value || placeholder}
        </span>
        <ChevronDown size={13} style={{ color: 'var(--tx3)', flexShrink: 0 }} />
      </button>

      {open && pos && createPortal(
        <div
          ref={panelRef}
          data-vq-portal-panel
          style={{ ...pos, zIndex: 10030, maxHeight: 220, overflowY: 'auto' }}
          className="rounded-[10px] border border-[var(--bd)] bg-[var(--bg1solid)] shadow-lg"
        >
          {options.map((opt) => {
            const disabled = isDisabled?.(opt);
            return (
              <div
                key={opt}
                onClick={() => { if (disabled) return; onChange(opt); setOpen(false); }}
                style={{
                  padding: '7px 12px', fontSize: 12.5,
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  color: disabled ? 'var(--tx3)' : opt === value ? '#fff' : 'var(--tx2)',
                  background: opt === value && !disabled ? 'var(--blue)' : 'transparent',
                  opacity: disabled ? 0.45 : 1,
                }}
                onMouseEnter={(e) => { if (!disabled && opt !== value) e.currentTarget.style.background = 'rgba(99,102,241,.10)'; }}
                onMouseLeave={(e) => { if (!disabled && opt !== value) e.currentTarget.style.background = 'transparent'; }}
              >
                {opt}
              </div>
            );
          })}
        </div>,
        document.fullscreenElement || document.body,
      )}
    </div>
  );
}

/* ── 12-hour time-of-day picker (hour/minute/AM-PM), same value shape as
   Attendance Logs' fromTime/toTime ("HH:MM AM/PM", or '' when unset) ────── */
const timeHourOptions = generateHourOptions();
const timeMinuteOptions = generateMinuteOptions();
const timePeriodOptions = generatePeriodOptions();

/** Minutes-since-midnight for a complete {hour, minute, period} triple, or null if incomplete. */
function minutesOfDay({ hour, minute, period }) {
  if (!hour || !minute || !period) return null;
  let h = parseInt(hour, 10) % 12;
  if (period === 'PM') h += 12;
  return h * 60 + parseInt(minute, 10);
}

function TimeField({ label, value, onChange, bound, boundMode }) {
  // formatTime only returns a non-empty string once hour, minute AND period
  // are all set — picking just the hour would otherwise round-trip through
  // onChange('') immediately, resetting every select back to blank before the
  // other two could ever be picked. Track the three parts locally (as
  // Attendance Logs' LogsFilterPopover does with fromTimeParts/toTimeParts)
  // and only call onChange once the combination is complete.
  const [parts, setParts] = useState(() => parseTime(value));
  useEffect(() => setParts(parseTime(value)), [value]);

  const update = (part, next) => {
    const merged = { ...parts, [part]: next };
    setParts(merged);
    onChange(formatTime(merged.hour, merged.minute, merged.period));
  };

  // Same-day window only: rather than let an out-of-order pick land and then
  // show an error, disable the specific options that would make the
  // COMPLETE value invalid against the other field — computed by simulating
  // each candidate with whichever of the other two parts are already picked.
  // Nothing is disabled until both this field's other parts AND the bound
  // are set, since a partial value can't yet be judged invalid either way.
  const boundMinutes = bound ? minutesOfDay(parseTime(bound)) : null;
  const isDisabledFor = (part) => (optionValue) => {
    if (boundMinutes == null) return false;
    const candidate = { ...parts, [part]: optionValue };
    const candidateMinutes = minutesOfDay(candidate);
    if (candidateMinutes == null) return false;
    return boundMode === 'min' ? candidateMinutes < boundMinutes : candidateMinutes > boundMinutes;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--tx3)' }}>{label}</span>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 74px', gap: 6 }}>
        <CompactSelect value={parts.hour} placeholder="HH" options={timeHourOptions} onChange={(v) => update('hour', v)} isDisabled={isDisabledFor('hour')} />
        <CompactSelect value={parts.minute} placeholder="MM" options={timeMinuteOptions} onChange={(v) => update('minute', v)} isDisabled={isDisabledFor('minute')} />
        <CompactSelect value={parts.period} placeholder="--" options={timePeriodOptions} onChange={(v) => update('period', v)} isDisabled={isDisabledFor('period')} />
      </div>
    </div>
  );
}

/* ── Additional Filters popover (collapsible accordion) ───────────────────── */
async function fetchDepartments() {
  const token = getAccessToken();
  const res = await axios.post(
    `${import.meta.env.VITE_BACKEND}/departments/get`,
    {},
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  const data = res?.data?.body?.data;
  return Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
}

function FiltersPopover({ nvrIds, setNvrIds, channelIds, setChannelIds, deptIds, setDeptIds, locIds, setLocIds, fromTime, setFromTime, toTime, setToTime, timeRangeError, disabled = false }) {
  const [open, setOpen] = useState(false);
  const ref             = useRef(null);
  // Keep an open popover available while a filter change refreshes the results.
  const triggerDisabled = disabled && !open;
  // Collapsed by default so the popover isn't dominated by an empty time
  // picker — auto-expands once (and stays expanded) as soon as either time is
  // set, so an active filter is never hidden behind a collapsed section.
  const [timeExpanded, setTimeExpanded] = useState(false);
  useEffect(() => { if (fromTime || toTime) setTimeExpanded(true); }, [fromTime, toTime]);
  // Inline styles can't express :hover, so the Time Range card's border
  // highlight (matching the hover feedback every other control in this
  // popover already gives) is driven from state via onMouseEnter/Leave.
  const [timeHeaderHover, setTimeHeaderHover] = useState(false);

  const nvrsApi  = useApi(() => getNvrs(0, 100), []);
  const deptsApi = useApi(() => fetchDepartments(), []);
  const locsApi  = useApi(() => getLocations(0, 100), []);

  // Fetched unconditionally — same as CommandCenter/CameraGrid/LiveWallGrid.
  // Gating this on nvrIds.length left the Camera picker showing "No Camera
  // Found" until an NVR was chosen. Passing the whole nvrIds array (csv() in
  // monitoring.js joins it) narrows by every selected NVR, not just the first.
  const camsApi = useApi(() => getChannels({ nvrId: nvrIds, limit: 200 }), [nvrIds.join(',')]);
  const cameras = camsApi.data ?? [];

  useEffect(() => {
    // The NVR/Camera/Department/Location pickers below are SharedMultiSelect,
    // which portals its open panel to document.body (so it isn't clipped by
    // this popover's own bounds) — that panel lives outside `ref`'s subtree,
    // so a plain containment check treats every checkbox click as "outside"
    // and closes this popover before the selection registers. Recognize any
    // portaled panel (tagged with data-vq-portal-panel) as still "inside".
    const h = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (e.target.closest?.('[data-vq-portal-panel]')) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const nvrs  = nvrsApi.data?.nvrs  ?? [];
  const depts = deptsApi.data ?? [];
  const locs  = locsApi.data  ?? [];

  const activeCount = [nvrIds, channelIds, deptIds, locIds].filter(a => a.length > 0).length + (fromTime ? 1 : 0) + (toTime ? 1 : 0);
  const resetAll    = () => { setNvrIds([]); setChannelIds([]); setDeptIds([]); setLocIds([]); setFromTime(''); setToTime(''); };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(o => !o)}
        className="vq-inc-filter-trigger"
        disabled={triggerDisabled}
        title={triggerDisabled ? 'No incidents available to filter. Change the date or detection type.' : undefined}
        aria-expanded={open}
        style={{
          display: 'flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px',
          border: `1px solid ${activeCount > 0 ? 'var(--blue)' : 'var(--bd2)'}`,
          background: activeCount > 0 ? 'rgba(59,130,246,.08)' : 'var(--bg2)',
          borderRadius: 8, cursor: triggerDisabled ? 'not-allowed' : 'pointer', fontSize: 12.5, fontWeight: 600,
          color: activeCount > 0 ? 'var(--blue)' : 'var(--tx2)',
          boxShadow: open ? '0 0 0 3px rgba(59,130,246,.15)' : 'none',
          transition: 'all .15s',
        }}
      >
        <SlidersHorizontal size={14} />
        Filters
        {activeCount > 0 && (
          <span style={{ background: 'var(--blue)', color: '#fff', fontSize: 10, fontWeight: 700, borderRadius: '50%', width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div className="vq-inc-filterspopover" style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 300,
          width: 280, maxWidth: 'min(280px, calc(100vw - 24px))', background: 'var(--bg1solid)',
          border: '1px solid var(--bd)', borderRadius: 12,
          boxShadow: '0 10px 32px rgba(0,0,0,.22)',
          padding: 16,
          display: 'flex', flexDirection: 'column', gap: 12,
        }}>
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--bd)', paddingBottom: 10 }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--tx)' }}>Additional Filters</span>
            {activeCount > 0 && (
              <button
                onClick={resetAll}
                style={{ fontSize: 11, color: 'var(--crit)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}
              >
                Reset all
              </button>
            )}
          </div>

          {/* Time-of-day window (12-hour) — applies independently to every day
              in the selected date range, same semantics as Attendance Logs'
              fromTime/toTime. Converted to UTC before it reaches the API.
              Collapsed by default (like the other sections' pickers, which
              only take space once opened); From/To stack full-width when
              expanded so each row's three HH/MM/AM-PM selects have room to
              breathe in this 280px popover. */}
          <div style={{
            borderRadius: 10, background: 'var(--bg2)',
            border: `1px solid ${timeRangeError ? 'var(--crit)' : timeHeaderHover ? 'var(--brand)' : 'var(--bd)'}`,
            overflow: 'hidden', transition: 'border-color .15s',
          }}>
            <button
              type="button"
              onClick={() => setTimeExpanded((v) => !v)}
              onMouseEnter={() => setTimeHeaderHover(true)}
              onMouseLeave={() => setTimeHeaderHover(false)}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                width: '100%', padding: '10px 12px', background: 'none', border: 'none',
                cursor: 'pointer', textAlign: 'left',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={13} style={{ color: 'var(--tx3)' }} />
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--tx2)' }}>Time Range</span>
                {(fromTime || toTime) && (
                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--blue)', background: 'rgba(59,130,246,.12)', borderRadius: 999, padding: '1px 7px' }}>
                    {[fromTime, toTime].filter(Boolean).length}
                  </span>
                )}
              </span>
              {timeExpanded
                ? <ChevronUp size={14} style={{ color: 'var(--tx3)' }} />
                : <ChevronDown size={14} style={{ color: 'var(--tx3)' }} />}
            </button>
            {timeExpanded && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 12px 12px' }}>
                {/* Same-day window only: "To" earlier than "From" isn't a
                    valid selection (no overnight/wrap support) — the filter
                    is withheld from the request until this is fixed. */}
                <div style={{ fontSize: 10.5, color: 'var(--tx3)' }}>
                  Pick a same-day window (e.g. 9:00 AM to 6:00 PM).
                </div>
                <TimeField label="From" value={fromTime} onChange={setFromTime} bound={toTime} boundMode="max" />
                <TimeField label="To" value={toTime} onChange={setToTime} bound={fromTime} boundMode="min" />
                {timeRangeError && (
                  <div style={{ fontSize: 11, color: 'var(--crit)', fontWeight: 600 }}>
                    {timeRangeError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* All filters shown at once — no accordion, matching LogsFilterPopover */}
          <SharedMultiSelect
            options={nvrs.map(o => ({ id: o._id || o.id, label: o.nvrName || o.name || '' }))}
            value={nvrIds}
            onChange={v => { setNvrIds(v); setChannelIds([]); }}
            placeholder="Select NVR"
            searchPlaceholder="Search NVR..."
            maxHeight="max-h-40"
            msg="No NVR Found"
          />
          <SharedMultiSelect
            options={cameras.map(o => ({ id: o._id || o.id, label: o.customName || o.name || '' }))}
            value={channelIds}
            onChange={setChannelIds}
            placeholder="Select Camera"
            searchPlaceholder="Search camera..."
            maxHeight="max-h-40"
            msg="No Camera Found"
          />
          <SharedMultiSelect
            options={depts.map(o => ({ id: o._id || o.id, label: o.departmentName || o.name || '' }))}
            value={deptIds}
            onChange={setDeptIds}
            placeholder="Select Department"
            searchPlaceholder="Search department..."
            maxHeight="max-h-40"
            msg="No Department Found"
          />
          <SharedMultiSelect
            options={locs.map(o => {
              // The backend matches NVR.location by NAME (a plain string field,
              // not an ObjectId ref) — id MUST be the name, not o._id, or the
              // filter silently matches zero incidents. Same fix already
              // applied in CommandCenter.jsx's location filter.
              const name = o.locationName || o.name || String(o);
              return { id: name, label: name };
            })}
            value={locIds}
            onChange={setLocIds}
            placeholder="Select Location"
            searchPlaceholder="Search location..."
            maxHeight="max-h-40"
            msg="No Location Found"
          />
        </div>
      )}
    </div>
  );
}

/* ── Full-screen incident viewer with prev/next navigation ──────────────────
   Gallery-style lightbox: click arrows, use ←/→ keys, or scroll the wheel to
   move through the currently-filtered `items` list without closing the modal. */
/* Inline spinner — `vq-spin` keyframes are defined in the page's <style> block. */
function Spinner({ size = 20, color = '#fff' }) {
  return (
    <span
      style={{
        width: size, height: size, borderRadius: '50%', display: 'inline-block',
        border: `2px solid ${color}`, borderTopColor: 'transparent',
        animation: 'vq-spin .7s linear infinite',
      }}
    />
  );
}

function navBtnStyle(side) {
  return {
    // Inset from the viewport edge (the lightbox is now full-bleed, so the old
    // negative offsets would push these off-screen), and above the loading
    // overlay (20) so the spinner never swallows a click.
    position: 'absolute', top: '50%', [side]: 20, transform: 'translateY(-50%)',
    width: 46, height: 46, borderRadius: '50%',
    background: 'rgba(15,23,42,.55)', border: '1px solid rgba(255,255,255,.15)',
    backdropFilter: 'blur(6px)', color: '#fff',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer', transition: 'background-color .15s, transform .1s', zIndex: 30,
  };
}

const displayValue = (value) => {
  if (value == null) return '--';
  const text = String(value).trim();
  return text ? text : '--';
};

const isCarModelDetection = (item) =>
  item?.incidentType === 'carModelDetection' ||
  /car\s*model/i.test(item?.incidentName || item?.displayName || '');

function CarModelDetails({ item }) {
  if (!isCarModelDetection(item)) return null;

  const details = [
    // Model Name and Year hidden for car model detection
    // { label: 'Model Name', value: displayValue(item.model_name || item.modelName || item.carModelName || item.carModel), icon: Car, accent: '#38bdf8' },
    { label: 'Vehicle No', value: formatPlate(item.vehicleNumber) || '--', icon: Hash, accent: '#facc15', mono: true },
    { label: 'Company', value: displayValue(item.company || item.make || item.carCompany), icon: Building2, accent: '#a78bfa' },
    // { label: 'Year', value: displayValue(item.year), icon: CalendarClock, accent: '#34d399' },
    { label: 'NVR Name', value: displayValue(item.nvrData?.nvrName), icon: Server, accent: '#60a5fa' },
    { label: 'Camera Name', value: displayValue(item.channelData?.name || item.channelName), icon: Video, accent: '#fb7185' },
    { label: 'Time of Incident', value: shortDateTime(item.timeOfIncident) || '--', icon: CalendarClock, accent: '#f97316', mono: true },
  ];

  return (
    <div
      style={{
        position: 'relative',
        marginTop: 10,
        display: 'flex',
        alignItems: 'stretch',
        gap: 0,
        maxWidth: 'min(100%, 1100px)',
        overflowX: 'auto',
        overflowY: 'hidden',
        paddingBottom: 2,
      }}
    >
      {details.map(({ label, value, icon: Icon, accent, mono }, idx) => (
        <Fragment key={label}>
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              flex: '1 0 124px',
              minWidth: 0,
              padding: '7px 9px 8px',
              borderRadius: 8,
              background: 'rgba(15,23,42,.78)',
              border: '1px solid rgba(255,255,255,.16)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
              <Icon size={12} color={accent} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 8.5, fontWeight: 800, letterSpacing: '.12em', color: 'rgba(255,255,255,.52)', textTransform: 'uppercase', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {label}
              </span>
            </div>
            <div
              title={value}
              style={{
                color: '#fff',
                fontSize: mono ? 12.5 : 12,
                fontWeight: 750,
                fontFamily: mono ? 'monospace' : 'inherit',
                overflow: 'visible',
                overflowWrap: 'anywhere',
                whiteSpace: 'normal',
                lineHeight: 1.3,
              }}
            >
              {value}
            </div>
          </div>
          {idx < details.length - 1 && (
            <div
              aria-hidden="true"
              style={{
                alignSelf: 'center',
                flex: '0 0 10px',
                height: 1,
                background: `linear-gradient(90deg, ${accent}, ${details[idx + 1].accent})`,
                opacity: .72,
              }}
            />
          )}
        </Fragment>
      ))}
    </div>
  );
}

function IncidentLightbox({ items, index, selectedItem, itemRemoved = false, onIndexChange, onClose, onRefresh, onResolvedChange, onTagUser, onUntagUser, onViewUser, tagOpen = false, pageOffset = 0, totalCount = 0, onNavigateGlobal, navLoading = false, navFailedAt = 0 }) {
  const labels = useDetectionLabels();
  const item = selectedItem || items[index];
  // Navigation spans the whole filtered result set, not just the loaded page:
  // hitting either end of `items` fetches the neighbouring page via
  // onNavigateGlobal, so prev/next only stop at the true first/last incident.
  const globalIndex = pageOffset + index;
  const total       = totalCount || items.length;
  const hasPrev = globalIndex > 0;
  const hasNext = itemRemoved ? globalIndex < total : globalIndex < total - 1;

  // Overlay panel state (ported from client's VideoModal): the panel collapses
  // behind the blue tab, and resolve/report act on the currently-shown incident.
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [reportOpen, setReportOpen]   = useState(false);
  const [resolved, setResolved]       = useState(() => !!item?.resolved);
  const [resolving, setResolving]     = useState(false);
  const resolvingRef = useRef(false);
  const mountedRef = useRef(true);
  const activeIncidentIdRef = useRef(null);
  activeIncidentIdRef.current = item?._id || item?.id;
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [zoom, setZoom]               = useState(1);
  const [pan, setPan]                 = useState({ x: 0, y: 0 });
  const [dragging, setDragging]       = useState(false);
  const dragRef = useRef(null);
  // Transient confirmation shown for a couple of seconds after the request
  // settles — { text, ok }. Without it the only feedback was the checkbox
  // quietly filling in, which is easy to miss on a busy frame.
  const [saveFlash, setSaveFlash]     = useState(null);
  const flashTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(flashTimerRef.current), []);
  // Which arrow triggered the in-flight page fetch, so only that one spins.
  const [navDir, setNavDir] = useState(null);
  useEffect(() => { if (!navLoading) setNavDir(null); }, [navLoading]);

  // The new page's image needs its own spinner: navLoading covers the fetch,
  // this covers the image bytes arriving afterwards. Seeded from the incident
  // rather than a flat `false` so the very first frame isn't undimmed while it
  // decodes.
  const [imgLoading, setImgLoading] = useState(() => !!item?.Image);
  const imgRef = useRef(null);

  // Re-seed from the incident whenever navigation lands on a different one,
  // otherwise the previous incident's resolved state leaks onto the next.
  useEffect(() => { setResolved(!!item?.resolved); }, [item?._id, item?.id, item?.resolved]);

  // Drop a pending confirmation when navigating to another incident — it
  // belongs to the one the user just acted on, not the one now on screen.
  // Keyed on id only (not item identity) so onRefresh's refetch, which hands
  // back a new object for the SAME incident, doesn't wipe the flash early.
  useEffect(() => {
    clearTimeout(flashTimerRef.current);
    setSaveFlash(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [item?._id, item?.id]);

  // A new incident means a new <img> (keyed by id) that has to load — show the
  // overlay until onLoad/onError fires. An incident with no Image mounts no
  // <img>, so onLoad/onError can never fire and a leftover `true` would spin
  // forever over a blank frame.
  //
  // The `complete` check is load-bearing: the grid card behind the lightbox has
  // already displayed this exact image, so it comes from cache and fires `load`
  // during commit — BEFORE this effect runs. Setting `true` unconditionally
  // then re-dimmed a frame that had already finished, and since `load` never
  // fires twice for a complete image nothing was left to clear it.
  useEffect(() => {
    if (!item?.Image) { setImgLoading(false); return; }
    const el = imgRef.current;
    setImgLoading(!(el?.complete && el.naturalWidth > 0));
  }, [item?._id, item?.id, item?.Image]);

  // Abandoned cross-page jump: `item` is unchanged, so the effect above won't
  // re-run and the already-loaded <img> won't fire onLoad again. Without this
  // the optimistic imgLoading from goPrev/goNext would dim the frame forever.
  // Seeded with the mount-time value so this only fires on a genuine INCREMENT:
  // navFailedAt is never reset by the parent, so a bare truthiness check would
  // clear imgLoading on every later mount and kill the first-load indicator.
  const seenNavFailRef = useRef(navFailedAt);
  useEffect(() => {
    if (navFailedAt === seenNavFailRef.current) return;
    seenNavFailRef.current = navFailedAt;
    setImgLoading(false);
  }, [navFailedAt]);

  // Within the loaded page it's a local index change; at the edges it hands off
  // to the page-crossing fetch, which is async and drives the spinners.
  // setImgLoading here (not only in the post-commit effect) closes the gap
  // where navLoading has cleared but the new item's effect hasn't run yet —
  // that window rendered an undecoded image with no overlay at all.
  const goPrev = useCallback(() => {
    if (!hasPrev || navLoading || resolvingRef.current) return;
    setImgLoading(true);
    if (index > 0) onIndexChange(index - 1);
    else { setNavDir('prev'); onNavigateGlobal?.(globalIndex - 1); }
  }, [hasPrev, navLoading, index, onIndexChange, onNavigateGlobal, globalIndex]);

  const goNext = useCallback(() => {
    if (!hasNext || navLoading || resolvingRef.current) return;
    setImgLoading(true);
    // Once the selected incident leaves the filtered list, its successor now
    // occupies the same index. Advance only when the user asks to navigate.
    const nextIndex = itemRemoved ? index : index + 1;
    if (nextIndex < items.length) onIndexChange(nextIndex);
    else { setNavDir('next'); onNavigateGlobal?.(pageOffset + nextIndex); }
  }, [hasNext, navLoading, index, itemRemoved, items.length, onIndexChange, onNavigateGlobal, pageOffset]);

  async function handleMarkResolved() {
    if (resolvingRef.current || navLoading || !item) return;
    const incidentId = item._id || item.id;
    resolvingRef.current = true;
    clearTimeout(flashTimerRef.current);
    setSaveFlash(null);
    setResolving(true);
    try {
      const next = !resolved;
      const savedIncident = await apiMarkResolved(incidentId, item.incidentType, next);
      onResolvedChange?.(incidentId, savedIncident.resolved, savedIncident);
      if (mountedRef.current && activeIncidentIdRef.current === incidentId) {
        setResolved(savedIncident.resolved);
        toast.success(next ? 'Incident resolved' : 'Incident reopened');
        setSaveFlash({ text: savedIncident.resolved ? 'Marked as resolved' : 'Mark as resolved', ok: true });
        flashTimerRef.current = setTimeout(() => setSaveFlash(null), 2500);
      }
    } catch (e) {
      // Leave the checkbox unchanged so the user sees it didn't take; surface
      // the real reason (e.g. a permission error) as a toast rather than the
      // generic inline flash, which previously hid the actual server message.
      toast.error(e?.response?.data?.body?.message || e?.response?.data?.message || e?.message || 'Could not save — try again');
    } finally {
      resolvingRef.current = false;
      if (mountedRef.current) setResolving(false);
    }
  }

  useEffect(() => {
    function onKeyDown(e) {
      // The report modal owns the keyboard while it's open — arrow keys must not
      // navigate incidents behind it, and Escape should dismiss it first.
      if (reportOpen) { if (e.key === 'Escape') setReportOpen(false); return; }
      // Same for the Tag User dialog, which closes itself on Escape.
      if (tagOpen) return;
      if (e.key === 'ArrowLeft')  goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [goPrev, goNext, onClose, reportOpen, tagOpen]);

  const updateZoom = (next) => {
    setZoom((current) => {
      const value = typeof next === 'function' ? next(current) : next;
      const clamped = Math.min(4, Math.max(1, Number(value.toFixed(2))));
      if (clamped <= 1) setPan({ x: 0, y: 0 });
      return clamped;
    });
  };

  useEffect(() => {
    const onMouseMove = (e) => {
      if (!dragRef.current) return;
      e.preventDefault();
      const { startX, startY, initialX, initialY } = dragRef.current;
      setPan({
        x: initialX + e.clientX - startX,
        y: initialY + e.clientY - startY,
      });
    };
    const stopDragging = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragging(false);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', stopDragging);
    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', stopDragging);
    };
  }, []);

  function onImageMouseDown(e) {
    if (zoom <= 1 || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: pan.x,
      initialY: pan.y,
    };
    setDragging(true);
  }

  function onWheel(e) {
    if (reportOpen || tagOpen) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 3) return;
    updateZoom((current) => current + (e.deltaY < 0 ? 0.12 : -0.12));
  }

  if (!item) return null;
  // True only when a mounted arrow is rendering its own spinner.
  const arrowSpinning = navLoading && ((navDir === 'prev' && hasPrev) || (navDir === 'next' && hasNext));
  const imgSrc = item.Image ? mediaUrl(item.Image) : null;
  const det = labels.label(item.incidentType || item.displayName);
  const isMachineOps = item.incidentType === 'machineOpsDetection';
  const cam    = isMachineOps ? (item.channelData?.customName || item.channelData?.name || item.cameraName || '') : item.channelData?.name || '';
  const site   = item.nvrData?.nvrName  || item.location  || '';
  const carModel = isCarModelDetection(item);
  const isSolder = item.incidentType === 'deskSolarShoulderDetection';
  const isPacking = item.incidentType === 'boxPackingDetection';
  const isHygiene = ['hygieneSanitationFoodSafetyDetection', 'lightingVisibilitySiteConditionsDetection'].includes(item.incidentType);
  const isDoorDetection = item.incidentType === 'doorDetection';
  const compactDetails = isMachineOps || isDoorDetection || isSolder || isPacking || isHygiene;

  return (
    <div
      data-vq-image-preview=""
      onClick={onClose}
      onWheel={onWheel}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#000' }}
    >
      {/* Fills the viewport like client's VideoModal (fixed inset-0 bg-black)
          rather than a centred 86vw box, so the frame is truly fullscreen. */}
      <div onClick={e => e.stopPropagation()} className="vq-inc-lightbox" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        {hasPrev && (
          <button
            onClick={(e) => { e.stopPropagation(); goPrev(); }}
            className="vq-inc-navbtn"
            style={navBtnStyle('left')}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(15,23,42,.8)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(15,23,42,.55)'}
            onMouseDown={e => e.currentTarget.style.transform = 'translateY(-50%) scale(0.92)'}
            onMouseUp={e => e.currentTarget.style.transform = 'translateY(-50%) scale(1)'}
            title="Previous incident"
            disabled={navLoading || resolving}
          >
            {/* Only the arrow that was clicked spins; the centre overlay is the
                other spinner, and navDir keeps them from doubling up. */}
            {navLoading && navDir === 'prev' ? <Spinner size={18} /> : <ChevronLeft size={22} />}
          </button>
        )}

        {imgSrc && (
          <img
            key={item._id || item.id}
            ref={imgRef}
            src={imgSrc}
            alt={det}
            draggable={false}
            onMouseDown={onImageMouseDown}
            onLoad={() => setImgLoading(false)}
            onError={() => setImgLoading(false)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: dragging ? 'none' : 'transform 120ms ease-out',
              cursor: zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
              userSelect: 'none',
            }}
          />
        )}

        {imgSrc && (
          <DraggableZoomControls
            onWheel={(e) => e.stopPropagation()}
            handleStyle={{ width: 20, height: 26, color: '#1f2a44' }}
            style={{
              position: 'absolute',
              top: 16,
              right: 68,
              zIndex: 35,
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              padding: 3,
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,.22)',
              background: 'rgba(255,255,255,.94)',
              boxShadow: '0 10px 30px rgba(0,0,0,.28)',
              backdropFilter: 'blur(8px)',
            }}
          >
            <button
              type="button"
              onClick={() => updateZoom((current) => current - 0.2)}
              title="Zoom out"
              style={{ width: 26, height: 26, border: 'none', borderRadius: 6, background: 'transparent', color: '#1f2a44', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Minus size={14} />
            </button>
            <span style={{ minWidth: 42, textAlign: 'center', fontSize: 11, fontWeight: 800, color: '#33415f' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => updateZoom((current) => current + 0.2)}
              title="Zoom in"
              style={{ width: 26, height: 26, border: 'none', borderRadius: 6, background: 'transparent', color: '#1f2a44', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="Reset zoom"
              style={{ width: 26, height: 26, border: 'none', borderRadius: 6, background: 'transparent', color: '#1f2a44', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <RotateCcw size={14} />
            </button>
          </DraggableZoomControls>
        )}

        {/* Exactly one spinner is visible at a time. While a page fetch is in
            flight the clicked arrow spins, so the centre overlay dims the frame
            WITHOUT its own spinner; once the fetch lands, the arrow reverts and
            the centre spinner takes over for the image decode. */}
        {(navLoading || (imgLoading && !!imgSrc)) && (
          <div style={{
            position: 'absolute', inset: 0, zIndex: 20,
            background: 'rgba(0,0,0,.6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            pointerEvents: 'none',
          }}>
            {/* Suppress the centre spinner only when an arrow is ACTUALLY
                showing one. Crossing a page boundary flips hasPrev/hasNext the
                moment pageOffset updates, unmounting the very arrow that
                started the jump — gating on navLoading alone then left the
                frame dimmed with no indicator anywhere. */}
            {!arrowSpinning && <Spinner size={40} />}
          </div>
        )}

        {/* ── Security-feed overlay panel (ported from client's VideoModal) ──
            Collapsible blue tab + angled slate panel carrying the incident
            title, resolve checkbox and report action. */}
        <div
          className="vq-inc-panel"
          style={{
            // Overlaid on the image (as in client's VideoModal), not stacked
            // below it. zIndex sits ABOVE the loading overlay (20) so collapse/
            // expand keeps working while a fetch is in flight — the panel is
            // independent of navigation state.
            position: 'absolute', bottom: 32, left: 32, zIndex: 30,
            display: 'flex', alignItems: 'stretch', maxWidth: carModel ? 'min(calc(100% - 64px), 1220px)' : 'calc(100% - 64px)',
          }}
        >
          {/* Blue collapse tab — own stacking context above the panel body so a
              mis-sized/animating panel can never cover the re-expand click. */}
          <div style={{ display: 'flex', alignItems: 'center', marginRight: 4, position: 'relative', zIndex: 2, flexShrink: 0 }}>
            <button
              onClick={(e) => { e.stopPropagation(); setIsCollapsed(c => !c); }}
              title={isCollapsed ? 'Show details' : 'Hide details'}
              style={{
                width: 16, height: compactDetails ? 76 : 120, borderRadius: 3, flexShrink: 0,
                background: '#38bdf8', border: 'none', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'background .15s', zIndex: 10,
              }}
              onMouseEnter={e => e.currentTarget.style.background = '#7dd3fc'}
              onMouseLeave={e => e.currentTarget.style.background = '#38bdf8'}
            >
              {isCollapsed
                ? <ChevronRight size={12} color="#0f172a" />
                : <ChevronLeft  size={12} color="#0f172a" />}
            </button>
          </div>

          {/* Panel body — unmounted when collapsed. Earlier attempts kept it
              mounted at width:0, but a zero-width box whose content still laid
              out at natural size kept covering the tab and eating the click
              that re-expands it. Unmounting removes that failure mode entirely
              and makes collapse depend on nothing but isCollapsed. */}
          {!isCollapsed && (
          <div
            className="vq-inc-panel-body"
            style={{
              position: 'relative', zIndex: 1, overflow: 'hidden',
              background: 'rgba(2,6,23,.5)',
              border: '1px solid rgba(255,255,255,.2)',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,.6)',
              backdropFilter: 'blur(6px)',
              clipPath: isPacking ? undefined : 'polygon(0 0, 95% 0, 100% 20%, 100% 100%, 5% 100%, 0 80%)',
              borderRadius: isPacking ? 12 : undefined,
              width: carModel ? 'fit-content' : undefined,
              maxWidth: carModel ? '100%' : undefined,
            }}
          >
            <div className="vq-inc-panel-inner" style={{ position: 'relative', display: 'flex', alignItems: 'flex-start', gap: carModel || compactDetails ? 20 : 40, padding: carModel || compactDetails ? '10px 18px 12px' : '28px 40px', flexWrap: 'wrap', width: carModel ? 'auto' : compactDetails ? 'min(580px, calc(100vw - 100px))' : 'max-content', maxWidth: '100%', ...(compactDetails ? { maxHeight: '36vh', overflowY: 'auto', boxSizing: 'border-box' } : {}) }}>
              {(isMachineOps || ['machinePersonAbsence', 'potentialTheft'].includes(item.incidentType)) ? <IncidentSummary item={item} cameraName={cam} titleFallback={det} lightbox /> : <>
              {/* Title block */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: compactDetails ? 2 : 4, minWidth: 0, width: carModel || compactDetails ? '100%' : undefined }}>
                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.3em', color: '#38bdf8', textTransform: 'uppercase' }}>
                  Security Feed
                </span>
                <h1 style={{ margin: 0, fontSize: carModel ? 22 : compactDetails ? 20 : 24, fontWeight: 900, color: '#fff', letterSpacing: '-.02em', textTransform: 'uppercase', lineHeight: 1.15, wordBreak: 'break-word', paddingRight: carModel ? 420 : 0 }}>
                  {labels.event(item.incidentType || item.displayName, item.incidentName)}
                </h1>
                {item.incidentType === 'emotionDetection' ? <IncidentZoneDetails item={item} variant="lightbox" /> : <p style={{ margin: 0, fontSize: carModel ? 13 : compactDetails ? 12 : 14, fontWeight: 500, color: 'rgba(255,255,255,.6)', wordBreak: 'break-word', paddingRight: carModel ? 420 : 0 }}>
                  {lateArrivalDescription(item) || [cam, site].filter(Boolean).join(' · ')}
                </p>}
                <span style={{ fontFamily: 'monospace', fontSize: compactDetails ? 10 : 12, color: 'rgba(255,255,255,.45)', marginTop: compactDetails ? 0 : 2 }}>
                  {item.incidentType === 'lateArrival' && `${IN_TIME_LABEL} `}{shortDateTime(item.timeOfIncident)}
                </span>
                <IncidentReportMessage item={item} lightbox />
                {item.incidentType === 'doorDetection' && (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto minmax(0, 1fr)',
                    gap: '5px 14px',
                    marginTop: compactDetails ? 4 : 8,
                    paddingTop: compactDetails ? 4 : 8,
                    borderTop: '1px solid rgba(255,255,255,.14)',
                    maxWidth: 360,
                  }}>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'rgba(255,255,255,.48)' }}>
                      Door Name
                    </span>
                    <span style={{ fontSize: 12, color: '#fff', fontWeight: 600, textAlign: 'right' }}>
                      {item.zoneName || item.zone || '--'}
                    </span>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'rgba(255,255,255,.48)' }}>
                      Door Status
                    </span>
                    <span style={{ fontSize: 12, color: '#fff', fontWeight: 600, textAlign: 'right', textTransform: 'capitalize' }}>
                      {formatDoorStatus(item)}
                    </span>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'rgba(255,255,255,.48)' }}>
                      {doorDurationLabel(item)}
                    </span>
                    <span style={{ fontSize: 12, color: '#fff', fontWeight: 600, textAlign: 'right' }}>
                      {formatDoorDuration(item.durationSec)}
                    </span>
                  </div>
                )}
                <CarModelDetails item={item} />
                {item.incidentType !== 'emotionDetection' && <IncidentZoneDetails item={item} variant="lightbox" compact={isSolder || isPacking} />}
                {/* Vehicle Detection: the plate and who it belongs to, with
                    Tag User inline for a plate nobody owns yet. */}
                <div style={{ marginTop: carModel ? 6 : compactDetails ? 3 : 8 }}>
                  <VehicleTagStrip
                    item={item}
                    onTagUser={onTagUser}
                    onUntagUser={onUntagUser}
                    onViewUser={onViewUser}
                    variant="lightbox"
                    showPlate={!carModel}
                  />
                </div>
              </div>

              </>}

              {/* Mark as resolved */}
              {/* Three states: idle checkbox → spinner while the request is in
                  flight → a ~2.5s confirmation flash, then back to idle. */}
              <button
                type="button"
                disabled={resolving || navLoading}
                aria-pressed={resolved}
                onClick={(e) => { e.stopPropagation(); handleMarkResolved(); }}
                style={{
                  position: carModel ? 'absolute' : undefined,
                  top: carModel ? 26 : undefined,
                  right: carModel ? 250 : undefined,
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: compactDetails ? '6px 14px' : '8px 20px', cursor: resolving || navLoading ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  border: `1px solid ${saveFlash ? (saveFlash.ok ? 'rgba(16,185,129,.8)' : 'rgba(239,68,68,.7)') : 'rgba(255,255,255,.3)'}`,
                  background: saveFlash ? (saveFlash.ok ? 'rgba(16,185,129,.28)' : 'rgba(239,68,68,.2)') : 'rgba(255,255,255,.05)',
                  color: saveFlash ? (saveFlash.ok ? '#34d399' : '#f87171') : '#fff',
                  transition: 'all .2s', whiteSpace: 'nowrap',
                }}
              >
                {resolving ? (
                  <Spinner size={16} color="#fff" />
                ) : (
                  <span style={{
                    width: 16, height: 16, borderRadius: 4, flexShrink: 0,
                    border: `1.5px solid ${resolved ? '#10b981' : 'rgba(255,255,255,.5)'}`,
                    background: resolved ? '#10b981' : 'transparent',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {resolved && (
                      <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
                        <path d="M1 3.5L3.5 6L8 1" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                )}
                <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em' }}>
                  {resolving ? 'Saving…' : saveFlash ? saveFlash.text : resolved ? 'Resolved' : 'Mark As Resolved'}
                </span>
              </button>

              {/* Report incident */}
              <button
                onClick={(e) => { e.stopPropagation(); setReportOpen(true); }}
                style={{
                  position: carModel ? 'absolute' : undefined,
                  top: carModel ? 26 : undefined,
                  right: carModel ? 56 : undefined,
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: compactDetails ? '6px 14px' : '8px 20px', cursor: 'pointer',
                  border: '1px solid rgba(59,130,246,.5)',
                  background: 'rgba(59,130,246,.2)',
                  color: '#60a5fa', transition: 'background .15s', whiteSpace: 'nowrap',
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'rgba(59,130,246,.3)'}
                onMouseLeave={e => e.currentTarget.style.background = 'rgba(59,130,246,.2)'}
              >
                <Flag size={14} />
                <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em' }}>
                  {item.report?.status ? 'Reported' : 'Report Incident'}
                </span>
              </button>
            </div>

            {/* Decorative corner accent */}
            <div style={{ position: 'absolute', top: 0, right: 0, width: 48, height: 48, background: 'rgba(255,255,255,.05)', transform: 'rotate(-45deg) translate(24px,-24px)', pointerEvents: 'none' }} />
          </div>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close image viewer"
          title="Close"
          style={{ position: 'absolute', top: 16, right: 16, zIndex: 40, width: 40, height: 40, borderRadius: 10, background: '#dc2626', border: '1px solid #f87171', boxShadow: '0 10px 30px rgba(0,0,0,.28)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}
          onMouseEnter={e => e.currentTarget.style.background = '#b91c1c'}
          onMouseLeave={e => e.currentTarget.style.background = '#dc2626'}
        >
          <X size={20} />
        </button>

        {hasNext && (
          <button
            onClick={(e) => { e.stopPropagation(); goNext(); }}
            className="vq-inc-navbtn"
            style={navBtnStyle('right')}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(15,23,42,.8)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(15,23,42,.55)'}
            onMouseDown={e => e.currentTarget.style.transform = 'translateY(-50%) scale(0.92)'}
            onMouseUp={e => e.currentTarget.style.transform = 'translateY(-50%) scale(1)'}
            title="Next incident"
            disabled={navLoading || resolving}
          >
            {navLoading && navDir === 'next' ? <Spinner size={18} /> : <ChevronRight size={22} />}
          </button>
        )}
      </div>

      {/* Rendered inside the lightbox but outside the stopPropagation wrapper's
          flow — its own overlay swallows clicks, so the lightbox stays open. */}
      {reportOpen && (
        <div onClick={e => e.stopPropagation()}>
          <ReportModal
            item={item}
            onClose={() => setReportOpen(false)}
            onSuccess={onRefresh}
          />
        </div>
      )}
    </div>
  );
}

function GoToPage({ pages, page, onGo }) {
  const [value, setValue] = useState('');

  const commit = () => {
    const raw = String(value).trim();
    if (!raw) return;
    if (!/^[1-9]\d*$/.test(raw)) {
      toast.error('You can only enter positive numbers');
      setValue('');
      return;
    }

    const n = parseInt(raw, 10);
    if (n > pages) {
      toast.error(`Enter a page between 1 and ${pages}`);
      setValue('');
      return;
    }

    onGo(n - 1);
    setValue('');
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 8, fontSize: 12.5, color: 'var(--tx3)' }}>
      <span>Go to</span>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        placeholder={String(page + 1)}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
        onBlur={commit}
        style={{
          width: 48, height: 34, borderRadius: 8, border: '1px solid var(--bd)',
          background: 'var(--bg1solid)', color: 'var(--tx)', fontSize: 12.5,
          textAlign: 'center', outline: 'none',
        }}
      />
    </div>
  );
}

/* ── Main page ─────────────────────────────────────────────────────────────── */
const LIST_SEVERITY_COLORS = {
  high: 'var(--crit)', critical: 'var(--crit)',
  moderate: 'var(--warn)', medium: 'var(--warn)',
  low: 'var(--tx3)',
};

function IncidentListRow({
  item, onRefresh, onResolvedChange, onOpenLightbox, onTagUser, onUntagUser, onViewUser,
  hideResolveControls, resolveSelected, onToggleResolve, deleteMode, selectedForDelete, onToggleDelete, detailColumns,
  showDescriptionColumn, listColumns, listMinWidth, recentlyViewed, showCheckInLabel,
}) {
  const [reportOpen, setReportOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const id = item._id || item.id;
  const image = item.Image ? mediaUrl(item.Image) : '';
  const previewChannel = item.channelData || null;
  const previewChannelId = previewChannel?._id || item.channelId || null;
  const previewAt = item.incidentType === 'potentialTheft' ? item.playbackStart || item.pickupTime : item.timeOfIncident;
  const canPreview = Boolean(previewChannelId && previewAt);
  const labels = useDetectionLabels();
  const incident = labels.event(item.incidentType || item.displayName, item.incidentName);
  const isDescriptiveIncident = [CASH_MOVEMENT_INCIDENT, 'sackLoadingUnloadingDetection', 'uniformDetection', 'machineOpsDetection', 'machinePersonAbsence', 'potentialTheft', 'personPostureDetection', 'personSittingOnCan', 'cansStackDetection'].includes(item.incidentType);
  const incidentDescription = item.incidentType === 'machineOpsDetection' ? machineOpsRuntimeText(item) : isDescriptiveIncident ? String(item.description || '').trim() : '';
  const camera = item.channelData?.customName || item.channelData?.name || '--';
  const nvr = item.nvrData?.nvrName || (typeof item.location === 'string' ? item.location : '') || '--';
  const severity = String(item.severity || 'low').toLowerCase();
  const status = item.resolved ? 'Resolved' : item.report?.status === true ? 'Reported' : 'New';
  const statusColor = item.resolved ? 'var(--ok)' : item.report?.status === true ? 'var(--warn)' : 'var(--crit)';
  const isDoorDetection = item.incidentType === 'doorDetection';
  const isLateArrival = item.incidentType === 'lateArrival';
  const isConditionIncident = ['hygieneSanitationFoodSafetyDetection', 'lightingVisibilitySiteConditionsDetection'].includes(item.incidentType);
  const selectionActive = deleteMode ? selectedForDelete : resolveSelected;
  const packing = item.incidentType === 'boxPackingDetection' ? packingIncidentDetails(item) : null;
  const applicableDetailFields = new Set(incidentListDetailsFor([item.incidentType]).map(({ field }) => field));
  const toggleSelection = deleteMode ? onToggleDelete : onToggleResolve;
  const zoneRows = item.incidentType === 'deskSolarShoulderDetection' && Array.isArray(item.zones)
    ? item.zones.filter((zone) => zone && typeof zone === 'object')
    : [];

  const handleRowClick = () => {
    if (deleteMode) onToggleDelete?.();
    else if (image) onOpenLightbox?.();
  };

  const handleResolve = async (event) => {
    event.stopPropagation();
    if (resolving) return;
    setResolving(true);
    try {
      const next = !item.resolved;
      const savedIncident = await apiMarkResolved(id, item.incidentType, next);
      onResolvedChange?.(id, savedIncident.resolved, savedIncident);
      toast.success(next ? 'Incident resolved' : 'Incident reopened');
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || err?.response?.data?.message || err?.message || 'Failed to update incident');
    } finally {
      setResolving(false);
    }
  };

  return (
    <>
      {reportOpen && <ReportModal item={item} onClose={() => setReportOpen(false)} onSuccess={onRefresh} />}
      {previewOpen && (
        <IncidentPreviewModal
          item={item}
          channel={previewChannel}
          channelId={previewChannelId}
          at={previewAt}
          onClose={() => setPreviewOpen(false)}
        />
      )}
      <div
        role="row"
        data-incident-card-id={item._id || item.id}
        onClick={handleRowClick}
        className={`vq-inc-list-row${selectionActive ? ' is-selected' : ''}${recentlyViewed ? ' log-row-flash' : ''}`}
        style={{
          display: 'grid', gridTemplateColumns: listColumns,
          gap: 12, alignItems: 'center', minWidth: listMinWidth, padding: packing ? '10px 12px' : '14px 12px',
          background: selectionActive ? (deleteMode ? 'rgba(239,68,68,.07)' : 'rgba(34,197,94,.07)') : 'var(--bg1solid)',
          borderBottom: '1px solid var(--bd)', cursor: deleteMode || image ? 'pointer' : 'default',
        }}
      >
        <div role="cell" style={{ display: 'flex', justifyContent: 'center' }}>
          {(deleteMode || !hideResolveControls) && (
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); toggleSelection?.(); }}
              aria-label={selectionActive ? 'Deselect incident' : 'Select incident'}
              aria-pressed={!!selectionActive}
              style={{
                width: 20, height: 20, padding: 0, borderRadius: 5,
                border: `2px solid ${selectionActive ? (deleteMode ? 'var(--crit)' : 'var(--ok)') : 'var(--bd2)'}`,
                background: selectionActive ? (deleteMode ? 'var(--crit)' : 'var(--ok)') : 'transparent',
                display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              }}
            >
              {selectionActive && <Check size={12} color="#fff" strokeWidth={3} />}
            </button>
          )}
        </div>

        <div role="cell" style={{ width: 94, height: 58, borderRadius: 8, overflow: 'hidden', background: '#111', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {image ? <img src={image} alt={incident} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: isLateArrival ? 'center top' : 'center' }} /> : <ImageOff size={22} color="#6b7280" />}
        </div>

        <div role="cell" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span title={incident} style={{ fontSize: 13, fontWeight: 650, color: 'var(--tx)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{incident}</span>
          {isLateArrival && <LateArrivalDetails item={item} />}
          {!isLateArrival && !isConditionIncident && <span style={{ fontSize: 11, color: packing ? 'var(--tx2)' : 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{labels.label(item.incidentType || item.displayName)}</span>}
          <VehicleTagStrip item={item} onTagUser={onTagUser} onUntagUser={onUntagUser} onViewUser={onViewUser} />
          <IncidentReportMessage item={item} compact />
          {packing && <span style={{ fontSize: 11, color: 'var(--tx2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`Box ID: ${packing.boxId}`}>Box ID: <strong style={{ color: 'var(--tx)', fontWeight: 650 }}>{packing.boxId}</strong></span>}
        </div>

        {showDescriptionColumn && (
          <div role="cell" style={{ minWidth: 0, color: incidentDescription ? 'var(--tx2)' : 'var(--tx3)', fontSize: 11.5, lineHeight: 1.45, display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden', overflowWrap: 'anywhere' }} title={incidentDescription || undefined}>
            {incidentDescription || '—'}
          </div>
        )}

        <div role="cell" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span title={camera} style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--tx)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{camera}</span>
          <span title={nvr} style={{ fontSize: 11.5, color: packing ? 'var(--tx2)' : 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nvr}</span>
        </div>

        {detailColumns.map(({ field }) => (
          <div key={field} role="cell" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', fontSize: 11.5, color: packing ? 'var(--tx)' : 'var(--tx2)', fontWeight: packing ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>
            {!applicableDetailFields.has(field) ? <span>—</span> : packing ? <span>{({ completedBy: packing.completedBy, startTime: packing.startTime, endTime: packing.endTime, packingTime: packing.packingTime })[field]}</span> : isDoorDetection ? (
              <span style={{ fontWeight: 500, textTransform: field === 'done' ? 'capitalize' : undefined }}>
                {{
                  zone: item.zoneName || item.zone || '—',
                  presenceSec: `${doorDurationLabel(item)}: ${formatDoorDuration(item.durationSec)}`,
                  done: formatDoorStatus(item),
                }[field]}
              </span>
            ) : LATE_ARRIVAL_LIST_FIELDS.has(field) ? (
              <span style={{ overflowWrap: 'anywhere' }}>{item[field] || '—'}</span>
            ) : field === 'emotionGroup' || field === 'emotion' ? (
              <span>{item[field] || '--'}</span>
            ) : field === 'posture' ? (
              <span style={{ textTransform: 'capitalize' }}>{item.posture || '--'}</span>
            ) : field === 'observedLayers' ? (
              <span>{item.observedLayers ?? '--'}</span>
            ) : field === 'zone' ? (
              <span>{item.zoneName || item.zone || '--'}</span>
            ) : field === 'count' ? (
              <span>{item.count ?? '--'}</span>
            ) : field === 'vehicleNumber' ? (
              <span>{item.vehicleNumber || '—'}</span>
            ) : isConditionIncident && field === 'issueCount' ? (
              <span>{Number.isInteger(item.violationCount) && item.violationCount >= 0 ? item.violationCount : Array.isArray(item.violations) ? item.violations.length : 0}</span>
            ) : isConditionIncident && field === 'violation' ? (
              <div style={{ display: 'grid', gap: 7, minWidth: 0 }}>
                {Array.isArray(item.violations) && item.violations.some(Boolean) ? item.violations.filter(Boolean).map((violation, index) => (
                  <div key={`${violation.category || 'issue'}-${index}`} style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{violation.categoryName || violation.category || 'Issue'}</div>
                    {violation.description && <div style={{ marginTop: 3, color: 'var(--tx3)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>{violation.description}</div>}
                  </div>
                )) : <div><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{Array.isArray(item.selectedCategories) && item.selectedCategories.length ? item.selectedCategories.join(', ') : 'Issue'}</div>{item.description && <div style={{ marginTop: 3, color: 'var(--tx3)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>{item.description}</div>}</div>}
              </div>
            ) : isConditionIncident && field === 'zone' ? (
              <span>{item.zoneName || item.zone || '—'}</span>
            ) : zoneRows.length ? zoneRows.map((zone, index) => (
              <span key={index} title={String(zone[field] ?? '—')} style={{ lineHeight: '22px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {zone[field] ?? '—'}
              </span>
            )) : <span>—</span>}
          </div>
        ))}

        <div role="cell">
          <span style={{ display: 'inline-flex', border: `1px solid ${LIST_SEVERITY_COLORS[severity] || 'var(--tx3)'}`, color: LIST_SEVERITY_COLORS[severity] || 'var(--tx3)', borderRadius: 20, padding: '3px 8px', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase' }}>
            {severity === 'moderate' ? 'Medium' : severity}
          </span>
        </div>

        <div role="cell"><span style={{ color: statusColor, fontSize: 11.5, fontWeight: 650 }}>{status}</span></div>
        <div role="cell" style={{ fontSize: 11.5, color: 'var(--tx2)', whiteSpace: 'nowrap' }}>
          {isLateArrival && showCheckInLabel && <div style={{ fontSize: 10, color: 'var(--tx3)' }}>{IN_TIME_LABEL}</div>}
          {shortDateTime(item.timeOfIncident) || '--'}
        </div>

        <div role="cell" style={{ display: 'flex', justifyContent: 'center' }}>
          {canPreview && (
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); setPreviewOpen(true); }}
              title={`Play the recorded moment — ${shortDateTime(item.timeOfIncident)}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid var(--bd2)', background: 'transparent', color: 'var(--blue)', borderRadius: 7, padding: '5px 8px', fontSize: 10.5, fontWeight: 650, cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              <PlayCircle size={13} />
              Preview
            </button>
          )}
        </div>

        <div role="cell" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); setReportOpen(true); }}
            style={{ border: '1px solid var(--bd2)', background: 'var(--bg2)', color: 'var(--blue)', borderRadius: 7, padding: '5px 8px', fontSize: 10.5, fontWeight: 650, cursor: 'pointer' }}
          >
            {item.report?.status ? 'View report' : 'Report'}
          </button>
          {!hideResolveControls && (
            <button
              type="button"
              onClick={handleResolve}
              disabled={resolving}
              style={{ border: '1px solid var(--bd2)', background: item.resolved ? 'var(--bg2)' : 'rgba(34,197,94,.1)', color: item.resolved ? 'var(--tx2)' : 'var(--ok)', borderRadius: 7, padding: '5px 8px', fontSize: 10.5, fontWeight: 650, cursor: resolving ? 'wait' : 'pointer', opacity: resolving ? .6 : 1 }}
            >
              {resolving ? 'Saving...' : item.resolved ? 'Reopen' : 'Resolve'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

export default function IncidentCenter() {
  const labels = useDetectionLabels();
  const ctx    = useOutletContext() || {};
  const ctxLoc = ctx.location || '';
  const location = useLocation();
  // A KPI card elsewhere (e.g. Command Center's "Resolved"/"Events Today"/
  // "High" tiles) can deep-link here with an initial status/date/severity
  // filter via navigate(..., { state }).
  const initialStatusFilter = location.state?.statusFilter;
  const initialDate = location.state?.date;
  const initialSeverityFilter = location.state?.severityFilter;
  // Same convention as client's Incidents page — visiting with this query
  // param on the URL turns on bulk-selection/delete mode.
  const isDeleteMode = useMemo(() => new URLSearchParams(location.search).has('delete-incidents'), [location.search]);

  // ?incidentId=<id> (a push notification click) opens that one incident in
  // the viewer. Fetched by id: it may not be on the loaded page, or may be
  // hidden by the current filters.
  const navigate = useNavigate();
  const linkedIncidentId = useMemo(() => new URLSearchParams(location.search).get('incidentId'), [location.search]);
  const [linkedIncident, setLinkedIncident] = useState(null);
  useEffect(() => {
    if (!linkedIncidentId) { setLinkedIncident(null); return undefined; }
    let cancelled = false;
    fetchIncidentById(linkedIncidentId)
      .then((incident) => {
        if (cancelled) return;
        if (incident) setLinkedIncident(incident);
        else toast.error('That incident is no longer available');
      })
      .catch(() => { if (!cancelled) toast.error('Could not load that incident'); });
    return () => { cancelled = true; };
  }, [linkedIncidentId]);
  const closeLinkedIncident = () => {
    setLinkedIncident(null);
    navigate('/incidents', { replace: true }); // drop ?incidentId so a reload doesn't reopen it
  };

  const pageRef = useRef(null);
  const [isPageFS, setIsPageFS] = useState(false);
  function togglePageFullscreen() {
    if (!document.fullscreenElement) {
      pageRef.current?.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  }
  useEffect(() => {
    const h = () => setIsPageFS(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  const [page,       setPage]       = useState(0);
  const [pageSize,   setPageSize]   = useState(12);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('incident_center_view') === 'list' ? 'list' : 'grid');
  const [listSort, setListSort] = useState({ field: '', direction: 'asc' });
  const [exportingFormat, setExportingFormat] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [lightboxIncident, setLightboxIncident] = useState(null);
  const [lastViewedIncidentId, setLastViewedIncidentId] = useState(null);
  const [lastViewedGlobalIndex, setLastViewedGlobalIndex] = useState(null);
  const [lastViewedPulse, setLastViewedPulse] = useState(0);
  const pendingViewedScroll = useRef(null);
  const lastPreviewScroll = useRef(null);
  // Incident whose plate the Tag User dialog is currently linking to a user.
  const [tagIncident, setTagIncident] = useState(null);
  // Incident whose existing tag the Untag dialog is about to remove.
  const [untagIncident, setUntagIncident] = useState(null);
  // Tagged user whose full details card is open.
  const [viewUser, setViewUser] = useState(null);
  // Vehicle Detection only: free-text over plate + tagged user's name, and the
  // all/tagged/untagged filter. Kept out of serverFilter for other detection
  // types, where neither has anything to match against.
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [debouncedVehicleSearch, setDebouncedVehicleSearch] = useState('');
  const [tagStatus, setTagStatus] = useState('');
  const [navLoading, setNavLoading] = useState(false);
  // Bumped when a cross-page jump is abandoned. The lightbox watches this to
  // undo the imgLoading it set optimistically when navigation began — on an
  // abandoned jump `item` never changes, so no new <img> mounts and neither
  // onLoad nor onError would ever fire to clear it.
  const [navFailedAt, setNavFailedAt] = useState(0);
  const [detTypes, setDetTypes] = useState(() => new Set());
  const [doorAccessMode, setDoorAccessMode] = useState('all');
  const [movementMode, setMovementMode] = useState('all');
  const { logs: logsConfig } = useLogsConfig();
  const [stockMode, setStockMode] = useState('');
  const [zoneRole, setZoneRole] = useState('');
  const showsStockMode = detTypes.has(STOCK_INCIDENT_TYPE);
  const showsCashZoneRole = detTypes.has(CASH_MOVEMENT_INCIDENT);
  const [sevSet,     setSevSet]     = useState(() => new Set(initialSeverityFilter ? [initialSeverityFilter] : []));
  const [statusSet,  setStatusSet]  = useState(() => new Set(initialStatusFilter ? [initialStatusFilter] : []));
  const { timezone } = useTimezone();
  const defaultRange = recentIncidentDateRange(timezone);
  const [dateRange, setDateRange] = useState(() => initialDate ? { startDate: initialDate, endDate: initialDate } : null);
  const { startDate: dateFrom, endDate: dateTo } = dateRange ?? defaultRange;
  const customDateRange = dateFrom !== defaultRange.startDate || dateTo !== defaultRange.endDate;
  const [nvrIds,     setNvrIds]     = useState(() => location.state?.nvrId ? [location.state.nvrId] : []);
  const [channelIds, setChannelIds] = useState([]);
  const [deptIds,    setDeptIds]    = useState([]);
  const [locIds,     setLocIds]     = useState([]);
  // Time-of-day window, 12-hour display value ("09:00 AM" or '' when unset) —
  // same shape Attendance Logs' fromTime/toTime use. Converted to UTC "HH:mm"
  // only when building serverFilter, right before the request.
  const [timeFrom,   setTimeFrom]   = useState('');
  const [timeTo,     setTimeTo]     = useState('');

  const [selectedForDelete, setSelectedForDelete] = useState([]);
  const [selectingAllIncidents, setSelectingAllIncidents] = useState(false);
  const deleteSelectionRequest = useRef(0);
  const [deleting, setDeleting] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteAllConfirmOpen, setDeleteAllConfirmOpen] = useState(false);
  const [selectedForResolve, setSelectedForResolve] = useState(() => new Set());
  const [pageScopePage, setPageScopePage] = useState(null);
  const [resolveMenuOpen, setResolveMenuOpen] = useState(false);
  const [resolveMenuStep, setResolveMenuStep] = useState('actions');
  const [scopeAction, setScopeAction] = useState('resolve');
  const [reportScope, setReportScope] = useState(null);
  const [reportResolveOpen, setReportResolveOpen] = useState(false);
  const [reportDescription, setReportDescription] = useState('');
  const [reportResolveError, setReportResolveError] = useState('');
  const [resolveMenuLayout, setResolveMenuLayout] = useState({ left: 0, width: 292 });
  const [resolveMode, setResolveMode] = useState(null);
  const [resolveConfirm, setResolveConfirm] = useState(null);
  const [resolvingBulk, setResolvingBulk] = useState(false);
  const [resolveSuccessAnimating, setResolveSuccessAnimating] = useState(false);
  const resolveMenuRef = useRef(null);
  const resolveSuccessTimerRef = useRef(null);

  // The plate controls only make sense once the selection is limited to
  // detection types that actually carry a vehicle number.
  const showsVehicleControls = useMemo(
    () => detTypes.size > 0 && [...detTypes].every((t) => PLATE_BEARING_TYPES.includes(t)),
    [detTypes]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedVehicleSearch(vehicleSearch);
      // Batched with the term itself, so page 3 → page 0 costs one fetch.
      setPage(0);
    }, 400);
    return () => clearTimeout(t);
  }, [vehicleSearch]);

  // Leaving Vehicle Detection drops the plate filters rather than silently
  // applying them to a selection they can't match.
  useEffect(() => {
    if (showsVehicleControls) return;
    setVehicleSearch('');
    setDebouncedVehicleSearch('');
    setTagStatus('');
  }, [showsVehicleControls]);

  // Same-day time window only (no overnight/wrap support) — From must be at
  // or before To in local 12-hour terms. Parsed on today's date purely to
  // compare minutes-of-day; the actual date is irrelevant and never sent.
  const timeRangeError = useMemo(() => {
    // A half-set window (only From or only To) can't be applied — the backend
    // needs both bounds, and sending one alone silently returned zero results.
    if (timeFrom && !timeTo) return 'Select a "To" time to apply the time range.';
    if (!timeFrom && timeTo) return 'Select a "From" time to apply the time range.';
    if (!timeFrom || !timeTo) return '';
    const from = moment(timeFrom, ['hh:mm A', 'h:mm A'], true);
    const to = moment(timeTo, ['hh:mm A', 'h:mm A'], true);
    if (!from.isValid() || !to.isValid()) return '';
    return from.isAfter(to) ? '"To" must be the same time as or later than "From".' : '';
  }, [timeFrom, timeTo]);

  // Nudge the user when only one side of the window is filled — the range
  // stays inactive until both are picked, so without this the results just
  // silently don't change.
  useEffect(() => {
    if ((timeFrom && !timeTo) || (!timeFrom && timeTo)) {
      toast.info(`Select ${timeFrom ? 'a "To"' : 'a "From"'} time to apply the time range.`);
    }
  }, [timeFrom, timeTo]);

  const serverFilter = useMemo(() => {
    const f = {};
    if (ctxLoc)            f.location           = ctxLoc;
    if (detTypes.size) {
      f.incidentTypeFilter = [...detTypes].flatMap(type => {
        if (type === PERSON_MOVEMENT_FILTER) {
          const { incidentTypes } = PERSON_MOVEMENT_MODES.find(mode => mode.value === movementMode);
          return incidentTypes.length ? incidentTypes : NO_MOVEMENT_INCIDENTS;
        }
        if (type !== DOOR_ACCESS_FILTER) return type === 'unauthorizedAccess' ? 'incidentCenterIntrusion' : type;
        return doorAccessMode === 'all' ? DOOR_ACCESS_MODES.slice(1).map(mode => mode.value) : doorAccessMode;
      });
    }
    if (showsStockMode && stockMode) f.incidentMode = stockMode;
    if (showsCashZoneRole && zoneRole) f.zoneRole = zoneRole;
    f.startDate = dateFrom;
    f.endDate = dateTo;
    if (nvrIds.length)     f.nvrId              = nvrIds;
    if (channelIds.length) f.channelId          = channelIds;
    if (deptIds.length)    f.department         = deptIds;
    if (locIds.length)     f.location           = locIds;
    if (sevSet.size)       f.severity           = [...sevSet];
    // The default feed contains only new incidents. Reported and resolved
    // incidents remain available through their dedicated status tabs.
    f.statusFilter = statusSet.size
      ? [...statusSet]
      : ['new'];
    if (showsVehicleControls) {
      if (debouncedVehicleSearch.trim()) f.search = debouncedVehicleSearch.trim();
      if (tagStatus) f.tagStatus = tagStatus;
    }
    // Time-of-day window: convert the browser-local 12-hour picks to UTC
    // "HH:mm" here, right before the request — the backend only ever sees
    // UTC and applies the window to every day in the range independently.
    // Withheld entirely while From/To is invalid (To before From) so an
    // in-progress bad selection never reaches the API silently.
    if (!timeRangeError) {
      const toUtcHHmm = (localTime) => {
        if (!localTime) return null;
        const parsed = moment(localTime, ['hh:mm A', 'h:mm A'], true);
        return parsed.isValid() ? parsed.utc().format('HH:mm') : null;
      };
      const utcFrom = toUtcHHmm(timeFrom);
      const utcTo = toUtcHHmm(timeTo);
      if (utcFrom) f.fromTime = utcFrom;
      if (utcTo) f.toTime = utcTo;
    }
    return f;
  }, [ctxLoc, detTypes, doorAccessMode, movementMode, dateFrom, dateTo, nvrIds, channelIds, deptIds, locIds, sevSet, statusSet, showsVehicleControls, debouncedVehicleSearch, tagStatus, timeFrom, timeTo, timeRangeError, showsStockMode, stockMode, showsCashZoneRole, zoneRole]);

  const isResolvedView = statusSet.size === 1 && statusSet.has('resolved');
  const isReportedView = statusSet.size === 1 && statusSet.has('reported');
  const hasBothStatusFilters = statusSet.has('resolved') && statusSet.has('reported');

  const stats = useApi(
    () => fetchIncidentStats({ ...serverFilter, useAccountTimezone: true }),
    [timezone, JSON.stringify(serverFilter)],
    { pollMs: 60000, pollSilent: true }
  );
  const types = useApi(() => fetchDetectionTypes({ includeDoorAccess: true }), []);
  const grid  = useApi(
    () => fetchIncidents({ skip: page * pageSize, limit: pageSize }, serverFilter),
    [page, pageSize, timezone, JSON.stringify(serverFilter)]
  );
  // The grid intentionally excludes reported and resolved incidents in the default view,
  // so its status counts cannot be used for the Resolved KPI: `resolved: 0`
  // is a valid count for that filtered page, not the global resolved count.
  // Keep a small all-status summary request for the KPI and status controls.
  const statusSummary = useApi(
    () => fetchIncidents(
      { skip: 0, limit: 1 },
      { ...serverFilter, statusFilter: ALL_INCIDENT_STATUSES },
    ),
    [timezone, JSON.stringify(serverFilter)],
    { pollMs: 60000, pollSilent: true },
  );

  const items = useMemo(() => grid.data?.items || [], [grid.data]);
  const sortedListItems = useMemo(() => {
    if (!listSort.field) return items;
    const valueFor = (item) => {
      switch (listSort.field) {
        case 'incident': return labels.event(item.incidentType || item.displayName, item.incidentName);
        case 'camera': return item.channelData?.customName || item.channelData?.name || '';
        case 'issueCount': return Number.isInteger(item.violationCount) ? item.violationCount : item.violations?.length || 0;
        case 'violation': return item.violations?.[0]?.categoryName || item.violations?.[0]?.category || '';
        case 'zone': return item.zoneName || item.zone || '';
        case 'severity': return ({ low: 1, moderate: 2, medium: 2, high: 3, critical: 4 })[String(item.severity || '').toLowerCase()] || 0;
        case 'status': return item.resolved ? 'Resolved' : item.report?.status ? 'Reported' : 'New';
        case 'time': return new Date(item.timeOfIncident || item.createdAt || 0).getTime() || 0;
        case 'departmentName':
        case 'shiftName': return incidentListColumnValue(item, listSort.field) || '';
        default: return item[listSort.field] ?? '';
      }
    };
    return [...items].sort((a, b) => {
      const left = valueFor(a), right = valueFor(b);
      const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' });
      return listSort.direction === 'asc' ? comparison : -comparison;
    });
  }, [items, listSort, labels]);
  const toggleListSort = (field) => setListSort((current) => ({ field, direction: current.field === field && current.direction === 'asc' ? 'desc' : 'asc' }));
  const sortHeader = (label, field) => {
    const active = listSort.field === field;
    const SortIcon = active ? (listSort.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
    return <span role="columnheader"><button type="button" onClick={() => toggleListSort(field)} title={`Sort visible page by ${label}`} aria-label={`Sort by ${label}${active ? `, ${listSort.direction}ending` : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0, border: 0, background: 'none', color: active ? 'var(--blue)' : 'var(--tx)', font: 'inherit', fontWeight: 900, letterSpacing: 'inherit', textTransform: 'inherit', cursor: 'pointer', textAlign: 'left' }}>{label}<SortIcon size={12} strokeWidth={1.9} style={{ opacity: active ? 1 : 0.6, flexShrink: 0 }} /></button></span>;
  };
  const visibleTypes = detTypes.size ? [...detTypes] : [...new Set(items.map((item) => item.incidentType))];
  const hasLateArrivals = items.some((item) => item.incidentType === 'lateArrival');
  const hasMixedTimes = hasLateArrivals && items.some((item) => item.incidentType !== 'lateArrival');
  const listTimeLabel = hasMixedTimes ? `Incident / ${IN_TIME_LABEL}` : hasLateArrivals ? IN_TIME_LABEL : 'Time of Incident';
  const detailColumns = incidentListDetailsFor(visibleTypes, items);
  const showDescriptionColumn = items.some((item) => (
    [CASH_MOVEMENT_INCIDENT, 'sackLoadingUnloadingDetection', 'uniformDetection', 'machineOpsDetection', 'machinePersonAbsence', 'potentialTheft', 'personPostureDetection', 'personSittingOnCan', 'cansStackDetection'].includes(item?.incidentType)
    && String(item?.description || '').trim()
  ));
  const listColumns = incidentListColumns(detailColumns, showDescriptionColumn);
  const listMinWidth = incidentListMinWidth(detailColumns, showDescriptionColumn);
  // Preserve the selected incident's identity when resolving removes it from
  // the active feed. The grid still refreshes normally behind the viewer.
  const lightboxItemIndex = lightboxIncident
    ? items.findIndex((item) => (item._id || item.id) === (lightboxIncident._id || lightboxIncident.id))
    : -1;
  const lightboxItem = lightboxItemIndex >= 0 ? items[lightboxItemIndex] : lightboxIncident;
  const lightboxNavigationIndex = lightboxItemIndex >= 0
    ? lightboxItemIndex
    : Math.min(lightboxIndex ?? 0, items.length);
  const selectLightboxIncident = (index) => {
    if (!items[index]) return;
    setLightboxIndex(index);
    setLightboxIncident(items[index]);
    setLastViewedIncidentId(items[index]._id || items[index].id);
    setLastViewedGlobalIndex(page * pageSize + index);
  };
  const closeLightbox = () => {
    setLightboxIndex(null);
    setLightboxIncident(null);
    setLastViewedPulse((pulse) => pulse + 1);
  };
  useEffect(() => {
    if (lightboxIndex == null || lightboxItemIndex < 0) return;
    setLightboxIncident(items[lightboxItemIndex]);
    setLightboxIndex(lightboxItemIndex);
  }, [items, lightboxItemIndex, lightboxIndex]);

  useEffect(() => {
    localStorage.setItem('incident_center_view', viewMode);
  }, [viewMode]);

  const refreshIncidentData = useCallback(() => {
    grid.refetch({ silent: true });
    stats.refetch({ silent: true });
    statusSummary.refetch({ silent: true });
  }, [grid, stats, statusSummary]);

  const handleExport = useCallback(async (format) => {
    if (exportingFormat || !grid.data?.totalCount) return;
    setExportingFormat(format);
    try {
      await exportIncidentCenter(format, serverFilter, { viewMode, labels });
    } catch (err) {
      console.error('Incident Center export failed:', err);
      toast.error(`Failed to export ${format === 'excel' ? 'Excel' : 'PDF'}`);
    } finally {
      setExportingFormat('');
    }
  }, [exportingFormat, grid.data?.totalCount, serverFilter, viewMode, labels]);

  const handleResolvedChange = useCallback((incidentId, resolved, savedIncident) => {
    const updateIncident = (item) => {
      if (!item || (item._id || item.id) !== incidentId) return item;
      // Merge the server document while keeping joined camera/NVR details.
      return { ...item, ...savedIncident, resolved };
    };
    const previousIncident = grid.data?.items?.find((item) => (item._id || item.id) === incidentId);
    const statusOf = (item) => item?.resolved ? 'resolved' : item?.report?.status === true ? 'reported' : 'new';
    const previousStatus = statusOf(previousIncident);
    const updatedIncident = updateIncident(previousIncident);
    const nextStatus = statusOf(updatedIncident);
    setLinkedIncident(updateIncident);
    setLightboxIncident(updateIncident);
    grid.setData((prev) => {
      if (!prev?.items) return prev;
      return {
        ...prev,
        items: prev.items.map(updateIncident),
        counts: previousIncident && previousStatus !== nextStatus && prev.counts?.status
          ? {
              ...prev.counts,
              status: {
                ...prev.counts.status,
                [previousStatus]: Math.max(0, Number(prev.counts.status[previousStatus] || 0) - 1),
                [nextStatus]: Number(prev.counts.status[nextStatus] || 0) + 1,
              },
            }
          : prev.counts,
      };
    });
    statusSummary.setData((prev) => {
      if (!prev?.counts?.status || !previousIncident || previousStatus === nextStatus) return prev;
      return {
        ...prev,
        counts: {
          ...prev.counts,
          status: {
            ...prev.counts.status,
            [previousStatus]: Math.max(0, Number(prev.counts.status[previousStatus] || 0) - 1),
            [nextStatus]: Number(prev.counts.status[nextStatus] || 0) + 1,
          },
        },
      };
    });
    stats.setData((prev) => {
      if (!prev) return prev;
      const delta = resolved ? 1 : -1;
      return {
        ...prev,
        totalAlerts: Math.max(0, Number(prev.totalAlerts || 0) - delta),
        incidentsResolved: Math.max(0, Number(prev.incidentsResolved || 0) + delta),
      };
    });
    // Keep the optimistic KPI update visible. Refetching immediately here can
    // win a race with the just-written incident and put the Resolved card back
    // at zero until the next poll. The normal poll and the grid refresh below
    // reconcile it with the server shortly afterwards.
    grid.refetch({ silent: true });
  }, [grid, stats, statusSummary]);

  const totalCount = grid.data?.totalCount ?? 0;
  // Only a successful, settled response establishes an empty result. Loading
  // and failed requests must not look like a confirmed absence of incidents.
  const noIncidents = !!grid.data && !grid.loading && !grid.error && totalCount === 0 && items.length === 0;
  const resolveDisabled = resolvingBulk || !items.length;
  useEffect(() => { if (resolveDisabled) setResolveMenuOpen(false); }, [resolveDisabled]);
  useLayoutEffect(() => {
    if (!resolveMenuOpen || resolveDisabled) return;
    const trigger = resolveMenuRef.current;
    const toolbar = trigger?.closest('.vq-inc-toolbar');
    if (!toolbar) return;
    const updatePosition = () => {
      const triggerRect = trigger.getBoundingClientRect();
      const toolbarRect = toolbar.getBoundingClientRect();
      const width = Math.min(292, Math.max(0, toolbarRect.width - 32));
      const left = Math.max(toolbarRect.left + 16 - triggerRect.left,
        Math.min(0, toolbarRect.right - 16 - triggerRect.left - width));
      setResolveMenuLayout({ left, width });
    };
    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    observer.observe(trigger);
    observer.observe(toolbar);
    window.addEventListener('resize', updatePosition);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updatePosition);
    };
  }, [resolveMenuOpen, resolveDisabled]);
  const pages      = Math.max(1, Math.ceil(totalCount / pageSize));

  const currentPageIds = useMemo(
    () => items.map((item) => item._id || item.id).filter(Boolean),
    [items]
  );
  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (resolveMenuRef.current && !resolveMenuRef.current.contains(event.target)) {
        setResolveMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => () => clearTimeout(resolveSuccessTimerRef.current), []);

  // Running total of everything shown up to and including this page — 12, 24,
  // 36 … — instead of a flat per-page count that reads the same on every page.
  const shownCount = num(page * pageSize + items.length);

  // Delete-selection is scoped to whatever page is currently loaded — same
  // reasoning as client's Incidents page: deleteIncidents takes an explicit
  // id list, not a filter, so carrying stale selections across a page change
  // would silently delete incidents the user can no longer see.
  // A filter change invalidates selected IDs. Pagination only clears the
  // temporary page-wide scope; manually selected incident IDs are preserved so
  // users can build a selection across pages without selecting a whole new
  // page accidentally.
  useEffect(() => {
    deleteSelectionRequest.current += 1;
    setSelectingAllIncidents(false);
    setSelectedForDelete([]);
    setSelectedForResolve(new Set());
    setPageScopePage(null);
    setResolveMode(null);
  }, [pageSize, JSON.stringify(serverFilter)]);

  // `page` scope belongs only to the page where it was chosen. Keep explicit
  // checkbox selections, but do not carry the page-wide visual selection to
  // the next page.
  useEffect(() => {
    if (pageScopePage === page && selectedForResolve.size === currentPageIds.length && currentPageIds.length > 0 && currentPageIds.every((id) => selectedForResolve.has(id))) {
      setResolveMode('page');
    } else {
      setResolveMode((mode) => mode === 'page' ? null : mode);
    }
  }, [page, pageScopePage, currentPageIds, selectedForResolve]);

  const handleToggleSelectForDelete = useCallback((id) => {
    if (selectingAllIncidents || deleting || deletingAll) return;
    setSelectedForDelete((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, [selectingAllIncidents, deleting, deletingAll]);

  const allOnPageSelected = items.length > 0 && items.every((item) => selectedForDelete.includes(item._id || item.id));

  const handleToggleSelectAll = () => {
    if (selectingAllIncidents || deleting || deletingAll) return;
    const pageIds = items.map((item) => item._id || item.id).filter(Boolean);
    setSelectedForDelete((prev) => {
      if (allOnPageSelected) return prev.filter((id) => !pageIds.includes(id));
      return [...new Set([...prev, ...pageIds])];
    });
  };

  const allIncidentsSelected = totalCount > 0 && selectedForDelete.length >= totalCount;

  const handleSelectAllIncidents = async () => {
    if (selectingAllIncidents || deleting || deletingAll || !totalCount) return;
    if (allIncidentsSelected) return;
    const request = ++deleteSelectionRequest.current;
    setSelectingAllIncidents(true);
    try {
      const ids = new Set();
      for (let skip = 0; skip < totalCount;) {
        const { items: batch } = await fetchIncidents({ skip, limit: DELETE_BATCH_SIZE }, serverFilter);
        if (request !== deleteSelectionRequest.current) return;
        if (!batch.length) break;
        for (const item of batch) {
          const id = item._id || item.id;
          if (id) ids.add(id);
        }
        skip += batch.length;
      }
      setSelectedForDelete([...ids]);
    } catch (error) {
      if (request === deleteSelectionRequest.current) toast.error('Unable to select all incidents. Please try again.');
    } finally {
      if (request === deleteSelectionRequest.current) setSelectingAllIncidents(false);
    }
  };

  const handleResolveScope = useCallback((mode) => {
    if (mode === 'page') {
      // Add this page to any IDs already selected on earlier pages. The first
      // page uses the page scope; selecting the same scope on another page
      // becomes an explicit multi-page selection (12 + 12 = 24).
      const next = new Set([...selectedForResolve, ...currentPageIds]);
      setSelectedForResolve(next);
      if (selectedForResolve.size) {
        setPageScopePage(null);
        setResolveMode('selected');
      } else {
        setPageScopePage(page);
        setResolveMode('page');
      }
      return;
    }

    if (mode === 'filtered') {
      // Filtered scope is sent to the API as a filter, so there is no reason
      // to keep page IDs around while it is active.
      setSelectedForResolve(new Set());
      setResolveMode('filtered');
      return;
    }

    // Selecting this radio must not rebuild or clear the user's IDs.
    setResolveMode('selected');
  }, [currentPageIds, page, selectedForResolve]);

  const handleToggleResolveSelection = useCallback((id) => {
    // A checkbox click always operates on the visible selection. If the
    // current scope is page/all, start with the visible page selected and
    // then remove/add the clicked incident. This is what turns a page-wide
    // selection of 12 into a selected-incidents scope of 11.
    const next = new Set(resolveMode === 'page' || resolveMode === 'filtered'
      ? currentPageIds
      : selectedForResolve);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Treat an exact match with the currently loaded page as page scope. This
    // prevents the menu from showing two equivalent choices such as
    // "Selected incidents (12)" and "Current page incidents (12)". The first
    // deselection makes the scope explicit and changes it to "selected".
    const isFullCurrentPage = next.size === currentPageIds.length
      && currentPageIds.every((pageId) => next.has(pageId));
    setSelectedForResolve(isFullCurrentPage ? new Set() : next);
    setResolveMode(next.size ? (isFullCurrentPage ? 'page' : 'selected') : null);
  }, [currentPageIds, resolveMode, selectedForResolve]);

  const openResolveConfirmation = useCallback((mode) => {
    const count = mode === 'selected'
      ? selectedForResolve.size
      : mode === 'page'
        ? currentPageIds.length
        : totalCount;
    if (!count || resolvingBulk) return;
    setResolveMenuOpen(false);
    setResolveConfirm({ mode, count });
  }, [resolvingBulk, currentPageIds.length, selectedForResolve.size, totalCount]);

  const handlePrimaryResolve = useCallback(() => {
    const mode = resolveMode || (selectedForResolve.size > 0 ? 'selected' : 'page');
    openResolveConfirmation(mode);
  }, [openResolveConfirmation, resolveMode, selectedForResolve.size]);

  const openReportResolution = () => {
    const mode = resolveMode || (selectedForResolve.size ? 'selected' : 'page');
    const count = mode === 'selected' ? selectedForResolve.size : mode === 'page' ? currentPageIds.length : totalCount;
    if (!count) return;
    setReportScope({ mode, count, incidentIds: mode === 'selected' ? [...selectedForResolve] : mode === 'page' ? [...currentPageIds] : [] });
    setResolveMenuOpen(false);
    setReportResolveError('');
    setReportDescription('');
    setReportResolveOpen(true);
  };

  const handleConfirmReportResolve = async () => {
    if (resolvingBulk || !reportScope) return;
    const description = reportDescription.trim();
    if (!description) {
      setReportResolveError('Please enter a description');
      return;
    }
    const { mode, count } = reportScope;
    setResolvingBulk(true);
    setReportResolveError('');
    let reportedCount = 0;
    try {
      const ids = [...reportScope.incidentIds];
      if (mode === 'filtered') {
        // Snapshot IDs before writing reports: reporting can remove incidents
        // from the active filter and would make offset pagination skip rows.
        for (let offset = 0; offset < count; offset += 100) {
          const batch = (await fetchIncidents({ skip: offset, limit: 100 }, serverFilter)).items;
          if (!batch.length) break;
          ids.push(...batch.map((item) => item._id || item.id).filter(Boolean));
        }
      }
      for (const id of new Set(ids)) {
        await apiReport(id, description);
        reportedCount += 1;
      }
      toast.success(`${reportedCount} incident${reportedCount === 1 ? '' : 's'} reported`);
      setReportResolveOpen(false);
      setReportScope(null);
      setSelectedForResolve(new Set());
      setResolveMode(null);
      if (!statusSet.size || (statusSet.size === 1 && statusSet.has('new'))) {
        const reportedIds = new Set(ids);
        grid.setData((previous) => previous ? {
          ...previous,
          items: previous.items?.filter((item) => !reportedIds.has(item._id || item.id)) || [],
          totalCount: Math.max(0, Number(previous.totalCount || 0) - reportedCount),
        } : previous);
      }
      grid.refetch();
      stats.refetch();
      statusSummary.refetch();
    } catch (err) {
      setReportResolveError(`${reportedCount} of ${count} reported. ${err?.response?.data?.body?.message || err?.response?.data?.message || 'Unable to report remaining incidents'}.`);
      grid.refetch({ silent: true });
    } finally {
      setResolvingBulk(false);
    }
  };

  const handleConfirmBulkResolve = async () => {
    if (!resolveConfirm || resolvingBulk) return;
    setResolvingBulk(true);
    try {
      const { mode } = resolveConfirm;
      const result = await bulkResolveIncidents({
        mode,
        incidentIds: mode === 'selected'
          ? [...selectedForResolve]
          : mode === 'page'
            ? currentPageIds
            : [],
        filters: serverFilter,
      });
      const resolvedCount = Number(
        result?.resolvedCount ?? result?.body?.resolvedCount ?? result?.data?.resolvedCount ?? 0
      );
      toast.success(`${resolvedCount} incident${resolvedCount === 1 ? '' : 's'} marked as resolved`);
      statusSummary.setData((prev) => {
        if (!prev?.counts?.status || !resolvedCount) return prev;
        return {
          ...prev,
          counts: {
            ...prev.counts,
            status: {
              ...prev.counts.status,
              resolved: Number(prev.counts.status.resolved || 0) + resolvedCount,
            },
          },
        };
      });
      setSelectedForResolve(new Set());
      setResolveMode(null);
      setResolveConfirm(null);
      stats.refetch();
      setResolveSuccessAnimating(true);
      clearTimeout(resolveSuccessTimerRef.current);
      resolveSuccessTimerRef.current = setTimeout(() => {
        setResolveSuccessAnimating(false);
        grid.refetch({ silent: true });
        stats.refetch({ silent: true });
        statusSummary.refetch({ silent: true });
      }, 850);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.response?.data?.body?.message || 'Failed to resolve incidents');
    } finally {
      setResolvingBulk(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      const result = await deleteIncidents(selectedForDelete);
      if (result?.status === 'success' || result?.statusCode === 200 || String(result?.message || '').toLowerCase().includes('success')) {
        toast.success('Incidents deleted successfully');
        setSelectedForDelete([]);
        setDeleteConfirmOpen(false);
        grid.refetch();
        stats.refetch();
        statusSummary.refetch();
      } else {
        toast.error(result?.message || 'Failed to delete incidents');
      }
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || 'Failed to delete incidents');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteAll = async () => {
    if (deletingAll || !totalCount) return;
    setDeletingAll(true);
    try {
      // The backend only exposes delete-by-incidentIds. Fetch every matching
      // ID using the same filters, then reuse that existing endpoint in small
      // batches so the request body stays within safe limits.
      const ids = [];
      let skip = 0;
      while (ids.length < totalCount) {
        const result = await fetchIncidents(
          { skip, limit: DELETE_BATCH_SIZE },
          serverFilter,
        );
        const batchIds = (result?.items || [])
          .map((item) => item._id || item.id)
          .filter(Boolean);
        if (!batchIds.length) break;
        ids.push(...batchIds);
        skip += batchIds.length;
        if (batchIds.length < DELETE_BATCH_SIZE) break;
      }

      const uniqueIds = [...new Set(ids)];
      for (let i = 0; i < uniqueIds.length; i += DELETE_BATCH_SIZE) {
        await deleteIncidents(uniqueIds.slice(i, i + DELETE_BATCH_SIZE));
      }

      toast.success(`${uniqueIds.length} incident${uniqueIds.length === 1 ? '' : 's'} deleted successfully`);
      setSelectedForDelete([]);
      setDeleteAllConfirmOpen(false);
      setPage(0);
      grid.refetch();
      stats.refetch();
      statusSummary.refetch();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.response?.data?.body?.message || 'Failed to delete incidents');
    } finally {
      setDeletingAll(false);
    }
  };

  // Lightbox navigation past the edge of the loaded page: jump `page` to
  // whichever page holds the requested global index and land the lightbox on
  // that incident's offset within it. The grid fetch is driven by `page`, so
  // switching pages re-runs it; navLoading clears once the new items arrive.
  // `page` alone can't tell us whether `items` belongs to the page we asked
  // for: on a fetch error useApi keeps the previous `data`, so `items` would
  // still be the OLD page's array while `page` already points at the new one —
  // landing the lightbox on the wrong incident. Track which page the loaded
  // items actually came from and only settle when the two agree.
  const pendingNavRef = useRef(null);
  const loadedPageRef = useRef(page);
  useEffect(() => { if (!grid.loading && !grid.error) loadedPageRef.current = page; }, [grid.data]);
  useEffect(() => {
    const pending = pendingViewedScroll.current;
    if (!pending || grid.loading || page !== pending.page || pageSize !== pending.size) return;
    const card = [...document.querySelectorAll('[data-incident-card-id]')].find((node) => node.dataset.incidentCardId === String(pending.id));
    if (card) {
      pendingViewedScroll.current = null;
      lastPreviewScroll.current = `${pending.id}:${lastViewedPulse}`;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [grid.data, grid.loading, page, pageSize, viewMode, lastViewedPulse]);

  // Keep the last viewed incident visible after closing the viewer. A larger
  // page size may put that card below the current viewport, so this runs for
  // every page size rather than assuming all rows are already visible.
  useEffect(() => {
    if (lightboxIndex != null || !lastViewedIncidentId || !lastViewedPulse) return;
    const scrollKey = `${lastViewedIncidentId}:${lastViewedPulse}`;
    if (lastPreviewScroll.current === scrollKey) return;
    const frame = requestAnimationFrame(() => {
      const card = [...document.querySelectorAll('[data-incident-card-id]')]
        .find((node) => node.dataset.incidentCardId === String(lastViewedIncidentId));
      if (!card) return;
      lastPreviewScroll.current = scrollKey;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [items, lightboxIndex, lastViewedIncidentId, lastViewedPulse, viewMode]);

  const handleNavigateGlobal = useCallback((globalIdx) => {
    if (globalIdx < 0 || globalIdx >= totalCount) return;
    const targetPage   = Math.floor(globalIdx / pageSize);
    const targetOffset = globalIdx % pageSize;
    if (targetPage === page) {
      if (items[targetOffset]) {
        setLightboxIndex(targetOffset);
        setLightboxIncident(items[targetOffset]);
        setLastViewedIncidentId(items[targetOffset]._id || items[targetOffset].id);
        setLastViewedGlobalIndex(globalIdx);
      }
      return;
    }
    setNavLoading(true);
    pendingNavRef.current = { page: targetPage, offset: targetOffset };
    setPage(targetPage);
  }, [totalCount, pageSize, page, items]);

  useEffect(() => {
    const pending = pendingNavRef.current;
    if (!pending || grid.loading) return;

    // The request failed — `items` still holds the previously-loaded page, so
    // roll `page` back to match. Leaving it on the target page desyncs
    // pageOffset/globalIndex from what's actually displayed: the next arrow
    // press would skip a whole page, and `shownCount` would overstate.
    if (grid.error) {
      pendingNavRef.current = null;
      setNavLoading(false);
      setNavFailedAt(n => n + 1);
      setPage(loadedPageRef.current);
      return;
    }

    // Items for a different page (a superseded or unrelated fetch settled) —
    // keep waiting for the one we actually asked for.
    if (loadedPageRef.current !== pending.page) return;

    pendingNavRef.current = null;
    setNavLoading(false);
    if (items.length) {
      const nextIndex = Math.min(pending.offset, items.length - 1);
      setLightboxIndex(nextIndex);
      setLightboxIncident(items[nextIndex]);
      setLastViewedIncidentId(items[nextIndex]._id || items[nextIndex].id);
      setLastViewedGlobalIndex(pending.page * pageSize + nextIndex);
    } else {
      setNavFailedAt(n => n + 1);
    }
  }, [grid.loading, grid.error, items]);

  const toggleSet = (setter) => (key) =>
    setter((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const hasFilters = !!(detTypes.size || sevSet.size || statusSet.size || customDateRange || nvrIds.length || channelIds.length || deptIds.length || locIds.length || vehicleSearch || tagStatus || timeFrom || timeTo);

  const clearAll = useCallback(() => {
    setDetTypes(new Set());
    setDoorAccessMode('all');
    setMovementMode('all');
    setStockMode('');
    setZoneRole('');
    setSevSet(new Set()); setStatusSet(new Set());
    setDateRange(null);
    setNvrIds([]); setChannelIds([]); setDeptIds([]); setLocIds([]);
    setVehicleSearch(''); setDebouncedVehicleSearch(''); setTagStatus('');
    setTimeFrom(''); setTimeTo('');
    setSelectedForResolve(new Set());
    setResolveMode(null);
    setPage(0);
  }, []);

  const s    = stats.data || {};
  // Keep active filters editable so a zero-result selection never traps the
  // user. Date/detection, Clear and refresh remain available for recovery.
  const additionalFiltersDisabled = noIncidents && !(nvrIds.length || channelIds.length || deptIds.length || locIds.length || timeFrom || timeTo);
  const severityFiltersDisabled = noIncidents && !sevSet.size && !statusSet.size;
  const statusFiltersDisabled = severityFiltersDisabled
    && !(s.incidentsResolved > 0 || statusSummary.data?.counts?.status?.resolved > 0 || statusSummary.data?.counts?.status?.reported > 0);
  const incidentCounts = grid.data?.counts || {};
  const severityCounts = incidentCounts.severity || {};
  const statusCounts = incidentCounts.status || {};
  const allIncidents = statusCounts.all ?? severityCounts.all ?? grid.data?.totalCount;
  const hasExplicitStatusFilter = statusSet.size > 0;
  // With an explicit status tab selected, every KPI must describe that
  // filtered result. In particular, the all-status summary used by the
  // default feed must not leak its resolved total into the Reported tab.
  const resolvedIncidentCount = hasExplicitStatusFilter
    ? Number(statusCounts.resolved ?? 0)
    : Number(statusSummary.data?.counts?.status?.resolved ?? s.incidentsResolved ?? statusCounts.resolved ?? 0);
  const reportedIncidentCount = hasExplicitStatusFilter
    ? Number(statusCounts.reported ?? 0)
    : Number(statusSummary.data?.counts?.status?.reported ?? statusCounts.reported ?? 0);
  // Reported incidents are unresolved too. When the Reported tab is active,
  // show its count in the Unresolved (New) card; for multiple explicit status
  // selections, sum whichever unresolved statuses were selected.
  const unresolvedIncidentCount = hasExplicitStatusFilter
    ? ['new', 'reported']
      .filter((status) => statusSet.has(status))
      .reduce((total, status) => total + Number(statusCounts[status] ?? 0), 0)
    : Number(statusCounts.new ?? s.totalAlerts ?? 0);
  const allKpis = [
    { label: 'Total Incidents',       value: num(allIncidents ?? ((s.totalAlerts ?? 0) + (s.incidentsResolved ?? 0))), color: 'var(--tx)' },
    { label: 'High',                  value: num(severityCounts.high ?? s.criticalAlerts ?? 0), color: 'var(--crit)' },
    { label: 'Unresolved (New)',      value: num(unresolvedIncidentCount), color: 'var(--warn)' },
    { label: 'Resolved',              value: num(resolvedIncidentCount), color: 'var(--ok)' },
    { label: 'Reported',              value: num(reportedIncidentCount), color: 'var(--blue)' },
  ];
  // Status filters control which status KPI cards are visible, not their
  // values. With no status filter selected, keep the complete five-card view;
  // selecting one or both status filters only changes the relevant card set.
  const kpis = allKpis.filter((kpi) => (
    kpi.label !== 'Resolved' || statusSet.size === 0 || statusSet.has('resolved')
  ) && (
    kpi.label !== 'Reported' || statusSet.size === 0 || statusSet.has('reported')
  ));

  const typeOptions = useMemo(() => {
    const raw = Array.isArray(types.data) ? types.data : [];
    const options = raw.flatMap((t) => {
      const v = t.incidentType || t.type || t.value || t;
      if ([DOOR_ACCESS_FILTER, 'authorizedAccess', 'doorAccessUnauthorized', ...PERSON_MOVEMENT_INCIDENT_TYPES].includes(v)) return [];
      if (v === 'unauthorizedAccess') return { value: v, label: 'Intrusion Detection' };
      return { value: v, label: labels.label(v) };
    });
    if (raw.some(type => type.incidentType === 'doorAccess' || type.incidentType === 'authorizedAccess' || type.incidentType === 'doorAccessUnauthorized')) {
      options.push({ value: DOOR_ACCESS_FILTER, label: 'Door Access' });
    }
    if (logsConfig?.movementLogs || raw.some(type => PERSON_MOVEMENT_INCIDENT_TYPES.includes(type.incidentType || type.type || type.value || type))) {
      options.push({ value: PERSON_MOVEMENT_FILTER, label: 'Person Movement' });
    }
    return options;
  }, [types.data, labels, logsConfig?.movementLogs]);
  const movementModeInfo = detTypes.has(PERSON_MOVEMENT_FILTER) ? PERSON_MOVEMENT_MODES.find(mode => mode.value === movementMode) : null;

  return (
    <div ref={pageRef} className="vq-inc-page" style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 20, background: 'var(--bg0)', minHeight: '100%', overflow: isPageFS ? 'auto' : undefined }}>
      <style>{`
        .vq-inc-toolbar .vq-inc-filter-trigger:disabled,
        .vq-inc-toolbar .vq-inc-chip:disabled,
        .vq-inc-toolbar select:disabled {
          background: var(--bg2) !important;
          border-color: var(--bd2) !important;
          color: var(--tx2) !important;
          box-shadow: none !important;
          opacity: .45 !important;
          cursor: not-allowed !important;
        }
        .vq-inc-toolbar .vq-inc-chip[aria-pressed='true']:disabled,
        .vq-inc-toolbar .vq-inc-resolve:disabled {
          background: var(--tx3) !important;
          border-color: transparent !important;
          color: #fff !important;
          opacity: .45 !important;
          cursor: not-allowed !important;
        }
        .vq-inc-date-control > div { width: 276px; max-width: 100%; }
        .vq-inc-date-control > div > button { height: 36px; }
        .vq-inc-toolbar[data-empty='true'] .vq-inc-detection-control > div:first-child,
        .vq-inc-toolbar[data-empty='true'] .vq-inc-date-control > div > button,
        .vq-inc-toolbar[data-empty='true'] .vq-inc-refresh-control > div > div:first-child,
        .vq-inc-toolbar[data-empty='true'] .vq-inc-view-controls {
          opacity: .5;
        }
        .vq-inc-toolbar button:focus-visible,
        .vq-inc-recovery:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
        .vq-inc-list-row:last-child { border-bottom: 0 !important; }
        .vq-inc-list-row:not(.is-selected):hover { background: var(--bg2) !important; }
        .vq-inc-display-button[aria-pressed='true'] {
          background: var(--blue) !important;
          border-color: var(--blue) !important;
          color: #fff !important;
        }
        @keyframes vq-resolve-success {
          0% { opacity: 0; transform: translateY(-2px) scale(.98); }
          35% { opacity: 1; transform: translateY(0) scale(1.02); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @media (max-width: 1024px) {
          .vq-inc-kpis { grid-template-columns: repeat(2,1fr) !important; }
        }
        @media (max-width: 640px) {
          .vq-inc-page { padding: 14px 12px !important; }
          .vq-inc-kpis { grid-template-columns: 1fr !important; }
          .vq-inc-pagination-row { grid-template-columns: 1fr !important; justify-items: center; }
          .vq-inc-pagination-summary { justify-self: start !important; }
          .vq-inc-datepicker, .vq-inc-multiselect, .vq-inc-filterspopover {
            width: calc(100vw - 24px) !important; max-width: calc(100vw - 24px) !important;
          }
        }
        @media (max-width: 480px) {
          .vq-inc-navbtn { width: 36px !important; height: 36px !important; }
        }
        @media (max-width: 900px) {
          /* The angled clip-path and wide gutters eat the whole viewport on
             small screens — stack the panel's blocks and tighten the padding. */
          .vq-inc-panel-inner { gap: 16px !important; padding: 18px 22px !important; }
          .vq-inc-panel-inner h1 { font-size: 18px !important; }
        }
        @media (max-width: 640px) {
          .vq-inc-panel { bottom: 12px !important; left: 12px !important; max-width: calc(100% - 24px) !important; }
          .vq-inc-panel-body { clip-path: none !important; }
          .vq-inc-panel-inner { flex-direction: column !important; padding: 14px 16px !important; width: auto !important; }
        }
      `}</style>

      {/* ── KPI row ─────────────────────────────────────────────────────────── */}
      <div data-tour="incidents-kpis" className="vq-inc-kpis" style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, kpis.length)}, minmax(0, 1fr))`, gap: 16 }}>
        {kpis.map((k) => (
          <div key={k.label} style={{
            background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 12,
            padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 4,
            boxShadow: '0 1px 3px rgba(0,0,0,.07)', minWidth: 0,
          }}>
            <div style={{ fontSize: 11.5, color: 'var(--tx2)', fontWeight: 500 }}>{k.label}</div>
            <div style={{ fontSize: 26, fontWeight: 700, color: k.color, lineHeight: 1 }}>
              {stats.loading && !stats.data && !grid.data ? '—' : k.value}
            </div>
          </div>
        ))}
      </div>

      {/* ── Filter bar — everything on one wrapping line ─────────────────────── */}
      <div className="vq-inc-toolbar" data-empty={noIncidents} style={{
        background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 12,
        padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        boxShadow: '0 1px 3px rgba(0,0,0,.07)',
      }}>
        {/* Detection multi-select */}
        <MultiSelect
          options={typeOptions}
          selected={detTypes}
          onChange={(next) => {
            setDetTypes(next);
            if (!next.has(DOOR_ACCESS_FILTER)) setDoorAccessMode('all');
            if (!next.has(PERSON_MOVEMENT_FILTER)) setMovementMode('all');
            if (!next.has(STOCK_INCIDENT_TYPE)) setStockMode('');
            if (!next.has(CASH_MOVEMENT_INCIDENT)) setZoneRole('');
            setPage(0);
          }}
          placeholder="Select Incident"
        />
        {detTypes.has(DOOR_ACCESS_FILTER) && (
          <div role="group" aria-label="Door Access type" className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] p-1">
            {DOOR_ACCESS_MODES.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={doorAccessMode === value}
                onClick={() => { setDoorAccessMode(value); setPage(0); }}
                className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold ${doorAccessMode === value
                  ? 'bg-[var(--blue)] text-white'
                  : 'text-[var(--tx2)] hover:bg-[var(--bg3)]'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
        {movementModeInfo && (
          <div role="group" aria-label="Person Movement tracking mode" className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] p-1">
            {PERSON_MOVEMENT_MODES.map(({ value, label, Icon }) => (
              <button key={value} type="button" aria-pressed={movementMode === value}
                onClick={() => { setMovementMode(value); setPage(0); }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${movementMode === value
                  ? 'bg-[var(--blue)] text-white'
                  : 'text-[var(--tx2)] hover:bg-[var(--bg3)]'}`}>
                {Icon && <Icon size={14} aria-hidden="true" />}
                {label}
              </button>
            ))}
          </div>
        )}
        {showsStockMode && (
          <StockModeFilter value={stockMode} onChange={(mode) => {
            setStockMode(mode);
            setPage(0);
          }} />
        )}
        {showsCashZoneRole && <CashZoneRoleSelect filter value={zoneRole} onChange={value => { setZoneRole(value); setPage(0); }} />}

        {/* Date range */}
        <div className="vq-inc-date-control">
          <PresetDateRangePicker
          portalContainer={isPageFS ? pageRef.current : undefined}
          startDate={dateFrom}
          endDate={dateTo}
          maxDate={defaultRange.endDate}
          onRangeChange={({ start, end }) => {
            const toDay = (date) => moment(date).format('YYYY-MM-DD');
            setDateRange(start || end
              ? { startDate: toDay(start || end), endDate: toDay(end || start) }
              : null);
            setPage(0);
          }}
          />
        </div>

        {/* Additional filters popover */}
        <FiltersPopover
          nvrIds={nvrIds}         setNvrIds={v => { setNvrIds(v); setPage(0); }}
          channelIds={channelIds} setChannelIds={v => { setChannelIds(v); setPage(0); }}
          deptIds={deptIds}       setDeptIds={v => { setDeptIds(v); setPage(0); }}
          locIds={locIds}         setLocIds={v => { setLocIds(v); setPage(0); }}
          fromTime={timeFrom}     setFromTime={v => { setTimeFrom(v); setPage(0); }}
          toTime={timeTo}         setToTime={v => { setTimeTo(v); setPage(0); }}
          timeRangeError={timeRangeError}
          disabled={additionalFiltersDisabled}
        />

        {/* Vehicle Detection only: search by plate or tagged user name, plus
            the all/tagged/untagged filter. Both are hidden for detection types
            that carry no vehicle number, where they'd match nothing. */}
        {showsVehicleControls && (!noIncidents || vehicleSearch || tagStatus) && (
          <>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={14}
                style={{ position: 'absolute', left: 10, color: 'var(--tx3)', pointerEvents: 'none' }}
              />
              <input
                value={vehicleSearch}
                onChange={(e) => setVehicleSearch(e.target.value)}
                placeholder="Search plate or tagged user"
                style={{
                  ...filterInput,
                  cursor: 'text',
                  paddingLeft: 30,
                  paddingRight: vehicleSearch ? 28 : 12,
                  minWidth: 220,
                }}
              />
              {vehicleSearch && (
                <button
                  onClick={() => setVehicleSearch('')}
                  title="Clear search"
                  style={{ position: 'absolute', right: 6, display: 'flex', alignItems: 'center', background: 'none', border: 'none', color: 'var(--tx3)', cursor: 'pointer', padding: 2 }}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <TagStatusFilter
              value={tagStatus}
              onChange={(v) => { setTagStatus(v); setPage(0); }}
            />
          </>
        )}

        {hasFilters && (
          <button onClick={clearAll} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: '#fff', background: 'var(--crit)', border: '1px solid var(--crit)', borderRadius: 7, cursor: 'pointer', padding: '5px 10px' }}>
            <X size={13} /> Clear
          </button>
        )}

        <div style={{ width: 1, height: 20, background: 'var(--bd2)' }} />

        {/* Severity chips */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            onClick={() => { setSevSet(new Set()); setStatusSet(new Set()); setPage(0); }}
            className="vq-inc-chip"
            disabled={severityFiltersDisabled}
            aria-pressed={!sevSet.size && !statusSet.size}
            title={severityFiltersDisabled ? 'No incidents available to filter.' : undefined}
            style={{ ...chip(!sevSet.size && !statusSet.size), padding: '5px 16px' }}
          >
            All
          </button>
          {SEVERITIES.map((x) => (
            <button key={x.key}
              onClick={() => { toggleSet(setSevSet)(x.key); setPage(0); }}
              className="vq-inc-chip"
              disabled={severityFiltersDisabled}
              aria-pressed={sevSet.has(x.key)}
              title={severityFiltersDisabled ? 'No incidents available to filter.' : undefined}
              style={chip(sevSet.has(x.key), x.key === 'high' ? 'var(--crit)' : x.key === 'moderate' ? 'var(--warn)' : '#6b7796')}
            >
              {x.label}
            </button>
          ))}
        </div>

        <div style={{ width: 1, height: 20, background: 'var(--bd2)' }} />

        {/* Status chips */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {STATUSES.map((x) => (
            <button key={x.key}
              onClick={() => { toggleSet(setStatusSet)(x.key); setPage(0); }}
              className="vq-inc-chip"
              disabled={statusFiltersDisabled}
              aria-pressed={statusSet.has(x.key)}
              title={statusFiltersDisabled ? 'No incidents available to filter.' : undefined}
              style={chip(statusSet.has(x.key), x.key === 'reported' ? 'var(--warn)' : x.key === 'new' ? 'var(--crit)' : 'var(--ok)')}
            >
              {x.label}
            </button>
          ))}
        </div>

        {!hasBothStatusFilters && (
          <>
            {/* Bulk resolve controls stay in the existing toolbar so they do not
                add a second, visually heavy action row above the grid. */}
            <div style={{ width: 1, height: 20, background: 'var(--bd2)' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
          <div ref={resolveMenuRef} style={{ position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'stretch' }}>
              <button
                type="button"
                className="vq-inc-resolve"
                onClick={() => { setResolveMenuStep('actions'); setResolveMenuOpen((open) => !open); }}
                disabled={resolveDisabled}
                title={!items.length ? 'No incidents available to resolve.' : undefined}
                aria-expanded={resolveMenuOpen && !resolveDisabled}
                style={{ display: 'flex', alignItems: 'center', fontSize: 11.5, fontWeight: 700, color: '#fff', background: 'linear-gradient(135deg, #16c978, #00b85c)', border: '1px solid #16c978', borderRight: '1px solid rgba(255,255,255,.4)', borderRadius: '9px 0 0 9px', padding: '7px 12px', cursor: resolvingBulk || !items.length ? 'not-allowed' : 'pointer', opacity: resolvingBulk || !items.length ? 0.65 : 1, whiteSpace: 'nowrap', boxShadow: '0 3px 9px rgba(16,185,129,.18)' }}
              >
                {resolvingBulk
                  ? 'Resolving…'
                  : resolveMode === 'filtered'
                    ? `Incident Actions (${num(totalCount)})`
                    : resolveMode === 'page'
                      ? `Incident Actions (${num(currentPageIds.length)})`
                      : resolveMode === 'selected'
                        ? `Incident Actions (${num(selectedForResolve.size)})`
                        : selectedForResolve.size > 0
                          ? `Incident Actions (${num(selectedForResolve.size)})`
                        : 'Incident Actions'}
              </button>
              <button
                type="button"
                className="vq-inc-resolve"
                aria-label="Choose incident action"
                onClick={() => { setResolveMenuStep('actions'); setResolveMenuOpen((open) => !open); }}
                disabled={resolveDisabled}
                title={!items.length ? 'No incidents available to resolve.' : undefined}
                aria-expanded={resolveMenuOpen && !resolveDisabled}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: '#00b85c', border: '1px solid #16c978', borderLeft: 0, borderRadius: '0 9px 9px 0', padding: '0 9px', cursor: resolveDisabled ? 'not-allowed' : 'pointer', opacity: resolvingBulk ? 0.65 : 1 }}
              >
                <ChevronDown size={13} />
              </button>
            </div>
            {resolveMenuOpen && !resolveDisabled && (
              <div style={{ position: 'absolute', top: 'calc(100% + 8px)', ...resolveMenuLayout, boxSizing: 'border-box', zIndex: 300, padding: 10, background: 'var(--bg1solid)', border: '1px solid var(--bd)', borderRadius: 14, boxShadow: '0 16px 38px rgba(15,23,42,.2), 0 3px 8px rgba(15,23,42,.08)' }}>
                {resolveMenuStep === 'actions' ? (
                  <div style={{ display: 'grid', gap: 7 }}>
                    <div style={{ padding: '3px 5px 4px', color: 'var(--tx3)', fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>Choose an action</div>
                    {!isResolvedView && <button type="button" onClick={() => { setScopeAction('resolve'); setResolveMenuStep('scope'); }} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px', border: '1px solid var(--bd)', borderRadius: 10, background: 'var(--bg2)', color: 'var(--tx)', cursor: 'pointer', textAlign: 'left', width: '100%' }}>
                      <span style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(34,197,94,.14)', color: 'var(--ok)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Check size={16} /></span>
                      <span style={{ display: 'grid', gap: 2 }}><span style={{ fontSize: 12.5, fontWeight: 700 }}>Resolve</span><span style={{ fontSize: 10.5, color: 'var(--tx3)' }}>Mark incidents as resolved</span></span>
                      <ChevronRight size={14} style={{ marginLeft: 'auto', color: 'var(--tx3)' }} />
                    </button>}
                    {!isReportedView && <button type="button" onClick={() => { setScopeAction('report'); setResolveMenuStep('scope'); }} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px', border: '1px solid var(--bd)', borderRadius: 10, background: 'var(--bg2)', color: 'var(--tx)', cursor: 'pointer', textAlign: 'left', width: '100%' }}>
                      <span style={{ width: 30, height: 30, borderRadius: 8, background: 'color-mix(in srgb, var(--blue) 14%, transparent)', color: 'var(--blue)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><FileText size={15} /></span>
                      <span style={{ display: 'grid', gap: 2 }}><span style={{ fontSize: 12.5, fontWeight: 700 }}>Report</span><span style={{ fontSize: 10.5, color: 'var(--tx3)' }}>Add a report to incidents</span></span>
                      <ChevronRight size={14} style={{ marginLeft: 'auto', color: 'var(--tx3)' }} />
                    </button>}
                  </div>
                ) : <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '4px 6px 9px' }}>
                  <span style={{ color: 'var(--tx3)', fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>{scopeAction === 'report' ? 'Report scope' : 'Resolve scope'}</span>
                  <button type="button" onClick={() => setResolveMenuStep('actions')} aria-label="Back to incident actions" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '4px 7px', border: '1px solid var(--bd)', borderRadius: 7, background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}><ChevronLeft size={13} /> Back</button>
                </div>
                {resolveMode !== 'filtered' && resolveMode !== 'page' && selectedForResolve.size > 0 && (
                  <label onMouseEnter={(e) => { if (!(resolveMode === 'selected' || (!resolveMode && selectedForResolve.size > 0))) e.currentTarget.style.background = 'rgba(99,102,241,.10)'; }} onMouseLeave={(e) => { if (!(resolveMode === 'selected' || (!resolveMode && selectedForResolve.size > 0))) e.currentTarget.style.background = 'transparent'; }} style={{ display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '11px 10px', borderRadius: 11, background: (resolveMode === 'selected' || (!resolveMode && selectedForResolve.size > 0)) ? 'rgba(34,197,94,.16)' : 'transparent', color: 'var(--tx)', cursor: !resolvingBulk ? 'pointer' : 'not-allowed', fontSize: 12.5, fontWeight: (resolveMode === 'selected' || (!resolveMode && selectedForResolve.size > 0)) ? 650 : 500, transition: 'background .15s' }}>
                    <input type="radio" name="resolve-scope" checked={resolveMode === 'selected' || (!resolveMode && selectedForResolve.size > 0)} onChange={() => handleResolveScope('selected')} disabled={resolvingBulk} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} />
                    <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 7, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: '#22c55e', color: '#fff', fontSize: 11, fontWeight: 700 }}>Sel</span>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span>Selected incidents ({num(selectedForResolve.size)})</span>
                      <span style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--tx3)' }}>{num(selectedForResolve.size)} saved across pages</span>
                    </span>
                  </label>
                )}
                <label onMouseEnter={(e) => { if (resolveMode !== 'page') e.currentTarget.style.background = 'rgba(99,102,241,.10)'; }} onMouseLeave={(e) => { if (resolveMode !== 'page') e.currentTarget.style.background = 'transparent'; }} style={{ display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '11px 10px', borderRadius: 11, background: resolveMode === 'page' ? 'rgba(34,197,94,.16)' : 'transparent', color: items.length ? 'var(--tx)' : 'var(--tx3)', cursor: items.length && !resolvingBulk ? 'pointer' : 'not-allowed', fontSize: 12.5, fontWeight: resolveMode === 'page' ? 650 : 500, transition: 'background .15s' }}>
                  <input
                    type="radio"
                    name="resolve-scope"
                    checked={resolveMode === 'page'}
                    onChange={() => handleResolveScope('page')}
                    disabled={!items.length || resolvingBulk}
                    style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                  />
                  <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 7, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 11, fontWeight: 700 }}>Pg</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>{selectedForResolve.size > 0 && resolveMode !== 'page' ? 'Add current page incidents' : 'Current page incidents'} ({num(items.length)})</span>
                    <span style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--tx3)' }}>{selectedForResolve.size > 0 && resolveMode !== 'page' ? 'Add these to saved selection' : `${num(items.length)} incidents shown here`}</span>
                  </span>
                </label>
                <label onMouseEnter={(e) => { if (resolveMode !== 'filtered') e.currentTarget.style.background = 'rgba(99,102,241,.10)'; }} onMouseLeave={(e) => { if (resolveMode !== 'filtered') e.currentTarget.style.background = 'transparent'; }} style={{ display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '11px 10px', borderRadius: 11, background: resolveMode === 'filtered' ? 'rgba(34,197,94,.16)' : 'transparent', color: totalCount ? 'var(--tx)' : 'var(--tx3)', cursor: totalCount && !resolvingBulk ? 'pointer' : 'not-allowed', fontSize: 12.5, fontWeight: resolveMode === 'filtered' ? 650 : 500, transition: 'background .15s' }}>
                  <input
                    type="radio"
                    name="resolve-scope"
                    checked={resolveMode === 'filtered'}
                    onChange={() => handleResolveScope('filtered')}
                    disabled={!totalCount || resolvingBulk}
                    style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                  />
                  <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 7, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 11, fontWeight: 700 }}>All</span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>All incidents ({num(totalCount)})</span>
                    <span style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--tx3)' }}>{num(totalCount)} across every page</span>
                  </span>
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                  <button
                    type="button"
                    onClick={scopeAction === 'report' ? openReportResolution : handlePrimaryResolve}
                    disabled={resolvingBulk || !(resolveMode || selectedForResolve.size)}
                    style={{ width: '100%', padding: '10px 12px', border: 0, borderRadius: 10, background: 'linear-gradient(135deg, #16c978, #00b85c)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: resolvingBulk || !(resolveMode || selectedForResolve.size) ? 'not-allowed' : 'pointer', opacity: resolvingBulk || !(resolveMode || selectedForResolve.size) ? 0.6 : 1, boxShadow: '0 5px 12px rgba(16,185,129,.22)' }}
                  >
                    Apply selection
                  </button>
                  {(resolveMode || selectedForResolve.size > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForResolve(new Set());
                      setResolveMode(null);
                      setResolveMenuOpen(false);
                    }}
                    disabled={resolvingBulk}
                    style={{ width: '100%', padding: '10px 12px', border: 0, borderRadius: 10, background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: resolvingBulk ? 'not-allowed' : 'pointer', boxShadow: '0 5px 12px rgba(239,68,68,.18)' }}
                  >
                    Clear selection
                  </button>
                  )}
                </div>
                </>}
              </div>
            )}
          </div>
            </div>
            {resolveSuccessAnimating && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--ok)', fontSize: 11.5, fontWeight: 600, animation: 'vq-resolve-success .85s ease-out both', whiteSpace: 'nowrap' }}>
                <Check size={13} strokeWidth={3} /> Moving to Resolved…
              </span>
            )}
          </>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div aria-label="Incident view" style={{ display: 'flex', padding: 2, border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg2)' }}>
            <button
              type="button"
              className="vq-inc-display-button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              title="Grid view"
              onClick={() => setViewMode('grid')}
              style={{ width: 29, height: 28, padding: 0, border: '1px solid transparent', borderRadius: 6, background: 'transparent', color: 'var(--tx3)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              className="vq-inc-display-button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              title="List view"
              onClick={() => setViewMode('list')}
              style={{ width: 29, height: 28, padding: 0, border: '1px solid transparent', borderRadius: 6, background: 'transparent', color: 'var(--tx3)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              <List size={14} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={!totalCount || !!exportingFormat}
              title={`Download all filtered incidents as a ${viewMode} view PDF`}
              style={{ height: 34, display: 'flex', alignItems: 'center', gap: 5, padding: '0 10px', borderRadius: 8, border: '1px solid var(--bd)', background: 'var(--bg2)', color: '#ef4444', fontSize: 11.5, fontWeight: 650, cursor: !totalCount || exportingFormat ? 'not-allowed' : 'pointer', opacity: !totalCount || exportingFormat ? .5 : 1 }}
            >
              {exportingFormat === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
              {exportingFormat === 'pdf' ? 'Exporting...' : 'PDF'}
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={!totalCount || !!exportingFormat}
              title="Download all filtered incidents as Excel"
              style={{ height: 34, display: 'flex', alignItems: 'center', gap: 5, padding: '0 10px', borderRadius: 8, border: '1px solid var(--bd)', background: 'var(--bg2)', color: '#16a34a', fontSize: 11.5, fontWeight: 650, cursor: !totalCount || exportingFormat ? 'not-allowed' : 'pointer', opacity: !totalCount || exportingFormat ? .5 : 1 }}
            >
              {exportingFormat === 'excel' ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />}
              {exportingFormat === 'excel' ? 'Exporting...' : 'Excel'}
            </button>
          </div>
          <div className="vq-inc-refresh-control">
            <RefreshControl
              storageKey="incident_center"
              onManualRefresh={refreshIncidentData}
            />
          </div>
          <button
            className="vq-inc-view-controls"
            onClick={togglePageFullscreen}
            title={isPageFS ? 'Exit fullscreen' : 'Fullscreen'}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: 8, background: 'var(--bg2)', border: '1px solid var(--bd)', cursor: 'pointer', color: 'var(--tx2)' }}
          >
            {isPageFS ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* Delete mode action bar */}
      {isDeleteMode && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.07)]">
          <div className="flex items-center gap-3">
            <span className="text-[13px] text-[var(--tx2)]">
              <strong className="text-[var(--tx)]">{num(selectedForDelete.length)}</strong> incident{selectedForDelete.length !== 1 ? 's' : ''} selected
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {items.length > 0 && (
              <button
                className={`min-h-9 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50 ${allOnPageSelected ? ' border-emerald-300 bg-emerald-50 text-emerald-800 enabled:hover:border-emerald-400 enabled:hover:bg-emerald-100' : ' border-blue-200 bg-blue-50 text-blue-800 enabled:hover:border-blue-300 enabled:hover:bg-blue-100'}`}
                onClick={handleToggleSelectAll}
                disabled={selectingAllIncidents || deleting || deletingAll || grid.loading || !!grid.error}
              >
                {allOnPageSelected ? 'Deselect Current Page' : 'Select Current Page'}
              </button>
            )}
            {!allOnPageSelected && items.some((item) => selectedForDelete.includes(item._id || item.id)) && (
              <button
                type="button"
                className="min-h-9 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50 border-emerald-300 bg-emerald-50 text-emerald-800 enabled:hover:border-emerald-400 enabled:hover:bg-emerald-100"
                onClick={() => {
                  const pageIds = new Set(items.map((item) => item._id || item.id).filter(Boolean));
                  setSelectedForDelete((previous) => previous.filter((id) => !pageIds.has(id)));
                }}
                disabled={selectingAllIncidents || deleting || deletingAll || grid.loading || !!grid.error}
              >
                Deselect Current Page
              </button>
            )}
            <button
                className="min-h-9 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50 border-indigo-600 bg-indigo-600 text-white enabled:hover:border-indigo-700 enabled:hover:bg-indigo-700"
              onClick={handleSelectAllIncidents}
              disabled={allIncidentsSelected || !totalCount || grid.loading || !!grid.error || selectingAllIncidents || deleting || deletingAll}
            >
              {selectingAllIncidents ? 'Selecting incidents...' : `${allIncidentsSelected ? 'All Incidents Selected' : 'Select All Incidents'} (${num(totalCount)})`}
            </button>
            <button
              type="button"
              className="min-h-9 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50 border-[#1e293b] bg-white text-[#0f172a] enabled:hover:border-[#0f172a] enabled:hover:bg-[#0f172a] enabled:hover:text-white"
              onClick={() => setSelectedForDelete([])}
              disabled={!selectedForDelete.length || selectingAllIncidents || deleting || deletingAll}
            >
              Clear Selection
            </button>
            <span className="mx-2 h-7 basis-px shrink-0 grow-0 bg-[var(--tx3)] opacity-55" aria-hidden="true" />
            <button
                className="min-h-9 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50 border-red-600 bg-red-600 text-white enabled:hover:border-red-700 enabled:hover:bg-red-700"
              onClick={() => {
                if (!selectedForDelete.length) return;
                if (allIncidentsSelected) setDeleteAllConfirmOpen(true);
                else setDeleteConfirmOpen(true);
              }}
              disabled={selectedForDelete.length === 0 || deleting || deletingAll || selectingAllIncidents}
            >
              {deleting || deletingAll ? 'Deleting...' : `${allIncidentsSelected ? 'Delete All' : 'Delete Selected'} (${num(selectedForDelete.length)})`}
            </button>
          </div>
        </div>
      )}

      {/* ── Grid ────────────────────────────────────────────────────────────── */}
      <div>
        <div style={{ marginBottom: 14, display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--tx)' }}>
            {detTypes.size === 1 ? typeOptions.find(option => detTypes.has(option.value))?.label || labels.label([...detTypes][0]) : detTypes.size > 1 ? `${detTypes.size} detection types` : 'All detections'}
          </span>
          <span style={{ fontSize: 12, color: 'var(--tx3)' }}>
            showing {shownCount} of {num(totalCount)}
          </span>
          {/* The grid keeps rendering the last good page on a failed refresh,
              so surface the failure here rather than letting it pass silently. */}
          {grid.error && items.length > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto', fontSize: 11.5, color: 'var(--crit)' }}>
              Couldn’t refresh — showing last loaded results
              <button
                onClick={() => grid.refetch()}
                style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--blue)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
              >
                Retry
              </button>
            </span>
          )}
        </div>

        {/* Keep showing the last good page when a refetch fails: useApi retains
            the previous `data` on error, so replacing a readable grid with a
            full error screen would throw away results the user still has. Only
            surface the error state when there is genuinely nothing to show. */}
        <AsyncBoundary loading={grid.loading && !items.length} error={items.length ? null : grid.error} onRetry={() => grid.refetch()} minH={720}>
          {items.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '56px 24px', gap: 12 }}>
              <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--bg2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--tx3)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75"/>
                </svg>
              </div>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--tx)' }}>
                {dateFrom && dateTo
                  ? `No incidents found for ${dateFrom === dateTo ? fmt(dateFrom) : `${fmt(dateFrom)} – ${fmt(dateTo)}`}`
                  : hasFilters
                    ? 'No incidents found for the selected filters'
                    : 'No incidents yet'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--tx3)', textAlign: 'center', maxWidth: dateFrom && dateTo ? 360 : 420, lineHeight: 1.6 }}>
                {(dateFrom && dateTo) || hasFilters
                  ? 'There are no recorded incidents for the selected date range. Try a different date range or clear your filters.'
                    : 'Incidents will appear here once detections are recorded.'}
              </div>
              {hasFilters && (
                <button
                  onClick={clearAll}
                  className="vq-inc-recovery"
                  style={{ marginTop: 4, fontSize: 12.5, fontWeight: 600, color: 'var(--blue)', background: 'rgba(59,130,246,.08)', border: '1px solid rgba(59,130,246,.25)', borderRadius: 8, padding: '7px 18px', cursor: 'pointer' }}
                >
                  Clear all filters
                </button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div data-tour="incidents-cards" className="vq-inc-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, max(300px, calc(25% - 12px))), 1fr))', gap: 16 }}>
              {items.map((item, i) => (
                <div
                  key={`${item._id || item.id}:${lightboxIndex == null && lastViewedIncidentId === (item._id || item.id) ? lastViewedPulse : 0}`}
                  className={`min-w-0${lightboxIndex == null && lastViewedIncidentId === (item._id || item.id) && lastViewedPulse ? ' log-card-flash' : ''}`}
                >
                  <IncidentCard
                    item={item}
                    onRefresh={refreshIncidentData}
                    onResolvedChange={handleResolvedChange}
                    onOpenLightbox={() => selectLightboxIncident(i)}
                    onTagUser={setTagIncident}
                    onUntagUser={setUntagIncident}
                    onViewUser={setViewUser}
                    hideResolveControls={isResolvedView}
                    resolveSelected={resolveMode === 'filtered' || resolveMode === 'page' || selectedForResolve.has(item._id || item.id)}
                    resolveSelectionActive={!!resolveMode}
                    onToggleResolve={() => handleToggleResolveSelection(item._id || item.id)}
                    deleteMode={isDeleteMode}
                    selectedForDelete={selectedForDelete.includes(item._id || item.id)}
                    onToggleDelete={() => handleToggleSelectForDelete(item._id || item.id)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div data-tour="incidents-list" role="table" aria-label="Incidents" style={{ overflowX: 'auto', border: '1px solid var(--bd)', borderRadius: 12, background: 'var(--bg1solid)', boxShadow: '0 1px 3px rgba(0,0,0,.06)' }}>
              <div
                role="row"
                style={{ display: 'grid', gridTemplateColumns: listColumns, gap: 12, alignItems: 'center', minWidth: listMinWidth, padding: '12px', background: 'var(--bg2)', borderBottom: '1px solid var(--bd)', color: 'var(--tx)', fontFamily: 'var(--mono, monospace)', fontSize: 10.5, fontWeight: 900, letterSpacing: '.06em', textTransform: 'uppercase' }}
              >
                <span role="columnheader" aria-label="Select incident" />
                <span role="columnheader">Image</span>
                {sortHeader('Incident', 'incident')}
                {showDescriptionColumn && <span role="columnheader">Description</span>}
                {sortHeader('Camera / NVR', 'camera')}
                {detailColumns.map(({ field, label }) => <Fragment key={field}>{sortHeader(label, field)}</Fragment>)}
                {sortHeader('Severity', 'severity')}
                {sortHeader('Status', 'status')}
                {sortHeader(listTimeLabel, 'time')}
                <span role="columnheader" style={{ textAlign: 'center' }}>Preview</span>
                <span role="columnheader" style={{ textAlign: 'right' }}>Actions</span>
              </div>
              {sortedListItems.map((item) => (
                <IncidentListRow
                  key={`${item._id || item.id}:${lightboxIndex == null && lastViewedIncidentId === (item._id || item.id) ? lastViewedPulse : 0}`}
                  item={item}
                  showCheckInLabel={hasMixedTimes}
                  recentlyViewed={lightboxIndex == null && lastViewedIncidentId === (item._id || item.id)}
                  onRefresh={refreshIncidentData}
                  onResolvedChange={handleResolvedChange}
                  onOpenLightbox={() => selectLightboxIncident(items.findIndex((entry) => (entry._id || entry.id) === (item._id || item.id)))}
                  onTagUser={setTagIncident}
                  onUntagUser={setUntagIncident}
                  onViewUser={setViewUser}
                  hideResolveControls={isResolvedView}
                  resolveSelected={resolveMode === 'filtered' || resolveMode === 'page' || selectedForResolve.has(item._id || item.id)}
                  onToggleResolve={() => handleToggleResolveSelection(item._id || item.id)}
                  deleteMode={isDeleteMode}
                  selectedForDelete={selectedForDelete.includes(item._id || item.id)}
                  onToggleDelete={() => handleToggleSelectForDelete(item._id || item.id)}
                  detailColumns={detailColumns}
                  showDescriptionColumn={showDescriptionColumn}
                  listColumns={listColumns}
                  listMinWidth={listMinWidth}
                />
              ))}
            </div>
          )}
        </AsyncBoundary>
      </div>

      {/* ── Pagination ──────────────────────────────────────────────────────── */}
      {items.length > 0 && (
        <div className="vq-inc-pagination-row" style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 12, paddingBottom: 8 }}>
          <div className="vq-inc-pagination-summary" style={{ display: 'flex', alignItems: 'center', gap: 10, justifySelf: 'start', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--tx3)', whiteSpace: 'nowrap' }}>
              {grid.loading ? 'Loading…' : `Showing ${shownCount} of ${num(totalCount)}`}
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--tx3)' }}>
              <span>Show</span>
              <select
                value={pageSize}
                aria-label="Incidents per page"
                onChange={(e) => {
                  const size = Number(e.target.value);
                  const anchor = lastViewedGlobalIndex ?? page * pageSize;
                  const targetPage = Math.min(Math.max(0, Math.ceil(totalCount / size) - 1), Math.floor(anchor / size));
                  pendingViewedScroll.current = lastViewedIncidentId ? { id: lastViewedIncidentId, page: targetPage, size, oldData: grid.data } : null;
                  if (lastViewedIncidentId) setLastViewedPulse((pulse) => pulse + 1);
                  setPageSize(size);
                  setPage(targetPage);
                }}
                style={{ padding: '5px 8px', borderRadius: 7, border: '1px solid var(--bd)', background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 12.5, cursor: 'pointer' }}
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          {pages > 1 && (
          <div className="vq-inc-pagination" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            onClick={() => setPage(0)}
            disabled={page === 0}
            title="First page"
            style={{ width: 34, height: 34, borderRadius: 8, border: '1px solid var(--bd)', background: page === 0 ? 'var(--bg2)' : 'var(--bg1solid)', color: page === 0 ? 'var(--tx3)' : 'var(--tx2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: page === 0 ? 'default' : 'pointer' }}
          >
            <ChevronsLeft size={15} />
          </button>
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            style={{ padding: '6px 16px', borderRadius: 8, border: '1px solid var(--bd)', background: page === 0 ? 'var(--bg2)' : 'var(--bg1solid)', color: page === 0 ? 'var(--tx3)' : 'var(--tx2)', fontSize: 12.5, cursor: page === 0 ? 'default' : 'pointer' }}
          >
            Previous
          </button>
          {Array.from({ length: Math.min(7, pages) }, (_, i) => {
            const p = pages <= 7 ? i : Math.max(0, Math.min(page - 3, pages - 7)) + i;
            return (
              <button key={p} onClick={() => setPage(p)} style={{ width: 34, height: 34, borderRadius: 8, border: '1px solid var(--bd)', background: p === page ? 'var(--blue)' : 'var(--bg1solid)', color: p === page ? '#fff' : 'var(--tx2)', fontSize: 12.5, cursor: 'pointer', fontWeight: p === page ? 600 : 400 }}>
                {p + 1}
              </button>
            );
          })}
          <button
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
            disabled={page >= pages - 1}
            style={{ padding: '6px 16px', borderRadius: 8, border: '1px solid var(--bd)', background: page >= pages - 1 ? 'var(--bg2)' : 'var(--bg1solid)', color: page >= pages - 1 ? 'var(--tx3)' : 'var(--tx2)', fontSize: 12.5, cursor: page >= pages - 1 ? 'default' : 'pointer' }}
          >
            Next
          </button>
          <button
            onClick={() => setPage(pages - 1)}
            disabled={page >= pages - 1}
            title="Last page"
            style={{ width: 34, height: 34, borderRadius: 8, border: '1px solid var(--bd)', background: page >= pages - 1 ? 'var(--bg2)' : 'var(--bg1solid)', color: page >= pages - 1 ? 'var(--tx3)' : 'var(--tx2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: page >= pages - 1 ? 'default' : 'pointer' }}
          >
            <ChevronsRight size={15} />
          </button>
          <GoToPage pages={pages} page={page} onGo={setPage} />
          <span style={{ fontSize: 12, color: 'var(--tx3)', marginLeft: 4, whiteSpace: 'nowrap' }}>
            of {pages}
          </span>
          </div>
          )}
        </div>
      )}

      {lightboxIndex != null && lightboxItem && (
        <IncidentLightbox
          items={items}
          index={lightboxNavigationIndex}
          selectedItem={lightboxItem}
          itemRemoved={lightboxItemIndex < 0}
          onIndexChange={selectLightboxIncident}
          onClose={closeLightbox}
          onRefresh={refreshIncidentData}
          onResolvedChange={handleResolvedChange}
          onTagUser={setTagIncident}
          onUntagUser={setUntagIncident}
          onViewUser={setViewUser}
          tagOpen={!!tagIncident || !!untagIncident || !!viewUser}
          pageOffset={page * pageSize}
          totalCount={totalCount}
          onNavigateGlobal={handleNavigateGlobal}
          navLoading={navLoading}
          navFailedAt={navFailedAt}
        />
      )}

      {/* One incident opened from a notification: no prev/next across the list. */}
      {linkedIncident && (
        <IncidentLightbox
          items={[linkedIncident]}
          index={0}
          onIndexChange={() => {}}
          onClose={closeLinkedIncident}
          onRefresh={refreshIncidentData}
          onResolvedChange={handleResolvedChange}
          onTagUser={setTagIncident}
          onUntagUser={setUntagIncident}
          onViewUser={setViewUser}
          tagOpen={!!tagIncident || !!untagIncident || !!viewUser}
          totalCount={1}
        />
      )}

      <TagUserModal
        open={!!tagIncident}
        vehicleNumber={tagIncident?.vehicleNumber}
        onClose={() => setTagIncident(null)}
        // Refetch instead of patching one incident: the same plate can appear
        // on several incidents in view, and all of them are now tagged.
        onTagged={refreshIncidentData}
      />

      <TaggedUserDetailsModal
        open={!!viewUser}
        taggedUser={viewUser}
        onClose={() => setViewUser(null)}
      />

      <UntagUserModal
        open={!!untagIncident}
        vehicleNumber={untagIncident?.vehicleNumber}
        taggedUser={untagIncident?.taggedUser}
        onClose={() => setUntagIncident(null)}
        onUntagged={refreshIncidentData}
      />

      <DeleteConfirmation
        open={deleteConfirmOpen}
        icon={<Trash2 className="text-[var(--crit)] h-8 w-8" />}
        title="Confirm Delete"
        message={`Are you sure you want to delete ${selectedForDelete.length} incident${selectedForDelete.length !== 1 ? 's' : ''}?`}
        confirmLabel="Delete"
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
        loading={deleting}
      />

      <DeleteConfirmation
        open={deleteAllConfirmOpen}
        icon={<Trash2 className="text-[var(--crit)] h-8 w-8" />}
        title="Confirm Delete All"
        message={<>Are you sure you want to delete all {num(totalCount)} incidents matching the current filters?<br />This action applies across all pages and cannot be undone.</>}
        confirmLabel="Delete All"
        onClose={() => !deletingAll && setDeleteAllConfirmOpen(false)}
        onConfirm={handleConfirmDeleteAll}
        loading={deletingAll}
      />

      {reportResolveOpen && (
        <div role="presentation" style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(8,13,30,.58)', backdropFilter: 'blur(4px)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <div role="dialog" aria-modal="true" aria-label="Report Incidents" style={{ width: 'min(480px, 100%)', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', background: 'var(--bg1solid)', color: 'var(--tx)', border: '1px solid var(--bd)', borderRadius: 14, boxShadow: '0 20px 56px rgba(0,0,0,.28)' }}>
            <div style={{ height: 3, background: 'linear-gradient(90deg, var(--blue), var(--violet))' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--bd)' }}>
              <span style={{ width: 36, height: 36, borderRadius: 10, display: 'grid', placeItems: 'center', color: '#fff', background: 'linear-gradient(135deg, var(--blue), var(--violet))', flexShrink: 0 }}><FileText size={18} /></span>
              <div style={{ flex: 1, minWidth: 0 }}><h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Report Incidents</h3><span style={{ color: 'var(--tx3)', fontSize: 11 }}>Add details to the selected incidents</span></div>
              <button type="button" aria-label="Close report dialog" title="Close" disabled={resolvingBulk} onClick={() => setReportResolveOpen(false)} onMouseEnter={(event) => { if (!resolvingBulk) { event.currentTarget.style.background = 'rgba(59,130,246,.10)'; event.currentTarget.style.borderColor = 'var(--blue)'; event.currentTarget.style.color = 'var(--blue)'; } }} onMouseLeave={(event) => { event.currentTarget.style.background = 'var(--bg2)'; event.currentTarget.style.borderColor = 'var(--bd)'; event.currentTarget.style.color = 'var(--tx3)'; }} style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', flexShrink: 0, border: '1px solid var(--bd)', borderRadius: 7, background: 'var(--bg2)', color: 'var(--tx3)', cursor: resolvingBulk ? 'not-allowed' : 'pointer', opacity: resolvingBulk ? .6 : 1, transition: 'all .15s' }}><X size={14} /></button>
            </div>
            <div style={{ padding: '18px 20px 20px' }}>
              {reportScope?.mode === 'selected' ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 50, boxSizing: 'border-box', padding: '9px 12px', marginBottom: 16, borderRadius: 9, border: '1px solid color-mix(in srgb, var(--blue) 38%, var(--bd))', background: 'color-mix(in srgb, var(--blue) 11%, var(--bg1solid))' }}>
                  <span style={{ minWidth: 30, height: 30, padding: '0 5px', boxSizing: 'border-box', display: 'grid', placeItems: 'center', borderRadius: 7, background: 'var(--blue)', color: '#fff', fontSize: 12, fontWeight: 700 }}>{reportScope.count}</span>
                  <span style={{ color: 'var(--tx2)', fontSize: 12 }}>Selected incidents will receive this report.</span>
                </div>
              ) : (
                <p style={{ color: 'var(--tx2)', background: 'var(--bg2)', border: '1px solid var(--bd)', borderRadius: 9, padding: '10px 12px', fontSize: 12, margin: '0 0 16px' }}>Report <strong style={{ color: 'var(--tx)' }}>{reportScope?.count || 0} incident{reportScope?.count === 1 ? '' : 's'}</strong>{reportScope?.mode === 'filtered' ? ' matching the current filters across all pages' : ' on this page'}?</p>
              )}
              <label htmlFor="bulk-resolve-report" style={{ display: 'block', marginBottom: 9, fontSize: 12.5, fontWeight: 700, color: 'var(--tx)' }}>Report description <span style={{ color: 'var(--crit)' }}>*</span></label>
              <textarea id="bulk-resolve-report" value={reportDescription} onChange={(event) => setReportDescription(event.target.value)} disabled={resolvingBulk} rows={4} placeholder="Describe the incidents and actions taken..." style={{ width: '100%', boxSizing: 'border-box', borderRadius: 9, border: '1px solid var(--bd2)', background: 'var(--bg2)', color: 'var(--tx)', padding: '11px 12px', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.5, resize: 'vertical' }} />
              <div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 6 }}>Include the key details and any action taken.</div>
              {reportResolveError && <p role="alert" style={{ color: 'var(--crit)', fontSize: 12, margin: '8px 0 0' }}>{reportResolveError}</p>}
              <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--bd)', paddingTop: 14, marginTop: 18 }}>
                <button type="button" disabled={resolvingBulk} onClick={() => setReportResolveOpen(false)} onMouseEnter={(event) => { if (!resolvingBulk) { event.currentTarget.style.background = 'var(--bd)'; event.currentTarget.style.borderColor = 'var(--blue)'; event.currentTarget.style.color = 'var(--tx)'; } }} onMouseLeave={(event) => { event.currentTarget.style.background = 'var(--bg2)'; event.currentTarget.style.borderColor = 'var(--bd2)'; event.currentTarget.style.color = 'var(--tx2)'; }} style={{ flex: 1, minHeight: 42, border: '1px solid var(--bd2)', borderRadius: 9, background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 13, fontWeight: 650, cursor: resolvingBulk ? 'not-allowed' : 'pointer', opacity: resolvingBulk ? .65 : 1, transition: 'all .15s' }}>Cancel</button>
                <button type="button" disabled={resolvingBulk} onClick={handleConfirmReportResolve} onMouseEnter={(event) => { if (!resolvingBulk) { event.currentTarget.style.background = 'linear-gradient(135deg, #2563eb, #c026d3)'; event.currentTarget.style.boxShadow = '0 6px 16px rgba(79,70,229,.30)'; } }} onMouseLeave={(event) => { event.currentTarget.style.background = 'linear-gradient(135deg, var(--blue), var(--violet))'; event.currentTarget.style.boxShadow = 'none'; }} style={{ flex: 1, minHeight: 42, border: '1px solid transparent', borderRadius: 9, background: 'linear-gradient(135deg, var(--blue), var(--violet))', color: '#fff', fontSize: 13, fontWeight: 650, cursor: resolvingBulk ? 'wait' : 'pointer', opacity: resolvingBulk ? .65 : 1, boxShadow: 'none', transition: 'all .15s' }}>{resolvingBulk ? 'Reporting...' : 'Submit Report'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <DeleteConfirmation
        open={!!resolveConfirm}
        icon={<Check className="text-[var(--ok)] h-8 w-8" />}
        title="Confirm resolve"
        message={resolveConfirm?.mode === 'filtered'
          ? <>
              Mark {resolveConfirm.count} incidents as resolved?
              <br />
              This action applies to all incidents matching the current filters, across all pages.
            </>
          : resolveConfirm?.mode === 'page'
            ? `Mark all ${resolveConfirm.count} incidents on this page as resolved?`
            : `Mark ${resolveConfirm?.count || 0} selected incident${resolveConfirm?.count === 1 ? '' : 's'} as resolved?`}
        confirmLabel="Resolve Incident"
        confirmClass="bg-[var(--ok)] text-white hover:opacity-90 shadow-sm shadow-[var(--ok)]/20"
        onClose={() => !resolvingBulk && setResolveConfirm(null)}
        onConfirm={handleConfirmBulkResolve}
        loading={resolvingBulk}
      />
    </div>
  );
}


