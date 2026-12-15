import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Filter, RotateCcw, ChevronDown, Check, Search } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/pages/AttendanceLogs/components/Popover';
import MultiSelect from '@/pages/AttendanceLogs/components/MultiSelect';
import VehicleNumberSelect from '@/pages/ANPRLogs/components/VehicleNumberSelect';
import { LIGHTING_CATEGORY_OPTIONS } from '@/helpers/lightingDetection';
import { HYGIENE_CATEGORY_OPTIONS } from '@/helpers/hygieneDetection';
import { Button } from '@/components/ui/button';
import { EMOTION_LOG_GROUPS, emotionGroupForFilter, emotionOptionsForFilter } from '@/helpers/emotionDetection';

const SEVERITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'high', label: 'High' },
];

// Conveyor status filter — ON/OFF map to Loaded / Not-Loaded.
const STATUS_OPTIONS = [
  { value: 'ON', label: 'Loaded' },
  { value: 'OFF', label: 'Not-Loaded' },
];

/**
 * Incident filter popover: NVR / Camera (MultiSelect) + Severity, plus an
 * optional Status select (conveyor). Matches the ANPR popover styling.
 */
const IncidentFilterPopover = ({
  showEmotion = false,
  showZoneFilter = false,
  zone = '',
  setZone,
  zoneOptions = [],
  zoneFilterPlaceholder = 'All zones',
  zoneSearchPlaceholder = 'Search zones...',
  emotions = [],
  setEmotions,
  emotionOptions = [],
  showHygieneCategory = false,
  showLightingCategory = false,
  hygieneCategory = [],
  setHygieneCategory,
  nvrOptions,
  nvrIds,
  setNvrIds,
  setChannelIds,
  cameraOptions,
  channelIds,
  severity,
  setSeverity,
  showSeverity = true,
  mediumSeverityLabel = false,
  multiSeverity = false,
  showStatus = false,
  status,
  statusOptions = STATUS_OPTIONS,
  setStatus,
  showVehicleNumber = false,
  vehicleNumber = '',
  setVehicleNumber,
  vehicleNumberList = [],
  vehicleNumberSearch = '',
  setVehicleNumberSearch,
  showBoxType = false,
  boxType = '',
  setBoxType,
  boxTypeOptions = [],
  showObservedLayers = false,
  observedLayers = '',
  setObservedLayers,
  observedLayerOptions = [],
  showPeopleCount = false,
  peopleCount = '',
  setPeopleCount,
  triggerClassName = '',
  dropdownsOutside = true,
}) => {
  const activeFiltersCount = useMemo(
    () =>
      [
        (showHygieneCategory || showLightingCategory) && hygieneCategory.length > 0,
        showEmotion && emotions.length > 0,
        showZoneFilter && !!zone,
        nvrIds.length > 0,
        channelIds.length > 0,
        showSeverity && (Array.isArray(severity) ? severity.length > 0 : !!severity),
        showStatus && !!status,
        showVehicleNumber && !!vehicleNumber.trim(),
        showBoxType && !!boxType,
        showObservedLayers && !!observedLayers,
        showPeopleCount && peopleCount !== '',
      ].filter(Boolean)
        .length,
    [showEmotion, emotions, showZoneFilter, zone, showHygieneCategory, showLightingCategory, hygieneCategory, nvrIds, channelIds, severity, showSeverity, showStatus, status, showVehicleNumber, vehicleNumber, showBoxType, boxType, showObservedLayers, observedLayers, showPeopleCount, peopleCount]
  );
  const emotionGroup = emotionGroupForFilter(emotions);
  const visibleEmotionOptions = emotionOptionsForFilter(emotionGroup, emotionOptions.map(option => option.label));

  const resetFilters = () => {
    if (showEmotion) setEmotions([]);
    if (showZoneFilter) setZone('');
    if (showHygieneCategory || showLightingCategory) setHygieneCategory([]);
    setNvrIds([]);
    setChannelIds([]);
    if (showSeverity) setSeverity(multiSeverity ? [] : '');
    if (showStatus) setStatus('');
    if (showVehicleNumber) {
      setVehicleNumber('');
      setVehicleNumberSearch?.('');
    }
    if (showBoxType) setBoxType('');
    if (showObservedLayers) setObservedLayers('');
    if (showPeopleCount) setPeopleCount('');
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button className={`flex bg-[var(--violet)]/10 border border-[var(--violet)]/30 rounded-lg text-[var(--violet)] font-semibold hover:bg-[var(--violet)]/15 cursor-pointer items-center gap-2 relative h-10 ${triggerClassName}`}>
          <Filter className="w-4 h-4" />
          Filters
          {activeFiltersCount > 0 && (
            <span className="bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] h-5 flex items-center justify-center">
              {activeFiltersCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={`w-[320px] rounded-xl p-4 ${dropdownsOutside ? 'overflow-visible' : 'max-h-[calc(100vh-16px)] overflow-y-auto'}`}
        align="end"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--bd)] pb-2">
            <h4 className="font-semibold text-base text-[var(--tx)]">Filters</h4>
            {activeFiltersCount > 0 && (
              <button
                onClick={resetFilters}
                className="flex items-center gap-1 cursor-pointer text-xs text-[var(--brand)] hover:underline"
              >
                <RotateCcw className="w-3 h-3 cursor-pointer" /> Reset all
              </button>
            )}
          </div>
          <div className="space-y-3">
            <MultiSelect
              options={nvrOptions}
              value={nvrIds}
              onChange={(value) => {
                setNvrIds(value);
                if (value.length === 0) setChannelIds([]);
              }}
              placeholder="Select NVR"
              searchPlaceholder="Search NVR..."
              searchable
              className="w-full"
              maxHeight="max-h-40"
              inlineDropdown={!dropdownsOutside}
              msg="No NVR Found"
            />
            <MultiSelect
              options={cameraOptions}
              value={channelIds}
              onChange={setChannelIds}
              placeholder="Select Camera"
              searchPlaceholder="Search camera..."
              searchable
              className="w-full"
              maxHeight="max-h-40"
              inlineDropdown={!dropdownsOutside}
              msg="No Camera Found"
            />
            {showZoneFilter && <MultiSelect
              aria-label="Filter by zone"
              options={zoneOptions.map(zoneName => ({ id: zoneName, label: zoneName }))}
              value={zone ? [zone] : []}
              onChange={values => setZone(values.at(-1) || '')}
              placeholder={zoneFilterPlaceholder}
              searchable
              searchPlaceholder={zoneSearchPlaceholder}
              className="w-full"
              maxHeight="max-h-36"
              inlineDropdown
              msg="No zones found"
            />}
            {showEmotion && <>
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-[var(--tx2)]">Emotion category</span>
                <InlineSelect
                  value={emotionGroup || (emotions.length ? '__custom__' : '')}
                  onChange={value => setEmotions(EMOTION_LOG_GROUPS.find(group => group.id === value)?.emotions || [])}
                  options={EMOTION_LOG_GROUPS.map(group => ({ value: group.id, label: group.label }))}
                  placeholder={emotions.length ? 'Custom selection' : 'All categories'}
                  allLabel="All categories"
                  inlineDropdown
                />
              </div>
              <MultiSelect options={visibleEmotionOptions} value={emotions} onChange={setEmotions} placeholder="All emotions" searchable className="w-full" maxHeight="max-h-36" inlineDropdown msg="No emotions found" />
            </>}
            {showVehicleNumber && (
              <div>
                <VehicleNumberSelect
                  vehicleNumber={vehicleNumber}
                  setVehicleNumber={setVehicleNumber}
                  vehicleNumberList={vehicleNumberList}
                  vehicleNumberSearch={vehicleNumberSearch}
                  setVehicleNumberSearch={setVehicleNumberSearch}
                  fullWidth
                />
              </div>
            )}
            {showBoxType && (
              <InlineSelect
                value={boxType}
                onChange={setBoxType}
                options={boxTypeOptions}
                placeholder="Box Type"
                allLabel="All Box Types"
              />
            )}
            {showObservedLayers && (
              <InlineSelect
                value={observedLayers}
                onChange={setObservedLayers}
                options={observedLayerOptions.map(value => ({ value: String(value), label: String(value) }))}
                placeholder="Observed Layers"
                allLabel="All Observed Layers"
                searchable
                searchPlaceholder="Search observed layers..."
                inlineDropdown={!dropdownsOutside}
              />
            )}
            {showPeopleCount && (
              <InlineSelect
                value={peopleCount}
                onChange={setPeopleCount}
                options={[1, 2, 3].map(value => ({ value: String(value), label: `${value} ${value === 1 ? 'person' : 'people'}` }))}
                placeholder="People detected"
                allLabel="All people counts"
                searchable
                searchPlaceholder="Search people detected..."
                inlineDropdown={!dropdownsOutside}
              />
            )}
            {showLightingCategory && <MultiSelect value={hygieneCategory} onChange={setHygieneCategory} options={LIGHTING_CATEGORY_OPTIONS} placeholder="All lighting categories" searchable={false} className="w-full" />}
            {showHygieneCategory && <MultiSelect value={hygieneCategory} onChange={setHygieneCategory} options={HYGIENE_CATEGORY_OPTIONS.map(c => ({ id: c.id, label: c.label }))} placeholder="All hygiene categories" searchable={false} className="w-full" />}
            {showSeverity && multiSeverity && <MultiSelect options={SEVERITY_OPTIONS.map(o => ({ id: o.value, label: mediumSeverityLabel && o.value === 'moderate' ? 'Medium' : o.label }))} value={Array.isArray(severity) ? severity : severity ? [severity] : []} onChange={setSeverity} placeholder="All severities" searchable={false} className="w-full" />}
            {showSeverity && !multiSeverity && (
              <InlineSelect
                value={severity}
                onChange={setSeverity}
                options={SEVERITY_OPTIONS.map(o => ({ ...o, label: mediumSeverityLabel && o.value === 'moderate' ? 'Medium' : o.label }))}
                placeholder="Severity"
                allLabel="All Severities"
                inlineDropdown={!dropdownsOutside}
              />
            )}
            {showStatus && (
              <InlineSelect
                value={status}
                onChange={setStatus}
                options={statusOptions}
                placeholder="Status"
                allLabel="All Statuses"
                inlineDropdown={!dropdownsOutside}
              />
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

/**
 * Single-select inline dropdown (severity / status).
 *
 * Rendered inline (absolute-positioned) rather than via the shared Popover on
 * purpose: PopoverContent portals to <body>, so nesting one inside the filter
 * popover put the option list outside the filter's contentRef — clicking an
 * option then registered as a click-outside that closed the filter on
 * `mousedown` before the option's `onClick` fired. Keeping it inline keeps it
 * within the filter's contentRef so selecting actually dispatches.
 */
export const InlineSelect = ({ value, onChange, options, placeholder, allLabel, labelledBy, searchable = false, searchPlaceholder = 'Search...', inlineDropdown = false }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef(null);
  const selected = options.find((o) => o.value === value);
  const filteredOptions = searchable && query.trim()
    ? options.filter((option) => String(option.label || '').toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  useEffect(() => {
    const onClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const choose = (v) => {
    onChange(v);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="relative w-full" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        aria-labelledby={labelledBy}
        onClick={() => setOpen((o) => !o)}
        className="w-full h-9 px-3 border border-[var(--bd)] rounded-lg text-sm bg-[var(--bg2)] text-[var(--tx2)] cursor-pointer flex items-center justify-between gap-2 transition-colors hover:border-[var(--brand)] hover:bg-[var(--bg3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      >
        <span className={selected ? 'text-[var(--tx)]' : 'text-[var(--tx3)]'}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-[var(--tx3)] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className={`${inlineDropdown ? 'relative' : 'absolute'} z-[95] mt-2 w-full rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] shadow-xl p-2 space-y-2`}>
          <button
            type="button"
            onClick={() => choose('')}
            className={`w-full text-left px-3 py-2 text-xs cursor-pointer hover:bg-[var(--bg3)] rounded-lg transition-colors ${
              !value ? 'bg-[var(--violet)]/10 font-medium text-[var(--brand)]' : 'text-[var(--tx)]'
            }`}
          >
            {allLabel}
          </button>
          {searchable && (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--tx3)] pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-9 pl-9 pr-3 border border-[var(--bd)] rounded-lg text-xs bg-[var(--bg2)] text-[var(--tx)] placeholder:text-[var(--tx3)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/25 focus:border-[var(--brand)]"
              />
            </div>
          )}
          <div className="max-h-48 overflow-y-auto customscrollbar space-y-0.5 border-t border-[var(--bd)] pt-1">
            {filteredOptions.length ? filteredOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => choose(opt.value)}
                className={`w-full text-left px-3 py-2 text-xs cursor-pointer hover:bg-[var(--bg3)] rounded-lg flex items-center justify-between transition-colors ${
                  value === opt.value ? 'bg-[var(--violet)]/10 font-medium text-[var(--brand)]' : 'text-[var(--tx)]'
                }`}
              >
                {opt.label}
                {value === opt.value && <Check className="w-3.5 h-3.5 text-[var(--brand)]" />}
              </button>
            )) : (
              <div className="px-3 py-2 text-xs text-[var(--tx3)]">No matching options</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default IncidentFilterPopover;
