import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import useMetadataEffect from '@/hooks/useMetadataEffect';
import useLogPolling from '@/hooks/useLogPolling';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import moment from 'moment-timezone';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  CarFront,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Loader2,
  LogIn,
  LogOut,
  RotateCcw,
  Search,
  SearchX,
} from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import PresetDateRangePicker from '@/components/PresetDateRangePicker';
import ImageWithLoader from '@/pages/AttendanceLogs/components/ImageWithLoader';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import ExportButton from '@/pages/AttendanceLogs/components/ExportButton';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import MultiSelect from '@/pages/AttendanceLogs/components/MultiSelect';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';
import VehicleNumberSelect from '@/pages/ANPRLogs/components/VehicleNumberSelect';
import AccessDenied from '@/components/AccessDenied';
import PageLoader from '@/components/PageLoader';
import { usePermissions } from '@/context/PermissionContext';
import {
  fetchVehicleCheckInOutLogs,
  manuallyCheckoutVehicles,
  getNVRs,
  getChannels,
} from './Api';
import ManualCheckoutDialog from './ManualCheckoutDialog';
import { handleVehicleCheckInOutExport } from './vehicleCheckInOutExport';
import { formatUtcInConfiguredTimezone } from '@/utils/timezone';
import { limitedTextError } from '@/utils/limitedText';

const PAGE_SIZES = [10, 25, 50, 100];

const REFRESH_KEY = 'vehicleCheckInOut:autoRefresh';
const INTERVAL_KEY = 'vehicleCheckInOut:refreshInterval';

/** Same resolver Car Logs uses — DS sends a path, not a URL. */
const getImageUrl = (item) => {
  const path = item?.Image || item?.image || item?.imageUrl || '';
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${import.meta.env.VITE_INCIDENT_URL || ''}${path}`;
};

const fmtTime = (value) => formatUtcInConfiguredTimezone(value, 'DD/MM/YYYY hh:mm A');
const fmtFirstCheckIn = (row) => (row.checkin ? fmtTime(row.timeOfIncident) : '--');
const dash = (value) => (value === null || value === undefined || value === '' ? '--' : value);

/** "1d 2h 1m ago" — zero units dropped. */
const elapsed = (value, now) => {
  let m = Math.max(0, Math.floor((now - new Date(value)) / 60000));
  const parts = [[1440, 'd'], [60, 'h'], [1, 'm']]
    .map(([size, unit]) => {
      const n = Math.floor(m / size);
      m %= size;
      return n ? `${n}${unit}` : null;
    })
    .filter(Boolean);
  return parts.length ? `${parts.join(' ')} ago` : 'just now';
};

/** Ticks every minute so the value doesn't freeze between refreshes. */
const Elapsed = ({ value }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);
  if (!value) return '--';
  return <span title={fmtTime(value)}>{elapsed(value, now)}</span>;
};

const cameraName = (row) => row?.channelData?.customName || row?.channelData?.name || '--';

/**
 * Custody is the reason this page exists: a car that checked in and has not
 * checked back out is still on the premises, so it reads as a state, not a
 * timestamp.
 */
const CustodyChip = ({ inCustody }) => (
  <span
    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
    style={{
      color: inCustody ? 'var(--warn)' : 'var(--ok)',
      background: `color-mix(in srgb, ${inCustody ? 'var(--warn)' : 'var(--ok)'} 15%, transparent)`,
    }}
  >
    <span
      className="w-1.5 h-1.5 rounded-full"
      style={{ background: inCustody ? 'var(--warn)' : 'var(--ok)' }}
    />
    {inCustody ? 'In custody' : 'Returned'}
  </span>
);

const DirectionChip = ({ checkin }) => (
  <span
    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap"
    style={{
      color: checkin ? 'var(--ok)' : 'var(--warn)',
      background: `color-mix(in srgb, ${checkin ? 'var(--ok)' : 'var(--warn)'} 14%, transparent)`,
    }}
  >
    {checkin ? <LogIn className="w-3 h-3" /> : <LogOut className="w-3 h-3" />}
    {checkin ? 'Check-In' : 'Check-Out'}
  </span>
);

const CUSTODY_TABS = [
  { id: '', label: 'All' },
  { id: 'true', label: 'In custody' },
  { id: 'false', label: 'Returned' },
];

const th = 'px-4 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-[var(--tx2)] whitespace-nowrap';
const td = 'px-4 py-3 text-sm text-[var(--tx)] align-middle';

/** Header cell that sorts server-side on `field` (see VEHICLE_SORT_FIELDS). */
const SortTh = ({ label, field, sort, onSort }) => {
  const active = sort.field === field;
  const Icon = !active ? ArrowDownUp : sort.order === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={th} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button
        type="button"
        onClick={() => onSort(field)}
        className="inline-flex items-center gap-1 cursor-pointer uppercase hover:text-[var(--tx)]"
      >
        {label}
        <Icon className={`w-3 h-3 ${active ? '' : 'text-[var(--tx3)]'}`} />
      </button>
    </th>
  );
};

const VehicleCheckInOutLogs = () => {
  const displayTitle = useDetectionLabels().logPermission('vehicleCheckInOutLogs');
  const [rows, setRows] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [inCustodyCount, setInCustodyCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [backgroundRefreshFailed, setBackgroundRefreshFailed] = useState(false);

  const [search, setSearch] = useState('');
  const [searchWarning, setSearchWarning] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [custody, setCustody] = useState('');
  const [viewMode, setViewMode] = useState('custody');
  const showingReturns = custody === 'false';
  const effectiveViewMode = showingReturns ? 'returns' : viewMode;
  const effectiveCustody = showingReturns ? '' : viewMode === 'custody' ? 'true' : custody;
  const [nvrIds, setNvrIds] = useState([]);
  const [channelIds, setChannelIds] = useState([]);
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleNumberSearch, setVehicleNumberSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [nvrList, setNvrList] = useState([]);
  const [cameraList, setCameraList] = useState([]);
  const [vehicleNumberList, setVehicleNumberList] = useState([]);
  const [vehicleNumbersLoading, setVehicleNumbersLoading] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // Empty field = server default (newest first).
  const [sort, setSort] = useState({ field: '', order: '' });
  const [gotoPage, setGotoPage] = useState('');

  const [autoRefresh, setAutoRefresh] = useState(() => {
    const saved = localStorage.getItem(REFRESH_KEY);
    return saved !== null ? saved === 'true' : true;
  });
  const [refreshInterval, setRefreshInterval] = useState(() => {
    const parsed = parseInt(localStorage.getItem(INTERVAL_KEY), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30;
  });

  // vehicleKey -> true for the expanded sub-rows.
  const [expanded, setExpanded] = useState({});
  const [previewIndex, setPreviewIndex] = useState(-1);
  const [activePreviewImage, setActivePreviewImage] = useState(null);
  const [recentSlotKey, setRecentSlotKey] = useState(null);
  const [recentRowIndex, setRecentRowIndex] = useState(null);
  const [recentPulse, setRecentPulse] = useState(0);
  const pendingPreviewPage = useRef(null);
  const pendingScrollKey = useRef(null);
  const loadRequestId = useRef(0);
  const [exporting, setExporting] = useState(null);
  const [selected, setSelected] = useState([]);
  const [checkoutRows, setCheckoutRows] = useState([]);
  const [checkoutReason, setCheckoutReason] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  const { permissions, loading: permissionsLoading } = usePermissions();
  const canView = permissions?.logs?.vehicleCheckInOutLogs?.view
    ?? permissions?.logs?.carLogs?.view
    ?? permissions?.logs?.view
    ?? true;

  const canEdit = canView && (permissions?.logs?.vehicleCheckInOutLogs?.edit
    ?? permissions?.logs?.carLogs?.edit ?? permissions?.logs?.global?.edit ?? permissions?.logs?.edit ?? false);
  const selectable = rows.filter(row => row.canCheckout);
  const beginCheckout = vehicles => { setCheckoutReason(''); setCheckoutRows(vehicles); };
  const confirmCheckout = async () => {
    if (checkingOut) return;
    setCheckingOut(true);
    try {
      const response = await manuallyCheckoutVehicles(checkoutRows.map(row => ({ vehicleKey: row.vehicleKey, lastCheckInAt: row.lastCheckInAt })), checkoutReason);
      const results = response?.data?.body?.data?.results || [];
      const completed = new Set(results.filter(item => item.status === 'checked-out').map(item => item.vehicleKey));
      const skipped = results.length - completed.size;
      if (completed.size) {
        setRows(previous => previous.map(row => completed.has(row.vehicleKey)
          ? { ...row, currentCustody: false, canCheckout: false }
          : row));
        setSelected(previous => previous.filter(key => !completed.has(key)));
        toast.success(`${completed.size} vehicle${completed.size === 1 ? '' : 's'} manually checked out`);
      }
      if (skipped) toast.info(`${skipped} vehicle${skipped === 1 ? '' : 's'} skipped because custody changed or access is unavailable.`);
      setCheckoutRows([]);
      await load();
    } catch (error) {
      toast.error(error?.response?.data?.body?.message || 'Check-out failed. Refresh the list before retrying.');
    } finally { setCheckingOut(false); }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async ({ background = false } = {}) => {
    const requestId = ++loadRequestId.current;
    if (!background) setLoading(true);
    try {
      const res = await fetchVehicleCheckInOutLogs({
        skip: (page - 1) * pageSize,
        limit: pageSize,
        startDate,
        endDate,
        custody: effectiveCustody,
        nvrIds,
        channelIds,
        search: debouncedSearch || vehicleNumber,
        sortField: sort.field,
        sortOrder: sort.order,
        // Bring each vehicle's crossings back with the row so the image
        // preview can walk every crossing image without an expand or a
        // second request.
        includeHistory: true,
        includeCurrentCustody: true,
        viewMode: effectiveViewMode,
      });
      const data = res?.data?.body?.data;
      const nextRows = data?.data || [];
      if (requestId !== loadRequestId.current) return;
      setBackgroundRefreshFailed(false);
      setRows(nextRows);
      if (background) {
        const available = new Set(nextRows.filter((row) => row.canCheckout).map((row) => row.vehicleKey));
        setSelected((previous) => previous.filter((key) => available.has(key)));
      } else {
        setSelected([]);
      }
      setTotalCount(data?.totalCount || 0);
      setInCustodyCount(data?.inCustodyCount || 0);
      // Keep visible vehicles open across refreshes, using their latest crossings.
      setExpanded((previous) => Object.fromEntries(
        nextRows
          .filter((row) => previous[row.vehicleKey])
          .map((row) => [row.vehicleKey, true]),
      ));
    } catch (err) {
      if (requestId !== loadRequestId.current) return;
      console.error('Failed to fetch vehicle check-in/out logs', err);
      if (background) {
        setBackgroundRefreshFailed(true);
        return;
      }
      pendingPreviewPage.current = null;
      toast.error(
        err?.response?.data?.body?.message || 'Failed to fetch vehicle check-in/out logs',
      );
    } finally {
      if (!background && requestId === loadRequestId.current) setLoading(false);
    }
  }, [page, pageSize, startDate, endDate, effectiveCustody, nvrIds, channelIds, vehicleNumber, debouncedSearch, sort, effectiveViewMode]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [nvrIds, channelIds, vehicleNumber, custody, sort, viewMode]);

  // First click on a column sorts asc; re-clicking the same column flips it.
  const toggleSort = (field) =>
    setSort((prev) => ({
      field,
      order: prev.field === field && prev.order === 'asc' ? 'desc' : 'asc',
    }));

  // Filter option sources.
  useMetadataEffect(() => {
    getNVRs()
      .then((res) => setNvrList(res?.data?.body?.data || []))
      .catch((err) => console.error('Failed to fetch NVRs', err));
  }, [], ["nvrs"]);

  useEffect(() => {
    getChannels({ nvrIds })
      .then((res) => setCameraList(res?.data?.body?.data || []))
      .catch((err) => console.error('Failed to fetch cameras', err));
  }, [nvrIds]);

  useEffect(() => {
    if (!filtersOpen) return;
    let active = true;
    setVehicleNumbersLoading(true);
    const timer = setTimeout(() => {
      // Use the same view as the table. The distinct
      // numbers endpoint only checks events inside the date range, so it misses
      // vehicles that arrived earlier and are still in custody.
      fetchVehicleCheckInOutLogs({
        skip: 0,
        limit: 100,
        search: vehicleNumberSearch.trim(),
        startDate,
        endDate,
        nvrIds,
        channelIds,
        custody: effectiveCustody,
        viewMode: effectiveViewMode,
      })
        .then((res) => {
          if (!active) return;
          const vehicles = res?.data?.body?.data?.data || [];
          setVehicleNumberList([...new Set(vehicles
            .map((row) => String(row.vehicleNumber || '').trim().toUpperCase())
            .filter((plate) => plate && plate !== '--' && plate !== 'N/A'))].sort());
        })
        .catch((err) => { if (active) console.error('Failed to fetch vehicle numbers', err); })
        .finally(() => { if (active) setVehicleNumbersLoading(false); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [filtersOpen, vehicleNumberSearch, startDate, endDate, nvrIds, channelIds, effectiveCustody, effectiveViewMode]);

  useEffect(() => localStorage.setItem(REFRESH_KEY, autoRefresh), [autoRefresh]);
  useEffect(() => localStorage.setItem(INTERVAL_KEY, refreshInterval), [refreshInterval]);

  useLogPolling(load, autoRefresh && !checkoutRows.length && !checkingOut, refreshInterval, loading);

  // Crossings arrive with the row (includeHistory), so expanding is just a
  // visual toggle — no request.
  const toggleRow = (row) => {
    const key = row.vehicleKey;
    setExpanded((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      return next;
    });
  };

  // Newest crossing first for the expand panel.
  const crossingsOf = (row) =>
    [...(row.crossings || [])].sort(
      (a, b) => new Date(b.timeOfIncident) - new Date(a.timeOfIncident),
    );

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Exactly what the table is currently showing. Paging is deliberately absent:
  // an export covers the whole filtered set, not the page on screen.
  const exportFilters = useMemo(
    () => ({
      startDate,
      endDate,
      custody: effectiveCustody,
      viewMode: effectiveViewMode,
      nvrIds,
      channelIds,
      search: debouncedSearch || vehicleNumber,
      sortField: sort.field,
      sortOrder: sort.order,
    }),
    [startDate, endDate, effectiveCustody, nvrIds, channelIds, vehicleNumber, debouncedSearch, sort, effectiveViewMode],
  );

  const nvrOptions = useMemo(
    () => nvrList.map((nvr) => ({ label: nvr.nvrName, id: nvr._id || nvr.id })),
    [nvrList],
  );
  const cameraOptions = useMemo(
    () => cameraList.map((cam) => ({ label: cam.customName || cam.name, id: cam._id || cam.id })),
    [cameraList],
  );
  const filteredVehicleNumbers = useMemo(() => {
    const query = vehicleNumberSearch.trim().toLowerCase();
    if (!query) return vehicleNumberList;
    return vehicleNumberList.filter((n) => String(n).toLowerCase().includes(query));
  }, [vehicleNumberList, vehicleNumberSearch]);

  const activeFiltersCount = [nvrIds.length > 0, channelIds.length > 0, !!vehicleNumber].filter(
    Boolean,
  ).length;

  const resetFilters = () => {
    setNvrIds([]);
    setChannelIds([]);
    setVehicleNumber('');
    setVehicleNumberSearch('');
  };

  const runExport = async (format) => {
    setExporting(format);
    try {
      await handleVehicleCheckInOutExport(format, { ...exportFilters, displayTitle });
    } finally {
      setExporting(null);
    }
  };

  // Every image slot for the vehicles on this page, in row order: each vehicle's
  // own thumbnail, then every one of its crossings. One slot per clickable
  // image on screen — nothing is de-duplicated, so a vehicle's thumbnail and
  // its matching check-in crossing are two separate stops. Crossings ride along
  // with the rows (includeHistory), so the list is complete whether or not any
  // row is expanded. Each slot carries a stable `key` so a click opens the
  // exact slot rather than the first row with the same URL.
  const previewSlots = useMemo(() => {
    const slots = [];
    rows.forEach((row, rowOffset) => {
      const rowImg = getImageUrl(row);
      if (rowImg) slots.push({ key: `${row.vehicleKey}:row`, url: rowImg, rowKey: row.vehicleKey, rowOffset });
      (row.crossings || []).forEach((c) => {
        const url = getImageUrl(c);
        if (url) slots.push({ key: `${row.vehicleKey}:${c._id}`, url, rowKey: row.vehicleKey, rowOffset });
      });
    });
    return slots;
  }, [rows]);

  const previewImages = useMemo(() => previewSlots.map((s) => s.url), [previewSlots]);

  const showPreviewAt = (index) => {
    const slot = previewSlots[index];
    if (!slot) return;
    setPreviewIndex(index);
    setActivePreviewImage(slot.url);
    setRecentSlotKey(slot.key);
    setRecentRowIndex((page - 1) * pageSize + slot.rowOffset);
  };
  const openPreview = (slotKey) => {
    const index = previewSlots.findIndex((s) => s.key === slotKey);
    if (index >= 0) showPreviewAt(index);
  };
  const movePreview = (direction) => {
    if (pendingPreviewPage.current) return;
    const index = previewIndex + direction;
    if (index >= 0 && index < previewSlots.length) return showPreviewAt(index);
    const nextPage = page + direction;
    if (nextPage < 1 || nextPage > totalPages) return;
    pendingPreviewPage.current = { page: nextPage, direction, oldRows: rows };
    setPage(nextPage);
  };
  useEffect(() => {
    const pending = pendingPreviewPage.current;
    if (!pending || loading || page !== pending.page || rows === pending.oldRows) return;
    if (previewSlots.length) {
      pendingPreviewPage.current = null;
      showPreviewAt(pending.direction > 0 ? 0 : previewSlots.length - 1);
    } else {
      const nextPage = page + pending.direction;
      if (nextPage < 1 || nextPage > totalPages) pendingPreviewPage.current = null;
      else { pendingPreviewPage.current = { page: nextPage, direction: pending.direction, oldRows: rows }; setPage(nextPage); }
    }
  }, [page, rows, loading, previewSlots, totalPages]);
  useEffect(() => {
    const pending = pendingScrollKey.current;
    if (!pending || loading || page !== pending.page || pageSize !== pending.size || rows === pending.oldRows) return;
    const card = [...document.querySelectorAll('[data-vehicle-log-key]')].find((node) => node.dataset.vehicleLogKey === pending.key);
    if (card) { pendingScrollKey.current = null; card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }, [rows, loading, page, pageSize]);
  const previewImage = activePreviewImage;

  if (permissionsLoading) return <PageLoader />;
  if (!canView) return <AccessDenied />;

  return (
    <div className="p-3 sm:p-4 lg:p-[22px] flex flex-col gap-[18px] min-h-full">
      <div className="w-full flex-1 flex flex-col p-3 sm:p-5 bg-[var(--bg1)] border border-[var(--bd)] rounded-[16px] gap-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <div className="w-full md:w-[320px]">
            <div className="relative">
              <Input
                type="text"
                placeholder="Search plate, model, camera..."
                className="pl-4 pr-10 shadow-none border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx)] h-10 text-sm focus:border-[var(--blue)]"
                value={search}
                onChange={(e) => {
                  const error = limitedTextError(e.target.value);
                  setSearchWarning(error);
                  if (!error) setSearch(e.target.value);
                }}
              />
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--tx3)]" />
            </div>
            {searchWarning && <div className="text-[var(--crit)] text-[10px] mt-1">{searchWarning}</div>}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <PresetDateRangePicker
              startDate={startDate}
              endDate={endDate}
              maxDate={moment().format('YYYY-MM-DD')}
              onRangeChange={({ start, end }) => {
                setStartDate(start ? moment(start).format('YYYY-MM-DD') : '');
                setEndDate(end ? moment(end).format('YYYY-MM-DD') : '');
                setPage(1);
              }}
            />
            <ExportButton
              onClick={() => runExport('excel')}
              disabled={Boolean(exporting) || !rows.length}
              className="disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {exporting === 'excel' ? 'Exporting…' : 'Excel'}
            </ExportButton>
            <ExportButton
              onClick={() => runExport('pdf')}
              disabled={Boolean(exporting) || !rows.length}
              className="disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {exporting === 'pdf' ? 'Exporting…' : 'PDF'}
            </ExportButton>
            <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="h-10 inline-flex items-center gap-2 px-3 rounded-lg text-sm font-medium cursor-pointer border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] hover:bg-[var(--bg3)] hover:text-[var(--tx)] transition-colors"
                >
                  <Filter className="w-4 h-4" />
                  Filters
                  {activeFiltersCount > 0 && (
                    <span className="bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] h-5 flex items-center justify-center">
                      {activeFiltersCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[380px] max-w-[calc(100vw-24px)] rounded-xl p-4" align="end">
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-[var(--bd)] pb-2">
                    <h4 className="font-semibold text-base text-[var(--tx)]">Filters</h4>
                    {activeFiltersCount > 0 && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="flex items-center gap-1 cursor-pointer text-xs text-[var(--brand)] hover:underline"
                      >
                        <RotateCcw className="w-3 h-3" /> Reset all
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
                      searchable
                      className="w-full"
                      maxHeight="max-h-40"
                      msg="No NVR Found"
                    />
                    <MultiSelect
                      options={cameraOptions}
                      value={channelIds}
                      onChange={setChannelIds}
                      placeholder="Select Camera"
                      searchable
                      className="w-full"
                      maxHeight="max-h-40"
                      msg="No Camera Found"
                    />
                    <VehicleNumberSelect
                      vehicleNumber={vehicleNumber}
                      setVehicleNumber={setVehicleNumber}
                      vehicleNumberList={filteredVehicleNumbers}
                      loading={vehicleNumbersLoading}
                      vehicleNumberSearch={vehicleNumberSearch}
                      setVehicleNumberSearch={setVehicleNumberSearch}
                      fullWidth
                    />
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            <AutoRefreshComponent
              isActive={autoRefresh}
              onActiveChange={setAutoRefresh}
              refreshInterval={refreshInterval}
              onIntervalChange={setRefreshInterval}
              onManualRefresh={load}
            />
          </div>
        </div>

        {backgroundRefreshFailed && (
          <p role="status" className="text-sm text-[var(--tx2)]">
            Automatic refresh failed. The list may be out of date.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-[var(--tx2)]">
            View
            <select value={viewMode} onChange={event => { setViewMode(event.target.value); setCustody(''); setPage(1); setSelected([]); }}
              className="h-9 px-3 rounded-lg border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx)] cursor-pointer">
              <option value="custody">Carry-forward custody</option>
              <option value="arrivals">Arrivals in date range</option>
            </select>
          </label>
          <span className="text-[11px] text-[var(--tx3)]">
            {showingReturns
              ? startDate && endDate
                ? 'Check-outs during the selected dates, including vehicles that checked in earlier.'
                : 'Vehicles whose latest visit ended with a check-out.'
              : viewMode === 'arrivals'
                ? 'Vehicles, IN/OUT counts and crossings from the selected dates. Custody is as of the range end.'
                : 'Vehicles still in custody as of the range end, including arrivals from earlier dates.'}
          </span>
        </div>
        {/* Custody filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-[10px] bg-[var(--bg2)] border border-[var(--bd)]">
            {CUSTODY_TABS.map((tab) => (
              <button
                key={tab.id || 'all'}
                type="button"
                onClick={() => {
                  setCustody(tab.id);
                  setPage(1);
                }}
                className="px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
                style={{
                  background: custody === tab.id ? 'var(--bg3)' : 'transparent',
                  color: custody === tab.id ? 'var(--tx)' : 'var(--tx3)',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canEdit && selected.length > 0 && <button type="button" disabled={loading || checkingOut}
            onClick={() => beginCheckout(selectable.filter(row => selected.includes(row.vehicleKey)))}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--violet)] text-white text-xs cursor-pointer disabled:opacity-50">
            <LogOut className="w-4 h-4" />Check out selected ({selected.length})
          </button>}
          <span className="text-[11px] text-[var(--tx3)] ml-auto">
            {totalCount} vehicle{totalCount === 1 ? '' : 's'}{showingReturns ? ' checked out' : viewMode === 'arrivals' ? ' arrived in range' : ''}
            {custody === '' && <> · {inCustodyCount} in custody</>}
          </span>
        </div>

        {/* Table */}
        <div className="relative overflow-auto customscrollbar border border-[var(--bd)] rounded-[12px] min-h-[320px]">
          {loading && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--bg1solid)]/70">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--tx3)]" />
            </div>
          )}

          <table className="w-full border-collapse min-w-[1000px]">
            <thead className="bg-[var(--bg2)]">
              <tr className="border-b border-[var(--bd)]">
                {canEdit && <th className={th}><input type="checkbox" aria-label="Select all in-custody vehicles on this page"
                  disabled={loading || checkingOut || !selectable.length}
                  checked={selectable.length > 0 && selectable.every(row => selected.includes(row.vehicleKey))}
                  onChange={event => setSelected(event.target.checked ? selectable.map(row => row.vehicleKey) : [])} /></th>}
                <th className={`${th} w-10`} />
                <th className={th}>Image</th>
                <SortTh label="Vehicle Number" field="vehicleNumber" sort={sort} onSort={toggleSort} />
                <SortTh label="Custody" field="custody" sort={sort} onSort={toggleSort} />
                <SortTh label="In / Out" field="inOut" sort={sort} onSort={toggleSort} />
                <SortTh label="NVR Name" field="nvrName" sort={sort} onSort={toggleSort} />
                <SortTh label="Camera Name" field="cameraName" sort={sort} onSort={toggleSort} />
                <SortTh label="First Check-In" field="firstCheckIn" sort={sort} onSort={toggleSort} />
                <SortTh label="Last Updated" field="lastUpdated" sort={sort} onSort={toggleSort} />
                {canEdit && <th className={th}>Action</th>}
              </tr>
            </thead>

            <tbody>
              {rows.map((row) => {
                const open = Boolean(expanded[row.vehicleKey]);
                const image = getImageUrl(row);
                return (
                  <React.Fragment key={row.vehicleKey}>
                    <tr
                      data-vehicle-log-key={row.vehicleKey}
                      onClick={() => toggleRow(row)}
                      className={`border-b border-[var(--bd)] hover:bg-[var(--bg2)] transition-colors cursor-pointer ${!previewImage && recentSlotKey === `${row.vehicleKey}:row` && recentPulse ? 'log-row-flash' : ''}`}
                    >
                      {canEdit && <td className={td} onClick={event => event.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${row.vehicleNumber || 'vehicle'}`} disabled={!row.canCheckout || loading || checkingOut}
                          checked={selected.includes(row.vehicleKey)} onChange={event => setSelected(previous => event.target.checked ? [...previous, row.vehicleKey] : previous.filter(key => key !== row.vehicleKey))} />
                      </td>}
                      <td className={`${td} text-[var(--tx3)]`}>
                        {open ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </td>
                      <td className={td}>
                        {image ? (
                          <ImageWithLoader
                            src={image}
                            alt={dash(row.vehicleNumber)}
                            className="w-12 h-9 rounded-md overflow-hidden border border-[var(--bd)]"
                            imgClassName="w-full h-full object-cover"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPreview(`${row.vehicleKey}:row`);
                            }}
                          />
                        ) : (
                          <span className="inline-flex items-center justify-center w-12 h-9 rounded-md bg-[var(--bg3)] text-[var(--tx3)]">
                            <CarFront className="w-4 h-4" />
                          </span>
                        )}
                      </td>
                      <td className={`${td} font-medium`}>{dash(row.vehicleNumber)}</td>
                      <td className={td}>
                        {typeof row.currentCustody === 'boolean' && row.currentCustody !== row.custody ? (
                          <div className="flex flex-col items-start gap-1 whitespace-nowrap">
                            <span className="text-[11px] text-[var(--tx3)]">Current <CustodyChip inCustody={row.currentCustody} /></span>
                            <span className="text-[11px] text-[var(--tx3)]">{startDate && endDate ? 'At range end' : 'Filtered'} <CustodyChip inCustody={row.custody} /></span>
                          </div>
                        ) : <CustodyChip inCustody={row.custody} />}
                      </td>
                      <td className={`${td} text-[var(--tx2)] whitespace-nowrap`}>
                        {row.checkInCount} / {row.checkOutCount}
                      </td>
                      <td className={td}>{dash(row?.nvrData?.nvrName)}</td>
                      <td className={td}>{cameraName(row)}</td>
                      <td className={`${td} whitespace-nowrap`}>
                        {fmtFirstCheckIn(row)}
                      </td>
                      <td className={`${td} whitespace-nowrap`}><Elapsed value={row.lastEventAt} /></td>
                      {canEdit && <td className={td}>{row.canCheckout && <button type="button" disabled={loading || checkingOut}
                        onClick={event => { event.stopPropagation(); beginCheckout([row]); }}
                        className="inline-flex items-center gap-1 text-xs text-[var(--violet)] whitespace-nowrap cursor-pointer disabled:opacity-50">
                        <LogOut className="w-3.5 h-3.5" />Check out
                      </button>}</td>}
                    </tr>

                    {open && (
                      <tr className="border-b border-[var(--bd)]">
                        <td colSpan={canEdit ? 11 : 9} className="p-0">
                          <div className="bg-[var(--bg2)] px-6 py-4">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tx2)] mb-2">
                              All crossings for {dash(row.vehicleNumber)}
                            </div>

                            {crossingsOf(row).length === 0 ? (
                              <div className="text-xs text-[var(--tx3)] py-3">
                                No crossings for this range.
                              </div>
                            ) : (
                              <div className="rounded-[10px] border border-[var(--bd)] bg-[var(--bg1solid)] divide-y divide-[var(--bd)]">
                                {crossingsOf(row).map((sub) => (
                                  <div
                                    key={sub._id}
                                    data-crossing-preview-key={`${row.vehicleKey}:${sub._id}`}
                                    className={`flex flex-wrap items-center gap-4 px-4 py-2.5 ${!previewImage && recentSlotKey === `${row.vehicleKey}:${sub._id}` && recentPulse ? 'log-row-flash' : ''}`}
                                  >
                                    <DirectionChip checkin={sub.checkin} />
                                    {sub.manualCheckout?.by && <span className="text-[11px] text-[var(--violet)]"
                                      title={`By ${sub.manualCheckout.email || sub.manualCheckout.by}${sub.manualCheckout.reason ? `: ${sub.manualCheckout.reason}` : ''}`}>
                                      Manual ? {sub.manualCheckout.email || sub.manualCheckout.by}{sub.manualCheckout.reason ? ` ? ${sub.manualCheckout.reason}` : ''}
                                    </span>}
                                    <span className="text-xs text-[var(--tx)] whitespace-nowrap">
                                      {fmtTime(sub.timeOfIncident)}
                                    </span>
                                    <span className="text-[11px] text-[var(--tx3)]">
                                      {dash(sub?.nvrData?.nvrName)} · {cameraName(sub)}
                                    </span>
                                    {sub.zone && (
                                      <span className="text-[11px] text-[var(--tx3)]">
                                        Zone: {sub.zone}
                                      </span>
                                    )}
                                    {getImageUrl(sub) && (
                                      <button
                                        type="button"
                                        onClick={() => openPreview(`${row.vehicleKey}:${sub._id}`)}
                                        className="ml-auto text-[11px] text-[var(--blue)] hover:underline cursor-pointer"
                                      >
                                        View image
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}

              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={canEdit ? 11 : 9} className="px-4 py-16 text-center">
                    <SearchX className="w-7 h-7 mx-auto text-[var(--tx3)] mb-2" />
                    <p className="text-sm text-[var(--tx2)]">
                      No vehicle check-in/out logs for this range.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        {!loading && rows.length > 0 && (
          <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 items-center gap-4">
            <div className="text-sm text-[var(--tx2)] bg-[var(--bg2)] px-3 py-1.5 font-normal rounded-[8px] w-fit inline-flex items-center gap-2">
              Total logs -{' '}
              <span className="text-[var(--violet)] font-semibold bg-[var(--violet)]/10 px-2.5 py-1 rounded-md">
                {totalCount}
              </span>
            </div>

            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className={`flex items-center justify-center w-8 h-8 rounded ${
                  page === 1
                    ? 'text-[var(--tx3)] cursor-not-allowed'
                    : 'text-[var(--tx2)] hover:bg-[var(--bg2)] cursor-pointer'
                }`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {(() => {
                const pages = [];
                const maxVisiblePages = 5;
                if (totalPages <= maxVisiblePages) {
                  for (let i = 1; i <= totalPages; i += 1) pages.push(i);
                } else if (page <= 3) {
                  for (let i = 1; i <= 4; i += 1) pages.push(i);
                  if (totalPages > 5) pages.push('...');
                  pages.push(totalPages);
                } else if (page >= totalPages - 2) {
                  pages.push(1);
                  if (totalPages > 5) pages.push('...');
                  for (let i = totalPages - 3; i <= totalPages; i += 1) pages.push(i);
                } else {
                  pages.push(1, '...');
                  for (let i = page - 1; i <= page + 1; i += 1) pages.push(i);
                  pages.push('...', totalPages);
                }
                return pages.map((p, index) =>
                  p === '...' ? (
                    <span
                      key={`ellipsis-${index}`}
                      className="flex items-center justify-center w-8 h-8 text-[var(--tx3)]"
                    >
                      ...
                    </span>
                  ) : (
                    <button
                      key={p}
                      onClick={() => setPage(p)}
                      className={`flex items-center justify-center w-8 h-8 rounded text-sm font-medium cursor-pointer ${
                        page === p
                          ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white'
                          : 'text-[var(--tx2)] hover:bg-[var(--bg2)]'
                      }`}
                    >
                      {p}
                    </button>
                  ),
                );
              })()}

              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className={`flex items-center justify-center w-8 h-8 rounded ${
                  page === totalPages
                    ? 'text-[var(--tx3)] cursor-not-allowed'
                    : 'text-[var(--tx2)] hover:bg-[var(--bg2)] cursor-pointer'
                }`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-center lg:justify-end gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-[var(--tx2)] whitespace-nowrap">Go to:</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[1-9][0-9]*"
                  value={gotoPage}
                  onChange={(e) => setGotoPage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    const n = Number(gotoPage);
                    if (Number.isFinite(n) && n >= 1) {
                      setPage(Math.min(totalPages, Math.max(1, Math.trunc(n))));
                    }
                    setGotoPage('');
                  }}
                  placeholder="Page"
                  className="h-9 w-16 border border-[var(--bd)] rounded-lg text-xs text-[var(--tx)] bg-[var(--bg2)] px-2 focus:outline-none focus:border-[var(--brand)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const n = Number(gotoPage);
                    if (Number.isFinite(n) && n >= 1) {
                      setPage(Math.min(totalPages, Math.max(1, Math.trunc(n))));
                    }
                    setGotoPage('');
                  }}
                  disabled={String(gotoPage).trim() === ''}
                  className="h-9 px-3 rounded-lg text-xs font-medium cursor-pointer bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-95 transition-opacity"
                >
                  Go
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs text-[var(--tx2)] whitespace-nowrap">Rows:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    const size = Number(e.target.value);
                    const anchor = recentRowIndex ?? (page - 1) * pageSize;
                    const targetPage = Math.min(Math.max(1, Math.ceil(totalCount / size)), Math.floor(anchor / size) + 1);
                    const key = previewSlots[previewIndex]?.rowKey || (recentSlotKey ? previewSlots.find((slot) => slot.key === recentSlotKey)?.rowKey : null);
                    pendingScrollKey.current = key ? { key, page: targetPage, size, oldRows: rows } : null;
                    setPageSize(size);
                    setPage(targetPage);
                  }}
                  className="h-9 border border-[var(--bd)] rounded-lg text-xs text-[var(--tx)] bg-[var(--bg2)] px-2 cursor-pointer focus:outline-none focus:border-[var(--brand)]"
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}
      </div>

      <ManualCheckoutDialog vehicles={checkoutRows} reason={checkoutReason} setReason={setCheckoutReason} busy={checkingOut}
        onCancel={() => setCheckoutRows([])} onConfirm={confirmCheckout} />
      {previewImage && (
        <ImagePreviewModal
          previewImage={previewImage}
          hasPrevious={previewIndex > 0 || page > 1}
          hasNext={previewIndex < previewImages.length - 1 || page < totalPages}
          onPrevious={() => movePreview(-1)}
          onNext={() => movePreview(1)}
          onClose={() => {
            const slot = previewSlots[previewIndex];
            pendingPreviewPage.current = null;
            setPreviewIndex(-1);
            setActivePreviewImage(null);
            if (slot) {
              setRecentSlotKey(slot.key);
              if (slot.key !== `${slot.rowKey}:row`) setExpanded((previous) => ({ ...previous, [slot.rowKey]: true }));
              setRecentPulse((pulse) => pulse + 1);
              requestAnimationFrame(() => {
                const target = [...document.querySelectorAll('[data-crossing-preview-key]')]
                  .find((node) => node.dataset.crossingPreviewKey === slot.key);
                target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              });
            }
          }}
        />
      )}
    </div>
  );
};

export default VehicleCheckInOutLogs;
