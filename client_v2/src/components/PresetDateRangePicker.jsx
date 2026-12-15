import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import moment from 'moment';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const PRESETS = [
  { key: 'today', label: 'Today', range: () => [moment(), moment()] },
  { key: 'yesterday', label: 'Yesterday', range: () => [moment().subtract(1, 'day'), moment().subtract(1, 'day')] },
  { key: 'last7', label: 'Last 7 Days', range: () => [moment().subtract(6, 'day'), moment()] },
  { key: 'last30', label: 'Last 30 Days', range: () => [moment().subtract(29, 'day'), moment()] },
  { key: 'thisMonth', label: 'This Month', range: () => [moment().startOf('month'), moment().endOf('month')] },
  { key: 'lastMonth', label: 'Last Month', range: () => [moment().subtract(1, 'month').startOf('month'), moment().subtract(1, 'month').endOf('month')] },
  { key: 'custom', label: 'Custom Range', range: null },
];

const clampRange = ([start, end], min, max) => [
  min && start.isBefore(min, 'day') ? min.clone() : start.clone(),
  max && end.isAfter(max, 'day') ? max.clone() : end.clone(),
];

const sameRange = (range, start, end) =>
  range?.[0]?.isSame(start, 'day') && range?.[1]?.isSame(end, 'day');

const getPresetKey = (presets, start, end, min, max) => {
  if (!start || !end) return 'custom';
  return presets.find((preset) => {
    if (!preset.range) return false;
    return sameRange(clampRange(preset.range(), min, max), start, end);
  })?.key || 'custom';
};

/**
 * Shared date-range filter with a preset sidebar (Today / Yesterday / Last 7
 * Days / Last 30 Days / This Month / Last Month / Custom Range). Theme-aware via
 * CSS vars, portalled panel. Used by the log table pages through
 * ReusableTablePage (datePickerVariant="preset") and directly by IncidentCenter.
 *
 * Props:
 *   startDate, endDate  - current range; Date | ISO string | null
 *   minDate, maxDate    - selectable bounds (optional)
 *   onRangeChange       - ({ start: Date|null, end: Date|null }) => void
 *   portalContainer     - optional popup host; defaults to document.body
 */
const PresetDateRangePicker = ({ startDate, endDate, minDate, maxDate, onRangeChange, portalContainer, compact = false, additionalPresets, allowLifetime = false }) => {
  const presets = [
    ...(allowLifetime ? [{ key: 'lifetime', label: 'Lifetime' }] : []),
    ...PRESETS.slice(0, -1), ...(additionalPresets || []), PRESETS.at(-1),
  ];
  const lifetime = allowLifetime && !startDate && !endDate;
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [sel, setSel] = useState({ start: null, end: null });
  const [appliedPreset, setAppliedPreset] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [viewMonth, setViewMonth] = useState(() => moment(startDate || undefined).startOf('month').subtract(1, 'month'));
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const panelRef = useRef(null);

  const min = minDate ? moment(minDate).startOf('day') : null;
  const max = maxDate ? moment(maxDate).endOf('day') : null;

  // Sync the internal selection to the incoming range. Kept separate from the
  // panel-open logic so a re-render (parent re-render, StrictMode double-invoke)
  // can't collapse a calendar the user just expanded via "Custom Range".
  useEffect(() => {
    const start = startDate ? moment(startDate).startOf('day') : null;
    const end = endDate ? moment(endDate).startOf('day') : null;
    setSel({ start, end });
    setAppliedPreset((preset) => (
      start && end && sameRange(preset?.range, start, end) ? preset : null
    ));
    setHovered(null);
    setViewMonth((start || moment()).clone().startOf('month').subtract(start && end && start.isSame(end, 'month') ? 1 : 0, 'month'));
  }, [startDate, endDate]);

  // Derive whether the calendar starts expanded, but only on the closed->open
  // transition. `wasOpen` is a render-phase guard (not an effect) so a parent
  // re-render while the panel is open can never collapse a calendar the user
  // just opened via "Custom Range". The calendar starts expanded unless the
  // current range exactly matches one of the presets -- with no range picked
  // yet, open straight into the custom two-month calendar.
  const wasOpen = useRef(false);
  const appliedStart = startDate ? moment(startDate) : null;
  const appliedEnd = endDate ? moment(endDate) : null;
  const appliedKey = lifetime ? 'lifetime' : appliedStart && appliedEnd && sameRange(appliedPreset?.range, appliedStart, appliedEnd)
    ? appliedPreset.key
    : getPresetKey(presets, appliedStart, appliedEnd, min, max);
  if (open && !wasOpen.current) {
    wasOpen.current = true;
    const nextCustom = appliedKey === 'custom';
    if (nextCustom !== customOpen) setCustomOpen(nextCustom);
  } else if (!open && wasOpen.current) {
    wasOpen.current = false;
  }

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (event) => {
      if (ref.current?.contains(event.target)) return;
      if (panelRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const update = () => {
      const trigger = ref.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const gutter = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(panelRef.current?.offsetWidth || 820, vw - gutter * 2);
      const height = panelRef.current?.offsetHeight || 0;
      let left = Math.round(rect.left);
      left = Math.max(gutter, Math.min(left, vw - width - gutter));
      let top = Math.round(rect.bottom + 8);
      if (height && top + height + gutter > vh) top = Math.max(gutter, rect.top - height - 8);
      setPos({
        position: 'fixed',
        top,
        left,
        maxWidth: `calc(100vw - ${gutter * 2}px)`,
      });
    };
    update();
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, customOpen, portalContainer]);

  const dateFormat = compact ? 'DD MMM YYYY' : 'DD MMMM YYYY';
  const label = startDate && endDate
    ? compact && appliedStart.isSame(appliedEnd, 'day')
      ? appliedStart.format(dateFormat)
      : `${appliedStart.format(dateFormat)} - ${appliedEnd.format(dateFormat)}`
    : lifetime ? 'Lifetime' : 'Select Date';

  const activePreset = customOpen ? 'custom' : appliedKey;
  const previewing = sel.start && !sel.end && hovered;
  const lo = previewing ? moment.min(sel.start, hovered) : sel.start;
  const hi = previewing ? moment.max(sel.start, hovered) : sel.end;

  const isDisabled = (day) => (min && day.isBefore(min, 'day')) || (max && day.isAfter(max, 'day'));
  const inRange = (day) => lo && hi && day.isSameOrAfter(lo, 'day') && day.isSameOrBefore(hi, 'day');
  const isEndpoint = (day) => (lo && day.isSame(lo, 'day')) || (hi && day.isSame(hi, 'day'));

  const months = useMemo(() => [viewMonth.clone(), viewMonth.clone().add(1, 'month')], [viewMonth]);

  const pickPreset = (preset) => {
    if (preset.key === 'lifetime') {
      clear();
      return;
    }
    if (!preset.range) {
      setCustomOpen(true);
      setViewMonth((sel.start || moment()).clone().startOf('month').subtract(sel.start && sel.end && sel.start.isSame(sel.end, 'month') ? 1 : 0, 'month'));
      return;
    }
    const [start, end] = clampRange(preset.range(), min, max);
    setAppliedPreset({ key: preset.key, range: [start, end] });
    setSel({ start, end });
    setHovered(null);
    onRangeChange?.({ start: start.toDate(), end: end.toDate() });
    setOpen(false);
  };

  const pickDay = (day) => {
    if (isDisabled(day)) return;
    setHovered(null);
    setSel((current) => {
      if (!current.start || current.end) return { start: day, end: null };
      return day.isBefore(current.start, 'day')
        ? { start: day, end: current.start }
        : { start: current.start, end: day };
    });
  };

  const apply = () => {
    if (!sel.start) return;
    const end = sel.end || sel.start;
    setAppliedPreset({ key: 'custom', range: [sel.start, end] });
    onRangeChange?.({ start: sel.start.toDate(), end: end.toDate() });
    setOpen(false);
  };

  const clear = () => {
    setAppliedPreset(null);
    setSel({ start: null, end: null });
    onRangeChange?.({ start: null, end: null });
    setOpen(false);
  };

  const renderMonth = (month) => {
    const gridStart = month.clone().startOf('month').startOf('week');
    const days = Array.from({ length: 42 }, (_, index) => gridStart.clone().add(index, 'day'));
    return (
      <div className="min-w-0 sm:min-w-[270px]">
        <div className="mb-2 text-base font-bold text-[var(--tx)]">{month.format('MMMM YYYY')}</div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {WEEKDAYS.map((weekday) => (
            <div key={weekday} className="pb-0.5 text-center text-[11px] font-semibold text-[var(--tx2)]">
              {weekday}
            </div>
          ))}
          {days.map((day) => {
            const otherMonth = !day.isSame(month, 'month');
            const disabled = isDisabled(day);
            const endpoint = !otherMonth && isEndpoint(day);
            const between = !otherMonth && inRange(day) && !endpoint;
            const classes = endpoint
              ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white rounded-full font-bold border border-[var(--violet)] shadow-sm ring-2 ring-[var(--violet)]/25'
              : between
                ? 'bg-[var(--violet)]/15 text-[var(--tx)] border-y border-[var(--violet)]/20'
                : otherMonth
                  ? 'text-[var(--tx3)]'
                  : 'text-[var(--tx)]';
            return (
              <button
                key={day.format('YYYY-MM-DD')}
                type="button"
                disabled={disabled}
                onClick={() => pickDay(day)}
                onMouseEnter={() => !disabled && sel.start && !sel.end && setHovered(day)}
                className={`mx-auto flex h-8 w-8 cursor-pointer items-center justify-center text-[13px] transition-colors hover:bg-[var(--violet)]/15 disabled:cursor-not-allowed disabled:opacity-45 ${classes}`}
              >
                {day.date()}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const panel = (
    <div
      ref={panelRef}
      data-calendar-panel="true"
      style={pos || { position: 'fixed', top: -9999, left: -9999 }}
      className={`z-[10030] max-h-[calc(100vh-24px)] overflow-auto rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] text-[var(--tx)] shadow-2xl ${customOpen ? 'w-[760px]' : 'w-[150px]'}`}
    >
      <div className={customOpen ? 'grid grid-cols-1 sm:grid-cols-[134px_minmax(0,1fr)]' : ''}>
        <div className={`${customOpen ? 'border-b sm:border-b-0 sm:border-r border-[var(--bd)]' : ''} p-2.5`}>
          <div className={customOpen ? 'grid grid-cols-2 gap-1 sm:block sm:space-y-1' : 'space-y-1'}>
            {presets.map((preset) => (
              <button
                key={preset.key}
                type="button"
                onClick={() => pickPreset(preset)}
                className={`h-7 w-full cursor-pointer whitespace-nowrap rounded-md px-3 text-left text-[13px] font-medium transition-colors ${
                  activePreset === preset.key
                    ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white'
                    : 'text-[var(--tx2)] hover:bg-[var(--bg2)] hover:text-[var(--tx)]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {customOpen && (
          <div>
            <div className="relative flex flex-col sm:flex-row gap-6 px-3 sm:px-5 py-3" onMouseLeave={() => setHovered(null)}>
              {months.map((month) => (
                <React.Fragment key={month.format('YYYY-MM')}>{renderMonth(month)}</React.Fragment>
              ))}
              <div className="absolute right-5 top-3 flex gap-3">
                <button
                  type="button"
                  onClick={() => setViewMonth((month) => month.clone().subtract(1, 'month'))}
                  className="cursor-pointer text-[var(--violet)] hover:opacity-75"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMonth((month) => month.clone().add(1, 'month'))}
                  className="cursor-pointer text-[var(--violet)] hover:opacity-75"
                  aria-label="Next month"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-center justify-between border-t border-[var(--bd)] px-4 py-2">
              <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--tx2)]">
                <span className="truncate">
                  {sel.start ? sel.start.format('DD MMMM YYYY') : 'Start date'}
                  {' - '}
                  {(sel.end || sel.start)?.format('DD MMMM YYYY') || 'End date'}
                </span>
                <button
                  type="button"
                  onClick={clear}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--crit)]/35 bg-[var(--crit)]/10 px-2.5 text-[11px] font-semibold text-[var(--crit)] transition-colors hover:bg-[var(--crit)]/15"
                >
                  <X className="h-3 w-3" />
                  Clear
                </button>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} className="h-7 cursor-pointer rounded-md border border-[var(--bd)] px-4 text-xs font-medium text-[var(--tx2)] hover:bg-[var(--bg2)]">
                  Cancel
                </button>
                <button type="button" onClick={apply} disabled={!sel.start} className="h-7 cursor-pointer rounded-md bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] px-5 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                  Apply
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className={`relative w-full ${compact ? 'sm:w-64' : 'sm:w-[300px] sm:max-w-full'}`} ref={ref}>
      <button
        type="button"
        aria-label={compact ? `Date range: ${label}` : undefined}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="h-10 w-full flex items-center justify-between gap-2 px-3 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] text-xs 2xl:text-sm font-medium cursor-pointer hover:border-[var(--violet)] transition-colors"
      >
        <span className="flex items-center gap-2 overflow-hidden">
          <CalendarIcon className="w-4 h-4 shrink-0 text-[var(--tx3)]" />
          <span className="truncate">{label}</span>
        </span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--tx3)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(panel, portalContainer || document.body)}
    </div>
  );
};

export default PresetDateRangePicker;
