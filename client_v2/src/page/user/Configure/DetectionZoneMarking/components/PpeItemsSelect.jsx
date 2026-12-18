import { useId } from 'react';
import MultiSelect from '@/components/MultiSelect';

const PPE_ITEMS = [
  { id: 'head_cap', label: 'Head cap' },
  { id: 'mask', label: 'Mask' },
  { id: 'dangri', label: 'Dangri' },
  { id: 'fr_jacket', label: 'FR Jacket' },
  { id: 'helmet', label: 'Helmet' },
  { id: 'vest', label: 'Vest' },
];

const DEFAULT_PPE_ITEMS = ['helmet', 'vest'];

export default function PpeItemsSelect({ value, alternatives, inherited, onChange, onAlternativesChange, disabled }) {
  const id = useId();
  const mandatory = value?.length ? value : inherited?.required_items ?? DEFAULT_PPE_ITEMS;
  const choices = alternatives ?? inherited?.required_alternatives ?? [];
  return (
    <fieldset disabled={disabled} aria-labelledby={id} style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
      <legend id={id} style={{ fontSize: 11, fontWeight: 600, color: 'var(--tx2)', marginBottom: 5 }}>Required PPE items</legend>
      <MultiSelect
        options={PPE_ITEMS.map(item => ({ ...item, disabled: choices.includes(item.id) }))}
        value={mandatory}
        onChange={items => { if (items.length) onChange(items); }}
        disabled={disabled}
        placeholder="Select PPE items"
        searchable={false}
        inlinePanel
        wrapSelection
      />
      <div role="group" aria-labelledby={`${id}-alternatives`} aria-describedby={`${id}-hint`}
        className="mt-3 grid min-w-0 gap-2 rounded-xl border border-[var(--bd)] bg-[var(--bg2)] p-3">
        <div>
          <p id={`${id}-alternatives`} className="text-xs font-semibold text-[var(--tx)]">Required PPE Alternatives</p>
          <p id={`${id}-hint`} className="mt-1 text-xs text-[var(--tx2)]">Wear at least one of the selected items.</p>
        </div>
        <MultiSelect
          options={PPE_ITEMS.map(item => ({ ...item, disabled: mandatory.includes(item.id) }))}
          value={choices}
          onChange={onAlternativesChange}
          disabled={disabled}
          ariaLabel="Required PPE Alternatives"
          placeholder="Select PPE alternatives"
          searchable={false}
          inlinePanel
          wrapSelection
        />
      </div>
    </fieldset>
  );
}
