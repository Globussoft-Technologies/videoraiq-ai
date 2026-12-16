import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Search, ShieldCheck, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import AccessDenied from '../../../../components/AccessDenied';
import CameraStream from '../../../../components/CameraStream';
import { AsyncBoundary } from '../../../../components/States';
import { useApi } from '../../../../hooks/useApi';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';
import { usePermissions } from '@/context/PermissionContext';
import { useDetectionDisplayNames } from '@/context/DetectionDisplayNamesContext';
import MultiSelect from '../../../../components/MultiSelect';
import { createDetectionSetting, deleteDetectionSetting, getCamerasByNvr, getChannels, getDetectionSettings, getNvrs, resetDetectionThresholds, toggleChannelDetection, updateChannel, updateDetectionSetting } from '../../../../helpers/configure';
import { useSocket } from '../../../../context/SocketContext';
import { useAuth } from '../../../../context/AuthContext';
import { fetchDetectionTypes as fetchIncidentFilterTypes, fetchDetectionLogs, fetchIncidentStats } from '../../../../helpers/incidents';
import { timeOfDay } from '../../../../lib/format';
import DetectionZoneMarking from '../DetectionZoneMarking';
import SpecialDetectionSettings from './SpecialDetectionSettings';
import MachineOpsTypeSettings, { MachineOpsTypePicker } from './MachineOpsTypeSettings';
import { MACHINE_OPS_SETTING_TYPE, ROLLER_MACHINE_TYPE } from '../../../../helpers/machineOpsDetection?v=roller-export-1';
import { snapshotForPreview } from '../DetectionZoneMarking/preview';
import {
  ATTENDANCE_DETECTION_SETTING_TYPE,
  isAttendanceDetectionType,
  isCansStackDetectionType,
} from '../DetectionZoneMarking/constants';
import { DetectionSettingsCameraList } from '../DetectionSettings';
import {
  DETECTION_CATEGORIES,
  CATEGORY_BY_KEY,
  DETECTION_THRESHOLDS,
  buildDetectionModels,
  emptyIncidents,
  toPercent,
} from './detectionsData';
import DetectionCard from './DetectionCard';
import { useDetectionCatalog } from './useDetectionCatalog';
import DetectionDetailPanel from './DetectionDetailPanel';
import DetectionIncidents from './DetectionIncidents';
import { buildFullFrameDefaultPayload } from './FullFrameDetectionSettings';
import ConfirmDialog from '../DetectionZoneMarking/dialogs/ConfirmDialog';
import DetectionLimitDialog from '../../../../components/DetectionLimitDialog';
import NoDetectionLicense from '../../../../components/NoDetectionLicense';
import { licenseErrorFrom } from '../../../../helpers/license';
import { useLicense } from '@/context/LicenseContext';
import { useLogsConfig } from '@/context/LogsConfigContext';
import { SUPPORT_CONTACT } from '../../../../helpers/support';
import { PERSON_INTELLIGENCE, ANONYMOUS_TRACKING, DEFAULT_PERSON_CONFIDENCE, isPersonMovement, CONFIG_TRACKING_MODES } from '@/lib/personMovement';
import { detectionEnabled, mergeCameraDetectionStatus } from '../../../../helpers/cameraDetectionStatus';
import './detections.css';

const STATE_TABS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
];

const CAMERA_TYPE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'checkin', label: 'Check-in' },
  { value: 'checkout', label: 'Check-out' },
];

const INCIDENT_PAGE_SIZE = 12;

function compactSearchText(value) {
  return String(value || '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

function apiSettingTypeFor(settingType) {
  return isAttendanceDetectionType(settingType) ? ATTENDANCE_DETECTION_SETTING_TYPE : settingType;
}

function isSameSettingType(a, b) {
  if (isAttendanceDetectionType(a) && isAttendanceDetectionType(b)) return true;
  return a === b;
}

function normalizeIncidentKey(value) {
  return String(value || '')
    .replace(/settings$/i, '')
    .replace(/detection$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

function compactIncidentType(value) {
  return String(value || '').replace(/Settings$/, '');
}

function incidentTypeForDetection(model, incidentFilterTypes = []) {
  if (!model) return '';
  const candidates = [
    compactIncidentType(model.settingType || model.id),
    model.id,
    model.name,
    model.subtitle,
  ].filter(Boolean);
  const candidateKeys = new Set(candidates.map(normalizeIncidentKey));

  const match = incidentFilterTypes.find((item) => {
    const values = [
      item?.incidentType,
      item?.formattedIncidentType,
      item?.incidentName,
      item?.displayName,
      item?.name,
    ];
    return values.some((value) => candidateKeys.has(normalizeIncidentKey(value)));
  });

  const knownTypes = {
    personSittingOnCanDetectionSettings: 'personSittingOnCan',
    suspendedLoadSettings: 'personUnderSuspendedLoad',
    personPostureDetectionSettings: 'personPostureDetection',
    cansStackDetectionSettings: 'cansStackDetection',
  };
  return match?.incidentType || knownTypes[model.settingType || model.id] || '';
}

/** One chip style for every filter in the toolbar (category + state). */
const chipStyle = (active, hasDot) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  height: 28,
  padding: hasDot ? '0 10px 0 9px' : '0 12px',
  borderRadius: 8,
  fontSize: 11,
  fontWeight: active ? 600 : 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  color: active ? '#fff' : 'var(--tx2)',
  background: active ? 'linear-gradient(135deg,#ec4899,var(--violet))' : 'var(--bg2)',
  border: `1px solid ${active ? 'transparent' : 'var(--bd)'}`,
});

function StatCard({ label, value, sub, color = 'var(--tx)', small = false }) {
  return (
    <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 12, padding: '16px 18px' }}>
      <div style={{ fontSize: 11, color: 'var(--tx2)' }}>{label}</div>
      <div
        style={{
          fontFamily: 'var(--disp)',
          fontWeight: 700,
          fontSize: small ? 17 : 27,
          lineHeight: 1.15,
          letterSpacing: '-.02em',
          margin: small ? '9px 0 0' : '6px 0 0',
          color,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        title={small ? String(value) : undefined}
      >
        {value}
      </div>
      <div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 7, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {sub}
      </div>
    </div>
  );
}

function TrackingModePicker({ value, disabled, onChange }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const selected = CONFIG_TRACKING_MODES.find(mode => mode.value === value);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div className="grid w-fit gap-1 text-xs text-[var(--tx2)]">
      <span>Tracking mode</span>
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button ref={trigger} type="button" aria-label={`Tracking mode: ${selected?.label}`}
            aria-expanded={open && !disabled} disabled={disabled}
            className="flex h-9 min-w-44 cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 text-sm disabled:cursor-not-allowed">
            {selected?.label}
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="min-w-44 p-1" sideOffset={4}>
          <div role="group" aria-label="Tracking modes" onKeyDown={event => {
            if (event.key === 'Escape') close();
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const options = Array.from(event.currentTarget.querySelectorAll('button'));
            const current = options.indexOf(event.target);
            const step = event.key === 'ArrowUp' ? -1 : 1;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
              : (current + step + options.length) % options.length;
            options[next]?.focus();
          }}>
            {CONFIG_TRACKING_MODES.map(mode => (
              <button key={mode.value} type="button" aria-pressed={value === mode.value} autoFocus={value === mode.value}
                onClick={() => { close(); if (mode.value !== value) onChange(mode.value); }}
                className="block w-full cursor-pointer rounded-md px-3 py-2 text-left text-sm hover:bg-[var(--bg2)] focus-visible:outline-2 focus-visible:outline-[var(--brand)] aria-pressed:font-semibold aria-pressed:text-[var(--brand)]">
                {mode.label}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function CameraFilterDropdown({
  options = [],
  value,
  onChange,
  placeholder = 'Select Camera',
  loading = false,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef(null);
  const selected = options.find((option) => String(option.id) === String(value));

  useEffect(() => {
    const onClick = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((option) => String(option.label || '').toLowerCase().includes(needle));
  }, [options, query]);

  return (
    <div ref={wrapperRef} style={{ position: 'relative', width: '100%' }}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setOpen((next) => !next);
        }}
        style={{
          width: '100%',
          height: 34,
          padding: '0 34px 0 12px',
          borderRadius: 9,
          background: 'var(--bg2)',
          border: '1px solid var(--bd)',
          color: selected ? 'var(--tx)' : 'var(--ph)',
          fontSize: 12.5,
          fontWeight: 600,
          outline: 'none',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.72 : 1,
          textAlign: 'left',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        title={selected?.label || placeholder}
      >
        {loading ? 'Loading cameras...' : selected?.label || placeholder}
      </button>
      {loading ? (
        <span
          style={{
            position: 'absolute',
            right: 11,
            top: '50%',
            width: 13,
            height: 13,
            marginTop: -6.5,
            borderRadius: '50%',
            border: '2px solid rgba(99,115,255,.25)',
            borderTopColor: 'var(--brand)',
            animation: 'vq-spin .7s linear infinite',
            pointerEvents: 'none',
          }}
        />
      ) : (
        <>
          {selected && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onChange('');
                setOpen(false);
                setQuery('');
              }}
              style={{
                position: 'absolute',
                right: 29,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 18,
                height: 18,
                border: 0,
                background: 'transparent',
                color: 'var(--tx3)',
                cursor: 'pointer',
                display: 'grid',
                placeItems: 'center',
                padding: 0,
              }}
              aria-label="Clear camera filter"
            >
              <X size={13} />
            </button>
          )}
          <ChevronDown
            size={14}
            style={{
              position: 'absolute',
              right: 11,
              top: '50%',
              transform: `translateY(-50%) rotate(${open ? 180 : 0}deg)`,
              color: 'var(--tx3)',
              pointerEvents: 'none',
              transition: 'transform .15s ease',
            }}
          />
        </>
      )}

      {open && !disabled && (
        <div
          style={{
            position: 'absolute',
            top: 39,
            left: 0,
            right: 0,
            zIndex: 80,
            borderRadius: 10,
            border: '1px solid var(--bd)',
            background: 'var(--bg1solid)',
            boxShadow: '0 14px 34px rgba(15,23,42,.14)',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: 8, borderBottom: '1px solid var(--bd)' }}>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--tx3)' }} />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search camera..."
                style={{
                  width: '100%',
                  height: 32,
                  padding: '0 10px 0 31px',
                  borderRadius: 9,
                  border: '1px solid var(--bd)',
                  background: 'var(--bg2)',
                  color: 'var(--tx)',
                  fontSize: 12,
                  outline: 'none',
                }}
              />
            </div>
          </div>
          <div className="customscrollbar" style={{ maxHeight: 236, overflowY: 'auto', padding: '4px 0' }}>
            {filtered.length === 0 ? (
              <div style={{ padding: '9px 12px', color: 'var(--tx3)', fontSize: 12 }}>No Camera Found</div>
            ) : (
              filtered.map((option) => {
                const active = String(option.id) === String(value);
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      onChange(option.id);
                      setOpen(false);
                      setQuery('');
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      border: 0,
                      background: active ? 'var(--bg3)' : 'transparent',
                      color: 'var(--tx)',
                      fontSize: 12.5,
                      fontWeight: active ? 700 : 500,
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    {option.label}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function cameraLabel(camera) {
  return camera?.customName || camera?.name || camera?.channelId || camera?.ipAddress || camera?._id || 'Camera';
}

function nvrLabel(nvr) {
  return nvr?.nvrName || nvr?.name || nvr?.location || nvr?._id || 'NVR';
}

function cameraWithNvr(camera, nvr) {
  if (!camera) return null;
  return {
    ...camera,
    nvrId: camera.nvrId && typeof camera.nvrId === 'object' ? camera.nvrId : nvr,
  };
}

function mergeCameraStreamFields(nextCamera, previousCamera) {
  if (!nextCamera || !previousCamera) return nextCamera;
  return {
    ...nextCamera,
    latestSnapshot: snapshotForPreview(nextCamera, previousCamera),
    streamingUrl: nextCamera.streamingUrl || previousCamera.streamingUrl,
    StreamingUrl: nextCamera.StreamingUrl || previousCamera.StreamingUrl,
    localChannelId: nextCamera.localChannelId || previousCamera.localChannelId,
    config: {
      ...(previousCamera.config || {}),
      ...(nextCamera.config || {}),
      StreamingUrl: nextCamera.config?.StreamingUrl || previousCamera.config?.StreamingUrl,
    },
  };
}

function nvrIdOf(nvr) {
  if (!nvr) return '';
  return typeof nvr === 'object' ? nvr._id : nvr;
}

function severityKey(value) {
  const key = String(value || '').toLowerCase();
  if (key === 'critical') return 'critical';
  if (key === 'high') return 'high';
  if (key === 'moderate' || key === 'medium') return 'medium';
  return 'low';
}

function severityFilterValue(value) {
  if (value === 'critical') return ['critical', 'Critical', 'CRITICAL'];
  if (value === 'high') return ['high', 'High', 'HIGH'];
  if (value === 'medium') return ['moderate', 'medium', 'Moderate', 'Medium', 'MODERATE', 'MEDIUM'];
  if (value === 'low') return ['low', 'Low', 'LOW'];
  return null;
}

function statusKey(item) {
  if (item?.resolved) return 'resolved';
  if (item?.report?.status) return 'acknowledged';
  return 'new';
}

function confidenceOf(item) {
  const raw = item?.ConfidenceScoreInPercentage ?? item?.confidence ?? item?.accuracy ?? item?.score;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.round(value <= 1 ? value * 100 : value) : null;
}

function alertIncidentRows(items, selected, camera) {
  return (Array.isArray(items) ? items : []).map((item, index) => ({
    id: item._id || item.id || `${item.incidentType || selected?.id || 'incident'}-${index}`,
    severity: severityKey(item.severity),
    status: statusKey(item),
    title: item.incidentName || item.displayName || selected?.name || 'Detection alert',
    camera: item.channelData?.name || item.channelId?.name || camera?.customName || camera?.name || 'Camera',
    site: item.nvrData?.nvrName || item.nvrId?.nvrName || camera?.nvrId?.nvrName || 'NVR',
    confidence: confidenceOf(item),
    time: timeOfDay(item.timeOfIncident || item.createdAt),
    image: item.Image || item.image || item.imageUrl || '',
    zone: item.zone,
    detail: [item.posture, item.observedLayers != null ? `${item.observedLayers} layers` : '', item.currentStatus].filter(Boolean).join(' · '),
  }));
}

function getDetectionSetting(item) {
  return item?.detectionSetting || item?.setting || item;
}

function getLinkedCameras(item) {
  const linked = item?.linkedCameras || item?.cameras || item?.channels || [];
  return Array.isArray(linked) ? linked : [];
}

function getSettingUiData(item, setting) {
  return item?.uiData || setting?.uiData || null;
}

function findSettingForCamera(settingsResult, settingType, cameraId) {
  const items = Array.isArray(settingsResult?.settings) ? settingsResult.settings : [];
  return items.find((item) => {
    const setting = getDetectionSetting(item);
    if (!setting || !isSameSettingType(setting.settingType, settingType)) return false;

    const linkedCameras = getLinkedCameras(item);
    if (linkedCameras.length === 0) return true;
    return linkedCameras.some((camera) => String(camera?._id) === String(cameraId));
  });
}

function mergeDetectionSetting(camera, nvr, settingType, settingsResult) {
  const item = findSettingForCamera(settingsResult, settingType, camera?._id);
  const linkedCamera = getLinkedCameras(item).find((cam) => String(cam?._id) === String(camera?._id));
  const base = {
    ...mergeCameraStreamFields(
      cameraWithNvr(linkedCamera || camera, linkedCamera?.nvrId || nvr),
      camera,
    ),
    checkType: camera?.checkType ?? linkedCamera?.checkType,
    attendanceEmailRecipients: camera?.attendanceEmailRecipients ?? linkedCamera?.attendanceEmailRecipients,
    detections: { ...linkedCamera?.detections, ...camera?.detections },
  };
  const setting = getDetectionSetting(item);
  if (!setting?._id) {
    const existingEntry = base.detections?.[settingType] || camera?.detections?.[settingType] || {};
    if (existingEntry?.id) {
      return {
        ...base,
        detections: {
          ...(base.detections || {}),
          [settingType]: existingEntry,
        },
      };
    }
    return {
      ...base,
      detections: {
        ...(base.detections || {}),
        [settingType]: {
          ...(typeof existingEntry === 'object' ? existingEntry : {}),
          enabled: false,
          id: null,
        },
      },
    };
  }
  const uiData = getSettingUiData(item, setting);
  const hydratedSetting = uiData && setting.uiData !== uiData
    ? { ...setting, uiData }
    : setting;

  const baseEntry = base.detections?.[settingType];
  const cameraEntry = camera?.detections?.[settingType];
  const existingEntry = typeof baseEntry === 'object'
    ? baseEntry
    : (typeof cameraEntry === 'object' ? cameraEntry : {});
  const baseEnabled = typeof baseEntry === 'object' ? baseEntry.enabled : baseEntry;
  const existingEnabled = detectionEnabled(cameraEntry, baseEnabled);
  const settingEnabled = setting?.active ?? setting?.enabled;
  return {
    ...base,
    detections: {
      ...(base.detections || {}),
      [settingType]: {
        ...(typeof existingEntry === 'object' ? existingEntry : {}),
        enabled: typeof existingEnabled === 'boolean' ? existingEnabled : (settingEnabled ?? true),
        id: hydratedSetting,
      },
    },
  };
}

function settingFromEntry(entry) {
  return entry?.id && typeof entry.id === 'object' ? entry.id : null;
}

function scheduleModeFrom(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value.mode || '';
}

function thresholdsFromSettings(settingType, baseThresholds, settings) {
  const next = { ...(baseThresholds || {}) };
  const configuredKeys = DETECTION_THRESHOLDS[settingType] || [];
  const settingsKeys = settings && typeof settings === 'object'
    ? Object.keys(settings).filter((key) => Object.prototype.hasOwnProperty.call(next, key) || configuredKeys.includes(key))
    : [];
  const keys = Array.from(new Set([...configuredKeys, ...Object.keys(next), ...settingsKeys]));
  for (const key of keys) {
    if (settings && Object.prototype.hasOwnProperty.call(settings, key)) {
      next[key] = toPercent(settings[key]) ?? next[key] ?? 70;
    } else if (!Object.prototype.hasOwnProperty.call(next, key)) {
      next[key] = 70;
    }
  }
  return next;
}

function percentToApiValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num / 100));
}

function resetThresholdPayload(result) {
  const data = result?.data || result?.body?.data || result || {};
  const detectionSetting = data.detectionSetting || result?.detectionSetting || null;
  const resetThresholds = data.resetThresholds || detectionSetting?.modelThresholds || {};
  return { detectionSetting, resetThresholds };
}

/**
 * Detections catalogue. The master detection list is fetched from
 * GET /detection-settings/types; per-camera toggles persist through
 * PUT /channel/detection/toggle.
 */
export default function Detections() {
  const { permissions, loading: permissionsLoading } = usePermissions();
  const canViewDetections = permissions?.detectionSettings?.view === true;
  const canEditDetections = permissions?.detectionSettings?.edit === true;
  const { names: displayNames } = useDetectionDisplayNames();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [stateTab, setStateTab] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const [trackingPreview, setTrackingPreview] = useState(null);
  const [edits, setEdits] = useState({});
  const [zoneCamera, setZoneCamera] = useState(null);
  const [selectedNvrIds, setSelectedNvrIds] = useState([]);
  const [selectedFilterCameraId, setSelectedFilterCameraId] = useState('');
  const [cameraFilterLoading, setCameraFilterLoading] = useState(false);
  const [enteredDetections, setEnteredDetections] = useState(false);
  const [zoneSettingsOpen, setZoneSettingsOpen] = useState(false);
  const [machineTypeDraft, setMachineTypeDraft] = useState(null);
  const [detectionToggleLoading, setDetectionToggleLoading] = useState('');
  // Set when the backend refuses an enable on licensing grounds. Holds the
  // refusal plus the model we were trying to turn on, so the dialog can retry
  // the same toggle once the user frees a camera.
  const [limitBlock, setLimitBlock] = useState(null);
  const [incidentDateFrom, setIncidentDateFrom] = useState('');
  const [incidentDateTo, setIncidentDateTo] = useState('');
  const [incidentSeverity, setIncidentSeverity] = useState('all');
  const [incidentItems, setIncidentItems] = useState([]);
  const [incidentTotalCount, setIncidentTotalCount] = useState(0);
  const [incidentLoading, setIncidentLoading] = useState(false);
  const [incidentLoadingMore, setIncidentLoadingMore] = useState(false);
  const [incidentError, setIncidentError] = useState(null);
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showResetThresholdConfirm, setShowResetThresholdConfirm] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const detailCameraId = searchParams.get('camera');
  const detailDetection = searchParams.get('detection');
  const [resettingSetting, setResettingSetting] = useState(false);
  const [resettingThresholds, setResettingThresholds] = useState(false);
  const [cameraTypeSaving, setCameraTypeSaving] = useState(false);
  const [rollerForm, setRollerForm] = useState(null);
  const catalogueRef = useRef(null);
  const incidentRequestIdRef = useRef(0);
  const cameraReadVersionRef = useRef(0);
  const autoSelectFirstCameraRef = useRef(false);
  const suppressCameraParamExitRef = useRef(false);
  // Set when the camera list is opened via an Engines-column chip or deep-link param
  const pendingDetectionRef = useRef(detailDetection || '');

  // Licensing headroom, so the limits are visible before one is hit rather than
  // only surfacing as a refusal. Shared with the sidebar via LicenseContext, so
  // the page does not fetch the same snapshot a second time; the provider
  // refreshes it on every detection toggle.
  const { license, refresh: refreshLicense } = useLicense();
  const { refresh: refreshLogs } = useLogsConfig();
  const typesApi = useDetectionCatalog(license);
  useLayoutEffect(() => {
    if (enteredDetections) catalogueRef.current?.scrollIntoView({ block: 'start' });
  }, [enteredDetections, zoneCamera?._id]);
  const incidentFilterTypesApi = useApi(
    () => fetchIncidentFilterTypes({ skip: 0, limit: 100 }),
    [],
    { initialData: [] },
  );
  const nvrsApi = useApi(() => getNvrs(0, 500), [], { initialData: { nvrs: [] } });
  const filterCamerasApi = useApi(
    () => getChannels({ nvrId: selectedNvrIds, limit: 1000 }),
    [selectedNvrIds.join(',')],
    { initialData: { channels: [] } },
  );
  const nvrOptions = useMemo(
    () => (nvrsApi.data?.nvrs || []).map((nvr) => ({ id: String(nvr._id || nvr.id), label: nvrLabel(nvr) })),
    [nvrsApi.data],
  );
  const filterCameraOptions = useMemo(() => {
    const channels = filterCamerasApi.data?.channels || [];
    return channels
      .filter((camera) => camera?._id || camera?.id)
      .map((camera) => ({
        id: String(camera._id || camera.id),
        label: cameraLabel(camera),
        camera,
      }));
  }, [filterCamerasApi.data]);

  useEffect(() => {
    if (!enteredDetections || filterCamerasApi.loading || !selectedFilterCameraId) return;
    if (filterCameraOptions.length === 0) return;
    const exists = filterCameraOptions.some((option) => option.id === selectedFilterCameraId);
    if (exists) return;
    setSelectedFilterCameraId('');
    setZoneCamera(null);
    setZoneSettingsOpen(false);
    setIncidentItems([]);
    setIncidentTotalCount(0);
    setIncidentLoading(false);
    setIncidentError(null);
  }, [enteredDetections, filterCamerasApi.loading, filterCameraOptions, selectedFilterCameraId]);

  const models = useMemo(
    () => buildDetectionModels(typesApi.data)
      // The types endpoint is already licence-filtered, but its short shared
      // cache can briefly retain a type after Super Admin switches it off.
      // The socket-fed licence snapshot updates immediately, so apply it here
      // too and remove revoked detection cards without requiring a refresh.
      .filter((m) => !license || (license.allowedDetections || []).includes(m.settingType || m.id))
      .map((m) => {
        const edited = edits[m.id] || {};
        const settingType = m.settingType || m.id;
        const isAttendanceDetection = isAttendanceDetectionType(settingType || m.name);
        const cameraEntry = zoneCamera?.detections?.[settingType];
        const setting = settingFromEntry(cameraEntry);
        const uiData = setting?.uiData || {};
        const apiSettings = {
          ...(setting?.modelThresholds || {}),
          ...(uiData.settings || {}),
          ...(setting?.settings || {}),
        };
        const cameraEnabled = typeof cameraEntry === 'object' ? cameraEntry?.enabled : cameraEntry;
        const settingEnabled = setting?.active ?? setting?.enabled;
        const cameraScopedActive = isAttendanceDetection
          ? true
          : zoneCamera?._id
          ? (typeof cameraEnabled === 'boolean' ? cameraEnabled : (settingEnabled ?? false))
          : m.active;
        const apiThresholds = thresholdsFromSettings(settingType, m.thresholds, apiSettings);
        const editedThresholds = edited.thresholds || {};
        const thresholds = { ...apiThresholds, ...editedThresholds };
        const firstThreshold = Object.values(thresholds)[0];
        const scheduleMode = scheduleModeFrom(uiData.schedule);
        const active = cameraScopedActive;
        const trackingMode = CONFIG_TRACKING_MODES.find(mode => mode.value === settingType);
        return {
          ...m,
          ...edited,
          name: trackingMode ? 'Person Movement Detection' : uiData.detectionName || m.name,
          displayName: trackingMode ? 'Person Movement Detection' : displayNames[settingType] || uiData.detectionName || m.name,
          subtitle: trackingMode?.label || m.subtitle,
          status: uiData.status || edited.status || m.status,
          scheduleMode: scheduleMode || edited.scheduleMode || m.scheduleMode,
          schedule: scheduleMode || edited.schedule || m.schedule,
          appliedCameras: uiData.appliedCameras ?? edited.appliedCameras ?? m.appliedCameras,
          activeCameras: uiData.activeCameras ?? edited.activeCameras ?? m.activeCameras,
          settings: { ...(m.settings || {}), ...apiSettings, ...(edited.settings || {}) },
          thresholds,
          sensitivity: edited.sensitivity ?? firstThreshold ?? m.sensitivity,
          active,
          // When a schedule governs this detector, a manual toggle wins only
          // until the schedule would next have changed it. Carry the expiry
          // through so the panel can say so instead of the hold looking like
          // the schedule silently failing.
          overrideUntil: (typeof cameraEntry === 'object' ? cameraEntry?.overrideUntil : null) || null,
        };
      }),
    [displayNames, edits, license, typesApi.data, zoneCamera],
  );

  useEffect(() => {
    if (models.length === 0) {
      if (selectedId) setSelectedId('');
      return;
    }
    // A chip in the Engines column asked for a specific detection: honour it once
    // the catalogue is available, then clear the request so later loads don't
    // keep overriding a manual selection.
    if (pendingDetectionRef.current) {
      const target = models.find(
        (m) => m.id === pendingDetectionRef.current || m.settingType === pendingDetectionRef.current,
      );
      pendingDetectionRef.current = '';
      if (target) {
        if (target.id !== selectedId) setSelectedId(target.id);
        // Isolate the chip's detection: drop it into the search bar so only that
        // card shows, and reset the other filters that could hide it.
        setSearch(target.name || '');
        setStateTab('all');
        setCategory('all');
        return;
      }
    }
    if (selectedId && !models.some((m) => m.id === selectedId)) {
      setSelectedId(enteredDetections && zoneCamera?._id ? models[0].id : '');
      return;
    }

    // Entering from the camera list without a detection deep link should still
    // open a useful detail view. DetectionZoneMarking only mounts for a selected
    // model, so select the first licensed catalogue item and show the camera
    // preview immediately instead of leaving the right-hand panel empty.
    if (enteredDetections && zoneCamera?._id && !selectedId) {
      setSelectedId(models[0].id);
    }
  }, [enteredDetections, models, selectedId, zoneCamera?._id]);

  const selected = models.find((m) => m.id === selectedId);
  const selectedCategory = CATEGORY_BY_KEY[selected?.category];
  const selectedSettingType = selected?.settingType || selected?.id || '';
  const isCansStackDetection = isCansStackDetectionType(selectedSettingType);
  const isTracking = isPersonMovement(selectedSettingType);
  const trackingMode = isTracking && trackingPreview?.cameraId === zoneCamera?._id
    ? trackingPreview?.mode || selectedSettingType
    : selectedSettingType;
  const isAnonymousTracking = trackingMode === ANONYMOUS_TRACKING;
  const isIntelligenceTracking = trackingMode === PERSON_INTELLIGENCE;
  const trackingZonesEditable = isAnonymousTracking || isIntelligenceTracking;
  const isTrackingPreview = isTracking && trackingMode !== selectedSettingType;
  const canEditTracking = canEditDetections && !isTrackingPreview;
  const trackingModels = models.filter(model => isPersonMovement(model.settingType || model.id));
  // Keep one shared tracking card in the catalogue while the selected mode
  // controls which tracking options are shown in the detail pane.
  const trackingCardId = isTracking ? selected?.id : trackingModels[0]?.id;
  const catalogModels = useMemo(
    () => models.filter(model => !isPersonMovement(model.settingType || model.id) || model.id === trackingCardId),
    [models, trackingCardId],
  );
  const previewTrackingModel = isTrackingPreview
    ? trackingModels.find(model => (model.settingType || model.id) === trackingMode)
    : null;
  useEffect(() => {
    if (!previewTrackingModel) return;
    setSelectedId(previewTrackingModel.id);
    setTrackingPreview(null);
  }, [previewTrackingModel]);
  const trackingPreviewMessage = license?.allowedDetections?.includes(trackingMode)
    ? 'This tracking mode is not available in the detection catalog yet.'
    : `In Super Admin → License & Detections, enable Person Movement Detection and allocate cameras to this client to save a zone.`;
  const intelligenceZoneExists = Boolean(zoneCamera?.detections?.[PERSON_INTELLIGENCE]?.id);
  const canSaveIntelligenceZone = !isTrackingPreview && (intelligenceZoneExists
    ? canEditDetections : permissions?.detectionSettings?.create === true);
  const detailModel = isTrackingPreview ? {
    ...selected,
    settingType: trackingMode,
    subtitle: CONFIG_TRACKING_MODES.find(mode => mode.value === trackingMode)?.label,
    active: false,
    minConfidence: null,
  } : selected;
  const isMachineOps = selectedSettingType === MACHINE_OPS_SETTING_TYPE;
  const showTrackingIncidents = isAnonymousTracking && !isTrackingPreview && Boolean(selected?.active);
  const selectedIncidentType = showTrackingIncidents ? 'potentialTheft'
    : isTracking ? '' : incidentTypeForDetection(selected, incidentFilterTypesApi.data);
  // The licence row for the detection currently in focus, so the banner can show
  // that detection's own camera allocation alongside the account-wide licence.
  const selectedLicenseRow = (license?.detections || []).find(
    (row) => row.settingType === trackingMode,
  ) || null;
  // Appended to the no-licence banner once support details exist; empty until
  // then, so the sentence still reads correctly with SUPPORT_CONTACT blank.
  const supportContactSuffix = [SUPPORT_CONTACT.email, SUPPORT_CONTACT.phone]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' · ');
  const selectedDetectionEntry = selectedSettingType ? zoneCamera?.detections?.[selectedSettingType] : null;
  const machineSetting = isMachineOps ? settingFromEntry(selectedDetectionEntry) : null;
  const savedMachineType = machineSetting?.settings?.machine_type || '';
  const machineTypeKey = `${zoneCamera?._id}:${machineSetting?._id || ''}:${savedMachineType}`;
  const machineType = machineTypeDraft?.key === machineTypeKey ? machineTypeDraft.value : savedMachineType;
  const isRoller = isMachineOps && machineType === ROLLER_MACHINE_TYPE;
  const showRollerForm = isRoller && rollerForm?.key === machineTypeKey;
  const selectedDetectionSettingId = selectedDetectionEntry?.id && typeof selectedDetectionEntry.id === 'object'
    ? selectedDetectionEntry.id._id
    : null;
  const selectedDetectionAlerts = isAttendanceDetectionType(selectedSettingType) &&
    ['checkin', 'checkout'].includes(zoneCamera?.checkType)
    ? zoneCamera?.attendanceEmailRecipients || []
    : selectedDetectionEntry?.id && typeof selectedDetectionEntry.id === 'object'
      ? selectedDetectionEntry.id.alerts || []
      : [];
  const incidentFilter = useMemo(() => {
    if (!enteredDetections || !zoneCamera?._id || incidentFilterTypesApi.loading || !selectedIncidentType) return null;
    const severity = severityFilterValue(incidentSeverity);
    return {
      incidentTypeFilter: [selectedIncidentType],
      statusFilter: ['new', 'reported', 'resolved'],
      ...(zoneCamera?._id ? { channelId: [String(zoneCamera._id)] } : {}),
      ...(severity ? { severity } : {}),
      ...(incidentDateFrom && incidentDateTo ? { startDate: incidentDateFrom, endDate: incidentDateTo } : {}),
    };
  }, [
    enteredDetections,
    incidentDateFrom,
    incidentDateTo,
    incidentSeverity,
    incidentFilterTypesApi.loading,
    selectedIncidentType,
    zoneCamera?._id,
  ]);
  // Keep the inactive camera-list state distinct from the active "All"
  // filter. Both previously serialized to "{}", so entering a camera did not
  // change this dependency and the initial incidents request was skipped.
  const incidentFilterKey = useMemo(
    () => (incidentFilter === null ? null : JSON.stringify(incidentFilter)),
    [incidentFilter],
  );
  const incidentStatsApi = useApi(
    () => fetchIncidentStats(incidentFilter),
    [incidentFilterKey],
    { enabled: Boolean(incidentFilter), initialData: {} },
  );

  useEffect(() => {
    if (!enteredDetections || incidentFilterTypesApi.loading || selectedIncidentType) return;
    incidentRequestIdRef.current += 1;
    setIncidentItems([]);
    setIncidentTotalCount(0);
    setIncidentLoading(false);
    setIncidentLoadingMore(false);
    setIncidentError(null);
  }, [enteredDetections, incidentFilterTypesApi.loading, selectedIncidentType, selectedId, incidentSeverity, incidentDateFrom, incidentDateTo]);

  const loadIncidents = useCallback(async ({ skip = 0, append = false } = {}) => {
    if (!incidentFilter) {
      setIncidentItems([]);
      setIncidentTotalCount(0);
      return;
    }

    const requestId = ++incidentRequestIdRef.current;
    append ? setIncidentLoadingMore(true) : setIncidentLoading(true);
    if (!append) setIncidentError(null);

    try {
      const result = await fetchDetectionLogs({ incidentType: selectedIncidentType, skip, limit: INCIDENT_PAGE_SIZE, filter: incidentFilter });
      if (requestId !== incidentRequestIdRef.current) return;

      const nextItems = Array.isArray(result.items) ? result.items : [];
      setIncidentItems((prev) => (append ? [...prev, ...nextItems] : nextItems));
      const loadedCount = skip + nextItems.length;
      const apiTotal = Number(result.totalCount);
      const inferredTotal = loadedCount + (nextItems.length === INCIDENT_PAGE_SIZE ? 1 : 0);
      setIncidentTotalCount(Number.isFinite(apiTotal) && apiTotal >= loadedCount ? apiTotal : inferredTotal);
    } catch (err) {
      if (requestId !== incidentRequestIdRef.current) return;
      if (append) {
        toast.error(err?.response?.data?.body?.message || 'Failed to load more alerts.');
      } else {
        setIncidentError(err);
      }
    } finally {
      if (requestId === incidentRequestIdRef.current) {
        append ? setIncidentLoadingMore(false) : setIncidentLoading(false);
      }
    }
  }, [incidentFilter]);

  useEffect(() => {
    if (!incidentFilter) {
      incidentRequestIdRef.current += 1;
      setIncidentItems([]);
      setIncidentTotalCount(0);
      setIncidentLoading(false);
      setIncidentLoadingMore(false);
      setIncidentError(null);
      return;
    }
    setIncidentItems([]);
    setIncidentTotalCount(0);
    loadIncidents({ skip: 0, append: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incidentFilterKey]);

  const hasMoreIncidents = incidentItems.length < incidentTotalCount;
  const loadMoreIncidents = useCallback(() => {
    if (!incidentFilter || incidentLoading || incidentLoadingMore || !hasMoreIncidents) return;
    loadIncidents({ skip: incidentItems.length, append: true });
  }, [
    hasMoreIncidents,
    incidentFilter,
    incidentItems.length,
    incidentLoading,
    incidentLoadingMore,
    loadIncidents,
  ]);

  const incidents = useMemo(
    () => alertIncidentRows(incidentItems ?? emptyIncidents(), selected, zoneCamera),
    [incidentItems, selected, zoneCamera],
  );
  const incidentPanelLoading = incidentFilterTypesApi.loading || (Boolean(incidentFilter) && incidentLoading);
  const activeCount = catalogModels.filter((m) => m.active).length;
  const incidentStats = incidentStatsApi.data || {};
  const selectedIncidentCount = incidentFilter
    ? Number(incidentStats.totalAlerts || 0) + Number(incidentStats.incidentsResolved || 0)
    : models.reduce((sum, m) => sum + m.incidents24h, 0);
  const visibleCategoryCount = new Set(catalogModels.map((m) => m.category)).size;
  const loadingValue = typesApi.loading ? '...' : null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const compactQ = compactSearchText(q);
    return catalogModels.filter((m) => {
      if (category !== 'all' && m.category !== category) return false;
      if (stateTab === 'active' && !m.active) return false;
      if (stateTab === 'paused' && m.active) return false;
      if (q) {
        const detectionType = m.settingType || m.id || '';
        const extraKeywords =
          detectionType === 'fireSmokeDetectionSettings'
            ? 'fire smoke flame flames hazard burn flare early warning full frame'
            : detectionType === 'personFallSickDetectionSettings'
            ? 'fall sick person fall medical slip trip collapse posture health distress faint full frame'
            : detectionType === 'workingAtHeightDetectionSettings'
            ? 'working at height elevated work industrial safety'
            : detectionType === 'oilLeakageDetectionSettings'
            ? 'oil leakage leak spill floor hazard'
            : detectionType === 'gunnyBagsMaterialsWrongLocationDetectionSettings'
            ? 'gunny bags materials wrong location misplaced'
            : detectionType === 'sandDustWasteScrapDisposalDetectionSettings'
            ? 'sand dust waste scrap disposal'
            : detectionType === 'unauthorizedAnimalEntryDetectionSettings'
            ? 'unauthorized animal entry intrusion'
            : detectionType === 'spillsDirtyMessyAreasDetectionSettings'
            ? 'spills dirty messy areas housekeeping'
            : detectionType === 'lightingVisibilitySiteConditionsDetectionSettings'
            ? 'lighting visibility site conditions fog rain poor light road surface damage potholes weather scrap yard hazard'
            : detectionType === 'hygieneSanitationFoodSafetyDetectionSettings'
            ? 'hygiene sanitation food safety hand washing contamination product floor unclean surface'
            : detectionType === 'loadingUnloadingStockCountingSettings'
            ? 'loading unloading stock counting inventory movement'
            : detectionType === 'blurredCameraDetectionSettings'
            ? 'camera tampering covered blocked blurred camera blur image clarity focus obstruction'
            : isPersonMovement(detectionType) ? 'person tracking movement face auth without face auth anonymous theft alert billing counter store floor' : '';
        const haystack = [
          m.displayName,
          m.name,
          m.subtitle,
          m.id,
          m.settingType,
          m.category,
          CATEGORY_BY_KEY[m.category]?.label,
          extraKeywords,
        ].filter(Boolean).join(' ').toLowerCase();
        const compactHaystack = compactSearchText(haystack);
        if (!haystack.includes(q) && (!compactQ || !compactHaystack.includes(compactQ))) return false;
      }
      return true;
    });
  }, [catalogModels, search, category, stateTab]);

  const groups = useMemo(
    () =>
      DETECTION_CATEGORIES.map((cat) => ({
        ...cat,
        items: filtered.filter((m) => m.category === cat.key),
      })).filter((g) => g.items.length > 0),
    [filtered],
  );
  const allVisibleGroupsCollapsed = groups.length > 0 && groups.every((group) => collapsedGroups[group.key]);
  const hiddenDetectionCount = groups.reduce((sum, group) => sum + group.items.length, 0);

  const toggleGroupCollapsed = (groupKey) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const selectDetection = (modelId) => {
    if (!modelId || modelId === selectedId) return;
    setTrackingPreview(null);
    // Immediately remove the previous detection's rows and invalidate its
    // request. The filter effect refreshes the v2 incident list while the
    // header-stat request uses the same selected detection filter.
    incidentRequestIdRef.current += 1;
    setIncidentItems([]);
    setIncidentTotalCount(0);
    setIncidentError(null);
    setIncidentLoadingMore(false);
    setIncidentLoading(true);
    setSelectedId(modelId);
  };

  const toggleAllGroupsCollapsed = () => {
    setCollapsedGroups((prev) => {
      if (allVisibleGroupsCollapsed) {
        const next = { ...prev };
        groups.forEach((group) => { next[group.key] = false; });
        return next;
      }
      return groups.reduce((next, group) => ({ ...next, [group.key]: true }), { ...prev });
    });
  };

  const zoneCameraNvrId = nvrIdOf(zoneCamera?.nvrId);

  const patch = (id, changes) => setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...changes } }));

  const updateSelectedThreshold = async (key, value) => {
    if (!selected?.id) return;
    const nextThresholds = {
      ...(selected.thresholds || {}),
      [key]: value,
    };
    patch(selected.id, {
      thresholds: nextThresholds,
      ...(key === Object.keys(selected.thresholds || {})[0] ? { sensitivity: value } : {}),
    });

    if (!selectedDetectionSettingId || !selectedSettingType) {
      toast.error('Select a saved detection setting before changing thresholds.');
      return;
    }

    const apiValue = percentToApiValue(value);
    try {
      await updateDetectionSetting(selectedDetectionSettingId, {
        settings: { [key]: apiValue },
      });
      setZoneCamera((prev) => {
        if (!prev) return prev;
        const currentEntry = prev.detections?.[selectedSettingType] || {};
        const currentSetting = settingFromEntry(currentEntry);
        const nextSetting = currentSetting
          ? {
              ...currentSetting,
              settings: {
                ...(currentSetting.settings || {}),
                [key]: apiValue,
              },
              modelThresholds: {
                ...(currentSetting.modelThresholds || {}),
                [key]: apiValue,
              },
              uiData: {
                ...(currentSetting.uiData || {}),
                settings: {
                  ...(currentSetting.uiData?.settings || {}),
                  [key]: apiValue,
                },
              },
            }
          : currentSetting;
        return {
          ...prev,
          detections: {
            ...(prev.detections || {}),
            [selectedSettingType]: {
              ...(typeof currentEntry === 'object' ? currentEntry : {}),
              id: nextSetting || currentEntry?.id,
            },
          },
        };
      });
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || err?.response?.data?.message || 'Failed to update threshold.');
    }
  };

  const updateSelectedRecipients = (alertIds) => {
    if (!selectedSettingType) return;
    if (isAttendanceDetectionType(selectedSettingType) && ['checkin', 'checkout'].includes(zoneCamera?.checkType)) {
      setZoneCamera((prev) => prev ? { ...prev, attendanceEmailRecipients: alertIds } : prev);
      return;
    }
    setZoneCamera((prev) => {
      if (!prev) return prev;
      const currentEntry = prev.detections?.[selectedSettingType] || {};
      const currentSetting = settingFromEntry(currentEntry);
      const nextSetting = currentSetting
        ? { ...currentSetting, alerts: alertIds }
        : currentSetting;
      return {
        ...prev,
        detections: {
          ...(prev.detections || {}),
          [selectedSettingType]: {
            ...(typeof currentEntry === 'object' ? currentEntry : {}),
            id: nextSetting || currentEntry?.id,
          },
        },
      };
    });
  };

  const setCameraDetectionEnabled = (settingType, enabled) => {
    setZoneCamera((prev) => {
      if (!prev) return prev;
      const currentEntry = prev.detections?.[settingType] || {};
      return {
        ...prev,
        detections: {
          ...(prev.detections || {}),
          [settingType]: {
            ...(typeof currentEntry === 'object' ? currentEntry : {}),
            enabled,
          },
        },
      };
    });
  };

  // `enable` is passed explicitly on the dialog's retry: `model.active` is the
  // stale pre-refusal value there, and deriving it again would flip the wrong way.
  const toggleModel = async (model, forcedEnable) => {
    if (!canEditDetections) return;
    const detectionType = model.settingType || model.id;
    if (isAttendanceDetectionType(detectionType || model.name)) return;
    if (!zoneCamera?._id || !detectionType) {
      toast.error('Select a camera before changing detection status.');
      return;
    }
    const enable = typeof forcedEnable === 'boolean' ? forcedEnable : !model.active;
    if (enable && detectionType === MACHINE_OPS_SETTING_TYPE && isMachineOps && machineType !== savedMachineType) {
      toast.info(isRoller ? 'Save Roller settings before enabling this detection.' : 'Save the machine and indicator zones before enabling this detection.');
      return;
    }
    const assignment = (license?.detections || []).find(
      (row) => row.settingType === detectionType,
    );
    const assignedCameraIds = new Set(
      (assignment?.assignedCameraIds || []).map(String),
    );
    const runningCameraIds = (assignment?.cameras || []).map((camera) =>
      String(camera.cameraId || camera._id || ''),
    );
    const targetCameraId = String(zoneCamera._id);
    const flexibleSlots = Math.max(
      Number(assignment?.cameraAllocation || 0) - assignedCameraIds.size,
      0,
    );
    const flexibleInUse = runningCameraIds.filter(
      (cameraId) => cameraId && !assignedCameraIds.has(cameraId),
    ).length;
    if (
      enable &&
      assignment?.cameraSelectionConfigured &&
      !assignedCameraIds.has(targetCameraId) &&
      !runningCameraIds.includes(targetCameraId) &&
      flexibleInUse >= flexibleSlots
    ) {
      toast.error(
        `${model.displayName} is not assigned to this camera. Please contact support at support@videoraiq.com to add this camera.`,
      );
      return;
    }
    cameraReadVersionRef.current += 1;
    setDetectionToggleLoading(detectionType);
    try {
      // If turning on and camera does not have this detection setting in DB yet:
      let existingEntry = zoneCamera?.detections?.[detectionType];
      let hasExistingSetting = Boolean(existingEntry?.id);

      if (enable && !hasExistingSetting && zoneCameraNvrId && !isPersonMovement(detectionType)) {
        try {
          const list = await getCamerasByNvr(zoneCameraNvrId);
          const fresh = (list || []).find((c) => String(c._id) === String(zoneCamera._id));
          if (fresh?.detections?.[detectionType]?.id) {
            existingEntry = fresh.detections[detectionType];
            hasExistingSetting = true;
            setZoneCamera((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                detections: {
                  ...(prev.detections || {}),
                  [detectionType]: existingEntry,
                },
              };
            });
          }
        } catch {
          // ignore background check errors
        }
      }

      if (enable && !hasExistingSetting && detectionType === 'blurredCameraDetectionSettings') {
        const defaultPayload = buildFullFrameDefaultPayload(detectionType, zoneCamera);
        if (!defaultPayload?.NVRId) {
          throw new Error('Unable to determine the NVR for this camera.');
        }

        const createResponse = await createDetectionSetting(defaultPayload);
        const createdSetting =
          createResponse?.savedDetectionSettings?.saved?.[0]?.detection ||
          createResponse?.saved?.[0]?.detection ||
          createResponse?.data?.body?.data?.savedDetectionSettings?.saved?.[0]?.detection ||
          createResponse?.detectionSetting ||
          createResponse?.data?.body ||
          createResponse;

        if (!createdSetting?._id) {
          throw new Error('Camera Tampering Detection settings could not be created.');
        }

        existingEntry = { id: createdSetting, enabled: false };
        hasExistingSetting = true;
        setZoneCamera((prev) => prev ? {
          ...prev,
          detections: {
            ...(prev.detections || {}),
            [detectionType]: existingEntry,
          },
        } : prev);
      }

      // Can-stack detection is full-frame and has no polygon-zone setup. If a
      // user enables it before opening the layer editor, create the minimal
      // setting with the documented default and continue with the toggle.
      if (enable && !hasExistingSetting && isCansStackDetectionType(detectionType)) {
        const nvrId = nvrIdOf(zoneCamera.nvrId);
        if (!nvrId) throw new Error('Unable to determine the NVR for this camera.');
        const createResponse = await createDetectionSetting({
          name: 'Cans Stack Detection',
          settingType: 'cansStackDetectionSettings',
          NVRId: String(nvrId),
          channelId: [zoneCamera._id],
          enabled: true,
          settings: { layers: 3, trigger_notification: true },
          alerts: [],
        });
        const createdSetting =
          createResponse?.savedDetectionSettings?.saved?.[0]?.detection ||
          createResponse?.saved?.[0]?.detection ||
          createResponse?.data?.body?.data?.savedDetectionSettings?.saved?.[0]?.detection ||
          createResponse?.detectionSetting ||
          createResponse?.data?.body ||
          createResponse;
        if (!createdSetting?._id) throw new Error('Cans Stack detection settings could not be created.');
        existingEntry = { id: createdSetting, enabled: false };
        hasExistingSetting = true;
        setZoneCamera((prev) => prev ? {
          ...prev,
          detections: {
            ...(prev.detections || {}),
            [detectionType]: existingEntry,
          },
        } : prev);
      }

      if (enable && !hasExistingSetting && !isPersonMovement(detectionType)) {
        setZoneSettingsOpen(false);
        toast.info(detectionType === MACHINE_OPS_SETTING_TYPE
          ? 'Save Machine Operations settings before enabling this detection.'
          : 'Please configure zones and rules before enabling this detection.');
        return;
      }

      await toggleChannelDetection({ channelId: zoneCamera._id, detectionType, enable });
      setCameraDetectionEnabled(detectionType, enable);
      toast.success(`${model.displayName} ${enable ? 'enabled' : 'disabled'}.`);
      setLimitBlock(null);
      refreshZoneCamera();
      refreshLicense();
      if (detectionType === ANONYMOUS_TRACKING) void refreshLogs();
    } catch (err) {
      // A licensing refusal is not a plain failure: the user can free a camera
      // and continue, so open the dialog that lists the cameras holding a slot
      // instead of a toast that leaves them stuck.
      const licenseError = licenseErrorFrom(err);
      if (licenseError) {
        setLimitBlock({ error: licenseError, model, detectionType });
        return;
      }
      // body.error carries the reason (e.g. DS: "camera … is not onboarded for door detection").
      const body = err?.response?.data?.body;
      const reason = typeof body?.error === 'string' && body.error ? `: ${body.error}` : '';
      toast.error(body?.message ? `${body.message}${reason}` : err?.response?.data?.message || err?.message || 'Failed to update detection status.');
    } finally {
      setDetectionToggleLoading('');
    }
  };

  const handleResetSetting = async () => {
    if (!canEditDetections) return;
    if (!selectedSettingType || !selectedDetectionSettingId) {
      toast.error('No detection settings found to reset.');
      setShowResetConfirm(false);
      return;
    }

    cameraReadVersionRef.current += 1;
    setResettingSetting(true);
    try {
      await deleteDetectionSetting(selectedDetectionSettingId, zoneCamera._id);
      setZoneSettingsOpen(false);
      setShowResetConfirm(false);
      setZoneCamera((prev) => {
        if (!prev) return prev;
        const nextDetections = { ...(prev.detections || {}) };
        const currentEntry = nextDetections[selectedSettingType];
        nextDetections[selectedSettingType] = {
          ...(typeof currentEntry === 'object' ? currentEntry : {}),
          enabled: false,
          id: null,
        };
        return { ...prev, detections: nextDetections };
      });
      toast.success('Detection settings reset successfully.');
      refreshZoneCamera();
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || 'Failed to reset detection settings.');
    } finally {
      setResettingSetting(false);
    }
  };

  const handleResetThresholds = async () => {
    if (!selected?.id || !selectedSettingType || !selectedDetectionSettingId) {
      toast.error('No detection settings found to reset thresholds.');
      setShowResetThresholdConfirm(false);
      return;
    }

    setResettingThresholds(true);
    try {
      if (selectedSettingType === ANONYMOUS_TRACKING) {
        await updateDetectionSetting(selectedDetectionSettingId, { settings: { person_threshold: DEFAULT_PERSON_CONFIDENCE } });
        await refreshZoneCamera();
        toast.success('Detection thresholds reset successfully');
        return;
      }
      const result = await resetDetectionThresholds(selectedDetectionSettingId);
      const { detectionSetting, resetThresholds } = resetThresholdPayload(result);
      const uiThresholds = Object.fromEntries(
        Object.entries(resetThresholds || {})
          .map(([key, value]) => [key, toPercent(value)])
          .filter(([, value]) => value != null),
      );
      const firstThreshold = Object.values(uiThresholds)[0];

      if (Object.keys(uiThresholds).length > 0) {
        setEdits((prev) => {
          const current = prev[selected.id] || {};
          return {
            ...prev,
            [selected.id]: {
              ...current,
              thresholds: uiThresholds,
              ...(firstThreshold != null ? { sensitivity: firstThreshold } : {}),
            },
          };
        });
      }

      setZoneCamera((prev) => {
        if (!prev) return prev;
        const currentEntry = prev.detections?.[selectedSettingType] || {};
        const currentSetting = settingFromEntry(currentEntry);
        const nextSetting = currentSetting || detectionSetting
          ? {
              ...(currentSetting || {}),
              ...(detectionSetting || {}),
              settings: {
                ...(currentSetting?.settings || {}),
                ...(detectionSetting?.settings || {}),
                ...(resetThresholds || {}),
              },
              modelThresholds: {
                ...(currentSetting?.modelThresholds || {}),
                ...(detectionSetting?.modelThresholds || {}),
                ...(resetThresholds || {}),
              },
              uiData: {
                ...(currentSetting?.uiData || {}),
                ...(detectionSetting?.uiData || {}),
                settings: {
                  ...(currentSetting?.uiData?.settings || {}),
                  ...(detectionSetting?.uiData?.settings || {}),
                  ...(detectionSetting?.settings || {}),
                  ...(resetThresholds || {}),
                },
              },
            }
          : currentEntry?.id;

        return {
          ...prev,
          detections: {
            ...(prev.detections || {}),
            [selectedSettingType]: {
              ...(typeof currentEntry === 'object' ? currentEntry : {}),
              id: nextSetting,
            },
          },
        };
      });
      setShowResetThresholdConfirm(false);
      toast.success('Detection thresholds reset successfully.');
      await refreshZoneCamera();
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || err?.response?.data?.message || 'Failed to reset detection thresholds.');
    } finally {
      setResettingThresholds(false);
    }
  };

  useEffect(() => {
    if (!detailCameraId && enteredDetections) {
      if (suppressCameraParamExitRef.current) {
        suppressCameraParamExitRef.current = false;
        return;
      }
      setEnteredDetections(false);
      setZoneCamera(null);
      setSelectedNvrIds([]);
      setSelectedFilterCameraId('');
      setZoneSettingsOpen(false);
    }
  // Only react to URL changes. Running this effect when `enteredDetections`
  // changes as part of the same click sees the previous search params and
  // immediately closes the detail view, forcing users to click twice.
  }, [detailCameraId]);

  const enterDetections = (camera, targetSettingType = '') => {
    const nextCameraId = String(camera?._id || '');
    setTrackingPreview(null);
    setCategory('all');
    setStateTab('all');
    setCollapsedGroups({});
    setZoneSettingsOpen(false);
    // Opened from an Engines-column chip: remember the detection it stands for so
    // the detail view lands on it. If the catalogue is already loaded, apply it
    // now; otherwise the models effect picks it up once it arrives.
    if (targetSettingType) {
      const match = models.find((m) => m.id === targetSettingType || m.settingType === targetSettingType);
      if (match) {
        setSelectedId(match.id);
        setSearch(match.name || '');
        pendingDetectionRef.current = '';
      } else {
        setSelectedId('');
        setSearch('');
        pendingDetectionRef.current = String(targetSettingType);
      }
    } else {
      // No detection was requested by the URL or a camera chip.
      pendingDetectionRef.current = '';
      setSelectedId('');
      setSearch('');
    }
    const nextNvrId = nvrIdOf(camera?.nvrId);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('camera', nextCameraId);
      if (targetSettingType) next.set('detection', targetSettingType);
      else next.delete('detection');
      return next;
    });
    setSelectedFilterCameraId(nextCameraId);
    if (nextNvrId) setSelectedNvrIds([String(nextNvrId)]);
    setEdits({});
    setZoneCamera(camera);
    // Show the loader in the first rendered frame; the filter effect below
    // performs the request once enteredDetections becomes active.
    setIncidentLoading(true);
    setIncidentError(null);
    setEnteredDetections(true);
  };

  const backToCameraList = () => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('camera');
      next.delete('detection');
      return next;
    }, { replace: true });
    setEnteredDetections(false);
    setZoneCamera(null);
    setSelectedNvrIds([]);
    setSelectedFilterCameraId('');
    setZoneSettingsOpen(false);
    pendingDetectionRef.current = '';
    setSelectedId('');
    setSearch('');
    setCategory('all');
    setStateTab('all');
  };

  const fetchCameraWithZones = async (camera, nvr, settingType) => {
    const normalized = cameraWithNvr(camera, nvr);
    if (!normalized || !settingType) return normalized;

  const settingsResult = await getDetectionSettings({
      settingType: apiSettingTypeFor(settingType),
      nvrIds: nvrIdOf(normalized.nvrId) || nvrIdOf(nvr),
      channelIds: normalized._id,
      limit: 100,
    });
    return mergeDetectionSetting(normalized, normalized.nvrId || nvr, settingType, settingsResult);
  };

  const handleNvrFilterChange = (nextIds) => {
    const normalizedIds = nextIds.map(String);
    autoSelectFirstCameraRef.current = normalizedIds.length > 0;
    setSelectedNvrIds(normalizedIds);
    setSelectedFilterCameraId('');
    setZoneCamera(null);
    setZoneSettingsOpen(false);
    setIncidentItems([]);
    setIncidentTotalCount(0);
    setIncidentLoading(normalizedIds.length > 0);
    setIncidentError(null);
    suppressCameraParamExitRef.current = normalizedIds.length > 0;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('camera');
      return next;
    }, { replace: true });
  };

  const handleCameraFilterChange = async (cameraId) => {
    setSelectedFilterCameraId(cameraId);
    setTrackingPreview(null);
    setEdits({});
    if (!cameraId) {
      setZoneCamera(null);
      setZoneSettingsOpen(false);
      setIncidentItems([]);
      setIncidentTotalCount(0);
      setIncidentLoading(false);
      setIncidentError(null);
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete('camera');
        return next;
      }, { replace: true });
      return;
    }

    const option = filterCameraOptions.find((item) => item.id === cameraId);
    const camera = option?.camera;
    if (!camera) {
      toast.error('Selected camera details are not available yet.');
      return;
    }

    setCameraFilterLoading(true);
    setIncidentLoading(true);
    setIncidentError(null);
    try {
      const nvr = camera.nvrId || zoneCamera?.nvrId;
      const hydratedCamera = await fetchCameraWithZones(camera, nvr, selectedSettingType);
      setZoneCamera(hydratedCamera || camera);
      const nextNvrId = nvrIdOf((hydratedCamera || camera)?.nvrId);
      if (nextNvrId && selectedNvrIds.length === 0) setSelectedNvrIds([String(nextNvrId)]);
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.set('camera', String(cameraId));
        return next;
      });
    } catch (err) {
      setIncidentLoading(false);
      toast.error(err?.response?.data?.body?.message || 'Failed to load selected camera.');
    } finally {
      setCameraFilterLoading(false);
    }
  };

  useEffect(() => {
    if (!enteredDetections || !autoSelectFirstCameraRef.current || filterCamerasApi.loading) return;
    autoSelectFirstCameraRef.current = false;
    const firstCamera = filterCameraOptions[0];
    if (firstCamera?.id) {
      handleCameraFilterChange(firstCamera.id);
      return;
    }
    setSelectedFilterCameraId('');
    setZoneCamera(null);
    setZoneSettingsOpen(false);
    setIncidentItems([]);
    setIncidentTotalCount(0);
    setIncidentLoading(false);
    setIncidentError(null);
  // `handleCameraFilterChange` intentionally stays inline with the latest
  // camera options and selected setting type for this render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enteredDetections, filterCamerasApi.loading, filterCameraOptions]);

  const refreshZoneCamera = async () => {
    if (!zoneCameraNvrId) return;
    const version = ++cameraReadVersionRef.current;
    try {
      const list = await getCamerasByNvr(zoneCameraNvrId);
      const fresh = (list || []).find((camera) => String(camera._id) === String(zoneCamera._id));
      const hydratedCamera = await fetchCameraWithZones(fresh || zoneCamera, zoneCamera.nvrId, selectedSettingType);
      if (hydratedCamera && version === cameraReadVersionRef.current) {
        setZoneCamera(current => current?._id === zoneCamera._id ? hydratedCamera : current);
      }
    } catch {
      // The editor already applied the successful local update; skip noisy background refresh errors.
    }
  };

  const prepareTrackingSchedule = async () => {
    const freshCameras = await getCamerasByNvr(zoneCameraNvrId);
    const camera = (freshCameras || []).find(item => String(item._id) === String(zoneCamera._id));
    const existing = camera?.detections?.[selectedSettingType]?.id;
    if (existing) return existing._id || existing;
    const result = await createDetectionSetting({
      name: selected.name,
      settingType: selectedSettingType,
      NVRId: String(zoneCameraNvrId),
      channelId: [zoneCamera._id],
      enabled: true,
      settings: {},
      alerts: [],
    });
    const savedId = result?.savedDetectionSettings?.saved?.[0]?.detection?._id;
    if (savedId) void refreshZoneCamera();
    return savedId;
  };

  // Camera-specific assignments arrive over the existing detection licence
  // socket event. Re-read the open camera after each pushed snapshot so a
  // Super Admin deselection immediately changes an active toggle to disabled.
  useEffect(() => {
    if (!license || !zoneCamera?._id) return;
    refreshZoneCamera();
    // refreshZoneCamera intentionally captures the currently open camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [license]);

  /**
   * Saving a per-camera schedule only confirms the schedule DOCUMENT was
   * written; actually starting/stopping the detector is a separate,
   * asynchronous call to the detection service (DS) made server-side right
   * after. That call can resolve (or fail) after the one refreshZoneCamera()
   * call submitSchedule() already does on save, so the "Status: Paused/
   * Active" shown here can go stale the moment DS is slow.
   *
   * Same fix GlobalDetectionScheduling.jsx already relies on for its running/
   * stopped badges: treat every `detectionSchedule_${adminId}` event for the
   * open camera as a "something changed, refetch" signal (debounced, since a
   * save can emit more than one event) instead of trusting a single
   * immediately-after-save snapshot.
   */
  const { socket } = useSocket() || {};
  const { user } = useAuth();
  useEffect(() => {
    if (!socket || !user?.adminId || !zoneCamera?._id) return undefined;
    let timer = null;
    const handleScheduleEvent = (payload) => {
      const eventChannelId = payload?.channelId?._id || payload?.channelId;
      if (String(eventChannelId) !== String(zoneCamera._id)) return;

      const detectionName = payload?.detectionName || payload?.settingType || 'Detection';
      if (payload?.status === 'failed') {
        const reason = payload?.dsResponse?.detail || payload?.dsResponse?.message || payload?.dsError || 'no response from the detection service';
        toast.error(`Could not ${payload?.operation || 'apply the schedule for'} ${detectionName} — ${reason}`);
      } else {
        const enabled = payload?.enabled === true;
        toast.success(`${enabled ? 'Enabled' : 'Disabled'} — ${detectionName}`);
      }

      clearTimeout(timer);
      timer = setTimeout(refreshZoneCamera, 600);
    };
    const eventName = `detectionSchedule_${user.adminId}`;
    socket.on(eventName, handleScheduleEvent);
    return () => {
      clearTimeout(timer);
      socket.off(eventName, handleScheduleEvent);
    };
    // refreshZoneCamera intentionally stays inline with the latest zoneCamera/
    // selectedSettingType for this render, same as handleCameraFilterChange above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, user?.adminId, zoneCamera?._id, selectedSettingType]);

  // Renewal and changes from another session may have no schedule event.
  // Reconcile only running flags, preserving zone/threshold editor drafts.
  useEffect(() => {
    if (!enteredDetections || !zoneCamera?._id || !zoneCameraNvrId || detectionToggleLoading || resettingSetting) return undefined;
    let cancelled = false;
    let pending = false;
    const refreshStatus = async () => {
      if (cancelled || pending || document.hidden) return;
      pending = true;
      const version = cameraReadVersionRef.current;
      try {
        const cameras = await getCamerasByNvr(zoneCameraNvrId);
        const fresh = cameras?.find(camera => String(camera._id) === String(zoneCamera._id));
        if (!cancelled && version === cameraReadVersionRef.current && fresh) {
          setZoneCamera(current => mergeCameraDetectionStatus(current, fresh));
        }
      } catch {
        // Keep the last known state on transient network failures.
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(refreshStatus, 15000);
    window.addEventListener('focus', refreshStatus);
    document.addEventListener('visibilitychange', refreshStatus);
    window.addEventListener('vq-detection-toggle-change', refreshStatus);
    socket?.on('connect', refreshStatus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', refreshStatus);
      document.removeEventListener('visibilitychange', refreshStatus);
      window.removeEventListener('vq-detection-toggle-change', refreshStatus);
      socket?.off('connect', refreshStatus);
    };
  }, [enteredDetections, zoneCamera?._id, zoneCameraNvrId, detectionToggleLoading, resettingSetting, socket]);

  const handleZoneCameraTypeChange = async (checkType) => {
    if (!canEditDetections) return;
    if (!zoneCamera?._id || cameraTypeSaving) return;
    const previous = zoneCamera.checkType || 'none';
    if (previous === checkType) return;
    setCameraTypeSaving(true);
    setZoneCamera((prev) => (prev ? { ...prev, checkType } : prev));
    try {
      await updateChannel(zoneCamera._id, { checkType });
      toast.success('Camera type updated.');
      refreshZoneCamera();
    } catch (err) {
      setZoneCamera((prev) => (prev ? { ...prev, checkType: previous } : prev));
      toast.error(err?.response?.data?.body?.message || 'Failed to update camera type.');
    } finally {
      setCameraTypeSaving(false);
    }
  };

  useEffect(() => {
    if (!zoneCamera?._id || !zoneCameraNvrId || !selectedSettingType) return undefined;
    let cancelled = false;
    const version = ++cameraReadVersionRef.current;
    (async () => {
      try {
        const list = await getCamerasByNvr(zoneCameraNvrId);
        const fresh = (list || []).find((camera) => String(camera._id) === String(zoneCamera._id));
        const hydratedCamera = await fetchCameraWithZones(fresh || zoneCamera, zoneCamera.nvrId, selectedSettingType);
        if (!cancelled && version === cameraReadVersionRef.current && hydratedCamera) setZoneCamera(hydratedCamera);
      } catch {
        // Keep the currently selected camera mounted if a background refresh fails.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSettingType, zoneCamera?._id, zoneCameraNvrId]);

  if (permissionsLoading) return null;
  if (!canViewDetections) {
    return <AccessDenied message="You don't have permission to view Detections." />;
  }

  if (!enteredDetections) {
    return (
      <DetectionSettingsCameraList
        requestedDetection={detailDetection}
        onOpenCamera={(camera, targetSettingType) => enterDetections(camera, targetSettingType)}
      />
    );
  }

  return (
    <div ref={catalogueRef} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button
          type="button"
          onClick={backToCameraList}
          style={{
            height: 34, padding: '0 12px', borderRadius: 9, border: '1px solid var(--bd)',
            background: 'var(--bg2)', color: 'var(--tx2)', fontSize: 12.5, fontWeight: 600,
            display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer',
          }}
        >
          <ArrowLeft size={14} />
          Cameras
        </button>
        {zoneCamera && (
          <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--tx)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {cameraLabel(zoneCamera)}
          </span>
        )}
        <div style={{ width: 276, maxWidth: '32vw' }}>
          <MultiSelect
            options={nvrOptions}
            value={selectedNvrIds}
            onChange={handleNvrFilterChange}
            placeholder={nvrsApi.loading ? 'Loading NVRs...' : 'Select NVR'}
            searchPlaceholder="Search NVR..."
            maxHeight="max-h-48"
            msg="No NVR Found"
          />
        </div>
        <div style={{ position: 'relative', width: 276, maxWidth: '32vw' }}>
          <CameraFilterDropdown
            options={filterCameraOptions}
            value={selectedFilterCameraId}
            onChange={handleCameraFilterChange}
            placeholder="Select Camera"
            loading={filterCamerasApi.loading || cameraFilterLoading}
            disabled={filterCamerasApi.loading || cameraFilterLoading}
          />
        </div>
      </div>

      <div className="vq-kpi-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 14 }}>
        <StatCard
          label="Detection Models"
          value={loadingValue ?? catalogModels.length}
          sub={typesApi.loading ? 'loading from API' : `across ${visibleCategoryCount || 0} categories`}
        />
        <StatCard label="Active Now" value={loadingValue ?? activeCount} sub="running on live streams" color="var(--ok)" />
        <StatCard
          label="Incidents"
          value={incidentFilter && incidentStatsApi.loading
            ? '...'
            : (loadingValue ?? selectedIncidentCount.toLocaleString())}
          sub={incidentFilter ? `${selected?.displayName || 'Selected detection'} total` : 'all detections combined'}
          color="#ec4899"
        />
        <StatCard
          label="Selected"
          value={selected?.displayName || (typesApi.loading ? '...' : 'All detections')}
          sub={selected ? `${incidents.length} ${incidents.length === 1 ? 'incident' : 'incidents'} shown` : 'Select a model to configure'}
          color="#ec4899"
          small
        />
      </div>

      <div
        style={{
          background: 'var(--bg1)',
          border: '1px solid var(--bd)',
          borderRadius: 12,
          padding: '12px 14px',
        }}
      >
        <div
          className="vq-det-toolbar-row"
          style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}
        >
          <div className="vq-det-search" style={{ position: 'relative', flex: '0 1 200px', minWidth: 170 }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--tx3)' }} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search detections"
              style={{
                width: '100%',
                height: 30,
                padding: '0 11px 0 32px',
                borderRadius: 8,
                background: 'var(--bg2)',
                border: '1px solid var(--bd)',
                fontSize: 12,
                color: 'var(--tx)',
                outline: 'none',
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flex: '1 1 320px',
              minWidth: 0,
              maxWidth: '100%',
              flexWrap: 'wrap',
              alignContent: 'flex-start',
            }}
          >
            {[{ key: 'all', label: 'All', color: null }, ...DETECTION_CATEGORIES].map((c) => {
              const active = category === c.key;
              return (
                <button key={c.key} type="button" onClick={() => setCategory(c.key)} style={{ ...chipStyle(active, !!c.color), flex: '0 0 auto' }}>
                  {c.color && (
                    <span style={{ width: 6, height: 6, borderRadius: '50%', background: active ? '#fff' : c.color, flex: '0 0 auto' }} />
                  )}
                  {c.label}
                </button>
              );
            })}
          </div>

        </div>

        <div
          className="vq-det-statetabs"
          style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}
        >
          {STATE_TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setStateTab(t.key)} style={chipStyle(stateTab === t.key, false)}>
              {t.label}
            </button>
          ))}
          {zoneCamera && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flex: '0 0 auto', marginLeft: 8 }}>
              <span className="font-bold text-xs">
                Camera Type :
              </span>
              <span style={{ position: 'relative' }}>
                <select
                  value={zoneCamera.checkType || 'none'}
                  onChange={(event) => handleZoneCameraTypeChange(event.target.value)}
                  disabled={cameraTypeSaving || !canEditDetections}
                  style={{
                    height: 30,
                    minWidth: 104,
                    padding: '0 28px 0 10px',
                    borderRadius: 8,
                    background: 'var(--bg2)',
                    border: '1px solid var(--bd)',
                    color: 'var(--tx)',
                    fontSize: 12,
                    outline: 'none',
                    cursor: cameraTypeSaving ? 'wait' : (canEditDetections ? 'pointer' : 'not-allowed'),
                    appearance: 'none',
                    opacity: (cameraTypeSaving || !canEditDetections) ? 0.72 : 1,
                  }}
                >
                  {CAMERA_TYPE_OPTIONS.map((type) => (
                    <option key={type.value} value={type.value}>{type.label}</option>
                  ))}
                </select>
                {cameraTypeSaving ? (
                  <span
                    style={{
                      position: 'absolute',
                      right: 10,
                      top: '50%',
                      width: 13,
                      height: 13,
                      marginTop: -6.5,
                      borderRadius: '50%',
                      border: '2px solid rgba(236,72,153,.25)',
                      borderTopColor: '#ec4899',
                      animation: 'vq-spin .7s linear infinite',
                      pointerEvents: 'none',
                    }}
                  />
                ) : (
                  <ChevronDown size={13} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: 'var(--tx3)' }} />
                )}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={toggleAllGroupsCollapsed}
            disabled={groups.length === 0}
            title={allVisibleGroupsCollapsed ? 'Expand all detection groups' : 'Collapse all detection groups'}
            style={{
              ...chipStyle(false, false),
              gap: 7,
              opacity: groups.length === 0 ? 0.5 : 1,
              cursor: groups.length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            {allVisibleGroupsCollapsed ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {allVisibleGroupsCollapsed ? 'Expand detections' : 'Collapse detections'}
          </button>
        </div>
      </div>

      {license && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: 14,
            padding: '9px 12px',
            borderRadius: 11,
            border: '1px solid var(--bd)',
            background: 'var(--bg1)',
            fontSize: 11.5,
            color: 'var(--tx2)',
          }}
        >
          <ShieldCheck size={14} style={{ color: 'var(--tx3)', flex: '0 0 auto' }} />
          {license.purchasedCameras <= 0 ? (
            // No licence at all — "0 of 0 cameras in use" reads like a bug, and
            // nothing on this page can fix it. Say what is wrong and who to ask.
            <span style={{ color: 'var(--warn)' }}>
              You do not have any camera license. Please contact support to enable cameras.
              {supportContactSuffix && (
                <span style={{ color: 'var(--tx3)' }}> {supportContactSuffix}</span>
              )}
            </span>
          ) : (
            <span>
              Camera licence:{' '}
              <strong style={{ color: license.remaining === 0 ? 'var(--warn)' : 'var(--tx)' }}>
                {license.camerasInUse} of {license.purchasedCameras}
              </strong>{' '}
              cameras in use
            </span>
          )}
          {license.purchasedCameras > 0 && selectedLicenseRow && (
            <span style={{ color: 'var(--tx3)' }}>
              &middot; {selectedLicenseRow.name}:{' '}
              <strong
                style={{
                  color: selectedLicenseRow.remaining === 0 ? 'var(--warn)' : 'var(--tx2)',
                }}
              >
                {selectedLicenseRow.camerasInUse} of {selectedLicenseRow.cameraAllocation}
              </strong>{' '}
              cameras
            </span>
          )}
        </div>
      )}

      <AsyncBoundary
        loading={typesApi.loading}
        error={typesApi.error}
        isEmpty={!typesApi.loading && !typesApi.error && models.length === 0}
        onRetry={typesApi.refetch}
        minH={260}
        emptyLabel="No detection types found"
        emptyRender={<NoDetectionLicense fallback="No detection types found" />}
      >
        <div className="vq-det-shell">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
            {groups.length === 0 ? (
              <div
                style={{
                  background: 'var(--bg1)',
                  border: '1px solid var(--bd)',
                  borderRadius: 13,
                }}
              >
                <NoDetectionLicense fallback="No detections match this filter" />
              </div>
            ) : (
              allVisibleGroupsCollapsed ? (
                <button
                  type="button"
                  onClick={toggleAllGroupsCollapsed}
                  title="Expand all detection groups"
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 9,
                    background: 'var(--bg1)',
                    border: '1px dashed var(--bd)',
                    borderRadius: 12,
                    padding: '14px 15px',
                    fontSize: 12.5,
                    color: 'var(--tx2)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <ChevronRight size={15} style={{ color: 'var(--tx3)', flex: '0 0 auto' }} />
                  <span style={{ fontWeight: 600, color: 'var(--tx)' }}>All detections collapsed</span>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--tx3)' }}>
                    {hiddenDetectionCount} hidden
                  </span>
                </button>
              ) : groups.map((group) => (
                <div key={group.key} style={{ minWidth: 0 }}>
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(group.key)}
                    title={`${collapsedGroups[group.key] ? 'Expand' : 'Collapse'} ${group.label} detections`}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 10,
                      padding: 0,
                      background: 'transparent',
                      border: 'none',
                      color: 'inherit',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    {collapsedGroups[group.key] && !search.trim() ? (
                      <ChevronRight size={15} style={{ color: 'var(--tx3)', flex: '0 0 auto' }} />
                    ) : (
                      <ChevronDown size={15} style={{ color: 'var(--tx3)', flex: '0 0 auto' }} />
                    )}
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        background: group.color,
                        boxShadow: `0 0 7px ${group.color}`,
                        flex: '0 0 auto',
                      }}
                    />
                    <span style={{ fontFamily: 'var(--disp)', fontSize: 12.5, fontWeight: 600, color: 'var(--tx)' }}>
                      {group.label}
                    </span>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--tx3)' }}>
                      {group.items.length}
                    </span>
                  </button>
                  {collapsedGroups[group.key] && !search.trim() ? (
                    <div
                      style={{
                        background: 'var(--bg1)',
                        border: '1px dashed var(--bd)',
                        borderRadius: 12,
                        padding: '13px 14px',
                        fontSize: 12,
                        color: 'var(--tx3)',
                      }}
                    >
                      {group.label} detections collapsed - {group.items.length} hidden
                    </div>
                  ) : (
                    <div className="vq-det-cards">
                      {group.items.map((model) => (
                        <DetectionCard
                          key={model.id}
                          model={model}
                          color={group.color}
                          selected={model.id === selected?.id}
                          onSelect={() => selectDetection(model.id)}
                          onToggle={() => toggleModel(model)}
                          toggleDisabled={!canEditDetections || detectionToggleLoading === (model.settingType || model.id)}
                          hideToggle={isAttendanceDetectionType(model.settingType || model.id || model.name)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}

            {/* Incidents moved to aside */}
          </div>

          <div className="vq-det-aside">
            {selected ? (
              <>
                <div
                  style={{
                    background: 'var(--bg1)',
                    border: '1px solid var(--bd)',
                    borderRadius: 13,
                    padding: zoneCamera ? 16 : '38px 20px',
                    minHeight: zoneCamera ? 0 : 420,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: zoneCamera ? 'flex-start' : 'center',
                  }}
                >
                  {zoneCamera && isMachineOps && (!selectedDetectionEntry?.id || machineSetting?.settings) && (
                    <MachineOpsTypePicker
                      machineType={machineType}
                      canEdit={canEditDetections}
                      onTypeChange={(value) => {
                        setMachineTypeDraft({ key: machineTypeKey, value });
                        setRollerForm(null);
                        setZoneSettingsOpen(false);
                      }}
                    />
                  )}
                  {isTracking && (
                    <div className="mb-3 flex min-w-0 flex-col gap-3">
                      <TrackingModePicker value={trackingMode} disabled={Boolean(detectionToggleLoading)}
                        onChange={mode => {
                          const next = trackingModels.find(model => (model.settingType || model.id) === mode);
                          if (next) {
                            setTrackingPreview(null);
                            selectDetection(next.id);
                          } else {
                            setTrackingPreview({ cameraId: zoneCamera?._id, mode });
                            void refreshLicense();
                            void typesApi.refetch({ silent: true });
                          }
                        }} />
                      <p className="text-[13px] leading-relaxed text-[var(--tx2)]">
                        {isAnonymousTracking
                          ? 'Tracks anonymous daily person IDs across this client’s cameras. Draw and save at least one zone before enabling tracking.'
                          : isIntelligenceTracking
                            ? 'Tracks registered and unregistered people across days. Enable it on every camera that should contribute to the site’s history.'
                            : 'Tracks employees across cameras, named from the faces enrolled in face authentication.'}
                        {' Visits appear in Movement History.'}
                      </p>
                      {(isTrackingPreview || (isIntelligenceTracking && !canSaveIntelligenceZone && !permissionsLoading)) && (
                        <p className="rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-[13px] text-[var(--tx2)]" role="status">
                          {isTrackingPreview ? trackingPreviewMessage : `Your role needs permission to ${intelligenceZoneExists ? 'edit' : 'create'} detection settings to save this zone.`}
                        </p>
                      )}
                      {zoneCamera && !trackingZonesEditable && (
                        <div className="aspect-video">
                          <CameraStream
                            key={zoneCamera._id}
                            channel={zoneCamera}
                            configurationPreview
                            fit="contain"
                            minH={0}
                            immediate
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {zoneCamera && selectedSettingType && (!isTracking || trackingZonesEditable) ? (
                    <DetectionZoneMarking
                      key={`${zoneCamera._id}-${trackingMode}`}
                      camera={zoneCamera}
                      embedded
                      selectedSettingType={trackingMode}
                      hideZoneControls={isCansStackDetection}
                      canSaveZones={isIntelligenceTracking ? canSaveIntelligenceZone : isRoller ? canEditDetections : !trackingZonesEditable || canEditTracking}
                      onSaveRollerZones={isRoller ? (zones) => {
                        setRollerForm({ key: machineTypeKey, zones });
                        return false;
                      } : undefined}
                      machineType={isMachineOps ? machineType : undefined}
                      onSaved={(isIntelligenceTracking ? canSaveIntelligenceZone : canEditDetections) ? async () => {
                        await refreshZoneCamera();
                        if (isAnonymousTracking) void refreshLogs();
                      } : undefined}
                      canEditRecipients={canEditDetections && !trackingZonesEditable}
                      cameraTypeSaving={cameraTypeSaving}
                      zoneSettingsOpen={zoneSettingsOpen}
                      onZoneSettingsClose={() => setZoneSettingsOpen(false)}
                    />
                  ) : null}
                  {zoneCamera && showRollerForm && (
                    <MachineOpsTypeSettings
                      zones={rollerForm.zones}
                      key={machineTypeKey}
                      camera={zoneCamera}
                      setting={machineSetting}
                      onCancel={() => setRollerForm(null)}
                      onSaved={(savedSetting) => {
                        setRollerForm(null);
                        setMachineTypeDraft((draft) => draft?.key === machineTypeKey ? null : draft);
                        setZoneCamera((previous) => {
                          if (previous?._id !== zoneCamera._id) return previous;
                          const previousEntry = previous.detections?.[MACHINE_OPS_SETTING_TYPE];
                          return {
                            ...previous,
                            detections: {
                              ...previous.detections,
                              [MACHINE_OPS_SETTING_TYPE]: {
                                ...previousEntry,
                                id: savedSetting,
                                enabled: previousEntry?.enabled ?? false,
                              },
                            },
                          };
                        });
                      }}
                      canEdit={canEditDetections}
                    />
                  )}
                  {zoneCamera && isCansStackDetection ? (
                    <SpecialDetectionSettings
                      settingType={selectedSettingType}
                      setting={settingFromEntry(selectedDetectionEntry)}
                      camera={zoneCamera}
                      onSaved={(savedSetting) => {
                        if (savedSetting?._id) setZoneCamera(previous => previous ? {
                          ...previous,
                          detections: {
                            ...(previous.detections || {}),
                            cansStackDetectionSettings: {
                              ...(previous.detections?.cansStackDetectionSettings || {}),
                              id: savedSetting,
                              enabled: previous.detections?.cansStackDetectionSettings?.enabled ?? true,
                            },
                          },
                        } : previous);
                        void refreshZoneCamera();
                      }}
                      onDelete={() => { if (canEditDetections) setShowResetConfirm(true); }}
                      canEdit={canEditDetections}
                    />
                  ) : null}
                </div>
                {(!isTracking || (zoneCamera && !isTrackingPreview)) && <DetectionDetailPanel
                  key={`${zoneCamera?._id}:${trackingMode}`}
                  model={detailModel}
                  category={selectedCategory}
                  settingId={isTrackingPreview ? null : selectedDetectionSettingId}
                  channel={zoneCamera}
                  cameraTypeSaving={cameraTypeSaving}
                  onToggle={() => toggleModel(selected)}
                  toggleDisabled={!canEditTracking || detectionToggleLoading === selectedSettingType}
                  onSensitivityChange={(value) => patch(selected.id, { sensitivity: value })}
                  onThresholdChange={(key, value) => { if (canEditDetections) updateSelectedThreshold(key, value); }}
                  scheduleOnly={isTracking && !isAnonymousTracking}
                  hideThresholds={isAnonymousTracking}
                  recipientUnavailableReason={isAnonymousTracking ? 'Movement History records visits. Alert recipients apply to incident notifications.' : undefined}
                  onPrepareSchedule={isTracking && !isTrackingPreview ? prepareTrackingSchedule : undefined}
                  onEditZones={(isTracking && !trackingZonesEditable) || (isRoller && savedMachineType !== ROLLER_MACHINE_TYPE) ? undefined : () => {
                    if (isRoller) {
                      if (savedMachineType === ROLLER_MACHINE_TYPE) setRollerForm({ key: machineTypeKey, zones: machineSetting?.settings?.zones || [] });
                    } else {
                      setZoneSettingsOpen(true);
                    }
                  }}
                  onResetSetting={() => {
                    if (!canEditDetections) return;
                    if (!selectedDetectionSettingId) {
                      toast.error('No detection settings found to reset.');
                      return;
                    }
                    setShowResetConfirm(true);
                  }}
                  resetDisabled={!canEditDetections || resettingSetting || !selectedDetectionSettingId}
                  onResetThresholds={() => {
                    if (!canEditDetections) return;
                    if (!selectedDetectionSettingId) {
                      toast.error('No detection settings found to reset thresholds.');
                      return;
                    }
                    setShowResetThresholdConfirm(true);
                  }}
                  resetThresholdDisabled={!canEditDetections || resettingThresholds || !selectedDetectionSettingId}
                  initialAlerts={selectedDetectionAlerts}
                  onRecipientsChange={(alertIds) => { if (canEditDetections) updateSelectedRecipients(alertIds); }}
                  onScheduleSaved={refreshZoneCamera}
                  canEdit={canEditTracking}
                  hideToggle={isTracking || isAttendanceDetectionType(selectedSettingType || selected?.name)}
                />}
                {(!isTracking || showTrackingIncidents) && <DetectionIncidents
                  detectionName={showTrackingIncidents ? 'Potential Theft' : selected.displayName}
                  incidents={incidents}
                  loading={incidentPanelLoading}
                  loadingMore={incidentLoadingMore}
                  error={incidentError}
                  onRetry={() => loadIncidents({ skip: 0, append: false })}
                  totalCount={incidentTotalCount}
                  hasMore={hasMoreIncidents}
                  onLoadMore={loadMoreIncidents}
                  dateFrom={incidentDateFrom}
                  dateTo={incidentDateTo}
                  onDateFromChange={setIncidentDateFrom}
                  onDateToChange={setIncidentDateTo}
                  onDateClear={() => {
                    setIncidentDateFrom('');
                    setIncidentDateTo('');
                  }}
                  severity={incidentSeverity}
                  onSeverityChange={(value) => {
                    if (value === incidentSeverity || incidentLoading) return;
                    if (selectedIncidentType) setIncidentLoading(true);
                    setIncidentError(null);
                    setIncidentSeverity(value);
                  }}
                />}
              </>
            ) : (
              <div className="vq-det-zone-card text-center" style={{ padding: '38px 20px', color: 'var(--tx2)' }}>
                <div className="vq-det-section-title">Select a detection model</div>
                <p style={{ marginTop: 8, fontSize: 12.5 }}>Search or choose a model to configure its zones and settings for this camera.</p>
              </div>
            )}
          </div>
        </div>
      </AsyncBoundary>

      <ConfirmDialog
        open={showResetConfirm}
        title={isCansStackDetection ? 'Delete Cans Stack configuration' : 'Reset Detection UI'}
        busy={resettingSetting}
        busyLabel="Resetting..."
        confirmLabel={isCansStackDetection ? 'Delete configuration' : 'Reset Setting'}
        onCancel={() => setShowResetConfirm(false)}
        onConfirm={handleResetSetting}
      >
        {isCansStackDetection
          ? <>This will delete the Cans Stack configuration for <strong>{cameraLabel(zoneCamera)}</strong>. You can create it again later.</>
          : <><strong>Warning:</strong> This will reset the selected detection settings to their default values. This action cannot be undone.</>}
      </ConfirmDialog>
      <ConfirmDialog
        open={showResetThresholdConfirm}
        title="Reset detection thresholds"
        busy={resettingThresholds}
        busyLabel="Resetting..."
        confirmLabel="Reset Thresholds"
        onCancel={() => setShowResetThresholdConfirm(false)}
        onConfirm={handleResetThresholds}
      >
        Reset saved threshold values for <strong>{selected?.displayName || 'this detection'}</strong> to defaults?
      </ConfirmDialog>
      <DetectionLimitDialog
        open={Boolean(limitBlock)}
        error={limitBlock?.error}
        detectionType={limitBlock?.detectionType}
        detectionLabel={limitBlock?.model?.name}
        onClose={() => setLimitBlock(null)}
        onRetry={async () => {
          if (!limitBlock) return;
          await toggleModel(limitBlock.model, true);
        }}
      />
    </div>
  );
}
