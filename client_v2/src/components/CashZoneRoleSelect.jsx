import { useId } from 'react';
import { CASH_ZONE_ROLE_LABELS } from '@/helpers/cashMovement';

export default function CashZoneRoleSelect({ value, onChange, filter = false, disabled, error }) {
  const id = useId();

  return (
    <div>
      {!filter && <label htmlFor={id} className="mb-1 block text-xs font-semibold text-[var(--tx3)]">Zone Role *</label>}
      <select
        id={id}
        aria-label={filter ? 'Filter by zone role' : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value || ''}
        onChange={event => onChange(event.target.value)}
        disabled={disabled}
        className={`h-9 rounded-lg border bg-[var(--bg2)] px-3 text-xs text-[var(--tx)] ${filter ? 'min-w-32' : 'w-full'} ${error ? 'border-[var(--crit)]' : 'border-[var(--bd)]'}`}
      >
        <option value="">{filter ? 'All Zone Roles' : 'Select zone role'}</option>
        {Object.entries(CASH_ZONE_ROLE_LABELS).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
      </select>
      {error && <p id={`${id}-error`} className="mt-1 text-xs text-[var(--crit)]">{error}</p>}
    </div>
  );
}
