import { useState } from 'react';
import { toast } from 'sonner';
import { createDetectionSetting, updateDetectionSetting } from '@/helpers/configure';
import { ANONYMOUS_TRACKING, DEFAULT_PERSON_CONFIDENCE } from '@/lib/personMovement';

export default function PersonTrackingOptions({ camera, setting, canEdit, onSave, busy }) {
  const [threshold, setThreshold] = useState(null);
  const [saving, setSaving] = useState(false);
  const value = threshold ?? String(setting?.settings?.person_threshold ?? DEFAULT_PERSON_CONFIDENCE);
  const hasZones = Boolean(setting?.settings?.referencePoints?.[camera._id]?.length);
  const nvrId = camera.nvrId?._id || camera.nvrId;

  const save = async (settings) => {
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
      setThreshold(null);
      toast.success('Tracking settings saved');
    } catch (error) {
      toast.error(error?.response?.data?.body?.message || error.message || 'Could not save tracking settings.');
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canEdit || saving || busy;
  const confidence = Number(value);
  return (
    <div className="mb-3 flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs text-[var(--tx2)]">
        Person confidence
        <input
          className="h-9 w-32 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-2 text-sm"
          type="number" min="0" max="1" step="0.01"
          value={value} onChange={(event) => setThreshold(event.target.value)} disabled={disabled}
        />
      </label>
      <button type="button" className="h-9 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 text-xs disabled:opacity-50"
        disabled={disabled || !threshold || !Number.isFinite(confidence) || confidence < 0 || confidence > 1}
        onClick={() => save({ person_threshold: confidence })}>
        Save confidence
      </button>
      {hasZones && (
        <button type="button" className="h-9 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-3 text-xs disabled:opacity-50"
          disabled={disabled} onClick={() => save({
            referencePoints: { ...setting.settings.referencePoints, [camera._id]: [] },
            zone_configs: [],
          })}>
          Use full frame
        </button>
      )}
    </div>
  );
}
