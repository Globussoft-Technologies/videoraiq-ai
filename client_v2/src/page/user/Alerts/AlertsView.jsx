import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { toast } from 'sonner';
import { useSocket } from '../../../context/SocketContext';
import { useAuth } from '../../../context/AuthContext';
import { useTimezone } from '@/context/TimezoneContext';
import { X, Maximize2, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import DraggableZoomControls from '../../../components/DraggableZoomControls';
import { Panel, Badge } from '../../../components/primitives';
import { AsyncBoundary, Loading } from '../../../components/States';
import moment from 'moment-timezone';
import PresetDateRangePicker from '../../../components/PresetDateRangePicker';
import MultiSelect from '../../../components/MultiSelect';
import { severity, detectionLabel, incidentTimestamp, shortDateTime, timeOfDay, mediaUrl } from '../../../lib/format';
import { fetchIncidents, fetchIncidentById, fetchDetectionTypes, recentIncidentDateRange, updateReportStatus, updateIncidentResolved } from '../../../helpers/incidents';
import { formatUtcInConfiguredTimezone } from '@/utils/timezone';
import { emotionAlertLabel } from '@/helpers/emotionDetection';
import { useNotifyFetchedDetection } from '@/context/DetectionNotificationContext';
import IncidentReportMessage from '../Incidents/IncidentReportMessage';

const PAGE_SIZE = 50;
// Auto-refresh only while the user is looking at just the first page â€” once
// they've scrolled to load more, a silent 30s poll would reset/shrink the
// list out from under them, so polling pauses until they're back on page 1.
const POLL_MS = 30000;
const RECENT_NOTIFICATION_WINDOW_MS = 15000;
const ALL_STATUS_FILTER = ['new', 'resolved', 'reported'];

const incidentIdOf = (incident) => String(
  incident?._id || incident?.id || incident?.incidentId || ''
);

const incidentTimeValue = (incident) => new Date(incidentTimestamp(incident)).getTime() || 0;
const incidentReadingKey = (incident) => {
  const id = incidentIdOf(incident);
  return id ? `${id}:${incidentTimeValue(incident)}` : '';
};

function exportClipFilename(name) {
  const safeName = String(name)
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return `${safeName || 'alert'}.jpg`;
}

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'high', label: 'High' },
  { key: 'moderate', label: 'Med' },
  { key: 'low', label: 'Low' },
];

// Status filter — New/Resolved; Report is handled separately.
// statusOf() already derives per row, just relabeled here ("Active" = New).
const STATUS_TABS = [
  { key: 'new', label: 'Active' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'reported', label: 'Reported' },
];

function statusKeyOf(item) {
  if (item.resolved) return 'resolved';
  return 'new';
}

function tab(active) {
  return {
    fontSize: 12,
    fontWeight: 600,
    padding: '6px 12px',
    borderRadius: 8,
    cursor: 'pointer',
    color: active ? 'var(--vq-selection-ink, var(--blue))' : 'var(--tx2)',
    background: active ? 'var(--vq-selection-surface, rgba(59,130,246,.14))' : 'var(--bg2)',
    border: `1px solid ${active ? 'var(--vq-selection-outline, rgba(59,130,246,.45))' : 'var(--bd)'}`,
  };
}

function statusOf(item) {
  if (item.resolved) return { label: 'Resolved', color: 'var(--ok)' };
  if (item?.report?.status) return { label: 'Reported', color: 'var(--crit)' };
  return { label: 'New', color: 'var(--crit)' };
}

function confidenceOf(item) {
  const apiPercentage = item?.ConfidenceScoreInPercentage
    ?? item?.confidenceScoreInPercentage;
  const rawConfidence = apiPercentage
    ?? item?.confidence
    ?? item?.accuracy
    ?? item?.score
    ?? (Array.isArray(item?.violations) ? item.violations.find((violation) => violation?.confidence != null)?.confidence : null);

  if (rawConfidence == null || rawConfidence === '') return null;
  const hasPercentageSuffix = typeof rawConfidence === 'string' && rawConfidence.includes('%');
  const numericConfidence = Number(
    typeof rawConfidence === 'string' ? rawConfidence.replace('%', '').trim() : rawConfidence,
  );
  if (!Number.isFinite(numericConfidence)) return null;

  // The incidents API's named percentage field is already 0-100. Only older
  // generic confidence fields use a 0-1 ratio.
  const percentage = apiPercentage == null
    && !hasPercentageSuffix
    && numericConfidence >= 0
    && numericConfidence <= 1
    ? numericConfidence * 100
    : numericConfidence;
  return Math.min(100, Math.max(0, percentage));
}

function formatConfidence(item) {
  const confidence = confidenceOf(item);
  if (confidence == null) return '_';
  return `${Math.round(confidence * 10) / 10}%`;
}

function alertSeverityMeta(rawSeverity) {
  const raw = String(rawSeverity || '').toLowerCase();
  if (raw === 'critical') return { label: 'CRIT', color: 'var(--crit)', accent: 'var(--crit)', bg: 'transparent', border: 'var(--crit)', minWidth: 34 };
  if (raw === 'high') return { label: 'HIGH', color: 'var(--crit)', accent: 'var(--crit)', bg: 'transparent', border: 'var(--crit)', minWidth: 36 };
  if (raw === 'moderate' || raw === 'medium') return { label: 'MED', color: 'var(--warn)', accent: 'var(--warn)', bg: 'transparent', border: 'var(--warn)', minWidth: 32 };
  if (raw === 'low') return { label: 'LOW', color: 'var(--tx3)', accent: 'var(--tx3)', bg: 'transparent', border: 'var(--tx3)', minWidth: 32 };
  return { label: String(rawSeverity || 'INFO').toUpperCase(), color: 'var(--blue)', accent: 'var(--blue)', bg: 'transparent', border: 'var(--blue)', minWidth: 34 };
}

function incidentTypeCode(item) {
  const raw = item?.incidentCode || item?.eventCode || item?.code || item?.incidentType || item?.type || '';
  const label = detectionLabel(raw);
  const words = label.split(/\s+/).filter(Boolean);
  const code = words.length > 1 ? words.map((word) => word[0]).join('') : label.replace(/[^a-z0-9]/gi, '').slice(0, 4);
  return (code || 'EVT').toUpperCase().slice(0, 5);
}

function shortIncidentName(item) {
  const title = detectionLabel(item?.incidentType);
  if (/^ppe\s+compliant$/i.test(title)) return 'PPE';
  return title;
}

// Map certain incident types to colors that match severity levels used
// elsewhere in the app. Falls back to the incident's severity accent.
function typeAccentFor(item, sevMeta) {
  const title = (shortIncidentName(item) || detectionLabel(item?.incidentType || '') || '').toString().toLowerCase();
  const code = (incidentTypeCode(item) || '').toUpperCase();
  if (code === 'PPE' || title.includes('ppe')) return '#ff6b00';
  if (code === 'CD' || title.includes('crowd')) return 'var(--warn)';
  if (code === 'UA' || title.includes('unauthoriz')) return 'var(--crit)';
  // default: use the severity accent if present
  return (sevMeta && (sevMeta.accent || sevMeta.color)) || 'var(--blue)';
}

const isCarModelDetection = (item) =>
  item?.incidentType === 'carModelDetection' ||
  /car\s*model/i.test(item?.incidentName || item?.displayName || item?.incidentType || '');

function carModelDetailParts(item) {
  const dv = (v) => {
    const t = String(v ?? '').trim();
    return t || '--';
  };
  return [
    { label: 'Model Name', value: dv(item?.model_name || item?.modelName || item?.carModelName || item?.carModel) },
    { label: 'Vehicle No', value: dv(item?.vehicleNumber || item?.plate || item?.numberPlate) },
    { label: 'Company', value: dv(item?.company || item?.make || item?.carCompany) },
    { label: 'Year', value: dv(item?.year || item?.modelYear || item?.carYear) },
    { label: 'Color', value: dv(item?.color || item?.carColor) },
    { label: 'NVR Name', value: dv(item?.nvrData?.nvrName) },
  ];
}

// Fullscreen snapshot viewer with pan + wheel/pinch zoom.
function ImageZoomModal({ url, caption, onClose }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);
  const rootRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const el = rootRef.current;
    let enteredFullscreen = false;
    const onFullscreenChange = () => {
      if (document.fullscreenElement === el) {
        enteredFullscreen = true;
      } else if (enteredFullscreen) {
        enteredFullscreen = false;
        onCloseRef.current();
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    el?.requestFullscreen?.().catch(() => {});
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement === el) document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  const clampScale = (s) => Math.min(6, Math.max(1, s));
  const zoomBy = (delta) => setScale((s) => {
    const next = clampScale(s + delta);
    if (next === 1) setOffset({ x: 0, y: 0 });
    return next;
  });
  const reset = () => { setScale(1); setOffset({ x: 0, y: 0 }); };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') zoomBy(0.4);
      if (e.key === '-') zoomBy(-0.4);
      if (e.key === '0') reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onWheel = (e) => {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 0.3 : -0.3);
  };
  const onPointerDown = (e) => {
    if (scale === 1) return;
    dragRef.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    setOffset({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y });
  };
  const onPointerUp = () => { dragRef.current = null; };

  const ctrlBtn = {
    width: 34, height: 34, borderRadius: 8, border: '1px solid rgba(255,255,255,.2)',
    background: 'rgba(7,10,18,.75)', color: '#fff', display: 'flex', alignItems: 'center',
    justifyContent: 'center', cursor: 'pointer',
  };

  return (
    <div
      ref={rootRef}
      data-vq-image-preview=""
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.92)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onWheel={onWheel}
        style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <img
          src={url}
          alt=""
          draggable={false}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => (scale === 1 ? zoomBy(1) : reset())}
          style={{
            maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', userSelect: 'none',
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            transition: dragRef.current ? 'none' : 'transform .12s ease-out',
            cursor: scale === 1 ? 'zoom-in' : (dragRef.current ? 'grabbing' : 'grab'),
          }}
        />
        {caption && (
          <div style={{ position: 'absolute', top: 14, left: 14, fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700, color: '#fff', background: 'rgba(7,10,18,.72)', border: '1px solid rgba(255,255,255,.16)', borderRadius: 6, padding: '5px 9px' }}>
            {caption}
          </div>
        )}
        <DraggableZoomControls style={{ position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: 8, alignItems: 'center', color: '#fff' }}>
          <button onClick={() => zoomBy(-0.4)} style={ctrlBtn} title="Zoom out"><ZoomOut size={16} /></button>
          <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: '#fff', minWidth: 42, textAlign: 'center' }}>{Math.round(scale * 100)}%</span>
          <button onClick={() => zoomBy(0.4)} style={ctrlBtn} title="Zoom in"><ZoomIn size={16} /></button>
          <button onClick={reset} style={ctrlBtn} title="Reset"><RotateCcw size={15} /></button>
        </DraggableZoomControls>
        <button onClick={onClose} style={{ ...ctrlBtn, position: 'absolute', top: 14, right: 14 }} title="Close (Esc)"><X size={16} /></button>
      </div>
    </div>
  );
}

function incidentDescription(item) {
  return item?.description || item?.message || item?.alertDescription || item?.eventDescription || '';
}

function cameraNameOf(item) {
  return item?.channelData?.customName || item?.channelData?.name || item?.cameraName || item?.camera || item?.channelName || '';
}

function locationNameOf(item) {
  return item?.locationData?.locationName || item?.locationData?.name || item?.channelData?.location || item?.nvrData?.location || item?.location || '';
}

function alertDetailParts(item) {
  const parts = [];
  const camera = cameraNameOf(item);
  const location = locationNameOf(item);
  const confidence = confidenceOf(item);
  if (camera) parts.push(camera);
  if (location) parts.push(location);
  if (confidence != null) parts.push(`${Math.round(confidence * 10) / 10}% conf`);
  return parts;
}
function countsFromLoadedIncidents(items = [], totalCount = 0) {
  const counts = {
    severity: { all: Number(totalCount) || items.length, high: 0, moderate: 0, low: 0 },
    status: { all: Number(totalCount) || items.length, new: 0, resolved: 0, reported: 0 },
  };
  items.forEach((item) => {
    const sev = (item?.severity || '').toLowerCase();
    if (sev === 'high') counts.severity.high += 1;
    if (sev === 'moderate' || sev === 'medium') counts.severity.moderate += 1;
    if (sev === 'low') counts.severity.low += 1;
    const status = statusKeyOf(item);
    if (status === 'new') counts.status.new += 1;
    if (status === 'resolved') counts.status.resolved += 1;
    if (!item?.resolved && item?.report?.status) counts.status.reported += 1;
  });
  return counts;
}

function normalizeIncidentCounts(counts, totalCount = 0, fallbackItems = []) {
  const n = (value) => Number(value) || 0;
  if (!counts?.severity && !counts?.status) {
    return countsFromLoadedIncidents(fallbackItems, totalCount);
  }
  return {
    severity: {
      all: n(counts?.severity?.all ?? totalCount),
      high: n(counts?.severity?.high),
      moderate: n(counts?.severity?.moderate ?? counts?.severity?.medium),
      low: n(counts?.severity?.low),
    },
    status: {
      all: n(counts?.status?.all ?? totalCount),
      new: n(counts?.status?.new),
      resolved: n(counts?.status?.resolved),
      reported: n(counts?.status?.reported),
    },
  };
}
function btnStyle(variant) {
  const base = { fontSize: 13, fontWeight: 600, borderRadius: 8, padding: '7px 18px', cursor: 'pointer', border: '1px solid transparent', transition: 'all .15s' };
  if (variant === 'primary') return { ...base, background: 'var(--vq-brand-gradient, var(--blue))', color: '#fff', border: '1px solid var(--blue)' };
  return { ...base, background: 'var(--bg2)', color: 'var(--tx2)', border: '1px solid var(--bd)' };
}

/* â”€â”€ Report modal â€” same update-report-status flow used in Incident Center â”€â”€ */
function ReportModal({ item, onClose, onSuccess }) {
  const existing = item.report?.status && item.report?.description ? item.report : null;
  const [desc, setDesc]       = useState(existing?.description || '');
  const [editing, setEditing] = useState(!existing);
  const [loading, setLoading] = useState(false);
  const [err, setErr]         = useState('');

  async function submit() {
    if (!desc.trim()) { setErr('Please enter a description'); return; }
    setLoading(true); setErr('');
    try {
      const updated = await updateReportStatus({ incidentId: item._id || item.id, status: true, description: desc.trim() });
      toast.success('Reported');
      onSuccess?.(updated?.incident || updated?.data?.incident || updated);
      onClose();
    } catch (e) {
      setErr(e?.response?.data?.body?.message || 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)', padding: 16, boxSizing: 'border-box' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: 'min(420px, 100%)', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg1solid)', border: '1px solid var(--bd)', borderRadius: 14, padding: '24px', boxSizing: 'border-box', boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--tx)' }}>Report Incident</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {existing && !editing && (
              <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ok)', background: 'rgba(34,197,94,.1)', border: '1px solid rgba(34,197,94,.25)', borderRadius: 20, padding: '3px 10px' }}>
                âœ“ Reported
              </span>
            )}
            <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: '1px solid var(--bd)', background: 'var(--bg2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--tx3)' }}>
              <X size={14} />
            </button>
          </div>
        </div>

        {existing && !editing ? (
          <>
            <div style={{ background: 'rgba(34,197,94,.07)', border: '1px solid rgba(34,197,94,.2)', borderRadius: 10, padding: '14px', marginBottom: 14 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ok)', marginBottom: 8 }}>Report Status: Completed</div>
              <div style={{ fontSize: 13, color: 'var(--tx2)', lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{existing.description}</div>
              {existing.reportedAt && (
                <div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 10 }}>
                  Submitted on {formatUtcInConfiguredTimezone(existing.reportedAt, 'DD MMM YYYY, hh:mm A')}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={onClose} style={btnStyle('secondary')}>Close</button>
              <button onClick={() => setEditing(true)} style={btnStyle('primary')}>Edit Report</button>
            </div>
          </>
        ) : (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--tx2)', display: 'block', marginBottom: 7 }}>Description</label>
            <textarea
              value={desc}
              onChange={e => setDesc(e.target.value)}
              placeholder="Describe the incident and actions taken..."
              rows={4}
              style={{
                width: '100%', boxSizing: 'border-box',
                borderRadius: 10, border: '1px solid var(--bd2)',
                background: 'var(--bg2)', color: 'var(--tx)',
                fontSize: 13, padding: '10px 12px',
                resize: 'vertical', outline: 'none',
                fontFamily: 'inherit', lineHeight: 1.55,
              }}
            />
            <div style={{ fontSize: 11.5, color: 'var(--tx3)', marginTop: 5, marginBottom: 14 }}>
              Provide details about the incident and any actions taken.
            </div>
            {err && <div style={{ fontSize: 12, color: 'var(--crit)', marginBottom: 10 }}>{err}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                onClick={() => { if (editing && existing) { setEditing(false); setDesc(existing.description); } else onClose(); }}
                style={btnStyle('secondary')}
                disabled={loading}
              >
                {editing && existing ? 'Cancel' : 'Close'}
              </button>
              <button onClick={submit} style={btnStyle('primary')} disabled={loading || !desc.trim()}>
                {loading ? 'Reportingâ€¦' : 'Report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function AlertsView() {
  const notifyFetchedDetection = useNotifyFetchedDetection();
  const labels = useDetectionLabels();
  const { socket } = useSocket() || {};
  const { user } = useAuth();
  const ctx = useOutletContext() || {};
  const location = ctx.location || '';
  const routerLocation = useLocation();
  const navigate = useNavigate();
  // A KPI card elsewhere (Command Center's "Active Alerts" tile) can
  // deep-link here with an initial status filter via navigate(..., { state }).
  const initialStatusFilter = routerLocation.state?.statusFilter;
  // A notification click (Header's bell tray) deep-links here with a specific
  // incident id â€” fetched directly by id since it may not be in the general
  // feed's first page (older, or hidden by whatever tab/filter is active).
  const routedAlert = routerLocation.state?.alert || null;
  const fromDetectionNotification = routerLocation.state?.fromDetectionNotification === true;
  const initialAlertId = routerLocation.state?.alertId
    || new URLSearchParams(routerLocation.search).get('alertId')
    || incidentIdOf(routedAlert);
  const [sev, setSev] = useState('all');
  const [detectionTypes, setDetectionTypes] = useState([]);
  const [selectedDetectionTypes, setSelectedDetectionTypes] = useState([]);
  const [statusFilter, setStatusFilter] = useState(() => initialStatusFilter || 'all');
  const [selected, setSelected] = useState(routedAlert);
  const [deepLinkedIncident, setDeepLinkedIncident] = useState(routedAlert);
  const preserveInitialSelectionRef = useRef(Boolean(initialAlertId || routedAlert));

  useEffect(() => {
    preserveInitialSelectionRef.current = Boolean(initialAlertId || routedAlert);
    setDeepLinkedIncident(routedAlert);
    setSelected(routedAlert);
    if (!initialAlertId) return undefined;
    let cancelled = false;
    fetchIncidentById(initialAlertId)
      .then((incident) => {
        if (cancelled) return;
        if (!incident || incidentIdOf(incident) !== String(initialAlertId)) {
          if (!routedAlert) toast.error('Could not load that alert');
          return;
        }
        // Aggregated incidents can advance to a newer reading under the same ID.
        const sameReading = incidentReadingKey(incident) === incidentReadingKey(routedAlert);
        const target = fromDetectionNotification && routedAlert && !sameReading
          ? { ...routedAlert, resolved: incident.resolved, report: incident.report }
          : incident;
        setDeepLinkedIncident(target);
        setSelected((current) => current === routedAlert ? target : current);
      })
      .catch(() => {
        if (!cancelled && !routedAlert) toast.error('Could not load that alert');
      });
    return () => { cancelled = true; };
  }, [initialAlertId, routedAlert, fromDetectionNotification, routerLocation.key]);
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const { timezone } = useTimezone();
  const defaultRange = recentIncidentDateRange(timezone);
  const [dateRange, setDateRange] = useState(null);
  const { startDate: dateFrom, endDate: dateTo } = dateRange ?? defaultRange;
  const customDateRange = dateFrom !== defaultRange.startDate || dateTo !== defaultRange.endDate;

  useEffect(() => {
    let cancelled = false;
    fetchDetectionTypes().then((types) => {
      if (cancelled) return;
      setDetectionTypes([...new Set(types.map((type) => type?.incidentType || type?.type || type?.value || type).filter((type) => typeof type === 'string' && type))]
        .map((id) => ({ id, label: detectionLabel(id) })));
    }).catch(() => { /* Keep the alert list usable if the filter catalog is unavailable. */ });
    return () => { cancelled = true; };
  }, []);

  const filter = useMemo(() => {
    return {
      startDate: dateFrom,
      endDate: dateTo,
      ...(location && { location }),
    };
  }, [location, dateFrom, dateTo]);

  const severityFilterValue = useCallback((value) => {
    if (value === 'high') return ['high', 'High', 'HIGH'];
    if (value === 'moderate') return ['moderate', 'medium', 'Moderate', 'Medium', 'MODERATE', 'MEDIUM'];
    if (value === 'low') return ['low', 'Low', 'LOW'];
    return value;
  }, []);

  // The table filter is server-side: clicking High/Medium/Low/Active/etc.
  // must search the full incident set, not only the first loaded page.
  const listFilter = useMemo(() => {
    const f = { ...filter };
    if (selectedDetectionTypes.length) f.incidentTypeFilter = selectedDetectionTypes;
    if (sev !== 'all') f.severity = severityFilterValue(sev);
    // The v2 API defaults missing statusFilter to unresolved/active only.
    // Alerts "All" should mean Active + Resolved, so send both explicitly.
    f.statusFilter = statusFilter === 'all' ? ALL_STATUS_FILTER : statusFilter;
    return f;
  }, [filter, sev, statusFilter, selectedDetectionTypes, severityFilterValue]);
  const countFilter = useMemo(() => selectedDetectionTypes.length
    ? { ...filter, incidentTypeFilter: selectedDetectionTypes }
    : filter, [filter, selectedDetectionTypes]);

  const hasFilters = sev !== 'all' || statusFilter !== 'all' || selectedDetectionTypes.length > 0 || customDateRange;
  const useLiveFeed = !hasFilters && !location;
  const liveWindowStart = moment.tz(dateFrom, timezone).startOf('day').valueOf();
  const clearAllFilters = useCallback(() => {
    setSev('all');
    setStatusFilter('all');
    setSelectedDetectionTypes([]);
    setDateRange(null);
  }, []);

  const handleSelectAlert = useCallback((incident) => {
    setSelected(incident);
    // A row already in the feed keeps its position; selection never changes
    // the route or turns it into a newly pinned deep-link result.
  }, []);

  // Manual pagination (not useApi) so pages can accumulate as the user
  // scrolls, instead of each fetch replacing the whole list.
  const [items, setItems] = useState([]);
  const [loadedCount, setLoadedCount] = useState(0);
  const liveItemsRef = useRef(new Map());
  const [totalCount, setTotalCount] = useState(0);
  const [countSummary, setCountSummary] = useState(() => normalizeIncidentCounts(null, 0));
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const listRef = useRef(null);
  const deepLinkedRowRef = useRef(null);
  const focusedLinkRef = useRef(null);
  const requestIdRef = useRef(0);
  const lastFeedReadRef = useRef(null);
  const countsRequestIdRef = useRef(0);

  const hasMore = loadedCount < totalCount;
  // Polling only resumes once the user is back down to just the first page â€”
  // otherwise a background refresh would silently wipe out scrolled-in pages.
  const isFirstPageOnly = loadedCount <= PAGE_SIZE;

  const loadPage = useCallback(async (skip, { append, background = false }) => {
    const requestId = ++requestIdRef.current;
    const requestedAt = Date.now();
    if (append) setLoadingMore(true);
    else if (!background) {
      setLoading(true);
      setLoadingMore(false);
    }
    if (!background) setError(null);
    try {
      const result = await fetchIncidents({ skip, limit: PAGE_SIZE }, listFilter);
      if (requestId !== requestIdRef.current) return; // superseded by a newer request
      if (!append) {
        const previous = lastFeedReadRef.current;
        lastFeedReadRef.current = { filter: listFilter, requestedAt, keys: new Set(result.items.map(incidentReadingKey)) };
        // On first load, catch recent alerts that arrived before the feed opened.
        // Filter changes establish a fresh baseline without notifying for existing rows.
        if (notifyFetchedDetection && (!previous || previous.filter === listFilter)) {
          const cutoff = (previous?.requestedAt ?? requestedAt) - RECENT_NOTIFICATION_WINDOW_MS;
          for (const incident of result.items) {
            const key = incidentReadingKey(incident);
            const receivedAt = Math.max(new Date(incident.createdAt).getTime() || 0, incidentTimeValue(incident));
            if (key && !previous?.keys.has(key) && receivedAt >= cutoff) {
              notifyFetchedDetection(incident);
            }
          }
        }
      }
      const fetched = result.items.map((item) => {
        const live = useLiveFeed && liveItemsRef.current.get(incidentIdOf(item));
        return live && incidentTimeValue(live) > incidentTimeValue(item) ? live : item;
      });
      const fetchedIds = new Set(fetched.map(incidentIdOf));
      const liveItems = useLiveFeed
        ? [...liveItemsRef.current.values()].filter((item) => incidentTimeValue(item) >= liveWindowStart && !fetchedIds.has(incidentIdOf(item)))
        : [];
      setItems((prev) => append
        ? [...prev.filter((item) => !fetchedIds.has(incidentIdOf(item))), ...fetched]
        : [...liveItems, ...fetched]);
      setLoadedCount(skip + result.items.length);
      setTotalCount(result.totalCount);
      setError(null);
    } catch (err) {
      if (requestId === requestIdRef.current && !background) setError(err);
    } finally {
      if (requestId === requestIdRef.current) {
        append ? setLoadingMore(false) : setLoading(false);
      }
    }
  }, [listFilter, useLiveFeed, liveWindowStart, notifyFetchedDetection]);

  useEffect(() => {
    if (!socket || !user?.adminId || !useLiveFeed) return undefined;
    const onDetection = (incident) => {
      const id = incidentIdOf(incident);
      if (!id || incidentTimeValue(incident) < liveWindowStart) return;
      const live = liveItemsRef.current.get(id);
      if (live && incidentTimeValue(live) > incidentTimeValue(incident)) return;
      liveItemsRef.current.set(id, incident);
      setItems((previous) => {
        const existing = previous.find((item) => incidentIdOf(item) === id);
        if (existing && incidentTimeValue(existing) > incidentTimeValue(incident)) return previous;
        return [incident, ...previous.filter((item) => incidentIdOf(item) !== id)];
      });
    };
    socket.on(`cameradetection_${user.adminId}`, onDetection);
    return () => socket.off(`cameradetection_${user.adminId}`, onDetection);
  }, [socket, user?.adminId, useLiveFeed, liveWindowStart]);

  const loadCounts = useCallback(async () => {
    const requestId = ++countsRequestIdRef.current;
    try {
      const result = await fetchIncidents({ skip: 0, limit: 1 }, { ...countFilter, statusFilter: ALL_STATUS_FILTER });
      if (requestId !== countsRequestIdRef.current) return;

      const severityCounts = result.counts?.severity;
      const statusCounts = result.counts?.status;
      // Older servers can omit aggregate counts. Query only the missing chips.
      const countFor = async (count, filters) => {
        if (count != null) return Number(count) || 0;
        const response = await fetchIncidents({ skip: 0, limit: 1 }, { ...countFilter, ...filters });
        return Number(response.totalCount) || 0;
      };
      const [high, moderate, low, active, resolved, reported] = await Promise.all([
        countFor(severityCounts?.high, { severity: severityFilterValue('high'), statusFilter: ALL_STATUS_FILTER }),
        countFor(severityCounts?.moderate ?? severityCounts?.medium, { severity: severityFilterValue('moderate'), statusFilter: ALL_STATUS_FILTER }),
        countFor(severityCounts?.low, { severity: severityFilterValue('low'), statusFilter: ALL_STATUS_FILTER }),
        countFor(statusCounts?.new, { statusFilter: 'new' }),
        countFor(statusCounts?.resolved, { statusFilter: 'resolved' }),
        countFor(statusCounts?.reported, { statusFilter: 'reported' }),
      ]);
      if (requestId !== countsRequestIdRef.current) return;
      setCountSummary({
        severity: { all: Number(severityCounts?.all ?? result.totalCount) || 0, high, moderate, low },
        status: { all: Number(statusCounts?.all ?? result.totalCount) || 0, new: active, resolved, reported },
      });
    } catch {
      // Keep the current chip counts if the count requests fail.
    }
  }, [countFilter, severityFilterValue]);

  // Filter change (e.g. site switch or chip click) resets back to page 1.
  useEffect(() => {
    // Keep a routed alert selected while the normal first page loads. It may
    // be much older than PAGE_SIZE and is rendered separately below.
    if (!preserveInitialSelectionRef.current) setSelected(null);
    loadPage(0, { append: false });
  }, [loadPage]);

  // Chip counts stay based on the full site/date result set, independent of
  // which chip is currently selected and independent of pagination.
  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  // Poll only while sitting on just the first page.
  useEffect(() => {
    if (!isFirstPageOnly || loading || loadingMore) return;
    const id = setInterval(() => loadPage(0, { append: false, background: true }), POLL_MS);
    return () => clearInterval(id);
  }, [isFirstPageOnly, loading, loadingMore, loadPage]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    loadPage(loadedCount, { append: true });
  }, [loading, loadingMore, hasMore, loadedCount, loadPage]);

  const handleScroll = useCallback((e) => {
    const el = e.target;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) loadMore();
  }, [loadMore]);

  const refetch = useCallback(() => loadPage(0, { append: false }), [loadPage]);

  const rows = useMemo(() => {
    const linkedKey = incidentReadingKey(deepLinkedIncident);
    const linkedId = incidentIdOf(deepLinkedIncident);
    let feed = [...items];
    if (deepLinkedIncident && fromDetectionNotification) {
      feed = [deepLinkedIncident, ...items.filter((item) => incidentReadingKey(item) !== linkedKey)];
    } else if (linkedId && !items.some((item) => incidentIdOf(item) === linkedId)) {
      feed.push(deepLinkedIncident);
    }
    return feed.sort((a, b) => incidentTimeValue(b) - incidentTimeValue(a));
  }, [items, deepLinkedIncident, fromDetectionNotification]);

  useEffect(() => {
    if (!deepLinkedIncident || loading || focusedLinkRef.current === routerLocation.key) return undefined;
    const frame = requestAnimationFrame(() => {
      const row = deepLinkedRowRef.current;
      if (!row) return;
      focusedLinkRef.current = routerLocation.key;
      row.scrollIntoView({ block: 'nearest' });
      row.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [deepLinkedIncident, loading, routerLocation.key]);

  // Per-tab counts come from the backend aggregate for the full filtered result
  // set, not from the currently loaded pagination page.
  const sevCounts = countSummary.severity;
  const statusCounts = countSummary.status;

  const active = selected
    ? rows.find((row) => incidentReadingKey(row) === incidentReadingKey(selected))
      || rows.find((row) => incidentIdOf(row) === incidentIdOf(selected))
      || selected
    : rows[0] || null;
  const activeId = incidentIdOf(active);
  const activeReadingKey = incidentReadingKey(active);
  const linkedReadingKey = incidentReadingKey(deepLinkedIncident);
  const activeResolved = !!active?.resolved;
  const activeReported = !!active?.report?.status;
  const activeStatus = active ? statusOf(active) : null;
  const activeConfidence = active ? formatConfidence(active) : '_';
  const canReportActive = !!activeId && !activeResolved && !activeReported;
  const activeImageUrl = active?.Image ? mediaUrl(active.Image) : '';
  const activeSeverityMeta = active ? alertSeverityMeta(active.severity) : null;
  const activeTypeLabel = active ? labels.label(active.incidentType, shortIncidentName(active)) : '';
  const activeDescription = active?.incidentType === 'emotionDetection'
    ? emotionAlertLabel(active) || activeTypeLabel
    : incidentDescription(active) || labels.event(active?.incidentType, active?.incidentName);
  const activeCameraName = cameraNameOf(active) || active?.channelData?.name || '_';
  const activeLocationName = locationNameOf(active);
  const activeCameraLine = [activeCameraName, activeLocationName].filter(Boolean).join(' - ') || '_';
  const activeIsCarModel = isCarModelDetection(active);
  const activeCarModelParts = activeIsCarModel ? carModelDetailParts(active) : [];

  async function exportActiveClipImage() {
    if (!activeImageUrl) {
      toast.error('No alert snapshot available to export.');
      return;
    }
    const filename = exportClipFilename(labels.event(active?.incidentType, active?.incidentName, 'alert'));
    try {
      const response = await fetch(activeImageUrl);
      if (!response.ok) throw new Error('Download failed');
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      const link = document.createElement('a');
      link.href = activeImageUrl;
      link.download = filename;
      link.target = '_blank';
      link.rel = 'noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  }

  async function resolveActive() {
    if (!activeId || activeResolved) return;
    setBusy(true);
    try {
      await updateIncidentResolved({ incidentId: activeId, incidentType: active?.incidentType, resolved: true });
      const markResolved = (incident) => {
        if (incidentIdOf(incident) !== activeId) return incident;
        return { ...incident, resolved: true, report: { ...(incident.report || {}), status: false, description: "", resolvedAt: new Date().toISOString(), reportedAt: null } };
      };
      liveItemsRef.current.delete(activeId);
      setItems((prev) => prev.map(markResolved));
      setSelected((prev) => markResolved(prev));
      setDeepLinkedIncident((prev) => markResolved(prev));
      toast.success('Resolved');
      refetch();
      loadCounts();
    } catch (e) {
      toast.error(e?.response?.data?.body?.message || 'Could not resolve');
    } finally {
      setBusy(false);
    }
  }

  const handleReportSuccess = useCallback((updatedIncident) => {
    const updatedReport = updatedIncident?.report || {};
    const idToUpdate = incidentIdOf(updatedIncident) || activeId;
    const markReported = (incident) => {
      if (!incident || incidentIdOf(incident) !== idToUpdate) return incident;
      return {
        ...incident,
        report: {
          ...(incident.report || {}),
          ...updatedReport,
          status: true,
        },
      };
    };
    liveItemsRef.current.delete(idToUpdate);
    setItems((prev) => prev.map(markReported));
    setSelected((prev) => markReported(prev));
    setDeepLinkedIncident((prev) => markReported(prev));
    refetch();
    loadCounts();
  }, [activeId, refetch, loadCounts]);

  return (
    <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        @media (max-width: 1100px) {
          .vq-alerts-grid { grid-template-columns: 1fr !important; }
          .vq-alerts-detail { position: static !important; }
        }
        @media (max-width: 640px) {
          .vq-alerts-row-head { grid-template-columns: 42px 1fr 72px !important; }
          .vq-alerts-row-head .vq-alerts-col-status { display: none !important; }
          .vq-alerts-row { grid-template-columns: 42px 1fr 72px !important; }
          .vq-alerts-row .vq-alerts-col-status { display: none !important; }
        }
        @media (max-width: 420px) {
          .vq-alerts-row-head { grid-template-columns: 38px 1fr 60px !important; }
          .vq-alerts-row { grid-template-columns: 38px 1fr 60px !important; }
        }
      `}</style>
      <div data-tour="alerts-filters" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {TABS.map((t) => <div key={t.key} onClick={() => setSev(t.key)} style={tab(sev === t.key)}>{t.label} ({sevCounts[t.key]})</div>)}
        <div style={{ width: 1, height: 20, background: 'var(--bd2)' }} />
        {STATUS_TABS.map((t) => <div key={t.key} onClick={() => setStatusFilter(t.key)} style={tab(statusFilter === t.key)}>{t.label} ({statusCounts[t.key]})</div>)}
        <div style={{ width: 1, height: 20, background: 'var(--bd2)' }} />
        <PresetDateRangePicker
          startDate={dateFrom}
          endDate={dateTo}
          maxDate={defaultRange.endDate}
          onRangeChange={({ start, end }) => {
            const toDay = (date) => moment(date).format('YYYY-MM-DD');
            setDateRange(start || end
              ? { startDate: toDay(start || end), endDate: toDay(end || start) }
              : null);
          }}
        />
        <div style={{ minWidth: 190 }}><MultiSelect options={detectionTypes.map((option) => ({ ...option, label: labels.label(option.id, option.label) }))} value={selectedDetectionTypes} onChange={setSelectedDetectionTypes} placeholder="Select Detection" /></div>
        {hasFilters && (
          <button onClick={clearAllFilters} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: '#fff', background: 'var(--crit)', border: '1px solid var(--crit)', borderRadius: 7, cursor: 'pointer', padding: '5px 10px' }}>
            <X size={13} /> Clear
          </button>
        )}
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--tx3)' }}>
          {sev === 'all' && statusFilter === 'all' ? `${items.length} of ${totalCount} events` : `${rows.length} events`}
        </span>
      </div>

      <div data-tour="alerts-list" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: 16, minWidth: 0 }} className="vq-cc-grid vq-alerts-grid">
        {/* Table */}
        <Panel style={{ overflow: 'hidden', minWidth: 0 }}>
          <div className="vq-alerts-row-head" style={{ display: 'grid', gridTemplateColumns: '64px minmax(0,1fr) 110px 100px', gap: 8, padding: '11px 16px', borderBottom: '1px solid var(--bd)', fontFamily: 'var(--mono)', fontSize: 9.5, letterSpacing: '.06em', color: 'var(--tx3)' }}>
            <span>SEV</span><span>EVENT</span><span>TIME</span><span className="vq-alerts-col-status">STATUS</span>
          </div>
          <AsyncBoundary loading={loading} error={error} isEmpty={!loading && !error && rows.length === 0} onRetry={refetch} minH={300} emptyLabel="No alerts">
            {() => (
              <div ref={listRef} onScroll={handleScroll} className="vq-scroll" style={{ maxHeight: '64vh', overflowY: 'auto' }}>
                {rows.map((it, index) => {
                  const s = severity(it.severity);
                  const sevMeta = alertSeverityMeta(it.severity);
                  const st = statusOf(it);
                  const eventTitle = labels.label(it?.incidentType, shortIncidentName(it));
                  const typeCode = incidentTypeCode(it);
                  const customType = labels.override(it.incidentType);
                  // Remove a leading type code from the full title (e.g. "PPE PPE compliance...")
                  let rawTitle = String(eventTitle || '').trim();
                  if (typeCode && new RegExp('^' + typeCode + '\\b', 'i').test(rawTitle)) {
                    rawTitle = rawTitle.replace(new RegExp('^' + typeCode + '\\b\s*-?\s*', 'i'), '');
                  }
                  // Truncate long titles for the list view but keep the full title on hover
                  const displayTitle = rawTitle.length > 42 ? rawTitle.slice(0, 42).trim() + '…' : rawTitle;
                  // Hide the title when it's essentially the same as the incident type label
                  const typeLabel = labels.label(it?.incidentType || it?.incidentCode || it?.eventCode || it?.code || it?.type || '');
                  const norm = (s = '') => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
                  const displayNorm = norm(displayTitle);
                  const typeNorm = norm(typeLabel) || norm(typeCode);
                  const hideDuplicateTitle = !displayTitle || (typeNorm && (displayNorm === typeNorm || displayNorm.startsWith(typeNorm) || displayNorm.includes(typeNorm)));
                  const typeColor = typeAccentFor(it, sevMeta);
                  const eventDescription = it?.incidentType === 'emotionDetection' ? emotionAlertLabel(it) : incidentDescription(it);
                  const detailParts = alertDetailParts(it);
                  const rowKey = incidentReadingKey(it);
                  const isSel = !!rowKey && activeReadingKey === rowKey;
                  const isDeepLinked = fromDetectionNotification
                    ? !!rowKey && rowKey === linkedReadingKey
                    : !!linkedReadingKey && incidentIdOf(it) === incidentIdOf(deepLinkedIncident);
                  return (
                    <div
                      key={rowKey || index}
                      ref={isDeepLinked ? deepLinkedRowRef : undefined}
                      onClick={() => handleSelectAlert(it)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          handleSelectAlert(it);
                        }
                      }}
                      role="button"
                      tabIndex={isSel ? 0 : -1}
                      aria-current={isSel ? 'true' : undefined}
                      className="vq-alerts-row"
                      style={{
                        display: 'grid', gridTemplateColumns: '64px minmax(0,1fr) 110px 100px', gap: 8,
                        alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid rgba(148,163,184,.16)',
                        cursor: 'pointer', outline: 'none',
                        background: isSel ? 'rgba(59,130,246,.13)' : 'transparent',
                        boxShadow: isSel
                          ? 'inset 3px 0 var(--blue)'
                          : 'none',
                        transition: 'background .18s, box-shadow .18s',
                      }}
                    >
                      <span style={{ justifySelf: 'start', minWidth: sevMeta.minWidth, textAlign: 'center', fontFamily: 'var(--mono)', fontSize: 9.5, fontWeight: 700, lineHeight: 1, color: sevMeta.color, background: sevMeta.bg, border: '1px solid ' + sevMeta.border, borderRadius: 4, padding: '3px 5px' }}>{sevMeta.label}</span>
                      <div style={{ minWidth: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 8, rowGap: 3, alignItems: 'start' }}>
                        <span style={{
                          fontFamily: 'var(--disp)',
                          fontSize: 11,
                          fontWeight: 800,
                          lineHeight: 1.35,
                          letterSpacing: '.04em',
                          color: typeColor,
                          whiteSpace: 'nowrap',
                          maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis',
                        }} title={customType || undefined}>{customType || typeCode}</span>
                        <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {!hideDuplicateTitle && (
                            <span title={eventTitle} style={{ fontFamily: 'var(--disp)', fontSize: 14, fontWeight: 700, color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: '0 1 auto' }}>{displayTitle}</span>
                          )}
                        {eventDescription && <span style={{ fontFamily: 'var(--mono)', fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{eventDescription}</span>}
                        </div>
                        {detailParts.length > 0 && <div style={{ gridColumn: '1 / -1', fontSize: 10.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{detailParts.join(' - ')}</div>}
                        <IncidentReportMessage item={it} compact />
                      </div>
                      <span title={shortDateTime(incidentTimestamp(it), { seconds: true })} style={{ fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--tx2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{timeOfDay(incidentTimestamp(it)) || 'Unknown time'}</span>
                      <span className="vq-alerts-col-status" style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: st.color, fontWeight: 600, minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: st.color, flex: '0 0 auto' }} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{st.label}</span>
                      </span>
                    </div>
                  );
                })}
                {loadingMore && <Loading label="Loading more…" minH={60} />}
              </div>
            )}
          </AsyncBoundary>
        </Panel>

        {/* Detail */}
        <Panel className="vq-alerts-detail" style={{ overflow: 'hidden', alignSelf: 'flex-start', position: 'sticky', top: 0, minWidth: 0, padding: 10 }}>
          {!active ? (
            <div style={{ minHeight: 78, display: 'grid', placeItems: 'center', textAlign: 'center', color: 'var(--tx3)', fontSize: 12 }}>
              {rows.length === 0 ? 'No alerts to inspect' : 'Select an alert to view details'}
            </div>
          ) : (
            <>
              <div style={{ position: 'relative', aspectRatio: '16/9', background: '#0a0e15', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--bd)' }}>
                {active.Image ? (
                  <img src={mediaUrl(active.Image)} alt="" onClick={() => setImageOpen(true)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: active.incidentType === 'lateArrival' ? 'center top' : 'center', cursor: 'pointer' }} />
                ) : (
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--tx3)', fontSize: 11.5 }}>No snapshot</div>
                )}
                <span style={{ position: 'absolute', top: 10, left: 10, fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 800, color: '#fff', background: 'rgba(7,10,18,.72)', border: '1px solid rgba(255,255,255,.16)', borderRadius: 5, padding: '4px 7px', letterSpacing: '.04em' }}>
                  {activeCameraName}
                </span>
                <span style={{ position: 'absolute', top: 10, right: 10, fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 800, color: activeSeverityMeta.color, background: 'rgba(7,10,18,.72)', border: `1px solid ${activeSeverityMeta.border}`, borderRadius: 5, padding: '4px 8px', letterSpacing: '.06em' }}>
                  {activeSeverityMeta.label === 'CRIT' ? 'CRITICAL' : activeSeverityMeta.label}
                </span>
                {active.Image && (
                  <button
                    onClick={() => setImageOpen(true)}
                    title="Maximize & zoom"
                    style={{ position: 'absolute', bottom: 10, right: 10, width: 30, height: 30, borderRadius: 7, border: '1px solid rgba(255,255,255,.2)', background: 'rgba(7,10,18,.72)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                  >
                    <Maximize2 size={14} />
                  </button>
                )}
              </div>
              <div style={{ padding: '10px 0 0', display: 'flex', flexDirection: 'column', gap: 9, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
                  <Badge color="#ff6b00" style={{ fontSize: 10, padding: '4px 8px', borderRadius: 5 }}>{activeTypeLabel}</Badge>
                  <span style={{ marginLeft: 'auto', fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--tx3)', whiteSpace: 'nowrap' }}>{shortDateTime(incidentTimestamp(active), { seconds: true }) || 'Unknown time'}</span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35, color: 'var(--tx)', wordBreak: 'break-word' }}>{activeDescription}</div>
                <div style={{ fontSize: 12, color: 'var(--tx2)', wordBreak: 'break-word' }}>{activeCameraLine}</div>
                <IncidentReportMessage item={active} />
                <div style={{ display: 'grid', gridTemplateColumns: confidenceOf(active) == null ? '1fr' : 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 1 }}>
                  {confidenceOf(active) != null && <div style={{ minWidth: 0, padding: '9px 11px', borderRadius: 8, background: 'var(--bg2)', border: '1px solid var(--bd)' }}>
                    <div style={{ fontSize: 10, color: 'var(--tx3)', marginBottom: 4 }}>Confidence</div>
                    <div style={{ fontSize: 16, lineHeight: 1.1, fontWeight: 800, color: '#ff6b00', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      { activeConfidence}
                    </div>
                  </div>}
                  <div style={{ minWidth: 0, padding: '9px 11px', borderRadius: 8, background: 'var(--bg2)', border: '1px solid var(--bd)' }}>
                    <div style={{ fontSize: 10, color: 'var(--tx3)', marginBottom: 4 }}>Status</div>
                    <div style={{ fontSize: 14, lineHeight: 1.15, fontWeight: 800, color: activeStatus.color, minWidth: 0 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activeStatus.label}</span>
                    </div>
                  </div>
                </div>
                {activeIsCarModel && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 1 }}>
                    {activeCarModelParts.map(({ label, value }) => (
                      <div key={label} style={{ minWidth: 0, padding: '7px 10px', borderRadius: 8, background: 'var(--bg2)', border: '1px solid var(--bd)' }}>
                        <div style={{ fontSize: 9.5, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--tx3)', marginBottom: 3 }}>{label}</div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--tx)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</div>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 2 }}>
                  <div onClick={busy || activeResolved ? undefined : resolveActive} aria-disabled={busy || activeResolved} style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: activeResolved ? 'var(--tx3)' : '#fff', background: activeResolved ? 'var(--bg2)' : 'var(--vq-brand-gradient, linear-gradient(135deg,var(--blue),var(--violet)))', border: activeResolved ? '1px solid var(--bd)' : '1px solid transparent', borderRadius: 8, padding: '10px 10px', cursor: busy ? 'wait' : activeResolved ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {busy ? '…' : activeResolved ? 'Resolved' : 'Resolve'}
                  </div>
                  <div onClick={canReportActive ? () => setReportOpen(true) : undefined} aria-disabled={!canReportActive} style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: canReportActive ? 'var(--crit)' : 'var(--tx3)', background: canReportActive ? 'transparent' : 'var(--bg2)', border: canReportActive ? '1px solid rgba(255,77,77,.45)' : '1px solid var(--bd)', borderRadius: 8, padding: '10px 10px', cursor: canReportActive ? 'pointer' : 'not-allowed' }}>
                    {activeReported ? 'Reported' : 'Report'}
                  </div>
                </div>
                <div onClick={activeImageUrl ? exportActiveClipImage : undefined} aria-disabled={!activeImageUrl} style={{ textAlign: 'center', fontSize: 12, fontWeight: 600, color: activeImageUrl ? 'var(--tx2)' : 'var(--tx3)', background: 'var(--bg2)', border: '1px solid var(--bd)', borderRadius: 8, padding: '8px 12px', cursor: activeImageUrl ? 'pointer' : 'not-allowed' }}>
                  Export clip{active.videoLink ? ' - view full timeline' : ''}
                </div>
                {false && active.videoLink && (
                  <a href={active.videoLink} target="_blank" rel="noreferrer" style={{ fontSize: 11.5, color: 'var(--blue)', textAlign: 'center', textDecoration: 'none' }}>
                    Export clip Â· view full timeline â†’
                  </a>
                )}
              </div>
            </>
          )}
        </Panel>
      </div>

      {imageOpen && activeImageUrl && (
        <ImageZoomModal
          url={activeImageUrl}
          caption={activeCameraLine !== '_' ? activeCameraLine : activeCameraName}
          onClose={() => setImageOpen(false)}
        />
      )}

      {reportOpen && active && (
        <ReportModal
          item={active}
          onClose={() => setReportOpen(false)}
          onSuccess={handleReportSuccess}
        />
      )}
    </div>
  );
}


















