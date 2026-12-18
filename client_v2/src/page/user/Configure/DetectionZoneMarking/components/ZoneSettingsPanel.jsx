import DoorAccessPeopleSelect from './DoorAccessPeopleSelect';
import WhatsAppRecipientSelect from './WhatsAppRecipientSelect';
import { useState } from 'react';
import { ChevronDown, Save, Trash2 } from 'lucide-react';
import PostureSelect from './PostureSelect';
import SeatTargetSelect from './SeatTargetSelect';
import ZoneScheduleFields, { TimezoneField } from '../../ZoneScheduleFields';
import TelegramChannelMultiSelect from './TelegramChannelMultiSelect';
import ThresholdDurationInput from './ThresholdDurationInput';
import StackLimitInput from './StackLimitInput';
import CashZoneRoleSelect from '@/components/CashZoneRoleSelect';
import DoorAlertDurationInput from './DoorAlertDurationInput';
import DoorAlertRules from './DoorAlertRules';
import { CAR_COMPANIES } from '../constants';
import HygieneZoneFields from './HygieneZoneFields';
import PitBarricadeFields from './PitBarricadeFields';
import LightingFields from './LightingFields';
import EmotionAlertGroups from './EmotionAlertGroups';
import MachineOpsGroups from './MachineOpsGroups';
import TargetGenderSelect from './TargetGenderSelect';
import PpeItemsSelect from './PpeItemsSelect';

function normalizeTelegramChannels(channels = []) {
  return (Array.isArray(channels) ? channels : [])
    .filter(channel => channel?.chatId)
    .map(channel => ({
      chatId: String(channel.chatId),
      label:
        channel.channelName ||
        channel.channelTitle ||
        (channel.channelUsername ? `@${channel.channelUsername}` : null) ||
        String(channel.chatId),
    }));
}

export default function ZoneSettingsPanel({
  zones,
  extraFields,
  isLineCrossing = false,
  isCheckInOut = false,
  isStockCounting = false,
  isSteelStack = false,
  isCashMovement = false,
  isSackLoading = false,
  isFireSmoke = false,
  isHygiene = false,
  isPpe = false,
  ppeSettings,
  isLighting = false,
  isPitBarricade = false,
  isEmotion = false,
  isGenderAge = false,
  isMachineOps = false,
  isDoor = false,
  isDoorAccess = false,
  isPosture = false,
  showAlertRules = true,
  doorAlertMode = 'open',
  onDoorAlertModeChange,
  doorNotification = true,
  onDoorNotificationChange,
  laneName = '',
  onLaneNameChange,
  laneNameError = '',
  detectionMode = 'entry',
  onDetectionModeChange,
  onSaveHeader,
  detectionModeSaving = false,
  activeIndex,
  onSetActive,
  onUpdateField,
  onSave,
  onDelete,
  savingIndex,
  canDelete,
  errors = {},
  telegramChannels = [],
  whatsappApi,
}) {
  const [expanded, setExpanded] = useState(null);
  const areaLabel = isDoor ? 'door' : isLineCrossing ? 'line' : 'zone';
  const areaTitle = isMachineOps ? 'Machine Settings' : isDoor ? 'Door Settings' : isLineCrossing ? 'Line Settings' : 'Zone Settings';
  const nameLabel = isDoor || isDoorAccess ? 'Door Name' : isLineCrossing ? 'Line Name' : 'Zone Name';
  // Line Crossing keeps its per-line mode; Check-In / Check-Out has a single
  // detection-wide mode rendered once in the panel header.
  const showPerZoneMode = isLineCrossing;
  const showZoneExtras = true;
  const channelOptions = normalizeTelegramChannels(telegramChannels).map((channel) => ({
    value: channel.chatId,
    label: channel.label,
  }));

  if (zones.length === 0) return null;

  return (
    <div style={{ background: 'var(--bg1)', border: '1px solid var(--bd)', borderRadius: 15, padding: 16 }}>
      <div style={{ fontFamily: 'var(--disp)', fontWeight: 600, fontSize: 14, marginBottom: 5 }}>{areaTitle}</div>
      <div style={{ fontSize: 11, color: 'var(--tx3)', marginBottom: 12 }}>
        {isMachineOps ? 'Each machine has one name, a Machine Zone and an Indicator Zone.' : `${zones.length} ${areaLabel}${zones.length === 1 ? '' : 's'} drawn on this camera for this detection type.`}
      </div>
      {showZoneExtras && (
        <div style={{ marginBottom: 12 }}>
          <TimezoneField />
        </div>
      )}
      {isDoor && (
        <div style={{ marginBottom: 12 }}>
          <DoorAlertRules mode={doorAlertMode} onModeChange={onDoorAlertModeChange}
            notification={doorNotification} onNotificationChange={onDoorNotificationChange}
            saving={savingIndex !== null} onSave={() => onSave(0)} />
        </div>
      )}
      {isCheckInOut && (
        <div style={{ marginBottom: 12, border: '1px solid var(--bd)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Line Name *</label>
            <input
              value={laneName}
              onChange={e => onLaneNameChange?.(e.target.value)}
              maxLength={50}
              placeholder="Enter line name"
              style={{
                width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                background: 'var(--bg2)', border: `1px solid ${laneNameError ? '#ef4444' : 'var(--bd)'}`, fontSize: 12, color: 'var(--tx)', outline: 'none',
              }}
            />
            {laneNameError && (
              <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{laneNameError}</div>
            )}
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Mode</label>
            <select
              value={detectionMode}
              disabled={detectionModeSaving}
              onChange={e => onDetectionModeChange?.(e.target.value)}
              style={{
                width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12, color: 'var(--tx)',
                outline: 'none', cursor: detectionModeSaving ? 'wait' : 'pointer', opacity: detectionModeSaving ? 0.7 : 1,
              }}
            >
              <option value="entry">Entry</option>
              <option value="exit">Exit</option>
              <option value="both">Both</option>
            </select>
          </div>
          <button
            onClick={() => onSaveHeader?.()}
            disabled={detectionModeSaving}
            style={{
              alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 12px',
              borderRadius: 7, background: 'var(--blue)', border: 'none', fontSize: 11.5, fontWeight: 600, color: '#fff',
              cursor: detectionModeSaving ? 'not-allowed' : 'pointer', opacity: detectionModeSaving ? 0.6 : 1,
            }}
          >
            <Save size={12} /> {detectionModeSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <MachineOpsGroups zones={zones} enabled={isMachineOps} onUpdateField={onUpdateField} disabled={savingIndex !== null} errors={errors} whatsappApi={whatsappApi} channelOptions={channelOptions} id="machine-settings">{(z, i) => {
          const isOpen = expanded === i;
          return (
            <div
              key={i}
              style={{ border: '1px solid var(--bd)', borderRadius: 10, overflow: 'hidden' }}
              onMouseEnter={() => onSetActive(i)}
              onMouseLeave={() => onSetActive(null)}
            >
              <div
                onClick={() => setExpanded(isOpen ? null : i)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px', cursor: 'pointer',
                  background: activeIndex === i ? 'rgba(245,158,11,.1)' : 'transparent',
                }}
              >
                <ChevronDown size={14} style={{ color: 'var(--tx3)', transform: isOpen ? 'none' : 'rotate(-90deg)', transition: 'transform .15s', flexShrink: 0 }} />
                <span style={{ fontSize: 12.5, fontWeight: 500, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isMachineOps ? `${z.zone_role === 'indicator' ? 'Indicator Zone' : 'Machine Zone'} (${z.points?.length || 0} points)` : z.name}</span>
                {canDelete && (
                  <span
                    onClick={(e) => { e.stopPropagation(); onDelete(i); }}
                    title="Delete this zone"
                    style={{ display: 'flex', color: '#ef4444', cursor: 'pointer', opacity: savingIndex === i ? 0.5 : 1 }}
                  >
                    <Trash2 size={14} />
                  </span>
                )}
              </div>
              {isOpen && (
                <div style={{ padding: '10px 11px', borderTop: '1px solid var(--bd)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {!isMachineOps && <div>
                    <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>{nameLabel} *</label>
                    <input
                      value={z.name}
                      onChange={e => onUpdateField(i, 'name', e.target.value)}
                      maxLength={50}
                      style={{
                        width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                        background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-name`] ? '#ef4444' : 'var(--bd)'}`, fontSize: 12, color: 'var(--tx)', outline: 'none',
                      }}
                    />
                    {errors[`zone-${i}-name`] && (
                      <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{errors[`zone-${i}-name`]}</div>
                    )}
                  </div>}
                  {isPosture && <div>
                    <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Posture</div>
                    <PostureSelect value={z.trigger_on || 'both'} onChange={value => onUpdateField(i, 'trigger_on', value)} disabled={savingIndex !== null} />
                    {(z.trigger_on || 'both') !== 'standing' && <>
                      <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--tx3)', margin: '10px 0 5px' }}>Seat target</div>
                      <SeatTargetSelect value={z.seat_targets || []} onChange={value => onUpdateField(i, 'seat_targets', value)} disabled={savingIndex !== null} />
                    </>}
                  </div>}
                  {isFireSmoke && (
                    <div>
                      <label htmlFor={`zone-fire-outside-enabled-${i}`} style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>
                        Detect Fire Outside Zones
                      </label>
                      <select
                        id={`zone-fire-outside-enabled-${i}`}
                        value={String(z.fireOutsideZoneEnabled ?? false)}
                        onChange={e => onUpdateField(i, 'fireOutsideZoneEnabled', e.target.value === 'true')}
                        disabled={savingIndex === i}
                        style={{
                          width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                          background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                        }}
                      >
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                      </select>
                    </div>
                  )}
                  {isDoorAccess && <DoorAccessPeopleSelect value={z.allowedPersonIds}
                    disabled={savingIndex === i} error={errors[`zone-${i}-allowedPersonIds`]}
                    onChange={value => onUpdateField(i, 'allowedPersonIds', value)} />}
                  {isGenderAge && <TargetGenderSelect id={`zone-target-gender-${i}`} value={z.target_gender}
                    disabled={savingIndex === i} onChange={value => onUpdateField(i, 'target_gender', value)} />}
                  {isEmotion && <EmotionAlertGroups id={`zone-emotion-groups-${i}`} value={z.emotion_alert_groups}
                    error={errors[`zone-${i}-emotion_alert_groups`]}
                    disabled={savingIndex === i} onChange={value => onUpdateField(i, 'emotion_alert_groups', value)} />}
                  {isPitBarricade && <PitBarricadeFields zone={z} disabled={savingIndex === i}
                    onChange={(field, value) => onUpdateField(i, field, value)}
                    errors={errors} errorPrefix={`zone-${i}-`} />}
                  {isLighting && <LightingFields value={z} showZoneName={false} disabled={savingIndex === i}
                    onChange={(field, value) => onUpdateField(i, field, value)}
                    errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(`zone-${i}-`)).map(([key, value]) => [key.slice(`zone-${i}-`.length), value]))} />}
                  {isHygiene && (
                    <HygieneZoneFields
                      zone={z}
                      onChange={(field, value) => onUpdateField(i, field, value)}
                      disabled={savingIndex === i}
                      errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(`zone-${i}-`)).map(([key, value]) => [key.slice(`zone-${i}-`.length), value]))}
                    />
                  )}
                  {isPpe && <PpeItemsSelect value={z.required_items} alternatives={z.required_alternatives} inherited={ppeSettings} disabled={savingIndex !== null}
                    onChange={value => onUpdateField(i, 'required_items', value)}
                    onAlternativesChange={value => onUpdateField(i, 'required_alternatives', value)} />}
                  {isSteelStack && <StackLimitInput value={z.stackLimit} onChange={value => onUpdateField(i, 'stackLimit', value)} error={errors[`zone-${i}-stackLimit`]} disabled={savingIndex === i} />}
                  {isCashMovement && <CashZoneRoleSelect value={z.zone_role} onChange={value => onUpdateField(i, 'zone_role', value)} error={errors[`zone-${i}-role`]} disabled={savingIndex === i} />}
                  {isStockCounting && !isSteelStack && (
                    <div>
                      <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Mode</label>
                      <select
                        value={z.activityMode || (isSackLoading ? 'both' : 'all')}
                        onChange={e => onUpdateField(i, 'activityMode', e.target.value)}
                        style={{
                          width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                          background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                        }}
                      >
                        <option value="loading">Loading</option>
                        <option value="unloading">Unloading</option>
                        <option value={isSackLoading ? "both" : "all"}>{isSackLoading ? "Both" : "All"}</option>
                      </select>
                    </div>
                  )}
                  {showAlertRules && !isMachineOps && <WhatsAppRecipientSelect api={whatsappApi} value={z.whatsappRecipientIds} onChange={selected => onUpdateField(i, 'whatsappRecipientIds', selected)} />}
                  {showAlertRules && showZoneExtras && !isMachineOps && (
                  <div>
                    <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>
                      Telegram Channels
                    </label>
                    <TelegramChannelMultiSelect
                      value={Array.isArray(z.telegramChatIds)
                        ? z.telegramChatIds
                        : (String(z.telegramChatId || '').trim() ? [String(z.telegramChatId).trim()] : [])}
                      options={channelOptions}
                      onChange={(selected) => onUpdateField(i, 'telegramChatIds', selected)}
                      disabled={!channelOptions.length}
                      placeholder="Select Telegram channels"
                      noOptionsLabel="No Telegram channel connected"
                      error={Boolean(errors[`zone-${i}-telegramChatId`])}
                    />
                    {errors[`zone-${i}-telegramChatId`] && (
                      <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{errors[`zone-${i}-telegramChatId`]}</div>
                    )}
                  </div>
                  )}
                  {showPerZoneMode && (
                    <div>
                      <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Mode</label>
                      <select
                        value={z.countMode || 'entry'}
                        onChange={e => onUpdateField(i, 'countMode', e.target.value)}
                        style={{
                          width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                          background: 'var(--bg2)', border: '1px solid var(--bd)', fontSize: 12, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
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
                      <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Capacity *</label>
                      <input
                        type="number"
                        min={0}
                        value={z.capacity}
                        onChange={e => onUpdateField(i, 'capacity', e.target.value)}
                        placeholder="e.g. 10"
                        style={{
                          width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                          background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-capacity`] ? '#ef4444' : 'var(--bd)'}`, fontSize: 12, color: 'var(--tx)', outline: 'none',
                        }}
                      />
                      {errors[`zone-${i}-capacity`] && (
                        <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{errors[`zone-${i}-capacity`]}</div>
                      )}
                    </div>
                  )}
                  {isDoor && (
                    <DoorAlertDurationInput value={z.threshold} onChange={value => onUpdateField(i, 'threshold', value)} error={errors[`zone-${i}-threshold`]} compact />
                  )}
                  {extraFields.includes('threshold') && !isDoor && (
                    <ThresholdDurationInput
                      value={z.threshold}
                      onChange={value => onUpdateField(i, 'threshold', value)}
                      error={errors[`zone-${i}-threshold`]}
                      compact
                    />
                  )}
                  {extraFields.includes('company') && (
                    <div>
                      <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--tx3)', marginBottom: 5 }}>Company *</label>
                      <select
                        value={z.company || ''}
                        onChange={e => onUpdateField(i, 'company', e.target.value)}
                        style={{
                          width: '100%', height: 34, padding: '0 10px', borderRadius: 8, boxSizing: 'border-box',
                          background: 'var(--bg2)', border: `1px solid ${errors[`zone-${i}-company`] ? '#ef4444' : 'var(--bd)'}`, fontSize: 12, color: 'var(--tx)', outline: 'none', cursor: 'pointer',
                        }}
                      >
                        <option value="">Select company</option>
                        {CAR_COMPANIES.map(company => (
                          <option key={company} value={company}>{company}</option>
                        ))}
                      </select>
                      {errors[`zone-${i}-company`] && (
                        <div style={{ marginTop: 5, fontSize: 10.5, color: '#ef4444' }}>{errors[`zone-${i}-company`]}</div>
                      )}
                    </div>
                  )}
                  {showAlertRules && showZoneExtras && !isMachineOps && (
                    <>
                      <ZoneScheduleFields
                        value={z.schedule}
                        onChange={schedule => onUpdateField(i, 'schedule', schedule)}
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
                  <button
                    onClick={() => onSave(i)}
                    disabled={savingIndex === i}
                    style={{
                      alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 12px',
                      borderRadius: 7, background: 'var(--blue)', border: 'none', fontSize: 11.5, fontWeight: 600, color: '#fff',
                      cursor: savingIndex === i ? 'not-allowed' : 'pointer', opacity: savingIndex === i ? 0.6 : 1,
                    }}
                  >
                    <Save size={12} /> {savingIndex === i ? 'Saving...' : 'Save'}
                  </button>
                </div>
              )}
            </div>
          );
        }}</MachineOpsGroups>
      </div>
    </div>
  );
}
