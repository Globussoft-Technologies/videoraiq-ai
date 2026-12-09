import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import AgentMarkdown, { normalizeRecordWraps } from './AgentMarkdown';
import ActionResult from './ActionResult';
import { isCombinedIncidentReport } from './AgentExport';
import { isLabeledIdentifier } from './isLabeledIdentifier';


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
  const windowRange = String(report.time_window || report.timeWindow || '').match(/(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/);
  const range = exportUi?.dateRange?.resolved || exportUi?.dateRange || report.time_range;
  const startDate = range?.startDate || range?.start || range?.[0] || windowRange?.[1];
  const endDate = range?.endDate || range?.end || range?.[1] || windowRange?.[2];
  const combined = isCombinedIncidentReport(exportUi?.resource || exportUi?.title);
  const exportContext = combined && startDate && endDate ? {
    startDate, endDate, filters: exportUi.filters,
    timezone: range?.timezone || exportUi?.timezone || report.timezone || 'Asia/Kolkata',
  } : null;
  return <div className="agent-report">
    <div className="agent-report-answer-card"><div ref={answerRef}><AgentMarkdown text={readableAnswer(report.answer, actionResult, entityNames)} theme={theme} exportContext={exportContext} /></div>
    {report.clarification && <div className="agent-report-callout"><strong>Need a little more detail</strong><p>{report.clarification}</p></div>}
    </div>
    <button type="button" className={`agent-report-copy${copyState === 'Copied' ? ' copied' : ''}`} onClick={copy} aria-label="Copy response" title="Copy response">{copyState === 'Copied' ? <Check size={14} /> : <Copy size={14} />}{copyState}</button>
    {actionResult && <ActionResult action={actionResult} outcomes={report.action_results || []} entityNames={entityNames} />}
  </div>;
}
