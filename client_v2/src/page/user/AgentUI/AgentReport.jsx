import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import AgentMarkdown, { normalizeRecordWraps } from './AgentMarkdown';
import ActionResult from './ActionResult';
import { isLabeledIdentifier } from './isLabeledIdentifier';
import { resolveAgentExportMeta } from './AgentExport';

const actionIdPattern = /\bAction(?:\s+ID)?\s*[:#]?\s*(?:[0-9a-f]{8}-[0-9a-f-]{27,36}|[0-9a-f]{24})\b/gi;
const rawIdPattern = /\b(?:[0-9a-f]{8}-[0-9a-f-]{27,36}|[0-9a-f]{24})\b/gi;
const identifierListPattern = /\b(?:channel|camera|nvr|record|device)s?\s+ids?\b/i;
function readableId(id, text, offset) {
  const lineStart = text.lastIndexOf('\n', offset) + 1;
  const lineEnd = text.indexOf('\n', offset);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  if (/\bSource\s*:/i.test(line)) return id;
  if (/\bnvrs?\b/i.test(line)) return 'NVR ID: ' + id;
  if (/\bcameras?\b/i.test(line)) return 'Camera ID: ' + id;
  return 'Record ID: ' + id;
}
function identifierLine(text, offset) {
  const lineStart = text.lastIndexOf('\n', offset) + 1;
  const lineEnd = text.indexOf('\n', offset);
  return text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
}
function isIdentifierListRow(text, offset) {
  return identifierListPattern.test(text)
    && /^\s*(?:[-*+]|\d+\.)\s+[^:\n]+:\s*(?:\x60)?[0-9a-f]{24}(?:\x60)?\s*$/i.test(identifierLine(text, offset));
}
function readableAnswer(answer, actionResult, entityNames) {
  const operation = String(actionResult?.operation || '');
  const subject = operation.includes('location') ? 'Location' : operation.includes('camera') ? 'Camera' : operation.includes('zone') ? 'Detection zone' : 'Change';
  const target = (actionResult?.normalized_target_results || actionResult?.targets || [])[0];
  const name = target?.label || target?.locationName || target?.cameraName || target?.name;
  const label = name ? `${subject} ${name}` : `${subject} change`;
  return normalizeRecordWraps(answer).replace(actionIdPattern, label)
    .replace(rawIdPattern, (id, offset, text) => {
      if (isLabeledIdentifier(text, offset)) return id;
      const line = identifierLine(text, offset);
      if (isIdentifierListRow(text, offset)) return id;
      const name = entityNames.get(id.toLowerCase());
      return /\b(?:channel|camera|nvr)s?\s+id\b/i.test(line)
        ? id
        : name || readableId(id, text, offset);
    });
}
export default function AgentReport({ report, actionResult, entityNames = new Map(), theme, exportUi }) {
  const answerRef = useRef(null);
  const [copyState, setCopyState] = useState('Copy');
  const copy = async () => {
    const element = answerRef.current;
    if (!element) return;
    const clean = element.cloneNode(true);
    clean.querySelectorAll('button, .agent-md-codebar').forEach((node) => node.remove());
    clean.style.cssText = 'position:fixed;left:-10000px;top:0;opacity:0;pointer-events:none';
    document.body.appendChild(clean);
    const plain = clean.innerText.trim();
    clean.remove();
    try {
      if (!navigator.clipboard?.write || !window.ClipboardItem) throw new Error('Plain copy only');
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([plain], { type: 'text/plain' }),
        'text/html': new Blob([clean.innerHTML], { type: 'text/html' }),
      })]);
      setCopyState('Copied');
    } catch {
      try { await navigator.clipboard.writeText(plain); setCopyState('Copied'); }
      catch { setCopyState('Copy failed'); }
    }
    window.setTimeout(() => setCopyState('Copy'), 1800);
  };
  // Agent responses may provide the resolved period as `time_range`, an ISO
  // `time_window`, or only in the human-readable answer. Keep all three paths
  // on the local exporter so we do not fall back to an older static file whose
  // rows have no NVR/camera join.
  const answerRange = String(report.answer || '').match(/(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\s*(?:[\u2013\u2014-]|to|â€“)\s*(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i);
  const windowRange = String(report.time_window || report.timeWindow || '').match(/(\d{4}-\d{2}-\d{2})\s*(?:to|[\u2013\u2014-]|â€“)\s*(\d{4}-\d{2}-\d{2})/i);
  const exportMeta = resolveAgentExportMeta({
    resource: exportUi?.resource,
    title: exportUi?.title,
    text: report.answer,
  });
  const exportContext = exportMeta && report.time_range ? {
    startDate: report.time_range.start || report.time_range[0],
    endDate: report.time_range.end || report.time_range[1],
    timezone: report.time_range.timezone || exportUi?.timezone || 'Asia/Kolkata',
    resource: exportMeta.resource,
    incidentType: exportMeta.incidentType,
    title: exportMeta.title,
    filters: exportUi?.filters,
  } : exportMeta && windowRange ? {
    startDate: windowRange[1],
    endDate: windowRange[2],
    timezone: report.timezone || exportUi?.timezone || 'Asia/Kolkata',
    resource: exportMeta.resource,
    incidentType: exportMeta.incidentType,
    title: exportMeta.title,
    filters: exportUi?.filters,
  } : exportMeta && answerRange ? {
    startDate: new Date(answerRange[1]).toISOString(),
    endDate: new Date(answerRange[2]).toISOString(),
    timezone: exportUi?.timezone || 'Asia/Kolkata',
    resource: exportMeta.resource,
    incidentType: exportMeta.incidentType,
    title: exportMeta.title,
    filters: exportUi?.filters,
  } : null;
  if (exportContext) exportContext.reportCacheKey = report;
  return <div className="agent-report">
    <div className="agent-report-answer-card"><div ref={answerRef}><AgentMarkdown text={readableAnswer(report.answer, actionResult, entityNames)} theme={theme} exportContext={exportContext} /></div>
    {report.clarification && <div className="agent-report-callout"><strong>Need a little more detail</strong><p>{report.clarification}</p></div>}
    </div>
    <button type="button" className={`agent-report-copy${copyState === 'Copied' ? ' copied' : ''}`} onClick={copy} aria-label="Copy response" title="Copy response">{copyState === 'Copied' ? <Check size={14} /> : <Copy size={14} />}{copyState}</button>
    {actionResult && <ActionResult action={actionResult} outcomes={report.action_results || []} entityNames={entityNames} />}
  </div>;
}
