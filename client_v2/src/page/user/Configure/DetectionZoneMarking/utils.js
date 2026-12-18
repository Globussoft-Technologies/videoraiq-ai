import {
  ATTENDANCE_DETECTION_NAME,
  DETECTION_FIELD_KEYS,
  PPE_SETTING_TYPE,
  STOCK_COUNTING_SETTING_TYPE,
  ZONE_EXTRA_FIELDS,
  isAttendanceDetectionType,
} from './constants';
import { scheduleFromConfig } from '../ZoneScheduleFields';
import { HYGIENE_SETTING_TYPE, hygieneZoneSettings } from '../../../../helpers/hygieneDetection';
import { PIT_BARRICADE_SETTING, pitBarricadeZoneOptions } from '../../../../helpers/pitBarricadeDetection';
import { LIGHTING_SETTING_TYPE, lightingZoneSettings } from '../../../../helpers/lightingDetection';
import { EMOTION_SETTING_TYPE, emotionZoneSettings } from '../../../../helpers/emotionDetection';
import { MACHINE_OPS_SETTING_TYPE, ROLLER_MACHINE_TYPE, machineOpsZoneSettings, machineOpsSharedZones } from '../../../../helpers/machineOpsDetection?v=shared-zones-2';
import { GENDER_AGE_SETTING_TYPE, genderAgeZoneSettings } from '../../../../helpers/genderAgeDetection';
import { CASH_MOVEMENT_SETTING } from '../../../../helpers/cashMovement';

export function extraFieldsFor(settingType) {
  return ZONE_EXTRA_FIELDS[settingType] || [];
}

export function stackLimitError(value) {
  if (value == null || String(value).trim() === '') return 'Stack limit is required.';
  const limit = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(limit) && limit >= 0 ? '' : 'Enter a whole number of 0 or more.';
}

// Vehicle Check-In / Check-Out keeps a single crossing line (`line_coordinates`)
// plus an `inside_reference_point` alongside its polygon zones. This pulls just
// that line back out of a saved setting for the editor's line sub-tool.
export function lineFor(setting) {
  const settings = setting?.settings || {};
  const raw = Array.isArray(settings.line_coordinates) ? settings.line_coordinates : [];
  const points = raw
    .filter(p => Array.isArray(p) && p.length >= 2)
    .slice(0, 2)
    .map(p => ({ x: p[0], y: p[1] }));
  const insideReferencePoint = Array.isArray(settings.inside_reference_point)
    ? { x: settings.inside_reference_point[0], y: settings.inside_reference_point[1] }
    : null;
  return { points, insideReferencePoint };
}

export function zonesFor(setting, cameraId, settingType, isRoller = setting?.settings?.machine_type === ROLLER_MACHINE_TYPE) {
  if (settingType === MACHINE_OPS_SETTING_TYPE && isRoller) {
    return (setting?.settings?.zones || []).map((polygon, index) => ({
      name: `Person Absence Zone ${index + 1}`,
      points: polygon.map(([x, y]) => ({ x, y })),
    }));
  }
  const raw = setting?.settings?.referencePoints?.[cameraId];
  const configs = setting?.settings?.zone_configs || [];
  const telegramChatId = setting?.settings?.telegramChatId || '';
  const telegramChatIds = Array.isArray(setting?.settings?.telegramChatIds)
    ? setting.settings.telegramChatIds
    : [];
  if (!Array.isArray(raw) || !raw.length) return [];

  const isMultiZone = Array.isArray(raw[0]?.[0]);
  const polygons = isMultiZone ? raw : [raw];
  const zones = polygons.map((poly, i) => ({
    ...(settingType === MACHINE_OPS_SETTING_TYPE ? machineOpsZoneSettings(configs[i], i) : {}),
    ...(settingType === HYGIENE_SETTING_TYPE ? hygieneZoneSettings(configs[i], setting?.settings) : {}),
    ...(settingType === LIGHTING_SETTING_TYPE ? lightingZoneSettings(configs[i], setting?.settings) : {}),
    ...(settingType === EMOTION_SETTING_TYPE ? emotionZoneSettings(configs[i], setting?.settings) : {}),
    ...(settingType === GENDER_AGE_SETTING_TYPE ? genderAgeZoneSettings(configs[i], setting?.settings) : {}),
    ...(settingType === CASH_MOVEMENT_SETTING ? { zone_role: configs[i]?.zone_role ?? '' } : {}),
    ...(settingType === PPE_SETTING_TYPE ? {
      required_items: configs[i]?.required_items,
      required_alternatives: configs[i]?.required_alternatives,
    } : {}),
    ...(settingType === 'doorAccessSettings' ? { allowedPersonIds: configs[i]?.allowedPersonIds ?? [] } : {}),
    ...(settingType === PIT_BARRICADE_SETTING ? pitBarricadeZoneOptions(configs[i], setting?.settings) : {}),
    name: configs[i]?.name || (settingType === PIT_BARRICADE_SETTING && polygons.length === 1 && setting?.settings?.zone_name) || `${settingType === 'doorDetectionSettings' ? 'Door' : 'Zone'} ${i + 1}`,
    trigger_on: configs[i]?.trigger_on || setting?.settings?.trigger_on || 'both',
    seat_targets: configs[i]?.seat_targets ?? setting?.settings?.seat_targets ?? [],
    fireOutsideZoneEnabled: configs[i]?.fire_outside_zone_enabled ?? setting?.settings?.fire_outside_zone_enabled ?? false,
    capacity: configs[i]?.capacity ?? '',
    ...(settingType === STOCK_COUNTING_SETTING_TYPE ? { stackLimit: configs[i]?.stack_limit ?? '' } : {}),
    threshold: configs[i]?.threshold_sec ?? (settingType === 'doorDetectionSettings' ? 300 : '0'),
    company: configs[i]?.company ?? '',
    whatsappRecipientIds: configs[i]?.whatsappRecipientIds,
    countMode: (() => {
      const raw = configs[i]?.count_mode ?? setting?.settings?.count_mode;
      return raw === 'all' ? 'both' : (raw || 'entry');
    })(),
    activityMode: (() => {
      const mode = configs[i]?.activity_mode ?? configs[i]?.mode ?? setting?.settings?.mode;
      if (settingType === 'sackLoadingUnloadingSettings') return ['loading', 'unloading', 'both'].includes(mode) ? mode : 'both';
      return ['loading', 'unloading'].includes(mode) ? mode : 'all';
    })(),
    schedule: scheduleFromConfig(configs[i]),
    telegramChatIds: Array.isArray(configs[i]?.telegramChatIds)
      ? configs[i].telegramChatIds.map(id => String(id || '').trim()).filter(Boolean)
      : (configs[i]?.telegramChatId
        ? [String(configs[i].telegramChatId).trim()].filter(Boolean)
        : telegramChatIds.length
          ? telegramChatIds.map(id => String(id || '').trim()).filter(Boolean)
          : telegramChatId
            ? [String(telegramChatId).trim()].filter(Boolean)
            : []),
    telegramChatId: configs[i]?.telegramChatId || telegramChatId || '',
    insideReferencePoint: Array.isArray(setting?.settings?.inside_reference_point)
      ? {
          x: setting.settings.inside_reference_point[0],
          y: setting.settings.inside_reference_point[1],
        }
      : null,
    points: (poly || []).map(p => (Array.isArray(p) ? { x: p[0], y: p[1] } : p)),
  }));
  return settingType === MACHINE_OPS_SETTING_TYPE ? machineOpsSharedZones(zones) : zones;
}

export function allTypesFor(camera, typeLabels, fallbackType) {
  const detections = camera?.detections || {};
  const apiTypeKeys = Array.isArray(typeLabels)
    ? typeLabels.map((type, index) => type?.settingType || type?.detectionType || type?.key || type?.id || `type-${index}`)
    : Object.keys(typeLabels || {});
  const fieldKeys = [...new Set([...DETECTION_FIELD_KEYS, ...apiTypeKeys, fallbackType?.settingType].filter(Boolean))];
  const labelFor = (key) => {
    if (isAttendanceDetectionType(key)) return ATTENDANCE_DETECTION_NAME;
    if (Array.isArray(typeLabels)) {
      const match = typeLabels.find((type) => (type?.settingType || type?.detectionType || type?.key || type?.id) === key);
      return match?.displayName || match?.label || match?.name || match?.detectionName ||
        (fallbackType?.settingType === key ? fallbackType.label : key);
    }
    return typeLabels?.[key] || (fallbackType?.settingType === key ? fallbackType.label : undefined);
  };

  return fieldKeys
    .filter(key => labelFor(key))
    .map(key => {
      const entry = detections[key];
      const setting = entry?.id && typeof entry.id === 'object' ? entry.id : null;
      const settingId = setting?._id || (entry?.id && typeof entry.id !== 'object' ? entry.id : null);
      const hasZones = zonesFor(setting, camera?._id, key).length > 0;
      return {
        settingType: key,
        label: labelFor(key),
        configured: !!settingId && (hasZones || key === 'lightingVisibilitySiteConditionsDetectionSettings'),
        settingId,
        setting,
      };
    });
}

export function polygonPointsAttr(points, videoW, videoH, boxW, boxH) {
  if (!videoW || !videoH) return '';
  return points.map(p => `${(p.x / videoW * boxW).toFixed(1)},${(p.y / videoH * boxH).toFixed(1)}`).join(' ');
}
