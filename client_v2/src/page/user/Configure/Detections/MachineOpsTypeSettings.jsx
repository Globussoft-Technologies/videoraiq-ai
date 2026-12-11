import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';
import { toast } from 'sonner';
import { createDetectionSetting, updateDetectionSetting } from '../../../../helpers/configure';
import { MACHINE_OPS_SETTING_TYPE, ROLLER_MACHINE_TYPE } from '../../../../helpers/machineOpsDetection?v=roller-export-1';
import { getTelegramLinkCode } from '../../../../helpers/telegram';
import { whatsappRequest } from '../../../../helpers/whatsapp';
import { useApi } from '../../../../hooks/useApi';
import { IS_FLO_MATTRESS } from '@/lib/featureFlags';
import MachineOpsNotifications from '../DetectionZoneMarking/components/MachineOpsNotifications';
import { buildScheduleFields, emptySchedule, scheduleError, scheduleFromConfig } from '../ZoneScheduleFields';

const field = 'mt-1 block w-full rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-sm text-[var(--tx)]';
const label = 'block text-xs font-semibold text-[var(--tx2)]';
const selectField = `${field} appearance-none pr-9 enabled:cursor-pointer enabled:hover:border-[var(--blue)] disabled:cursor-not-allowed disabled:opacity-60`;
const dialogField = "mt-1.5 block h-10 w-full rounded-[9px] border border-[var(--bd)] bg-[var(--bg2)] px-3 text-[13px] text-[var(--tx)] outline-none focus:border-[var(--blue)] disabled:opacity-60";
const dialogLabel = "block text-[11px] font-semibold text-[var(--tx2)]";
const selectIcon = 'pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--tx2)]';

export function MachineOpsTypePicker({ machineType, onTypeChange, canEdit }) {
  const machineTypeId = useId();
  return (
    <div className="mb-3 max-w-xs">
      <label className={label} htmlFor={machineTypeId}>Machine Type</label>
      <div className="relative">
        <select id={machineTypeId} className={selectField} value={machineType}
          onChange={(event) => onTypeChange(event.target.value)} disabled={!canEdit}>
          <option value="">Machine and Indicator Zones</option>
          <option value={ROLLER_MACHINE_TYPE}>Roller</option>
        </select>
        <ChevronDown size={16} className={selectIcon} aria-hidden="true" />
      </div>
    </div>
  );
}

export default function MachineOpsTypeSettings({ zones, camera, setting, onCancel, onSaved, canEdit }) {
  const stored = setting?.settings;
  const savedRoller = stored?.machine_type === ROLLER_MACHINE_TYPE;
  const formRef = useRef(null);
  const savingRef = useRef(false);
  const [machineName, setMachineName] = useState(savedRoller ? stored.machine_name || '' : '');
  const [absenceThreshold, setAbsenceThreshold] = useState(savedRoller ? stored.absence_threshold_sec ?? 20 : 20);
  const [severity, setSeverity] = useState(savedRoller ? stored.levelOfImportance || 'low' : 'low');
  const [alertSettings, setAlertSettings] = useState(() => {
    const config = savedRoller ? stored : {};
    const chatIds = config.telegramChatIds?.length ? config.telegramChatIds : [config.telegramChatId].filter(Boolean);
    const whatsappRecipientIds = config.whatsappRecipientIds?.map(id => String(id?._id || id));
    return {
      // An existing enabled configuration can still use account-level WhatsApp routing.
      whatsappRecipientIds: whatsappRecipientIds ?? (config.trigger_notification === true ? undefined : []),
      telegramChatIds: chatIds.map(String),
      schedule: scheduleFromConfig(config.schedule),
    };
  });
  const [saving, setSaving] = useState(false);
  const disabled = saving || !canEdit;
  const whatsappApi = useApi(() => whatsappRequest('recipient-options'), [], { enabled: !IS_FLO_MATTRESS });
  const telegramApi = useApi(getTelegramLinkCode, []);
  const telegramOptions = (telegramApi.data?.linkedChannels || [])
    .filter(channel => channel?.chatId && channel.active !== false)
    .map(channel => ({
      value: String(channel.chatId),
      label: channel.channelName || channel.channelTitle || (channel.channelUsername ? `@${channel.channelUsername}` : String(channel.chatId)),
    }));

  const changeAlertSetting = (key, value) => {
    setAlertSettings(previous => ({
      ...previous,
      [key]: value,
      ...(key === 'telegramChatIds' && !value.length ? { schedule: emptySchedule() } : {}),
    }));
  };

  const save = async () => {
    if (savingRef.current || !canEdit || !formRef.current?.reportValidity()) return false;
    if (!machineName.trim()) {
      toast.error('Enter a machine name to save Roller settings.');
      return false;
    }
    const { schedule, telegramChatIds, whatsappRecipientIds } = alertSettings;
    const scheduleFields = telegramChatIds.length ? buildScheduleFields(schedule) : {};
    if (telegramChatIds.length) {
      const hasTime = [schedule.from, schedule.to].some(time => time.hour || time.minute || time.meridiem);
      if (hasTime && (!scheduleFields.startTime || !scheduleFields.endTime)) {
        toast.error('Select both start and end times for the Telegram schedule.');
        return false;
      }
      const invalidSchedule = scheduleError(schedule);
      if (invalidSchedule) {
        toast.error(invalidSchedule);
        return false;
      }
    }
    const settings = {
      machine_type: ROLLER_MACHINE_TYPE,
      zones,
      absence_threshold_sec: Number(absenceThreshold),
      machine_name: machineName.trim(),
      levelOfImportance: severity,
      trigger_notification: whatsappRecipientIds === undefined || whatsappRecipientIds.length > 0 || telegramChatIds.length > 0,
      whatsappRecipientIds,
      telegramChatIds,
      telegramChatId: telegramChatIds[0] || null,
      schedule: scheduleFields,
    };
    savingRef.current = true;
    setSaving(true);
    try {
      let savedSetting;
      if (setting?._id) {
        await updateDetectionSetting(setting._id, { settings });
        savedSetting = { ...setting, settings: { ...stored, ...settings } };
      } else {
        const nvrId = camera.nvrId?._id || camera.nvrId;
        if (typeof nvrId !== 'string' || !nvrId) throw new Error('Camera NVR is unavailable.');
        const result = await createDetectionSetting({
          name: 'Machine Operations Detection',
          settingType: MACHINE_OPS_SETTING_TYPE,
          NVRId: nvrId,
          channelId: [camera._id],
          enabled: false,
          settings,
          alerts: [],
        });
        const saved = result?.savedDetectionSettings;
        savedSetting = saved?.saved?.[0]?.detection;
        if (!savedSetting?._id) throw new Error(saved?.skipped?.[0]?.reason || 'The camera setting could not be saved.');
      }
      onSaved(savedSetting);
      toast.success('Roller settings saved');
      return true;
    } catch (error) {
      const body = error?.response?.data?.body;
      toast.error(body?.error || body?.message || error.message || 'Could not save Roller settings.');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    void save();
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-[rgba(6,9,15,.6)] p-5">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={(event) => {
        if (event.key === 'Escape' && !saving) onCancel();
      }} role="dialog" aria-modal="true" aria-labelledby="roller-save-title"
        className="flex max-h-[calc(100vh-72px)] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[var(--bd2)] bg-[var(--bg1solid)] shadow-[0_24px_64px_rgba(0,0,0,.45)]">
        <div className="flex items-start justify-between gap-3 px-[22px] pb-4 pt-[22px]">
          <h3 id="roller-save-title" className="text-[15.5px] font-semibold">Save Detection Area</h3>
          <button type="button" aria-label="Close" disabled={saving} onClick={onCancel} className="text-[var(--tx3)] enabled:cursor-pointer disabled:cursor-not-allowed">
            <X size={17} />
          </button>
        </div>
        <div className="min-h-0 space-y-3.5 overflow-y-auto overscroll-contain px-[22px] pb-4">
          <label className={dialogLabel}>
            Machine Name
            <input className={dialogField} value={machineName} onChange={(event) => setMachineName(event.target.value)}
              placeholder="Enter machine name" autoFocus required disabled={disabled} />
          </label>
          <label className={dialogLabel}>
            Severity
            <select className={`${dialogField} enabled:cursor-pointer`} value={severity}
              onChange={(event) => setSeverity(event.target.value)} disabled={disabled}>
              <option value="low">Low</option>
              <option value="moderate">Moderate</option>
              <option value="high">High</option>
            </select>
          </label>
          <label className={dialogLabel}>
            Person Absence Threshold (seconds)
            <input className={dialogField} type="number" min={1} step={1} required disabled={disabled}
              value={absenceThreshold} onChange={(event) => setAbsenceThreshold(event.target.value)} />
          </label>
          {zones.length > 0 ? (
            <ol className="space-y-2" aria-label="Person Absent zones">
              {zones.map((zone, index) => (
                <li key={index} className="rounded-xl border border-[var(--bd)] px-3.5 py-2.5 text-xs font-bold text-[var(--tx)]">
                  Person Absent Zone {index + 1} ({zone.length} points)
                </li>
              ))}
            </ol>
          ) : <p className="text-xs text-[var(--tx3)]">No zones to save.</p>}
          <MachineOpsNotifications zone={alertSettings} onChange={changeAlertSetting} whatsappApi={whatsappApi}
            channelOptions={telegramOptions} disabled={disabled} scheduleLabel="Telegram schedule" />
        </div>
        <div className="flex shrink-0 justify-end gap-2.5 border-t border-[var(--bd)] px-[22px] pb-[22px] pt-4">
          <button type="button" onClick={onCancel} disabled={saving}
            className="h-[38px] rounded-[9px] border border-[var(--bd)] bg-[var(--bg2)] px-4 text-xs font-medium text-[var(--tx2)] enabled:cursor-pointer disabled:cursor-not-allowed">
            Cancel
          </button>
          <button type="submit" disabled={disabled}
            className="h-[38px] rounded-[9px] bg-[linear-gradient(135deg,var(--blue),var(--violet))] px-[18px] text-xs font-semibold text-white enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-70">
            {saving ? 'Saving...' : 'Submit'}
          </button>
        </div>
      </form>
    </div>,
    document.fullscreenElement || document.body,
  );
}
