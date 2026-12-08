import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { zonePreviewBlob } from './zonePreview';
import ZoneSnapshot from './ZoneSnapshot';

const names = {
  camera_detection_toggle: 'Detection', camera_processing_toggle: 'Camera processing',
  configure_detection_zone: 'Detection zone', edit_detection_zone: 'Detection zone',
  reset_detection_thresholds: 'Detection thresholds', reset_detection_settings: 'Detection settings',
};
const readable = (key) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
const value = (item, entityNames, path = '') => {
  if (item == null) return 'None';
  if (typeof item === 'boolean') return item ? 'On' : 'Off';
  if (typeof item === 'string') {
    if (!/^(?:[0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f-]{27,36})$/i.test(item)) return item;
    const label = entityNames.get(item.toLowerCase());
    if (label) return label;
    return /nvr/i.test(path) ? 'NVR ID: ' + item : /camera|channel/i.test(path) ? 'Camera ID: ' + item : 'Record ID: ' + item;
  }
  if (Array.isArray(item)) {
    if (path === 'zones') return item.length === 1 ? '1 zone' : item.length + ' zones';
    if (path === 'videoResolution' && item.length === 2 && item.every(Number.isFinite)) return item.join(' \u00d7 ');
    if (item.some((part) => part && typeof part === 'object')) return item.length === 1 ? '1 item' : item.length + ' items';
    return item.length ? item.map((part) => value(part, entityNames, path)).join(', ') : 'None';
  }
  return typeof item === 'object' ? 'Configured' : String(item);
};
const fieldLabel = (path) => readable(path).replaceAll('.', ' / ').replace(/^./, (letter) => letter.toUpperCase());
function changes(before, after, entityNames, path = '') {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before && after && !Array.isArray(before) && !Array.isArray(after) && typeof before === 'object' && typeof after === 'object') {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => changes(before[key], after[key], entityNames, path ? `${path}.${key}` : key));
  }
  if (path === 'cameraName') return [];
  const from = value(before, entityNames, path);
  const to = value(after, entityNames, path);
  const change = from === to ? { after: 'Updated (' + to + ')' } : { before: from, after: to };
  return [{ label: fieldLabel(path || 'Value'), ...change }];
}
export function summarizeTarget(proposal, target, entityNames) {
  if (proposal.kind === 'admin' || proposal.operation?.startsWith('create_')) {
    const record = target.after || {};
    const rows = ['roleIds', 'departmentIds', 'channelIds', 'nvrIds', 'locations'].flatMap((key) => {
      const entries = record[key] || record.access?.[key];
      return entries?.length ? [{ label: fieldLabel(key), after: value(entries, entityNames) }] : [];
    });
    const entity = readable(target.entity || proposal.operation?.replace('create_', '') || 'record');
    return { title: `Add ${entity}: ${target.label || value(target.after, entityNames)}`, rows };
  }
  const cameraId = target.channelId || target.cameraId || target.camera_id;
  const camera = target.before?.cameraName || target.cameraName || entityNames.get(String(cameraId || '').toLowerCase()) || (cameraId ? 'Camera ID: ' + cameraId : 'Camera name unavailable');
  const detector = proposal.impact?.detection || readable(target.detectionType || names[proposal.operation] || 'Detection');
  const title = `${detector} on ${camera}`;
  const rows = ['camera_detection_toggle', 'camera_processing_toggle'].includes(proposal.operation)
    ? changes(target.before?.enabled, target.after?.enabled, entityNames, 'enabled')
    : changes(target.before ?? {}, target.after ?? {}, entityNames);
  return { title, rows: rows.length ? rows : [{ label: 'Action', after: fieldLabel(proposal.operation || 'Change') }] };
}

export default function ApprovalDialog({ approval, error, entityNames, onDecide, onClose, onContinueExpired, onEndVoice, theme }) {
  const proposal = approval?.proposals?.[0];
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [preview, setPreview] = useState('');
  const [targetFilter, setTargetFilter] = useState('');
  const targets = useMemo(() => (proposal?.targets || []).map((target, index) => ({ index, ...summarizeTarget(proposal, target, entityNames) })), [proposal, entityNames]);
  const visibleTargets = useMemo(() => targets.filter((target) => [target.title, ...target.rows.flatMap(({ label, before, after }) => [label, before, after])].join(' ').toLocaleLowerCase().includes(targetFilter.trim().toLocaleLowerCase())), [targets, targetFilter]);
  useEffect(() => { setReviewed(false); setLocalError(''); setTargetFilter(''); }, [proposal?.actionId, proposal?.proposalVersion, proposal?.digest]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (!proposal || proposal.kind !== 'zone' || !proposal.impact?.preview?.available) return undefined;
    let active = true;
    let url;
    zonePreviewBlob(proposal.actionId).then((blob) => { if (active) { if (blob) { url = URL.createObjectURL(blob); setPreview(url); } else setPreview('unavailable'); } }).catch(() => { if (active) setPreview('unavailable'); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); setPreview(''); };
  }, [proposal?.actionId]);
  if (!proposal) return null;
  const expiry = new Date(proposal.expiresAt).getTime();
  const expired = !Number.isFinite(expiry) || now >= expiry;
  const remaining = Math.max(0, Math.ceil((expiry - now) / 1000));
  const zonePoints = (proposal.targets || []).some((target) => target.before?.zones?.some((zone) => zone.points?.length) || target.after?.zones?.some((zone) => zone.points?.length));
  const warnings = [...(proposal.impact?.notes || []), ...(proposal.agentNotes || [])];
  if (proposal.operation === 'camera_processing_toggle') warnings.push(proposal.targets?.some((target) => target.after?.enabled) ? 'Resuming turns on EVERY linked detector on the camera.' : 'Pausing turns off EVERY linked detector.');
  if (proposal.operation === 'reset_detection_settings') warnings.push('This removes the detection from the camera and cannot be undone.');
  const submit = async (decision) => { setBusy(true); setLocalError(''); try { await onDecide(proposal, decision); } catch (failure) { setLocalError(failure.message); } finally { setBusy(false); } };
  const continueChat = async () => {
    setBusy(true);
    setLocalError('');
    try { await onContinueExpired(proposal.actionId); }
    catch (failure) { setLocalError(failure.message); }
    finally { setBusy(false); }
  };
  return createPortal(<div className="agent-approval-backdrop" data-agent-theme={theme}><section className="agent-approval" role="dialog" aria-modal="true" aria-labelledby="agent-approval-title">
    <header className="agent-approval-header"><div><h2 id="agent-approval-title">{expired ? 'Proposal expired' : 'Confirm this change'}</h2><p className="agent-approval-unchanged">Nothing has changed yet.</p></div><span className={`agent-approval-status ${expired ? 'expired' : ''}`}>{expired ? 'Expired' : `Time left ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}</span></header>
    {expired && <p className="agent-approval-expired" role="status">This proposal can no longer be approved. Ask the agent to prepare a new one.</p>}
    <div className="agent-approval-scroll"><h3>{targets.length === 1 ? 'Proposed change' : 'Proposed changes'}{targets.length > 1 && <span> ({targets.length})</span>}</h3>{targets.length > 10 && <label className="agent-approval-search"><span>Find a target</span><input type="search" value={targetFilter} onChange={(event) => setTargetFilter(event.target.value)} placeholder="Search locations or cameras" /></label>}{targetFilter && <p className="agent-approval-filter-count">Showing {visibleTargets.length} of {targets.length} targets</p>}<ol className="agent-approval-targets">{visibleTargets.map((target) => <li key={target.index} data-number={target.index + 1}><strong className="agent-approval-target-title">{target.title}</strong>
        {target.rows.length > 0 && <dl className="agent-approval-diff">{target.rows.map(({ label, before, after }) => <div key={label}>
          <dt>{label}</dt><dd>{before != null && <><span>{before}</span><span aria-label="changes to">{'\u2192'}</span></>}<strong>{after}</strong></dd>
        </div>)}</dl>}</li>)}</ol>
      {proposal.kind === 'zone' && (preview && preview !== 'unavailable' ? <ZoneSnapshot src={preview} label="Detection zone preview" /> : zonePoints && <p>No preview image: check the zone points carefully.</p>)}
      {warnings.length > 0 && <div className="agent-approval-warnings"><h3>Warnings</h3><ul>{warnings.map((note, index) => <li key={index}>{String(note)}</li>)}</ul></div>}
    </div>
    {!expired && <label className="agent-approval-check"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} /> {targets.length === 1 ? 'I have reviewed this change.' : 'I have reviewed all ' + targets.length + ' changes.'}</label>}
    {(localError || error) && <p className="agent-approval-error" role="alert">{localError || error}</p>}
    <div className="agent-approval-actions">{!expired && <><button type="button" onClick={() => submit('approve')} disabled={!reviewed || busy}>Approve</button><button type="button" onClick={() => submit('cancel')} disabled={busy}>Cancel change</button></>}{expired && <button type="button" onClick={continueChat} disabled={busy}>Continue chat</button>}<button type="button" onClick={() => onClose(proposal.actionId)} disabled={busy}>{expired ? 'Close' : 'Later'}</button>{onEndVoice && <button type="button" onClick={onEndVoice}>End voice mode</button>}</div>
  </section></div>, document.body);
}
