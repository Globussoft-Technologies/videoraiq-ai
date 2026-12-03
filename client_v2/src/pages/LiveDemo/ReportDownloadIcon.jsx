import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import './reportDownloadIcon.css';

export function useReportDownloadStatus() {
  const [exporting, setExporting] = useState(null);
  const [completed, setCompleted] = useState(null);
  const timer = useRef(null);
  const startedAt = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const start = (format, selection) => {
    clearTimeout(timer.current);
    startedAt.current = Date.now();
    setCompleted(null);
    setExporting({ format, id: Array.isArray(selection) ? 'all' : selection.id });
  };
  const finish = (format, selection, success) => {
    if (!success) {
      setExporting(null);
      return;
    }
    const remaining = Math.max(0, 650 - (Date.now() - startedAt.current));
    timer.current = setTimeout(() => {
      setExporting(null);
      setCompleted({ format, id: Array.isArray(selection) ? 'all' : selection.id });
      timer.current = setTimeout(() => setCompleted(null), 1800);
    }, remaining);
  };
  const status = (format, id) => {
    if (exporting?.format === format && exporting.id === id) return 'downloading';
    if (completed?.format === format && completed.id === id) return 'complete';
    return 'idle';
  };

  return { exporting, start, finish, status };
}

export default function ReportDownloadIcon({ downloading = false, complete = false, className = 'h-4 w-4' }) {
  if (complete) return <Check aria-hidden="true" className={`${className} live-demo-download-check`} strokeWidth={2.5} />;

  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={`${className} shrink-0 ${downloading ? 'live-demo-download-active' : 'live-demo-download-idle'}`}>
      <path className="live-demo-download-arrow" d="M10 2v9m-3.5-3.5L10 11l3.5-3.5" />
      <path d="M3 14h14" />
    </svg>
  );
}
