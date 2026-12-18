import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { useEffect, useRef, useState } from 'react';
import IncidentPreviewModal from './IncidentPreviewModal';
import { toast } from 'sonner';
import { Activity, PlayCircle, ImageOff, Maximize2, X, Flag, Check, FileText, UserPlus, UserCheck, UserMinus } from 'lucide-react';
import { shortDateTime, mediaUrl } from '../../../lib/format';
import { taggedUserName, formatPlate, hasReadablePlate } from '../../../helpers/vehicleTagging';
import axios from 'axios';
import getAccessToken from '../../../utils/getAccessToken';
import { formatUtcInConfiguredTimezone } from '@/utils/timezone';
import IncidentZoneDetails from './IncidentZoneDetails';
import IncidentSummary from './IncidentSummary';
import IncidentReportMessage from './IncidentReportMessage';
import IncidentHygieneDetails from './IncidentHygieneDetails';
import LateArrivalDetails, { IN_TIME_LABEL, LateArrivalAssignmentOverlay } from './LateArrivalDetails';
import { doorDurationLabel, doorStatusLabel } from '../../../pages/IncidentLogs/doorIncident';
import { seatTargetLabel } from '../../../helpers/postureSeatTargets';

const SEV_COLOR = {
  high: '#ef4444', critical: '#ef4444',
  moderate: '#f59e0b', medium: '#f59e0b',
  low: '#6b7796',
};

// Explicit short labels — truncating with .slice(0, 4) turned the stored
// "moderate" into "MODE". Keyed the same way as SEV_COLOR; matches the "MED"
// badge Command Center's Latest Incident already shows.
const SEV_LABEL = {
  high: 'HIGH', critical: 'CRIT',
  moderate: 'MEDIUM', medium: 'MEDIUM',
  low: 'LOW',
};

const INDUSTRIAL_DETECTION_TYPES = new Set([
  'pitBarricadeDetection',
  'workingAtHeightDetection',
  'oilLeakageDetection',
  'equipmentOilLeakageDetection',
  'vehicleFuelOilLeakageDetection',
  'gunnyBagsMaterialsWrongLocationDetection',
  'sandDustWasteScrapDisposalDetection',
  'unauthorizedAnimalEntryDetection',
  'spillsDirtyMessyAreasDetection',
  'loadingUnloadingStockCountingDetection',
  'boxPackingDetection',
]);

// These two incident types show their detected count, but not the threshold
// value in the Incident Center card.
const HIDE_ALERT_THRESHOLD_TYPES = new Set([
  'oilLeakageDetection',
  'gunnyBagsMaterialsWrongLocationDetection',
]);

const formatDoorDuration = (seconds) => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '--';
  const totalMinutes = Math.floor(value / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours) parts.push(`${hours} hr${hours === 1 ? '' : 's'}`);
  if (minutes) parts.push(`${minutes} min${minutes === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' ') : `${Math.floor(value)} sec${Math.floor(value) === 1 ? '' : 's'}`;
};

// Detector resolution is separate from the staff review status.
export const formatDoorStatus = doorStatusLabel;

/**
 * Plate + who it belongs to, for detections that carry a vehicle number
 * (Vehicle Detection and the other plate-bearing types). An untagged plate
 * offers Tag User so an admin can link it to a registered user at any time;
 * a detection with no readable plate renders nothing.
 *
 * Exported so the Incident Center lightbox shows exactly the same thing.
 */
export function VehicleTagStrip({ item, onTagUser, onUntagUser, onViewUser, variant = 'card', showPlate = true }) {
  const hasPlate = hasReadablePlate(item?.vehicleNumber);
  const stockCounting = item?.incidentType === 'loadingUnloadingStockCountingDetection';
  if (!hasPlate && !stockCounting) return null;

  const dark = variant === 'lightbox';
  const plateStyle = dark
    ? { fontFamily: 'monospace', fontSize: 13, fontWeight: 700, letterSpacing: '.08em', color: '#fff', background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.25)', padding: '3px 9px', borderRadius: 6 }
    : { fontFamily: 'var(--mono, monospace)', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', color: 'var(--tx)', background: 'var(--bg2)', border: '1px solid var(--bd)', padding: '3px 8px', borderRadius: 6 };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
      {showPlate && <span style={plateStyle}>{hasPlate ? formatPlate(item.vehicleNumber) : 'Unknown'}</span>}

      {hasPlate && !stockCounting && (item.taggedUser ? (
        <span style={{
          display: 'flex', alignItems: 'center', gap: 5, minWidth: 0,
          fontSize: dark ? 13 : 11.5,
          color: dark ? 'rgba(255,255,255,.85)' : 'var(--tx2)',
        }}>
          <UserCheck size={dark ? 14 : 12} color={dark ? '#34d399' : 'var(--ok)'} style={{ flexShrink: 0 }} />
          {/* The name opens the registered user's full details without leaving
              the Incident Center. */}
          {typeof onViewUser === 'function' ? (
            <button
              onClick={(e) => { e.stopPropagation(); onViewUser(item.taggedUser); }}
              title={`View ${taggedUserName(item.taggedUser)}'s details`}
              style={{
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                font: 'inherit', color: 'inherit',
                textDecoration: 'underline dotted', textUnderlineOffset: 2,
              }}
            >
              {taggedUserName(item.taggedUser)}
            </button>
          ) : (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {taggedUserName(item.taggedUser)}
            </span>
          )}
          {typeof onUntagUser === 'function' && (
            <button
              onClick={(e) => { e.stopPropagation(); onUntagUser(item); }}
              title={`Untag ${taggedUserName(item.taggedUser)} from this vehicle`}
              aria-label="Untag user"
              style={{
                display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, cursor: 'pointer',
                marginLeft: 2,
                fontSize: dark ? 11.5 : 10.5, fontWeight: 600,
                padding: dark ? '4px 9px' : '2px 6px', borderRadius: 5,
                background: dark ? 'rgba(239,68,68,.18)' : 'transparent',
                border: `1px solid ${dark ? 'rgba(239,68,68,.45)' : 'var(--bd2)'}`,
                color: dark ? '#f87171' : 'var(--tx3)',
              }}
            >
              <UserMinus size={dark ? 12 : 11} />
              Untag
            </button>
          )}
        </span>
      ) : typeof onTagUser === 'function' ? (
        <button
          onClick={(e) => { e.stopPropagation(); onTagUser(item); }}
          title="Tag this vehicle number to a registered user"
          style={{
            display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer',
            fontSize: dark ? 12 : 11, fontWeight: 600,
            padding: dark ? '5px 12px' : '3px 9px', borderRadius: 6,
            background: dark ? 'rgba(59,130,246,.2)' : 'transparent',
            border: `1px solid ${dark ? 'rgba(59,130,246,.5)' : 'var(--bd2)'}`,
            color: dark ? '#60a5fa' : 'var(--blue)',
            transition: 'background .15s',
          }}
        >
          <UserPlus size={dark ? 13 : 12} />
          Tag User
        </button>
      ) : (
        <span style={{ fontSize: 11.5, color: dark ? 'rgba(255,255,255,.5)' : 'var(--tx3)' }}>
          Not tagged
        </span>
      ))}
    </div>
  );
}

function statusOf(item) {
  if (item.resolved) return { label: 'Resolved', color: 'var(--ok)' };
  if (item.report?.status === true) return { label: 'Reported', color: 'var(--warn)' };
  return { label: 'New', color: 'var(--crit)' };
}

export async function apiMarkResolved(id, incidentType, resolved) {
  if (!id) throw new Error('Incident ID is missing');
  const token = getAccessToken();
  const res = await axios.put(
    `${import.meta.env.VITE_BACKEND}/incidents/${id}`,
    { resolved, incidentType },
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  const body = res?.data?.body;
  const incident = body?.data?.Incident;
  if (body?.status !== 'success') {
    throw new Error(body?.message || res?.data?.message || 'Could not save the incident');
  }
  if (String(incident?._id || incident?.id || '') !== String(id)
    || incident?.resolved !== resolved) {
    throw new Error('Could not confirm the incident update');
  }
  return incident;
}

export async function apiReport(incidentId, description) {
  const token = getAccessToken();
  const res = await axios.post(
    `${import.meta.env.VITE_BACKEND}/incidents/update-report-status`,
    { incidentId, status: true, description },
    { headers: { 'Content-Type': 'application/json', 'x-access-token': token } }
  );
  return res?.data?.body;
}

/* ── Report modal ─────────────────────────────────────────────────────────── */
export function ReportModal({ item, onClose, onSuccess }) {
  // Reported status alone means "already reported" — description can be
  // empty (report.description defaults to "" server-side), and that must
  // still show the "already reported" view, not the blank write form.
  const existing     = item.report?.status ? item.report : null;
  const [desc, setDesc]       = useState(existing?.description || '');
  const [editing, setEditing] = useState(!existing);
  const [loading, setLoading] = useState(false);
  const [err, setErr]         = useState('');

  async function submit() {
    if (!desc.trim()) { setErr('Please enter a description'); return; }
    setLoading(true); setErr('');
    try {
      await apiReport(item._id || item.id, desc.trim());
      onSuccess?.();
      onClose();
      toast.success(existing ? 'Report updated successfully' : 'Incident reported successfully');
    } catch (e) {
      setErr(e?.response?.data?.body?.message || 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(8,13,30,.58)', display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)', padding: 16, boxSizing: 'border-box' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ width: 'min(410px, 100%)', maxHeight: '90vh', overflowY: 'auto', boxSizing: 'border-box', background: 'var(--bg1solid)', border: '1px solid var(--bd)', borderRadius: 14, padding: 0, boxShadow: '0 20px 56px rgba(0,0,0,.28)' }}
      >
        <div style={{ height: 3, background: 'linear-gradient(90deg, var(--blue), var(--violet))' }} />
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--bd)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 36, height: 36, borderRadius: 10, display: 'grid', placeItems: 'center', color: '#fff', background: 'linear-gradient(135deg, var(--blue), var(--violet))', flexShrink: 0 }}><FileText size={18} /></span>
            <div><div style={{ fontSize: 16, fontWeight: 700, color: 'var(--tx)' }}>{existing && editing ? 'Edit report' : existing ? 'Report details' : 'Report incident'}</div><div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 3 }}>{existing && !editing ? 'Review the submitted details' : 'Describe what happened and what you did'}</div></div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {existing && !editing && (
              <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ok)', background: 'rgba(34,197,94,.1)', border: '1px solid rgba(34,197,94,.25)', borderRadius: 20, padding: '3px 10px' }}>
                ✓ Reported
              </span>
            )}
            <button onClick={onClose} aria-label="Close report dialog" onMouseEnter={(event) => { event.currentTarget.style.background = 'rgba(59,130,246,.10)'; event.currentTarget.style.borderColor = 'var(--blue)'; event.currentTarget.style.color = 'var(--blue)'; }} onMouseLeave={(event) => { event.currentTarget.style.background = 'var(--bg2)'; event.currentTarget.style.borderColor = 'var(--bd)'; event.currentTarget.style.color = 'var(--tx3)'; }} style={{ width: 28, height: 28, borderRadius: 7, border: '1px solid var(--bd)', background: 'var(--bg2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--tx3)', transition: 'all .15s' }}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div style={{ padding: '18px 20px 20px' }}>

        {/* View existing report */}
        {existing && !editing ? (
          <>
            <div style={{ background: 'var(--bg2)', border: '1px solid var(--bd)', borderRadius: 10, padding: 14, marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ok)', marginBottom: 12, textTransform: 'uppercase', letterSpacing: '.06em' }}>Report completed</div>
              <div style={{ fontSize: 13, color: existing.description ? 'var(--tx2)' : 'var(--tx3)', lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {existing.description || 'No description provided.'}
              </div>
              {existing.reportedAt && (
                <div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 10 }}>
                  Submitted on {formatUtcInConfiguredTimezone(existing.reportedAt, 'DD MMM YYYY, hh:mm A')}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--bd)', paddingTop: 14 }}>
              <button onClick={onClose} {...btnHoverProps('secondary')} style={btnStyle('secondary')}>Close</button>
              <button onClick={() => setEditing(true)} {...btnHoverProps('outline-blue')} style={btnStyle('outline-blue')}>Edit Report</button>
            </div>
          </>
        ) : (
          /* Write/edit report */
          <>
            <label htmlFor="incident-report-description" style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--tx)', display: 'block', marginBottom: 9 }}>Report description <span style={{ color: 'var(--crit)' }}>*</span></label>
            <textarea
              id="incident-report-description"
              value={desc}
              onChange={e => setDesc(e.target.value)}
              placeholder="Describe the incident and actions taken..."
              rows={4}
              style={{
                width: '100%', boxSizing: 'border-box',
                borderRadius: 9, border: '1px solid var(--bd2)',
                background: 'var(--bg2)', color: 'var(--tx)',
                fontSize: 13, padding: '11px 12px',
                resize: 'vertical',
                fontFamily: 'inherit', lineHeight: 1.5,
              }}
            />
            <div style={{ fontSize: 11, color: 'var(--tx3)', marginTop: 6 }}>Include the key details and any action taken.</div>
            {err && <div style={{ fontSize: 12, color: 'var(--crit)', marginBottom: 10 }}>{err}</div>}
            <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--bd)', paddingTop: 14, marginTop: 18 }}>
              <button
                onClick={() => { if (editing && existing) { setEditing(false); setDesc(existing.description); } else onClose(); }}
                {...btnHoverProps('secondary')}
                style={btnStyle('secondary')}
                disabled={loading}
              >
                {editing && existing ? 'Cancel' : 'Close'}
              </button>
              <button onClick={submit} {...btnHoverProps('primary')} style={btnStyle('primary')} disabled={loading}>
                {loading ? 'Saving...' : existing ? 'Save Changes' : 'Submit Report'}
              </button>
            </div>
          </>
        )}
        </div>
      </div>
    </div>
  );
}

function btnStyle(variant) {
  const base = { flex: 1, minWidth: 0, minHeight: 42, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 650, borderRadius: 9, padding: '0 14px', cursor: 'pointer', transition: 'all .15s' };
  if (variant === 'primary') return { ...base, background: 'linear-gradient(135deg, var(--blue), var(--violet))', color: '#fff', border: '1px solid transparent', boxShadow: '0 4px 12px color-mix(in srgb, var(--blue) 24%, transparent)' };
  if (variant === 'outline-blue') return { ...base, background: 'color-mix(in srgb, var(--blue) 8%, var(--bg1solid))', color: 'var(--blue)', border: '1px solid color-mix(in srgb, var(--blue) 28%, var(--bd))' };
  return { ...base, background: 'var(--bg2)', color: 'var(--tx2)', border: '1px solid var(--bd2)' };
}

function btnHoverProps(variant) {
  if (variant === 'primary') {
    return {
      onMouseEnter: (event) => {
        if (event.currentTarget.disabled) return;
        event.currentTarget.style.background = 'linear-gradient(135deg, #2563eb, #c026d3)';
        event.currentTarget.style.boxShadow = '0 6px 16px rgba(79,70,229,.30)';
      },
      onMouseLeave: (event) => {
        event.currentTarget.style.background = 'linear-gradient(135deg, var(--blue), var(--violet))';
        event.currentTarget.style.boxShadow = '0 4px 12px color-mix(in srgb, var(--blue) 24%, transparent)';
      },
    };
  }
  if (variant === 'outline-blue') {
    return {
      onMouseEnter: (event) => {
        if (event.currentTarget.disabled) return;
        event.currentTarget.style.background = 'color-mix(in srgb, var(--blue) 16%, var(--bg1solid))';
        event.currentTarget.style.borderColor = 'var(--blue)';
      },
      onMouseLeave: (event) => {
        event.currentTarget.style.background = 'color-mix(in srgb, var(--blue) 8%, var(--bg1solid))';
        event.currentTarget.style.borderColor = 'color-mix(in srgb, var(--blue) 28%, var(--bd))';
      },
    };
  }
  return {
    onMouseEnter: (event) => {
      if (event.currentTarget.disabled) return;
      event.currentTarget.style.background = 'var(--bd)';
      event.currentTarget.style.borderColor = 'var(--blue)';
      event.currentTarget.style.color = 'var(--tx)';
    },
    onMouseLeave: (event) => {
      event.currentTarget.style.background = 'var(--bg2)';
      event.currentTarget.style.borderColor = 'var(--bd2)';
      event.currentTarget.style.color = 'var(--tx2)';
    },
  };
}

/* Inline spinner — `vq-spin` keyframes live in theme/tokens.css, so this works
   anywhere the card is rendered. */
function Spinner({ size = 14, color = '#fff' }) {
  return (
    <span
      style={{
        width: size, height: size, borderRadius: '50%', display: 'inline-block', flexShrink: 0,
        border: `2px solid ${color}`, borderTopColor: 'transparent',
        animation: 'vq-spin .7s linear infinite',
      }}
    />
  );
}

/* ── Card ─────────────────────────────────────────────────────────────────── */
export default function IncidentCard({ item, onClick, onRefresh, onResolvedChange, onOpenLightbox, onTagUser, onUntagUser, onViewUser, hideResolveControls, resolveSelected, resolveSelectionActive, onToggleResolve, deleteMode, selectedForDelete, onToggleDelete }) {
  const [reportOpen,   setReportOpen]   = useState(false);
  const [previewOpen,  setPreviewOpen]  = useState(false);
  const [resolving,    setResolving]    = useState(false);
  const [localResolved, setLocalResolved] = useState(item.resolved || false);
  const [hover,        setHover]        = useState(false);
  // Short-lived confirmation after the request settles — { text, ok }. Matches
  // the lightbox's Mark As Resolved so both surfaces confirm the same way.
  const [saveFlash,    setSaveFlash]    = useState(null);
  const flashTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(flashTimerRef.current), []);
  useEffect(() => {
    setLocalResolved(!!item.resolved);
  }, [item._id, item.id, item.resolved]);

  const labels = useDetectionLabels();
  const det = labels.label(item.incidentType || item.displayName);
  const isConditionIncident = ['hygieneSanitationFoodSafetyDetection', 'lightingVisibilitySiteConditionsDetection'].includes(item.incidentType);
  const isLateArrival = item.incidentType === 'lateArrival';
  const st       = statusOf({ ...item, resolved: localResolved });
  const isPotentialTheft = item.incidentType === 'potentialTheft';
  const usesIncidentSummary = isPotentialTheft || ['machineOpsDetection', 'machinePersonAbsence'].includes(item.incidentType);
  const cam      = item.channelData?.customName || item.channelData?.name || item.cameraName || item.channelName || '';

  // Preview the recorded moment in place. channelData is the whole channel
  // document (the incidents aggregation $lookup does not project it down), so
  // the ids the playback API needs are all on it.
  const previewChannel = item.channelData || null;
  const previewChannelId = previewChannel?._id || item.channelId || null;
  const previewAt = isPotentialTheft ? item.playbackStart || item.pickupTime : item.timeOfIncident;
  const canPreview = Boolean(previewChannelId && previewAt);
  const site     = item.nvrData?.nvrName  || item.location  || '';
  const conf     = item.confidence ?? item.accuracy ?? item.score;
  const imgSrc   = item.Image ? mediaUrl(item.Image) : null;
  const sevKey   = (item.severity || '').toLowerCase();
  const sevColor = SEV_COLOR[sevKey] || '#6b7796';
  // Fall back to the raw value upper-cased (not truncated) for any severity the
  // map doesn't know, so a new backend value reads oddly rather than wrongly.
  const sevLabel = SEV_LABEL[sevKey] || (item.severity || 'LOW').toUpperCase();
  const reported = item.report?.status === true;

  // Car Model Detection cards surface the model name plus an identifier: the
  // vehicle number when one was read, otherwise the model year.
  const isCarModel =
    item.incidentType === 'carModelDetection' ||
    /car\s*model/i.test(item.incidentName || item.displayName || '');
  const carModelName = String(
    item.model_name || item.modelName || item.carModelName || item.carModel || ''
  ).trim();
  const carPlate = formatPlate(item.vehicleNumber);
  const carYear = String(item.year ?? '').trim();

  const isGuardSleeping =
    item.incidentType === 'guardSleepingDetection' ||
    /guard\s*sleeping|sleep\s*activity/i.test(item.incidentName || item.displayName || '');
  const isDoorDetection = item.incidentType === 'doorDetection';
  const isDescriptiveIncident = [
    'cashMovement',
    'sackLoadingUnloadingDetection',
    'uniformDetection',
    'machineOpsDetection',
    'machinePersonAbsence',
    'personPostureDetection',
    'personSittingOnCan',
    'cansStackDetection',
    'personalProtectiveEquipment',
  ].includes(item.incidentType);
  const incidentDescription = isDescriptiveIncident ? String(item.description || '').trim() : '';

  function handleCardClick() {
    if (deleteMode) { onToggleDelete?.(); return; }
    if (imgSrc) onOpenLightbox?.(item);
    onClick?.();
  }

  async function handleMarkResolved(e) {
    e.stopPropagation();
    if (resolving) return;
    clearTimeout(flashTimerRef.current);
    setSaveFlash(null);
    setResolving(true);
    try {
      const next = !localResolved;
      const savedIncident = await apiMarkResolved(item._id || item.id, item.incidentType, next);
      setLocalResolved(savedIncident.resolved);
      onResolvedChange?.(item._id || item.id, savedIncident.resolved, savedIncident);
      toast.success(next ? 'Incident resolved' : 'Incident reopened');
      setSaveFlash({ text: next ? 'Resolved' : 'Mark as resolved', ok: true });
      flashTimerRef.current = setTimeout(() => setSaveFlash(null), 2500);
    } catch (err) {
      // Previously failed silently, leaving the user to assume it worked;
      // surface the real reason (e.g. a permission error) as a toast.
      toast.error(err?.response?.data?.body?.message || err?.response?.data?.message || err?.message || 'Failed — retry');
    } finally {
      setResolving(false);
    }
  }

  return (
    <>
      {reportOpen && <ReportModal item={item} onClose={() => setReportOpen(false)} onSuccess={onRefresh} />}
      {previewOpen && (
        <IncidentPreviewModal
          item={item}
          channel={previewChannel}
          channelId={previewChannelId}
          at={previewAt}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      <div
        data-incident-card-id={item._id || item.id}
        onClick={handleCardClick}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          background: 'var(--bg1solid)',
          // Match the log-card treatment: use the subtle base border normally,
          // strengthen it on hover, and keep selection borders authoritative.
          border: `${resolveSelected || (deleteMode && selectedForDelete) ? '2px' : '1px'} solid ${resolveSelected ? '#22c55e' : deleteMode && selectedForDelete ? 'var(--crit)' : hover ? 'var(--bd2)' : 'var(--bd)'}`,
          boxShadow: resolveSelected
            ? '0 0 0 2px rgba(34,197,94,.2), 0 4px 16px rgba(34,197,94,.16)'
            : deleteMode && selectedForDelete
            ? '0 0 0 2px rgba(239,68,68,.3), 0 4px 16px rgba(0,0,0,.14)'
            : 'none',
          borderRadius: 13,
          overflow: 'hidden',
          width: '100%',
          height: '100%',
          minWidth: 0,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          transition: 'border-color .15s, background .15s',
          position: 'relative',
        }}
      >
        {/* Image area */}
        <div style={{ position: 'relative', aspectRatio: '16/9', background: '#111' }}>
          {imgSrc ? (
            <img src={imgSrc} alt={det} loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: isLateArrival ? 'center top' : 'center' }} />
          ) : (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--tx3)' }}>
              <ImageOff size={28} strokeWidth={1.4} />
            </div>
          )}

          {/* Delete-selection checkbox — replaces normal card interactions
              (lightbox/resolve/report) while deleteMode is active. Kept as a
              plain outlined square (no filled badge behind it) to match the
              simplified style used in client's IncidentCard. */}
          {deleteMode && (
            <div
              onClick={(e) => { e.stopPropagation(); onToggleDelete?.(); }}
              style={{
                position: 'absolute', top: 9, right: 9, zIndex: 10,
                width: 22, height: 22, borderRadius: 6,
                background: selectedForDelete ? 'var(--crit)' : 'transparent',
                border: `2px solid ${selectedForDelete ? 'var(--crit)' : '#fff'}`,
                boxShadow: '0 1px 4px rgba(0,0,0,.4)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', transition: 'background .15s, border-color .15s',
              }}
            >
              {selectedForDelete && <Check size={14} color="#fff" strokeWidth={3} />}
            </div>
          )}

          {!hideResolveControls && (hover || resolveSelected || resolveSelectionActive) && (
            <div
              role="checkbox"
              tabIndex={0}
              aria-checked={!!resolveSelected}
              aria-label={resolveSelected ? 'Deselect incident' : 'Select incident'}
              onClick={(e) => { e.stopPropagation(); onToggleResolve?.(); }}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onToggleResolve?.(); } }}
              title={resolveSelected ? 'Remove from selection' : 'Select incident'}
              style={{
                position: 'absolute', top: 9, left: 9, zIndex: 10,
                width: 22, height: 22, borderRadius: 6,
                background: resolveSelected ? '#22c55e' : 'rgba(0,0,0,.62)',
                border: `2px solid ${resolveSelected ? '#22c55e' : '#fff'}`,
                boxShadow: '0 1px 4px rgba(0,0,0,.4)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', transition: 'background .15s, border-color .15s',
              }}
            >
              {resolveSelected && <Check size={14} color="#fff" strokeWidth={3} />}
            </div>
          )}

          {/* Top-left: mark-as-resolved (shown on hover). The detection-type
             badge lives bottom-left instead, so it never collides with the
             "Persons: N" / ID labels the engine bakes into the top of the frame. */}
          <div style={{ position: 'absolute', top: 9, left: !hideResolveControls && (hover || resolveSelected || resolveSelectionActive) ? 38 : 9, right: 9, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {/* Mark as resolved — normally hover-only, but stays mounted while a
                save is in flight or its confirmation is showing. Gating purely
                on `hover` meant moving the pointer off the card mid-request
                unmounted the button and took the spinner with it, so the action
                looked like it had done nothing. */}
            {!hideResolveControls && (localResolved || hover || resolving || saveFlash) && (
              <button
                onClick={handleMarkResolved}
                disabled={resolving}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  background: saveFlash
                    ? (saveFlash.ok ? 'rgba(16,185,129,.85)' : 'rgba(239,68,68,.85)')
                    : 'rgba(0,0,0,.72)',
                  backdropFilter: 'blur(4px)',
                  border: `1px solid ${saveFlash ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.18)'}`,
                  borderRadius: 20, padding: '4px 10px 4px 7px',
                  cursor: resolving ? 'wait' : 'pointer',
                  color: '#fff', fontSize: 11, fontWeight: 500,
                  transition: 'background .2s',
                  maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                }}
              >
                {resolving ? (
                  <Spinner size={14} />
                ) : (
                  /* Checkbox-like indicator */
                  <span style={{
                    width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${localResolved ? 'var(--ok)' : 'rgba(255,255,255,.6)'}`,
                    background: localResolved ? 'var(--ok)' : 'transparent',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    {localResolved && (
                      <svg width="8" height="6" viewBox="0 0 8 6" fill="none">
                        <path d="M1 3L3 5L7 1" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    )}
                  </span>
                )}
                {resolving ? 'Saving…' : saveFlash ? saveFlash.text : localResolved ? 'Resolved' : 'Mark as resolved'}
              </button>
            )}
          </div>

          {/* Top-right: severity chip (moved aside in delete mode so it never
              collides with the selection checkbox in the same corner). */}
          {!isConditionIncident && <div style={{ position: 'absolute', top: 9, right: deleteMode ? 44 : 9, background: 'rgba(0,0,0,.55)', color: sevColor, fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 5, backdropFilter: 'blur(4px)', border: `1px solid ${sevColor}` }}>
            {sevLabel}
          </div>}

          {isConditionIncident && <span style={{ position: 'absolute', top: 9, right: deleteMode ? 44 : 9, padding: '3px 8px', borderRadius: 5, background: 'rgba(0,0,0,.72)', color: sevColor, border: `1px solid ${sevColor}`, fontSize: 10, fontWeight: 700, boxShadow: '0 1px 4px rgba(0,0,0,.3)' }}>
            {sevLabel}
          </span>}
          {isConditionIncident && <span style={{ position: 'absolute', top: 37, right: deleteMode ? 44 : 9, padding: '4px 8px', borderRadius: 5, background: 'rgba(0,0,0,.72)', color: '#fff', fontSize: 10, fontWeight: 700, boxShadow: '0 1px 4px rgba(0,0,0,.3)' }}>
            Issues detected: {Number.isInteger(item.violationCount) && item.violationCount >= 0 ? item.violationCount : Array.isArray(item.violations) ? item.violations.length : 0}
          </span>}

          {/* Bottom-left: detection type, timestamp, and late arrival assignment. */}
          <div style={{ position: 'absolute', bottom: 9, left: 9, maxWidth: isLateArrival && conf == null ? 'max(calc(50% - 14px), calc(100% - 130px))' : 'calc(50% - 14px)', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
            {/* Detection type badge (moved here to avoid the baked-in count/ID labels up top) */}
            {!isConditionIncident && <div style={{ background: sevColor, color: '#fff', fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 5, letterSpacing: '.3px', whiteSpace: 'nowrap', boxShadow: '0 1px 6px rgba(0,0,0,.55)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {det}
            </div>}
            <span style={{ fontFamily: 'monospace', fontSize: 9.5, color: '#fff', background: 'rgba(0,0,0,.55)', padding: '2px 8px', borderRadius: 5, backdropFilter: 'blur(4px)', maxWidth: '100%', overflow: 'hidden', whiteSpace: isLateArrival ? 'normal' : 'nowrap', textOverflow: 'ellipsis', boxSizing: 'border-box' }}>
              {isLateArrival && <strong>{IN_TIME_LABEL}{' '}</strong>}{shortDateTime(item.timeOfIncident)}
            </span>
            {isLateArrival && <LateArrivalAssignmentOverlay item={item} />}
          </div>

          {/* Keep card actions over the image, as in the original compact layout. */}
          <div style={{ position: 'absolute', bottom: 9, right: 9, maxWidth: 'calc(50% - 14px)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 5, flexWrap: 'wrap' }}>
            {conf != null && (
              <span style={{ fontFamily: 'monospace', fontSize: 9.5, color: '#fff', background: 'rgba(0,0,0,.55)', padding: '2px 8px', borderRadius: 5, backdropFilter: 'blur(4px)' }}>
                {Math.round(conf)}%
              </span>
            )}
            <button
              onClick={e => { e.stopPropagation(); setReportOpen(true); }}
              style={{ display: 'flex', alignItems: 'center', gap: 4, background: reported ? 'rgba(34,197,94,.75)' : 'rgba(59,130,246,.8)', backdropFilter: 'blur(4px)', border: '1px solid rgba(255,255,255,.7)', borderRadius: 5, boxShadow: '0 2px 6px rgba(0,0,0,.35)', color: '#fff', fontSize: 10, fontWeight: 700, padding: '3px 8px', cursor: 'pointer', transition: 'background .15s' }}
              onMouseEnter={e => e.currentTarget.style.background = reported ? 'rgba(34,197,94,.95)' : 'rgba(59,130,246,.95)'}
              onMouseLeave={e => e.currentTarget.style.background = reported ? 'rgba(34,197,94,.75)' : 'rgba(59,130,246,.8)'}
            >
              <Flag size={10} />
              {reported ? 'Reported' : 'Report'}
            </button>
            {imgSrc && (
              <button type="button" aria-label="Open incident image"
                onClick={e => { e.stopPropagation(); onOpenLightbox?.(item); }}
                style={{ width: 26, height: 26, borderRadius: 6, background: 'rgba(0,0,0,.55)', border: '1px solid rgba(255,255,255,.25)', backdropFilter: 'blur(4px)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Maximize2 size={12} color="#fff" />
              </button>
            )}
          </div>

        </div>

        {/* Info row */}
        <div style={{ padding: item.incidentType === 'boxPackingDetection' ? '12px 14px' : '11px 13px 12px', display: 'flex', flexDirection: 'column', gap: isConditionIncident ? 10 : item.incidentType === 'boxPackingDetection' ? 8 : 5, minWidth: 0, flex: 1 }}>
          {usesIncidentSummary ? <IncidentSummary item={item} cameraName={cam} titleFallback={det} /> : <>
          {isCarModel ? (
            <>
              {/* Title + Tag User on one row */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--tx)', lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                  {labels.event(item.incidentType || item.displayName, item.incidentName)}
                </span>
                <VehicleTagStrip item={item} onTagUser={onTagUser} onUntagUser={onUntagUser} onViewUser={onViewUser} showPlate={false} />
              </div>
              {/* Aligned key/value list. With a plate: Model + Year share a
                  row, then Vehicle No. Without: just Model + Year. */}
              {(() => {
                const Cell = ({ label, value, mono, grow }) => (
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flex: grow ? '1 1 0' : '0 0 auto' }}>
                    <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--tx3)', flexShrink: 0 }}>
                      {label}
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--tx)', fontFamily: mono ? 'var(--mono, monospace)' : undefined, letterSpacing: mono ? '.05em' : undefined, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                      {value}
                    </span>
                  </div>
                );
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                    {carPlate ? (
                      <>
                        {/* Model Name and Year hidden for car model detection cards */}
                        {/* <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                          <Cell label="Model Name" value={`${carModelName || '--'} ,`} />
                          <Cell label="Year" value={carYear || '--'} />
                        </div> */}
                        <Cell label="Vehicle No" value={carPlate} mono />
                      </>
                    ) : (
                      <>
                        {/* Model Name and Year hidden for car model detection cards */}
                        {/* <Cell label="Model Name" value={carModelName || '--'} />
                        <Cell label="Year" value={carYear || '--'} /> */}
                      </>
                    )}
                  </div>
                );
              })()}
            </>
          ) : (
            <>
              {/* Plate + tagged user, for Vehicle Detection and friends. */}
              <VehicleTagStrip item={item} onTagUser={onTagUser} onUntagUser={onUntagUser} onViewUser={onViewUser} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
                <span style={{ fontSize: item.incidentType === 'boxPackingDetection' ? 14 : 13, fontWeight: item.incidentType === 'boxPackingDetection' || isConditionIncident ? 700 : 600, color: 'var(--tx)', lineHeight: 1.3, whiteSpace: isConditionIncident ? 'normal' : 'nowrap', overflow: 'hidden', textOverflow: isConditionIncident ? 'clip' : 'ellipsis', overflowWrap: 'anywhere', minWidth: 0 }}>
                  {labels.event(item.incidentType || item.displayName, item.incidentName)}
                </span>
                {isGuardSleeping && (
                  <span style={{ flexShrink: 0, fontSize: 11.5 }}>
                    <span style={{ color: 'var(--tx3)', fontWeight: 500 }}>Status: </span>
                    <span style={{ fontWeight: 700, color: '#169656' }}>Sleeping</span>
                  </span>
                )}
                {(item.incidentType === 'fireSmokeDetection' || item.fireCount != null || item.smokeCount != null) && (item.fireCount != null || item.smokeCount != null) && (
                  <span style={{ flexShrink: 0, fontSize: 11, color: 'var(--tx2)' }}>
                    {item.fireCount != null && <span style={{ color: '#ff5b57', fontWeight: 600 }}>Fire: {item.fireCount} </span>}
                    {item.smokeCount != null && <span style={{ color: 'var(--tx3)', fontWeight: 600 }}>Smoke: {item.smokeCount}</span>}
                  </span>
                )}
                {(item.incidentType === 'personFallSickDetection' || item.isFallDetected != null) && (
                  <span style={{ flexShrink: 0, fontSize: 11 }}>
                    {item.isFallDetected && <span style={{ color: 'var(--crit)', fontWeight: 700 }}>Fall Detected</span>}
                    {item.evidenceScore != null && (
                      <span style={{ color: 'var(--tx3)', marginLeft: 5 }}>
                        ({Number(item.evidenceScore) <= 1 ? Math.round(Number(item.evidenceScore) * 100) + '%' : item.evidenceScore + '%'})
                      </span>
                    )}
                  </span>
                )}
                {/* Absence stays open until DS reports the operator back (returnedAt). */}
                {item.incidentType === 'deskSolarShoulderDetection' && (
                  <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, color: item.eventType !== 'panel' && item.returnedAt ? 'var(--ok)' : 'var(--crit)' }}>
                    {item.zone && <span style={{ color: 'var(--tx3)', fontWeight: 500, marginRight: 5 }}>{item.zone}</span>}
                    {item.eventType === 'panel'
                      ? `Missed ${item.missedJoints ?? '?'} joint${item.missedJoints === 1 ? '' : 's'}${item.panelId ? ` · ${item.panelId}` : ''}`
                      : item.returnedAt
                        ? 'Returned'
                        : 'Desk empty'}
                  </span>
                )}
                {INDUSTRIAL_DETECTION_TYPES.has(item.incidentType) && (item.count != null || item.alertThreshold != null) && (
                  <span style={{ flexShrink: 0, fontSize: 11, color: 'var(--tx2)' }}>
                    {item.count != null && <span style={{ fontWeight: 600 }}>Detected: {item.count}</span>}
                    {item.alertThreshold != null && !HIDE_ALERT_THRESHOLD_TYPES.has(item.incidentType) && (
                      <span style={{ color: 'var(--tx3)', marginLeft: 5 }}>Threshold: {item.alertThreshold}</span>
                    )}
                  </span>
                )}
              </div>
              {isLateArrival && <LateArrivalDetails item={item} />}
              {incidentDescription && (
                <div
                  title={incidentDescription}
                  style={{ marginTop: 2, padding: '6px 0 5px', color: 'var(--tx)', fontSize: 11, lineHeight: 1.4, overflowWrap: 'anywhere' }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', color: 'var(--tx)', fontWeight: 600 }}>{incidentDescription}</span>
                  </span>
                </div>
              )}
              {item.incidentType === 'personPostureDetection' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 1, fontSize: 11.5, lineHeight: 1.2, width: '100%', whiteSpace: 'nowrap' }}>
                  <span style={{ color: 'var(--tx2)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', fontSize: 9.5 }}>Posture :</span>
                  <span style={{ color: 'var(--tx)', fontWeight: 700, fontVariantNumeric: 'tabular-nums', textTransform: 'capitalize' }}>{item.posture || '--'}</span>
                  {item.seat_target && <>
                    <span style={{ color: 'var(--tx2)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', fontSize: 9.5, marginLeft: 6 }}>Seat :</span>
                    <span style={{ color: 'var(--tx)', fontWeight: 700 }}>{seatTargetLabel(item.seat_target)}</span>
                  </>}
                </div>
              )}
              {item.incidentType === 'cansStackDetection' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 1, fontSize: 11.5, lineHeight: 1.2, width: '100%' }}>
                  <span style={{ color: 'var(--tx2)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', fontSize: 9.5 }}>Observed layers:</span>
                  <span style={{ color: 'var(--tx)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{item.observedLayers ?? '--'}</span>
                </div>
              )}
            </>
          )}
           {isDoorDetection && (
             <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 2 }}>
               <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                 <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--tx3)' }}>Door Name</span>
                 <span style={{ fontSize: 11.5, color: 'var(--tx2)', fontWeight: 500 }}>{item.zoneName || item.zone || '--'}</span>
               </div>
               <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                 <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--tx3)' }}>Door Status</span>
                 <span style={{
                   color: formatDoorStatus(item) === 'Resolved' ? 'var(--violet)' : formatDoorStatus(item) === 'Open' ? 'var(--crit)' : 'var(--ok)',
                   fontSize: 11.5,
                   fontWeight: 600,
                   textTransform: 'capitalize',
                 }}>
                   {formatDoorStatus(item)}
                 </span>
               </div>
               <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                 <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--tx3)' }}>{doorDurationLabel(item)}</span>
                 <span style={{ fontSize: 11.5, color: 'var(--tx2)', fontWeight: 500 }}>{formatDoorDuration(item.durationSec)}</span>
               </div>
             </div>
           )}
           {isConditionIncident ? <div style={{ padding: '12px 13px', border: '1px solid rgba(45,212,191,.55)', borderRadius: 9, background: 'rgba(20,184,166,.06)', minWidth: 0 }}>
             <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#0f766e', fontSize: 10, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 6 }}><Activity size={13} aria-hidden="true" />{item.incidentType === 'lightingVisibilitySiteConditionsDetection' ? 'Lighting / site condition violations' : 'Hygiene violations'}</div>
             <IncidentHygieneDetails item={item} showIssueCount={false} showZone={false} showViolationNumber={false} showViolationSeverity={false} showViolationSeparator={false} showViolationMarker showConfidence={false} />
           </div> : <IncidentZoneDetails item={item} />}
          <IncidentReportMessage item={item} compact />
          {isConditionIncident && <div style={{ display: 'flex', gap: 6, minWidth: 0, fontSize: 11, color: 'var(--tx2)' }}><span style={{ fontWeight: 700, flexShrink: 0 }}>Zone Name:</span><span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{item.zoneName || item.zone || '--'}</span></div>}
          </>}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: usesIncidentSummary ? 'flex-end' : 'space-between', gap: 8, minWidth: 0, ...(isConditionIncident || item.incidentType === 'boxPackingDetection' ? { marginTop: isConditionIncident ? 'auto' : 0, paddingTop: 8, borderTop: '1px solid var(--bd)' } : {}) }}>
            {!usesIncidentSummary && <>
            {isCarModel ? (
              <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flex: '1 1 auto' }}>
                <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--tx3)', flexShrink: 0 }}>Camera</span>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--tx)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{cam || '--'}</span>
              </span>
            ) : isDoorDetection ? (
              <span style={{ flex: '1 1 auto', minWidth: 0 }} />
            ) : (
              <span style={{ fontSize: 11, color: item.incidentType === 'boxPackingDetection' ? 'var(--tx2)' : 'var(--tx3)', fontWeight: item.incidentType === 'boxPackingDetection' ? 500 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '1 1 auto' }}>
                {isConditionIncident ? `Camera: ${cam || '--'}` : cam}
              </span>
            )}
            </>}
            {/* Opens Playback on this camera at the second the incident was
                recorded. Hidden rather than disabled when the incident carries
                no camera or timestamp — a dead control is worse than none. */}
            {canPreview && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); setPreviewOpen(true); }}
                title={`Play the recorded moment — ${shortDateTime(previewAt)}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  flex: '0 0 auto',
                  padding: '3px 8px',
                  borderRadius: 6,
                  border: '1px solid var(--bd)',
                  background: 'transparent',
                  color: 'var(--blue)',
                  fontSize: 10.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <PlayCircle size={12} />
                {isPotentialTheft ? 'Playback' : 'Preview'}
              </button>
            )}
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, flex: '0 0 auto', fontSize: 10.5, color: st.color, fontWeight: 600 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: st.color }} />
              {st.label}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
