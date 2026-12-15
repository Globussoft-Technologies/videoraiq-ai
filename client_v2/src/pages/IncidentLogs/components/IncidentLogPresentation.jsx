import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export const IncidentCardRow = ({ icon: Icon, label, value, valueClassName = '', valueStyle }) => (
  <div className="flex items-center gap-2 text-xs min-w-0">
    <Icon className="w-4 h-4 text-[var(--tx2)] shrink-0" />
    <span className="font-semibold text-[var(--tx)] text-[9.5px] uppercase tracking-wider shrink-0">
      {label}
    </span>
    <span
      className={`text-[var(--tx2)] font-medium text-[11.5px] truncate flex-1 text-right min-w-0 ${valueClassName}`}
      style={valueStyle}
    >
      {value}
    </span>
  </div>
);

export const sortableHeader = (label, field, onSort, sortable, sortField, sortOrder) =>
  sortable
    ? () => {
        const active = sortField === field;
        const SortIcon = active ? (sortOrder === 'desc' ? ArrowDown : ArrowUp) : ArrowUpDown;
        return (
        <button
          type="button"
          onClick={() => onSort(field)}
          className="flex items-center gap-1 cursor-pointer uppercase tracking-[0.06em] text-[10px] font-semibold hover:opacity-75 [font-family:var(--mono)]"
          style={{ color: active ? 'var(--blue)' : 'var(--tx)' }}
          aria-label={`Sort by ${label}${active ? `, ${sortOrder === 'desc' ? 'descending' : 'ascending'}` : ''}`}
        >
          {label}
          <SortIcon className={`h-3 w-3 shrink-0 ${active ? '' : 'opacity-60'}`} aria-hidden="true" />
        </button>
      );
      }
    : label;
