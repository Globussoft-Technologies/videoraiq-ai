import { detectionLogLabel, useDetectionDisplayNames, useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { detectionLogKeyForPath } from '@/layout/nav.config';
import useMetadataEffect from '@/hooks/useMetadataEffect';
import useLogPolling from '@/hooks/useLogPolling';
import useGenderAgeLiveUpdates from '@/hooks/useGenderAgeLiveUpdates';
import GenderAgeSummary from './components/GenderAgeSummary';
import EmotionGroupSummary from './components/EmotionGroupSummary';
import GenderFilter from './components/GenderFilter';
import React, { useEffect, useCallback, useMemo, useReducer, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import moment from 'moment-timezone';
import { Armchair, Disc3, LayoutGrid, List, Loader2, Cog, Power, PowerOff, Truck, UserX } from 'lucide-react';
import { getConfiguredTimezone } from '@/utils/timezone';
import { usePermissions } from '@/context/PermissionContext';
import AccessDenied from '@/components/AccessDenied';
import StockModeFilter from '@/components/StockModeFilter';
import CashZoneRoleSelect from '@/components/CashZoneRoleSelect';
import { STEEL_STACK_STOCK_SETTING_MODE } from '@/page/user/Configure/DetectionZoneMarking/constants';

import ReusableTablePage from '@/pages/AttendanceLogs/components/ReusableTablePage';
import AutoRefreshComponent from '@/pages/AttendanceLogs/components/AutoRefreshComponent';
import ExportButton from '@/pages/AttendanceLogs/components/ExportButton';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import IncidentPreviewModal from '@/page/user/Incidents/IncidentPreviewModal';
import { Popover, PopoverContent, PopoverTrigger } from '@/pages/AttendanceLogs/components/Popover';

import { initialState, reducer } from './incidentState';
// Keep the log renderer and exports on the same revision when staging caches source modules.
import { buildColumns, renderIncidentCard, StockPlaybackLink } from './incidentColumns?v=machine-ops-logs-4';
import { handleIncidentExport } from './incidentExport?v=machine-ops-logs-4';
import { handleStockCountingExport } from './stockCountingExport';
import { boxSplitLabel, stockMovementColumns } from './stockMovement';
import { packingExportValues, packingZones } from './boxPacking';
import { formatPackingTotalTime } from '@/pages/BoxPackingLogs/boxPackingData';
import { detectionLabel } from '@/lib/format';
import { POSTURE_SEAT_TARGETS, seatTargetLabel } from '@/helpers/postureSeatTargets';
import { formatMachineTotalTime } from '@/helpers/machineOpsDetection';
import IncidentFilterPopover from './components/IncidentFilterPopover';
import {
  getNVRs,
  getHygieneLogFilters,
  getchannels,
  fetchIncidentLogs,
  fetchDoorStatusLogs,
  fetchIncidentVehicleNumbers,
  fetchIncidentBoxTypes,
} from './Api';

const SUSPENDED_LOAD_STATUSES = [{ value: 'open', label: 'Open' }, { value: 'reviewed', label: 'Reviewed' }];
const SEVERITY_LEVELS = ['high', 'moderate', 'low'];
const SEAT_TARGET_ICONS = { '': Armchair, machine: Cog, coil: Disc3 };

const limitSearchCharacters = (value, limit) => {
  const characters = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value), ({ segment }) => segment)
    : Array.from(value);
  return characters.slice(0, limit).join('');
};

const incidentImageUrl = (value) => {
  if (!value) return null;
  const image = String(value).trim();
  if (/^(https?:|data:|blob:)/i.test(image)) return image;
  return `${import.meta.env.VITE_INCIDENT_URL || ''}${image}`;
};

const stockEventPreviewKey = (row, event, index) => (
  `stock-event:${event?._id || event?.eventId || `${row?.aggregationKey || row?._id || 'row'}-${index}`}`
);

function PdfViewPopover({ open, exportingFormat, onOpenChange, onSelect }) {
  const exporting = !!exportingFormat;
  return (
    <Popover open={open} onOpenChange={(nextOpen) => !exporting && onOpenChange(nextOpen)}>
      <PopoverTrigger asChild>
        <ExportButton>PDF</ExportButton>
      </PopoverTrigger>
      <PopoverContent className="w-[190px] overflow-hidden rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)] p-1.5 shadow-xl" align="end">
        <div className="space-y-1">
          <button
            type="button"
            disabled={exporting}
            onClick={() => onSelect('pdf')}
            className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold text-[var(--tx)] transition-colors hover:bg-[var(--bg2)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-red-500/10 text-red-500">
              {exportingFormat === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <List className="h-3.5 w-3.5" />}
            </span>
            <span className="truncate">Export List View</span>
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => onSelect('pdf-grid')}
            className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold text-[var(--tx)] transition-colors hover:bg-[var(--bg2)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--brand)]/10 text-[var(--brand)]">
              {exportingFormat === 'pdf-grid' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LayoutGrid className="h-3.5 w-3.5" />}
            </span>
            <span className="truncate">Export Grid View</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Shared page for the stevinrock incident-table logs (conveyor, crusher,
 * cylinder stacking, vehicle-obstruction, line-crossing, water-spill,
 * unauthorized-access).
 * Behaviour is identical to the ANPR log page; the `config` prop selects the
 * endpoint, title, columns, filters and export naming. Route it with a `key`
 * so navigating between log types remounts (resetting filters).
 */
const IncidentLogsPage = ({ config }) => {
  const maxDateDefault = useMemo(() => moment().endOf('day').toDate(), []);
  const REFRESH_KEY = `${config.storagePrefix}_auto_refresh_enabled`;
  const INTERVAL_KEY = `${config.storagePrefix}_auto_refresh_interval`;

  const labels = useDetectionLabels();
  const detectionNames = useDetectionDisplayNames();
  const { pathname } = useLocation();
  const logKey = detectionLogKeyForPath(pathname);
  const logSettingType = detectionNames.settingTypeByLogKey[logKey];
  const displayTitle = config.exportTitle || detectionLogLabel(detectionNames, logKey, '');
  const [state, dispatch] = useReducer(
    reducer,
    initialState,
    (baseState) => config.defaultDateRangeToday
      ? { ...baseState, startDate: moment().format('YYYY-MM-DD'), endDate: moment().format('YYYY-MM-DD') }
      : baseState,
  );
  const {
    rows: sourceRows,
    loading,
    error,
    totalCount,
    currentPage,
    sortOrder,
    sortField,
    searchInput,
    startDate,
    endDate,
    nvrList,
    cameraList,
    nvrIds,
    channelIds,
    severity,
    gender,
    zone,
    status,
    machineState,
    doorStatus,
    vehicleNumber,
    boxType,
    peopleCount,
    limit,
  } = state;

  const rows = useMemo(() => sourceRows.map((row) => {
    const type = row.incidentType || logSettingType;
    if (!labels.override(type)) return row;
    return { ...row, incidentDisplayName: labels.event(type, row.incidentName === '--' ? '' : row.incidentName) };
  }), [sourceRows, labels, logSettingType]);

  const [autoRefresh, setAutoRefresh] = useState(() => {
    const saved = localStorage.getItem(REFRESH_KEY);
    return saved !== null ? saved === 'true' : true;
  });
  const [refreshInterval, setRefreshInterval] = useState(() => {
    const parsed = parseInt(localStorage.getItem(INTERVAL_KEY), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30;
  });
  const [emotions, setEmotions] = useState([]);
  const [emotionOptions, setEmotionOptions] = useState([]);
  const [emotionCounts, setEmotionCounts] = useState([]);
  const [genderAgeSummary, setGenderAgeSummary] = useState(null);
  const [genderZoneOptions, setGenderZoneOptions] = useState([]);
  const [hygieneCategory, setHygieneCategory] = useState([]);
  const [manualTrigger, setManualTrigger] = useState(0);
  const fetchRequestId = useRef(0);
  const [viewMode, setViewMode] = useState(() => (config.tableOnly ? 'table' : 'grid')); // 'table' | 'grid'
  const [previewImage, setPreviewImage] = useState(null);
  const [videoPreview, setVideoPreview] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(-1);
  const [previewImageLoading, setPreviewImageLoading] = useState(false);
  const [recentlyViewedId, setRecentlyViewedId] = useState(null);
  const [recentlyViewedEventKey, setRecentlyViewedEventKey] = useState(null);
  const [recentlyViewedIndex, setRecentlyViewedIndex] = useState(null);
  const [recentlyViewedPulse, setRecentlyViewedPulse] = useState(0);
  const pendingPreviewPage = useRef(null);
  const loadedRowsPage = useRef(null);
  const [pdfViewOpen, setPdfViewOpen] = useState(false);
  const [pdfExportingFormat, setPdfExportingFormat] = useState('');
  const [exportingFormat, setExportingFormat] = useState('');
  const [severityTotals, setSeverityTotals] = useState({ high: 0, moderate: 0, low: 0 });
  const [postureTotals, setPostureTotals] = useState({ sitting: 0, standing: 0 });
  const [machineStateTotals, setMachineStateTotals] = useState({ on: 0, off: 0 });
  const [machineTimeTotals, setMachineTimeTotals] = useState(null);
  const [machineTotalCount, setMachineTotalCount] = useState(0);
  const [packingStatusTotals, setPackingStatusTotals] = useState({ all: 0, completed: 0, review: 0 });
  const [vehicleNumberList, setVehicleNumberList] = useState([]);
  const [vehicleNumberSearch, setVehicleNumberSearch] = useState('');
  const [boxTypeList, setBoxTypeList] = useState([]);
  const [stockDirection, setStockDirection] = useState('all');
  const [stockMode, setStockMode] = useState('');
  const showsStockMode = config.showStockCountingFields && !config.showSackFields;
  const stockIncidentMode = showsStockMode ? stockMode : undefined;
  const [postureFilter, setPostureFilter] = useState('');
  const [seatTargetFilter, setSeatTargetFilter] = useState('');
  const [zoneRole, setZoneRole] = useState('');
  const cashZoneRole = config.showCashMovementFields ? zoneRole : undefined;
  const [observedLayersFilter, setObservedLayersFilter] = useState('');
  const [observedLayerOptions, setObservedLayerOptions] = useState([]);
  const [stockSummary, setStockSummary] = useState({
    vehicles: 0,
    loadedBoxes: 0,
    unloadedBoxes: 0,
    totalBoxes: 0,
    events: 0,
  });

  const { permissions, loading: permissionsLoading } = usePermissions();
  const navigate = useNavigate();

  // Logs permissions may be flat ({ view, edit }) or nested per sub-section.
  // Resolve in order: section-specific → global → flat.
  const resolveLogPerm = (action) => {
    if (config.permissionModule) return permissions?.[config.permissionModule]?.[action] === true;
    const logs = permissions?.logs;
    if (!logs) return false;
    if (typeof logs[config.permissionKey]?.[action] === 'boolean') return logs[config.permissionKey][action];
    if (typeof logs.global?.[action] === 'boolean') return logs.global[action];
    if (typeof logs[action] === 'boolean') return logs[action];
    return false;
  };
  const canView = resolveLogPerm('view');
  const canEdit = resolveLogPerm('edit');

  /* ─────────────── Auto-refresh persistence ─────────────── */
  useEffect(() => localStorage.setItem(REFRESH_KEY, autoRefresh), [REFRESH_KEY, autoRefresh]);
  useEffect(() => localStorage.setItem(INTERVAL_KEY, refreshInterval), [INTERVAL_KEY, refreshInterval]);

  /* ─────────────── Filter metadata ─────────────── */
  useMetadataEffect(() => {
    (async () => {
      try {
        const res = config.showHygieneFields ? await getHygieneLogFilters() : await getNVRs();
        dispatch({ type: 'SET_NVR_LIST', value: config.showHygieneFields ? res?.data?.body?.data?.nvrs || [] : res?.data?.body?.data || [] });
      } catch (err) {
        console.log('Error fetching NVRs:', err);
      }
    })();
  }, [config.showHygieneFields], ["nvrs"]);

  useMetadataEffect(() => {
    (async () => {
      try {
        const res = config.showHygieneFields ? await getHygieneLogFilters() : await getchannels({ nvrIds });
        dispatch({ type: 'SET_CAMERA_LIST', value: config.showHygieneFields ? (res?.data?.body?.data?.cameras || []).filter(camera => !nvrIds.length || nvrIds.includes(camera.nvrId)) : res?.data?.body?.data || [] });
      } catch (err) {
        console.log('Error fetching channels:', err);
      }
    })();
  }, [config.showHygieneFields, nvrIds], ["cameras"]);

  useEffect(() => {
    if (!config.vehicleNumbersEndpoint) {
      setVehicleNumberList([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      fetchIncidentVehicleNumbers({
        endpoint: config.vehicleNumbersEndpoint,
        search: vehicleNumberSearch,
        startDate,
        endDate,
        nvrIds,
        channelIds,
      })
        .then((res) => {
          setVehicleNumberList(res?.data?.body?.data?.vehicleNumbers || []);
        })
        .catch((err) => {
          console.log(`Error fetching ${config.title} vehicle numbers:`, err);
          setVehicleNumberList([]);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [config.title, config.vehicleNumbersEndpoint, vehicleNumberSearch, startDate, endDate, nvrIds, channelIds]);

  useEffect(() => {
    if (!config.boxTypesEndpoint) {
      setBoxTypeList([]);
      return undefined;
    }
    fetchIncidentBoxTypes({
      endpoint: config.boxTypesEndpoint,
      startDate,
      endDate,
      nvrIds,
      channelIds,
      vehicleNumber,
    })
      .then((res) => setBoxTypeList(res?.data?.body?.data?.boxTypes || []))
      .catch((err) => {
        console.log(`Error fetching ${config.title} box types:`, err);
        setBoxTypeList([]);
      });
    return undefined;
  }, [config.boxTypesEndpoint, config.title, startDate, endDate, nvrIds, channelIds, vehicleNumber]);

  // Reset to page 1 when filters or page size change.
  useEffect(() => {
    dispatch({ type: 'SET_CURRENT_PAGE', value: 1 });
  }, [gender, zone, emotions, hygieneCategory, nvrIds, channelIds, severity, status, machineState, doorStatus, vehicleNumber, boxType, peopleCount, postureFilter, seatTargetFilter, observedLayersFilter]);

  useEffect(() => {
    if (zone) dispatch({ type: 'SET_ZONE', value: '' });
    setGenderZoneOptions([]);
  }, [startDate, endDate, nvrIds, channelIds]);

  const skip = (currentPage - 1) * limit;

  /* ─────────────── Data fetch ─────────────── */
  const fetchLogs = useCallback(async ({ background = false } = {}) => {
    const requestId = ++fetchRequestId.current;
    if (!background) dispatch({ type: 'SET_LOADING', value: true });
    dispatch({ type: 'SET_ERROR', value: null });
    try {
      const query = {
        endpoint: config.endpoint,
        method: config.method,
        skip,
        limit,
        startDate,
        endDate,
        sortField,
        sortOrder,
        nvrIds,
        channelIds,
        emotions: config.showEmotionFields ? emotions : undefined,
        gender: config.showGenderAgeFields ? gender : undefined,
        zone: (config.showGenderAgeFields || config.showZoneFilter) ? zone : undefined,
        hygieneCategory: config.showHygieneFields ? hygieneCategory : undefined,
        lightingCategory: config.showLightingFields ? hygieneCategory : undefined,
        severity: config.showStockCountingFields ? undefined : severity,
        status: config.showStatus ? status : undefined,
        machineState: config.showMachineStateFilter ? machineState : undefined,
        doorStatus: config.showDoorFields ? doorStatus : undefined,
        search: searchInput,
        vehicleNumber: config.showVehicleNumberFilter ? vehicleNumber : undefined,
        boxType: config.showBoxTypeFilter ? boxType : undefined,
        direction: config.showStockCountingFields ? stockDirection : undefined,
        incidentMode: stockIncidentMode,
        posture: config.showPostureFilter ? postureFilter : undefined,
      seatTarget: config.showPostureFilter ? seatTargetFilter : undefined,
        zoneRole: cashZoneRole,
        observedLayers: config.showObservedLayersFilter ? observedLayersFilter : undefined,
        peopleCount: config.showPeopleCountFilter ? peopleCount : undefined,
      };
      const filteredDoorRows = config.showDoorFields && doorStatus
        ? await fetchDoorStatusLogs({ ...query, doorStatus })
        : null;
      const res = filteredDoorRows ? null : await fetchIncidentLogs(query);
      const data = res?.data?.body?.data;
      let list = filteredDoorRows ? filteredDoorRows.slice(skip, skip + limit) : data?.data || [];
      let total = filteredDoorRows ? filteredDoorRows.length : data?.totalCount || 0;
      if (requestId !== fetchRequestId.current) return;
      if (config.showEmotionFields) {
        setEmotionOptions(data?.emotionOptions || []);
        setEmotionCounts(data?.emotionCounts || []);
      }
      if (config.showPostureFilter) {
        setPostureTotals(data?.postureCounts || { sitting: 0, standing: 0 });
      }
      if (config.showObservedLayersFilter) {
        setObservedLayerOptions(previous => [...new Set([
          ...previous,
          ...list.map(item => item.observedLayers).filter(value => value != null && value !== ''),
        ])].sort((a, b) => Number(a) - Number(b)));
      }
      if (config.showSuspendedLoadFields) {
        setGenderZoneOptions(data?.suspendedLoadAreas || []);
      } else if (config.showGenderAgeFields || config.showZoneFilter) {
        const nextSummary = data?.genderAgeSummary || null;
        if (config.showGenderAgeFields) setGenderAgeSummary(nextSummary);
        const responseZones = nextSummary?.zones?.map(item => item.zone) || [];
        const rowZones = list.map(item => item.zone).filter(Boolean);
        if (!zone) setGenderZoneOptions(previous => [...new Set([...previous, ...responseZones, ...rowZones])].sort((a, b) => a.localeCompare(b)));
      }

      // Box Packing is currently being validated with local sample records.
      // Keep the shared production table and controls, but populate it when
      // the endpoint returns an empty page so the UI can be reviewed before
      // the detection service has generated incidents.

      const mapped = list.map((item) => {
        const nvrId = item.nvrId?._id || item.nvrId?.id || item.nvrId || item.nvrData?._id || item.nvrData?.id;
        const channelId = item.channelId?._id || item.channelId?.id || item.channelId || item.cameraId || item.channelData?._id || item.channelData?.id;
        const nvr = nvrList.find((entry) => String(entry?._id || entry?.id) === String(nvrId));
        const camera = cameraList.find((entry) => String(entry?._id || entry?.id) === String(channelId));
        return ({
        ...item,
        ...(config.showBoxPackingFields ? packingExportValues(item) : {}),
        id: item._id,
        _id: item._id,
        incidentName: item.incidentName || '--',
        ...(config.showGenderAgeFields ? { zone: item.zone || (item.zoneIdx != null ? `Zone ${Number(item.zoneIdx) + 1}` : '--') } : {}),
        currentStatus: item.currentStatus || '--',
        nvrName: item.nvrData?.nvrName || item.nvrData?.name || item.nvrName || item.nvr?.nvrName || item.nvr?.name || nvr?.nvrName || nvr?.name || '--',
        channelName: item.channelData?.customName || item.channelData?.name || item.channelData?.cameraName || item.channelName || item.cameraName || item.camera?.name || camera?.customName || camera?.name || '--',
        nvrId,
        channelId,
        createdAt: item.timeOfIncident || item.createdAt,
        incidentImageUrl: incidentImageUrl(item.Image),
        severity: item.severity || '--',
        description: item.description || '--',
        posture: item.posture || '--',
        seatTarget: item.seat_target ? seatTargetLabel(item.seat_target) : '--',
        zone: item.zone || '--',
        observedLayers: item.observedLayers,
        count: item.count,
        alertThreshold: item.alertThreshold,
        fireCount: item.fireCount,
        smokeCount: item.smokeCount,
        isFallDetected: item.isFallDetected,
        evidenceScore: item.evidenceScore,
        isBlurred: item.isBlurred,
        tamperType: item.tamperType,
        stockMovement: item.stockMovement,
        stockCountBefore: item.stockCountBefore,
        stockCountAfter: item.stockCountAfter,
        vehicleNumber: String(item.vehicleNumber || '').trim() || (config.showStockCountingFields ? 'Unknown' : ''),
        direction: item.direction || item.stockMovement,
        boxCount: item.boxCount ?? item.count,
        loadedBoxCount: item.loadedBoxCount,
        unloadedBoxCount: item.unloadedBoxCount,
        boxTypes: item.boxTypes || (item.boxType ? [item.boxType] : []),
        eventCount: item.eventCount,
        sessionCount: item.sessionCount,
        defaultCountApplied: item.defaultCountApplied,
        truckPresent: item.truckPresent,
      });
      });

      loadedRowsPage.current = currentPage;
      dispatch({ type: 'SET_ROWS', value: mapped });
      dispatch({ type: 'SET_TOTAL_COUNT', value: total });
      if (config.showStockCountingFields) {
        setStockSummary(data?.summary || {
          vehicles: total,
          loadedBoxes: 0,
          unloadedBoxes: 0,
          totalBoxes: 0,
          events: 0,
        });
      }

      if (config.showStats !== false && !config.showStockCountingFields) {
        const counts = filteredDoorRows
          ? Object.fromEntries(SEVERITY_LEVELS.map((level) => [
            level,
            filteredDoorRows.filter((row) => String(row.severity || '').toLowerCase() === level).length,
          ]))
          : data?.severityCounts;
        if (counts) setSeverityTotals(counts);
      }
      if (config.showMachineOpsFields) {
        setMachineTotalCount(data?.machineTotalCount ?? data?.totalCount ?? 0);
        setMachineStateTotals(data?.machineStateCounts || { on: 0, off: 0 });
        setMachineTimeTotals(data?.machineTimeTotals || null);
      }
      if (config.showBoxPackingStatusFilter) {
        if (data?.boxStatusCounts) setPackingStatusTotals(data.boxStatusCounts);
      }
    } catch (err) {
      if (requestId !== fetchRequestId.current) return;
      console.log(`Error fetching ${config.title}:`, err);
      dispatch({ type: 'SET_ERROR', value: err });
    } finally {
      if (!background && requestId === fetchRequestId.current) {
        dispatch({ type: 'SET_LOADING', value: false });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gender, zone, emotions, hygieneCategory, skip, limit, startDate, endDate, sortField, sortOrder, nvrIds, channelIds, severity, config.showGenderAgeFields, config.showZoneFilter, config.showStockCountingFields, config.showMachineStateFilter, machineState, status, doorStatus, vehicleNumber, boxType, peopleCount, config.showPeopleCountFilter, stockDirection, stockIncidentMode, cashZoneRole, postureFilter, seatTargetFilter, config.showPostureFilter, observedLayersFilter, config.showObservedLayersFilter, searchInput, nvrList, cameraList]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs, manualTrigger]);

  useLogPolling(fetchLogs, autoRefresh, refreshInterval, loading);
  useGenderAgeLiveUpdates(fetchLogs, config.showGenderAgeFields && canView);

  /* ─────────────── Derived data ─────────────── */
  const nvrOptions = useMemo(
    () => nvrList.map((nvr) => ({ label: nvr.nvrName, id: nvr._id || nvr.id })),
    [nvrList]
  );
  const cameraOptions = useMemo(
    () => cameraList.map((cam) => ({ label: cam.customName || cam.name, id: cam._id || cam.id })),
    [cameraList]
  );

  const unauthorizedAccessLogs = config.storagePrefix === 'unauthorized_access';
  const enableViewExports = unauthorizedAccessLogs || config.enableViewExports === true;
  // The stock table keeps its event images inside collapsed row data. Include
  // those images in navigation even before the user expands a vehicle row.
  const previewNavigationEnabled = true;
  const previewRows = useMemo(() => {
    if (!previewNavigationEnabled) return [];
    const items = [];
    rows.forEach((row, rowOffset) => {
      if (row.incidentImageUrl) {
        items.push({
          previewKey: `incident:${row._id || row.aggregationKey || row.id}`,
          incidentImageUrl: row.incidentImageUrl,
          rowId: row.aggregationKey || row._id || row.id,
          rowOffset,
        });
      }
      if (config.showStockCountingFields) {
        (row.events || []).forEach((event, index) => {
          const eventImageUrl = incidentImageUrl(event?.Image);
          if (eventImageUrl) {
            items.push({
              previewKey: stockEventPreviewKey(row, event, index),
              incidentImageUrl: eventImageUrl,
              rowId: row.aggregationKey || row._id || row.id,
              rowOffset,
            });
          }
        });
      }
    });
    return items;
  }, [previewNavigationEnabled, rows, config.showStockCountingFields]);

  const rememberPreview = useCallback((entry) => {
    setRecentlyViewedId(entry.rowId);
    setRecentlyViewedEventKey(entry.previewKey.startsWith('stock-event:') ? entry.previewKey : null);
    setRecentlyViewedIndex((currentPage - 1) * limit + entry.rowOffset);
  }, [currentPage, limit]);

  const showPreviewAt = useCallback(
    (index) => {
      const nextRow = previewRows[index];
      if (!nextRow) return;
      rememberPreview(nextRow);
      setPreviewIndex(index);
      setPreviewImageLoading(true);
      setPreviewImage(nextRow.incidentImageUrl);
    },
    [previewRows, rememberPreview]
  );

  const openPreview = useCallback(
    (url, previewKey) => {
      if (!url) return;
      const index = previewNavigationEnabled
        ? (() => {
          const keyedIndex = previewKey
            ? previewRows.findIndex((row) => row.previewKey === previewKey)
            : -1;
          return keyedIndex >= 0
            ? keyedIndex
            : previewRows.findIndex((row) => row.incidentImageUrl === url);
        })()
        : -1;
      if (index >= 0) rememberPreview(previewRows[index]);
      setPreviewIndex(index);
      setPreviewImageLoading(true);
      setPreviewImage(url);
    },
    [previewNavigationEnabled, previewRows, rememberPreview]
  );

  const closePreview = useCallback(() => {
    pendingPreviewPage.current = null;
    if (recentlyViewedId != null) setRecentlyViewedPulse((pulse) => pulse + 1);
    setPreviewImage(null);
    setPreviewIndex(-1);
    setPreviewImageLoading(false);
  }, [recentlyViewedId]);

  const renderStockEvents = useCallback(
    (row) => {
      const events = Array.isArray(row?.events) ? row.events : [];
      return (
        <div className="bg-[var(--bg2)] px-5 py-4">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--tx2)]">
            <span>{config.showSackFields ? 'All sack movements for' : 'All stock movements for'}</span>
            <Truck
              className="h-3.5 w-3.5 shrink-0 text-black dark:text-[var(--blue)]"
              strokeWidth={2.75}
              aria-hidden="true"
            />
            <span>{row?.vehicleNumber || 'Unknown'}</span>
          </div>
          {events.length === 0 ? (
            <div className="py-3 text-xs text-[var(--tx3)]">No individual events are available.</div>
          ) : (
            <div className="relative divide-y divide-[var(--bd)] overflow-hidden rounded-[10px] border border-[var(--bd)] bg-[var(--bg1solid)]">
              {events.length > 1 && (
                <span className="absolute bottom-[42px] left-[26px] top-[42px] z-10 w-px bg-[var(--blue)] sm:left-[28px]" />
              )}
              {events.map((event, index) => {
                const direction = String(event?.direction || '').toLowerCase();
                const imageUrl = incidentImageUrl(event?.Image);
                const eventTime = event?.timeOfIncident
                  ? moment.utc(event.timeOfIncident).tz(getConfiguredTimezone())
                  : null;
                return (
                  <div
                    key={event?._id || event?.eventId || `${row?.aggregationKey || row?._id}-${index}`}
                    data-recent-log-event={stockEventPreviewKey(row, event, index)}
                    className={`grid min-h-[78px] grid-cols-[20px_82px_60px_125px_minmax(320px,1fr)_110px] items-center gap-x-3 px-4 py-2.5 transition-colors hover:bg-[var(--bg2)] sm:grid-cols-[24px_92px_68px_145px_minmax(360px,1fr)_110px] ${!previewImage && recentlyViewedPulse && recentlyViewedEventKey === stockEventPreviewKey(row, event, index) ? 'log-row-flash' : ''}`}
                  >
                    <div className="relative flex h-full min-h-[64px] items-center justify-center">
                      <span className="relative z-20 h-2 w-2 rounded-full bg-[var(--blue)]" />
                    </div>

                    <div className="text-left">
                      <div className="text-xs font-bold text-[var(--tx)]">
                        {eventTime ? eventTime.format('hh:mm A') : '--'}
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-[var(--tx3)]">
                        {eventTime ? eventTime.format('DD MMM YYYY') : '--'}
                      </div>
                    </div>

                    {imageUrl ? (
                      <button
                        type="button"
                        onClick={() => openPreview(imageUrl, stockEventPreviewKey(row, event, index))}
                        className="mt-0.5 h-12 w-[60px] cursor-pointer overflow-hidden rounded-md border border-[var(--bd)] bg-[var(--bg3)] shadow-sm transition hover:border-[var(--blue)] sm:w-16"
                        title="View incident image"
                      >
                        <img
                          src={imageUrl}
                          alt={`${direction || 'Stock movement'} incident`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="mt-0.5 flex h-12 w-[60px] items-center justify-center rounded-md border border-[var(--bd)] bg-[var(--bg3)] text-[9px] font-medium text-[var(--tx3)] sm:w-16">
                        No image
                      </div>
                    )}

                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-xs text-[var(--tx2)]">
                        <span className="font-bold text-[var(--tx)]">NVR Name:</span>{' '}
                        <span className="font-semibold">{event?.nvrName || '--'}</span>
                      </div>
                      <div className="mt-1 truncate text-[11px] text-[var(--tx2)]">
                        <span className="font-bold text-[var(--tx)]">Camera Name:</span>{' '}
                        <span className="font-semibold">{event?.channelName || '--'}</span>
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
                        <span
                          className={`inline-flex min-w-[76px] justify-center rounded-full px-2.5 py-1 text-[11px] font-bold capitalize ${
                            direction === 'loading'
                              ? 'bg-[var(--ok)]/15 text-[var(--ok)]'
                              : direction === 'unloading'
                                ? 'bg-[var(--warn)]/15 text-[var(--warn)]'
                                : 'bg-[var(--bg3)] text-[var(--tx2)]'
                          }`}
                        >
                          {direction || '--'}
                        </span>
                        <span className="text-[13px] text-[var(--tx2)]">
                          <span className="font-bold text-[var(--tx)]">{config.showSackFields ? 'Items:' : 'Boxes:'}</span>{' '}
                          <span className="font-semibold">{event?.boxCount ?? 0}</span>
                        </span>
                        <span className="text-[13px] text-[var(--tx2)]">
                          <span className="font-bold text-[var(--tx)]">{config.showSackFields ? 'Sacks / Cotton Boxes:' : 'Box Type:'}</span>{' '}
                          <span className="font-semibold capitalize">{boxSplitLabel(event)}</span>
                        </span>
                        {event?.description && (
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--tx2)]" title={event.description}>
                          <span className="font-bold text-[var(--tx)]">Description:</span>{' '}
                          {event.description}
                        </span>
                        )}
                    </div>
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--tx3)]">Preview</div>
                      <StockPlaybackLink incidentId={imageUrl ? event?._id : null} imageUrl={imageUrl} onPreview={() => openPreview(imageUrl, stockEventPreviewKey(row, event, index))} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    },
    [openPreview, config.showSackFields, previewImage, recentlyViewedPulse, recentlyViewedEventKey]
  );

  const pageCount = Math.max(1, Math.ceil(totalCount / limit));
  const movePreview = useCallback((direction) => {
    if (pendingPreviewPage.current) return;
    const index = previewIndex + direction;
    if (index >= 0 && index < previewRows.length) return showPreviewAt(index);
    const page = currentPage + direction;
    if (page < 1 || page > pageCount) return;
    pendingPreviewPage.current = { page, direction };
    setPreviewImageLoading(true);
    dispatch({ type: 'SET_CURRENT_PAGE', value: page });
  }, [previewIndex, previewRows.length, showPreviewAt, currentPage, pageCount]);

  useEffect(() => {
    const pending = pendingPreviewPage.current;
    if (!pending || loading || currentPage !== pending.page) return;
    if (error) {
      pendingPreviewPage.current = null;
      setPreviewImageLoading(false);
      return;
    }
    if (loadedRowsPage.current !== pending.page) return;
    if (previewRows.length) {
      pendingPreviewPage.current = null;
      showPreviewAt(pending.direction > 0 ? 0 : previewRows.length - 1);
      return;
    }
    const page = currentPage + pending.direction;
    if (page < 1 || page > pageCount) {
      pendingPreviewPage.current = null;
      setPreviewImageLoading(false);
      return;
    }
    pendingPreviewPage.current = { ...pending, page };
    dispatch({ type: 'SET_CURRENT_PAGE', value: page });
  }, [currentPage, loading, error, previewRows, pageCount, showPreviewAt]);

  const onSort = useCallback(
    (field) => {
      dispatch({ type: 'SET_SORT_FIELD', value: field });
      dispatch({ type: 'SET_SORT_ORDER', value: sortField === field && sortOrder === 'asc' ? 'desc' : 'asc' });
      dispatch({ type: 'SET_CURRENT_PAGE', value: 1 });
    },
    [sortField, sortOrder]
  );

  const columns = useMemo(
    () => {
      const allColumns = buildColumns(config, { onSort, onPreview: openPreview, onVideoPreview: setVideoPreview, sortField, sortOrder, recentlyViewedId: viewMode === 'grid' && !previewImage && recentlyViewedPulse ? recentlyViewedId : null });
      return config.showStockCountingFields ? stockMovementColumns(allColumns, stockDirection) : allColumns;
    },
    [config, onSort, openPreview, stockDirection, sortField, sortOrder, viewMode, previewImage, recentlyViewedId, recentlyViewedPulse]
  );

  const gridCard = useCallback(
    (item) => renderIncidentCard(item, config, { onPreview: openPreview, onVideoPreview: setVideoPreview }),
    [config, openPreview]
  );

  // KPI tiles — derived from the loaded page + server total (no placeholder data).
  const stats = useMemo(() => {
    if (config.showStats === false) return [];
    if (config.showSuspendedLoadFields) {
      const total = totalCount ?? 0;
      return [
        { label: 'Total Logs', value: total, color: 'var(--blue)' },
        { label: 'High', value: severityTotals.high || 0, color: 'var(--crit)' },
        { label: 'Moderate', value: severityTotals.moderate || 0, color: 'var(--warn)' },
        { label: 'Low', value: severityTotals.low || 0, color: 'var(--ok)' },
      ];
    }
    if (config.showMachineOpsFields) {
      const total = machineTotalCount;
      const onCount = machineStateTotals.on;
      const offCount = machineStateTotals.off;
      return [
        { label: 'Total Machine Logs', value: total, color: 'var(--blue)' },
        { label: 'Machine ON', value: onCount, color: 'var(--ok)' },
        { label: 'Machine OFF', value: offCount, color: 'var(--warn)' },
        { label: 'Total Active Time', value: formatMachineTotalTime(machineTimeTotals?.machineCount ? machineTimeTotals.activeSeconds : null), color: 'var(--ok)', title: 'Total ON time across selected cameras and dates, up to now. Includes ongoing runs. Unknown history is excluded; event filters do not change this total.' },
        { label: 'Total Idle Time', value: formatMachineTotalTime(machineTimeTotals?.machineCount ? machineTimeTotals.idleSeconds : null), color: 'var(--warn)', title: 'Total OFF time across selected cameras and dates, up to now. Includes ongoing idle periods. Unknown history is excluded; event filters do not change this total.' },
      ];
    }
    if (config.showPostureFilter) {
      return [
        { label: 'Person Posture Logs', value: totalCount ?? 0, color: 'var(--blue)' },
        { label: 'Sitting', value: postureTotals.sitting || 0, color: 'var(--violet)' },
        { label: 'Standing', value: postureTotals.standing || 0, color: 'var(--ok)' },
      ];
    }
    if (config.showBoxPackingFields) {
      const boxes = rows.reduce((sum, row) => sum + packingZones(row.zones).reduce((zoneSum, zone) => zoneSum + (Number(zone.boxNumber) || 0), 0), 0);
      const review = rows.filter((row) => /variance|review|pending/i.test(`${row.status || ''} ${row.confirmationReason || ''}`)).length;
      return [
        { label: 'Packing Events', value: totalCount ?? rows.length, color: 'var(--blue)' },
        { label: 'Boxes Packed', value: boxes, color: 'var(--ok)' },
        { label: 'Needs Review', value: review, color: 'var(--warn)' },
        { label: 'Total Time', value: formatPackingTotalTime(rows), color: 'var(--violet)' },
      ];
    }
    if (config.showStockCountingFields) {
      return [
        { label: config.statsLabel || 'Vehicles', value: stockSummary.vehicles ?? totalCount ?? 0, color: 'var(--blue)' },
        { label: config.showSackFields ? 'Loaded Items' : 'Loaded Boxes', value: stockSummary.loadedBoxes || 0, color: 'var(--ok)' },
        { label: config.showSackFields ? 'Unloaded Items' : 'Unloaded Boxes', value: stockSummary.unloadedBoxes || 0, color: 'var(--warn)' },
        { label: config.showSackFields ? 'Total Items' : 'Total Boxes', value: stockSummary.totalBoxes || 0, color: 'var(--violet)' },
      ];
    }
    return [
      { label: config.statsLabel || 'Incidents', value: totalCount ?? 0, color: 'var(--blue)' },
      { label: 'High', value: severityTotals.high || 0, color: 'var(--crit)' },
      { label: config.showLightingFields || config.showHygieneFields || config.showDoorFields ? 'Medium' : 'Moderate', value: severityTotals.moderate || 0, color: 'var(--warn)' },
      { label: 'Low', value: severityTotals.low || 0, color: 'var(--ok)' },
    ];
  }, [config.showStats, config.showSuspendedLoadFields, config.showPostureFilter, config.showMachineOpsFields, config.showStockCountingFields, config.showSackFields, config.showLightingFields, config.showHygieneFields, config.showDoorFields, config.statsLabel, severityTotals, postureTotals, machineStateTotals, machineTimeTotals, machineTotalCount, stockSummary, totalCount]);

  const exportParams = useMemo(
    () => ({
      startDate,
      endDate,
      sortField,
      sortOrder,
      nvrIds,
      channelIds,
      emotions: config.showEmotionFields ? emotions : undefined,
      gender: config.showGenderAgeFields ? gender : undefined,
      zone: (config.showGenderAgeFields || config.showZoneFilter) ? zone : undefined,
      hygieneCategory: config.showHygieneFields ? hygieneCategory : undefined,
      lightingCategory: config.showLightingFields ? hygieneCategory : undefined,
        severity: config.showStockCountingFields ? undefined : severity,
      status: config.showStatus ? status : undefined,
      machineState: config.showMachineStateFilter ? machineState : undefined,
      doorStatus: config.showDoorFields ? doorStatus : undefined,
      searchInput,
      vehicleNumber: config.showVehicleNumberFilter ? vehicleNumber : undefined,
      boxType: config.showBoxTypeFilter ? boxType : undefined,
      direction: config.showStockCountingFields ? stockDirection : undefined,
      incidentMode: stockIncidentMode,
      posture: config.showPostureFilter ? postureFilter : undefined,
        seatTarget: config.showPostureFilter ? seatTargetFilter : undefined,
      zoneRole: cashZoneRole,
      observedLayers: config.showObservedLayersFilter ? observedLayersFilter : undefined,
      peopleCount: config.showPeopleCountFilter ? peopleCount : undefined,
    }),
    [gender, zone, emotions, hygieneCategory, startDate, endDate, sortField, sortOrder, nvrIds, channelIds, severity, config.showGenderAgeFields, config.showZoneFilter, config.showStockCountingFields, config.showStatus, config.showMachineStateFilter, machineState, config.showDoorFields, status, doorStatus, config.showVehicleNumberFilter, vehicleNumber, config.showBoxTypeFilter, boxType, peopleCount, config.showPeopleCountFilter, stockDirection, stockIncidentMode, cashZoneRole, postureFilter, seatTargetFilter, config.showPostureFilter, observedLayersFilter, config.showObservedLayersFilter, searchInput]
  );

  const handleExport = useCallback(async (format) => {
    setExportingFormat(format);
    try {
      if (config.useVehicleStyleExport) {
        await handleStockCountingExport(format, { ...config, displayTitle }, exportParams);
      } else {
        await handleIncidentExport(format, { ...config, displayTitle, logSettingType, eventTitle: labels.event }, exportParams);
      }
    } finally {
      setExportingFormat('');
    }
  }, [config, exportParams, labels, displayTitle, logSettingType]);

  const handlePdfExport = useCallback(
    async (format) => {
      setPdfExportingFormat(format);
      try {
        await handleExport(format);
        setPdfViewOpen(false);
      } finally {
        setPdfExportingFormat('');
      }
    },
    [handleExport]
  );

  /* ─────────────── Guards ─────────────── */
  if (permissionsLoading) return null;
  if (!canView) {
    return <AccessDenied message={config.accessDenied} onBack={() => navigate(-1)} />;
  }

  return (
    <div className="p-3 sm:p-4 lg:p-[22px] flex flex-col gap-3 sm:gap-[18px] min-h-full">
      {videoPreview && (
        <IncidentPreviewModal
          item={videoPreview}
          channel={videoPreview.channelData}
          channelId={videoPreview.channelId}
          at={config.showTheftFields ? videoPreview.playbackStart || videoPreview.pickupTime : videoPreview.createdAt}
          useEventWindow={config.showSuspendedLoadFields}
          onClose={() => setVideoPreview(null)}
        />
      )}
      <ImagePreviewModal
        previewImage={previewImage}
        imageKey={previewRows[previewIndex]?.previewKey}
        zoomControlsPosition={config.showStockCountingFields ? 'left' : 'right'}
        loading={previewImageLoading}
        setLoading={setPreviewImageLoading}
        hasPrevious={previewNavigationEnabled && !pendingPreviewPage.current && (previewIndex > 0 || currentPage > 1)}
        hasNext={previewNavigationEnabled && !pendingPreviewPage.current && previewIndex >= 0 && (previewIndex < previewRows.length - 1 || currentPage < pageCount)}
        onPrevious={() => movePreview(-1)}
        onNext={() => movePreview(1)}
        onClose={closePreview}
      />

      {config.showGenderAgeFields && <GenderAgeSummary summary={genderAgeSummary} loading={loading} />}
      {config.showEmotionFields && <EmotionGroupSummary counts={emotionCounts} emotions={emotions} onChange={setEmotions} loading={loading} />}
      <ReusableTablePage
        stats={stats}
        loading={loading}
        error={error}
        data={rows}
        columns={columns}
        gridCard={config.tableOnly ? undefined : gridCard}
        recentlyViewedId={previewImage ? null : recentlyViewedId}
        recentlyViewedEventKey={!previewImage ? recentlyViewedEventKey : null}
        highlightRowId={recentlyViewedEventKey ? null : recentlyViewedId}
        autoExpandRowKey={!previewImage && recentlyViewedEventKey ? recentlyViewedId : null}
        autoExpandPulse={recentlyViewedPulse}
        recentlyViewedIndex={recentlyViewedIndex}
        recentlyViewedPulse={recentlyViewedPulse}
        viewMode={config.tableOnly ? 'table' : viewMode}
        onViewModeChange={config.tableOnly ? undefined : setViewMode}
        attendanceLogsCount={totalCount}
        currentPage={currentPage}
        setCurrentPage={(p) => dispatch({ type: 'SET_CURRENT_PAGE', value: p })}
        onPageChange={(p) => dispatch({ type: 'SET_CURRENT_PAGE', value: p })}
        limit={limit}
        onLimitChange={(v) => dispatch({ type: 'SET_LIMIT', value: v })}
        searchKeys={config.showBoxPackingFields ? ['boxId', 'completedBy', 'packingZone', 'endTimeSource', 'detectedVia', 'confirmationReason', 'nvrName', 'channelName', 'createdAt'] : ['incidentDisplayName', 'incidentName', 'nvrName', 'channelName', 'vehicleNumber', 'direction', 'boxTypes']}
        searchQuery={searchInput}
        onSearchChange={(v) => dispatch({
          type: 'SET_SEARCH_INPUT',
          value: config.showGenderAgeFields ? limitSearchCharacters(v, 50) : v,
        })}
        startDate={startDate}
        endDate={endDate}
        maxDate={maxDateDefault}
        datePickerVariant={config.datePickerVariant}
        dateFilterActions={config.showCashMovementFields ? (
          <CashZoneRoleSelect filter value={zoneRole} onChange={value => {
            setZoneRole(value);
            dispatch({ type: 'SET_CURRENT_PAGE', value: 1 });
          }} />
        ) : config.showPostureFilter ? (
          <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Posture" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
            {[['', 'All'], ['sitting', 'Sitting'], ['standing', 'Standing']].map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                aria-pressed={postureFilter === value}
                onClick={() => { setPostureFilter(value); dispatch({ type: 'SET_CURRENT_PAGE', value: 1 }); }}
                className={`h-full cursor-pointer rounded-[7px] px-3 text-xs font-semibold transition-colors ${postureFilter === value ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Seat target" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
            {[{ value: '', label: 'All seats' }, ...POSTURE_SEAT_TARGETS].map(({ value, label }) => {
              const Icon = SEAT_TARGET_ICONS[value] || Armchair;
              const active = seatTargetFilter === value;
              return (
                <button
                  key={value || 'all'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setSeatTargetFilter(value); dispatch({ type: 'SET_CURRENT_PAGE', value: 1 }); }}
                  className={`h-full cursor-pointer rounded-[7px] px-3 text-xs font-semibold transition-colors flex items-center gap-1.5 ${active ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
          </div>
        ) : config.showGenderAgeFields ? (
          <GenderFilter value={gender} onChange={value => dispatch({ type: 'SET_GENDER', value })} />
        ) : config.showMachineOpsFields ? (
          <div role="group" aria-label="Machine event" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
            {[
              ['', 'All', Cog],
              ['ON', 'ON', Power],
              ['OFF', 'OFF', PowerOff],
              ['PERSON_ABSENT', detectionLabel('machinePersonAbsence'), UserX],
            ].map(([value, label, Icon]) => {
              const active = (machineState || '') === value;
              return (
                <button
                  key={value || 'all'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => dispatch({ type: 'SET_MACHINE_STATE', value })}
                  className={`h-full cursor-pointer rounded-[7px] px-3 text-xs font-semibold transition-colors flex items-center gap-1.5 ${active ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
        ) : config.showDoorFields ? (
          <div role="group" aria-label="Door status" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
            {[['', 'All'], ['open', 'Open'], ['closed', 'Closed'], ['resolved', 'Resolved']].map(([value, label]) => (
              <button
                key={value || 'both'}
                type="button"
                aria-pressed={doorStatus === value}
                onClick={() => dispatch({ type: 'SET_DOOR_STATUS', value })}
                className={`h-full cursor-pointer rounded-[7px] px-3 text-xs font-semibold transition-colors ${doorStatus === value ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : config.showBoxPackingStatusFilter ? (
          <div role="group" aria-label="Box packing status" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
            {[['', 'ALL'], ['completed', 'COMPLETED'], ['review', 'NEEDS REVIEW']].map(([value, title]) => {
              const count = packingStatusTotals[value || 'all'] ?? 0;
              const active = (status || '') === value;
              return <button key={value || 'all'} type="button" aria-pressed={active} onClick={() => { dispatch({ type: 'SET_STATUS', value }); dispatch({ type: 'SET_CURRENT_PAGE', value: 1 }); }} className={`h-full cursor-pointer rounded-[7px] border-0 px-3 text-[10px] font-semibold tracking-[0.02em] transition-colors ${active ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm' : 'bg-transparent text-[var(--tx2)] hover:text-[var(--tx)]'}`}>{title} <span className="ml-1 opacity-70">{count}</span></button>;
            })}
          </div>
        ) : config.showStockCountingFields ? (
          <>
            {showsStockMode && (
              <StockModeFilter value={stockMode} onChange={(mode) => {
                setStockMode(mode);
                if (mode === STEEL_STACK_STOCK_SETTING_MODE) setStockDirection('all');
                dispatch({ type: 'SET_CURRENT_PAGE', value: 1 });
              }} />
            )}
            {stockIncidentMode !== STEEL_STACK_STOCK_SETTING_MODE && (
              <div role="group" aria-label="Stock movement" className="flex items-center gap-1 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] p-1 h-10">
                {[['all', 'All'], ['loading', 'Loaded'], ['unloading', 'Unloaded']].map(([value, title]) => (
                  <button key={value} type="button" aria-pressed={stockDirection === value} onClick={() => {
                    setStockDirection(value);
                    dispatch({ type: 'SET_CURRENT_PAGE', value: 1 });
                  }} className={`h-full px-3 rounded-[7px] text-xs font-semibold cursor-pointer transition-colors ${stockDirection === value ? 'bg-gradient-to-br from-[var(--blue)] to-[var(--violet)] text-white shadow-sm' : 'text-[var(--tx2)] hover:text-[var(--tx)]'}`}>{title}</button>
                ))}
              </div>
            )}
          </>
        ) : undefined}
        renderExpandedRow={config.showStockCountingFields ? renderStockEvents : undefined}
        tableContainerClassName={config.showStockCountingFields ? '!border-[var(--blue)]' : ''}
        tableHeaderClassName={config.showStockCountingFields
          ? '!bg-slate-700 !text-white [&_tr]:!border-slate-700 [&_th]:!text-white [&_button]:!text-white'
          : ''}
        onDateRangeChange={({ start, end }) => {
          const toIso = (d) => (d instanceof Date ? moment(d).format('YYYY-MM-DD') : d);
          let s = start ? toIso(start) : null;
          let e = end ? toIso(end) : null;
          if (s && !e) e = s;
          if (!s && e) s = e;
          if (moment(s).isAfter(moment(e))) {
            const tmp = s;
            s = e;
            e = tmp;
          }
          dispatch({ type: 'SET_START_DATE', value: s });
          dispatch({ type: 'SET_END_DATE', value: e });
        }}
      >
        {canEdit && (
          <ExportButton
            onClick={() => handleExport('excel')}
            disabled={Boolean(exportingFormat) || !rows.length}
            className="disabled:cursor-not-allowed disabled:opacity-50"
          >
            {exportingFormat === 'excel' ? 'Exporting…' : 'Excel'}
          </ExportButton>
        )}
        {canEdit && enableViewExports ? (
          <PdfViewPopover
            open={pdfViewOpen}
            exportingFormat={pdfExportingFormat}
            onOpenChange={setPdfViewOpen}
            onSelect={handlePdfExport}
          />
        ) : (
          canEdit && (
            <ExportButton
              onClick={() => handleExport('pdf')}
              disabled={Boolean(exportingFormat) || !rows.length}
              className="disabled:cursor-not-allowed disabled:opacity-50"
            >
              {exportingFormat === 'pdf' ? 'Exporting…' : 'PDF'}
            </ExportButton>
          )
        )}

        <IncidentFilterPopover
          dropdownsOutside={config.filterDropdownsOutside}
          showEmotion={config.showEmotionFields}
          showZoneFilter={config.showGenderAgeFields || config.showZoneFilter}
          zone={zone}
          setZone={value => dispatch({ type: 'SET_ZONE', value })}
          zoneOptions={genderZoneOptions}
          zoneFilterPlaceholder={config.showSuspendedLoadFields ? 'All crane areas' : config.showSittingOnCanZone ? 'All zone names' : 'All zones'}
          zoneSearchPlaceholder={config.showSuspendedLoadFields ? 'Search crane areas...' : config.showSittingOnCanZone ? 'Search zone names...' : 'Search zones...'}
          emotions={emotions}
          setEmotions={setEmotions}
          emotionOptions={[...new Set([...emotionOptions, ...emotions])].map(value => ({ id: value, label: value }))}
          showHygieneCategory={config.showHygieneFields}
          showLightingCategory={config.showLightingFields}
          hygieneCategory={hygieneCategory}
          setHygieneCategory={setHygieneCategory}
          nvrOptions={nvrOptions}
          nvrIds={nvrIds}
          setNvrIds={(v) => dispatch({ type: 'SET_NVR_IDS', value: Array.isArray(v) ? v : [] })}
          setChannelIds={(v) => dispatch({ type: 'SET_CHANNEL_IDS', value: Array.isArray(v) ? v : [] })}
          cameraOptions={cameraOptions}
          channelIds={channelIds}
          severity={severity}
          setSeverity={(v) => dispatch({ type: 'SET_SEVERITY', value: v })}
          showSeverity={config.showSeverityFilter !== false}
          mediumSeverityLabel={config.showLightingFields || config.showHygieneFields || config.showDoorFields}
          multiSeverity={config.showHygieneFields}
          showStatus={config.showStatus}
          statusOptions={config.showSuspendedLoadFields ? SUSPENDED_LOAD_STATUSES : undefined}
          status={status}
          setStatus={(v) => dispatch({ type: 'SET_STATUS', value: v })}
          showVehicleNumber={config.showVehicleNumberFilter}
          vehicleNumber={vehicleNumber}
          setVehicleNumber={(v) => dispatch({ type: 'SET_VEHICLE_NUMBER', value: v })}
          vehicleNumberList={vehicleNumberList}
          vehicleNumberSearch={vehicleNumberSearch}
          setVehicleNumberSearch={setVehicleNumberSearch}
          showBoxType={config.showBoxTypeFilter}
          boxType={boxType}
          setBoxType={(v) => dispatch({ type: 'SET_BOX_TYPE', value: v })}
          boxTypeOptions={boxTypeList.map((value) => ({
            value,
            label: value.replace(/\b\w/g, (letter) => letter.toUpperCase()),
          }))}
          showObservedLayers={config.showObservedLayersFilter}
          observedLayers={observedLayersFilter}
          setObservedLayers={(value) => { setObservedLayersFilter(value); dispatch({ type: 'SET_CURRENT_PAGE', value: 1 }); }}
          observedLayerOptions={observedLayerOptions}
          showPeopleCount={config.showPeopleCountFilter}
          peopleCount={peopleCount}
          setPeopleCount={(value) => { dispatch({ type: 'SET_PEOPLE_COUNT', value }); dispatch({ type: 'SET_CURRENT_PAGE', value: 1 }); }}
        />

        <AutoRefreshComponent
          isActive={autoRefresh}
          onActiveChange={setAutoRefresh}
          refreshInterval={refreshInterval}
          onIntervalChange={setRefreshInterval}
          onManualRefresh={() => setManualTrigger((prev) => prev + 1)}
        />
      </ReusableTablePage>
    </div>
  );
};

export default IncidentLogsPage;
