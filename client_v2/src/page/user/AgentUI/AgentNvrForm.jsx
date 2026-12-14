import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ChevronDown, Clock3, Eye, EyeOff, Loader2, Plus, Server, Trash2, X } from 'lucide-react';
import { addSelectedCameras, createDirectNvr, registerAndFetchCameras } from '@/helpers/configure';
import { getLocations } from '@/helpers/monitoring';
import { agentApi } from './agentApi';

const brands = {
  hikvision: 'Hikvision', cpplus: 'CP Plus', dahua: 'Dahua', tiandy: 'Tiandy',
  securus: 'Securus', honeywell: 'Honeywell', prama: 'Prama',
};
const input = 'h-[38px] w-full rounded-[9px] border border-[var(--bd)] bg-[var(--bg2)] px-3 text-[12.5px] text-[var(--tx)] placeholder:text-[var(--tx3)] focus-visible:outline-2 focus-visible:outline-[var(--blue)]';
const formButton = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-[12.5px] font-semibold shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-50';
const button = formButton + ' border-[var(--bd)] bg-[var(--bg1solid)] text-[var(--tx)] hover:bg-[var(--bg2)]';
const primary = formButton + ' border-indigo-600 bg-indigo-600 text-white enabled:hover:bg-indigo-700';
const fieldLabel = 'text-[11px] text-[var(--tx2)]';
const streamPlaceholder = 'rtsp://username:password@host:554/path';
const streamInput = 'h-9 min-w-0 w-full rounded-lg border border-[var(--bd)] bg-[var(--bg1)] px-2.5 text-xs placeholder:text-[var(--tx3)] focus-visible:outline-2 focus-visible:outline-[var(--blue)]';
const streamAction = 'rounded-[7px] border px-2 py-1.5 text-[11.5px] disabled:opacity-50';
const sampleStreams = [
  { name: 'Camera 1', rtspUrl: 'rtsp://username:password@192.0.2.10:554/stream1' },
  { name: 'Camera 2', rtspUrl: 'rtsp://username:password@192.0.2.11:554/stream1' },
];

function Field({ label, type = 'text', required = true, mono, passwordToggle, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return <div className="grid gap-[6px]">
    <label htmlFor={id} className={fieldLabel}>{label}{required && <span className="text-red-500"> *</span>}</label>
    <div className="relative">
      <input id={id} className={`${input} ${mono ? '[font-family:var(--mono)]' : ''} ${passwordToggle ? 'pr-10' : ''}`}
        required={required} type={visible ? 'text' : type} {...props} />
      {passwordToggle && <button type="button" onClick={() => setVisible((current) => !current)}
        className="absolute right-0 top-0 grid size-[38px] place-items-center text-[var(--tx3)]"
        aria-label={visible ? 'Hide password' : 'Show password'}>
        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>}
    </div>
  </div>;
}

function LocationField({ locations }) {
  const id = useId();
  const field = useRef(null);
  const popup = useRef(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [anchor, setAnchor] = useState(null);
  const query = value.trim();
  const matches = locations.filter((name) => name.toLowerCase().includes(query.toLowerCase()));
  const options = query && !matches.some((name) => name.toLowerCase() === query.toLowerCase())
    ? [...matches.map((name) => ({ name })), { name: query, isNew: true }]
    : matches.map((name) => ({ name }));

  useEffect(() => {
    if (open && active >= 0) popup.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useLayoutEffect(() => {
    if (!open) return;
    const element = field.current;
    const dialog = element.closest('dialog');
    const update = () => {
      const rect = element.getBoundingClientRect();
      const bounds = dialog.getBoundingClientRect();
      const above = rect.top - bounds.top - 8;
      const below = bounds.bottom - rect.bottom - 8;
      const upward = below < 200 && above > below;
      const maxHeight = Math.min(200, Math.floor(upward ? above : below));
      const left = Math.max(rect.left, bounds.left + 8);
      const width = Math.min(rect.right, bounds.right - 8) - left;
      setAnchor(maxHeight > 0 && width > 0 ? {
        dialog, left, width, maxHeight,
        ...(upward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      } : null);
    };
    update();
    window.addEventListener('resize', update);
    dialog.addEventListener('scroll', update, true);
    const observer = new ResizeObserver(update);
    observer.observe(dialog);
    return () => {
      window.removeEventListener('resize', update);
      dialog.removeEventListener('scroll', update, true);
      observer.disconnect();
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (name) => {
    field.current.focus();
    setValue(name);
    close();
  };

  return <div className="relative min-w-0" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }}>
    <label htmlFor={id} className={`mb-[6px] block ${fieldLabel}`}>Location <span className="text-red-500">*</span></label>
    <div className="relative">
      <input ref={field} id={id} name="location" required maxLength={150} autoComplete="off"
        placeholder="Search or create a location..." className={`${input} pr-9`}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-options`}
        aria-activedescendant={open && options[active] ? `${id}-option-${active}` : undefined}
        value={value} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(event) => { setValue(event.target.value); setActive(-1); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            if (options.length) setActive((index) => event.key === 'ArrowDown'
              ? Math.min(index + 1, options.length - 1)
              : index < 0 ? options.length - 1 : Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            const option = options[active] || (options.length === 1 ? options[0] : null);
            if (option) choose(option.name);
            else close();
          }
        }} />
      <button type="button" tabIndex={-1} aria-label={open ? 'Hide location options' : 'Show location options'}
        className="absolute inset-y-0 right-0 grid w-9 place-items-center text-[var(--tx3)]"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => { if (open) close(); else { field.current.focus(); setOpen(true); } }}>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
    </div>
    {open && anchor && createPortal(
    <div className="fixed z-20 rounded-[9px] border border-[var(--bd)] bg-[var(--bg1solid)] text-[12.5px] shadow-lg"
      style={{ left: anchor.left, top: anchor.top, bottom: anchor.bottom, width: anchor.width }}>
      <ul ref={popup} id={`${id}-options`} role="listbox" aria-label="Locations" className="overflow-y-auto overscroll-contain p-1" style={{ maxHeight: anchor.maxHeight }}>
        {options.map(({ name, isNew }, index) => <li key={name} id={`${id}-option-${index}`}
          role="option" aria-selected={index === active}
          className={`cursor-pointer break-words rounded-md px-3 py-2 hover:bg-[var(--bg2)] ${index === active ? 'bg-[var(--bg2)]' : ''}`}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(name)}>
          {isNew ? `Use “${name}” as a new location` : name}
        </li>)}
      </ul>
      {options.length === 0 && <p className="px-3 pb-2 text-[var(--tx3)]">Type a location name</p>}
    </div>, anchor.dialog)}
  </div>;
}

function Step({ number, label, reached, current }) {
  return <div className="flex items-center gap-2.5 whitespace-nowrap" aria-current={current ? 'step' : undefined}>
    <span className={`grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold ${reached
      ? 'border-[var(--blue)] bg-[var(--blue)] text-white'
      : 'border-[var(--bd)] bg-[var(--bg2)] text-[var(--tx3)]'}`}>{number}</span>
    <span className={`text-xs font-semibold ${reached ? 'text-[var(--tx)]' : 'text-[var(--tx2)]'}`}>{label}</span>
  </div>;
}

export default function AgentNvrForm({ initialMode, withheld, prefill, onClose, onDismiss, onChanged, actionId }) {
  const dialog = useRef(null);
  const pending = useRef(false);
  const nextRowId = useRef(1);
  const importInput = useRef(null);
  const titleId = useId();
  const [locations, setLocations] = useState([]);
  const [direct, setDirect] = useState(initialMode === 'direct');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [nvr, setNvr] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [outcome, setOutcome] = useState('');
  const [rows, setRows] = useState([{ id: 0, name: 'Camera 1', rtspUrl: '' }]);
  const [importing, setImporting] = useState(false);
  const applyView = (next) => {
    setView(next);
    if (next.step === 'connected') {
      setNvr({ name: next.nvr.nvrName, cameras: next.cameras || [] });
      setSelected(new Set((next.cameras || []).filter((camera) => !next.nvr.isNew && camera.isAdded).map((camera) => String(camera.channelId))));
    }
  };
  useEffect(() => {
    if (!actionId) return;
    let active = true;
    agentApi.nvrForm(actionId).then((next) => {
      if (!active) return;
      setNow(Date.now());
      applyView(next);
      setDirect(!next.modes?.includes('discover') && next.modes?.includes('direct'));
    }).catch((failure) => { if (active) setError(failure?.response?.data?.message || 'Could not load the recorder form.'); });
    return () => { active = false; };
  }, [actionId]);
  const expiry = Date.parse(view?.expiresAt);
  const remaining = Number.isFinite(expiry) ? Math.max(0, Math.ceil((expiry - now) / 1000)) : null;
  const expired = view?.status === 'expired' || remaining === 0;
  useEffect(() => {
    if (!Number.isFinite(expiry) || expired) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiry, expired]);
  const unavailable = Boolean(actionId && (expired || !view || view.status !== 'open' || !view.modes?.includes(direct ? 'direct' : 'discover')
    || view.allotment?.licensed === false || view.allotment?.remaining === 0));
  const finish = async () => {
    if (pending.current) return;
    if (!actionId) return onClose();
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onClose(view?.step === 'done');
    } catch (failure) {
      setError(failure?.message || 'Could not close the recorder form. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const dismiss = () => {
    if (pending.current) return;
    if (expired || view?.step === 'done' || !onDismiss) return finish();
    onDismiss();
  };

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    let active = true;
    getLocations(0, 200).then((items) => {
      if (active) setLocations([...new Set(items.map((item) => item.locationName || item.name).filter(Boolean))]);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const importStreams = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImporting(true);
    setError('');
    try {
      const { read, utils } = await import('xlsx');
      const workbook = read(await file.arrayBuffer(), { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const records = utils.sheet_to_json(sheet);
      const imported = records.map((record, index) => {
        const values = Object.fromEntries(Object.entries(record).map(([key, value]) => [key.trim().toLowerCase(), value]));
        return {
          name: String(values.name || values['camera name'] || `Camera ${index + 1}`).trim(),
          rtspUrl: String(values.rtspurl || values['rtsp url'] || values.url || '').trim(),
        };
      }).filter((row) => /^rtsps?:\/\//i.test(row.rtspUrl));
      const existing = rows.filter((row) => row.rtspUrl.trim());
      if (!imported.length) setError('No valid RTSP URLs found. Use the name and rtspUrl columns.');
      else if (existing.length + imported.length > 128) setError('The form supports up to 128 RTSP cameras.');
      else setRows([...existing, ...imported.map((row) => ({ ...row, id: nextRowId.current++ }))]);
    } catch {
      setError('Could not read the CSV/XLSX file.');
    } finally {
      setImporting(false);
    }
  };

  const downloadSample = async (bookType) => {
    try {
      const { utils, writeFile } = await import('xlsx');
      const workbook = utils.book_new();
      utils.book_append_sheet(workbook, utils.json_to_sheet(sampleStreams), 'RTSP URLs');
      writeFile(workbook, `rtsp-urls-sample.${bookType}`, { bookType });
    } catch {
      setError('Could not download the sample file.');
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (pending.current || importing || outcome || unavailable) return;
    const form = new FormData(event.currentTarget);
    const read = (key) => String(form.get(key) ?? '').trim();
    const details = { nvrName: read('nvrName'), brand: read('brand'), location: read('location') };
    const port = Number(read('port'));
    const rtspPort = Number(read('rtspPort'));
    const streams = direct && !nvr ? rows.map(({ name, rtspUrl }) => ({ name: name.trim(), rtspUrl: rtspUrl.trim() })) : [];
    if (!nvr && (!details.nvrName || !details.location || (direct && !streams.length)
      || streams.some((stream) => !stream.name || stream.name.length > 100 || !stream.rtspUrl)
      || (!direct && (!read('ip') || !read('username'))))) {
      setError('Complete all required fields.');
      return;
    }
    if (streams.some((stream) => !/^rtsps?:\/\//i.test(stream.rtspUrl))) {
      setError('Enter an RTSP or RTSPS URL for each camera.');
      return;
    }
    if (!nvr && !direct && [port, rtspPort].some((value) => !Number.isInteger(value) || value < 1 || value > 65535)) {
      setError('Enter HTTP and RTSP ports between 1 and 65535.');
      return;
    }
    if (!confirming) {
      setError('');
      setConfirming(true);
      return;
    }
    setConfirming(false);
    pending.current = true;
    setBusy(true);
    setError('');
    const fallback = nvr ? 'Could not save the camera selection.' : direct ? 'Could not add the RTSP cameras.' : 'Could not connect to the recorder.';
    try {
      if (actionId) {
        const step = nvr ? 'cameras' : direct ? 'direct' : 'connect';
        const payload = nvr ? { cameraIds: [...selected] } : direct ? { ...details, cameras: streams }
          : { ...details, ip: read('ip'), port, rtspPort, username: read('username'), password: form.get('password') };
        const next = await agentApi.nvrStep(actionId, step, payload);
        applyView(next);
        if (next.step === 'done') {
          onChanged();
          await onClose(true);
        }
        return;
      }
      const result = nvr
        ? await addSelectedCameras({ nvrId: nvr.id, cameraIds: selected.size ? [...selected] : ['__none__'] })
        : direct
          ? await createDirectNvr({ ...details, cameras: streams })
          : await registerAndFetchCameras({
            ...details, ip: read('ip'), port, rtspPort,
            username: read('username'), password: form.get('password'),
          });
      const body = result.data?.body;
      if (body?.status !== 'success') {
        setError(body?.message || fallback);
        return;
      }
      if (!nvr && !direct) {
        const cameras = body.data?.cameras || [];
        setNvr({ id: body.data.nvr._id, name: details.nvrName, cameras });
        setSelected(new Set(cameras.filter((camera) => camera.isAdded).map((camera) => String(camera.channelId))));
      } else {
        const count = nvr ? selected.size : streams.length;
        setOutcome(nvr ? `Camera selection saved. ${count} enabled.` : `${count} ${count === 1 ? 'camera' : 'cameras'} added.`);
      }
      onChanged();
    } catch (failure) {
      setError(failure?.response?.data?.message || failure?.response?.data?.body?.message || fallback);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) dismiss();
    }} onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }} className="fixed inset-0 m-auto max-h-none w-[calc(100%_-_24px)] max-w-[600px] overflow-hidden rounded-2xl border border-[var(--bd2)] bg-[var(--bg1solid)] p-0 text-[var(--tx)] shadow-[0_30px_80px_rgba(0,0,0,.55)] backdrop:bg-[rgba(6,8,13,.62)] backdrop:backdrop-blur-[4px]">
      <form onSubmit={submit} className="flex max-h-[92dvh] flex-col text-[12.5px] sm:max-h-[90dvh]">
        <header className="flex shrink-0 items-center gap-3 border-b border-[var(--bd)] px-5 py-[18px]">
          <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-[var(--bg2)] text-[var(--blue)]"><Server size={16} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold [font-family:var(--disp)]">{direct ? 'Add Direct RTSP' : 'Add Network Recorder'}</h2>
            <p className="mt-px text-[11.5px] text-[var(--tx3)]">{direct ? 'Add streams without contacting the physical NVR' : 'Connect an NVR and onboard its cameras'}</p>
          </div>
          {(expired || remaining !== null) && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
            <Clock3 size={13} aria-hidden="true" />
            {expired ? 'Expired' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} left`}
          </span>}
          <button type="button" className={button + ' size-9 shrink-0 !p-0'} aria-label="Close NVR form" disabled={busy} onClick={dismiss}><X size={16} /></button>
        </header>
        {!direct && <div className="flex shrink-0 items-center gap-2.5 px-5 pb-1.5 pt-4" aria-label="NVR setup progress">
          <Step number={1} label="Connection" reached current={!nvr} />
          <span className="h-px flex-1 bg-[var(--bd)]" />
          <Step number={2} label="Select Cameras" reached={Boolean(nvr)} current={Boolean(nvr)} />
        </div>}
        <fieldset inert={confirming} disabled={expired || busy || importing || Boolean(outcome)} className="min-h-0 min-w-0 space-y-[13px] overflow-y-auto px-4 pb-5 pt-3.5 sm:px-5">
          {outcome ? <p role="status">{outcome}</p> : nvr ? <>
            <p><strong>{nvr.name}</strong> is registered. Choose which cameras to enable.</p>
            {nvr.cameras.length ? <div className="max-h-64 overflow-auto rounded-lg border border-[var(--bd)] bg-[var(--bg2)]">
              {nvr.cameras.map((camera) => {
                const id = String(camera.channelId);
                return <label key={id} className="flex items-center gap-3 border-b border-[var(--bd)] px-3 py-2 last:border-b-0">
                  <input type="checkbox" checked={selected.has(id)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((current) => {
                      const next = new Set(current);
                      if (checked) next.add(id);
                      else next.delete(id);
                      return next;
                    });
                  }} />
                  <span className="flex-1">{camera.name || `Camera ${id}`}</span>
                  <span className="text-xs text-[var(--tx3)]">Channel {id}</span>
                </label>;
              })}
            </div> : <p>No cameras were discovered.</p>}
          </> : <>
            {withheld && <p role="status" className="rounded-[9px] border border-[var(--bd)] bg-[var(--bg2)] px-3 py-2 text-[var(--tx2)]">
              {prefill ? 'Review the connection details read from the image before submitting.' : 'Your connection details were withheld from chat. Enter them here to set up the recorder.'}
            </p>}
            <div className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--bd)] bg-[var(--bg2)] px-3 py-[11px]">
              <div>
                <p className="font-semibold">Direct RTSP URLs</p>
                <p className="mt-0.5 text-[11px] text-[var(--tx3)]">Skip NVR discovery and register streams manually</p>
              </div>
              <button type="button" role="switch" aria-label="Use direct RTSP URLs" aria-checked={direct} disabled={Boolean(actionId && view?.modes?.length !== 2)} onClick={() => {
                setDirect((current) => !current);
                setError('');
              }} className={`h-[22px] w-[38px] shrink-0 rounded-full p-0.5 ${direct ? 'bg-[var(--blue)]' : 'bg-[var(--bd2)]'}`}>
                <span className={`block size-[18px] rounded-full bg-white transition-transform ${direct ? 'translate-x-4' : ''}`} />
              </button>
            </div>
            <label className={`grid gap-[6px] ${fieldLabel}`}>
              <span>NVR Brand <span className="text-red-500">*</span></span>
              <span className="relative">
                <select className={`${input} appearance-none pr-8`} name="brand" required defaultValue="hikvision">
                  {(view?.brands || Object.keys(brands)).map((value) => <option key={value} value={value}>{brands[value] || value}</option>)}
                </select>
                <ChevronDown size={13} className="pointer-events-none absolute right-3 top-3.5 text-[var(--tx3)]" aria-hidden="true" />
              </span>
            </label>
            <div className="grid gap-x-3.5 gap-y-[13px] sm:grid-cols-2">
              <Field label="NVR Name" name="nvrName" maxLength={50} placeholder="e.g. HQ Core Recorder" />
              <LocationField locations={locations} />
            </div>
            {direct ? <section aria-label="Camera RTSP URLs" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5">
                <span className={fieldLabel}>Camera RTSP URLs <span className="text-red-500">*</span></span>
                <div className="flex flex-wrap items-stretch gap-[7px]">
                  <button type="button" className={`${streamAction} border-[var(--blue)] font-semibold text-[var(--blue)]`} onClick={() => importInput.current.click()}>{importing ? 'Importing…' : 'Import CSV/XLSX'}</button>
                  <input hidden ref={importInput} type="file" accept=".csv,.xlsx,.xls" onChange={importStreams} />
                  {['csv', 'xlsx'].map((type) => <button key={type} type="button" className={`${streamAction} border-[var(--bd)] text-[var(--tx2)]`} onClick={() => downloadSample(type)}>Sample {type.toUpperCase()}</button>)}
                  <button type="button" className={`${streamAction} border-red-400/50 text-[var(--crit)]`} disabled={!rows.length} onClick={() => { setRows([]); setError(''); }}>Clear all</button>
                  <button type="button" className={`${streamAction} inline-flex items-center gap-1 border-[var(--blue)] font-semibold text-[var(--blue)]`} disabled={rows.length >= 128} onClick={() => {
                    const id = nextRowId.current++;
                    setRows((current) => [...current, { id, name: `Camera ${current.length + 1}`, rtspUrl: '' }]);
                  }}><Plus size={12} aria-hidden="true" /> Add more</button>
                </div>
              </div>
              {rows.map((row, index) => <div key={row.id} className={`grid items-center gap-2 rounded-[9px] border border-[var(--bd)] bg-[var(--bg2)] p-2.5 ${rows.length > 1 ? 'sm:grid-cols-[160px_minmax(0,1fr)_auto]' : 'sm:grid-cols-[160px_minmax(0,1fr)]'}`}>
                <input className={streamInput} required maxLength={100} aria-label={`Camera ${index + 1} name`} placeholder={`Camera ${index + 1}`}
                  value={row.name} onChange={(event) => {
                    const name = event.target.value;
                    setRows((current) => current.map((item) => item.id === row.id ? { ...item, name } : item));
                  }} />
                <input className={`${streamInput} text-[11.5px] [font-family:var(--mono)]`} type="password" required autoComplete="new-password"
                  aria-label={`Camera ${index + 1} RTSP URL`} placeholder={streamPlaceholder} value={row.rtspUrl} onChange={(event) => {
                    const rtspUrl = event.target.value;
                    setRows((current) => current.map((item) => item.id === row.id ? { ...item, rtspUrl } : item));
                  }} />
                {rows.length > 1 && <button type="button" aria-label={`Remove camera ${index + 1}`} className="grid size-[34px] place-items-center rounded-[7px] border border-red-400/50 bg-red-500/10 text-[var(--crit)]"
                  onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}><Trash2 size={13} /></button>}
              </div>)}
            </section> : <div className="grid gap-x-3.5 gap-y-[13px] sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Public IP Address" name="ip" autoComplete="off" mono placeholder="e.g. 203.0.113.24 (no http:// or port)" defaultValue={prefill?.ip ?? prefill?.address ?? prefill?.host} /></div>
              <Field label="Username" name="username" autoComplete="off" placeholder="admin" defaultValue={prefill?.username} />
              <Field label="Password" name="password" type="password" autoComplete="new-password" passwordToggle placeholder="password" defaultValue={prefill?.password} />
              <Field label="RTSP Port" name="rtspPort" type="text" inputMode="numeric" pattern="[0-9]{1,5}" mono placeholder="554" defaultValue={prefill?.rtspPort ?? prefill?.rtsp_port ?? '554'} />
              <Field label="HTTP Port" name="port" type="text" inputMode="numeric" pattern="[0-9]{1,5}" mono placeholder="80" defaultValue={prefill?.port ?? '80'} />
            </div>}
          </>}
          {error && <p role="alert" className="text-red-600 dark:text-red-400">{error}</p>}
        </fieldset>
        {confirming && !expired && <div role="status" className="border-t border-[var(--bd)] bg-[var(--bg2)] px-5 py-3">
          {nvr ? `Confirm the selection of ${selected.size} cameras.` : direct ? `Confirm adding ${rows.length} RTSP streams.` : 'Confirm connecting to this recorder with the details above.'}
        </div>}
        {expired && <p role="status" className="border-t border-[var(--bd)] px-5 py-2 text-sm">This NVR setup form timed out. Close it to continue in this chat or ask to add an NVR again.</p>}
        <footer className="flex shrink-0 flex-wrap justify-between gap-2 border-t border-[var(--bd)] bg-[var(--bg2)] px-5 py-[15px]">
          <button type="button" className={button} disabled={busy} onClick={confirming && !expired ? () => setConfirming(false) : finish}>
            {confirming && !expired ? <><ArrowLeft size={14} aria-hidden="true" />Back</> : outcome || expired ? 'Close' : 'Cancel form'}
          </button>
          {!expired && !outcome && (!nvr || nvr.cameras.length > 0) && <button type="submit" className={primary}
            disabled={busy || importing || unavailable || (direct && rows.length === 0) || (nvr && selected.size === 0 && !nvr.cameras.some((camera) => camera.isAdded))}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ArrowRight size={14} aria-hidden="true" />}
            {confirming ? (nvr || direct ? 'Confirm and add' : 'Confirm and connect') :
              busy ? 'Working…' : nvr || direct ? 'Review cameras' : 'Review connection'}
          </button>}
        </footer>
      </form>
    </dialog>
  );
}
