import {
  Activity, AlertCircle, Armchair, Box, Briefcase, Calendar, CalendarCheck,
  Car, CarFront, CircleOff, Clock, Clock3, CopyPlus, DoorOpen, Factory, Flame,
  GitCommitHorizontal, Globe, Hammer, HardHat, HeartPulse, Lightbulb, ListRestart, Package, Plus,
  ScanEye, ScanFace, ScanLine, ShieldAlert, ShieldOff, Smartphone, Table2, Trash2, UserCheck,
  Users, UtensilsCrossed, Waves, X, ChevronDown, Droplet, PackageSearch, PawPrint, Sparkles,
  Check, Search,
} from 'lucide-react';
import { Toggle } from '../../../../components/primitives';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import ConfirmationModal from '../../../../components/DeleteConfirmation';
import { getDetectionSchedule, updateDetectionSchedule, deleteDetectionSchedule, updateChannel } from '../../../../helpers/configure';
import { useTimezone } from '../../../../context/TimezoneContext';
import { nowInConfiguredTimezone, utcToConfiguredTimezone } from '../../../../utils/timezone';
import { thresholdLabel } from './detectionsData';
import { fetchAlertRecipients, updateDetectionAlerts } from '../DetectionZoneMarking/api/detectionZoneApi';
import { fetchDepartments } from '../../Departments/Api';
import { isOvernightRange, validateScheduleDays } from '../../../../lib/detectionSchedule';
import { isAttendanceDetectionType, isCansStackDetectionType } from '../DetectionZoneMarking/constants';
import { departmentLabel, departmentTitle, departmentsIn, inDepartments } from '../../Administer/recipientDepartments';
import MultiSelect from '../../../../components/MultiSelect';

// Detection types are API-driven, so use their stable setting type rather than
// the category icon. Aliases cover the setting-type variants returned by the
// camera and detection-settings APIs.
const DETECTION_ICONS = {
  faceAuth: ScanFace,
  faceRecognitionSettings: ScanFace,
  faceDetectionSettings: ScanFace,
  genericObjectDetectionSettings: Box,
  objectDetectionSettings: Box,
  countPersonsSettings: Users,
  crowdDetectionSettings: Users,
  motionDetectionSettings: Activity,
  unauthorizedAccessSettings: ShieldAlert,
  intrusionDetectionSettings: ShieldAlert,
  zoneIntrusionSettings: ShieldAlert,
  lineCrossingSettings: GitCommitHorizontal,
  loiteringDetectionSettings: Clock3,
  loiteringWithAuthSettings: Clock3,
  loiteringWithoutAuthSettings: Clock3,
  unattendedBaggageDetectionSettings: Briefcase,
  baggageDetectionSettings: Briefcase,
  fireSmokeDetectionSettings: Flame,
  fireDetectionSettings: Flame,
  personFallSickDetectionSettings: HeartPulse,
  personFallSickDetection: HeartPulse,
  weaponDetectionSettings: ShieldAlert,
  lightDetectionSettings: Lightbulb,
  lightingVisibilitySiteConditionsDetectionSettings: Lightbulb,
  personalProtectiveEquipmentSettings: HardHat,
  foodServicePPEDetection: UtensilsCrossed,
  foodServicePPEDetectionSettings: UtensilsCrossed,
  countVehiclesSettings: CarFront,
  vehicleCheckInOutSettings: CarFront,
  vehicleDetectionSettings: Car,
  vehicleTypeDetectionSettings: CarFront,
  vehicleObstructionSettings: CircleOff,
  unauthorizedParkingDetectionSettings: CarFront,
  numberPlateDetectionSettings: ScanLine,
  anprSettings: ScanLine,
  vehicleNumberPlateSettings: ScanLine,
  doorDetectionSettings: DoorOpen,
  doorAccessSettings: DoorOpen,
  deskAbsenceDetection: Armchair,
  deskAbsenceSettings: Armchair,
  guardAbsenceSettings: ShieldOff,
  tableOccupancySettings: Table2,
  tableOccupancyDetectionSettings: Table2,
  uniformDetectionSettings: ShieldAlert,
  mobilePhoneDetectionSettings: Smartphone,
  conveyorDetectionSettings: Factory,
  crusherDetectionSettings: Hammer,
  cylinderDetectionSettings: Package,
  waterSpillageDetectionSettings: Waves,
  pitBarricadeDetectionSettings: HardHat,
  workingAtHeightDetectionSettings: HardHat,
  oilLeakageDetectionSettings: Droplet,
  equipmentOilLeakageDetectionSettings: Droplet,
  vehicleFuelOilLeakageDetectionSettings: Droplet,
  gunnyBagsMaterialsWrongLocationDetectionSettings: PackageSearch,
  sandDustWasteScrapDisposalDetectionSettings: Trash2,
  unauthorizedAnimalEntryDetectionSettings: PawPrint,
  spillsDirtyMessyAreasDetectionSettings: Sparkles,
  loadingUnloadingStockCountingSettings: PackageSearch,
  sackLoadingUnloadingSettings: PackageSearch,
  blurredCameraDetectionSettings: ScanEye,
  deskSolarShoulderDetectionSettings: Armchair,
  boxPackingDetectionSettings: Package,
  hygieneSanitationFoodSafetyDetectionSettings: UtensilsCrossed,
  'Attendance-detection': UserCheck,
};

function detectionIconFor(model, fallbackIcon) {
  if (isAttendanceDetectionType(model?.settingType || model?.id || model?.name)) return UserCheck;
  return DETECTION_ICONS[model?.settingType || model?.id] || fallbackIcon;
}

const SCHEDULE_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const TIME_HOURS_12 = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));
const TIME_MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

function titleCase(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function parseTime12(value = '09:00') {
  const [rawHours, rawMinutes] = String(value || '09:00').split(':');
  const hours24 = Number(rawHours);
  const minutes = Number(rawMinutes);
  const safeHours = Number.isFinite(hours24) ? Math.min(Math.max(hours24, 0), 23) : 9;
  const safeMinutes = Number.isFinite(minutes) ? Math.min(Math.max(minutes, 0), 59) : 0;
  return {
    hour: String(safeHours % 12 || 12).padStart(2, '0'),
    minute: String(safeMinutes).padStart(2, '0'),
    period: safeHours >= 12 ? 'PM' : 'AM',
  };
}

function toTime24(hour, minute, period) {
  let hours = Number(hour);
  if (period === 'PM' && hours < 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return `${String(hours).padStart(2, '0')}:${minute}`;
}

function StatBox({ label, value, color = 'var(--tx)' }) {
  return (
    <div
      style={{
        background: 'var(--bg2)',
        border: '1px solid var(--bd)',
        borderRadius: 8,
        padding: '10px 12px',
        minWidth: 0,
      }}
    >
      <div style={{ fontSize: 10.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {label}
      </div>
      <div
        style={{
          marginTop: 6,
          fontSize: 13,
          fontWeight: 600,
          color,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {value}
      </div>
    </div>
  );
}

function formatScheduleMode(value, fallback = 'N/A') {
  const raw = typeof value === 'string' ? value : value?.mode;
  if (!raw) return fallback;
  const text = String(raw);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function recipientId(value) {
  return String(typeof value === 'string' ? value : value?._id || value?.id || '');
}

function RecipientSelectButton({ settingId, cameraId, emailOnly = false, recipientDisabled = false, disabledReason, initialAlerts = [], onSaved }) {
  const [open, setOpen] = useState(false);
  const [recipients, setRecipients] = useState([]);
  const [allDepartments, setAllDepartments] = useState([]);
  const [selectedIds, setSelectedIds] = useState(() => initialAlerts.map(recipientId).filter(Boolean));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    setSelectedIds(initialAlerts.map(recipientId).filter(Boolean));
  }, [settingId, initialAlerts, emailOnly]);

  useEffect(() => {
    setRecipients([]);
    setLoaded(false);
    setOpen(false);
  }, [cameraId, emailOnly, recipientDisabled]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const loadRecipients = async () => {
    if (loaded || loading) return;
    setLoading(true);
    try {
      const [result, departments] = await Promise.all([
        fetchAlertRecipients({ limit: 1000, filterByStatus: 'verified', ...(emailOnly ? { alertType: 'email' } : {}) }),
        // Only for the filter, so a failure just leaves the recipients' own departments.
        fetchDepartments(0, 1000).then((resp) => resp?.data?.body?.data?.data || []).catch(() => []),
      ]);
      const fetchedRecipients = result?.recipients || [];
      setRecipients(fetchedRecipients);
      if (emailOnly) {
        const emailIds = new Set(fetchedRecipients
          .filter(recipient => recipient.type === 'email' && recipient.verified)
          .map(recipientId));
        setSelectedIds(current => current.filter(id => emailIds.has(id)));
      }
      setAllDepartments(departments);
      setLoaded(true);
    } catch {
      toast.error('Failed to load recipients.');
    } finally {
      setLoading(false);
    }
  };

  const toggleOpen = () => {
    if (recipientDisabled) return;
    if (emailOnly ? !cameraId : !settingId) {
      toast.error('No saved setting found for recipients.');
      return;
    }
    setOpen((next) => {
      const shouldOpen = !next;
      if (shouldOpen) loadRecipients();
      return shouldOpen;
    });
  };

  const persist = async (nextIds) => {
    if (recipientDisabled) return;
    const previous = selectedIds;
    setSelectedIds(nextIds);
    setSaving(true);
    try {
      if (emailOnly) {
        await updateChannel(cameraId, { attendanceEmailRecipients: nextIds });
      } else {
        await updateDetectionAlerts(settingId, nextIds);
      }
      onSaved?.(nextIds);
      toast.success('Recipients updated successfully.');
    } catch (err) {
      setSelectedIds(previous);
      toast.error(err?.response?.data?.body?.message || 'Failed to update recipients.');
    } finally {
      setSaving(false);
    }
  };

  const toggleRecipient = (id) => {
    if (saving) return;
    const nextIds = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    persist(nextIds);
  };

  // Every verified recipient can be selected here.
  const offered = emailOnly ? recipients.filter(recipient => recipient.type === 'email' && recipient.verified) : recipients;
  // Department filter and search, only to find people. The filter last picked
  // for this detection is remembered in this browser and restored on open.
  // (Not derived from the selected people: a few users with many departments
  // would pre-tick nearly every department and make the filter useless.)
  const [deptFilter, setDeptFilter] = useState([]);
  const [query, setQuery] = useState('');
  const filterKey = `recipientDeptFilter:${settingId}`;
  const changeDeptFilter = (ids) => {
    setDeptFilter(ids);
    try { localStorage.setItem(filterKey, JSON.stringify(ids)); } catch { /* storage blocked: filter just isn't remembered */ }
  };

  const isSelected = (recipient) => selectedIds.includes(String(recipient._id));
  const q = query.trim().toLowerCase();
  const matchesQuery = (recipient) => !q
    || [recipient.fullName, recipient.name, recipient.value].some((v) => String(v || '').toLowerCase().includes(q));
  // The filter and search apply to everyone; selected people it hides are counted.
  const selectedCount = offered.filter(isSelected).length;
  const selectedRows = offered.filter((r) => isSelected(r) && inDepartments(r, deptFilter) && matchesQuery(r));
  const hiddenSelected = selectedCount - selectedRows.length;
  const otherRows = offered.filter((r) => !isSelected(r) && inDepartments(r, deptFilter) && matchesQuery(r));
  // "No department" first, then every department, plus any known only from a recipient.
  const departmentOptions = departmentsIn([
    ...allDepartments.map((department) => ({ departmentIds: [department] })),
    ...offered,
  ]).map(({ key, name }) => ({ id: key, label: name }));
  // Restore the remembered filter on open, keeping only departments that still exist.
  useEffect(() => {
    if (!open) { setQuery(''); return; }
    if (!loaded) return;
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(filterKey) || '[]'); } catch { saved = []; }
    const known = new Set(departmentOptions.map((o) => o.id));
    setDeptFilter(Array.isArray(saved) ? saved.filter((id) => known.has(id)) : []);
  }, [open, loaded]); // on open only, not on every change
  // One-time pick: someone added to these departments later is not selected.
  const selectAllShown = () => {
    if (saving || !otherRows.length) return;
    persist([...new Set([...selectedIds, ...otherRows.map((r) => String(r._id))])]);
  };
  const initialsOf = (label) => label.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const sectionHead = (text, aside) => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 14px 6px', fontSize: 10.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--tx3)' }}>
      <span>{text}</span>
      {aside}
    </div>
  );
  const renderRow = (recipient) => {
    const id = String(recipient._id);
    const label = recipient.fullName || recipient.name || recipient.value || 'Recipient';
    const checked = isSelected(recipient);
    const secondary = recipient.value && recipient.value !== label ? recipient.value : '';
    return (
      <label
        key={id}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          margin: '1px 6px',
          padding: '7px 8px',
          borderRadius: 9,
          cursor: saving ? 'wait' : 'pointer',
          background: checked ? 'rgba(59,130,246,.08)' : 'transparent',
          transition: 'background .12s',
        }}
        onMouseEnter={(e) => { if (!checked) e.currentTarget.style.background = 'var(--bg2)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = checked ? 'rgba(59,130,246,.08)' : 'transparent'; }}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={saving}
          onChange={() => toggleRecipient(id)}
          style={{ position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' }}
        />
        <span
          aria-hidden="true"
          style={{
            width: 16,
            height: 16,
            flexShrink: 0,
            borderRadius: 5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: `1.5px solid ${checked ? 'var(--blue)' : 'var(--bd)'}`,
            background: checked ? 'var(--blue)' : 'var(--bg1solid)',
            color: '#fff',
          }}
        >
          {checked && <Check size={11} strokeWidth={3} />}
        </span>
        <span
          aria-hidden="true"
          style={{
            width: 28,
            height: 28,
            flexShrink: 0,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'linear-gradient(135deg,var(--blue),var(--violet))',
            color: '#fff',
            fontSize: 10.5,
            fontWeight: 700,
            fontFamily: 'var(--mono)',
          }}
        >
          {initialsOf(label)}
        </span>
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--tx)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {label}
          </span>
          {secondary && (
            <span style={{ fontSize: 11, color: 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {secondary}
            </span>
          )}
        </span>
        <span
          title={departmentTitle(recipient)}
          style={{
            flexShrink: 0,
            maxWidth: 118,
            padding: '2px 8px',
            borderRadius: 999,
            border: '1px solid var(--bd)',
            background: 'var(--bg2)',
            fontSize: 10.5,
            fontWeight: 600,
            color: 'var(--tx2)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {departmentLabel(recipient)}
        </span>
      </label>
    );
  };
  const buttonLabel = selectedIds.length
    ? `${selectedIds.length} Recipient${selectedIds.length === 1 ? '' : 's'}`
    : 'Select Recipients';
  const canSelectRecipients = !recipientDisabled && Boolean(emailOnly ? cameraId : settingId);

  return (
    <div ref={wrapRef} style={{ flex: 1, minWidth: 0, position: 'relative' }}>
      <button
        type="button"
        onClick={toggleOpen}
        disabled={!canSelectRecipients}
        title={disabledReason || (recipientDisabled ? 'Save an attendance zone or select Check-in/Check-out camera type to assign recipients'
          : canSelectRecipients ? (emailOnly ? 'Select check-in/out email recipients' : 'Select alert recipients') : 'No saved setting for this detection type')}
        style={{
          width: '100%',
          height: 36,
          borderRadius: 8,
          border: '1px solid var(--bd)',
          cursor: !canSelectRecipients ? 'not-allowed' : 'pointer',
          fontSize: 12,
          fontWeight: 600,
          color: !canSelectRecipients ? 'var(--tx3)' : 'var(--tx2)',
          background: 'var(--bg2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          opacity: !canSelectRecipients ? 0.65 : 1,
        }}
      >
        {saving ? (
          <span
            style={{
              width: 13,
              height: 13,
              borderRadius: '50%',
              border: '2px solid rgba(236,72,153,.25)',
              borderTopColor: '#ec4899',
              animation: 'vq-spin .7s linear infinite',
            }}
          />
        ) : (
          <Users size={15} />
        )}
        {buttonLabel}
        <ChevronDown size={13} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Select alert recipients"
          style={{
            position: 'absolute',
            top: 42,
            right: 0,
            width: 'min(380px, 90vw)',
            maxHeight: 460,
            display: 'flex',
            flexDirection: 'column',
            zIndex: 80,
            background: 'var(--bg1solid)',
            border: '1px solid var(--bd)',
            borderRadius: 14,
            boxShadow: '0 18px 44px rgba(15,23,42,.22)',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '14px 14px 10px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--tx)' }}>Alert recipients</span>
                {selectedCount > 0 && (
                  <span style={{ padding: '1px 8px', borderRadius: 999, background: 'rgba(59,130,246,.12)', color: 'var(--blue)', fontSize: 10.5, fontWeight: 700 }}>
                    {selectedCount} selected
                  </span>
                )}
              </div>
              <div style={{ marginTop: 2, fontSize: 11, color: 'var(--tx3)' }}>Emailed when this detection raises an alert</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              style={{ width: 26, height: 26, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 7, border: '1px solid var(--bd)', background: 'transparent', color: 'var(--tx3)', cursor: 'pointer' }}
            >
              <X size={13} />
            </button>
          </div>

          {loading ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', fontSize: 12, color: 'var(--tx3)' }}>Loading recipients...</div>
          ) : offered.length === 0 ? (
            <div style={{ padding: '28px 14px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              <Users size={20} color="var(--tx3)" />
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--tx2)' }}>No verified recipients yet</span>
              <span style={{ fontSize: 11, color: 'var(--tx3)' }}>Add and verify them on the Alert Recipients page.</span>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 14px 12px', borderBottom: '1px solid var(--bd)' }}>
                <MultiSelect
                  options={departmentOptions}
                  value={deptFilter}
                  onChange={changeDeptFilter}
                  placeholder="All departments"
                  searchPlaceholder="Search departments..."
                  msg="No departments"
                  inlinePanel
                />
                <div style={{ position: 'relative' }}>
                  <Search size={13} color="var(--tx3)" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                  <input
                    id="recipient-picker-search"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by name or email"
                    style={{ width: '100%', boxSizing: 'border-box', height: 34, padding: '0 10px 0 30px', borderRadius: 9, border: '1px solid var(--bd)', background: 'var(--bg2)', color: 'var(--tx)', fontSize: 12, outline: 'none' }}
                  />
                </div>
              </div>

              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 6 }}>
                {selectedCount > 0 && sectionHead(
                  `Selected · ${selectedCount}`,
                  hiddenSelected > 0 && (
                    <span style={{ fontWeight: 600, textTransform: 'none', letterSpacing: 0 }}>{hiddenSelected} hidden by filter</span>
                  ),
                )}
                {selectedRows.map(renderRow)}
                {sectionHead(
                  `${deptFilter.length ? 'In these departments' : 'Everyone else'} · ${otherRows.length}`,
                  otherRows.length > 0 && (
                    <button
                      type="button"
                      onClick={selectAllShown}
                      disabled={saving}
                      style={{ border: 'none', background: 'none', padding: 0, fontSize: 11, fontWeight: 600, textTransform: 'none', letterSpacing: 0, color: 'var(--blue)', cursor: saving ? 'wait' : 'pointer' }}
                    >
                      Select all ({otherRows.length})
                    </button>
                  ),
                )}
                {otherRows.length > 0
                  ? otherRows.map(renderRow)
                  : <div style={{ padding: '8px 14px 12px', fontSize: 12, color: 'var(--tx3)' }}>{q || deptFilter.length ? 'No one else matches this filter.' : 'Everyone is already selected.'}</div>}
              </div>
            </>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderTop: '1px solid var(--bd)', background: 'var(--bg2)' }}>
            <span style={{ fontSize: 11, color: 'var(--tx3)' }}>{saving ? 'Saving...' : 'Changes save automatically'}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              style={{ height: 30, padding: '0 16px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg,var(--blue),var(--violet))', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ScheduleFieldDropdown({
  label,
  value,
  options,
  placeholder,
  onChange,
  disabled,
  readOnly = false,
  onReadOnlyClick,
  icon: Icon,
  searchable = false,
  minMenuWidth = 260
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 0, openUp: false });
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);

  const filtered = searchable && query
    ? options.filter((o) => o.toLowerCase().includes(query.toLowerCase()))
    : options;

  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const menuW = Math.max(r.width, minMenuWidth);
    const menuH = 168 + (searchable ? 44 : 0);
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < menuH + 8 && r.top > spaceBelow;
    const left = Math.min(r.left, window.innerWidth - menuW - 8);
    setCoords({ top: openUp ? r.top : r.bottom, left: Math.max(8, left), width: menuW, openUp });
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (
        triggerRef.current && !triggerRef.current.contains(e.target) &&
        listRef.current && !listRef.current.contains(e.target)
      ) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onResize = () => place();
    const onScroll = (e) => {
      if (listRef.current && listRef.current.contains(e.target)) return;
      const el = triggerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) setOpen(false);
      else place();
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) { setQuery(''); return; }
    if (listRef.current) {
      const sel = listRef.current.querySelector('[data-selected="true"]');
      if (sel) sel.scrollIntoView({ block: 'center' });
    }
    if (searchable && searchRef.current) searchRef.current.focus();
  }, [open, searchable]);

  const list = open && !disabled && createPortal(
    <div
      ref={listRef}
      style={{
        position: 'fixed', top: coords.top, left: coords.left, width: coords.width,
        transform: coords.openUp ? 'translateY(-100%)' : 'none', zIndex: 10000,
        borderRadius: 12, border: '1px solid var(--bd)', background: 'var(--bg1solid)',
        boxShadow: '0 10px 25px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.1)', overflow: 'hidden',
      }}
    >
      {searchable && (
        <div style={{ padding: 6, borderBottom: '1px solid var(--bd)' }}>
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search..."
            style={{
              width: '100%', height: 32, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
              background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12.5, color: 'var(--tx)', outline: 'none',
            }}
          />
        </div>
      )}
      <ul className="vq-scroll" style={{ maxHeight: 168, overflowY: 'auto', margin: 0, padding: 4, listStyle: 'none' }}>
        {filtered.length === 0 && (
          <li style={{ padding: '8px 10px', fontSize: 12.5, color: 'var(--tx2)' }}>No matches</li>
        )}
        {filtered.map((opt) => {
          const selected = opt === value;
          return (
            <li key={opt} data-selected={selected}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); onChange(opt); setOpen(false); }}
                style={{
                  width: '100%', textAlign: 'left', padding: '7px 10px', borderRadius: 7, border: 'none',
                  cursor: 'pointer', fontSize: 13, fontWeight: selected ? 600 : 400,
                  background: selected ? '#7c3aed' : 'transparent',
                  color: selected ? '#fff' : 'var(--tx)',
                }}
                onMouseEnter={(e) => { if (!selected) e.currentTarget.style.background = 'var(--bg3)'; }}
                onMouseLeave={(e) => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
              >
                {opt}
              </button>
            </li>
          );
        })}
      </ul>
    </div>,
    document.body
  );

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      {/* Border container that acts as trigger */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled && !readOnly}
        onClick={() => readOnly ? onReadOnlyClick?.() : !disabled && setOpen((o) => !o)}
        style={{
          width: '100%',
          height: 48,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '0 16px',
          borderRadius: 12,
          boxSizing: 'border-box',
          fontSize: 14,
          textAlign: 'left',
          background: 'var(--bg1solid)',
          border: `1px solid ${open ? 'var(--violet)' : 'var(--bd2)'}`,
          color: disabled ? 'var(--tx3)' : 'var(--tx)',
          cursor: disabled && !readOnly ? 'not-allowed' : 'pointer',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {Icon && <Icon size={18} style={{ color: 'var(--tx2)', flexShrink: 0 }} />}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
            {value || placeholder}
          </span>
        </div>
        {!readOnly && <ChevronDown size={16} style={{ flexShrink: 0, color: 'var(--tx2)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
      </button>

      {/* Floating label positioned on the top border */}
      <span
        style={{
          position: 'absolute',
          top: 0,
          left: 14,
          transform: 'translateY(-50%)',
          background: 'var(--bg1solid)',
          padding: '0 6px',
          fontSize: 11,
          fontWeight: 600,
          color: 'var(--tx2)',
          pointerEvents: 'none',
          whiteSpace: 'nowrap'
        }}
      >
        {label}
      </span>

      {list}
    </div>
  );
}

/**
 * Icon-only trigger that opens a small popover listing days with a time range
 * to copy from. Replaces the native <select> so the day list doesn't compete
 * for width with the time inputs next to it.
 */
function CopyFromButton({ options, onPick, disabled, title }) {
  const MENU_WIDTH = 160;
  const MENU_MAX_HEIGHT = 200;
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - MENU_WIDTH - 8);
    const menuHeight = Math.min(MENU_MAX_HEIGHT, options.length * 34) + 32;
    const openUp = r.bottom + 6 + menuHeight > window.innerHeight - 8 && r.top > menuHeight;
    setCoords({
      top: openUp ? r.top - 6 : r.bottom + 6,
      left: Math.min(Math.max(8, r.left), maxLeft),
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onDocClick = (event) => {
      if (
        btnRef.current && !btnRef.current.contains(event.target) &&
        menuRef.current && !menuRef.current.contains(event.target)
      ) setOpen(false);
    };
    const onKey = (event) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        title={title}
        style={{
          display: 'grid',
          placeItems: 'center',
          width: 32,
          height: 32,
          borderRadius: 8,
          border: `1px solid ${open ? 'var(--violet)' : 'var(--bd)'}`,
          background: open ? 'color-mix(in srgb, var(--violet) 12%, var(--bg2))' : 'transparent',
          color: disabled ? 'var(--tx3)' : '#7c3aed',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.55 : 1,
        }}
      >
        <CopyPlus size={15} />
      </button>

      {open && !disabled && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            transform: coords.openUp ? 'translateY(-100%)' : 'none',
            width: MENU_WIDTH,
            maxWidth: 'calc(100vw - 16px)',
            zIndex: 10000,
            borderRadius: 10,
            border: '1px solid var(--bd)',
            background: 'var(--bg1solid)',
            boxShadow: '0 10px 25px -5px rgba(0,0,0,0.18)',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '7px 10px', fontSize: 10.5, fontWeight: 700, color: 'var(--tx3)', borderBottom: '1px solid var(--bd)' }}>
            Copy from…
          </div>
          <div style={{ maxHeight: 200, overflowY: 'auto', padding: 4 }}>
            {options.map((sourceDay) => (
              <button
                key={sourceDay}
                type="button"
                onClick={() => {
                  onPick(sourceDay);
                  setOpen(false);
                }}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '7px 9px',
                  borderRadius: 7,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--tx)',
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg2)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                {titleCase(sourceDay)}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function ApplyToAllDaysButton({ options, onPick, disabled, title }) {
  const MENU_WIDTH = 180;
  const MENU_MAX_HEIGHT = 200;
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - MENU_WIDTH - 8);
    const menuHeight = Math.min(MENU_MAX_HEIGHT, options.length * 34) + 32;
    const openUp = r.bottom + 6 + menuHeight > window.innerHeight - 8 && r.top > menuHeight;
    setCoords({
      top: openUp ? r.top - 6 : r.bottom + 6,
      left: Math.min(Math.max(8, r.right - MENU_WIDTH), maxLeft),
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onDocClick = (event) => {
      if (
        btnRef.current && !btnRef.current.contains(event.target) &&
        menuRef.current && !menuRef.current.contains(event.target)
      ) setOpen(false);
    };
    const onKey = (event) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((current) => !current)}
        disabled={disabled}
        title={title}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          height: 34,
          padding: '0 12px',
          borderRadius: 8,
          border: '1px solid var(--bd)',
          background: 'color-mix(in srgb, var(--violet) 12%, var(--bg2))',
          color: disabled ? 'var(--tx3)' : '#7c3aed',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          fontSize: 12,
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
      >
        <CopyPlus size={14} />
        Apply to all days
      </button>

      {open && !disabled && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            transform: coords.openUp ? 'translateY(-100%)' : 'none',
            width: MENU_WIDTH,
            maxWidth: 'calc(100vw - 16px)',
            zIndex: 10000,
            borderRadius: 10,
            border: '1px solid var(--bd)',
            background: 'var(--bg1solid)',
            boxShadow: '0 10px 25px -5px rgba(0,0,0,0.18)',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '7px 10px', fontSize: 10.5, fontWeight: 700, color: 'var(--tx3)', borderBottom: '1px solid var(--bd)' }}>
            Use schedule from
          </div>
          <div style={{ maxHeight: MENU_MAX_HEIGHT, overflowY: 'auto', padding: 4 }}>
            {options.map((day) => (
              <button
                key={day}
                type="button"
                onClick={() => {
                  onPick(day);
                  setOpen(false);
                }}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '7px 9px',
                  borderRadius: 7,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--tx)',
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg2)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                {titleCase(day)}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function TimeInput12({ value, onChange, disabled }) {
  const MENU_WIDTH = 180;
  const MENU_HEIGHT = 216;
  const parsed = parseTime12(value);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, openUp: false });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const update = (part, nextValue) => {
    const next = { ...parsed, [part]: nextValue };
    onChange(toTime24(next.hour, next.minute, next.period));
  };

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - MENU_WIDTH - 8);
    const openUp = r.bottom + 6 + MENU_HEIGHT > window.innerHeight - 8 && r.top > MENU_HEIGHT;
    setCoords({
      top: openUp ? r.top - 6 : r.bottom + 6,
      left: Math.min(Math.max(8, r.left), maxLeft),
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    place();
    const onDocClick = (event) => {
      if (
        btnRef.current && !btnRef.current.contains(event.target) &&
        menuRef.current && !menuRef.current.contains(event.target)
      ) setOpen(false);
    };
    const onKey = (event) => event.key === 'Escape' && setOpen(false);
    const onScroll = (event) => {
      if (menuRef.current && menuRef.current.contains(event.target)) return;
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) setOpen(false);
      else place();
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, parsed.hour, parsed.minute, parsed.period]);

  const renderColumn = (items, selected, part) => (
    <div style={{ maxHeight: MENU_HEIGHT, overflowY: 'auto', padding: 4, borderRight: part === 'period' ? 'none' : '1px solid var(--bd)' }}>
      {items.map((item) => {
        const active = item === selected;
        return (
          <button
            key={item}
            type="button"
            onClick={() => {
              update(part, item);
              if (part === 'period') setOpen(false);
            }}
            style={{
              width: '100%',
              height: 28,
              border: 'none',
              borderRadius: 2,
              background: active ? '#0b84ff' : 'transparent',
              color: active ? '#fff' : 'var(--tx)',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: active ? 700 : 500,
            }}
          >
            {item}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        style={{
          height: 30,
          minWidth: 112,
          border: '1px solid var(--bd2)',
          borderRadius: 8,
          padding: '0 8px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          fontSize: 12.5,
          fontWeight: 700,
          color: disabled ? 'var(--tx3)' : 'var(--tx)',
          background: 'var(--bg1solid)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          flexShrink: 0,
        }}
      >
        {parsed.hour}:{parsed.minute} {parsed.period}
        <Clock size={12} style={{ color: 'var(--tx2)', flexShrink: 0 }} />
      </button>

      {open && !disabled && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            transform: coords.openUp ? 'translateY(-100%)' : 'none',
            width: MENU_WIDTH,
            zIndex: 10000,
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            border: '1px solid var(--bd)',
            background: 'var(--bg1solid)',
            boxShadow: '0 10px 25px -5px rgba(0,0,0,0.18)',
            overflow: 'hidden',
          }}
        >
          {renderColumn(TIME_HOURS_12, parsed.hour, 'hour')}
          {renderColumn(TIME_MINUTES, parsed.minute, 'minute')}
          {renderColumn(['AM', 'PM'], parsed.period, 'period')}
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * Detail card for the selected detection: identity + enable toggle, sensitivity
 * slider, the four config stats and the two configure actions.
 *
 * Sensitivity is lifted to the page (`onSensitivityChange`) so the value
 * survives switching between detections; persisting it is a PATCH away once the
 * API exists.
 */
export default function DetectionDetailPanel({
  model,
  category,
  onToggle,
  toggleDisabled,
  onSensitivityChange,
  onThresholdChange,
  onEditZones,
  onResetSetting,
  onResetThresholds,
  resetDisabled = false,
  resetThresholdDisabled = false,
  settingId: configuredSettingId,
  channel,
  cameraTypeSaving = false,
  onScheduleSaved,
  initialAlerts = [],
  onRecipientsChange,
  canEdit = true,
  hideToggle = false,
  scheduleOnly = false,
  hideThresholds = false,
  recipientUnavailableReason,
  onPrepareSchedule,
}) {
  const { timezone } = useTimezone();
  const Icon = detectionIconFor(model, category?.icon);
  const color = category?.color || 'var(--blue)';
  const sensitivity = model.sensitivity;
  const appliedCameras = model.appliedCameras == null ? 'N/A' : model.appliedCameras;
  const minConfidence = model.minConfidence == null ? 'N/A' : `${model.minConfidence}%`;
  const statusValue = model.status || (model.active ? 'Active' : 'Paused');
  const scheduleFallback = formatScheduleMode(model.scheduleMode || model.schedule, 'N/A');
  const thresholdKeys = model.thresholds ? Object.keys(model.thresholds) : [];
  const usesThresholds = thresholdKeys.length > 0;
  const isBlurredCameraDetection = model?.settingType === 'blurredCameraDetectionSettings';
  const isCansStackDetection = isCansStackDetectionType(model?.settingType || model?.id);
  const thresholdsBlockedByInactive = !hideToggle && !model.active;
  const thresholdsBlockedByAccess = !canEdit;
  const resetThresholdActionDisabled = resetThresholdDisabled || thresholdsBlockedByAccess || thresholdsBlockedByInactive;
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [preparedSettingId, setPreparedSettingId] = useState(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleForm, setScheduleForm] = useState(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  // The schedule as last loaded from the API, not the in-progress form.
  const loadedScheduleRef = useRef(null);
  const [actualScheduleMode, setActualScheduleMode] = useState('Loading...');

  const channelId = channel?._id || channel?.channelId || channel?.id;
  const settingId = configuredSettingId || preparedSettingId;
  const scheduleDisabled = !canEdit || (!settingId && !onPrepareSchedule) || !channelId || scheduleLoading;
  const scheduleDisabledTitle = !channelId
    ? 'Select a camera to edit schedule'
    : !canEdit
      ? 'You only have view access for detections'
      : 'Create detection setting first to edit schedule';

  // Detection-service success/failure toasts for schedule changes on this
  // camera are owned by the parent Detections.jsx (it listens on
  // `detectionSchedule_${adminId}` and refetches the camera on every event) —
  // kept in one place so a save doesn't toast twice.

  useEffect(() => {
    let alive = true;
    if (!settingId || !channelId) {
      setActualScheduleMode(scheduleFallback);
      return;
    }
    setActualScheduleMode('Loading...');
    getDetectionSchedule(settingId, channelId)
      .then((res) => {
        if (!alive) return;
        const mode = res?.schedule?.mode || 'always';
        setActualScheduleMode(formatScheduleMode(mode, scheduleFallback));
      })
      .catch(() => {
        if (alive) setActualScheduleMode(scheduleFallback);
      });
    return () => { alive = false; };
  }, [settingId, channelId, scheduleFallback]);

  async function openSchedule() {
    if (scheduleDisabled) {
      toast.error(scheduleDisabledTitle);
      return;
    }
    setScheduleOpen(true);
    setScheduleLoading(true);
    setScheduleError('');
    try {
      const id = settingId || await onPrepareSchedule();
      if (!id) throw new Error('Could not prepare the camera schedule.');
      if (!settingId) setPreparedSettingId(id);
      const res = await getDetectionSchedule(id, channelId);
      // Keep the schedule exactly as it was stored. Switching to Always has to
      // know whether custom ranges were previously SAVED, which the form state
      // cannot answer once the user has started editing it.
      loadedScheduleRef.current = res?.schedule || null;
      const defaultPayload = res?.schedule
        ? { mode: res.schedule.mode, timezone, days: res.schedule.days || {} }
        : { mode: 'always', timezone, days: { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] } };
      setScheduleForm(defaultPayload);
    } catch (e) {
      setScheduleError(e?.response?.data?.message || e?.message || 'Failed to load schedule');
    } finally {
      setScheduleLoading(false);
    }
  }

  function closeSchedule() {
    if (scheduleLoading) return;
    setScheduleOpen(false);
    setScheduleForm(null);
    setScheduleError('');
  }

  function explainThresholdControl(action) {
    if (thresholdsBlockedByInactive) {
      toast.error(action === 'reset'
        ? 'Please enable the detection to reset the threshold.'
        : 'Please enable the detection first to set the threshold.');
      return true;
    }
    if (thresholdsBlockedByAccess) {
      toast.error('You only have view access for detections.');
      return true;
    }
    return false;
  }

  /**
   * Shares lib/detectionSchedule with the Global Detection Scheduling form and
   * mirrors the server's Joi rules, so the same schedule is judged identically
   * wherever it is edited.
   *
   * A range whose end is before its start is an overnight range (22:00 -> 08:00
   * = "until 08:00 tomorrow"), not an error. That matters even here, where each
   * day holds a single range: an overnight Monday range occupies the start of
   * Tuesday, so it can still collide with Tuesday's own range — a clash the old
   * per-range `start >= end` check had no way to see.
   *
   * Returns '' (not null) when valid — the callers treat the result as a
   * truthy-or-not error string.
   */
  /**
   * The override expiry as a short local string, or '' when none is live.
   * Recomputed on render rather than memoised: it has to stop showing once
   * the expiry passes, and a stale-by-a-minute label is the whole problem
   * this notice exists to prevent.
   */
  const overrideResumesAt = (() => {
    const raw = model?.overrideUntil;
    if (!raw) return '';
    const until = utcToConfiguredTimezone(raw);
    if (!until || until.valueOf() <= Date.now()) return '';
    const sameDay = until.isSame(nowInConfiguredTimezone(), 'day');
    return until.format(sameDay ? 'hh:mm A' : 'ddd, hh:mm A');
  })();

  function validateScheduleForm() {
    if (!scheduleForm) return 'Missing schedule data.';
    if (!scheduleForm.timezone) return 'Please select a timezone.';

    const mode = scheduleForm.mode || 'always';
    if (mode === 'custom') {
      const days = ensureDays(scheduleForm.days);
      if (!Object.values(days).flat().length) return 'Please add at least one active time range.';

      return validateScheduleDays(days) || '';
    }

    return '';
  }

  function ensureDays(d) {
    const base = { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] };
    const formatted = {};
    for (const day of Object.keys(base)) {
        formatted[day] = d?.[day] || [];
    }
    return formatted;
  }

  function addInterval(day) {
    setScheduleForm((s) => {
      const days = ensureDays(s.days);
      return { ...s, days: { ...days, [day]: [...(days[day] || []), { start: '09:00', end: '18:00' }] } };
    });
  }

  function removeInterval(day, idx) {
    setScheduleForm((s) => {
      const days = ensureDays(s.days);
      return { ...s, days: { ...days, [day]: (days[day] || []).filter((_, i) => i !== idx) } };
    });
  }

  function updateInterval(day, idx, field, value) {
    setScheduleForm((s) => {
      const days = ensureDays(s.days);
      const next = (days[day] || []).map((it, i) => (i === idx ? { ...it, [field]: value } : it));
      return { ...s, days: { ...days, [day]: next } };
    });
  }

  function copyIntervalFromDay(sourceDay, targetDay) {
    if (!sourceDay || sourceDay === targetDay) return;
    setScheduleForm((s) => {
      const days = ensureDays(s.days);
      const sourceRanges = days[sourceDay] || [];
      if (!sourceRanges.length) return s;
      return {
        ...s,
        days: {
          ...days,
          [targetDay]: sourceRanges.map((range) => ({ ...range })),
        },
      };
    });
    toast.success(`${titleCase(sourceDay)} schedule copied to ${titleCase(targetDay)}.`);
  }

  function copyIntervalToAllDays(sourceDay) {
    if (!sourceDay) return;
    setScheduleForm((s) => {
      const days = ensureDays(s.days);
      const sourceRanges = days[sourceDay] || [];
      if (!sourceRanges.length) return s;
      const nextDays = {};
      SCHEDULE_DAYS.forEach((day) => {
        nextDays[day] = sourceRanges.map((range) => ({ ...range }));
      });
      return { ...s, days: nextDays };
    });
    toast.success(`${titleCase(sourceDay)} schedule copied to all days.`);
  }

  async function submitSchedule() {
    if (!settingId || !channelId) return setScheduleError('Missing setting or channel id');
    const validationError = validateScheduleForm();
    if (validationError) {
      setScheduleError(validationError);
      toast.error(validationError);
      return;
    }
    if (!scheduleForm) return setScheduleError('Missing schedule data');
    setScheduleLoading(true);
    setScheduleError('');
    try {
      const always = (scheduleForm.mode || 'always') === 'always';
      const payload = { mode: scheduleForm.mode, timezone, days: ensureDays(scheduleOnly && always ? {} : scheduleForm.days) };

      // Switching an existing Custom schedule to Always: the saved ranges have
      // to go, not just be ignored. Sending them back under mode 'always' left
      // them in the database, so they reappeared the moment anyone switched
      // back to Custom. Delete is what the app already uses to mean Always —
      // its own handler sets the mode to Always afterwards.
      const savedDays = loadedScheduleRef.current?.days || {};
      const hadSavedRanges = Object.values(savedDays).some(
        (ranges) => Array.isArray(ranges) && ranges.length > 0,
      );
      const clearingCustomRanges = !scheduleOnly && always && hadSavedRanges;

      const response = clearingCustomRanges
        ? await deleteDetectionSchedule(settingId, channelId)
        : await updateDetectionSchedule(settingId, channelId, payload);
      const message = response?.message || 'Schedule saved successfully';
      toast.success(message);
      const newMode = scheduleForm.mode || 'always';
      setActualScheduleMode(newMode.charAt(0).toUpperCase() + newMode.slice(1));
      if (typeof onScheduleSaved === 'function') await onScheduleSaved();
      closeSchedule();
    } catch (e) {
      const message = e?.response?.data?.message || e?.message || 'Failed to update schedule';
      setScheduleError(message);
      toast.error(message);
    } finally {
      setScheduleLoading(false);
    }
  }

  function requestDeleteSchedule() {
    setScheduleError('');
    setConfirmDeleteOpen(true);
  }

  async function confirmDeleteSchedule() {
    if (!settingId || !channelId) return setScheduleError('Missing setting or channel id');
    setScheduleLoading(true);
    setScheduleError('');
    try {
      const response = await deleteDetectionSchedule(settingId, channelId);
      const message = response?.message || 'Schedule deleted successfully';
      toast.success(message);
      setActualScheduleMode('Always');
      if (typeof onScheduleSaved === 'function') await onScheduleSaved();
      setConfirmDeleteOpen(false);
      closeSchedule();
    } catch (e) {
      const message = e?.response?.data?.message || e?.message || 'Failed to delete schedule';
      setScheduleError(message);
      toast.error(message);
    } finally {
      setScheduleLoading(false);
    }
  }

  const hasSelectedRange =
    scheduleForm?.mode === 'custom' &&
    Object.values(scheduleForm?.days || {}).some(
      (ranges) => Array.isArray(ranges) && ranges.length > 0
    );
  return (
    <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span
          style={{
            width: 36,
            height: 36,
            flex: '0 0 auto',
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: category?.tint || 'var(--bg2)',
            color,
          }}
        >
          {Icon ? <Icon size={18} strokeWidth={1.9} /> : null}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span
            style={{
              display: 'block',
              fontFamily: 'var(--disp)',
              fontSize: 15,
              fontWeight: 600,
              color: 'var(--tx)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={model.displayName || model.name}
          >
            {model.displayName || model.name}
          </span>
          <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--tx2)', marginTop: 3 }}>
            {category?.label} · {model.subtitle}
          </span>
        </span>
        <span style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 16 }}>
          {!scheduleOnly && !hideThresholds && <button
            type="button"
            onClick={() => {
              if (explainThresholdControl('reset')) return;
              if (resetThresholdDisabled) return;
              onResetThresholds();
            }}
            disabled={resetThresholdDisabled && !thresholdsBlockedByInactive && !thresholdsBlockedByAccess}
            aria-disabled={resetThresholdActionDisabled}
            title={thresholdsBlockedByInactive
              ? 'Enable this detection to reset thresholds'
              : resetThresholdDisabled
                ? 'No saved setting for this detection type'
                : 'Reset detection thresholds'}
            style={{
              height: 30,
              maxWidth: 210,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid var(--bd)',
              background: 'var(--bg2)',
              color: resetThresholdActionDisabled ? 'var(--tx3)' : '#ec4899',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              cursor: resetThresholdActionDisabled ? 'not-allowed' : 'pointer',
              opacity: resetThresholdActionDisabled ? 0.6 : 1,
              fontSize: 11.5,
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
            aria-label="Reset detection thresholds"
          >
            <ListRestart size={15} style={{ flex: '0 0 auto' }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>Reset detection thresholds</span>
          </button>}
          {!hideToggle && <Toggle on={model.active} onChange={onToggle} disabled={toggleDisabled} />}
        </span>
      </div>

      {/* A manual toggle that contradicts the schedule holds only until the
          schedule would next have changed the state anyway. Without saying so,
          the camera coming back on by itself later reads as a bug. */}
      {overrideResumesAt && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            marginTop: 10,
            padding: '9px 12px',
            borderRadius: 9,
            border: '1px solid rgba(59,130,246,.28)',
            background: 'rgba(59,130,246,.09)',
            fontSize: 11.5,
            lineHeight: 1.45,
            color: 'var(--tx2)',
          }}
        >
          <Clock3 size={14} style={{ color: 'var(--blue)', flex: '0 0 auto', marginTop: 1 }} />
          <span>
            Set manually, overriding the schedule. The schedule resumes at{' '}
            <strong style={{ color: 'var(--tx)' }}>{overrideResumesAt}</strong>. Toggle it back to hand
            control over sooner.
          </span>
        </div>
      )}

      {/* Dynamic threshold rows: one slider per key from the API. */}
      {!scheduleOnly && !hideThresholds && usesThresholds && (
        <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
          {thresholdKeys.map((key) => {
            const value = model.thresholds[key] ?? 70;
            const label = thresholdLabel(key);
            return (
              <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span
                  style={{
                    fontSize: 11.5,
                    color: 'var(--tx2)',
                    flex: '0 0 auto',
                  }}
                  title={label}
                >
                  {label}
                </span>
                <span
                  onPointerDownCapture={(event) => {
                    if (!thresholdsBlockedByInactive && !thresholdsBlockedByAccess) return;
                    event.preventDefault();
                    explainThresholdControl('set');
                  }}
                  style={{ flex: 1, minWidth: 0, display: 'flex' }}
                >
                  <input
                    type="range"
                    className="vq-det-range"
                    min={0}
                    max={100}
                    value={value}
                    disabled={thresholdsBlockedByInactive || thresholdsBlockedByAccess}
                    onChange={(e) => {
                      if (explainThresholdControl('set')) return;
                      onThresholdChange(key, Number(e.target.value));
                    }}
                    onKeyDown={(event) => {
                      if (!thresholdsBlockedByInactive && !thresholdsBlockedByAccess) return;
                      event.preventDefault();
                      explainThresholdControl('set');
                    }}
                    aria-label={`${model.displayName || model.name} ${label}`}
                    title={thresholdsBlockedByInactive ? 'Enable this detection to set thresholds' : undefined}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      background: `linear-gradient(to right, #7c3aed ${value}%, var(--sliderrest, rgba(148,163,184,0.45)) ${value}%)`,
                      opacity: model.active ? 1 : 0.5,
                    }}
                  />
                </span>
                <span
                  style={{
                    flex: '0 0 auto',
                    minWidth: 22,
                    textAlign: 'right',
                    fontFamily: 'var(--mono)',
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: '#ec4899',
                  }}
                >
                  {value}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Config stats */}
      <div
        className="vq-det-detail-stats"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, marginTop: 16 }}
      >
        <StatBox
          label="Status"
          value={statusValue}
          color={String(statusValue).toLowerCase() === 'active' ? 'var(--ok)' : 'var(--tx3)'}
        />
        <StatBox label="Schedule" value={actualScheduleMode} />
        {!scheduleOnly && <StatBox label="Applied Cameras" value={appliedCameras} />}
        {!scheduleOnly && !hideThresholds && <StatBox label="Min Confidence" value={minConfidence} color="#ec4899" />}
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
        {!isBlurredCameraDetection && !isCansStackDetection && onEditZones && <button
          type="button"
          onClick={onEditZones}
          disabled={!canEdit}
          style={{
            flex: 1,
            height: 36,
            borderRadius: 8,
            border: 0,
            cursor: canEdit ? 'pointer' : 'not-allowed',
            fontSize: 12,
            fontWeight: 600,
            color: '#fff',
            background: 'linear-gradient(135deg,#ec4899,var(--violet))',
            boxShadow: '0 6px 18px rgba(236,72,153,.25)',
            opacity: canEdit ? 1 : 0.65,
          }}
        >
          Edit zones &amp; rules
        </button>}
        <button
          type="button"
          onClick={openSchedule}
          disabled={scheduleDisabled}
          title={scheduleDisabled ? scheduleDisabledTitle : 'Edit schedule for this camera'}
          style={{
            flex: 1,
            height: 36,
            borderRadius: 8,
            border: '1px solid var(--bd)',
            cursor: scheduleDisabled ? 'not-allowed' : 'pointer',
            fontSize: 12,
            fontWeight: 600,
            color: scheduleDisabled ? 'var(--tx3)' : 'var(--tx2)',
            background: 'var(--bg2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            opacity: scheduleDisabled ? 0.65 : 1,
          }}
        >
          Edit Schedule
        </button>
        {!scheduleOnly && <button
          type="button"
          onClick={onResetSetting}
          disabled={resetDisabled || !canEdit}
          title={!canEdit ? 'You only have view access for detections' : (resetDisabled ? 'No saved setting for this detection type' : 'Reset selected detection settings')}
          style={{
            flex: 1,
            height: 36,
            borderRadius: 8,
            border: '1px solid var(--bd)',
            cursor: (resetDisabled || !canEdit) ? 'not-allowed' : 'pointer',
            fontSize: 12,
            fontWeight: 600,
            color: (resetDisabled || !canEdit) ? 'var(--tx3)' : 'var(--tx2)',
            background: 'var(--bg2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            opacity: (resetDisabled || !canEdit) ? 0.65 : 1,
          }}
        >
          <ListRestart size={15} />
          Reset Setting
        </button>}
        {!scheduleOnly && <RecipientSelectButton
          settingId={canEdit ? settingId : null}
          cameraId={channel?._id}
          emailOnly={isAttendanceDetectionType(model?.settingType || model?.id || model?.name)
            && ['checkin', 'checkout'].includes(channel?.checkType)}
          disabledReason={recipientUnavailableReason}
          recipientDisabled={Boolean(recipientUnavailableReason) || (isAttendanceDetectionType(model?.settingType || model?.id || model?.name)
            && (!canEdit || cameraTypeSaving || (!['checkin', 'checkout'].includes(channel?.checkType)
              && !channel?.detections?.faceAuthenticationSettings?.id?.settings?.referencePoints?.[channel?._id]?.length)))}
          initialAlerts={recipientUnavailableReason ? [] : initialAlerts}
          onSaved={onRecipientsChange}
        />}
      </div>
        {scheduleOpen && createPortal(
          <div
            onClick={() => { if (!scheduleLoading) closeSchedule(); }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(15, 23, 42, 0.4)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(720px, 94vw)',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                background: 'var(--bg1solid)',
                border: '1px solid var(--bd)',
                borderRadius: '20px',
                boxShadow: '0 20px 40px -15px rgba(124, 58, 237, 0.12), 0 0 0 1px rgba(124, 58, 237, 0.04)',
                overflow: 'hidden',
              }}
            >
              {/* Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 16,
                  padding: '24px 28px 18px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0 }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      display: 'grid',
                      placeItems: 'center',
                      background: '#7c3aed',
                      color: '#ffffff',
                      flexShrink: 0,
                    }}
                  >
                    <Calendar size={22} strokeWidth={2} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 20, fontWeight: 700, color: '#7c3aed', fontFamily: 'var(--disp, sans-serif)' }}>
                      Edit Schedule for {model.displayName || model.name}
                    </div>
                    <div style={{ marginTop: 4, fontSize: 13, color: 'var(--tx2)', lineHeight: 1.5 }}>
                      Set the timezone, mode and daily time ranges for the schedule.
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => { if (!scheduleLoading) closeSchedule(); }}
                  aria-label="Close schedule editor"
                  disabled={scheduleLoading}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: scheduleLoading ? 'var(--tx3)' : 'var(--tx3)',
                    cursor: scheduleLoading ? 'not-allowed' : 'pointer',
                    padding: 6,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: '50%',
                    transition: 'color 0.15s, background-color 0.15s',
                  }}
                  onMouseEnter={(e) => {
                    if (!scheduleLoading) {
                      e.currentTarget.style.color = 'var(--tx)';
                      e.currentTarget.style.backgroundColor = 'var(--bg3)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!scheduleLoading) {
                      e.currentTarget.style.color = 'var(--tx3)';
                      e.currentTarget.style.backgroundColor = 'transparent';
                    }
                  }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Body */}
              <div style={{ overflowY: 'auto', padding: '0 28px 24px', display: 'grid', gap: 20 }}>
                {/* Schedule Settings Header */}
                <div style={{ display: 'grid', gap: 12 }}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '.05em',
                      color: '#7c3aed',
                      textTransform: 'uppercase',
                      marginTop: 4,
                    }}
                  >
                    Schedule Settings
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                    <ScheduleFieldDropdown
                      label="Time zone"
                      value={timezone}
                      options={[timezone]}
                      readOnly
                      onReadOnlyClick={() => toast.info('Time zone can be managed from the Settings page.')}
                      icon={Globe}
                    />

                    <ScheduleFieldDropdown
                      label="Mode"
                      value={scheduleForm?.mode === 'always' ? 'Always' : 'Custom'}
                      options={['Always', 'Custom']}
                      disabled={scheduleLoading}
                      onChange={(val) => setScheduleForm((s) => ({ ...(s || {}), mode: val.toLowerCase() }))}
                      icon={Clock}
                    />
                  </div>
                </div>

                {/* Weekly Schedule Days List */}
                <div style={{ display: 'grid', gap: 10 }}>
                  {scheduleForm?.mode === 'always' ? (
                    <div
                      style={{
                        padding: '18px 20px',
                        borderRadius: '16px',
                        background: 'var(--bg2)',
                        border: '1px solid var(--bd)',
                        color: 'var(--tx)',
                      }}
                    >
                      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Always mode</div>
                      <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--tx2)' }}>
                        This detection is active continuously. Daily time ranges are not required when the schedule mode is Always.
                        Switch to Custom mode if you want to define specific active days and times.
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <ApplyToAllDaysButton
                          options={SCHEDULE_DAYS.filter((day) => (scheduleForm?.days?.[day] || []).length)}
                          disabled={scheduleLoading || !SCHEDULE_DAYS.some((day) => (scheduleForm?.days?.[day] || []).length)}
                          onPick={copyIntervalToAllDays}
                          title="Choose a day schedule to apply to every day"
                        />
                      </div>
                      {SCHEDULE_DAYS.map((day) => {
                        const ranges = scheduleForm?.days?.[day] || [];
                        const hasRange = ranges.length > 0;
                        const copyOptions = SCHEDULE_DAYS.filter((sourceDay) => sourceDay !== day && (scheduleForm?.days?.[sourceDay] || []).length);
                        return (
                        <div
                          key={day}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            flexWrap: 'wrap',
                            gap: 12,
                            padding: '12px 16px',
                            background: 'var(--bg1solid)',
                            border: '1px solid var(--bd)',
                            borderRadius: '12px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 9, width: 100, flexShrink: 0, paddingTop: 3 }}>
                            <div
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: '8px',
                                display: 'grid',
                                placeItems: 'center',
                                background: 'color-mix(in srgb, var(--violet) 12%, var(--bg2))',
                                color: '#7c3aed',
                                flexShrink: 0,
                              }}
                            >
                              <Calendar size={16} />
                            </div>
                            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--tx)' }}>
                              {titleCase(day)}
                            </span>
                          </div>
                          <div style={{ paddingTop: 1, flexShrink: 0 }}>
                            <CopyFromButton
                              options={copyOptions}
                              disabled={scheduleLoading || copyOptions.length === 0}
                              onPick={(sourceDay) => copyIntervalFromDay(sourceDay, day)}
                              title={copyOptions.length ? `Copy another day's schedule to ${titleCase(day)}` : 'No other day has a time range to copy'}
                            />
                          </div>
                          <div style={{ flex: '1 1 260px', minWidth: 260, display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {!hasRange ? (
                              <span style={{ fontSize: 13, color: 'var(--tx3)', paddingTop: 4 }}>No ranges</span>
                            ) : (
                              ranges.map((range, index) => (
                                <div key={index} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                  <TimeInput12
                                    value={range.start || '09:00'}
                                    disabled={scheduleLoading}
                                    onChange={(value) => updateInterval(day, index, 'start', value)}
                                  />
                                  <span style={{ fontSize: 13, color: 'var(--tx2)', fontWeight: 500 }}>to</span>
                                  <TimeInput12
                                    value={range.end || '18:00'}
                                    disabled={scheduleLoading}
                                    onChange={(value) => updateInterval(day, index, 'end', value)}
                                  />
                                  {/* An end before the start is a valid overnight range, not a
                                      typo. The stored value stays the one {start, end} the user
                                      typed — this only names what it means. */}
                                  {isOvernightRange(range) && (
                                    <span
                                      title={`Detection runs from ${range.start} to ${range.end} the following day`}
                                      style={{
                                        flexShrink: 0,
                                        fontSize: 10,
                                        fontWeight: 700,
                                        letterSpacing: '.02em',
                                        color: 'var(--blue)',
                                        background: 'rgba(59,130,246,.12)',
                                        border: '1px solid rgba(59,130,246,.28)',
                                        borderRadius: 5,
                                        padding: '2px 6px',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      next day
                                    </span>
                                  )}
                                  <button
                                    onClick={() => removeInterval(day, index)}
                                    type="button"
                                    disabled={scheduleLoading}
                                    style={{
                                      display: 'grid',
                                      placeItems: 'center',
                                      width: 28,
                                      height: 28,
                                      borderRadius: '8px',
                                      border: '1px solid var(--bd)',
                                      background: 'transparent',
                                      color: '#ef4444',
                                      cursor: scheduleLoading ? 'not-allowed' : 'pointer',
                                      flexShrink: 0,
                                    }}
                                    title="Remove time range"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                          <button
                            onClick={() => addInterval(day)}
                            type="button"
                            disabled={scheduleLoading}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              height: 32,
                              padding: '0 12px',
                              borderRadius: '8px',
                              border: 'none',
                              background: 'color-mix(in srgb, var(--violet) 12%, var(--bg2))',
                              color: '#7c3aed',
                              cursor: scheduleLoading ? 'not-allowed' : 'pointer',
                              fontWeight: 600,
                              fontSize: '13px',
                              flexShrink: 0,
                              marginLeft: 'auto',
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.background = 'color-mix(in srgb, var(--violet) 20%, var(--bg2))'}
                            onMouseLeave={(e) => e.currentTarget.style.background = 'color-mix(in srgb, var(--violet) 12%, var(--bg2))'}
                          >
                            <Plus size={14} strokeWidth={2.5} />
                            Add
                          </button>
                        </div>
                        );
                      })}
                    </>
                  )}
                </div>

                {/* Footer buttons */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  
                  {hasSelectedRange && (
                      <button
                        onClick={requestDeleteSchedule}
                        type="button"
                        className="vq-det-delete-schedule"
                        style={{
                          height: 44,
                          padding: '0 20px',
                          borderRadius: '10px',
                          cursor: 'pointer',
                          fontSize: '14px',
                          fontWeight: 600,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        <Trash2 size={15} />
                        Delete schedule
                      </button>
                    )}
                  </div>
                  <button
                    onClick={submitSchedule}
                    disabled={scheduleLoading}
                    type="button"
                    style={{
                      height: 44,
                      borderRadius: '10px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #7c3aed, #6d28d9)',
                      color: '#fff',
                      fontWeight: 600,
                      fontSize: '14px',
                      cursor: scheduleLoading ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      padding: '0 32px',
                      boxShadow: '0 4px 12px rgba(124, 58, 237, 0.2)',
                      transition: 'opacity 0.15s',
                    }}
                    onMouseEnter={(e) => {
                      if (!scheduleLoading) e.currentTarget.style.opacity = 0.95;
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.opacity = 1;
                    }}
                  >
                    {scheduleLoading ? (
                      'Saving...'
                    ) : (
                      <>
                        <CalendarCheck size={16} />
                        Save Schedule
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
        <ConfirmationModal
          open={confirmDeleteOpen}
          title="Delete schedule"
          message="Delete this custom schedule? This will remove the current schedule and revert the detection to Always mode."
          icon={<AlertCircle size={20} />}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          loading={scheduleLoading}
          onClose={() => setConfirmDeleteOpen(false)}
          onConfirm={confirmDeleteSchedule}
        />
    </div>
  );
}
