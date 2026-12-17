import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, List, Grid2x2, Download, X, Loader2, ChevronLeft, ChevronRight, ChevronDown, ImageOff, History } from 'lucide-react';
import { toast } from 'sonner';
import { DOWNLOADS, STATUS_META, devColor } from '../data';
import { exportMeasurementRecords } from '../export';
import { getMeasurementExportRows, getMeasurementRecords, toIsoWindow } from '../api';
import SnapshotPreviewModal from './SnapshotPreviewModal';
import RefreshControl from '@/components/RefreshControl';
import { groupMeasurementRecords, groupKey } from '../groupRecords';
import { formatTime12, formatWhen12 } from '../formatWhen';

// snap | order·ref | sku·model | printed | measured | Δ | conf | match | station | when·result
// Every column is a fixed width so nothing stretches into a mid-table gap; the
// MATCH bar takes any surplus on wide viewports (1fr), keeping slack at the
// right edge. Widen ORDER·REF / SKU·MODEL to use the freed space.
const GRID_COLS =
  '112px 52px minmax(200px,1.15fr) minmax(184px,1.05fr) 112px 118px 118px 56px 150px 82px 122px';
// Must be at least the sum of the fixed/minimum columns, gaps and horizontal
// padding. If this is smaller, the final STATION / STATUS / WHEN columns can
// overflow the row itself, leaving their background and borders unpainted.
const GRID_MIN_W = 1448;

// DS measurement confidence → colour + label. Anything under 0.6 is unreliable
// and the printed/measured comparison should not be trusted without the photo.
const confMeta = (c) => {
  if (c == null) return { color: 'var(--tx3)', label: '—' };
  if (c >= 0.8) return { color: 'var(--ok)', label: c.toFixed(2) };
  if (c >= 0.6) return { color: 'var(--warn)', label: c.toFixed(2) };
  return { color: 'var(--crit)', label: c.toFixed(2) };
};

// The backend averages the length, width and height scores. devFrac remains a
// fallback for compatibility while frontend and backend versions roll out.
const matchPctOf = (r) => {
  // The API uses null to mean that the comparison is incomplete. Do not fall
  // back to devFrac in that case: missing dimensions/confidence must not look
  // like a 100% match when devFrac happens to be 0.
  if (r.matchPct === null) return null;
  if (Number.isFinite(r.matchPct)) return Math.max(0, Math.min(100, Math.round(r.matchPct)));
  if (!Number.isFinite(r.devFrac)) return null;
  return Math.max(0, Math.round(100 - r.devFrac * 100));
};

const matchLabel = (r) => {
  if (r.devPct === 'QR unread') return 'QR unread';
  const pct = matchPctOf(r);
  return pct == null ? '—' : `${pct}% match`;
};

// Status filter pill — `accent` is a theme-token colour for the active state.
const StatusPill = ({ active, accent = 'var(--blue)', onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    style={active ? { background: accent, borderColor: accent } : undefined}
    className={`inline-flex items-center text-[11.5px] font-semibold px-[12px] h-[32px] rounded-[8px] cursor-pointer border transition-colors select-none ${
      active
        ? 'text-white'
        : 'bg-[var(--bg2)] text-[var(--tx2)] border-[var(--bd)] hover:text-[var(--tx)]'
    }`}
  >
    {children}
  </button>
);

// MATCH cell — a bar showing the match % with the "NN% match" label beside it.
//  • ≥ 70% match  → green
//  • 30–70%       → amber (drifting toward the tolerance edge)
//  • < 30%        → red
//  •  0%          → out of tolerance (Mismatch)
const matchColor = (pct) =>
  pct >= 70 ? 'var(--ok)' : pct >= 30 ? 'var(--warn)' : 'var(--crit)';

// What the MATCH %, bar length and colour mean — shown on hovering the bar.
const MATCH_LEGEND = [
  { when: 'all axes close', label: '70–100% match', dot: 'var(--ok)', bar: 'green bar' },
  { when: 'partial agreement', label: '30–69% match', dot: 'var(--warn)', bar: 'amber bar' },
  { when: 'little agreement', label: '0–29% match', dot: 'var(--crit)', bar: 'red bar' },
  { when: 'QR unread', label: 'QR unread', dot: 'var(--tx3)', bar: 'grey, empty bar' },
];

const MatchLegendPopover = ({ anchor }) => {
  if (!anchor) return null;
  const top = Math.min(anchor.bottom + 6, window.innerHeight - 190);
  const left = Math.min(anchor.left, window.innerWidth - 312);
  return (
    <div
      className="fixed z-[80] w-[300px] p-[11px_13px] rounded-[10px] bg-[var(--bg1solid)] border border-[var(--bd2)] shadow-2xl pointer-events-none"
      style={{ top, left }}
    >
      <div className="text-[10.5px] font-semibold text-[var(--tx)]">Match to label</div>
      <div className="text-[9.5px] text-[var(--tx3)] mt-[2px] mb-[8px] leading-[1.4]">
        Average of length, width and height scores · Pass still requires every axis within tolerance
      </div>
      {MATCH_LEGEND.map((m) => (
        <div key={m.when} className="flex items-center gap-[7px] py-[3px]">
          <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: m.dot }} />
          <span className="text-[10px] text-[var(--tx2)] flex-1 min-w-0">
            {m.when}
            <span className="block text-[8.5px] text-[var(--tx3)]">{m.bar}</span>
          </span>
          <span
            className="font-[var(--mono)] text-[9.5px] font-semibold shrink-0"
            style={{ color: m.dot }}
          >
            {m.label}
          </span>
        </div>
      ))}
    </div>
  );
};

const MatchCell = ({ r }) => {
  const unread = r.devPct === 'QR unread';
  const incomplete = unread && r.matchPct === 0;
  const pct = matchPctOf(r) ?? 0;
  const color = matchColor(pct);
  const [anchor, setAnchor] = useState(null);
  return (
    <span className="flex items-center gap-[8px] min-w-0">
      <span
        className="w-[70px] shrink-0 h-[6px] rounded-[3px] bg-[var(--track)] overflow-hidden block"
        onMouseEnter={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setAnchor(null)}
      >
        {(!unread || incomplete) && (
          <span
            className="block h-full rounded-[3px] transition-[width]"
            style={{ width: `${Math.max(pct, 3)}%`, background: color }}
          />
        )}
      </span>
      <span
        className="font-[var(--mono)] text-[9.5px] whitespace-nowrap shrink-0"
        style={{ color: unread && !incomplete ? 'var(--tx3)' : color }}
      >
        {incomplete ? '0% match' : matchLabel(r)}
      </span>
      {anchor && <MatchLegendPopover anchor={anchor} />}
    </span>
  );
};

// Grid-mode equivalent of the list MATCH cell. Keep the same custom legend
// and hover behavior instead of falling back to the browser's native title.
const GridMatchBar = ({ r }) => {
  const [anchor, setAnchor] = useState(null);
  const unread = r.devPct === 'QR unread';
  const matchP = matchPctOf(r);
  const incomplete = unread && r.matchPct === 0;
  return (
    <>
      <span
        className="flex-1 h-[6px] rounded-[3px] bg-[var(--track)] overflow-hidden block"
        onMouseEnter={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setAnchor(null)}
      >
        {(!unread || incomplete) && (
          <span
            className="block h-full rounded-[3px]"
            style={{ width: `${Math.max(matchP ?? 0, 3)}%`, background: matchColor(matchP ?? 0) }}
          />
        )}
      </span>
      {anchor && <MatchLegendPopover anchor={anchor} />}
    </>
  );
};

// SNAP thumbnail with a graceful fallback: a muted "no image" tile when the
// row has no snapshot URL, or when the URL fails to load (404 / expired).
const NoImageTile = ({ size = 'sm' }) => (
  <span
    className={`${
      size === 'lg' ? 'w-full h-full' : 'w-[44px] h-[30px]'
    } shrink-0 rounded-[6px] bg-[var(--bg2)] border border-[var(--bd)] flex flex-col items-center justify-center gap-[2px] text-[var(--tx3)]`}
    title="No snapshot"
  >
    <ImageOff size={size === 'lg' ? 22 : 13} strokeWidth={1.6} />
    {size === 'lg' && <span className="font-[var(--mono)] text-[9px]">No snapshot</span>}
  </span>
);

const SnapThumb = ({ src, onOpen }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <NoImageTile />;
  return (
    <button
      type="button"
      onClick={onOpen}
      title="View snapshot"
      className="w-[44px] h-[30px] shrink-0 rounded-[6px] overflow-hidden bg-[var(--bg2)] block cursor-pointer border-0 p-0 transition-opacity hover:opacity-80"
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        className="w-full h-full object-cover"
        onError={() => setFailed(true)}
      />
    </button>
  );
};

const ImageThumb = ({ src, label, onOpen }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <NoImageTile />;
  return <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(); }} title={`View ${label}`} className="w-[44px] h-[30px] shrink-0 rounded-[6px] overflow-hidden bg-[var(--bg2)] block cursor-pointer border-0 p-0 transition-opacity hover:opacity-80"><img src={src} alt="" loading="lazy" className="w-full h-full object-cover" onError={() => setFailed(true)} /></button>;
};

// Large snapshot for the grid card — same fallback, fills its container.
const SnapImage = ({ src }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-[4px] text-[var(--tx3)]">
        <ImageOff size={24} strokeWidth={1.5} />
        <span className="font-[var(--mono)] text-[10px]">No snapshot</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      className="absolute inset-0 w-full h-full object-cover"
      onError={() => setFailed(true)}
    />
  );
};

const DevTriple = ({ r }) => (
  <span className="flex gap-[6px] font-[var(--mono)] text-[11px] font-semibold whitespace-nowrap">
    <span style={{ color: devColor(r.devL) }}>{r.devL}</span>
    <span className="text-[var(--tx3)]">/</span>
    <span style={{ color: devColor(r.devB) }}>{r.devB}</span>
    <span className="text-[var(--tx3)]">/</span>
    <span style={{ color: devColor(r.devH) }}>{r.devH}</span>
  </span>
);

const DL_KEY = { PDF: 'pdf', XLSX: 'xlsx', CSV: 'csv' };

// Gradient fill + soft glow per format — same treatment as the Live Demo
// "All · Excel / All · PDF" buttons.
const DL_STYLE = {
  PDF: {
    background: 'linear-gradient(135deg,#ff7a7a,#ff4d4d)',
    boxShadow: '0 6px 16px rgba(255,77,77,0.3)',
  },
  XLSX: {
    background: 'linear-gradient(135deg,#34d399,#22c55e)',
    boxShadow: '0 6px 16px rgba(34,197,94,0.3)',
  },
  CSV: {
    background: 'linear-gradient(135deg,#67e8f9,#22d3ee)',
    boxShadow: '0 6px 16px rgba(34,211,238,0.3)',
  },
};

const PAGE_SIZES = [12, 25, 50, 100];

const MeasurementRecords = ({ dateRange }) => {
  const [statusF, setStatusF] = useState('all');
  const [dbStatusF, setDbStatusF] = useState('all');
  const [skuF, setSkuF] = useState('all');
  const [q, setQ] = useState('');
  // Debounced copy of `q` — the actual value sent to the API.
  const [qDebounced, setQDebounced] = useState('');
  const [view, setView] = useState('list');
  // Index into the CURRENT PAGE of the record whose snapshot is open.
  const [previewIdx, setPreviewIdx] = useState(-1);

  const [pageSelection, setPageSelection] = useState(null);
  const [pageSize, setPageSize] = useState(12);
  const [goto, setGoto] = useState('');

  // Server-filtered records from /measurement-logs.
  const [records, setRecords] = useState([]);
  const [totalRows, setTotalRows] = useState(0);
  const [totalGroups, setTotalGroups] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const requestPending = useRef(false);
  const [exporting, setExporting] = useState(false);
  // SKU / station option lists — captured from the first successful response
  // and kept stable so narrowing a filter never empties its own dropdown.
  const [skuList, setSkuList] = useState([]);

  const fromDate = dateRange?.from || null;
  const toDate = dateRange?.to || null;
  const scope = JSON.stringify([fromDate, toDate, statusF, dbStatusF, skuF, qDebounced, pageSize]);
  const page = pageSelection?.scope === scope ? pageSelection.number : 1;
  const setPage = (next) => setPageSelection((selection) => ({
    scope,
    number: typeof next === 'function' ? next(selection?.scope === scope ? selection.number : 1) : next,
  }));
  const filters = useMemo(() => ({
    ...toIsoWindow({ from: fromDate, to: toDate }),
    ...(statusF !== 'all' && { status: statusF }),
    ...(dbStatusF !== 'all' && { recordStatus: dbStatusF }),
    ...(skuF !== 'all' && { sku: skuF }),
    ...(qDebounced && { q: qDebounced }),
  }), [fromDate, toDate, statusF, dbStatusF, skuF, qDebounced]);

  useEffect(() => {
    setPageSelection((selection) => selection?.scope === scope ? selection : null);
  }, [scope]);

  // Debounce the free-text search so we don't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const controller = new AbortController();
    requestPending.current = true;
    setLoading(true);
    getMeasurementRecords({ ...filters, groupBy: 'order', skip: (page - 1) * pageSize, limit: pageSize }, { signal: controller.signal })
      .then(({ rows, total, totalGroups: groupCount, skus }) => {
        if (controller.signal.aborted) return;
        if (!Number.isInteger(groupCount)) throw new Error('Invalid measurement page response');
        const lastPage = Math.max(1, Math.ceil(groupCount / pageSize));
        if (page > lastPage) {
          setPageSelection({ scope, number: lastPage });
          return;
        }
        setRecords(rows);
        setTotalRows(total);
        setTotalGroups(groupCount);
        setError('');
        // Only seed the option lists from an unfiltered-ish response so a
        // narrow filter can't shrink the choices permanently.
        if (skus?.length) setSkuList((prev) => (skus.length >= prev.length ? skus : prev));
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e?.message || 'Failed to load records');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          requestPending.current = false;
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
      requestPending.current = false;
    };
  }, [filters, page, pageSize, refreshKey, scope]);

  const skuOptions = useMemo(() => {
    const base = skuList.length
      ? skuList
      : [...new Set(records.map((r) => r.sku).filter((s) => s && s !== '—'))].sort();
    return ['all', ...base];
  }, [skuList, records]);
  /* station filter removed */
  /* const stationOptions = useMemo(() => {
    const base = stationList.length
      ? stationList
      : [...new Set(records.map((r) => r.station).filter((s) => s && s !== '—'))].sort();
    return ['all', ...base];
  }, [stationList, records]); */

  const filterActive = statusF !== 'all' || dbStatusF !== 'all' || skuF !== 'all' || q;

  const clear = () => {
    setStatusF('all');
    setDbStatusF('all');
    setSkuF('all');
    setQ('');
  };

  const pageGroups = useMemo(() => groupMeasurementRecords(records), [records]);
  const [expanded, setExpanded] = useState(() => new Set());
  // A silent refresh replaces `records` even when the user is reviewing the
  // same ORDER. Keep that group open; only a filter change resets the view.
  useEffect(() => setExpanded(new Set()), [statusF, dbStatusF, skuF, qDebounced, fromDate, toDate]);
  const toggleGroup = (key) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const pageCount = Math.max(1, Math.ceil(totalGroups / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageStart = (safePage - 1) * pageSize;
  const pageRows = useMemo(() => pageGroups.flatMap((group) => expanded.has(group.key) ? group.records : group.records.slice(0, 1)), [pageGroups, expanded]);
  const pageGroupByKey = useMemo(() => new Map(pageGroups.map((group) => [group.key, group])), [pageGroups]);
  const hasExpandedPageGroup = pageGroups.some((group) => expanded.has(group.key) && group.records.length > 1);
  const expandedPageGroups = pageGroups.filter((group) => expanded.has(group.key) && group.records.length > 1);
  const expandedChildCount = expandedPageGroups.reduce((count, group) => count + group.records.length - 1, 0);
  const previewItems = useMemo(
    () => pageRows.flatMap((r) => [
      (r.qrImageUrl || r.shot) && { src: r.qrImageUrl || r.shot, label: 'QR Capture' },
      r.measurementImageUrl && { src: r.measurementImageUrl, label: 'Measurement Frame' },
    ].filter(Boolean)),
    [pageRows],
  );
  const previewIndexFor = (row, image) => {
    const rowIndex = pageRows.indexOf(row);
    const before = pageRows.slice(0, rowIndex).reduce(
      (count, item) => count + Boolean(item.qrImageUrl || item.shot) + Boolean(item.measurementImageUrl),
      0,
    );
    return before + (image === 'measurement' ? Number(Boolean(row.qrImageUrl || row.shot)) : 0);
  };

  // Close any open snapshot when the visible page changes underneath it.
  useEffect(() => {
    setPreviewIdx(-1);
  }, [safePage, scope]);

  const shown = totalRows;
  const download = async (format) => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportMeasurementRecords(format, await getMeasurementExportRows(filters));
    } catch (error) {
      toast.error(error?.message || 'Failed to load records for export');
    } finally {
      setExporting(false);
    }
  };

  const gotoPage = () => {
    const n = parseInt(goto, 10);
    if (Number.isFinite(n)) setPage(Math.min(Math.max(n, 1), pageCount));
    setGoto('');
  };

  const selectCls =
    'h-[34px] pl-[11px] pr-[26px] rounded-[8px] bg-[var(--bg2)] border border-[var(--bd)] text-[12px] text-[var(--tx2)] cursor-pointer outline-none transition-colors hover:border-[var(--blue)] focus:border-[var(--blue)] focus:text-[var(--tx)]';
  const fieldWrap =
    'flex items-center gap-[7px] h-[34px] px-[10px] rounded-[8px] bg-[var(--bg2)] border border-[var(--bd)] text-[var(--tx3)] transition-colors focus-within:border-[var(--blue)] focus-within:text-[var(--tx2)]';

  return (
    <div className="relative z-10 bg-[var(--bg1)] border border-[var(--bd)] rounded-[14px] overflow-visible">
      {/* ── single-row toolbar ── */}
      <div className="flex items-center gap-2 p-[13px_16px] border-b border-[var(--bd)] flex-wrap">
        <span className="font-[var(--disp)] font-semibold text-[14px] mr-2">Measurement Records</span>
        <StatusPill active={statusF === 'all'} onClick={() => setStatusF('all')}>All</StatusPill>
        <StatusPill active={statusF === 'pass'} accent="var(--ok)" onClick={() => setStatusF('pass')}>Pass</StatusPill>
        <StatusPill active={statusF === 'mismatch'} accent="var(--crit)" onClick={() => setStatusF('mismatch')}>Mismatch</StatusPill>
        <StatusPill active={statusF === 'qrerr'} accent="var(--warn)" onClick={() => setStatusF('qrerr')}>QR Error</StatusPill>
        <select
          className={selectCls}
          value={dbStatusF}
          onChange={(e) => setDbStatusF(e.target.value)}
          aria-label="Filter by record status"
        >
          <option value="all">Record status: All</option>
          <option value="pending">Pending</option>
          <option value="accepted">Accepted</option>
          <option value="rejected">Rejected</option>
        </select>

        <select className={selectCls} value={skuF} onChange={(e) => setSkuF(e.target.value)}>
          {skuOptions.map((v) => (
            <option key={v} value={v}>{v === 'all' ? 'All SKUs' : v}</option>
          ))}
        </select>
        <span className={`${fieldWrap} w-[190px]`}>
          <Search size={14} strokeWidth={1.8} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Order / Ref / SKU"
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] font-[var(--mono)] text-[var(--tx)] placeholder:text-[var(--tx3)]"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="shrink-0 text-[var(--tx3)] hover:text-[var(--crit)] transition-colors"
              aria-label="Clear search"
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          )}
        </span>

        {filterActive && (
          <button
            type="button"
            onClick={clear}
            className="flex items-center gap-[5px] h-[34px] px-[10px] rounded-[8px] text-[11.5px] font-semibold text-[var(--crit)] border border-[var(--bd)] hover:border-[var(--crit)] hover:bg-[rgba(255,77,77,.08)] cursor-pointer transition-colors whitespace-nowrap"
          >
            <X size={13} strokeWidth={2.2} />Clear
          </button>
        )}

        <span className="ml-auto flex w-full min-w-0 max-w-full flex-wrap items-center gap-[10px] sm:w-auto">
          {loading ? (
            <Loader2 size={13} className="animate-spin text-[var(--tx3)]" />
          ) : (
            error && (
              <span
                className="font-[var(--mono)] text-[9px] font-semibold text-[var(--crit)] border border-[var(--crit)] rounded-[4px] px-[5px] py-px"
                title={error}
              >
                ERROR
              </span>
            )
          )}
          <span className="font-[var(--mono)] text-[10.5px] text-[var(--tx3)]">
            {shown} record{shown === 1 ? '' : 's'}
          </span>
          <div className="flex gap-[3px] bg-[var(--bg2)] border border-[var(--bd)] rounded-[8px] p-[3px]">
            <button
              type="button"
              onClick={() => setView('list')}
              style={view === 'list' ? { background: 'linear-gradient(135deg,var(--blue),var(--violet))' } : undefined}
              className={`flex items-center gap-1 text-[11px] font-semibold px-[9px] py-[5px] rounded-[6px] cursor-pointer transition-colors ${
                view === 'list' ? 'vq-primary-gradient text-white' : 'text-[var(--tx2)] hover:text-[var(--tx)]'
              }`}
            >
              <List size={13} />List
            </button>
            <button
              type="button"
              onClick={() => setView('grid')}
              style={view === 'grid' ? { background: 'linear-gradient(135deg,var(--blue),var(--violet))' } : undefined}
              className={`flex items-center gap-1 text-[11px] font-semibold px-[9px] py-[5px] rounded-[6px] cursor-pointer transition-colors ${
                view === 'grid' ? 'vq-primary-gradient text-white' : 'text-[var(--tx2)] hover:text-[var(--tx)]'
              }`}
            >
              <Grid2x2 size={13} />Grid
            </button>
          </div>
          {DOWNLOADS.map((d) => (
            <button
              key={d.fmt}
              type="button"
              onClick={() => download(DL_KEY[d.fmt])}
              disabled={exporting || loading || !shown}
              title={`Export ${shown} record${shown === 1 ? '' : 's'} as ${d.fmt}`}
              className="vq-primary-gradient flex items-center gap-[6px] shrink-0 font-[var(--mono)] text-[11px] font-semibold rounded-[9px] px-[13px] py-[7px] cursor-pointer border-0 text-white transition-all hover:brightness-105 active:scale-95 disabled:opacity-50"
              style={DL_STYLE[d.fmt]}
            >
              <Download size={13} />{d.fmt}
            </button>
          ))}
          <RefreshControl
            storageKey="measurement_logs"
            onManualRefresh={() => { if (!requestPending.current) setRefreshKey((key) => key + 1); }}
          />
        </span>
      </div>

      {view === 'list' ? (
        <div className="max-h-[520px] overflow-auto">
          <div style={{ minWidth: GRID_MIN_W }}>
          <div
            className="relative grid w-full min-w-full h-[42px] box-border items-center gap-x-[10px] p-[8px_16px] border-b border-[var(--bd2)] font-[var(--mono)] text-[11px] font-bold tracking-[.06em] text-[var(--tx3)] bg-[var(--bg1solid)] sticky top-0 z-[5] isolate [&>span]:min-w-0 [&>span]:whitespace-nowrap [&>span]:overflow-hidden [&>span]:text-ellipsis"
            style={{ gridTemplateColumns: GRID_COLS }}
          >
            <span className="pl-[54px]">SNAP</span><span className="pl-[4px]">MEAS</span><span>ORDER · REF</span><span>SKU · MODEL</span>
            <span>PRINTED L×W×H (in)</span><span>MEASURED L×W×H (in)</span><span>Δ L / W / H (in)</span>
            <span>CONF</span><span>MATCH</span><span>STATUS</span><span>WHEN · RESULT</span>
          </div>
          <div>
            {pageRows.map((r, idx) => {
              const sm = STATUS_META[r.status];
              const group = pageGroupByKey.get(groupKey(r));
              const isLatest = group?.records[0] === r;
              const canExpand = isLatest && group.records.length > 1;
              const isExpanded = expanded.has(group.key);
              return (
                <div
                  key={r.id}
                  onClick={canExpand || !isLatest ? () => toggleGroup(group.key) : undefined}
                  title={!isLatest ? 'Click to collapse measurements' : canExpand ? 'Click to expand or collapse measurements' : undefined}
                  className={`relative grid gap-x-[10px] p-[10px_16px] items-center text-[12.5px] transition-colors ${canExpand || !isLatest ? 'cursor-pointer' : ''} ${isLatest ? isExpanded ? 'border-b border-b-[var(--blue)] shadow-[inset_4px_0_0_var(--violet),inset_0_0_0_1px_var(--blue)]' : 'border-b border-b-[var(--bd)] bg-[var(--bg1)] hover:bg-[var(--bg2)]' : 'bg-[var(--bg2)] before:absolute before:left-[24px] before:top-0 before:bottom-0 before:w-[3px] before:bg-[var(--blue)] before:pointer-events-none after:absolute after:left-[27px] after:right-0 after:bottom-0 after:h-px after:bg-[var(--bd)] after:pointer-events-none hover:brightness-[0.98]'}`}
                  style={{ gridTemplateColumns: GRID_COLS, ...(isLatest && isExpanded ? { background: 'linear-gradient(90deg, color-mix(in srgb, var(--violet) 14%, var(--bg1)), color-mix(in srgb, var(--blue) 7%, var(--bg1)))' } : {}) }}
                >
                  <span className="flex items-center gap-2">
                    {canExpand ? <button type="button" aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${group.records.length - 1} additional measurements for order ${r.orderId}, ref ${r.refNo}`} aria-expanded={isExpanded} onClick={(event) => { event.stopPropagation(); toggleGroup(group.key); }} className="inline-flex shrink-0 items-center gap-[3px] rounded-[6px] border border-[var(--blue)] px-[5px] py-[3px] font-[var(--mono)] text-[9px] font-bold text-white shadow-sm cursor-pointer hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--blue)]" style={{ background: 'linear-gradient(135deg,var(--blue),var(--violet))' }}>{isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{group.records.length - 1}</button> : <span className="w-[40px] shrink-0" />}
                    <ImageThumb src={r.qrImageUrl || r.shot} label="QR capture" onOpen={() => setPreviewIdx(previewIndexFor(r, 'qr'))} />
                  </span>
                  <ImageThumb src={r.measurementImageUrl} label="measurement frame" onOpen={() => setPreviewIdx(previewIndexFor(r, 'measurement'))} />
                  <span className="min-w-0">
                    <span className="block font-[var(--mono)] text-[11.5px] font-semibold whitespace-nowrap overflow-hidden text-ellipsis">{r.orderId}</span>
                    <span className="block font-[var(--mono)] text-[10px] text-[var(--tx3)] whitespace-nowrap overflow-hidden text-ellipsis">
                      {r.refNo}
                      {r.orderItem && r.orderItem !== '—' ? ` · ${r.orderItem}` : ''}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block font-[var(--mono)] text-[11.5px] font-semibold tracking-[.03em] whitespace-nowrap overflow-hidden text-ellipsis">
                      {r.sku}
                    </span>
                    <span className="block text-[11px] text-[var(--tx3)] whitespace-nowrap overflow-hidden text-ellipsis">
                      {[r.model, r.colour].filter((v) => v && v !== '—').join(' · ') || '—'}
                    </span>
                  </span>
                  <span className="font-[var(--mono)] text-[11px] text-[var(--tx2)] whitespace-nowrap">{r.declared}&#8243;</span>
                  <span
                    className="font-[var(--mono)] text-[11px] font-semibold text-[var(--tx)] whitespace-nowrap"
                    title={`DS raw ${r.measuredRaw}${r.measuredUnit ? ` (${r.measuredUnit})` : ''}${
                      r.implausible ? ' — low DS confidence, verify against the photo' : ''
                    }`}
                  >
                    {r.measured}&#8243;
                  </span>
                  <DevTriple r={r} />
                  {(() => {
                    const cm = confMeta(r.confidence);
                    return (
                      <span
                        className="flex items-center gap-[4px] font-[var(--mono)] text-[10.5px] font-bold whitespace-nowrap"
                        style={{ color: cm.color }}
                        title={`DS confidence ${cm.label}`}
                      >
                        <span className="w-[6px] h-[6px] rounded-full shrink-0" style={{ background: cm.color }} />
                        {cm.label}
                      </span>
                    );
                  })()}
                  <MatchCell r={r} />
                  <span
                    className="font-[var(--mono)] text-[10px] font-semibold whitespace-nowrap overflow-hidden text-ellipsis"
                    style={{ color: r.recordStatus === 'accepted' ? 'var(--ok)' : r.recordStatus === 'rejected' ? 'var(--crit)' : r.recordStatus === 'pending' ? 'var(--warn)' : 'var(--tx3)' }}
                    title="Persisted measurement incident status"
                  >
                    {r.recordStatus}
                  </span>
                  <span title={formatWhen12(r)}>
                    <span className="block font-[var(--mono)] text-[11px] text-[var(--tx2)]">{formatTime12(r.time)}</span>
                    <span className="block font-[var(--mono)] text-[9px] text-[var(--tx3)]">{r.date}</span>
                    <span
                      className="flex items-center gap-[5px] text-[10px] font-semibold mt-[2px]"
                      style={{ color: sm.color }}
                    >
                      <span
                        className="w-[6px] h-[6px] rounded-full shrink-0"
                        style={{ background: sm.color }}
                      />
                      {sm.label}
                    </span>
                  </span>
                </div>
              );
            })}
            {!pageRows.length && (
              <div className="p-8 text-center text-[12.5px] text-[var(--tx3)]">
                {loading ? 'Loading…' : 'No records match these filters.'}
              </div>
            )}
          </div>
          </div>
        </div>
      ) : (
        <div className={`p-4 grid gap-4 ${hasExpandedPageGroup ? 'grid-cols-1 lg:grid-cols-2 lg:h-[770px]' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 items-start'}`}>
          <div className={`grid auto-rows-max gap-[13px] ${hasExpandedPageGroup ? 'grid-cols-1 sm:grid-cols-2 max-h-[700px] lg:max-h-none lg:min-h-0 lg:h-full overflow-y-auto content-start pr-1' : 'col-span-full grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'}`}>
          {pageGroups.map((group) => {
            const isExpanded = expanded.has(group.key);
            return <div key={group.key} className={`min-w-0 rounded-[13px] overflow-hidden border bg-[var(--bg2)] ${isExpanded ? 'border-[var(--blue)] shadow-[0_0_0_2px_color-mix(in_srgb,var(--blue)_18%,transparent)]' : 'border-[var(--bd)]'}`}>
              {group.records.slice(0, 1).map((r, idx) => {
            const sm = STATUS_META[r.status];
            const canExpand = idx === 0 && group.records.length > 1;
            const cm = confMeta(r.confidence);
            const matchP = matchPctOf(r);
            const hasShot = Boolean(r.shot || r.qrImageUrl || r.measurementImageUrl);
            return (
              <div
                key={r.id}
                className="overflow-hidden transition-colors hover:border-[var(--blue)] flex flex-col"
                style={isExpanded ? { background: 'linear-gradient(135deg, color-mix(in srgb, var(--violet) 12%, var(--bg2)), color-mix(in srgb, var(--blue) 7%, var(--bg2)))' } : undefined}
              >
                {/* Snapshot */}
                <div
                  onClick={() => hasShot && setPreviewIdx(previewIndexFor(r, 'qr'))}
                  className={`relative ${hasExpandedPageGroup ? 'aspect-[16/9]' : 'aspect-[16/10]'} bg-[#0a0e15] shrink-0 ${
                    hasShot ? 'cursor-pointer' : ''
                  }`}
                  title={hasShot ? 'View snapshot' : undefined}
                >
                  <SnapImage src={r.shot} />
                  {hasShot && (
                    <div className="absolute inset-0 bg-gradient-to-b from-black/10 to-black/55" />
                  )}
                  {/* status badge */}
                  <div
                    className="absolute top-2 right-[9px] font-[var(--mono)] text-[9px] font-bold bg-black/65 px-[6px] py-[2px] rounded-[5px] backdrop-blur-sm"
                    style={{ color: sm.color, border: `1px solid ${sm.color}` }}
                  >
                    {sm.label}
                  </div>
                  {/* confidence badge */}
                  <div
                    className="absolute top-2 left-[9px] font-[var(--mono)] text-[9px] font-bold bg-black/65 px-[6px] py-[2px] rounded-[5px] backdrop-blur-sm"
                    style={{ color: cm.color }}
                  >
                    conf {cm.label}
                  </div>
                </div>

                {/* Body */}
                <div className="p-[11px] flex flex-col gap-[7px] flex-1">
                  <div>
                    {canExpand && <button type="button" aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${group.records.length - 1} previous measurements for order ${r.orderId}, ref ${r.refNo}`} aria-expanded={isExpanded} onClick={() => toggleGroup(group.key)} className="mb-2 inline-flex items-center gap-[3px] rounded-[6px] border border-[var(--blue)] px-[6px] py-[3px] text-[9px] font-bold text-white shadow-sm cursor-pointer hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--blue)]" style={{ background: 'linear-gradient(135deg,var(--blue),var(--violet))' }}>{isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}{isExpanded ? 'Collapse' : 'Expand'}<span className="ml-[2px] rounded-full bg-white/20 px-[5px] font-[var(--mono)] text-[8px]">{group.records.length - 1}</span></button>}
                    <div className="text-[12px] font-semibold whitespace-nowrap overflow-hidden text-ellipsis">
                      {[r.sku, r.model].filter((v) => v && v !== '—').join(' · ')}
                    </div>
                    <div className="font-[var(--mono)] text-[9.5px] text-[var(--tx3)] mt-[2px] whitespace-nowrap overflow-hidden text-ellipsis">
                      order {r.orderId} · ref {r.refNo}
                    </div>
                  </div>

                  {/* printed → measured */}
                  <div className="grid grid-cols-2 gap-[6px] font-[var(--mono)] text-[10px]">
                    <div className="rounded-[6px] bg-[var(--bg1)] border border-[var(--bd)] px-[8px] py-[5px]">
                      <div className="text-[8px] uppercase tracking-wide text-[var(--tx3)]">Printed</div>
                      <div className="text-[var(--tx2)] font-semibold whitespace-nowrap overflow-hidden text-ellipsis">
                        {r.declared}&#8243;
                      </div>
                    </div>
                    <div
                      className="rounded-[6px] bg-[var(--bg1)] border border-[var(--bd)] px-[8px] py-[5px]"
                      title={
                        r.implausible
                          ? `DS raw ${r.measuredRaw}${r.measuredUnit ? ` (${r.measuredUnit})` : ''} — low DS confidence, verify against the photo`
                          : undefined
                      }
                    >
                      <div className="text-[8px] uppercase tracking-wide text-[var(--tx3)]">Measured</div>
                      <div className="font-semibold text-[var(--tx)] whitespace-nowrap overflow-hidden text-ellipsis">
                        {r.measured}&#8243;
                      </div>
                    </div>
                  </div>

                  {/* deviation triple */}
                  <div className="flex items-center gap-[8px]">
                    <span className="text-[8px] uppercase tracking-wide text-[var(--tx3)] font-[var(--mono)]">
                      Δ L/W/H
                    </span>
                    <span className="flex gap-[6px] font-[var(--mono)] text-[11px] font-semibold">
                      <span style={{ color: devColor(r.devL) }}>{r.devL}</span>
                      <span className="text-[var(--tx3)]">/</span>
                      <span style={{ color: devColor(r.devB) }}>{r.devB}</span>
                      <span className="text-[var(--tx3)]">/</span>
                      <span style={{ color: devColor(r.devH) }}>{r.devH}</span>
                    </span>
                  </div>

                  {/* match bar */}
                  <div className="flex items-center gap-[8px]">
                    <GridMatchBar r={r} />
                    <span
                      className="font-[var(--mono)] text-[9.5px] font-semibold whitespace-nowrap shrink-0"
                      style={{
                        color:
                          r.devPct === 'QR unread' && r.matchPct !== 0
                            ? 'var(--tx3)' : matchColor(matchP ?? 0),
                      }}
                    >
                      {r.devPct === 'QR unread' && r.matchPct === 0 ? '0% match' : matchLabel(r)}
                    </span>
                  </div>

                  {/* footer: time */}
                  <div className="mt-auto flex items-center justify-end font-[var(--mono)] text-[9.5px] text-[var(--tx3)] pt-[3px] border-t border-[var(--bd)]">
                    <span className="shrink-0">{r.date} · {formatTime12(r.time)}</span>
                  </div>
                </div>
              </div>
            );
              })}
            </div>;
          })}
          {!pageGroups.length && (
            <div className="col-span-full p-8 text-center text-[12.5px] text-[var(--tx3)]">
              {loading ? 'Loading…' : 'No records match these filters.'}
            </div>
          )}
          </div>
          {hasExpandedPageGroup && <div className="min-w-0 lg:min-h-0 lg:h-full lg:flex lg:flex-col lg:border-l-[3px] lg:border-l-[var(--blue)] lg:pl-4">
            <div className="mb-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[10px] rounded-[12px] border border-[var(--blue)] p-[14px] shadow-sm" style={{ background: 'linear-gradient(135deg, color-mix(in srgb, var(--blue) 10%, var(--bg1)), color-mix(in srgb, var(--violet) 7%, var(--bg1)))' }}>
                <span className="shrink-0 rounded-[9px] p-[8px] text-white shadow-sm" style={{ background: 'linear-gradient(135deg,var(--blue),var(--violet))' }}><History size={17} /></span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><h3 className="text-[14px] font-semibold text-[var(--tx)]">Measurement history</h3><span className="rounded-full px-[8px] py-[2px] font-[var(--mono)] text-[10px] font-bold text-white" style={{ background: 'var(--blue)' }}>{expandedChildCount}</span></div>
                  <p className="mt-[5px] text-[11px] leading-[1.8] text-[var(--tx2)]">{expandedPageGroups.length} expanded order{expandedPageGroups.length === 1 ? '' : 's'} · newer measurements first within each order.</p>
                </div>
              <button type="button" onClick={() => setExpanded(new Set())} aria-label="Close measurement history" className="inline-flex shrink-0 items-center gap-1 rounded-[7px] border border-[var(--blue)] bg-[var(--bg1)] px-[10px] py-[6px] text-[11px] font-bold text-[var(--blue)] cursor-pointer hover:bg-[var(--bg2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--blue)]"><X size={13} />Close</button>
            </div>
            {hasExpandedPageGroup ? (
              <div className="grid auto-rows-max grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 content-start gap-[13px] max-h-[700px] lg:max-h-none lg:min-h-0 lg:flex-1 overflow-y-auto pr-1">
                {expandedPageGroups.flatMap((group) => group.records.slice(1).map((r, index) => {
                  const sm = STATUS_META[r.status];
                  const cm = confMeta(r.confidence);
                  const image = r.qrImageUrl || r.shot || r.measurementImageUrl;
                  return <article key={r.id} className="min-w-0 overflow-hidden rounded-[12px] border border-[var(--bd)] bg-[var(--bg2)]">
                    <button type="button" disabled={!image} onClick={() => setPreviewIdx(previewIndexFor(r, r.qrImageUrl || r.shot ? 'qr' : 'measurement'))} className="relative block w-full aspect-[16/9] bg-[#0a0e15] overflow-hidden disabled:cursor-default cursor-pointer">
                      <SnapImage src={image} />
                      <span className="absolute left-2 top-2 rounded bg-black/75 px-2 py-1 font-[var(--mono)] text-[10px] font-bold text-white">#{index + 1}</span>
                      <span className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[9px] font-semibold" style={{ color: sm.color }}>{sm.label}</span>
                    </button>
                    <div className="p-3 space-y-2 text-[10px]">
                      <div className="border-b border-[var(--bd)] pb-2"><div className="font-[var(--mono)] text-[11px] font-bold text-[var(--tx)]">ORDER {r.orderId} · {r.refNo}</div><div className="mt-1 truncate font-[var(--mono)] text-[var(--tx2)]" title={`${r.sku} · ${r.model}`}>Measurement #{index + 1} · SKU {r.sku} · {r.model}</div></div>
                      <div className="grid grid-cols-2 gap-2 rounded-[6px] border border-[var(--bd)] bg-[var(--bg1)] p-2 font-[var(--mono)]">
                        <span className="min-w-0"><span className="block text-[var(--tx3)]">Printed size</span><span className="font-semibold text-[var(--tx2)]">{r.declared}&#8243;</span></span>
                        <span className="min-w-0"><span className="block text-[var(--tx3)]">Measured size</span><span className="font-semibold text-[var(--tx)]">{r.measured}&#8243;</span></span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[var(--tx3)]"><span>Confidence <strong style={{ color: cm.color }}>{cm.label}</strong></span><span className="font-semibold" style={{ color: r.status === 'pass' ? 'var(--ok)' : r.status === 'mismatch' ? 'var(--crit)' : 'var(--warn)' }}>{matchLabel(r)}</span></div>
                      <div className="border-t border-[var(--bd)] pt-2 font-[var(--mono)] text-[var(--tx3)]">{r.date} · {formatTime12(r.time)}</div>
                    </div>
                  </article>;
                }))}
              </div>
            ) : null}
          </div>}
        </div>
      )}

      {/* ── pagination bar ── */}
      {totalRows > 0 && (
        <div className="flex items-center gap-3 flex-wrap p-[11px_16px] border-t border-[var(--bd)] bg-[var(--bg1solid)]">
          <span className="font-[var(--mono)] text-[11px] text-[var(--tx3)]">
            {pageStart + 1}–{Math.min(pageStart + pageSize, totalGroups)} of {totalGroups} groups · {totalRows} records
          </span>

          <span className="flex items-center gap-1 ml-auto">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="w-[30px] h-[30px] flex items-center justify-center rounded-[8px] border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] cursor-pointer transition-colors hover:text-[var(--tx)] hover:border-[var(--blue)] disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>

            {getPageList(safePage, pageCount).map((p, i) =>
              p === '…' ? (
                <span key={`gap-${i}`} className="px-[6px] text-[11px] text-[var(--tx3)]">
                  …
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  style={
                    p === safePage
                      ? { background: 'linear-gradient(135deg,var(--blue),var(--violet))' }
                      : undefined
                  }
                  className={`min-w-[30px] h-[30px] px-[7px] flex items-center justify-center rounded-[8px] text-[11.5px] font-semibold cursor-pointer transition-colors border ${
                    p === safePage
                      ? 'text-white border-transparent'
                      : 'bg-[var(--bg2)] text-[var(--tx2)] border-[var(--bd)] hover:text-[var(--tx)] hover:border-[var(--blue)]'
                  }`}
                >
                  {p}
                </button>
              ),
            )}

            <button
              type="button"
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              disabled={safePage >= pageCount}
              className="w-[30px] h-[30px] flex items-center justify-center rounded-[8px] border border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx2)] cursor-pointer transition-colors hover:text-[var(--tx)] hover:border-[var(--blue)] disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </span>

          <span className="flex items-center gap-[6px]">
            <span className="text-[11px] text-[var(--tx3)]">Go to</span>
            <input
              value={goto}
              onChange={(e) => setGoto(e.target.value.replace(/[^\d]/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && gotoPage()}
              placeholder="Page"
              className="w-[56px] h-[30px] px-[8px] rounded-[8px] bg-[var(--bg2)] border border-[var(--bd)] text-[11.5px] text-[var(--tx)] outline-none focus:border-[var(--blue)] text-center"
            />
            <button
              type="button"
              onClick={gotoPage}
              style={{ background: 'linear-gradient(135deg,var(--blue),var(--violet))' }}
              className="h-[30px] px-[12px] rounded-[8px] text-[11.5px] font-semibold text-white cursor-pointer"
            >
              Go
            </button>
          </span>

          <span className="flex items-center gap-[6px]">
            <span className="text-[11px] text-[var(--tx3)]">Rows</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="h-[30px] pl-[9px] pr-[24px] rounded-[8px] bg-[var(--bg2)] border border-[var(--bd)] text-[11.5px] text-[var(--tx2)] cursor-pointer outline-none focus:border-[var(--blue)]"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </span>
        </div>
      )}

      {previewIdx >= 0 && previewItems[previewIdx] && (
        <SnapshotPreviewModal
          image={previewItems[previewIdx].src}
          imageLabel={previewItems[previewIdx].label}
          hasPrevious={previewIdx > 0}
          hasNext={previewIdx < previewItems.length - 1}
          onPrevious={() => setPreviewIdx((i) => Math.max(0, i - 1))}
          onNext={() => setPreviewIdx((i) => Math.min(previewItems.length - 1, i + 1))}
          onClose={() => setPreviewIdx(-1)}
        />
      )}
    </div>
  );
};

// Compact page list with leading / trailing ellipses: 1 … 4 5 [6] 7 8 … 20
function getPageList(current, count) {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const pages = new Set([1, count, current, current - 1, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= count).sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) out.push('…');
    out.push(p);
    prev = p;
  }
  return out;
}

export default MeasurementRecords;
