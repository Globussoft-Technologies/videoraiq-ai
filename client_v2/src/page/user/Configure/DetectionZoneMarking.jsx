import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { XRAY_ENABLED } from '@/xray/flag';
import { ArrowLeft, Video, Pencil, Maximize2, Minimize2, X, Minus, Plus, CheckCircle2, ChevronDown, RotateCcw, MoreVertical, Trash2, Undo2, Save } from 'lucide-react';
import BufferingIndicator from '../../../components/BufferingIndicator';
import { toast } from 'sonner';
import useHlsPlayer from '../../../hooks/useHlsPlayer';
import { streamUrl } from '../../../lib/stream';
import { mediaUrl, shortDateTime } from '../../../lib/format';
import { shouldShowSnapshot, canResumeLivePreview } from './DetectionZoneMarking/preview';
import { undoAreaDrawing } from './DetectionZoneMarking/drawingDraft';
import { useApi } from '../../../hooks/useApi';
import { emptySchedule, buildScheduleFields, formatTime, scheduleError } from './ZoneScheduleFields';
import { usePermissions } from '@/context/PermissionContext';
import { toggleChannelDetection, updateChannel } from '../../../helpers/configure';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  ATTENDANCE_DETECTION_NAME,
  ATTENDANCE_DETECTION_SETTING_TYPE,
  DEFAULT_MAX_POINTS,
  FIRE_SMOKE_SETTING_TYPE,
  MIN_POINTS_TO_CLOSE,
  PPE_SETTING_TYPE,
  STEEL_STACK_STOCK_SETTING_MODE,
  isAttendanceDetectionType,
  isCansStackDetectionType,
  isSteelStackStockMode,
  isStockCountingType,
  isVehicleCheckInOutType,
  DOOR_DEFAULT_THRESHOLD_SEC,
  DOOR_DETECTION_SETTING_TYPE,
  DOOR_ACCESS_SETTING_TYPE,
  DOOR_MIN_THRESHOLD_SEC,
} from './DetectionZoneMarking/constants';
import { allTypesFor, extraFieldsFor, lineFor, polygonPointsAttr, stackLimitError, zonesFor } from './DetectionZoneMarking/utils';
import DetectionTypeDropdown from './DetectionZoneMarking/components/DetectionTypeDropdown';
import ZoneToolbar from './DetectionZoneMarking/components/ZoneToolbar';
import ZoneSettingsPanel from './DetectionZoneMarking/components/ZoneSettingsPanel';
import SaveDetectionAreaModal from './DetectionZoneMarking/dialogs/SaveDetectionAreaModal';
import ConfirmDialog from './DetectionZoneMarking/dialogs/ConfirmDialog';
import { whatsappRequest } from '@/helpers/whatsapp';
import { IS_FLO_MATTRESS } from '@/lib/featureFlags';
import { ANONYMOUS_TRACKING, PERSON_INTELLIGENCE } from '@/lib/personMovement';
import { getTelegramLinkCode } from '../../../helpers/telegram';
import { PIT_BARRICADE_SETTING, pitBarricadeZoneErrors, pitBarricadeZoneOptions } from '../../../helpers/pitBarricadeDetection';
import { LIGHTING_SETTING_TYPE, lightingZoneSettings, lightingZoneErrors, lightingZonePayload } from '../../../helpers/lightingDetection';
import { HYGIENE_SETTING_TYPE, hygieneZoneSettings, hygieneZoneErrors, hygieneZonePayload } from '../../../helpers/hygieneDetection';
import { EMOTION_SETTING_TYPE, emotionZoneSettings, emotionAlertGroupsError } from '../../../helpers/emotionDetection';
import { MACHINE_OPS_SETTING_TYPE, ROLLER_MACHINE_TYPE, nextMachineOpsZone, machineOpsMachines, groupMachineOpsZones, machineOpsId, machineOpsSharedZones } from '../../../helpers/machineOpsDetection?v=roller-export-1';
import { GENDER_AGE_SETTING_TYPE, genderAgeZoneSettings } from '../../../helpers/genderAgeDetection';
import { CASH_MOVEMENT_SETTING, CASH_ZONE_ROLE_LABELS } from '../../../helpers/cashMovement';
import {
  createZoneDetectionSetting,
  deleteZoneDetectionSetting,
  fetchAlertRecipients,
  fetchDetectionTypes,
  updateDetectionAlerts,
  updateZoneDetectionSetting,
} from './DetectionZoneMarking/api/detectionZoneApi';

/**
 * X-ray mode, contract `docs/xray/00_CONTRACT.md` §3: when `VITE_XRAY_ENABLED`
 * is not "true", "no module imported". A plain top-level import would load the
 * module and merely render nothing, so the gate is on the import itself.
 *
 * This only holds because `XRAY_ENABLED` folds to a literal — see the comment in
 * `src/xray/flag.js`, which explains what breaks it. Verified by building and
 * grepping `dist/`, not by assumption: an earlier version of that guard was not
 * foldable and this line shipped a live `import()` plus an `XrayMode` chunk into
 * the off build.
 */
const XrayMode = XRAY_ENABLED ? lazy(() => import('@/xray/XrayMode')) : null;

const normalizeUiCountMode = (mode) => {
  const normalized = String(mode || '').trim().toLowerCase();
  if (normalized === 'all') return 'both';
  if (normalized === 'exit' || normalized === 'both') return normalized;
  return 'entry';
};

export default function DetectionZoneMarking({
  camera,
  onBack,
  onSaved,
  canEditRecipients = true,
  cameraTypeSaving = false,
  embedded = false,
  selectedSettingType = null,
  zoneSettingsOpen = false,
  onZoneSettingsClose,
  hideZoneControls = false,
  canSaveZones = true,
  onSaveRollerZones,
  machineType,
}) {
  // Persisted zone/detection-setting deletion (per-zone trash, Reset
  // Detection UI) is gated on detectionSettings.delete â€” a write-only role
  // (view+create+edit) can still draw/edit zones but never remove them, and
  // the delete controls are hidden entirely rather than disabled.
  const { permissions } = usePermissions();
  const canDeleteDetection = canSaveZones && !!permissions?.detectionSettings?.delete;

  const videoRef = useRef(null);
  const stageRef = useRef(null);
  // Single state machine (mirrors PlaybackTimeline.jsx) instead of two
  // independent booleans â€” those could disagree mid-retry (onStarted firing
  // after onError already fired) and leave neither overlay condition true,
  // rendering a blank box instead of buffering/error UI.
  const [videoState, setVideoState] = useState('loading'); // loading | ready | error
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenActionsOpen, setFullscreenActionsOpen] = useState(false);

  const typesApi = useApi(() => fetchDetectionTypes(), []);
  const typeLabels = typesApi.data || {};
  const whatsappApi = useApi(() => IS_FLO_MATTRESS ? Promise.resolve({ recipients: [] }) : whatsappRequest('recipient-options'), []);
  const telegramApi = useApi(() => getTelegramLinkCode(), []);
  const telegramChannels = useMemo(
    () =>
      (telegramApi.data?.linkedChannels || []).filter(
        channel => channel?.chatId && channel?.active !== false,
      ),
    [telegramApi.data],
  );
  const defaultTelegramChatId = telegramChannels.length === 1
    ? String(telegramChannels[0].chatId)
    : '';

  const allTypes = useMemo(() => allTypesFor(camera, typeLabels, selectedSettingType === ANONYMOUS_TRACKING
    ? { settingType: ANONYMOUS_TRACKING, label: 'Person Movement Without Face Auth' }
    : selectedSettingType === PERSON_INTELLIGENCE ? { settingType: PERSON_INTELLIGENCE, label: 'Person Intelligence' }
    : undefined), [camera, typeLabels, selectedSettingType]);
  // No auto-select â€” the dropdown starts on its "Select Detection Type"
  // placeholder so the user explicitly picks one, instead of silently
  // defaulting to whichever type happens to be first in the list.
  const [selectedType, setSelectedType] = useState(selectedSettingType || null);

  useEffect(() => {
    if (selectedSettingType) setSelectedType(selectedSettingType);
  }, [selectedSettingType, camera?._id]);

  const activeType = allTypes.find(t => t.settingType === selectedType) || null;
  const isMachineOpsType = activeType?.settingType === MACHINE_OPS_SETTING_TYPE;
  const savedRoller = isMachineOpsType && activeType?.setting?.settings?.machine_type === ROLLER_MACHINE_TYPE;
  const isRoller = isMachineOpsType && (machineType ?? (savedRoller ? ROLLER_MACHINE_TYPE : '')) === ROLLER_MACHINE_TYPE;
  const isMachineOps = isMachineOpsType && !isRoller;
  const isZoneFreeDetection = hideZoneControls || isCansStackDetectionType(activeType?.settingType || selectedSettingType);
  const isAttendanceDetection = isAttendanceDetectionType(activeType?.settingType || activeType?.label);
  const isAttendanceCamera = isAttendanceDetection && ['checkin', 'checkout'].includes(camera?.checkType);
  const attendanceRecipientsDisabled = isAttendanceDetection && (!canEditRecipients || cameraTypeSaving ||
    (!isAttendanceCamera && zonesFor(activeType?.setting, camera?._id, activeType?.settingType).length === 0));
  // Line Crossing draws a single straight line (exactly 2 points), not a
  // closed area â€” V1 gives it its own toolbar/shape entirely (see
  // AreaMarkingControls.jsx's isLineCrossing), unlike every other type here
  // which draws a filled polygon zone.
  const isLineCrossing = activeType?.settingType === 'lineCrossingSettings';
  // Vehicle Check-In / Check-Out draws polygon zones like every other area
  // type, PLUS one crossing line (+ inside reference point) via a dedicated
  // line sub-tool. So it keeps the full polygon toolbar and adds "Draw Line".
  const isCheckInOut = isVehicleCheckInOutType(activeType?.settingType);
  const isStockCounting = isStockCountingType(activeType?.settingType);
  const isCashMovement = activeType?.settingType === CASH_MOVEMENT_SETTING;
  const isSackLoading = activeType?.settingType === 'sackLoadingUnloadingSettings';
  const isSteelStack = isStockCounting && !isSackLoading && isSteelStackStockMode(activeType?.setting?.settings?.settingMode);
  const isFireSmoke = activeType?.settingType === FIRE_SMOKE_SETTING_TYPE;
  const isPpe = activeType?.settingType === PPE_SETTING_TYPE;
  const isHygiene = activeType?.settingType === HYGIENE_SETTING_TYPE;
  const isLighting = activeType?.settingType === LIGHTING_SETTING_TYPE;
  const isPitBarricade = activeType?.settingType === PIT_BARRICADE_SETTING;
  const isEmotion = activeType?.settingType === EMOTION_SETTING_TYPE;
  const isGenderAge = activeType?.settingType === GENDER_AGE_SETTING_TYPE;
  const hasAuxiliaryLine = isCheckInOut;
  const isBlurredCameraDetection = activeType?.settingType === 'blurredCameraDetectionSettings';
  // Door zones use the same drawing workflow as other area detectors.
  const isDoorAccess = activeType?.settingType === DOOR_ACCESS_SETTING_TYPE;
  const isDoor = activeType?.settingType === DOOR_DETECTION_SETTING_TYPE;
  // A line only needs its 2 endpoints (+ inside reference point) to be savable;
  // every other type still needs MIN_POINTS_TO_CLOSE (3) to form a closed polygon.
  const minPointsToSave = isLineCrossing ? 3 : MIN_POINTS_TO_CLOSE;

  // Saved/committed zones for this camera+type â€” each { name, points }. Points
  // are native video pixel coordinates, matching V1's saved shape.
  const [zones, setZones] = useState([]);
  // null follows saved zones; an array is an unsaved replacement for the
  // canvas. Zone Settings continues showing the saved coordinates/details.
  const [canvasZones, setCanvasZones] = useState(null);
  const visibleZones = canvasZones ?? zones;
  const [pointZoneDraft, setPointZoneDraft] = useState(null);
  const [doorAlertModeDraft, setDoorAlertModeDraft] = useState('open');
  const [doorSeverityDraft, setDoorSeverityDraft] = useState('moderate');
  const [doorNotificationDraft, setDoorNotificationDraft] = useState(true);
  const savedDetectionMode = normalizeUiCountMode(
    activeType?.setting?.settings?.count_mode ?? zones[0]?.countMode,
  );
  // The polygon currently being drawn, not yet committed to `zones`.
  const [points, setPoints] = useState([]);
  const [draftZones, setDraftZones] = useState([]);
  const presetAreaRef = useRef(false);
  const [drawing, setDrawing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [maxPoints, setMaxPoints] = useState(DEFAULT_MAX_POINTS);
  // Line Crossing is always exactly 2 points â€” not adjustable via the +/- stepper.
  const effectiveMaxPoints = isLineCrossing ? 3 : maxPoints;
  const decreaseMaxPoints = () => setMaxPoints(p => Math.max(MIN_POINTS_TO_CLOSE, p - 1));
  const increaseMaxPoints = () => setMaxPoints(p => p + 1);
  const [activeZoneIndex, setActiveZoneIndex] = useState(null); // which saved zone is highlighted/being renamed

  // Check-In / Check-Out's single crossing line, kept apart from the polygon
  // `zones`. `points` holds its 2 endpoints + 1 inside reference point while
  // being drawn; `lineZone` is the committed line.
  const [lineZone, setLineZone] = useState({ points: [], insideReferencePoint: null });
  const [lineDrawing, setLineDrawing] = useState(false);
  const [linePoints, setLinePoints] = useState([]);
  // Check-In / Check-Out's Line Name, tracked here (not just read from the saved
  // setting) so Clear All can blank it out for a fresh line instead of the Save
  // modal reopening pre-filled with whatever was saved last time.
  const [laneNameDraft, setLaneNameDraft] = useState('');

  // Load this type's saved zones whenever the selected detection type changes.
  useEffect(() => {
    setZones(zonesFor(activeType?.setting, camera._id, activeType?.settingType, isRoller));
    setCanvasZones(null);
    setPointZoneDraft(null);
    setDoorAlertModeDraft(activeType?.setting?.settings?.door_alert_mode || 'open');
    setDoorSeverityDraft(activeType?.setting?.settings?.levelOfImportance || 'moderate');
    setDoorNotificationDraft(activeType?.setting?.settings?.trigger_notification ?? true);
    setDraftZones([]);
    setPoints([]);
    presetAreaRef.current = false;
    setDrawing(false);
    setActiveZoneIndex(null);
    setLineDrawing(false);
    setLinePoints([]);
    setLineZone(
      isVehicleCheckInOutType(activeType?.settingType)
        ? lineFor(activeType?.setting)
        : { points: [], insideReferencePoint: null },
    );
    setLaneNameDraft(activeType?.setting?.settings?.zone_name || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedType, activeType?.setting, camera._id, isRoller, savedRoller]);

  // Trim an in-progress polygon if the max-points cap is lowered below what's already placed.
  useEffect(() => {
    setPoints(prev => (prev.length > effectiveMaxPoints ? prev.slice(0, effectiveMaxPoints) : prev));
  }, [effectiveMaxPoints]);

  const cameraNvrId = camera?.nvrId?._id || camera?.nvrId || camera?.NVRId || camera?.nvr?._id || camera?.nvr;
  const cameraId = camera?._id || camera?.id || camera?.channelId;
  const url = streamUrl(camera, { configurationPreview: true });
  const snapshotUrl = mediaUrl(camera?.latestSnapshot?.path);
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  const [snapshotNoticeClosed, setSnapshotNoticeClosed] = useState(false);
  const [snapshotNoticeExpanded, setSnapshotNoticeExpanded] = useState(false);
  const [streamTimedOut, setStreamTimedOut] = useState(false);
  const showSnapshot = shouldShowSnapshot({ snapshotUrl, snapshotFailed, url, videoState, streamTimedOut });
  useEffect(() => {
    setSnapshotFailed(false);
    setSnapshotNoticeClosed(false);
    setSnapshotNoticeExpanded(false);
  }, [snapshotUrl, cameraId]);
  useEffect(() => {
    setVideoState(url ? 'loading' : 'error');
    setVideoSize({ w: 0, h: 0 });
    setStreamTimedOut(false);
  }, [url, cameraId]);
  useEffect(() => {
    if (videoState === 'ready' || !url) return;
    const timer = setTimeout(() => setStreamTimedOut(true), 15000);
    return () => clearTimeout(timer);
  }, [url, videoState, cameraId]);

  // The returned Hls instance ref was previously discarded. X-ray needs it to
  // read which HLS fragment is on screen — `(seq, offset)` for a click — and
  // capturing an already-returned value changes nothing about playback.
  const hlsRef = useHlsPlayer(videoRef, url, {
    enabled: !!url,
    onError: () => { setVideoState('error'); setStreamTimedOut(true); },
    onStarted: () => setVideoState(s => (s === 'ready' ? s : 'loading')), // retrying after a 404 â€” stay in loading, don't clear a real error into limbo
  });

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (v?.videoWidth) setVideoSize({ w: v.videoWidth, h: v.videoHeight });
  };
  const handleVideoReady = () => {
    // Preserve a drawing's native coordinates if a different-sized live feed returns.
    const v = videoRef.current;
    if (!canResumeLivePreview(showSnapshot, videoSize, v)) return;
    handleLoadedMetadata();
    setStreamTimedOut(false);
    setVideoState('ready');
  };

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (!isFullscreen) setFullscreenActionsOpen(false);
  }, [isFullscreen]);

  useEffect(() => {
    const handleFullscreenShortcut = async (event) => {
      const target = event.target;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (isTyping || event.key?.toLowerCase() !== 'f' || document.fullscreenElement) return;

      event.preventDefault();
      try {
        await stageRef.current?.requestFullscreen?.();
      } catch {
        toast.error('Fullscreen is not available for this browser.');
      }
    };

    window.addEventListener('keydown', handleFullscreenShortcut);
    return () => window.removeEventListener('keydown', handleFullscreenShortcut);
  }, []);

  useEffect(() => {
    const handleMaxPointsShortcut = (event) => {
      const target = event.target;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (isTyping || isLineCrossing || event.ctrlKey || event.metaKey || event.altKey) return;

      const isIncrease = event.key === '+' || event.code === 'NumpadAdd';
      const isDecrease = event.key === '-' || event.code === 'NumpadSubtract';
      if (!isIncrease && !isDecrease) return;

      event.preventDefault();
      if (isIncrease) {
        increaseMaxPoints();
      } else {
        decreaseMaxPoints();
      }
    };

    window.addEventListener('keydown', handleMaxPointsShortcut);
    return () => window.removeEventListener('keydown', handleMaxPointsShortcut);
  }, [isLineCrossing]);

  const handleToggleFullscreen = async (e) => {
    e.stopPropagation();
    try {
      if (document.fullscreenElement === stageRef.current) {
        await document.exitFullscreen?.();
      } else {
        await stageRef.current?.requestFullscreen?.();
      }
    } catch {
      toast.error('Fullscreen is not available for this browser.');
    }
  };

  // Every shape (polygon zones â€” including the Max/Min Area presets â€” and
  // Line Crossing) lets you grab any already-placed point and drag it to
  // reposition/resize (V1 parity: CameraStreamWithArea.jsx's corner-drag).
  // Previously this only worked for Line Crossing, so a Min/Max Area
  // rectangle (or any polygon) had no way to be resized after being placed â€”
  // Undo/Clear All only removed points, they couldn't be repositioned.
  // Kept in a ref (not state) so mousemove doesn't re-render on every pixel;
  // only the resulting point update does.
  const draggingPointIndex = useRef(null);
  const HIT_RADIUS_PX = 14; // on-screen px, independent of video resolution

  const stageEventToVideoXY = (e) => {
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: Math.round((e.clientX - rect.left) / rect.width * videoSize.w),
      y: Math.round((e.clientY - rect.top) / rect.height * videoSize.h),
    };
  };

  // A pointerup that ends a drag also fires a native click right after â€”
  // without this guard that click would immediately place a new point.
  const justDraggedRef = useRef(false);

  const handleStagePointerDown = (e) => {
    if (!videoSize.w || points.length === 0) return;
    const rect = stageRef.current.getBoundingClientRect();
    const hitRadiusVideoPx = HIT_RADIUS_PX * (videoSize.w / rect.width);
    const { x, y } = stageEventToVideoXY(e);
    const idx = points.findIndex(p => Math.hypot(p.x - x, p.y - y) <= hitRadiusVideoPx);
    if (idx !== -1) {
      draggingPointIndex.current = idx;
      // Keep receiving move/up events even if the cursor leaves the stage
      // mid-drag (fast drags can outrun the element's bounds otherwise).
      e.currentTarget.setPointerCapture?.(e.pointerId);
      e.stopPropagation();
    }
  };

  const handleStagePointerMove = (e) => {
    if (draggingPointIndex.current === null || !videoSize.w) return;
    justDraggedRef.current = true;
    const { x, y } = stageEventToVideoXY(e);
    const clampedX = Math.max(0, Math.min(videoSize.w, x));
    const clampedY = Math.max(0, Math.min(videoSize.h, y));
    const idx = draggingPointIndex.current;
    setPoints(prev => prev.map((p, i) => (i === idx ? { x: clampedX, y: clampedY } : p)));
  };

  const handleStagePointerUp = () => {
    draggingPointIndex.current = null;
  };

  const makeZoneFromPoints = (zonePoints, index = visibleZones.length) => ({
    name: isDoorAccess ? '' : isRoller ? `Person Absence Zone ${index + 1}` : `${isDoor ? 'Door' : 'Zone'} ${index + 1}`,
    ...(isHygiene ? hygieneZoneSettings({}, activeType.setting?.settings) : {}),
    ...(isPitBarricade ? pitBarricadeZoneOptions({}, activeType.setting?.settings) : {}),
    ...(isLighting ? lightingZoneSettings({}, activeType.setting?.settings) : {}),
    ...(isEmotion ? emotionZoneSettings({}, activeType.setting?.settings) : {}),
    ...(isGenderAge ? genderAgeZoneSettings({}, activeType.setting?.settings) : {}),
    ...(isMachineOps ? nextMachineOpsZone([...visibleZones, ...draftZones]) : {}),
    ...(isFireSmoke ? { fireOutsideZoneEnabled: activeType.setting?.settings?.fire_outside_zone_enabled ?? false } : {}),
    capacity: '',
    threshold: isDoor ? String(DOOR_DEFAULT_THRESHOLD_SEC) : '0',
    company: '',
    telegramChatIds: [],
    whatsappRecipientIds: [],
    telegramChatId: '',
    countMode: (isLineCrossing || isCheckInOut) ? savedDetectionMode : '',
    activityMode: isSackLoading ? 'both' : 'all',
    schedule: emptySchedule(),
    ...pointZoneDraft,
    insideReferencePoint: isLineCrossing && zonePoints[2] ? zonePoints[2] : null,
    points: isLineCrossing ? zonePoints.slice(0, 2) : zonePoints,
  });

  // â”€â”€ Check-In / Check-Out crossing line â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // Two clicks place the endpoints, a third places the inside reference point,
  // then the line commits and drawing stops.
  const handleLineClick = ({ x, y }) => {
    setLinePoints(prev => {
      if (prev.length >= 3) return prev;
      const next = [...prev, { x, y }];
      if (next.length === 3) {
        setLineZone({ points: next.slice(0, 2), insideReferencePoint: next[2] });
        setLineDrawing(false);
        return [];
      }
      return next;
    });
  };
  const handleLineUndo = () => {
    if (linePoints.length > 0) {
      setLinePoints(prev => prev.slice(0, -1));
      return;
    }
    setLinePoints(lineZone.points);
    setLineZone({ points: [], insideReferencePoint: null });
  };
  const startLineDrawing = () => {
    setDrawing(false);
    presetAreaRef.current = false;
    setLinePoints([]);
    setLineDrawing(d => !d);
  };

  const handleStageClick = (e) => {
    if (justDraggedRef.current) { justDraggedRef.current = false; return; }
    if (!videoSize.w) return;

    const { x, y } = stageEventToVideoXY(e);

    if (lineDrawing) {
      handleLineClick({ x, y });
      return;
    }
    if (!drawing) return;

    if (presetAreaRef.current) {
      presetAreaRef.current = false;
      setPoints([{ x, y }]);
      return;
    }

    // Reaching the point cap completes the draft only. It should not move into
    // the saved-zone state or right-side Zone Settings until Save Area is used.
    if (points.length >= effectiveMaxPoints) return;

    const next = [...points, { x, y }];
    setPoints(next);

    if (!isLineCrossing && next.length >= effectiveMaxPoints) {
      setDraftZones(prev => [...prev, makeZoneFromPoints(next, visibleZones.length + prev.length)]);
      setPointZoneDraft(null);
      setPoints([]);
    }
  };

  const handleUndo = () => {
    if (!activeType || saving) return;
    if (lineDrawing || (!points.length && !draftZones.length && !visibleZones.length && hasLineContent)) {
      handleLineUndo();
      setLineDrawing(true);
      return;
    }
    presetAreaRef.current = false;
    const next = undoAreaDrawing({
      zones: visibleZones, draftZones, points, pointZone: pointZoneDraft, isLineCrossing,
    });
    if (next.zones !== visibleZones) setCanvasZones(next.zones);
    setDraftZones(next.draftZones);
    setPoints(next.points);
    setPointZoneDraft(next.pointZone);
    setDrawing(true);
    setLineDrawing(false);
  };
  const handleClear = () => {
    presetAreaRef.current = false;
    setPoints([]);
  };

  // For anonymous tracking, clearing the saved zones also stops detection.
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const hasLineContent = linePoints.length > 0 || lineZone.points.length > 0;

  const handleClearAllClick = () => {
    if (!hasDrawableContent || saving) return;
    setShowClearConfirm(true);
  };

  const clearCanvas = () => {
    setCanvasZones([]);
    setPointZoneDraft(null);
    setDraftZones([]);
    setPoints([]);
    setActiveZoneIndex(null);
    presetAreaRef.current = false;
    setDrawing(false);
    setLineDrawing(false);
    setLinePoints([]);
    setLineZone({ points: [], insideReferencePoint: null });
    setShowClearConfirm(false);
  };

  const handleConfirmClearAll = async () => {
    if (saving || !canSaveZones) return;
    if (activeType?.settingType !== ANONYMOUS_TRACKING || !activeType.settingId || !zones.length) {
      clearCanvas();
      toast.success('Drawing cleared. Saved settings are unchanged until you save.');
      return;
    }
    setSaving(true);
    try {
      await removeLastTrackingZones();
      setZones([]);
      clearCanvas();
      toast.success('Saved zones cleared. Draw and save a new zone to enable tracking.');
    } catch (error) {
      toast.error(error?.response?.data?.body?.message || 'Could not clear saved tracking zones.');
    } finally {
      await onSaved?.();
      setSaving(false);
    }
  };

  // Quick-start rectangle presets (V1 parity) â€” full-frame / a small fixed
  // box â€” the user then drags points to adjust; these aren't size limits.
  const handleMaxArea = () => {
    if (!videoSize.w) return;
    const { w, h } = videoSize;
    presetAreaRef.current = true;
    setPoints([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]);
    setDrawing(false);
    setLineDrawing(false);
  };
  const handleMinArea = () => {
    if (!videoSize.w) return;
    presetAreaRef.current = true;
    setPoints([{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }]);
    setDrawing(false);
    setLineDrawing(false);
  };

  const hasDrawableContent = points.length > 0 || draftZones.length > 0 || visibleZones.length > 0 || hasLineContent;
  const canUseAreaPreset = !!activeType && !!videoSize.w && !isLineCrossing;
  const canUseDrawing = !!activeType;
  const canUseUndo = !!activeType && !saving && hasDrawableContent;
  const canUseClearAll = canUseUndo;
  const canSaveDrawing = canSaveZones && !!activeType && !saving
    && ((isRoller && canvasZones !== null)
      || visibleZones.length > 0 || draftZones.length > 0 || points.length >= minPointsToSave);
  const hasUnsavedDrawing = canvasZones !== null || points.length > 0 || draftZones.length > 0
    || (hasAuxiliaryLine && JSON.stringify(lineZone) !== JSON.stringify(lineFor(activeType?.setting)))
    || linePoints.length > 0;

  const discardDrawingChanges = () => {
    setCanvasZones(null);
    setPointZoneDraft(null);
    setDraftZones([]);
    setPoints([]);
    presetAreaRef.current = false;
    setDrawing(false);
    setLineDrawing(false);
    setLinePoints([]);
    setLineZone(hasAuxiliaryLine ? lineFor(activeType?.setting) : { points: [], insideReferencePoint: null });
  };

  const runFullscreenAction = (event, action) => {
    event.stopPropagation();
    action();
  };

  const handleUpdateZoneField = (index, field, value) => {
    setZones(prev => prev.map((z, i) => {
      if (i !== index) return z;
      if (field === 'telegramChatIds') {
        const selectedChatIds = Array.isArray(value)
          ? [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))]
          : [];
        return {
          ...z,
          telegramChatIds: selectedChatIds,
          telegramChatId: selectedChatIds[0] || '',
          schedule: selectedChatIds.length ? z.schedule : emptySchedule(),
        };
      }
      if (field === 'telegramChatId' && !String(value || '').trim()) {
        return { ...z, telegramChatId: value, telegramChatIds: [], schedule: emptySchedule() };
      }
      return { ...z, [field]: value };
    }));
    setZoneFieldErrors(prev => ({ ...prev, [`zone-${index}-${field}`]: '' }));
  };

  const validateZoneRequiredFields = (zone, index) => {
    const nextErrors = {};
    if (isEmotion) {
      const error = emotionAlertGroupsError(zone?.emotion_alert_groups);
      if (error) nextErrors[`zone-${index}-emotion_alert_groups`] = error;
    }
    const fields = extraFieldsFor(activeType?.settingType);
    if (isHygiene) {
      for (const [field, message] of Object.entries(hygieneZoneErrors(zone))) {
        nextErrors[`zone-${index}-${field}`] = message;
      }
    }
    if (isPitBarricade) {
      for (const [field, message] of Object.entries(pitBarricadeZoneErrors(zone))) nextErrors[`zone-${index}-${field}`] = message;
    }
    if (isLighting) {
      for (const [field, message] of Object.entries(lightingZoneErrors(zone))) nextErrors[`zone-${index}-${field}`] = message;
    }
    const nameLabel = isDoor || isDoorAccess ? 'Door Name' : activeType?.settingType === 'lineCrossingSettings' ? 'Line Name' : 'Zone Name';
    const selectedTelegramChatIds = Array.isArray(zone?.telegramChatIds)
      ? zone.telegramChatIds.map((chatId) => String(chatId || '').trim()).filter(Boolean)
      : (String(zone?.telegramChatId || '').trim() ? [String(zone.telegramChatId).trim()] : []);
    const hasTelegramChannel = selectedTelegramChatIds.length > 0;
    const hasSchedule =
      Boolean(formatTime(zone?.schedule?.from)) && Boolean(formatTime(zone?.schedule?.to));
    if (!String(zone?.name || '').trim()) nextErrors[`zone-${index}-name`] = `${nameLabel} is required.`;
    if (isDoorAccess && !zone?.allowedPersonIds?.length) nextErrors[`zone-${index}-allowedPersonIds`] = 'Select at least one authorized user.';
    if (isCashMovement && !Object.hasOwn(CASH_ZONE_ROLE_LABELS, zone?.zone_role)) nextErrors[`zone-${index}-role`] = 'Select a zone role.';
    if (isSteelStack) {
      const error = stackLimitError(zone?.stackLimit);
      if (error) nextErrors[`zone-${index}-stackLimit`] = error;
    }
    if (fields.includes('capacity') && String(zone?.capacity ?? '').trim() === '') nextErrors[`zone-${index}-capacity`] = 'Capacity is required.';
    if (fields.includes('threshold') && String(zone?.threshold ?? '').trim() === '') nextErrors[`zone-${index}-threshold`] = 'Threshold is required.';
    else if (isDoor && (!Number.isInteger(Number(zone?.threshold)) || Number(zone?.threshold) < DOOR_MIN_THRESHOLD_SEC || Number(zone?.threshold) % 60 !== 0)) nextErrors[`zone-${index}-threshold`] = 'Enter a whole number of minutes, at least 1.';
    if (fields.includes('company') && String(zone?.company ?? '').trim() === '') nextErrors[`zone-${index}-company`] = 'Company is required.';
    if (hasSchedule && !hasTelegramChannel) {
      nextErrors[`zone-${index}-telegramChatId`] = 'Please select at least one Telegram channel when a schedule is configured.';
    }
    if (hasTelegramChannel && !hasSchedule) {
      nextErrors[`zone-${index}-schedule`] = 'Please select a schedule when a Telegram channel is selected.';
    }
    return nextErrors;
  };

  const persistZones = async ({ detectionName, priority, nextZones, lineOverride, laneName, doorAlertMode, doorNotification, lighting, specialSettings, settingMode, tracking }) => {
    const savedTheft = activeType.setting?.settings?.theftByCamera?.[camera._id] ?? activeType.setting?.settings;
    const trackingSettings = tracking?.enabled ? {
      theftByCamera: {
        [camera._id]: {
          theft_role: tracking.role,
          severity: savedTheft?.severity ?? 'high',
          trigger_notification: savedTheft?.trigger_notification ?? true,
        },
      },
    } : {};
    if (!canSaveZones) throw new Error('Saving zones is unavailable for this detection.');
    if (isRoller) {
      const polygons = nextZones.map(zone => zone.points.map(({ x, y }) => [x, y]));
      if (onSaveRollerZones) return onSaveRollerZones(polygons);
      if (!savedRoller || !activeType.settingId) throw new Error('Save Roller settings before saving zones.');
      await updateZoneDetectionSetting(activeType.settingId, { settings: { zones: polygons } });
      return;
    }
    const saveSteelStack = settingMode === undefined ? isSteelStack : settingMode === STEEL_STACK_STOCK_SETTING_MODE;
    if (saveSteelStack) {
      for (const [index, zone] of nextZones.entries()) {
        const error = stackLimitError(zone.stackLimit);
        if (error) throw new Error(`Zone ${index + 1}: ${error}`);
      }
    }
    const doorSettings = isDoor
      ? {
          door_alert_mode: doorAlertMode || activeType.setting?.settings?.door_alert_mode || 'open',
          trigger_notification: doorNotification ?? activeType.setting?.settings?.trigger_notification ?? true,
        }
      : null;
    if (isPitBarricade && nextZones.some(zone => Object.keys(pitBarricadeZoneErrors(zone)).length)) {
      throw new Error('Check the interval and confidence for each pit zone.');
    }
    if (isLighting && nextZones.some(zone => Object.keys(lightingZoneErrors(zone)).length)) throw new Error('Please check lighting settings for each zone before saving.');
    if (isMachineOps) nextZones = machineOpsSharedZones(nextZones);
    const machineSettings = isMachineOps ? {
      machines: machineOpsMachines(nextZones, videoSize.w, videoSize.h),
      ...(savedRoller ? { machine_type: null, machine_name: null, trigger_notification: true } : {}),
    } : {};
    const machineIdsByZone = isMachineOps ? Object.fromEntries(groupMachineOpsZones(nextZones).flatMap(group =>
      group.entries.map(({ index }) => [index, machineOpsId(group.name)]))) : {};
    const polygons = nextZones.map(z => z.points.map(p => [p.x, p.y]));
    const fields = extraFieldsFor(activeType.settingType);
    const usesLineMode = activeType.settingType === 'lineCrossingSettings' || isCheckInOut;
    const toApiMode = (mode) => ((mode || 'entry') === 'both' ? 'all' : (mode || 'entry'));
    const lineInsideReferencePoint = activeType.settingType === 'lineCrossingSettings' && nextZones[0]?.insideReferencePoint
      ? [Number(nextZones[0].insideReferencePoint.x), Number(nextZones[0].insideReferencePoint.y)]
      : null;
    const lineCountMode = usesLineMode ? toApiMode(nextZones[0]?.countMode) : null;
    // Check-In / Check-Out: the polygon zones above are saved as usual; a single
    // crossing line + inside reference point ride alongside in their own keys.
    const line = lineOverride || lineZone;
    const auxiliaryLineExtras = hasAuxiliaryLine
      ? {
          line_coordinates: (line.points || []).slice(0, 2).map(p => [p.x, p.y]),
          ...(line.insideReferencePoint
            ? { inside_reference_point: [
                Number(line.insideReferencePoint.x),
                Number(line.insideReferencePoint.y),
              ] }
            : {}),
          ...(isCheckInOut
            ? {
                camType: ['checkin', 'checkout'],
                zone_name: laneName || activeType.setting?.settings?.zone_name || detectionName || undefined,
              }
            : {}),
        }
      : null;
    const zoneConfigs = nextZones.map((z, index) => ({
      telegramChatIds: Array.isArray(z.telegramChatIds)
        ? z.telegramChatIds.map(chatId => String(chatId || '').trim()).filter(Boolean)
        : (String(z.telegramChatId || '').trim() ? [String(z.telegramChatId).trim()] : []),
      ...(Array.isArray(z.whatsappRecipientIds) ? { whatsappRecipientIds: z.whatsappRecipientIds } : {}),
      name: z.name.trim(),
      ...(isDoorAccess ? { allowedPersonIds: z.allowedPersonIds } : {}),
      ...(isPpe && z.required_items?.length ? { required_items: z.required_items } : {}),
      ...(isPpe && z.required_alternatives !== undefined ? { required_alternatives: z.required_alternatives.filter(Boolean) } : {}),
      ...(activeType.settingType === 'personPostureDetectionSettings' ? (() => {
        const triggerOn = z.trigger_on || activeType.setting?.settings?.trigger_on || 'both';
        return { trigger_on: triggerOn, seat_targets: triggerOn === 'standing' ? [] : z.seat_targets || [] };
      })() : {}),
      ...(isHygiene ? hygieneZonePayload(z) : {}),
      ...(isPitBarricade ? pitBarricadeZoneOptions(z) : {}),
      ...(isLighting ? lightingZonePayload(z) : {}),
      ...(isEmotion ? emotionZoneSettings(z) : {}),
      ...(isGenderAge ? genderAgeZoneSettings(z) : {}),
      ...(isCashMovement ? { zone_role: z.zone_role } : {}),
      ...(isMachineOps ? { machine_id: machineIdsByZone[index], zone_role: z.zone_role } : {}),
      ...(isFireSmoke ? { fire_outside_zone_enabled: z.fireOutsideZoneEnabled ?? activeType.setting?.settings?.fire_outside_zone_enabled ?? false } : {}),
      telegramChatId: isCheckInOut
        ? (Array.isArray(z.telegramChatIds) ? z.telegramChatIds[0] || null : z.telegramChatId || null)
        : z.telegramChatId || undefined,
      ...(usesLineMode ? { count_mode: toApiMode(z.countMode) } : {}),
      ...(saveSteelStack ? { stack_limit: Number(z.stackLimit) } : {}),
      ...(isStockCounting && !saveSteelStack ? { activity_mode: isSackLoading ? (['loading', 'unloading'].includes(z.activityMode) ? z.activityMode : 'both') : z.activityMode || 'all' } : {}),
      ...(fields.includes('capacity') ? { capacity: z.capacity === '' ? undefined : Number(z.capacity) } : {}),
      ...(fields.includes('threshold') ? { threshold_sec: z.threshold === '' ? undefined : Number(z.threshold) } : {}),
      ...(fields.includes('company') && String(z.company ?? '').trim() !== '' ? { company: z.company } : {}),
      // startTime/endTime added only when fully selected in the schedule picker.
      ...buildScheduleFields(z.schedule),
    }));
    const savedDetectionName = isAttendanceDetection ? ATTENDANCE_DETECTION_NAME : detectionName;
    const savedSettingType = isAttendanceDetection ? ATTENDANCE_DETECTION_SETTING_TYPE : activeType.settingType;
    const stockModeSettings = isStockCounting && !isSackLoading
      ? settingMode ? { settingMode }
        : settingMode === '' && activeType.setting?.settings?.settingMode ? { settingMode: null } : {}
      : {};
    if (activeType.settingId) {
      const setting = activeType.setting;
      const storedSettings = { ...(setting.settings || {}) };
      if (isStockCounting) {
        delete storedSettings.mode;
        delete storedSettings.line_coordinates;
        delete storedSettings.inside_reference_point;
      }
      const fallbackTelegramChatId =
        nextZones.find(zone => Array.isArray(zone?.telegramChatIds) && zone.telegramChatIds.length)?.telegramChatIds?.[0] ||
        nextZones.find(zone => String(zone?.telegramChatId || '').trim())?.telegramChatId ||
        defaultTelegramChatId ||
        setting?.settings?.telegramChatId ||
        undefined;
      const fallbackTelegramChatIds = [
        ...new Set(
          nextZones.flatMap((zone) =>
            Array.isArray(zone?.telegramChatIds)
              ? zone.telegramChatIds.map((chatId) => String(chatId || '').trim()).filter(Boolean)
              : (String(zone?.telegramChatId || '').trim() ? [String(zone.telegramChatId).trim()] : []),
          ),
        ),
      ];
      await updateZoneDetectionSetting(activeType.settingId, {
        name: savedDetectionName ?? setting.name,
        settingType: savedSettingType,
        ...(savedSettingType !== ANONYMOUS_TRACKING && savedSettingType !== PERSON_INTELLIGENCE && {
          NVRId: cameraNvrId,
          enabled: setting.enabled,
          channelId: [camera._id],
        }),
        settings: {
          ...storedSettings,
          levelOfImportance: priority ?? setting.settings?.levelOfImportance,
          referencePoints: { ...setting.settings?.referencePoints, [camera._id]: polygons },
          zone_configs: zoneConfigs,
          ...(specialSettings || {}),
          ...machineSettings,
          ...stockModeSettings,
          telegramChatIds: fallbackTelegramChatIds,
          telegramChatId: isCheckInOut ? fallbackTelegramChatIds[0] || null : fallbackTelegramChatId,
          ...(lineInsideReferencePoint ? { inside_reference_point: lineInsideReferencePoint } : {}),
          ...(lineCountMode ? { count_mode: lineCountMode } : {}),
          ...(auxiliaryLineExtras || {}),
          ...(isStockCounting ? { trigger_notification: setting.settings?.trigger_notification ?? true } : {}),
          ...(doorSettings || {}),
          ...trackingSettings,
          videoResolution: [videoSize.w, videoSize.h],
        },
      });
    } else {
      const fallbackTelegramChatId =
        nextZones.find(zone => Array.isArray(zone?.telegramChatIds) && zone.telegramChatIds.length)?.telegramChatIds?.[0] ||
        nextZones.find(zone => String(zone?.telegramChatId || '').trim())?.telegramChatId ||
        defaultTelegramChatId ||
        undefined;
      const fallbackTelegramChatIds = [
        ...new Set(
          nextZones.flatMap((zone) =>
            Array.isArray(zone?.telegramChatIds)
              ? zone.telegramChatIds.map((chatId) => String(chatId || '').trim()).filter(Boolean)
              : (String(zone?.telegramChatId || '').trim() ? [String(zone.telegramChatId).trim()] : []),
          ),
        ),
      ];
      const result = await createZoneDetectionSetting({
        name: savedDetectionName,
        settingType: savedSettingType,
        NVRId: cameraNvrId,
        channelId: [camera._id],
        enabled: true,
        settings: {
          levelOfImportance: priority,
          referencePoints: { [camera._id]: polygons },
          zone_configs: zoneConfigs,
          ...(specialSettings || {}),
          ...machineSettings,
          ...stockModeSettings,
          telegramChatIds: fallbackTelegramChatIds,
          telegramChatId: isCheckInOut ? fallbackTelegramChatIds[0] || null : fallbackTelegramChatId,
          ...(lineInsideReferencePoint ? { inside_reference_point: lineInsideReferencePoint } : {}),
          ...(lineCountMode ? { count_mode: lineCountMode } : {}),
          ...(auxiliaryLineExtras || {}),
          ...(isStockCounting ? { trigger_notification: true } : {}),
          ...(doorSettings || {}),
          ...trackingSettings,
          videoResolution: [videoSize.w, videoSize.h],
        },
        alerts: [],
      });
      if (savedSettingType === ANONYMOUS_TRACKING || savedSettingType === PERSON_INTELLIGENCE || isDoorAccess) {
        const linked = result?.savedDetectionSettings?.saved?.find(entry => String(entry.channelId) === String(camera._id));
        if (!linked?.detection?._id) throw new Error('Could not link the detection area to this camera.');
        return linked.detection;
      }
    }
  };

  // V1 always collects Detection Name / Priority in a modal before saving,
  // for both create and update â€” never a silent save. The zone(s) about to be
  // saved (including the in-progress polygon currently on the canvas) are
  // captured here too, so the modal can collect Capacity/Threshold for types
  // that need them right away, instead of requiring a second trip through the
  // Zone Settings panel after the zone already exists.
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [pendingZones, setPendingZones] = useState([]);
  const [trackingSave, setTrackingSave] = useState(null);

  const effectiveLine = linePoints.length >= 3
    ? { points: linePoints.slice(0, 2), insideReferencePoint: linePoints[2] }
    : lineZone;
  const hasLine = effectiveLine.points.length >= 2 && !!effectiveLine.insideReferencePoint;

  const zonesToSave = () => points.length >= minPointsToSave
    ? [...visibleZones, ...draftZones, makeZoneFromPoints(points, visibleZones.length + draftZones.length)]
    : [...visibleZones, ...draftZones];

  const toggleAreaDrawing = () => {
    setLineDrawing(false);
    if (isRoller && drawing && points.length) {
      if (points.length < minPointsToSave) {
        toast.error('Place at least three points to finish this zone.');
        return;
      }
      setDraftZones([...draftZones, makeZoneFromPoints(points, visibleZones.length + draftZones.length)]);
      setPoints([]);
      setPointZoneDraft(null);
    }
    setDrawing(!drawing);
  };

  const handleOpenSaveModal = () => {
    if (!activeType) return;
    // The in-progress polygon on the canvas is folded straight into the save,
    // so drawing once and hitting Save works without a separate commit step.
    if (!canSaveDrawing) return;
    if (points.length > 0 && points.length < minPointsToSave) {
      toast.error('Complete the current drawing before saving, or discard the drawing changes.');
      return;
    }
    if (hasAuxiliaryLine && !hasLine) {
      toast.error('Draw the crossing line and its inside reference point before saving.');
      return;
    }
    const nextZones = zonesToSave();
    if (isDoorAccess && nextZones.length !== 1) {
      toast.error('Door Access requires one zone in front of the door.');
      return;
    }
    if (activeType.settingType === ANONYMOUS_TRACKING) {
      const stored = activeType.setting?.settings;
      const savedRole = stored?.theftByCamera?.[camera._id]?.theft_role ?? stored?.theft_role;
      const hasTheftRole = savedRole === 'billing' || savedRole === 'store';
      const draft = {
        enabled: hasTheftRole && camera.detections?.[ANONYMOUS_TRACKING]?.enabled === true,
        role: hasTheftRole ? savedRole : 'store',
        zones: nextZones,
      };
      if (document.fullscreenElement === stageRef.current && document.fullscreenElement) {
        void document.exitFullscreen().then(() => setTrackingSave(draft)).catch(() => {
          toast.error('Exit fullscreen to confirm the tracking area.');
        });
      } else {
        setTrackingSave(draft);
      }
      return;
    }
    if (isRoller) {
      void handleSubmitSave({
        detectionName: activeType.setting?.name || activeType.label,
        priority: 'moderate',
        zones: nextZones,
      });
      return;
    }
    setPendingZones(
      isCheckInOut
        ? nextZones.map(zone => ({ ...zone, countMode: savedDetectionMode }))
        : nextZones,
    );
    if (isDoorAccess && document.fullscreenElement) {
      void document.exitFullscreen().then(() => setShowSaveModal(true)).catch(() => {
        toast.error('Exit fullscreen to configure Door Access.');
      });
    } else {
      setShowSaveModal(true);
    }
  };

  const handleSubmitSave = async ({ detectionName, priority, zones: editedZones, laneName, doorAlertMode, doorNotification, lighting, specialSettings, settingMode, tracking }) => {
    setSaving(true);
    try {
      const saved = await persistZones({ detectionName, priority, nextZones: editedZones, lineOverride: effectiveLine, laneName, doorAlertMode, doorNotification, lighting, specialSettings, settingMode, tracking });
      if (saved === false) return;
      if (isDoor) {
        setDoorAlertModeDraft(doorAlertMode);
        setDoorSeverityDraft(priority);
        setDoorNotificationDraft(doorNotification);
      }
      setZones(editedZones);
      setCanvasZones(null);
      setPointZoneDraft(null);
      setDraftZones([]);
      setPoints([]);
      if (isCheckInOut) setLaneNameDraft(laneName || '');
      if (linePoints.length >= 3) {
        setLineZone(effectiveLine);
        setLinePoints([]);
      }
      setLineDrawing(false);
      presetAreaRef.current = false;
      setDrawing(false);
      setShowSaveModal(false);
      if (!isRoller || !onSaveRollerZones) {
        if (tracking && Boolean(camera.detections?.[ANONYMOUS_TRACKING]?.enabled) !== tracking.enabled) {
          try {
            await toggleChannelDetection({ channelId: camera._id, detectionType: ANONYMOUS_TRACKING, enable: tracking.enabled });
          } catch (error) {
            const body = error?.response?.data?.body;
            const reason = [body?.message, typeof body?.error === 'string' ? body.error : null].filter(Boolean).join('. ');
            toast.error(`Area saved, but tracking could not be switched ${tracking.enabled ? 'on' : 'off'}. ${reason || error.message}`);
            await onSaved?.();
            return;
          }
        }
        setTrackingSave(null);
        toast.success(activeType.settingId ? 'Detection settings updated successfully.' : 'Detection area created and saved.');
        await onSaved?.();
      }
    } catch (err) {
      const body = err?.response?.data?.body;
      toast.error(typeof body?.error === 'string' ? body.error : body?.message || err.message || 'Failed to save zone.');
    } finally {
      setSaving(false);
    }
  };

  // Rename/delete a single already-saved zone â€” a full save through the same
  // update path (V1's ZoneSettingsPanel does the same: it's a full PUT with
  // that one zone's entry filtered out or edited, not a separate endpoint).
  const [savingZoneIndex, setSavingZoneIndex] = useState(null);
  const [zoneFieldErrors, setZoneFieldErrors] = useState({});

  const handleSaveZoneName = async (index) => {
    if (!activeType?.settingId) return;
    const requiredErrors = validateZoneRequiredFields(zones[index], index);
    if (Object.keys(requiredErrors).length) {
      setZoneFieldErrors(prev => ({ ...prev, ...requiredErrors }));
      if (isDoor) toast.error(Object.values(requiredErrors)[0]);
      return;
    }
    const err = scheduleError(zones[index]?.schedule);
    if (err) { toast.error(err); return; }
    setSavingZoneIndex(index);
    try {
      await persistZones({
        nextZones: zones,
        lineOverride: effectiveLine,
        ...(isDoor ? { priority: doorSeverityDraft, doorAlertMode: doorAlertModeDraft, doorNotification: doorNotificationDraft } : {}),
      });
      toast.success('Zone updated.');
      onSaved?.();
    } catch (err) {
      const body = err?.response?.data?.body;
      toast.error(typeof body?.error === 'string' ? body.error : body?.message || err.message || 'Failed to update zone.');
    } finally {
      setSavingZoneIndex(null);
    }
  };

  // Check-In / Check-Out's Line Name + Mode are edited together in the Zone
  // Settings panel behind one Save button — typing/selecting only updates
  // local drafts; nothing persists until Save is clicked.
  const [savingMode, setSavingMode] = useState(false);
  const [modeDraft, setModeDraft] = useState('entry');
  const [laneNameError, setLaneNameError] = useState('');

  useEffect(() => {
    setModeDraft(savedDetectionMode);
  }, [savedDetectionMode]);

  const handleLaneNameDraftChange = (value) => {
    setLaneNameDraft(value);
    if (value.trim()) setLaneNameError('');
  };

  const handleSaveCheckInOutHeader = async () => {
    const trimmed = laneNameDraft.trim();
    if (!trimmed) {
      setLaneNameError('Line Name is required.');
      return;
    }
    const nextZones = zones.map(z => ({ ...z, countMode: modeDraft }));
    const requiredErrors = Object.assign({}, ...nextZones.map(validateZoneRequiredFields));
    if (Object.keys(requiredErrors).length) {
      setZoneFieldErrors(prev => ({ ...prev, ...requiredErrors }));
      return;
    }
    for (const zone of nextZones) {
      const err = scheduleError(zone.schedule);
      if (err) { toast.error(err); return; }
    }
    setZones(nextZones);
    if (!activeType?.settingId) return;
    setSavingMode(true);
    try {
      await persistZones({ nextZones, lineOverride: effectiveLine, laneName: trimmed });
      toast.success('Line settings updated.');
      onSaved?.();
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || 'Failed to update line settings.');
    } finally {
      setSavingMode(false);
    }
  };

  // Deleting a zone is destructive and can't be undone, so it goes through
  // the same confirm-modal pattern as the area reset / clear-all below
  // instead of firing straight off the trash icon click.
  const [zoneDeleteIndex, setZoneDeleteIndex] = useState(null);
  const requestDeleteZone = (index) => {
    if (!canDeleteDetection) {
      toast.error("You don't have permission to delete zones.");
      return;
    }
    setZoneDeleteIndex(index);
  };

  const removeLastTrackingZones = async () => {
    if (camera.detections?.[ANONYMOUS_TRACKING]?.enabled) {
      await toggleChannelDetection({ channelId: camera._id, detectionType: ANONYMOUS_TRACKING, enable: false });
    }
    await persistZones({ nextZones: [] });
  };

  const handleDeleteZone = async () => {
    const index = zoneDeleteIndex;
    if (index === null) return;
    const nextZones = zones.filter((_, i) => i !== index);
    if (!activeType?.settingId) {
      setZones(nextZones); // never saved â€” just drop it locally
      if (isCheckInOut && nextZones.length === 0) {
        setLineZone({ points: [], insideReferencePoint: null });
        if (isCheckInOut) setLaneNameDraft('');
      }
      setZoneDeleteIndex(null);
      return;
    }
    setSavingZoneIndex(index);
    try {
      // Check-In / Check-Out needs at least one zone to mean anything â€” deleting
      // the last one resets this camera's detection link (line included)
      // instead of leaving an orphaned line with zero zones behind it.
      if (activeType.settingType === ANONYMOUS_TRACKING && nextZones.length === 0) {
        await removeLastTrackingZones();
        setZones([]);
        clearCanvas();
        toast.success('Zone deleted. Draw and save a new zone to enable tracking.');
      } else if ((isCheckInOut || isStockCounting || isCashMovement || isDoorAccess) && nextZones.length === 0) {
        await deleteZoneDetectionSetting(activeType.settingId, camera._id);
        setZones([]);
        setLineZone({ points: [], insideReferencePoint: null });
        if (isCheckInOut) setLaneNameDraft('');
        toast.success('Detection settings reset successfully.');
      } else {
        await persistZones({ nextZones, lineOverride: effectiveLine });
        setZones(nextZones);
        toast.success('Zone deleted.');
      }
      onSaved?.();
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || 'Failed to delete zone.');
    } finally {
      setSavingZoneIndex(null);
      setZoneDeleteIndex(null);
    }
  };

  // Reset only this camera. The shared DetectionSetting remains available to
  // other linked cameras and is deleted only after its final camera is reset.
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDeleteArea = async () => {
    if (!activeType?.settingId || !canDeleteDetection) return;
    setDeleting(true);
    try {
      await deleteZoneDetectionSetting(activeType.settingId, camera._id);
      toast.success('Detection settings reset successfully.');
      setZones([]);
      setPoints([]);
      if (hasAuxiliaryLine) {
        setLineZone({ points: [], insideReferencePoint: null });
        setLinePoints([]);
      }
      setShowDeleteConfirm(false);
      onSaved?.();
    } catch (err) {
      toast.error(err?.response?.data?.body?.message || 'Failed to reset detection settings.');
    } finally {
      setDeleting(false);
    }
  };

  // â”€â”€ Alert Recipients (scoped to the selected detection type) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const recipientsApi = useApi(() => fetchAlertRecipients(isAttendanceCamera
    ? { alertType: 'email', limit: 1000, filterByStatus: 'verified' }
    : { limit: 200 }), [isAttendanceCamera]);
  const allRecipients = isAttendanceCamera
    ? (recipientsApi.data?.recipients ?? []).filter(r => r.type === 'email' && r.verified)
    : (recipientsApi.data?.recipients ?? []);
  const [pendingAlerts, setPendingAlerts] = useState(null); // null = not yet touched for this type
  const [savingAlerts, setSavingAlerts] = useState(false);

  useEffect(() => { setPendingAlerts(null); }, [selectedType, isAttendanceCamera]);

  const savedAlertIds = pendingAlerts ?? (isAttendanceCamera
    ? camera?.attendanceEmailRecipients || []
    : activeType?.setting?.alerts || []).map(recipient => String(recipient?._id || recipient));
  const alertIds = isAttendanceCamera
    ? savedAlertIds.filter(id => allRecipients.some(recipient => String(recipient._id) === id))
    : savedAlertIds;
  const selectedRecipients = allRecipients.filter(r => alertIds.includes(String(r._id)));
  const addableRecipients = allRecipients.filter(r => !alertIds.includes(String(r._id)));

  const persistAlerts = async (nextIds) => {
    if (attendanceRecipientsDisabled) return;
    if (!isAttendanceCamera && !activeType?.settingId) return;
    setPendingAlerts(nextIds);
    setSavingAlerts(true);
    try {
      if (isAttendanceCamera) {
        await updateChannel(camera._id, { attendanceEmailRecipients: nextIds });
        onSaved?.();
      } else {
        await updateDetectionAlerts(activeType.settingId, nextIds);
      }
    } catch (err) {
      if (isAttendanceCamera) {
        setPendingAlerts(null);
        toast.error(err?.response?.data?.body?.message || err.message || 'Failed to update recipients.');
      }
      // Keep the optimistic local state â€” a retry (add/remove again) will resend the full list.
    } finally {
      setSavingAlerts(false);
    }
  };

  const addRecipient = (id) => { if (id) persistAlerts([...alertIds, id]); };
  const removeRecipient = (id) => persistAlerts(alertIds.filter(x => x !== id));

  const zoneToolbar = !isZoneFreeDetection && !isBlurredCameraDetection && (
    <ZoneToolbar
      activeType={activeType}
      isLineCrossing={isLineCrossing}
      isCheckInOut={hasAuxiliaryLine}
      lineDrawing={lineDrawing}
      onDrawLine={startLineDrawing}
      drawing={drawing}
      setDrawing={isRoller ? toggleAreaDrawing : (updater) => {
        setLineDrawing(false);
        setDrawing(updater);
      }}
      finishZoneOnStop={isRoller}
      videoSize={videoSize}
      points={points}
      draftZones={draftZones}
      zones={visibleZones}
      hasLineContent={hasLineContent}
      minPointsToSave={minPointsToSave}
      saving={saving}
      allowEmptySave={isRoller && canvasZones !== null}
      canSaveChanges={canSaveZones}
      canUndo={canUseUndo}
      canClearAll={canUseClearAll}
      onMaxArea={handleMaxArea}
      onMinArea={handleMinArea}
      onUndo={handleUndo}
      onClearAll={handleClearAllClick}
      onSave={handleOpenSaveModal}
    />
  );

  return (
    <div style={{ padding: embedded ? 0 : 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!embedded && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            onClick={onBack}
            style={{
              width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: 10, background: 'var(--bg2)', border: '1px solid var(--bd)',
              color: 'var(--tx2)', cursor: 'pointer',
            }}
          >
            <ArrowLeft size={17} />
          </button>
          <span style={{
            width: 38, height: 38, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(59,130,246,.13)', color: 'var(--blue)',
          }}>
            <Video size={20} strokeWidth={1.7} />
          </span>
          <div>
            <div style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 16 }}>
              {camera.customName || camera.name}
            </div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--tx3)' }}>
              {camera.ipAddress || 'â€”'} Â· Zone Marking
            </div>
          </div>
          {canDeleteDetection && (
            <button
              onClick={() => setShowDeleteConfirm(true)}
              disabled={!activeType?.settingId}
              title={activeType?.settingId ? 'Reset all detection settings for this detection type' : 'Nothing saved yet for this detection type'}
              style={{
                marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 7,
                height: 36, padding: '0 14px', borderRadius: 9,
                background: 'var(--bg2)', border: '1px solid var(--bd)',
                fontSize: 12.5, fontWeight: 500, color: activeType?.settingId ? '#ef4444' : 'var(--tx3)',
                cursor: activeType?.settingId ? 'pointer' : 'not-allowed', opacity: activeType?.settingId ? 1 : 0.5,
              }}
            >
              <RotateCcw size={15} /> Reset Detection UI
            </button>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: embedded ? '1fr' : '1fr 320px', gap: 18, alignItems: 'start' }}>
        {/* Video + drawing tools */}
        <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 15, padding: 16 }}>
          {!isZoneFreeDetection && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Pencil size={16} color="var(--blue)" strokeWidth={1.9} />
            <span style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 14 }}>Zone Marking</span>
          </div>}

          <div style={{ display: 'grid', gridTemplateColumns: activeType?.configured ? '1fr 1fr' : '1fr', gap: 10, marginBottom: 14 }}>
            <div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.08em', color: 'var(--tx3)', marginBottom: 7 }}>
                DETECTION TYPE
              </div>
              {selectedSettingType ? (
                <div style={{
                  height: 42, display: 'flex', alignItems: 'center', padding: '0 13px',
                  borderRadius: 10, background: 'var(--bg2)', border: '1px solid var(--blue)',
                  fontSize: 12.5, color: 'var(--tx2)',
                  boxShadow: '0 0 0 3px rgba(59,130,246,.14)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {typeLabels[selectedSettingType] || activeType?.label || selectedSettingType}
                </div>
              ) : allTypes.length === 0 ? (
                <div style={{
                  height: 42, display: 'flex', alignItems: 'center', padding: '0 13px',
                  borderRadius: 10, background: 'var(--bg2)', border: '1px solid var(--bd)',
                  fontSize: 12.5, color: 'var(--tx3)',
                }}>
                  No detection types available.
                </div>
              ) : (
                <DetectionTypeDropdown types={allTypes} value={selectedType} onChange={setSelectedType} />
              )}
            </div>

            {/* Detection Name â€” read-only, populated once a zone has been saved (V1 parity). Zone names now live per-zone in the Zone Settings panel. */}
            {activeType?.configured && (
              <div>
                <div style={{ fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.08em', color: 'var(--tx3)', marginBottom: 7 }}>
                  DETECTION NAME
                </div>
                <div style={{
                  height: 42, display: 'flex', alignItems: 'center', padding: '0 13px', borderRadius: 10,
                  background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12.5, color: 'var(--tx2)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {activeType.setting?.name || 'â€”'}
                </div>
              </div>
            )}
          </div>

          {activeType && !isZoneFreeDetection && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: -6, marginBottom: 14, fontSize: 10.5, color: activeType.configured ? 'var(--ok)' : 'var(--tx3)' }}>
              {activeType.configured
                ? <><CheckCircle2 size={12} /> Already configured for this camera</>
                : 'Save a zone to configure this detection.'}
            </div>
          )}

          <div
            ref={stageRef}
            onClick={isZoneFreeDetection ? undefined : handleStageClick}
            onPointerDown={isZoneFreeDetection ? undefined : handleStagePointerDown}
            onPointerMove={isZoneFreeDetection ? undefined : handleStagePointerMove}
            onPointerUp={isZoneFreeDetection ? undefined : handleStagePointerUp}
            onPointerLeave={isZoneFreeDetection ? undefined : handleStagePointerUp}
            style={{
              position: 'relative', borderRadius: isFullscreen ? 0 : 12, overflow: 'hidden', aspectRatio: isFullscreen ? 'auto' : '16/9',
              width: isFullscreen ? '100vw' : undefined, height: isFullscreen ? '100vh' : undefined,
              background: '#0a0e15',
              cursor: isZoneFreeDetection ? 'default' : (drawing || lineDrawing) ? 'crosshair' : points.length > 0 ? 'grab' : 'default',
              border: '1px solid var(--bd)',
            }}
          >
            <video
              ref={videoRef}
              muted autoPlay playsInline
              onLoadedMetadata={() => { if (!showSnapshot) handleLoadedMetadata(); }}
              onCanPlay={handleVideoReady}
              onPlaying={handleVideoReady}
              style={{
                position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill',
                display: (url && videoState === 'ready') ? 'block' : 'none',
              }}
            />
            {showSnapshot && (
              <>
                <img
                  src={snapshotUrl}
                  alt="Last available camera frame for zone drawing"
                  onLoad={event => setVideoSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
                  onError={() => { setSnapshotFailed(true); setVideoSize({ w: 0, h: 0 }); }}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }}
                />
                {!snapshotNoticeClosed && (
                  <div
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => event.stopPropagation()}
                    style={{ position: 'absolute', bottom: 10, left: 10, maxWidth: 'calc(100% - 20px)', zIndex: 3, padding: '7px 9px', borderRadius: 8, background: 'rgba(15,23,42,.4)', backdropFilter: 'blur(3px)', color: '#fff', fontSize: 12, border: '1px solid rgba(255,255,255,.2)' }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>Live stream unavailable. Configure zones using this snapshot.</span>
                      <button type="button" aria-label={snapshotNoticeExpanded ? 'Collapse snapshot details' : 'Expand snapshot details'}
                        aria-expanded={snapshotNoticeExpanded} onClick={() => setSnapshotNoticeExpanded(previous => !previous)}
                        style={{ flexShrink: 0, display: 'flex', padding: 3, background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }}>
                        <ChevronDown size={15} style={{ transform: snapshotNoticeExpanded ? 'rotate(180deg)' : undefined }} />
                      </button>
                      <button type="button" aria-label="Close snapshot notice" onClick={() => setSnapshotNoticeClosed(true)}
                        style={{ flexShrink: 0, display: 'flex', padding: 3, background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }}>
                        <X size={15} />
                      </button>
                    </div>
                    {snapshotNoticeExpanded && <div style={{ marginTop: 6, fontSize: 11, lineHeight: 1.5 }}>
                      This is a saved image, not a live view. You can draw and save detection zones on it.
                      <div>{camera.latestSnapshot.source === 'playback'
                        ? `Playback frame ${camera.latestSnapshot.recordingTimeEstimated ? 'near' : 'at'} ${shortDateTime(camera.latestSnapshot.recordedAt)} ? Saved ${shortDateTime(camera.latestSnapshot.capturedAt)}`
                        : `Snapshot captured at ${shortDateTime(camera.latestSnapshot.capturedAt)}`}</div>
                    </div>}
                  </div>
                )}
              </>
            )}

            {/* Buffering overlay â€” shown while the stream connects, instead of a blank box.
                Same look as PlaybackTimeline.jsx's buffering state (Wifi icon + blink). */}
            {url && videoState === 'loading' && !showSnapshot && !streamTimedOut && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.82)', zIndex: 2 }}>
                <BufferingIndicator />
              </div>
            )}

            {(!url || videoState === 'error' || streamTimedOut) && !showSnapshot && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,.35)', fontSize: 12, fontFamily: 'var(--mono)' }}>
                {snapshotFailed
                  ? 'Stream unavailable. Saved snapshot could not be loaded.'
                  : !snapshotUrl
                    ? 'Stream unavailable. No saved snapshot yet.'
                    : 'Stream unavailable'}
              </div>
            )}

            {/* Points cap + fullscreen pill ? top-right, matching V1. Line
                Crossing is always exactly 2 points, so the +/- stepper (which
                adjusts a polygon's point cap) doesn't apply and is hidden. */}
            <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', alignItems: 'center', gap: 6, zIndex: 3 }}>
              {!isZoneFreeDetection && !isLineCrossing && !isBlurredCameraDetection && (
                <>
                  <button
                    onClick={(e) => { e.stopPropagation(); decreaseMaxPoints(); }}
                    title="Decrease max points (-)"
                    style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(0,0,0,.6)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Minus size={13} />
                  </button>
                  <span style={{ padding: '4px 9px', background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 11, fontFamily: 'var(--mono)', borderRadius: 6 }}>
                    {maxPoints}
                  </span>
                  <button
                    onClick={(e) => { e.stopPropagation(); increaseMaxPoints(); }}
                    title="Increase max points (+)"
                    style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(0,0,0,.6)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Plus size={13} />
                  </button>
                </>
              )}
              <button
                onClick={handleToggleFullscreen}
                title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen (F)'}
                style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(0,0,0,.6)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>

            {/* Zone overlay â€” points are native video pixels, scaled into a 1000x1000 box.
                Committed zones render in amber (matching V1's saved-zone labels); the in-progress
                shape renders in blue so it's visually distinct while drawing. Line Crossing draws
                an open line (polyline, no fill) instead of a closed filled polygon â€” it's a
                crossing line, not an area. */}
            {isFullscreen && !isZoneFreeDetection && !isBlurredCameraDetection && (
              <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', right: 16, bottom: 16, zIndex: 8 }}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFullscreenActionsOpen(open => !open);
                  }}
                  title="Drawing actions"
                  aria-label="Drawing actions"
                  aria-expanded={fullscreenActionsOpen}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,.18)',
                    background: 'rgba(5,8,13,.72)',
                    color: '#fff',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 12px 34px rgba(0,0,0,.35)',
                    backdropFilter: 'blur(8px)',
                  }}
                >
                  <MoreVertical size={18} />
                </button>

                {fullscreenActionsOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      right: 0,
                      bottom: 44,
                      width: 178,
                      padding: 6,
                      borderRadius: 10,
                      border: '1px solid rgba(255,255,255,.16)',
                      background: 'rgba(5,8,13,.9)',
                      boxShadow: '0 18px 48px rgba(0,0,0,.45)',
                      backdropFilter: 'blur(10px)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    {[
                      // Check-In/Check-Out keeps the polygon tools for its gate
                      // zones and adds the crossing-line sub-tool, same as the
                      // docked toolbar (ZoneToolbar's drawLineButton).
                      ...(hasAuxiliaryLine
                        ? [{
                            label: lineDrawing ? 'Stop Line' : 'Draw Line',
                            icon: Pencil,
                            disabled: !canUseDrawing,
                            onClick: startLineDrawing,
                          }]
                        : []),
                      { label: 'Max Area', icon: Maximize2, disabled: !canUseAreaPreset, onClick: handleMaxArea },
                      { label: 'Min Area', icon: Minimize2, disabled: !canUseAreaPreset, onClick: handleMinArea },
                      {
                        label: drawing ? (isRoller ? 'Finish Zone' : 'Stop Drawing') : 'Start Drawing',
                        icon: Pencil,
                        disabled: !canUseDrawing,
                        onClick: isRoller ? toggleAreaDrawing : () => setDrawing(d => !d),
                      },
                      { label: 'Undo', icon: Undo2, disabled: !canUseUndo, onClick: handleUndo },
                      { label: 'Clear All', icon: Trash2, disabled: !canUseClearAll, onClick: handleConfirmClearAll },
                      { label: isLineCrossing ? 'Save Line' : 'Save Area', icon: Save, disabled: !canSaveDrawing, onClick: handleOpenSaveModal },
                      { label: 'Discard Changes', icon: RotateCcw, disabled: !hasUnsavedDrawing || saving, onClick: discardDrawingChanges },
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          disabled={item.disabled}
                          onClick={(event) => {
                            if (item.disabled) return;
                            runFullscreenAction(event, item.onClick);
                          }}
                          style={{
                            height: 34,
                            width: '100%',
                            border: 0,
                            borderRadius: 7,
                            padding: '0 9px',
                            background: item.disabled ? 'transparent' : 'rgba(255,255,255,.06)',
                            color: item.disabled ? 'rgba(255,255,255,.34)' : '#fff',
                            cursor: item.disabled ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: 12,
                            fontWeight: 600,
                            textAlign: 'left',
                          }}
                        >
                          <Icon size={14} />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {!isZoneFreeDetection && <>
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
            >
              {videoSize.w > 0 && visibleZones.map((z, zi) => (
                <g key={zi} opacity={1}>
                  {z.points.length > 1 && (
                    isLineCrossing ? (
                      <polyline
                        points={polygonPointsAttr(z.points.slice(0, 2), videoSize.w, videoSize.h, 1000, 1000)}
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    ) : (
                      <polygon
                        points={polygonPointsAttr(z.points, videoSize.w, videoSize.h, 1000, 1000)}
                        fill="rgba(245,158,11,.18)"
                        stroke="#f59e0b"
                        strokeWidth="3.5"
                      />
                    )
                  )}
                  {z.points.map((p, i) => (
                    <circle key={i} cx={(p.x / videoSize.w) * 1000} cy={(p.y / videoSize.h) * 1000} r="6" fill="#f59e0b" stroke="#fff" strokeWidth="2" />
                  ))}
                  {isLineCrossing && z.insideReferencePoint && (
                    <>
                      <circle
                        cx={(z.insideReferencePoint.x / videoSize.w) * 1000}
                        cy={(z.insideReferencePoint.y / videoSize.h) * 1000}
                        r="9"
                        fill="#22c55e"
                        stroke="#fff"
                        strokeWidth="2.5"
                      />
                      <text
                        x={(z.insideReferencePoint.x / videoSize.w) * 1000 + 12}
                        y={(z.insideReferencePoint.y / videoSize.h) * 1000 - 12}
                        fill="#22c55e"
                        fontSize="24"
                        fontWeight="700"
                      >
                        Inside Reference Point
                      </text>
                    </>
                  )}
                </g>
              ))}

              {/* Crossing line + inside reference point used by vehicle and stock flows. */}
              {hasAuxiliaryLine && videoSize.w > 0 && (() => {
                const committed = lineZone.points.length >= 2;
                const linePts = committed ? lineZone.points : linePoints.slice(0, 2);
                const refPt = committed
                  ? lineZone.insideReferencePoint
                  : (linePoints.length >= 3 ? linePoints[2] : null);
                const stroke = committed ? '#f59e0b' : 'var(--blue)';
                return (
                  <g>
                    {linePts.length > 1 && (
                      <polyline
                        points={polygonPointsAttr(linePts, videoSize.w, videoSize.h, 1000, 1000)}
                        fill="none"
                        stroke={stroke}
                        strokeWidth="4.5"
                        strokeLinecap="round"
                      />
                    )}
                    {linePts.map((p, i) => (
                      <circle key={`ln-${i}`} cx={(p.x / videoSize.w) * 1000} cy={(p.y / videoSize.h) * 1000} r="11" fill={stroke} stroke="#fff" strokeWidth="3" />
                    ))}
                    {refPt && (
                      <>
                        <circle cx={(refPt.x / videoSize.w) * 1000} cy={(refPt.y / videoSize.h) * 1000} r="10" fill="#22c55e" stroke="#fff" strokeWidth="2.5" />
                        <text x={(refPt.x / videoSize.w) * 1000 + 12} y={(refPt.y / videoSize.h) * 1000 - 12} fill="#22c55e" fontSize="24" fontWeight="700">
                          Inside Reference Point
                        </text>
                      </>
                    )}
                  </g>
                );
              })()}

              {draftZones.map((z, zi) => (
                <g key={`draft-${zi}`} opacity={1}>
                  {z.points.length > 1 && (
                    <polygon
                      points={polygonPointsAttr(z.points, videoSize.w, videoSize.h, 1000, 1000)}
                      fill="rgba(59,130,246,.16)"
                      stroke="var(--blue)"
                      strokeWidth="3.5"
                    />
                  )}
                  {z.points.map((p, i) => (
                    <circle key={i} cx={(p.x / videoSize.w) * 1000} cy={(p.y / videoSize.h) * 1000} r="6" fill="var(--blue)" stroke="#fff" strokeWidth="2" />
                  ))}
                </g>
              ))}
              {points.length > 1 && (
                isLineCrossing ? (
                  <polyline
                    points={polygonPointsAttr(points.slice(0, 2), videoSize.w, videoSize.h, 1000, 1000)}
                    fill="none"
                    stroke="var(--blue)"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                  />
                ) : (
                  <polygon
                    points={polygonPointsAttr(points, videoSize.w, videoSize.h, 1000, 1000)}
                    fill="rgba(59,130,246,.22)"
                    stroke="var(--blue)"
                    strokeWidth="4"
                  />
                )
              )}
              {videoSize.w > 0 && points.map((p, i) => (
                // Line Crossing's endpoints are draggable, so they render larger
                // than a regular in-progress polygon vertex â€” bigger = "grab me".
                <g key={i}>
                  <circle
                    cx={(p.x / videoSize.w) * 1000}
                    cy={(p.y / videoSize.h) * 1000}
                    r={isLineCrossing ? (i === 2 ? 10 : 12) : 8}
                    fill={isLineCrossing && i === 2 ? '#22c55e' : 'var(--blue)'}
                    stroke="#fff"
                    strokeWidth={isLineCrossing ? 3 : 2.5}
                  />
                  {isLineCrossing && i === 2 && (
                    <text
                      x={(p.x / videoSize.w) * 1000 + 12}
                      y={(p.y / videoSize.h) * 1000 - 12}
                      fill="#22c55e"
                      fontSize="24"
                      fontWeight="700"
                    >
                      Inside Reference Point
                    </text>
                  )}
                </g>
              ))}
            </svg>

            {/* Zone name labels â€” plain HTML pills positioned over each committed zone's first point, matching V1's on-canvas labels */}
            {videoSize.w > 0 && visibleZones.map((z, zi) => z.points[0] && (
              <span
                key={zi}
                style={{
                  position: 'absolute',
                  left: `${(z.points[0].x / videoSize.w) * 100}%`,
                  top: `${(z.points[0].y / videoSize.h) * 100}%`,
                  transform: 'translate(-4px, -130%)',
                  background: '#ef4444', color: '#fff', fontSize: 10.5, fontWeight: 600,
                  padding: '3px 8px', borderRadius: 5, whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 3,
                  opacity: 1,
                }}
              >
                {z.name}
              </span>
            ))}

            {/* Line name pill — sits over the crossing line's first point, same
                treatment as the zone-name pills above. */}
            {isCheckInOut && videoSize.w > 0 && lineZone.points[0] && laneNameDraft && (
              <span
                style={{
                  position: 'absolute',
                  left: `${(lineZone.points[0].x / videoSize.w) * 100}%`,
                  top: `${(lineZone.points[0].y / videoSize.h) * 100}%`,
                  transform: 'translate(-4px, -130%)',
                  background: '#f59e0b', color: '#111', fontSize: 10.5, fontWeight: 700,
                  padding: '3px 8px', borderRadius: 5, whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 3,
                }}
              >
                {laneNameDraft}
              </span>
            )}

            {videoSize.w > 0 && !isBlurredCameraDetection && visibleZones.length === 0 && draftZones.length === 0 && points.length === 0 && !hasLineContent && videoState !== 'loading' && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                <span style={{
                  fontFamily: 'var(--mono)', fontSize: 11, color: 'rgba(220,232,255,.85)',
                  background: 'rgba(8,11,17,.6)', border: '1px solid rgba(255,255,255,.15)',
                  borderRadius: 20, padding: '6px 14px',
                }}>
                  {hasAuxiliaryLine
                    ? 'click "Draw Line" for the crossing line + inside reference point, then "Start Drawing" for the gate zones'
                    : isLineCrossing
                    ? 'click "Draw Line", then click two line endpoints and one inside reference point'
                    : 'click "Start Drawing", then click to place zone points'}
                </span>
              </div>
            )}

            {/* X-ray mode — the whole feature's only insertion into this page.
                `XrayMode` is null unless VITE_XRAY_ENABLED=true, so an off build
                renders nothing here and never loads the module. Last child of
                the stage, so X-ray chrome layers above the zone overlay.

                These props are raw facts, not a pre-computed verdict: X-ray owns
                both the decision about what it can do and the wording of why, so
                the copy for every unavailable case lives in
                `src/xray/buttonState.js` instead of leaking into this page.

                `videoRef`/`hlsRef` are passed because a click has to be tied to
                the exact HLS fragment on screen: the browser plays ~6 s behind
                live, so the server must be told *which* frame was clicked, not
                just where. X-ray reads `FRAG_CHANGED` off the player itself
                rather than this page tracking fragments it has no use for. */}
            </>}

            {XrayMode && (
              <Suspense fallback={null}>
                <XrayMode
                  cameraId={cameraId}
                  nvrId={cameraNvrId}
                  videoRef={videoRef}
                  hlsRef={hlsRef}
                  hasStreamUrl={!!url}
                  videoState={streamTimedOut ? 'error' : videoState}
                  isSnapshot={showSnapshot}
                  videoWidth={videoSize.w}
                />
              </Suspense>
            )}
          </div>

          {zoneToolbar}
          {!isZoneFreeDetection && !isBlurredCameraDetection && hasUnsavedDrawing && (
            <div role="status" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', color: 'var(--tx3)', fontSize: 12 }}>
              <span>Unsaved drawing changes. Saved zone details remain unchanged until Save.</span>
              <button type="button" onClick={discardDrawingChanges} disabled={saving} style={{ border: '1px solid var(--bd)', borderRadius: 7, padding: '5px 9px', background: 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer' }}>Discard Changes</button>
            </div>
          )}
        </div>

        {/* Right rail */}
        {!embedded && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 15, padding: 16 }}>
              <div style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 14, marginBottom: 14 }}>Device Detail</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.06em', color: 'var(--tx3)' }}>MODEL</span>
                  <span style={{ fontSize: 12.5, fontWeight: 500, textAlign: 'right' }}>{camera.model || 'â€”'}</span>
                </div>
                <div style={{ height: 1, background: 'var(--bd)' }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.06em', color: 'var(--tx3)' }}>NVR</span>
                  <span style={{ fontSize: 12.5, fontWeight: 500 }}>{camera.nvrId?.nvrName || 'â€”'}</span>
                </div>
                <div style={{ height: 1, background: 'var(--bd)' }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.06em', color: 'var(--tx3)' }}>IP ADDRESS</span>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 500, color: 'var(--cyan)' }}>{camera.ipAddress || 'â€”'}</span>
                </div>
              </div>
            </div>

            {activeType && !isRoller && !isZoneFreeDetection && !isBlurredCameraDetection && (
              <ZoneSettingsPanel
                zones={zones}
                showAlertRules={activeType.settingType !== ANONYMOUS_TRACKING}
                extraFields={extraFieldsFor(activeType.settingType)}
                activeIndex={activeZoneIndex}
                onSetActive={setActiveZoneIndex}
                onUpdateField={handleUpdateZoneField}
                onSave={handleSaveZoneName}
                onDelete={requestDeleteZone}
                savingIndex={savingZoneIndex}
                canDelete={canDeleteDetection}
                errors={zoneFieldErrors}
                isLineCrossing={isLineCrossing}
                isCheckInOut={isCheckInOut}
                isStockCounting={isStockCounting}
                isCashMovement={isCashMovement}
                isSteelStack={isSteelStack}
          isSackLoading={isSackLoading}
                isFireSmoke={isFireSmoke}
                isLighting={isLighting}
                isPitBarricade={isPitBarricade}
                isEmotion={isEmotion}
                isGenderAge={isGenderAge}
                isMachineOps={isMachineOps}
                isHygiene={isHygiene}
                isPpe={isPpe}
                ppeSettings={activeType?.setting?.settings}
                isDoor={isDoor}
                isDoorAccess={isDoorAccess}
                isPosture={activeType.settingType === 'personPostureDetectionSettings'}
                doorAlertMode={doorAlertModeDraft}
                onDoorAlertModeChange={setDoorAlertModeDraft}
                doorNotification={doorNotificationDraft}
                onDoorNotificationChange={setDoorNotificationDraft}
                laneName={laneNameDraft}
                onLaneNameChange={handleLaneNameDraftChange}
                laneNameError={laneNameError}
                detectionMode={modeDraft}
                onDetectionModeChange={setModeDraft}
                onSaveHeader={handleSaveCheckInOutHeader}
                detectionModeSaving={savingMode}
                telegramChannels={telegramChannels}
                whatsappApi={whatsappApi}
              />
            )}

            {activeType && activeType.settingType !== ANONYMOUS_TRACKING && !isZoneFreeDetection && !isBlurredCameraDetection && (
              <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 15, padding: 16 }}>
                <div style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 14, marginBottom: 5 }}>Alert Recipients</div>
                <div style={{ fontSize: 11, color: 'var(--tx3)', marginBottom: 12 }}>
                  {isAttendanceCamera
                    ? 'Who receives check-in/out attendance emails from this camera.'
                    : `Who gets notified on a ${activeType.label} event.`}
                </div>
                {activeType.settingId || isAttendanceCamera ? (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 11 }}>
                      {selectedRecipients.map(r => (
                        <span
                          key={r._id}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 500,
                            background: 'rgba(59,130,246,.13)', border: '1px solid rgba(59,130,246,.32)',
                            color: 'var(--blue)', borderRadius: 20, padding: '4px 6px 4px 11px',
                          }}
                        >
                          {r.fullName}
                          <span onClick={() => { if (!attendanceRecipientsDisabled) removeRecipient(String(r._id)); }} style={{ cursor: attendanceRecipientsDisabled ? 'not-allowed' : 'pointer', display: 'flex', opacity: attendanceRecipientsDisabled ? 0.35 : 0.7 }}>
                            <X size={12} />
                          </span>
                        </span>
                      ))}
                      {selectedRecipients.length === 0 && !recipientsApi.loading && (
                        <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>No recipients assigned yet.</span>
                      )}
                    </div>
                    {recipientsApi.loading ? (
                      <div style={{ fontSize: 11.5, color: 'var(--tx3)' }}>Loading recipientsâ€¦</div>
                    ) : recipientsApi.error ? (
                      <div style={{ fontSize: 11.5, color: 'var(--tx3)' }}>Couldn't load recipients.</div>
                    ) : addableRecipients.length === 0 && allRecipients.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: 'var(--tx3)' }}>No verified recipients yet â€” add one under Alert Recipients.</div>
                    ) : addableRecipients.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: 'var(--tx3)' }}>All recipients already assigned.</div>
                    ) : (
                      <div style={{ position: 'relative' }}>
                        <select
                          value="__add"
                          onChange={e => addRecipient(e.target.value === '__add' ? null : e.target.value)}
                          disabled={savingAlerts || attendanceRecipientsDisabled}
                          style={{
                            width: '100%', height: 40, padding: '0 34px 0 13px', borderRadius: 10, boxSizing: 'border-box',
                            background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12.5,
                            outline: 'none', cursor: attendanceRecipientsDisabled ? 'not-allowed' : 'pointer', color: 'var(--tx3)', appearance: 'none',
                          }}
                        >
                          <option value="__add">+ Add recipientâ€¦</option>
                          {addableRecipients.map(r => (
                            <option key={r._id} value={r._id}>{r.fullName} ({r.value})</option>
                          ))}
                        </select>
                        <ChevronDown size={14} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--tx3)', pointerEvents: 'none' }} />
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: 11.5, color: 'var(--tx3)' }}>Save a zone first to assign recipients.</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {embedded && zoneSettingsOpen && canSaveZones && activeType && !isZoneFreeDetection && !isBlurredCameraDetection && createPortal(
        <div
          onClick={onZoneSettingsClose}
          style={{
            position: 'fixed', inset: 0, zIndex: isDoorAccess ? 99 : 1000, background: 'rgba(6,9,15,.62)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%', maxWidth: 720, maxHeight: '85vh', overflowY: 'auto',
              background: 'var(--bg1solid)', border: '1px solid var(--bd2)', borderRadius: 16,
              padding: 18, boxShadow: '0 24px 64px rgba(0,0,0,.45)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 15.5, color: 'var(--tx)' }}>
                  {isLineCrossing ? 'Line Settings' : 'Zone Settings'}
                </div>
                <div style={{ marginTop: 3, fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {activeType.label}
                </div>
              </div>
              <button
                type="button"
                onClick={onZoneSettingsClose}
                style={{
                  marginLeft: 'auto', width: 30, height: 30, borderRadius: 8, border: '1px solid var(--bd)',
                  background: 'var(--bg2)', color: 'var(--tx2)', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <X size={15} />
              </button>
            </div>

            {zones.length > 0 ? (
              <ZoneSettingsPanel
                zones={zones}
                showAlertRules={activeType.settingType !== ANONYMOUS_TRACKING}
                extraFields={extraFieldsFor(activeType.settingType)}
                activeIndex={activeZoneIndex}
                onSetActive={setActiveZoneIndex}
                onUpdateField={handleUpdateZoneField}
                onSave={handleSaveZoneName}
                onDelete={requestDeleteZone}
                savingIndex={savingZoneIndex}
                canDelete={canDeleteDetection}
                errors={zoneFieldErrors}
                isLineCrossing={isLineCrossing}
                isCheckInOut={isCheckInOut}
                isStockCounting={isStockCounting}
                isCashMovement={isCashMovement}
                isSteelStack={isSteelStack}
          isSackLoading={isSackLoading}
                isFireSmoke={isFireSmoke}
                isLighting={isLighting}
                isPitBarricade={isPitBarricade}
                isEmotion={isEmotion}
                isGenderAge={isGenderAge}
                isMachineOps={isMachineOps}
                isHygiene={isHygiene}
                isPpe={isPpe}
                ppeSettings={activeType?.setting?.settings}
                isDoor={isDoor}
                isDoorAccess={isDoorAccess}
                isPosture={activeType.settingType === 'personPostureDetectionSettings'}
                doorAlertMode={doorAlertModeDraft}
                onDoorAlertModeChange={setDoorAlertModeDraft}
                doorNotification={doorNotificationDraft}
                onDoorNotificationChange={setDoorNotificationDraft}
                laneName={laneNameDraft}
                onLaneNameChange={handleLaneNameDraftChange}
                laneNameError={laneNameError}
                detectionMode={modeDraft}
                onDetectionModeChange={setModeDraft}
                onSaveHeader={handleSaveCheckInOutHeader}
                detectionModeSaving={savingMode}
                telegramChannels={telegramChannels}
                whatsappApi={whatsappApi}
              />
            ) : (
              <div style={{ border: '1px solid var(--bd)', borderRadius: 12, padding: '30px 18px', textAlign: 'center', color: 'var(--tx3)', fontSize: 12.5 }}>
                No zones saved for this camera and detection type.
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      {showSaveModal && activeType && !isZoneFreeDetection && !isBlurredCameraDetection && (
        <SaveDetectionAreaModal
          specialSettingType={activeType.settingType}
          initialSpecialSettings={activeType.setting?.settings}
          isLighting={isLighting}
          isEmotion={isEmotion}
          isGenderAge={isGenderAge}
          isMachineOps={isMachineOps}
          isPitBarricade={isPitBarricade}
          initialLightingSettings={activeType.setting?.settings}
          initialName={isAttendanceDetection ? ATTENDANCE_DETECTION_NAME : (activeType.setting?.name || `${activeType.label} for ${camera.customName || camera.name}`)}
          initialPriority={isDoor ? doorSeverityDraft : (activeType.setting?.settings?.levelOfImportance || (isHygiene || isGenderAge || isDoorAccess || activeType.settingType === 'suspendedLoadSettings' ? 'high' : 'moderate'))}
          initialLaneName={laneNameDraft}
          initialCheckInOutMode={savedDetectionMode}
          initialFireOutsideZoneEnabled={activeType.setting?.settings?.fire_outside_zone_enabled ?? false}
          zones={pendingZones}
          extraFields={extraFieldsFor(activeType.settingType)}
          isLineCrossing={isLineCrossing}
          isCheckInOut={isCheckInOut}
          isStockCounting={isStockCounting}
          isCashMovement={isCashMovement}
          isSackLoading={isSackLoading}
          isFireSmoke={isFireSmoke}
          isDoor={isDoor}
          isDoorAccess={isDoorAccess}
          initialDoorAlertMode={doorAlertModeDraft}
          initialDoorNotification={doorNotificationDraft}
          isHygiene={isHygiene}
          saving={saving}
      onCancel={() => setShowSaveModal(false)}
      onSubmit={handleSubmitSave}
      telegramChannels={telegramChannels}
                whatsappApi={whatsappApi}
    />
      )}

      <Dialog open={trackingSave !== null} onOpenChange={open => { if (!open && !saving) setTrackingSave(null); }}>
        {trackingSave && <DialogContent
          className="left-1/2 top-1/2 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto border border-[var(--bd)] bg-[var(--bg1solid)] p-6 text-[var(--tx)]"
        >
          <DialogTitle className="pr-7 leading-snug">Theft Detection</DialogTitle>
          <DialogDescription className="text-[var(--tx2)]">
            {`${trackingSave.zones.length} ${trackingSave.zones.length === 1 ? 'zone' : 'zones'} will be saved. When enabled, tracking is limited to the saved area.`}
          </DialogDescription>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] px-4 py-3">
            <span className="text-sm font-semibold">Theft alert</span>
            <button type="button" role="switch" aria-label="Theft alert" aria-checked={trackingSave.enabled}
              disabled={saving} onClick={() => setTrackingSave({ ...trackingSave, enabled: !trackingSave.enabled })}
              className="group flex cursor-pointer items-center gap-2 rounded-md text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-50">
              <span aria-hidden="true">{trackingSave.enabled ? 'On' : 'Off'}</span>
              <span aria-hidden="true" className="relative h-5 w-9 rounded-full bg-[var(--toggleoff)] group-aria-checked:bg-[var(--blue)]">
                <span className="absolute left-0.5 top-0.5 size-4 rounded-full bg-white transition-transform group-aria-checked:translate-x-4" />
              </span>
            </button>
          </div>
          {trackingSave.enabled && <label className="grid gap-2 text-sm">
            Theft alert role
            <select className="h-10 cursor-pointer rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 focus-visible:outline-2 focus-visible:outline-[var(--blue)] disabled:cursor-not-allowed"
              value={trackingSave.role} disabled={saving}
              onChange={event => setTrackingSave({ ...trackingSave, role: event.target.value })}>
              <option value="billing">Billing counter</option>
              <option value="store">Store floor</option>
            </select>
          </label>}
          {trackingSave.zones.length > 0 && <section aria-label="Zones to save" className="grid gap-2">
            <h3 className="text-sm font-semibold">Zones</h3>
            <ul className="grid max-h-48 gap-2 overflow-y-auto">
              {trackingSave.zones.map((zone, index) => (
                <li key={index} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--bd)] px-3 py-2.5 text-sm">
                  <span className="min-w-0 break-words font-medium">{zone.name || `Zone ${index + 1}`}</span>
                  <span className="shrink-0 text-xs text-[var(--tx2)]">{zone.points.length} points</span>
                </li>
              ))}
            </ul>
          </section>}
          <div className="-mx-6 flex justify-end gap-2 border-t border-[var(--bd)] px-6 pt-4 text-xs">
            <button type="button" className="h-[38px] cursor-pointer rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-4 font-medium text-[var(--tx2)] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={saving} onClick={() => setTrackingSave(null)}>Cancel</button>
            <button type="button" className="h-[38px] cursor-pointer rounded-lg bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] px-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              disabled={saving} onClick={() => void handleSubmitSave({
                detectionName: activeType.setting?.name || activeType.label,
                priority: 'moderate',
                zones: trackingSave.zones,
                tracking: trackingSave,
              })}>{saving ? 'Saving…' : 'Submit'}</button>
          </div>
        </DialogContent>}
      </Dialog>

      <ConfirmDialog
        open={showDeleteConfirm && !!activeType}
        title="Reset Detection UI?"
        busy={deleting}
        busyLabel="Resetting..."
        confirmLabel="Reset Anyway"
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={handleDeleteArea}
      >
        <strong>Warning:</strong> This will reset all detection settings to their default values. This action cannot be undone.
      </ConfirmDialog>

      <ConfirmDialog
        open={showClearConfirm && !!activeType}
        title="Clear Detection Area"
        busy={saving}
        busyLabel="Clearing…"
        confirmLabel="Clear All"
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={handleConfirmClearAll}
      >
        {activeType?.settingType === ANONYMOUS_TRACKING && activeType.settingId && zones.length
          ? 'This removes the saved zones for this camera and turns off person tracking. Save a new zone to enable tracking again.'
          : 'This clears the canvas only. Saved zones and detection settings stay unchanged until you draw a replacement and save it.'}
      </ConfirmDialog>

      <ConfirmDialog
        open={zoneDeleteIndex !== null}
        title="Delete Zone?"
        busy={savingZoneIndex === zoneDeleteIndex}
        busyLabel="Deleting..."
        confirmLabel="Delete Zone"
        onCancel={() => setZoneDeleteIndex(null)}
        onConfirm={handleDeleteZone}
      >
        Are you sure you want to delete <strong>{zones[zoneDeleteIndex]?.name || 'this zone'}</strong>? <strong>This action cannot be undone.</strong>
      </ConfirmDialog>
    </div>
  );
}

