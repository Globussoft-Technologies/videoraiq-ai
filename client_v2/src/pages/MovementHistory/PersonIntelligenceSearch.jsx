import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, CameraOff, ChevronRight, CircleAlert, CircleCheck, Loader2, RefreshCw, ScanFace, Upload, X } from 'lucide-react';
import api, { unwrap } from '@/helpers/client';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';

const button = 'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-[var(--bd)] px-3 py-2 text-xs font-semibold disabled:cursor-wait disabled:opacity-60';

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

export default function PersonIntelligenceSearch({ onMatch, match, from, to, feedbackTarget }) {
  const [photo, setPhoto] = useState('');
  const [size, setSize] = useState(null);
  const [answer, setAnswer] = useState(null);
  const [pending, setPending] = useState(false);
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const request = useRef(null);
  const video = useRef(null);
  const fileInput = useRef(null);
  const previewTrigger = useRef(null);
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
    setScanning(false);
    setPending(false);
    setPhoto('');
    setSize(null);
    setAnswer(null);
    setProblem('');
    onMatch(null);
  };

  const search = async (file, box) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    onMatch(null);
    setAnswer(null);
    setProblem('');
    if (file) setPhoto(typeof file === 'string' ? file : '');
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
      if (result.status === 'found') onMatch(result);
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
  const changeDialogOpen = open => {
    setDialogOpen(open);
    if (!open) {
      setScanning(false);
      setDraftPhoto(null);
      setDraggingPhoto(false);
    }
  };
  const captureStep = scanning || Boolean(draftPhoto);

  return (
    <>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png" hidden onChange={chooseFile} />
      <Dialog open={dialogOpen} onOpenChange={changeDialogOpen}>
        <DialogTrigger asChild>
          <button type="button" aria-label="Search by photo" aria-busy={pending}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 text-xs font-bold text-violet-800 shadow-sm transition-colors hover:border-violet-300 hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-violet-500/40 dark:bg-violet-950 dark:text-violet-100 dark:hover:bg-violet-900">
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
      {feedbackTarget && !dialogOpen && (pending || status) && createPortal(
        <section aria-label="Photo search feedback" className="mb-4 w-fit max-w-full rounded-xl border border-[var(--bd)] bg-[var(--bg1solid)] p-3 shadow-sm">
          <div className="flex items-center gap-3">
            {photo && answer?.status !== 'choose_person' && (
              <button ref={previewTrigger} type="button" aria-label="Preview search photo" onClick={() => setPhotoPreviewOpen(true)}
                className="size-14 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-100 hover:border-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:bg-slate-950">
                <img src={photo} alt="" className="size-full object-contain" />
              </button>
            )}
            <p role="status" className="flex min-w-0 items-center gap-2 text-xs font-semibold">
              {pending ? <Loader2 size={15} aria-hidden="true" className="shrink-0 text-violet-600 motion-safe:animate-spin dark:text-violet-300" />
                : problem ? <CircleAlert size={15} aria-hidden="true" className="shrink-0 text-rose-600 dark:text-rose-300" />
                  : match ? <CircleCheck size={15} aria-hidden="true" className="shrink-0 text-emerald-700 dark:text-emerald-300" />
                    : <ScanFace size={15} aria-hidden="true" className="shrink-0 text-violet-600 dark:text-violet-300" />}
              {pending ? 'Searching photo…' : status}
            </p>
            <button type="button" aria-label="Close photo search" title="Close photo search" onClick={clear}
              className="ml-auto grid size-7 shrink-0 cursor-pointer place-items-center self-start rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white">
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          {answer?.status === 'choose_person' && photo && (
            <div className="relative mt-2 w-fit max-w-full">
              <img src={photo} alt="Photo with selectable people" className="block max-h-[55vh] max-w-full rounded-lg"
                onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
              {size && answer.people.map(({ box }, index) => {
                const [left, top, right, bottom] = box;
                return <button key={index} type="button" aria-label={`Search for person ${index + 1}`}
                  className="absolute grid cursor-pointer place-items-end rounded border-2 border-white bg-violet-600/20 hover:bg-violet-600/50 focus-visible:ring-4 focus-visible:ring-violet-500"
                  style={{ left: `${left / size.width * 100}%`, top: `${top / size.height * 100}%`, width: `${(right - left) / size.width * 100}%`, height: `${(bottom - top) / size.height * 100}%` }}
                  onClick={() => search(null, box)}>
                  <span className="rounded bg-violet-700 px-2 text-white">{index + 1}</span>
                </button>;
              })}
            </div>
          )}
        </section>,
        feedbackTarget,
      )}
      {photoPreviewOpen && photo && createPortal(
        <ImagePreviewModal previewImage={photo} imageAlt="Photo used for this search" onClose={() => {
          setPhotoPreviewOpen(false);
          previewTrigger.current?.focus();
        }} />,
        document.body,
      )}
    </>
  );
}
