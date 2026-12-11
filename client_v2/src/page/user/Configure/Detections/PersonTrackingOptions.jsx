import { useState } from 'react';
import { toast } from 'sonner';
import { createDetectionSetting, getChannels, updateDetectionSetting } from '@/helpers/configure';
import { ANONYMOUS_TRACKING } from '@/lib/personMovement';

const THEFT_ROLES = { billing: 'Billing counter', store: 'Store floor' };
const fieldClass = 'h-10 w-full rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 text-sm font-normal text-[var(--tx)] focus-visible:outline-2 focus-visible:outline-[var(--blue)]';
const buttonClass = 'h-[38px] rounded-lg px-4 text-xs font-semibold disabled:opacity-50';

async function warnIfTheftRolesAreIncomplete(cameraId, savedRole, trackingEnabled) {
  const roles = new Set(trackingEnabled && savedRole !== 'off' ? [savedRole] : []);
  let skip = 0;
  do {
    const { channels, total } = await getChannels({ skip, engines: ANONYMOUS_TRACKING });
    for (const channel of channels) {
      const tracking = channel.detections?.[ANONYMOUS_TRACKING];
      if (channel._id === cameraId || !tracking?.enabled) continue;
      const settings = tracking.id?.settings;
      const role = settings?.theftByCamera?.[channel._id]?.theft_role ?? settings?.theft_role;
      if (role && role !== 'off') roles.add(role);
    }
    if (roles.has('billing') && roles.has('store')) return;
    skip += channels.length;
    if (!channels.length || skip >= total) break;
  } while (true);
  if (roles.size || savedRole !== 'off') {
    toast.warning('Theft alert needs at least one Billing counter camera and one Store floor camera.');
  }
}

export default function PersonTrackingOptions({ camera, setting, trackingEnabled, canEdit, onSave, onClose, busy, inline = false }) {
  const [theftDraft, setTheftDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const nvrId = camera.nvrId?._id || camera.nvrId;
  const storedTheft = setting?.settings?.theftByCamera?.[camera._id] ?? setting?.settings;
  const theft = {
    theft_role: storedTheft?.theft_role ?? 'off',
    severity: storedTheft?.severity ?? 'high',
    trigger_notification: storedTheft?.trigger_notification ?? true,
    ...theftDraft,
  };
  const changeTheft = (changes) => {
    const nextTheft = { ...theft, ...changes };
    setTheftDraft(nextTheft);
    if (inline) {
      void save({ theftByCamera: { [camera._id]: nextTheft } }, nextTheft);
    }
  };

  const save = async (settings, theftForWarning = theft) => {
    if (!canEdit || busy || saving) return;
    setSaving(true);
    try {
      if (setting?._id) {
        await updateDetectionSetting(setting._id, { settings });
      } else {
        const result = await createDetectionSetting({
          name: 'Person Movement Without Face Auth',
          settingType: ANONYMOUS_TRACKING,
          NVRId: nvrId,
          channelId: [camera._id],
          enabled: true,
          settings,
          alerts: [],
        });
        if (!result?.savedDetectionSettings?.saved?.length) throw new Error('Could not link the tracking settings to this camera.');
      }
      await onSave();
      void warnIfTheftRolesAreIncomplete(camera._id, theftForWarning.theft_role, trackingEnabled).catch(() => {});
      toast.success('Tracking settings saved');
      onClose?.();
    } catch (error) {
      toast.error(error?.response?.data?.body?.message || error.message || 'Could not save tracking settings.');
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canEdit || saving || busy;
  const hasChanges = theftDraft !== null;

  const submit = (event) => {
    event.preventDefault();
    if (disabled || !hasChanges) return;
    void save({
      ...(theftDraft && { theftByCamera: { [camera._id]: theft } }),
    });
  };

  return (
    <form onSubmit={submit}>
      <fieldset disabled={disabled}
        className={`grid min-w-0 gap-3 text-xs font-semibold text-[var(--tx2)] ${inline ? 'pt-1' : 'px-5 pb-5 pt-1 sm:px-[22px]'}`}>
        {!inline && <p className="rounded-lg bg-[var(--bg2)] px-3 py-2.5 font-normal">
          Person tracking is <strong>{trackingEnabled ? 'on' : 'off'}</strong>. Use the switch above to turn it {trackingEnabled ? 'off' : 'on'}.
        </p>}
        {trackingEnabled && <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-[var(--tx)]">Theft alert</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {Object.entries(THEFT_ROLES).map(([role, label]) => (
              <label key={role} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm font-medium text-[var(--tx)]">
                <input type="radio" className="size-4 accent-[var(--blue)]" name={`theft-role-${camera._id}`}
                  value={role} checked={theft.theft_role === role}
                  onChange={() => changeTheft({ theft_role: role })} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>}
        {trackingEnabled && theft.theft_role !== 'off' && (
          <div>
            <label className="grid gap-1.5 sm:max-w-60">
              Severity
              <select className={fieldClass} value={theft.severity}
                onChange={event => changeTheft({ severity: event.target.value })}>
                <option value="low">Low</option>
                <option value="moderate">Moderate</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>
        )}
      </fieldset>
      {!inline && <div className="flex justify-end gap-2 border-t border-[var(--bd)] px-5 py-4 sm:px-[22px]">
        <button type="button" onClick={onClose} disabled={saving}
          className={`${buttonClass} border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)]`}>
          Cancel
        </button>
        <button type="submit" disabled={disabled || !hasChanges}
          className={`${buttonClass} bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white`}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </div>}
    </form>
  );
}
