import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react';

const toolbarButton = 'inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-[var(--tx)] hover:bg-[var(--bg2)]';
const arrow = 'absolute top-1/2 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white shadow-lg backdrop-blur-sm hover:bg-black/80 disabled:cursor-not-allowed disabled:bg-black/25 disabled:text-white/40';
const origin = { x: 0, y: 0 };

export default function AgentImagePreview({ image, title, position, total, onPrevious, onNext, onClose, onImageError }) {
  const dialog = useRef(null);
  const drag = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(origin);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  const resetView = () => {
    drag.current = null;
    setDragging(false);
    setZoom(1);
    setPan(origin);
  };
  useEffect(resetView, [image]);

  const changeFullscreen = (expanded) => {
    resetView();
    setFullscreen(expanded);
  };
  const changeZoom = (delta) => {
    const next = Math.max(1, Math.min(4, Math.round((zoom + delta) * 100) / 100));
    if (next === 1) resetView();
    else setZoom(next);
  };

  return (
    <dialog ref={dialog} aria-label={title}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
      onCancel={(event) => {
        event.preventDefault();
        if (fullscreen) changeFullscreen(false);
        else onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        (event.key === 'ArrowLeft' ? onPrevious : onNext)?.();
      }}>
      <div className="flex h-full items-center justify-center" onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}>
        <div className={fullscreen
          ? 'relative h-full w-full bg-black'
          : 'relative w-[88vw] max-w-[1120px] rounded-2xl border border-[var(--bd)] bg-[var(--bg1solid)] p-3 shadow-2xl'}>
          {total > 1 && <span className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border border-[var(--bd)] bg-[var(--bg1solid)]/95 px-3 py-1 text-xs font-semibold text-[var(--tx2)] shadow-lg" aria-live="polite">{position} / {total}</span>}
          <button type="button" className={fullscreen
            ? 'absolute right-4 top-4 z-20 grid size-10 place-items-center rounded-lg border border-red-400 bg-red-600 text-white shadow-lg hover:bg-red-700'
            : 'absolute -right-3 -top-3 z-20 rounded-full border border-[var(--bd)] bg-[var(--bg1solid)] p-1 text-[var(--tx)] shadow-lg hover:bg-[var(--bg2)]'}
            aria-label={fullscreen ? 'Close fullscreen' : 'Close image preview'}
            onClick={fullscreen ? () => changeFullscreen(false) : onClose}><X size={20} /></button>
          <div className={`absolute z-20 flex items-center gap-1 rounded-lg border border-[var(--bd)] bg-[var(--bg1solid)]/95 p-1 shadow-lg ${fullscreen ? 'right-16 top-4' : 'right-5 top-5'}`}>
            <button type="button" className={toolbarButton} aria-label="Zoom out" onClick={() => changeZoom(-0.2)}><Minus size={16} /></button>
            <span className="min-w-12 text-center text-xs font-semibold text-[var(--tx2)]">{Math.round(zoom * 100)}%</span>
            <button type="button" className={toolbarButton} aria-label="Zoom in" onClick={() => changeZoom(0.2)}><Plus size={16} /></button>
            <button type="button" className={toolbarButton} aria-label="Reset zoom" onClick={resetView}><RotateCcw size={16} /></button>
          </div>
          <div className={`relative flex w-full items-center justify-center overflow-hidden ${fullscreen ? 'h-full' : 'min-h-[min(240px,78dvh)] rounded-xl'}`}>
            {image ? <img src={image} alt={title} draggable={false} onError={onImageError}
              className={`block w-full object-contain ${fullscreen ? 'h-full' : 'h-auto max-h-[78dvh]'}`}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                cursor: zoom === 1 ? 'zoom-in' : dragging ? 'grabbing' : 'grab',
                touchAction: zoom > 1 ? 'none' : undefined,
              }}
              onWheel={(event) => changeZoom(event.deltaY < 0 ? 0.12 : -0.12)}
              onPointerDown={(event) => {
                if (event.button !== 0 || zoom <= 1) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { x: event.clientX - pan.x, y: event.clientY - pan.y };
                setDragging(true);
              }}
              onPointerMove={(event) => {
                if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
                  setPan({ x: event.clientX - drag.current.x, y: event.clientY - drag.current.y });
                }
              }}
              onLostPointerCapture={() => {
                drag.current = null;
                setDragging(false);
              }}
            /> : <div role="status" className="flex min-h-[50dvh] items-center justify-center gap-2 px-14 text-sm text-[var(--tx2)]">
              {image === undefined && <Loader2 className="animate-spin" size={18} aria-hidden="true" />}
              {image === null ? 'Screenshot unavailable' : 'Loading screenshot…'}
            </div>}
            {total > 1 && <>
              <button type="button" className={`${arrow} left-3`} aria-label="Previous image" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft size={24} /></button>
              <button type="button" className={`${arrow} right-3`} aria-label="Next image" disabled={!onNext} onClick={onNext}><ChevronRight size={24} /></button>
            </>}
            {!fullscreen && <button type="button" onClick={() => changeFullscreen(true)}
              className="absolute bottom-4 right-4 z-10 inline-flex size-9 items-center justify-center rounded-lg border border-white/20 bg-black/65 text-white shadow-lg backdrop-blur-sm hover:bg-black/80"
              aria-label="View fullscreen"><Maximize2 size={16} /></button>}
          </div>
        </div>
      </div>
    </dialog>
  );
}
