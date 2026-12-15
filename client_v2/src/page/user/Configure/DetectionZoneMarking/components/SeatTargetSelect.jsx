import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { POSTURE_SEAT_TARGETS } from '../../../../../helpers/postureSeatTargets';

const ACCENT = 'var(--blue, #2563eb)';

// Multi-select (checkbox) dropdown for the objects a seated person may be on.
// Empty selection = any seat.
export default function SeatTargetSelect({ value = [], onChange, disabled = false }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = Array.isArray(value) ? value.filter(item => POSTURE_SEAT_TARGETS.some(o => o.value === item)) : [];
  const allValues = POSTURE_SEAT_TARGETS.map(o => o.value);
  const allSelected = selected.length === allValues.length;

  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    const onKey = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Keep the canonical option order regardless of click order.
  const toggle = option => onChange(allValues.filter(item => (item === option) !== selected.includes(item)));
  const remove = (event, option) => { event.stopPropagation(); onChange(selected.filter(item => item !== option)); };

  return <div ref={rootRef} style={{ position: 'relative' }}>
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-disabled={disabled}
      onClick={() => !disabled && setOpen(current => !current)}
      onKeyDown={e => { if (!disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(current => !current); } }}
      style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 38, padding: '4px 10px 4px 6px', borderRadius: 9, border: `1px solid ${open ? ACCENT : 'var(--bd)'}`, boxShadow: open ? '0 0 0 3px rgba(37,99,235,.12)' : 'none', background: 'var(--bg1solid)', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1, transition: 'border-color 120ms, box-shadow 120ms' }}
    >
      <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 5, minWidth: 0 }}>
        {selected.length ? selected.map(item => {
          const label = POSTURE_SEAT_TARGETS.find(o => o.value === item)?.label;
          return <span key={item} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 6px 0 9px', borderRadius: 6, background: 'var(--bg2)', border: '1px solid var(--bd)', color: 'var(--tx)', fontSize: 12, fontWeight: 600 }}>
            {label}
            {!disabled && <button type="button" aria-label={`Remove ${label}`} onClick={e => remove(e, item)} style={{ display: 'grid', placeItems: 'center', width: 16, height: 16, padding: 0, border: 0, borderRadius: 4, background: 'transparent', color: 'var(--tx3)', cursor: 'pointer' }}><X size={12} /></button>}
          </span>;
        }) : <span style={{ padding: '0 6px', color: 'var(--tx3)', fontSize: 13 }}>Any seat</span>}
      </div>
      <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--tx3)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
    </div>

    {open && <div role="listbox" aria-multiselectable="true" aria-label="Seat target" style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 30, padding: 6, background: 'var(--bg1solid)', border: '1px solid var(--bd2)', borderRadius: 10, boxShadow: '0 12px 28px rgba(0,0,0,.18)' }}>
      {POSTURE_SEAT_TARGETS.map(({ value: option, label }) => {
        const active = selected.includes(option);
        return <div key={option} role="option" aria-selected={active} tabIndex={0}
          onClick={() => toggle(option)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(option); } }}
          onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg2)'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
          style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 7, color: 'var(--tx)', cursor: 'pointer', fontSize: 13, userSelect: 'none' }}>
          <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 16, height: 16, flexShrink: 0, borderRadius: 4, border: `1.5px solid ${active ? ACCENT : 'var(--bd2, var(--bd))'}`, background: active ? ACCENT : 'transparent', transition: 'background 120ms, border-color 120ms' }}>
            {active && <Check size={11} strokeWidth={3} color="#fff" />}
          </span>
          {label}
        </div>;
      })}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, padding: '6px 4px 0', borderTop: '1px solid var(--bd)' }}>
        <button type="button" onClick={() => onChange(allSelected ? [] : allValues)} style={{ border: 0, background: 'transparent', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '4px 6px' }}>
          {allSelected ? 'Clear all' : 'Select all'}
        </button>
        <span style={{ fontSize: 11, color: 'var(--tx3)', padding: '4px 6px' }}>{selected.length ? `${selected.length} selected` : 'Any seat'}</span>
      </div>
    </div>}
  </div>;
}
