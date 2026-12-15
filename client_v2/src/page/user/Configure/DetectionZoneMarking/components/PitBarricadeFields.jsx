const fields = [
  { key: 'pit_interval_sec', label: 'Check interval (seconds)', min: 1, step: 1 },
  { key: 'pit_min_confidence', label: 'Minimum confidence (0–1)', min: 0, max: 1, step: 'any' },
];

export default function PitBarricadeFields({ zone, onChange, disabled, errors, errorPrefix }) {
  return (
    <div className="grid gap-2">
      {fields.map(({ key, label, ...bounds }) => (
        <label key={key} className="grid gap-1 text-xs text-[var(--tx2)]">
          {label}
          <input
            type="number"
            {...bounds}
            value={zone[key] ?? ''}
            onChange={event => onChange(key, event.target.value === '' ? '' : event.target.valueAsNumber)}
            disabled={disabled}
            aria-invalid={Boolean(errors[errorPrefix + key])}
            className="rounded-lg border border-[var(--bd)] bg-[var(--bg2)] px-2 py-1.5 text-[var(--tx)]"
          />
          {errors[errorPrefix + key] && <span role="alert" className="text-red-500">{errors[errorPrefix + key]}</span>}
        </label>
      ))}
      <label className="flex items-center gap-2 text-xs text-[var(--tx2)]">
        <input
          type="checkbox"
          checked={zone.trigger_notification ?? true}
          onChange={event => onChange('trigger_notification', event.target.checked)}
          disabled={disabled}
        />
        Send notifications
      </label>
    </div>
  );
}
