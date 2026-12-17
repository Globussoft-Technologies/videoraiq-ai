import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, CameraOff, Check, ChevronRight, CircleAlert, CircleCheck, ImageIcon, Loader2, RefreshCw, ScanFace, Upload, X } from 'lucide-react';
import api, { unwrap } from '@/helpers/client';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';

const button = 'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-[var(--bd)] px-3 py-2 text-xs font-semibold disabled:cursor-wait disabled:opacity-60';

function LensOverlay({ scanning = false, animated = false }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <span className={`absolute inset-0 ${animated ? 'movement-lens-corners' : ''}`}>
        <span className="absolute top-3 left-3 size-6 rounded-tl-lg border-t-2 border-l-2 border-sky-400" />
        <span className="absolute top-3 right-3 size-6 rounded-tr-lg border-t-2 border-r-2 border-violet-400" />
        <span className="absolute bottom-3 left-3 size-6 rounded-bl-lg border-b-2 border-l-2 border-amber-400" />
        <span className="absolute right-3 bottom-3 size-6 rounded-br-lg border-r-2 border-b-2 border-emerald-400" />
      </span>
      {scanning && (
        <>
          <span className="absolute inset-0 bg-indigo-950/20" />
          <span className="absolute top-[11%] left-[28%] h-[55%] w-[46%] rounded-2xl border-2 border-emerald-300/70 bg-emerald-300/5 shadow-[0_0_18px_rgba(110,231,183,.25)] motion-safe:animate-[movement-lens-focus_450ms_ease-out_both]" />
          <span className="absolute inset-x-0 top-1/2 h-[160%] motion-safe:top-[85%] motion-safe:h-[300%] motion-safe:animate-bounce motion-safe:[animation-duration:1.8s]">
            <span className="absolute inset-x-0 bottom-full h-16 bg-linear-to-t from-violet-400/45 via-sky-400/15 to-transparent" />
            <span className="block h-0.5 bg-linear-to-r from-sky-400 via-fuchsia-400 to-emerald-400 shadow-[0_0_18px_3px_rgba(129,140,248,0.8)]" />
          </span>
          <span className="absolute inset-0 rounded-[inherit] ring-2 ring-inset ring-sky-300/70 motion-safe:animate-pulse" />
        </>
      )}
    </span>
  );
}

function MatchConfetti() {
  const layer = useRef(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const animations = Array.from(layer.current.children, (piece, index) => {
      const angle = (index / 60) * Math.PI * 2;
      const distance = 120 + Math.random() * 175;
      return piece.animate([
        { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance + 155}px) rotate(${180 + index * 19}deg)`, opacity: 0 },
      ], { duration: 1250 + Math.random() * 600, easing: 'cubic-bezier(.15,.65,.3,1)' });
    });
    return () => animations.forEach(animation => animation.cancel());
  }, []);
  const colors = ['bg-sky-500', 'bg-fuchsia-500', 'bg-amber-400', 'bg-emerald-500', 'bg-violet-500', 'bg-rose-500'];
  return (
    <span ref={layer} aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 motion-reduce:hidden">
      {Array.from({ length: 60 }, (_, index) => (
        <span key={index} className={`absolute top-1/2 left-1/2 h-3 w-2 rounded-sm opacity-0 ${colors[index % colors.length]}`} />
      ))}
    </span>
  );
}

function PhotoStep({ complete, active, failed, skipped, tone, children }) {
  return (
    <li className={`flex items-center gap-2 text-sm ${skipped ? 'text-[var(--tx3)]' : 'text-[var(--tx)]'}`}>
      <span aria-hidden="true" className={`grid size-[18px] shrink-0 place-items-center rounded-full ${failed ? 'bg-rose-600 text-white' : complete ? tone : 'border border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-950 dark:text-violet-200'}`}>
        {failed ? <X size={11} strokeWidth={3} /> : complete ? <Check size={11} strokeWidth={3} /> : active && <Loader2 size={11} className="motion-safe:animate-spin" />}
      </span>
      {children}
      <span className="sr-only">{failed ? ', unsuccessful' : skipped ? ', skipped' : complete ? ', complete' : active ? ', in progress' : ', waiting'}</span>
    </li>
  );
}

const errors = {
  400: 'The photo could not be read. Choose a JPEG or PNG.',
  413: 'Choose a photo under 8 MB.',
  503: 'Photo search is temporarily unavailable. Try again.',
};

const messages = {
  not_found: 'Match not found',
  no_person_in_image: 'No person found in this photo',
  choose_person: 'Select a person in the photo',
};

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function PersonIntelligenceSearch({ onMatch, match, matchedName, movementStatus, hasSightings, from, to, feedbackTarget }) {
  const [photo, setPhoto] = useState('');
  const [size, setSize] = useState(null);
  const [selectedBox, setSelectedBox] = useState(null);
  const [answer, setAnswer] = useState(null);
  const [pending, setPending] = useState(false);
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const [selectionPreviewOpen, setSelectionPreviewOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const request = useRef(null);
  const video = useRef(null);
  const fileInput = useRef(null);
  const previewTrigger = useRef(null);
  const searchTrigger = useRef(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draggingPhoto, setDraggingPhoto] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [draftPhoto, setDraftPhoto] = useState(null);
  const [cameraError, setCameraError] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);

  useEffect(() => {
    if (!scanning) return undefined;
    let closed = false;
    let stream;
    async function openCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (closed) stream.getTracks().forEach(track => track.stop());
        else if (video.current) video.current.srcObject = stream;
      } catch {
        if (!closed) setCameraError(true);
      }
    }
    void openCamera();
    return () => {
      closed = true;
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [scanning, cameraAttempt]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!draftPhoto?.file) return undefined;
    return () => URL.revokeObjectURL(draftPhoto.url);
  }, [draftPhoto]);

  const clear = () => {
    request.current?.abort();
    setPhotoPreviewOpen(false);
    setSelectionPreviewOpen(false);
    setScanning(false);
    setPending(false);
    setPhoto('');
    setSize(null);
    setSelectedBox(null);
    setAnswer(null);
    setProblem('');
    onMatch(null);
    searchTrigger.current?.focus();
  };

  const search = async (file, box) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    onMatch(null);
    setAnswer(null);
    setProblem('');
    setSelectedBox(box && size ? {
      left: box[0] / size.width,
      top: box[1] / size.height,
      width: (box[2] - box[0]) / size.width,
      height: (box[3] - box[1]) / size.height,
      aspect: size.width / size.height,
    } : null);
    if (file) {
      setPhoto(typeof file === 'string' ? file : '');
    }
    setPending(true);
    try {
      if (file?.size > 8 * 1024 * 1024) {
        setProblem(errors[413]);
        return;
      }
      if (from && to && from > to) {
        setProblem('The end date must be on or after the start date.');
        return;
      }
      const image = typeof file === 'string' ? file : file ? await readPhoto(file) : photo;
      if (controller.signal.aborted) return;
      if (file) {
        setSize(null);
        setPhoto(image);
      }
      const result = unwrap(await api.post('/person-intelligence/search', {
        image, from: from || undefined, to: to || undefined, box,
      }, { signal: controller.signal, timeout: 20000 }));
      if (controller.signal.aborted) return;
      setAnswer(result);
      if (['found', 'not_found', 'no_person_in_image'].includes(result.status)) onMatch(result);
    } catch (error) {
      if (!controller.signal.aborted) setProblem(errors[error.response?.status] || 'Could not search for this photo.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  };

  const submitPhoto = file => {
    if (!file) return;
    if (!/\.(?:jpe?g|png)$/i.test(file.name) && !['image/jpeg', 'image/png'].includes(file.type)) {
      setProblem(errors[400]);
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setProblem(errors[413]);
      return;
    }
    setScanning(false);
    setProblem('');
    setDraftPhoto({ file, url: URL.createObjectURL(file) });
  };

  const chooseFile = event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    submitPhoto(file);
  };

  const capture = () => {
    const frame = video.current;
    if (!cameraReady || !frame?.videoWidth || !frame.videoHeight) return;
    const scale = Math.min(1, 1920 / Math.max(frame.videoWidth, frame.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(frame.videoWidth * scale);
    canvas.height = Math.round(frame.videoHeight * scale);
    canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
    setDraftPhoto({ url: canvas.toDataURL('image/jpeg', 0.9) });
    setScanning(false);
  };
  const retryCamera = () => {
    setCameraReady(false);
    setCameraError(false);
    setCameraAttempt(current => current + 1);
  };

  const status = !pending && (problem || messages[answer?.status] || (match && (match.person.confidence === 'medium' ? 'Possible match' : 'Match found')));
  const choosePerson = answer?.status === 'choose_person';
  const movementReady = Boolean(match && movementStatus === 'ready');
  const movementLoading = Boolean(match && movementStatus === 'loading');
  const movementFailed = Boolean(match && (movementStatus === 'error' || movementStatus === 'denied'));
  const noMatch = answer?.status === 'not_found' || answer?.status === 'no_person_in_image' || (movementReady && !hasSightings);
  const resultName = matchedName || match?.person.personName;
  const possibleMatch = match?.person.confidence === 'medium';
  const confirmedMatch = movementReady && hasSightings && !possibleMatch && !pending && !problem;
  const StatusIcon = pending ? Loader2 : problem || possibleMatch ? CircleAlert : match ? CircleCheck : ScanFace;
  const statusTone = problem
    ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200'
    : possibleMatch
      ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200'
      : match
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200'
        : 'bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-200';
  const changeDialogOpen = open => {
    setDialogOpen(open);
    if (!open) {
      setScanning(false);
      setDraftPhoto(null);
      setDraggingPhoto(false);
    }
  };
  const captureStep = scanning || Boolean(draftPhoto);
  const renderPersonSelection = imageClass => (
    <div className="relative w-fit max-w-full">
      <img src={photo} alt="Photo with selectable people" className={`block max-w-full rounded-lg ${imageClass}`}
        onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
      {size && answer.people.map(({ box }, index) => {
        const [left, top, right, bottom] = box;
        return (
          <button key={index} type="button" aria-label={`Search for person ${index + 1}`}
            className="absolute grid cursor-pointer place-items-end rounded border-2 border-white bg-violet-600/20 hover:z-10 hover:bg-violet-600/50 focus-visible:z-10 focus-visible:ring-4 focus-visible:ring-violet-500"
            style={{ left: `${left / size.width * 100}%`, top: `${top / size.height * 100}%`, width: `${(right - left) / size.width * 100}%`, height: `${(bottom - top) / size.height * 100}%` }}
            onClick={() => {
              setSelectionPreviewOpen(false);
              void search(null, box);
            }}>
            <span className="rounded bg-violet-700 px-2 text-white">{index + 1}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png" hidden onChange={chooseFile} />
      <Dialog open={dialogOpen} onOpenChange={changeDialogOpen}>
        <DialogTrigger asChild>
          <button ref={searchTrigger} type="button" aria-label="Search by photo" aria-busy={pending}
            className="movement-photo-trigger inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border-2 border-violet-500 bg-violet-50 px-3 text-xs font-bold text-violet-900 shadow-sm transition-[background-color] hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:bg-slate-900 dark:text-violet-100 dark:hover:bg-slate-800">
            {pending ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <ScanFace size={16} aria-hidden="true" />}
            {pending ? 'Searching photo…' : 'Search by photo'}
          </button>
        </DialogTrigger>
        <DialogContent
          className={`inset-x-0 top-1/2 mx-auto max-h-[90dvh] w-[calc(100%_-_2rem)] -translate-y-1/2 overflow-y-auto rounded-[24px] border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${captureStep ? 'max-w-xl gap-0' : 'max-w-md gap-5 p-5 sm:p-6'}`}
          closeBtn="grid size-8 place-items-center rounded-full hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-violet-500 dark:hover:bg-slate-800 [&_svg]:size-4">
          <header className={captureStep ? 'flex items-start gap-3 border-b border-slate-200 px-4 py-3 pr-12 dark:border-slate-700 sm:px-5' : 'flex items-center gap-3 pr-8'}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200">
              {captureStep ? <Camera size={19} aria-hidden="true" /> : <ScanFace size={20} aria-hidden="true" />}
            </span>
            <div>
              <DialogTitle>{draftPhoto ? 'Preview photo' : scanning ? 'Capture your identity photo' : 'Search by photo'}</DialogTitle>
              <DialogDescription className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {draftPhoto ? 'Review your photo before searching.' : scanning ? 'Look straight at the camera and keep your whole face inside the oval.' : 'Upload a JPG or PNG, or take a photo with your camera.'}
              </DialogDescription>
            </div>
          </header>
          {draftPhoto ? (
            <>
              <div className="p-4 sm:p-5">
                <img src={draftPhoto.url} alt={draftPhoto.file ? 'Uploaded photo preview' : 'Captured photo preview'}
                  onError={() => setProblem(errors[400])} className="aspect-[4/3] w-full rounded-2xl bg-[#080911] object-contain" />
                {problem && <p role="status" className="mt-2 text-xs font-semibold text-rose-700 dark:text-rose-300">{problem}</p>}
              </div>
              <div className="flex gap-2.5 border-t border-slate-200 p-4 dark:border-slate-700 sm:px-5">
                <button type="button" onClick={() => {
                  if (draftPhoto.file) {
                    fileInput.current?.click();
                    return;
                  }
                  setDraftPhoto(null);
                  setCameraReady(false);
                  setCameraError(false);
                  setScanning(true);
                }} className={button + ' bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700'}>{draftPhoto.file ? 'Choose another photo' : 'Retake photo'}</button>
                <button type="button" disabled={Boolean(problem)} onClick={() => {
                  const input = draftPhoto.file || draftPhoto.url;
                  changeDialogOpen(false);
                  void search(input);
                }} className={button + ' flex-1 justify-center border-transparent bg-linear-to-r from-indigo-600 to-violet-600 text-white hover:brightness-110'}>
                  <ScanFace size={15} aria-hidden="true" /> Search with this photo
                </button>
              </div>
            </>
          ) : scanning ? (
            <>
              <div className="p-4 sm:p-5">
                <div className="relative overflow-hidden rounded-2xl bg-[#080911]">
                  <video ref={video} autoPlay muted playsInline aria-label="Camera preview" className="aspect-[4/3] w-full object-contain"
                    onLoadedData={() => setCameraReady(true)} />
                  {cameraError ? (
                    <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white">
                      <span className="grid size-12 place-items-center rounded-full bg-red-400/15 text-red-300"><CameraOff size={22} aria-hidden="true" /></span>
                      <strong className="text-sm">Camera unavailable</strong>
                      <p className="max-w-60 text-xs leading-relaxed text-slate-300">Connect a camera and allow access for this site, then try again.</p>
                      <button type="button" onClick={retryCamera} className={button + ' mt-1 border-white bg-white text-slate-900 hover:bg-slate-100'}>
                        <RefreshCw size={14} aria-hidden="true" /> Try again
                      </button>
                    </div>
                  ) : cameraReady ? (
                    <>
                      <div aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 h-[75%] w-[49%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-2 border-dashed border-white/85 shadow-[0_0_0_40rem_#0004]" />
                      <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2 py-1 text-[10px] font-bold text-white">
                        <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" /> LIVE
                      </span>
                    </>
                  ) : <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white"><Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> Opening camera…</p>}
                </div>
              </div>
              <div className="flex gap-2.5 border-t border-slate-200 p-4 dark:border-slate-700 sm:px-5">
                <button type="button" onClick={() => setScanning(false)} className={button + ' bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700'}>Cancel</button>
                <button type="button" onClick={cameraError ? retryCamera : capture} disabled={!cameraReady && !cameraError}
                  className={button + ' flex-1 justify-center border-transparent bg-linear-to-r from-indigo-600 to-violet-600 text-white hover:brightness-110'}>
                  {cameraError ? <RefreshCw size={15} aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />}
                  {cameraError ? 'Retry camera' : 'Capture photo'}
                </button>
              </div>
            </>
          ) : (
            <>
              <button type="button" onClick={() => fileInput.current?.click()}
                onDragOver={event => {
                  if (!event.dataTransfer.types.includes('Files')) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                  setDraggingPhoto(true);
                }}
                onDragLeave={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setDraggingPhoto(false);
                }}
                onDrop={event => {
                  event.preventDefault();
                  setDraggingPhoto(false);
                  submitPhoto(event.dataTransfer.files[0]);
                }}
                className={`group flex w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 ${draggingPhoto
                  ? 'border-violet-600 bg-violet-100 dark:bg-violet-900'
                  : 'border-violet-300 bg-violet-50/80 hover:border-violet-500 hover:bg-violet-100/70 dark:border-violet-500/60 dark:bg-violet-950/45 dark:hover:bg-violet-900/60'}`}>
                <span className="pointer-events-none grid size-11 place-items-center rounded-xl bg-white text-violet-700 shadow-sm ring-1 ring-violet-100 dark:bg-slate-800 dark:text-violet-200 dark:ring-violet-500/25">
                  <Upload size={21} aria-hidden="true" />
                </span>
                <span className="pointer-events-none grid gap-1">
                  <strong className="text-sm font-semibold">{draggingPhoto ? 'Drop photo here' : 'Upload a photo'}</strong>
                  <span className="text-xs text-slate-600 dark:text-slate-300">Drop a JPG or PNG here, up to 8 MB</span>
                </span>
                <span className="pointer-events-none rounded-lg bg-violet-700 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors group-hover:bg-violet-800">
                  Browse files
                </span>
              </button>
              <button type="button" onClick={() => {
                setCameraReady(false);
                setCameraError(false);
                setProblem('');
                setScanning(true);
              }} className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-3 text-left transition-colors hover:border-violet-300 hover:bg-violet-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-violet-500/60 dark:hover:bg-slate-800">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-700 group-hover:bg-violet-100 group-hover:text-violet-700 dark:bg-slate-700 dark:text-slate-100 dark:group-hover:bg-violet-950 dark:group-hover:text-violet-200">
                  <Camera size={19} aria-hidden="true" />
                </span>
                <span className="grid gap-0.5">
                  <strong className="text-sm font-semibold">Take a photo</strong>
                  <span className="text-xs text-slate-600 dark:text-slate-300">Use your device camera</span>
                </span>
                <ChevronRight size={17} aria-hidden="true" className="ml-auto shrink-0 text-slate-500 group-hover:text-violet-700 dark:text-slate-300 dark:group-hover:text-violet-200" />
              </button>
              {problem && <p role="status" className="flex items-center gap-2 rounded-lg bg-rose-50 p-2.5 text-xs font-semibold text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
                <CircleAlert size={15} aria-hidden="true" className="shrink-0" />{problem}
              </p>}
            </>
          )}
        </DialogContent>
      </Dialog>
      {pending && (dialogOpen || !feedbackTarget) && <span className="sr-only" role="status">Searching photo…</span>}
      {feedbackTarget && (pending || status) && createPortal(
        <section aria-labelledby="movement-photo-title" hidden={dialogOpen} className={`isolate mb-4 w-full max-w-[37rem] ${dialogOpen ? 'hidden' : 'grid'}`}>
          <div className="relative z-10 grid items-center gap-3 rounded-[20px] border border-violet-200/80 bg-[var(--bg1solid)] p-3 shadow-[0_16px_36px_-24px_rgba(124,58,237,.45)] before:absolute before:inset-x-3 before:top-0 before:h-0.5 before:rounded-full before:bg-linear-to-r before:from-sky-500 before:via-violet-500 before:to-fuchsia-500 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:gap-4 sm:p-3.5 dark:border-violet-500/30">
            {!choosePerson && (photo ? (
              <div className={`relative min-w-0 rounded-[22px] ${noMatch ? '' : 'movement-lens-preview'}`}>
              <button ref={previewTrigger} type="button" aria-label="Preview search photo" onClick={() => setPhotoPreviewOpen(true)}
                className={`relative block aspect-square w-full cursor-pointer overflow-hidden rounded-[22px] bg-slate-950 ring-[3px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-500 motion-safe:transition-[box-shadow] motion-safe:duration-500 ${pending ? 'shadow-[0_12px_44px_-12px_rgba(59,130,246,.75)] ring-blue-400' : confirmedMatch ? 'shadow-[0_12px_44px_-12px_rgba(16,185,129,.65)] ring-emerald-400' : noMatch ? 'ring-rose-400 shadow-lg shadow-rose-500/25' : 'ring-violet-400/40'}`}>
                <img src={photo} alt="" className="absolute inset-0 size-full object-cover opacity-45 blur-xl" aria-hidden="true" />
                <img src={photo} alt="" className={`relative size-full object-contain ${pending ? 'movement-lens-image' : ''}`} />
                <LensOverlay scanning={pending} animated />
                {confirmedMatch && selectedBox && (
                  <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2" style={{ aspectRatio: selectedBox.aspect, width: `${100 * Math.min(1, selectedBox.aspect)}%` }}>
                    <span className="absolute rounded-xl border-2 border-emerald-400 bg-emerald-400/10 shadow-[0_0_0_100vmax_rgba(2,6,23,.25)]" style={{ left: `${selectedBox.left * 100}%`, top: `${selectedBox.top * 100}%`, width: `${selectedBox.width * 100}%`, height: `${selectedBox.height * 100}%` }} />
                  </span>
                )}
                {confirmedMatch && resultName && <span className="absolute top-4 left-1/2 max-w-[70%] -translate-x-1/2 truncate rounded-full bg-emerald-700 px-2.5 py-1 text-xs font-bold text-white">{resultName}</span>}
                {noMatch && <span aria-hidden="true" className="movement-entry absolute top-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-rose-700 px-2.5 py-1 text-xs font-bold text-white">{answer?.status === 'no_person_in_image' ? 'No person detected' : 'No match'}</span>}
              </button>
              {confirmedMatch && <MatchConfetti />}
              </div>
            ) : (
              <span className="grid size-20 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600 sm:size-24 dark:bg-violet-500/10 dark:text-violet-300"><ImageIcon size={24} aria-hidden="true" /></span>
            ))}
            <div className="min-w-0 space-y-3 sm:pr-7">
              <h2 id="movement-photo-title" className="sr-only">Photo search</h2>
              {!noMatch && !movementFailed && (pending || match) ? (
                <ol aria-label="Photo search progress" aria-live="polite" className="grid gap-2 rounded-xl border border-violet-100 bg-violet-50/60 px-3 py-2.5 dark:border-violet-500/20 dark:bg-violet-500/10">
                  <PhotoStep complete={Boolean(photo) || Boolean(match)} active={pending && !photo} tone="bg-blue-600 text-white">Detecting face</PhotoStep>
                  <PhotoStep complete={movementReady && hasSightings} active={pending && Boolean(photo)} tone="bg-pink-600 text-white">Searching for matching sightings</PhotoStep>
                  <PhotoStep complete={movementReady && hasSightings} active={movementLoading} tone="bg-amber-500 text-slate-950">Building movement log</PhotoStep>
                </ol>
              ) : movementFailed ? (
                <p role="status" className="text-sm font-semibold text-[var(--tx)]">Could not load matching sightings.</p>
              ) : noMatch ? (
                <ol aria-label="Photo search progress" aria-live="polite" className="movement-entry grid gap-2 rounded-xl border border-violet-100 bg-violet-50/60 px-3 py-2.5 dark:border-violet-500/20 dark:bg-violet-500/10">
                  <PhotoStep complete={answer?.status !== 'no_person_in_image'} failed={answer?.status === 'no_person_in_image'} tone="bg-blue-600 text-white">
                    {answer?.status === 'no_person_in_image' ? 'No person detected' : 'Detecting face'}
                  </PhotoStep>
                  <PhotoStep failed={answer?.status !== 'no_person_in_image'} skipped={answer?.status === 'no_person_in_image'}>
                    {answer?.status === 'no_person_in_image' ? 'Searching for matching sightings' : movementReady ? 'No matching sightings found' : 'No matching person found'}
                  </PhotoStep>
                  <PhotoStep skipped>Building movement log</PhotoStep>
                </ol>
              ) : (
              <div role="status">
                <span className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${statusTone}`}>
                  <StatusIcon size={14} aria-hidden="true" className="shrink-0" />
                  {status}
                </span>
              </div>
              )}
              {choosePerson && <p className="text-xs text-[var(--tx2)]">Select a numbered outline to search for that person.</p>}
              <div className={`flex flex-wrap items-center gap-2.5 ${noMatch || (movementReady && hasSightings) ? 'justify-between' : 'sm:justify-end'}`}>
                {noMatch && (
                  <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-800 dark:bg-rose-500/15 dark:text-rose-200">
                    <CircleAlert size={14} aria-hidden="true" /> No match found
                  </span>
                )}
                {choosePerson && photo && (
                  <Dialog open={selectionPreviewOpen} onOpenChange={setSelectionPreviewOpen}>
                    <DialogTrigger asChild>
                      <button type="button" className={button + ' text-violet-800 hover:bg-violet-50 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-200 dark:hover:bg-violet-500/15'}>
                        <ImageIcon size={16} aria-hidden="true" /> Preview &amp; select
                      </button>
                    </DialogTrigger>
                    <DialogContent className="inset-x-0 top-1/2 mx-auto max-h-[92dvh] w-[calc(100%_-_2rem)] max-w-5xl -translate-y-1/2 gap-4 overflow-y-auto rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-4 text-[var(--tx)] shadow-2xl sm:p-5">
                      <header className="pr-8">
                        <DialogTitle>Select a person in the photo</DialogTitle>
                        <DialogDescription className="mt-1 text-sm text-[var(--tx2)]">Choose a numbered outline to search for that person.</DialogDescription>
                      </header>
                      <div className="grid min-w-0 place-items-center rounded-xl bg-slate-950 p-2">
                        {renderPersonSelection('max-h-[72dvh]')}
                      </div>
                    </DialogContent>
                  </Dialog>
                )}
                {movementReady && hasSightings && (
                  <span role="status" className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${statusTone}`}>
                    <StatusIcon size={14} aria-hidden="true" />
                    {status}
                  </span>
                )}
                <button type="button" className="inline-flex min-h-10 w-full cursor-pointer items-center justify-center rounded-xl bg-[linear-gradient(110deg,#7c3aed,#db2777,#6d28d9)] bg-size-[200%_100%] bg-position-[0%_50%] px-4 text-sm font-bold text-white shadow-sm transition-[background-position] duration-500 hover:bg-position-[100%_50%] focus-visible:bg-position-[100%_50%] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 motion-reduce:transition-none sm:w-auto" onClick={() => changeDialogOpen(true)}>Search another</button>
              </div>
            </div>
            <button type="button" aria-label="Clear photo search" title="Clear photo search" onClick={clear}
              className="absolute top-3 right-3 grid size-8 cursor-pointer place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white">
              <X size={15} aria-hidden="true" />
            </button>
          {choosePerson && photo && (
            <div className="min-w-0 sm:order-first">{renderPersonSelection('max-h-[55vh]')}</div>
          )}
          </div>
        </section>,
        feedbackTarget,
      )}
      {photoPreviewOpen && photo && createPortal(
        <ImagePreviewModal previewImage={photo} imageAlt="Photo used for this search" allowZoomOut={false} onClose={() => {
          setPhotoPreviewOpen(false);
          previewTrigger.current?.focus();
        }} />,
        document.body,
      )}
    </>
  );
}
