import { saveBlob } from './downloadUtils.js';

const formatDate = (value, timezone) => {
  if (value == null) return '';
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  if (!Number.isFinite(date.getTime())) return '';
  const options = { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone };
  try { return new Intl.DateTimeFormat('en-GB', options).format(date); }
  catch { return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(date); }
};

function transcript(chat) {
  const title = String(chat.title || chat.runs?.[0]?.message || 'Conversation').trim();
  const timezone = chat.timezone || 'Asia/Kolkata';
  const messages = (chat.runs || []).flatMap((run) => {
    const timestamp = formatDate(run.created_at ?? run.createdAt, timezone);
    const result = run.result;
    const answer = run.status === 'cancelled' ? 'Request stopped.'
      : result?.report?.answer || result?.message || (run.status === 'failed' ? 'Could not complete this request.' : '');
    return [
      { role: 'You', timestamp, text: run.message },
      { role: 'Assistant', timestamp: formatDate(run.completed_at ?? run.completedAt, timezone), text: answer },
    ].filter(({ text }) => typeof text === 'string' && text.trim());
  });
  return { title: title || 'Conversation', timezone, messages };
}

function pdfText(text) {
  return text.replaceAll('\u2192', ' -> ').replaceAll('\u00a0', ' ');
}

async function conversationPdf({ title, timezone, messages }) {
  const { jsPDF: JsPDF } = await import('jspdf');
  const doc = new JsPDF({ unit: 'pt', format: 'a4' });
  const { width, height } = doc.internal.pageSize;
  const left = 45;
  const contentWidth = width - left * 2;
  const bottom = height - 52;
  let y;

  const pageHeader = (first) => {
    doc.setFillColor(72, 43, 128);
    doc.rect(0, 0, width, first ? 124 : 48, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('VideoraAI  /  Conversation transcript', left, 29);
    if (first) {
      doc.setFontSize(20);
      const titleLines = doc.splitTextToSize(pdfText(title), contentWidth);
      const visible = titleLines.slice(0, 2);
      if (titleLines.length > 2) visible[1] = visible[1].slice(0, -3) + '...';
      doc.text(visible, left, 58, { lineHeightFactor: 1.12 });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(messages.length + ' ' + (messages.length === 1 ? 'message' : 'messages') + '  |  ' + timezone, left, 109);
    }
    y = first ? 146 : 68;
  };

  const ensureSpace = (points) => {
    if (y + points <= bottom) return;
    doc.addPage();
    pageHeader(false);
  };

  const messageLabel = (message, continued = false) => {
    doc.setFillColor(...(message.role === 'You' ? [241, 233, 252] : [234, 245, 246]));
    doc.roundedRect(left, y, contentWidth, 26, 5, 5, 'F');
    doc.setTextColor(...(message.role === 'You' ? [79, 44, 133] : [25, 86, 94]));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(message.role + (continued ? ' (continued)' : ''), left + 10, y + 17);
    if (message.timestamp && !continued) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(message.timestamp, width - left - 10, y + 17, { align: 'right' });
    }
    y += 43;
  };

  pageHeader(true);
  if (!messages.length) {
    doc.setTextColor(65, 60, 78);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text('There are no messages in this conversation yet.', left, y);
  }
  for (const message of messages) {
    ensureSpace(65);
    messageLabel(message);
    for (const raw of message.text.trim().split(/\r?\n/)) {
      if (!raw.trim()) { y += 7; continue; }
      const heading = /^(?:#{1,6}\s+|\*\*[^*]+\*\*\s*$)/.test(raw);
      const bullet = /^\s*[-*+]\s+/.test(raw);
      const line = pdfText(raw.trim().replace(/^#{1,6}\s+|^[-*+]\s+/g, '')
        .replace(/\[([^\]]+)\]\([^\n)]+\)/g, '$1')
        .replace(/\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g, (_, bold, code) => bold || code));
      const x = left + (bullet ? 19 : 10);
      const setBodyStyle = () => {
        doc.setFont('helvetica', heading ? 'bold' : 'normal');
        doc.setFontSize(10.5);
        doc.setTextColor(39, 34, 52);
      };
      setBodyStyle();
      const lines = doc.splitTextToSize(line, width - left - x - 10);
      lines.forEach((part, index) => {
        if (y + 15 > bottom) { ensureSpace(15); messageLabel(message, true); setBodyStyle(); }
        if (bullet && index === 0) doc.text('\u2022', x - 9, y);
        doc.text(part, x, y);
        y += 15;
      });
    }
    y += 12;
  }

  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    doc.setDrawColor(225, 218, 236);
    doc.line(left, height - 38, width - left, height - 38);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 91, 118);
    doc.text('VideoraAI', left, height - 23);
    doc.text(page + ' / ' + total, width - left, height - 23, { align: 'right' });
  }
  doc.setProperties({ title: pdfText(title), subject: 'Conversation transcript' });
  return doc.output('blob');
}

export async function downloadConversationPdf(chat) {
  const data = transcript(chat);
  const blob = await conversationPdf(data);
  const name = data.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 72).replace(/[. ]+$/, '');
  saveBlob(blob, (name || 'Conversation') + '.pdf');
}
