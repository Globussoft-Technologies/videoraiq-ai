import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Expand, ImageOff, Images } from 'lucide-react';
import AgentImagePreview from './AgentImagePreview';
import { agentApi } from './agentApi';

const imagePath = /^\/agent\/guides\/([a-z0-9-]{1,60}\.png)$/;
const control = 'inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-[var(--agent-line)] px-2 focus-visible:outline-2 disabled:opacity-40';

export default function GuideSlides({ guide }) {
  const [data, setData] = useState();
  const [index, setIndex] = useState(0);
  const [previews, setPreviews] = useState({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [guideRetry, setGuideRetry] = useState(0);
  const imageUrls = useRef(new Map());
  const touch = useRef(null);
  const swiped = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    agentApi.guide(guide, controller.signal).then((result) => {
      const slides = Array.isArray(result?.slides) ? result.slides.filter((slide) =>
        typeof slide?.title === 'string' && typeof slide.image === 'string' && imagePath.test(slide.image)) : [];
      if (!controller.signal.aborted) setData(slides.length ? { ...result, slides } : null);
    }).catch(() => {
      if (!controller.signal.aborted) setData(null);
    });
    return () => controller.abort();
  }, [guide, guideRetry]);

  const slide = data?.slides[index];
  const file = slide?.image.match(imagePath)?.[1];
  useEffect(() => {
    const urls = imageUrls.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, [guide]);
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const load = async (name) => {
      if (!name || imageUrls.current.has(name)) return;
      try {
        const blob = await agentApi.guideImage(name, controller.signal);
        if (controller.signal.aborted) return;
        if (!blob.size || !blob.type.startsWith('image/')) throw new Error('Invalid screenshot');
        const url = URL.createObjectURL(blob);
        imageUrls.current.set(name, url);
        setPreviews((current) => ({ ...current, [name]: url }));
      } catch {
        if (!controller.signal.aborted) setPreviews((current) => ({ ...current, [name]: null }));
      }
    };
    load(file).then(() => {
      if (!controller.signal.aborted) load(data.slides[index + 1]?.image.match(imagePath)?.[1]);
    });
    return () => controller.abort();
  }, [data, file, index, retry]);

  if (data === null) return <div className="flex flex-wrap items-center gap-3">
    <p role="status">Could not load this guide.</p>
    <button type="button" className={control} onClick={() => { setData(undefined); setGuideRetry((value) => value + 1); }}>Retry</button>
  </div>;
  if (!slide) return <p role="status">Loading screenshots…</p>;

  const count = data.slides.length;
  const go = (next) => {
    const step = Math.max(0, Math.min(count - 1, next));
    setIndex(step);
  };
  const image = previews[file];
  const title = typeof data.title === 'string' ? data.title : 'Step-by-step screenshots';
  return (
    <section className="my-4 overflow-hidden rounded-2xl border border-[var(--agent-line)] bg-[var(--agent-bg3)] text-[var(--agent-ink)]"
      role="region" aria-label={title} aria-roledescription="carousel" tabIndex={0}
      onKeyDown={(event) => {
        if (previewOpen || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        go(index + (event.key === 'ArrowRight' ? 1 : -1));
      }}>
      <header className="flex items-center gap-2 px-3 py-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-500"><Images size={16} aria-hidden="true" /></span>
        <strong className="flex-1 text-sm">{title}</strong>
        <span className="rounded-full border border-[var(--agent-line)] px-2 py-1 text-xs whitespace-nowrap" aria-live="polite">Step {index + 1} of {count}</span>
      </header>
      <div className="relative grid h-[clamp(220px,58dvh,540px)] touch-pan-y place-items-center bg-gradient-to-b from-[#14162c] to-[#050617] text-white"
        onTouchStart={(event) => { swiped.current = false; touch.current = event.touches[0]?.clientX ?? null; }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          const delta = event.changedTouches[0]?.clientX - start;
          if (start !== null && Math.abs(delta) > 45) {
            swiped.current = true;
            go(index + (delta < 0 ? 1 : -1));
          }
        }}>
        {image ? <button type="button" aria-label="Enlarge screenshot" className="absolute inset-0 cursor-zoom-in px-10 py-3" onClick={() => {
          if (!swiped.current) setPreviewOpen(true);
          swiped.current = false;
        }}>
          <img src={image} alt={slide.title} draggable={false} className="mx-auto h-full max-w-full rounded-lg object-contain" onError={() => setPreviews((current) => current[file] === image ? { ...current, [file]: null } : current)} />
          <span className="absolute top-2 right-2 flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-xs"><Expand size={13} /> Enlarge</span>
        </button> : <span role="status" className="flex items-center gap-2 px-10 text-center text-xs">
          {image === null && <ImageOff size={16} aria-hidden="true" />}
          {image === null ? 'Screenshot unavailable' : 'Loading screenshot…'}
          {image === null && <button type="button" className={control} onClick={() => {
            const url = imageUrls.current.get(file);
            if (url) URL.revokeObjectURL(url);
            imageUrls.current.delete(file);
            setPreviews((current) => ({ ...current, [file]: undefined }));
            setRetry((value) => value + 1);
          }}>Retry</button>}
        </span>}
        {index > 0 && <button type="button" aria-label="Previous step" onClick={() => go(index - 1)} className="absolute left-3 grid size-9 place-items-center rounded-full border border-white/20 bg-slate-950/60 hover:bg-slate-950"><ChevronLeft size={17} /></button>}
        {index < count - 1 && <button type="button" aria-label="Next step" onClick={() => go(index + 1)} className="absolute right-3 grid size-9 place-items-center rounded-full border border-white/20 bg-slate-950/60 hover:bg-slate-950"><ChevronRight size={17} /></button>}
      </div>
      <div className="flex items-start gap-3 px-4 py-3 text-sm" aria-live="polite">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white">{index + 1}</span>
        <div><strong>{slide.title}</strong>
        {typeof slide.caption === 'string' && <p className="mt-1 text-[var(--agent-muted)]">{slide.caption}</p>}</div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--agent-line)] px-3 py-2">
        <div className="flex flex-wrap gap-1">
          {data.slides.map((step, position) => <button key={position} type="button" aria-label={`Step ${position + 1}: ${step.title}`} aria-current={position === index ? 'step' : undefined} onClick={() => go(position)} className={`${control} ${position === index ? 'bg-violet-700 text-white' : ''}`}>{position + 1}</button>)}
        </div>
        <button type="button" className={control} onClick={() => go(index === count - 1 ? 0 : index + 1)}>{index === count - 1 ? 'Start over' : 'Next'}</button>
      </footer>
      {previewOpen && <AgentImagePreview
        image={image}
        title={slide.title}
        onPrevious={index > 0 ? () => go(index - 1) : undefined}
        onNext={index < count - 1 ? () => go(index + 1) : undefined}
        position={index + 1}
        total={count}
        onClose={() => setPreviewOpen(false)}
        onImageError={() => setPreviews((current) => current[file] === image ? { ...current, [file]: null } : current)}
      />}
    </section>
  );
}
