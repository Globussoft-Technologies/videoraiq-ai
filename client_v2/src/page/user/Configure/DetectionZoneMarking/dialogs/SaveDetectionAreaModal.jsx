import WhatsAppRecipientSelect from '../components/WhatsAppRecipientSelect';
import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ChevronDown, X } from 'lucide-react';
import { toast } from 'sonner';
import ZoneScheduleFields, { TimezoneField, scheduleError, emptySchedule, formatTime } from '../../ZoneScheduleFields';
import DoorAccessPeopleSelect from '../components/DoorAccessPeopleSelect';
import TelegramChannelMultiSelect from '../components/TelegramChannelMultiSelect';
import ThresholdDurationInput from '../components/ThresholdDurationInput';
import DoorAlertDurationInput from '../components/DoorAlertDurationInput';
import DoorAlertRules from '../components/DoorAlertRules';
import { PRIORITY_OPTIONS, CAR_COMPANIES, DOOR_MIN_THRESHOLD_SEC, PPE_SETTING_TYPE, ROLLER_STOCK_SETTING_MODE, STEEL_STACK_STOCK_SETTING_MODE, STOCK_MODES, isSteelStackStockMode } from '../constants';
import { stackLimitError } from '../utils';
import StackLimitInput from '../components/StackLimitInput';
import CashZoneRoleSelect from '@/components/CashZoneRoleSelect';
import { CASH_ZONE_ROLE_LABELS } from '@/helpers/cashMovement';
import PitBarricadeFields from '../components/PitBarricadeFields';
import { pitBarricadeZoneErrors } from '../../../../../helpers/pitBarricadeDetection';
import LightingFields from '../components/LightingFields';
import { lightingZoneSettings, lightingZoneErrors } from '../../../../../helpers/lightingDetection';
import HygieneZoneFields from '../components/HygieneZoneFields';
import EmotionAlertGroups from '../components/EmotionAlertGroups';
import { emotionAlertGroupsError } from '../../../../../helpers/emotionDetection';
import { machineOpsSharedZones } from '../../../../../helpers/machineOpsDetection?v=shared-zones-2';
import MachineOpsGroups from '../components/MachineOpsGroups';
import TargetGenderSelect from '../components/TargetGenderSelect';
import PostureSelect from '../components/PostureSelect';
import SeatTargetSelect from '../components/SeatTargetSelect';
import PpeItemsSelect from '../components/PpeItemsSelect';
import { hygieneZoneErrors } from '../../../../../helpers/hygieneDetection';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';

function normalizeTelegramChannels(channels = []) {
  return (Array.isArray(channels) ? channels : [])
    .filter((channel) => channel?.chatId)
    .map((channel) => ({
      chatId: String(channel.chatId),
      label:
        channel.channelName ||
        channel.channelTitle ||
        (channel.channelUsername ? `@${channel.channelUsername}` : null) ||
        String(channel.chatId),
    }));
}

export default function SaveDetectionAreaModal({
  specialSettingType,
  initialSpecialSettings,
  initialName,
  initialPriority,
  initialLaneName,
  initialCheckInOutMode,
  initialFireOutsideZoneEnabled = false,
  zones,
  extraFields,
  isLineCrossing = false,
  isCheckInOut = false,
  isStockCounting = false,
  isCashMovement = false,
  isSackLoading = false,
  isFireSmoke = false,
  isDoor = false,
  isDoorAccess = false,
  initialDoorAlertMode = 'open',
  initialDoorNotification = true,
  isHygiene = false,
  isLighting = false,
  isPitBarricade = false,
  isEmotion = false,
  isGenderAge = false,
  isMachineOps = false,
  initialLightingSettings,
  saving,
  onCancel,
  onSubmit,
  telegramChannels = [],
  whatsappApi,
}) {
  const [detectionName, setDetectionName] = useState(initialName || '');
  const [priority, setPriority] = useState(initialPriority || 'moderate');
  const showStockMode = isStockCounting && !isSackLoading;
  const initialMode = initialSpecialSettings?.settingMode;
  const [settingMode, setSettingMode] = useState(
    isSteelStackStockMode(initialMode) ? STEEL_STACK_STOCK_SETTING_MODE : initialMode === ROLLER_STOCK_SETTING_MODE ? initialMode : '',
  );
  const isSteelStack = showStockMode && settingMode === STEEL_STACK_STOCK_SETTING_MODE;
  const modeId = useId();
  const modeTrigger = useRef(null);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [zoneDrafts, setZoneDrafts] = useState(() => (isMachineOps ? machineOpsSharedZones(zones) : zones).map(zone => ({
    ...zone,
    ...(specialSettingType === 'personPostureDetectionSettings' ? { seat_targets: zone.seat_targets ?? initialSpecialSettings?.seat_targets ?? [] } : {}),
    ...(isLighting ? lightingZoneSettings(zone, initialLightingSettings) : {}),
    ...(isFireSmoke ? { fireOutsideZoneEnabled: zone.fireOutsideZoneEnabled ?? initialFireOutsideZoneEnabled } : {}),
  })));
  const [errors, setErrors] = useState({});
  // Check-In / Check-Out: one detection-wide entry/exit mode, seeded from the
  // first zone (they're all kept in sync).
  const [checkInOutMode, setCheckInOutMode] = useState(initialCheckInOutMode || zones[0]?.countMode || 'entry');
  // One line name for the whole detection (settings.zone_name) — separate from
  // each drawn zone's own name below.
  const [laneName, setLaneName] = useState(initialLaneName || '');
  const [doorAlertMode, setDoorAlertMode] = useState(initialDoorAlertMode);
  const [doorNotification, setDoorNotification] = useState(initialDoorNotification);
  const isPosture = specialSettingType === 'personPostureDetectionSettings';
  const isSuspendedLoad = specialSettingType === 'suspendedLoadSettings';
  const isSittingOnCan = specialSettingType === 'personSittingOnCanDetectionSettings';
  const isStack = specialSettingType === 'cansStackDetectionSettings';
  const [layers, setLayers] = useState(initialSpecialSettings?.layers ?? 3);
  const [triggerNotification, setTriggerNotification] = useState(initialSpecialSettings?.trigger_notification !== false);
  const areaLabel = isDoorAccess ? 'Door' : isLineCrossing ? 'Line' : 'Zone';
  // Check-In / Check-Out keeps its detection-wide mode and shares the same
  // per-zone Telegram channels and alert schedule as the other area types.
  const showPerZoneMode = isLineCrossing;
  const showZoneExtras = true;
  const channelOptions = normalizeTelegramChannels(telegramChannels).map((channel) => ({
    value: channel.chatId,
    label: channel.label,
  }));

  const updateZoneField = (index, field, value) => {
    setZoneDrafts(prev => prev.map((z, i) => {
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
    setErrors(er => ({ ...er, [`zone-${index}-${field}`]: false }));
  };

  const handleSubmit = () => {
    const nextErrors = {};
    if (!detectionName.trim()) nextErrors.detectionName = true;
    if (isStack && (!Number.isInteger(Number(layers)) || Number(layers) < 1)) nextErrors.layers = true;
    if (isCheckInOut && !laneName.trim()) nextErrors.laneName = true;
    zoneDrafts.forEach((z, i) => {
      if (isEmotion) {
        const error = emotionAlertGroupsError(z.emotion_alert_groups);
        if (error) nextErrors[`zone-${i}-emotion_alert_groups`] = error;
      }
      if (isPitBarricade) {
        for (const [field, message] of Object.entries(pitBarricadeZoneErrors(z))) nextErrors[`zone-${i}-${field}`] = message;
      }
      if (isLighting) {
        for (const [field, message] of Object.entries(lightingZoneErrors(z))) nextErrors[`zone-${i}-${field}`] = message;
      }
      if (isHygiene) {
        for (const [field, message] of Object.entries(hygieneZoneErrors(z))) {
          nextErrors[`zone-${i}-${field}`] = message;
        }
      }
      const selectedTelegramChatIds = Array.isArray(z?.telegramChatIds)
        ? z.telegramChatIds.map((chatId) => String(chatId || '').trim()).filter(Boolean)
        : (String(z?.telegramChatId || '').trim() ? [String(z.telegramChatId).trim()] : []);
      const hasTelegramChannel = selectedTelegramChatIds.length > 0;
      const hasSchedule =
        Boolean(formatTime(z.schedule?.from)) && Boolean(formatTime(z.schedule?.to));
      if (!String(z.name || '').trim()) nextErrors[`zone-${i}-name`] = true;
      if (isDoorAccess && !z.allowedPersonIds?.length) nextErrors[`zone-${i}-allowedPersonIds`] = 'Select at least one authorized user.';
      if (isCashMovement && !Object.hasOwn(CASH_ZONE_ROLE_LABELS, z.zone_role)) nextErrors[`zone-${i}-role`] = 'Select a zone role.';
      if (isSteelStack) {
        const error = stackLimitError(z.stackLimit);
        if (error) nextErrors[`zone-${i}-stackLimit`] = error;
      }
      if (extraFields.includes('capacity') && String(z.capacity ?? '').trim() === '') {
        nextErrors[`zone-${i}-capacity`] = true;
      }
      if (extraFields.includes('threshold') && String(z.threshold ?? '').trim() === '') {
        nextErrors[`zone-${i}-threshold`] = true;
      } else if (isDoor && (!Number.isInteger(Number(z.threshold)) || Number(z.threshold) < DOOR_MIN_THRESHOLD_SEC || Number(z.threshold) % 60 !== 0)) {
        nextErrors[`zone-${i}-threshold`] = 'A door alert needs at least 1 minute.';
      }
      if (extraFields.includes('company') && !String(z.company ?? '').trim()) {
        nextErrors[`zone-${i}-company`] = true;
      }
      if (showZoneExtras && hasSchedule && !hasTelegramChannel) {
        nextErrors[`zone-${i}-telegramChatId`] = true;
      }
      if (showZoneExtras && hasTelegramChannel && !hasSchedule) {
        nextErrors[`zone-${i}-schedule`] = 'Please select a schedule when a Telegram channel is selected.';
      }
    });
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    if (showZoneExtras) {
      for (let i = 0; i < zoneDrafts.length; i++) {
        const err = scheduleError(zoneDrafts[i].schedule);
        if (err) { toast.error(`${areaLabel} ${i + 1}: ${err}`); return; }
      }
    }
    const outZones = isCheckInOut
      ? zoneDrafts.map(z => ({ ...z, countMode: checkInOutMode }))
      : zoneDrafts;
    onSubmit({
      detectionName: detectionName.trim(),
      priority,
      zones: outZones,
      ...(showStockMode ? { settingMode } : {}),
      ...(isCheckInOut ? { laneName: laneName.trim() } : {}),
      ...(isDoor ? { doorAlertMode, doorNotification } : {}),
      ...(isDoorAccess ? { specialSettings: { trigger_notification: triggerNotification } } : {}),
      ...((isPosture || isStack || isSittingOnCan || isSuspendedLoad) ? { specialSettings: {
        zone_name: outZones[0]?.name || '',
        trigger_notification: triggerNotification,
        ...(isPosture ? {
          trigger_on: outZones.every(zone => zone.trigger_on === outZones[0]?.trigger_on) ? outZones[0]?.trigger_on || 'both' : 'both',
          // Detector-level seat targets = union of every sitting-capable zone's selection.
          seat_targets: [...new Set(outZones.filter(zone => zone.trigger_on !== 'standing').flatMap(zone => zone.seat_targets || []))],
        } : {}),
        ...(isStack ? { layers: Number(layers) } : {}),
      } } : {}),
    });
  };

  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(6,9,15,.6)', zIndex: isDoorAccess ? 99 : 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div style={{
        width: '100%', maxWidth: 560, background: 'var(--bg1solid)', border: '1px solid var(--bd2)',
        borderRadius: 16, boxShadow: '0 24px 64px rgba(0,0,0,.45)',
        maxHeight: 'calc(100vh - 72px)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '22px 22px 16px' }}>
          <div style={{ display: 'grid', gap: 10, minWidth: 0, flex: 1 }}>
            <span style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 15.5 }}>
              {isDoor ? 'Door detection settings' : isCheckInOut ? 'Save Check-In / Check-Out' : isLineCrossing ? 'Save Detection Line' : 'Save Detection Area'}
            </span>
            {isDoor && <span style={{ fontSize: 11.5, color: 'var(--tx3)', lineHeight: 1.4 }}>Choose when a door should alert. The drawn area supplies its door points.</span>}
            {showZoneExtras && !isDoor && (
            <div
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                padding: '10px',
                borderRadius: 8,
                border: '1px solid rgba(245, 158, 11, .45)',
                background: 'rgba(245, 158, 11, .08)',
              }}
            >
              <AlertTriangle size={17} color="#f59e0b" style={{ flex: '0 0 auto', marginTop: 1 }} />
              {/* No nowrap: the modal is capped at 440px, so this message has to wrap
                  inside the banner — forcing one line overflows the dialog and gives
                  the whole thing a horizontal scrollbar. */}
              <div style={{ minWidth: 0, fontSize: 11.5, lineHeight: 1.35, fontWeight: 800, color: 'var(--tx)' }}>
                Select a Telegram channel and time range for Telegram alerts. Time zone is managed from Settings.
              </div>
            </div>
            )}
          </div>
          <span onClick={onCancel} style={{ cursor: 'pointer', color: 'var(--tx3)', display: 'flex' }}>
            <X size={17} />
          </span>
        </div>

        <div style={{
          display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto',
          overscrollBehavior: 'contain', padding: '0 22px 4px', minHeight: 0,
        }}>
          <div style={{ display: 'grid', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--tx2)', marginBottom: 6 }}>Detection Name</label>
              <input
                autoFocus
                value={detectionName}
                onChange={e => { setDetectionName(e.target.value); setErrors(er => ({ ...er, detectionName: false })); }}
                maxLength={50}
                placeholder="Enter detection name"
                style={{
                  width: '100%', height: 40, padding: '0 12px', borderRadius: 9, boxSizing: 'border-box',
                  background: 'var(--bg2)', border: `1px solid ${errors.detectionName ? 'var(--danger, #ef4444)' : 'var(--bd)'}`,
                  fontSize: 13, color: 'var(--tx)', outline: 'none',
                }}
              />
              {errors.detectionName && (
                <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>Detection Name is required.</div>
              )}
            </div>

              <div style={{ display: 'grid', gridTemplateColumns: showZoneExtras ? '1fr 1fr' : '1fr', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--tx2)', marginBottom: 6 }}>{isDoorAccess ? 'Unauthorized access severity' : 'Severity'}</label>
                  <select
                    value={priority}
                    onChange={e => setPriority(e.target.value)}
                    style={{
                      width: '100%', height: 40, padding: '0 12px', borderRadius: 9, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 13, color: 'var(--tx)',
                      outline: 'none', cursor: 'pointer',
                    }}
                  >
                    {PRIORITY_OPTIONS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </div>

                {showZoneExtras && (
                  <div>
                    <div style={{ padding: 0 }}>
                      <TimezoneField controlHeight={40} />
                    </div>
                  </div>
                )}
              </div>

            {isDoorAccess && (
              <label className="flex items-center gap-2 text-xs text-[var(--tx)]">
                <input type="checkbox" checked={triggerNotification} disabled={saving}
                  onChange={event => setTriggerNotification(event.target.checked)} />
                Notify on unauthorized access
              </label>
            )}

            {showStockMode && (
              <div style={{ display: 'flex', alignItems: 'end', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <label htmlFor={modeId} style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 600, color: 'var(--tx2)' }}>
                    Mode <span style={{ color: 'var(--tx3)', fontWeight: 400 }}>(optional)</span>
                  </label>
                  <Popover open={modeMenuOpen && !saving} onOpenChange={setModeMenuOpen} className="block w-full">
                    <PopoverTrigger asChild>
                      <button ref={modeTrigger} id={modeId} type="button" disabled={saving}
                        aria-haspopup="listbox" aria-expanded={modeMenuOpen && !saving}
                        style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          width: '100%', height: 40, padding: '0 12px', borderRadius: 12,
                          background: settingMode || modeMenuOpen ? 'color-mix(in srgb, var(--blue) 10%, var(--bg1solid))' : 'var(--bg2)',
                          border: `1px solid ${modeMenuOpen ? 'var(--blue)' : 'var(--bd)'}`,
                          fontSize: 13, color: 'var(--tx)', cursor: saving ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {STOCK_MODES.find(mode => mode.value === settingMode)?.label || 'Select mode'}
                        <ChevronDown size={15} style={{ color: 'var(--blue)', transform: modeMenuOpen ? 'rotate(180deg)' : undefined }} />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent sideOffset={4} className="z-[10030] p-1.5">
                      <div role="listbox" aria-label="Mode" style={{ width: `min(${modeTrigger.current?.offsetWidth - 14 || 240}px, calc(100vw - 30px))` }}>
                        {STOCK_MODES.map(({ value, label }, index) => {
                          const selected = settingMode === value;
                          return (
                            <button key={value} type="button" role="option" aria-selected={selected} autoFocus={selected || (!settingMode && index === 0)}
                              onKeyDown={(event) => { if (event.key === 'Escape') modeTrigger.current?.focus(); }}
                              onClick={() => {
                                setSettingMode(value);
                                setModeMenuOpen(false);
                                modeTrigger.current?.focus();
                              }}
                              style={{
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                width: '100%', padding: '9px 10px', borderRadius: 8, border: 0,
                                background: selected ? 'color-mix(in srgb, var(--blue) 16%, var(--bg1solid))' : 'transparent',
                                color: 'var(--tx)', fontSize: 13, textAlign: 'left', cursor: 'pointer',
                              }}
                            >
                              {label} {selected && <Check size={14} style={{ color: 'var(--blue)' }} />}
                            </button>
                          );
                        })}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
                {settingMode && (
                  <button type="button" disabled={saving} onClick={() => setSettingMode('')}
                    aria-label="Clear mode"
                    style={{
                      height: 40, padding: '0 12px', borderRadius: 9, background: 'var(--bg2)',
                      border: '1px solid var(--bd)', color: 'var(--tx2)', fontSize: 12,
                      cursor: saving ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {isDoor && (
              <DoorAlertRules mode={doorAlertMode} onModeChange={setDoorAlertMode}
                notification={doorNotification} onNotificationChange={setDoorNotification}
                saving={saving} />
            )}

            {isStack && (
              <div style={{ display: 'grid', gap: 14, border: '1px solid var(--bd)', borderRadius: 12, padding: 14, background: 'var(--bg2)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--tx)' }}>Cans Stack rules</div>
                <div style={{ display: 'grid', gap: 6, fontSize: 11, fontWeight: 600, color: 'var(--tx2)' }}>
                  Maximum allowed layers
                  <input type="number" min="1" step="1" value={layers} disabled={saving} onChange={e => { setLayers(e.target.value); setErrors(er => ({ ...er, layers: false })); }} style={{ width: '100%', boxSizing: 'border-box', height: 40, padding: '0 12px', background: 'var(--bg1solid)', color: 'var(--tx)', fontSize: 13, border: `1px solid ${errors.layers ? '#ef4444' : 'var(--bd)'}`, borderRadius: 9 }} />
                  {errors.layers && <span style={{ color: '#ef4444' }}>Enter a positive whole number.</span>}
                </div>
              </div>
            )}

            {/* Check-In / Check-Out: Line Name + Mode share one card, Line
                Name on top since it names the whole detection. */}
            {isCheckInOut && (
              <div style={{ border: '1px solid var(--bd)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--tx2)', marginBottom: 6 }}>Line Name *</label>
                  <input
                    value={laneName}
                    onChange={e => { setLaneName(e.target.value); setErrors(er => ({ ...er, laneName: false })); }}
                    maxLength={50}
                    placeholder="Enter line name"
                    style={{
                      width: '100%', height: 40, padding: '0 12px', borderRadius: 9, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: `1px solid ${errors.laneName ? 'var(--danger, #ef4444)' : 'var(--bd)'}`,
                      fontSize: 13, color: 'var(--tx)', outline: 'none',
                    }}
                  />
                  {errors.laneName && (
                    <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>Line Name is required.</div>
                  )}
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--tx2)', marginBottom: 6 }}>Mode</label>
                  <select
                    value={checkInOutMode}
                    onChange={e => setCheckInOutMode(e.target.value)}
                    style={{
                      width: '100%', height: 40, padding: '0 12px', borderRadius: 9, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 13, color: 'var(--tx)',
                      outline: 'none', cursor: 'pointer',
                    }}
                  >
                    <option value="entry">Entry</option>
                    <option value="exit">Exit</option>
                    <option value="both">Both</option>
                  </select>
                </div>
              </div>
            )}

          </div>

          <MachineOpsGroups zones={zoneDrafts} enabled={isMachineOps} onUpdateField={updateZoneField} disabled={saving} errors={errors} whatsappApi={whatsappApi} channelOptions={channelOptions} id="save-machine">{(z, i) => (
            <div key={i} style={{ border: '1px solid var(--bd)', borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--tx)' }}>{isMachineOps ? `${z.zone_role === 'indicator' ? 'Indicator Zone' : 'Machine Zone'} (${z.points?.length || 0} points)` : isDoor ? `Door ${i + 1}` : `${areaLabel} ${i + 1}`}</div>
              {!isMachineOps && <div>
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>{isDoor ? 'Door' : areaLabel} Name *</label>
                <input
                  value={z.name}
                  onChange={e => updateZoneField(i, 'name', e.target.value)}
                  maxLength={50}
                  placeholder={`Enter ${areaLabel.toLowerCase()} name`}
                  style={{
                    width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                    background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-name`] ? 'var(--danger, #ef4444)' : 'var(--bd)'}`,
                    fontSize: 12.5, color: 'var(--tx)', outline: 'none',
                  }}
                />
              {errors[`zone-${i}-name`] && (
                  <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{areaLabel} Name is required.</div>
                )}
              </div>}
              {isDoorAccess && <DoorAccessPeopleSelect value={z.allowedPersonIds}
                disabled={saving} error={errors[`zone-${i}-allowedPersonIds`]}
                onChange={value => updateZoneField(i, 'allowedPersonIds', value)} />}
              {isPosture && <div>
                <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Posture</div>
                <PostureSelect value={z.trigger_on || initialSpecialSettings?.trigger_on || 'both'} onChange={value => updateZoneField(i, 'trigger_on', value)} disabled={saving} />
                {(z.trigger_on || initialSpecialSettings?.trigger_on || 'both') !== 'standing' && <>
                  <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', margin: '10px 0 5px' }}>Seat target</div>
                  <SeatTargetSelect value={z.seat_targets || []} onChange={value => updateZoneField(i, 'seat_targets', value)} disabled={saving} />
                </>}
              </div>}
                  {isGenderAge && <TargetGenderSelect id={`save-zone-target-gender-${i}`} value={z.target_gender}
                disabled={saving} onChange={value => updateZoneField(i, 'target_gender', value)} />}
              {isEmotion && <EmotionAlertGroups id={`save-zone-emotion-groups-${i}`} value={z.emotion_alert_groups}
                error={errors[`zone-${i}-emotion_alert_groups`]}
                disabled={saving} onChange={value => updateZoneField(i, 'emotion_alert_groups', value)} />}
              {isPitBarricade && <PitBarricadeFields zone={z} disabled={saving}
                onChange={(field, value) => updateZoneField(i, field, value)}
                errors={errors} errorPrefix={`zone-${i}-`} />}
              {isLighting && <LightingFields value={z} showZoneName={false} disabled={saving}
                onChange={(field, value) => updateZoneField(i, field, value)}
                errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(`zone-${i}-`)).map(([key, value]) => [key.slice(`zone-${i}-`.length), value]))} />}
              {isHygiene && (
                <HygieneZoneFields
                  zone={z}
                  onChange={(field, value) => updateZoneField(i, field, value)}
                  disabled={saving}
                  errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(`zone-${i}-`)).map(([key, value]) => [key.slice(`zone-${i}-`.length), value]))}
                />
              )}
              {specialSettingType === PPE_SETTING_TYPE && <PpeItemsSelect value={z.required_items} alternatives={z.required_alternatives} inherited={initialSpecialSettings} disabled={saving}
                onChange={value => updateZoneField(i, 'required_items', value)}
                onAlternativesChange={value => updateZoneField(i, 'required_alternatives', value)} />}
              {isFireSmoke && (
                <div>
                  <label htmlFor={`fire-outside-zone-enabled-${i}`} style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>
                    Detect Fire Outside Zones
                  </label>
                  <select
                    id={`fire-outside-zone-enabled-${i}`}
                    value={String(z.fireOutsideZoneEnabled ?? false)}
                    onChange={e => updateZoneField(i, 'fireOutsideZoneEnabled', e.target.value === 'true')}
                    disabled={saving}
                    style={{
                      width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: '1px solid var(--bd)',
                      fontSize: 12.5, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                    }}
                  >
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                </div>
              )}
              {isSteelStack && <StackLimitInput value={z.stackLimit} onChange={value => updateZoneField(i, 'stackLimit', value)} error={errors[`zone-${i}-stackLimit`]} disabled={saving} />}
              {isCashMovement && <CashZoneRoleSelect value={z.zone_role} onChange={value => updateZoneField(i, 'zone_role', value)} error={errors[`zone-${i}-role`]} disabled={saving} />}
              {isStockCounting && !isSteelStack && (
                <div>
                  <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Mode</label>
                  <select
                    value={z.activityMode || (isSackLoading ? 'both' : 'all')}
                    onChange={e => updateZoneField(i, 'activityMode', e.target.value)}
                    style={{
                      width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12.5, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                    }}
                  >
                    <option value="loading">Loading</option>
                    <option value="unloading">Unloading</option>
                    <option value={isSackLoading ? "both" : "all"}>{isSackLoading ? "Both" : "All"}</option>
                  </select>
                </div>
              )}
              {!isMachineOps && <WhatsAppRecipientSelect api={whatsappApi} value={z.whatsappRecipientIds} onChange={selected => updateZoneField(i, 'whatsappRecipientIds', selected)} />}
              {showZoneExtras && !isMachineOps && (
              <div>
                {isDoor && <div style={{ fontSize: 10.5, color: 'var(--tx3)', lineHeight: 1.4, marginBottom: 8 }}>Optional Telegram delivery: select a channel, then set its active time range below.</div>}
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>
                  Telegram Channels
                </label>
                <TelegramChannelMultiSelect
                  value={Array.isArray(z.telegramChatIds)
                    ? z.telegramChatIds
                    : (String(z.telegramChatId || '').trim() ? [String(z.telegramChatId).trim()] : [])}
                  options={channelOptions}
                  onChange={(selected) => updateZoneField(i, 'telegramChatIds', selected)}
                  disabled={!channelOptions.length}
                  placeholder="Select Telegram channels"
                  noOptionsLabel="No Telegram channel connected"
                  error={Boolean(errors[`zone-${i}-telegramChatId`])}
                />
                {errors[`zone-${i}-telegramChatId`] && (
                  <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>
                    Please select at least one Telegram channel when a schedule is configured.
                  </div>
                )}
              </div>
              )}
              {showPerZoneMode && (
                <div>
                  <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Mode</label>
                  <select
                    value={z.countMode || 'entry'}
                    onChange={e => updateZoneField(i, 'countMode', e.target.value)}
                    style={{
                      width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12.5, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                    }}
                  >
                    <option value="entry">Entry</option>
                    <option value="exit">Exit</option>
                    <option value="both">Both</option>
                  </select>
                </div>
              )}
              {extraFields.includes('capacity') && (
                <div>
                  <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Capacity *</label>
                  <input
                    type="number"
                    min={0}
                    value={z.capacity}
                    onChange={e => updateZoneField(i, 'capacity', e.target.value)}
                    placeholder="e.g. 10"
                    style={{
                      width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-capacity`] ? 'var(--danger, #ef4444)' : 'var(--bd)'}`, fontSize: 12.5, color: 'var(--tx)', outline: 'none',
                    }}
                  />
                  {errors[`zone-${i}-capacity`] && (
                    <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>Capacity is required.</div>
                  )}
                </div>
              )}
              {isDoor && (
                <DoorAlertDurationInput value={z.threshold} onChange={value => updateZoneField(i, 'threshold', value)} error={errors[`zone-${i}-threshold`]} />
              )}
              {extraFields.includes('threshold') && !isDoor && (
                <ThresholdDurationInput
                  value={z.threshold}
                  onChange={value => updateZoneField(i, 'threshold', value)}
                  error={errors[`zone-${i}-threshold`]}
                />
              )}
              {extraFields.includes('company') && (
                <div>
                  <label style={{ display: 'block', fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Company *</label>
                  <select
                    value={z.company || ''}
                    onChange={e => updateZoneField(i, 'company', e.target.value)}
                    style={{
                      width: '100%', height: 36, padding: '0 11px', borderRadius: 8, boxSizing: 'border-box',
                      background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-company`] ? 'var(--danger, #ef4444)' : 'var(--bd)'}`, fontSize: 12.5, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                    }}
                  >
                    <option value="">Select company</option>
                    {CAR_COMPANIES.map(company => (
                      <option key={company} value={company}>{company}</option>
                    ))}
                  </select>
                  {errors[`zone-${i}-company`] && (
                    <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>Company is required.</div>
                  )}
                </div>
              )}
              {showZoneExtras && !isMachineOps && (
                <>
                  <ZoneScheduleFields
                    value={z.schedule}
                    onChange={schedule => updateZoneField(i, 'schedule', schedule)}
                    disabled={!(Array.isArray(z.telegramChatIds)
                      ? z.telegramChatIds.length
                      : String(z.telegramChatId || '').trim())}
                    disabledMessage="Please select at least one Telegram channel before setting a schedule."
                  />
                  {errors[`zone-${i}-schedule`] && (
                    <div style={{ marginTop: -4, fontSize: 10.5, color: '#ef4444' }}>
                      {errors[`zone-${i}-schedule`]}
                    </div>
                  )}
                </>
              )}
            </div>
          )}</MachineOpsGroups>
        </div>

        <div style={{
          display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '16px 22px 22px',
          borderTop: '1px solid var(--bd)', background: 'var(--bg1solid)', flex: '0 0 auto',
        }}>
          <button
            onClick={onCancel}
            disabled={saving}
            style={{
              height: 38, padding: '0 16px', borderRadius: 9, background: 'var(--bg2)', border: '1px solid var(--bd)',
              fontSize: 12.5, fontWeight: 500, color: 'var(--tx2)', cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            style={{
              height: 38, padding: '0 18px', borderRadius: 9, background: 'linear-gradient(135deg,var(--blue),var(--violet))',
              border: 'none', fontSize: 12.5, fontWeight: 600, color: '#fff', cursor: saving ? 'not-allowed' : 'pointer',
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving ? 'Saving...' : 'Submit'}
          </button>
        </div>
      </div>
    </div>,
    document.fullscreenElement || document.body,
  );
}
