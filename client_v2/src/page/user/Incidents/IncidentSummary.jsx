import { useDetectionLabels } from '@/context/DetectionDisplayNamesContext';
import { machineOpsRuntimeText } from '@/helpers/machineOpsDetection';
import { shortDateTime } from '@/lib/format';
import { Link } from 'react-router-dom';

export default function IncidentSummary({ item, cameraName, titleFallback = 'Incident', lightbox = false }) {
  const labels = useDetectionLabels();
  const title = labels.event(item.incidentType, item.incidentName, titleFallback);
  const description = item.incidentType === 'machineOpsDetection' ? machineOpsRuntimeText(item) : (typeof item.description === 'string' && item.description.trim() ? item.description : '--');
  const camera = cameraName || item.channelData?.customName || item.channelData?.name || item.cameraName || '--';
  const isPotentialTheft = item.incidentType === 'potentialTheft';
  return <div style={{ display: 'flex', flexDirection: 'column', gap: lightbox ? 7 : 5, minWidth: 0, width: '100%' }}>
    <div title={title} style={{ fontSize: lightbox ? 20 : 13, fontWeight: lightbox ? 800 : 600, color: lightbox ? '#fff' : 'var(--tx)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>{title}</div>
    {description && <div style={{ marginBlockStart: lightbox ? undefined : -3, fontSize: lightbox ? 13 : 11, lineHeight: 1.5, color: lightbox ? 'rgba(255,255,255,.8)' : 'var(--tx2)', fontWeight: lightbox ? 400 : 700, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{description}</div>}
    <div title={camera} style={{ fontSize: lightbox ? 12 : 11, color: lightbox ? 'rgba(255,255,255,.65)' : 'var(--tx3)', overflowWrap: 'anywhere' }}>{camera}</div>
    {isPotentialTheft && <div className="grid gap-1 text-xs">
      <span>{item.personLabel}</span>
      <span>Pickup · {shortDateTime(item.pickupTime)}</span>
      <span>Exit · {shortDateTime(item.exitTime)}</span>
      {item.personId && <Link className="w-fit underline" onClick={event => event.stopPropagation()}
        to={`/logs/movement-history?personId=${encodeURIComponent(item.personId)}`}>
        View movement
      </Link>}
    </div>}
  </div>;
}
