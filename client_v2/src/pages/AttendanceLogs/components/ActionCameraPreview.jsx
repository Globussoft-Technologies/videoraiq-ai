import React, { useState, useEffect, useCallback, memo, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ChevronLeft, ChevronRight, Maximize2, Zap, Calendar, Clock, Camera, ScanFace } from 'lucide-react';
import ImagePreviewModal from '@/pages/ANPRLogs/components/ImagePreviewModal';
import moment from 'moment-timezone';
import { avatarColor } from './avatarUtils';
import { useTimezone } from '@/context/TimezoneContext';

const PREVIEW_SHORT_EDGE_SCALE = 1.24;
const TARGET_NARROW_PORTRAIT_RATIO = 0.54;
const MAX_PORTRAIT_WIDTH_SCALE = 1.55;

/**
 * Image preview + capture details for attendance / access-log rows.
 * Theme-aware (uses the V2 CSS-var tokens), styled to match UserDetailModal.
 */

const DetailItem = ({ icon: Icon, label, value }) => (
  <div className="group/detail flex flex-col gap-1.5 p-3.5 rounded-xl bg-[var(--bg2)] border border-[var(--bd)] hover:border-[var(--bd2)] transition-all duration-200 hover:shadow-sm">
    <div className="flex items-center gap-2 text-[var(--tx3)]">
      <div className="flex items-center justify-center w-6 h-6 rounded-lg bg-[var(--blue)]/10 text-[var(--blue)] group-hover/detail:bg-[var(--blue)]/15 transition-colors">
        <Icon className="w-3.5 h-3.5" />
      </div>
      <span className="text-[10px] font-bold uppercase tracking-wider">{label}</span>
    </div>
    <span
      className="text-sm font-semibold text-[var(--tx)] break-words line-clamp-2 pl-0.5"
      title={value || '—'}
    >
      {value || '—'}
    </span>
  </div>
);

const ActionCameraPreview = ({ module = '', selectedLog = {}, isOpen = false, onClose = () => {} }) => {
  const BASE_URL = import.meta.env.VITE_BACKEND + '/uploads';

  const [requestedIndex, setRequestedIndex] = useState(0);
  const [imageResult, setImageResult] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenButton = useRef(null);
  const closeFullscreen = useCallback(() => setFullscreen(false), []);

  const { timezone: region } = useTimezone();
  const convertToRegionTime = (utcTime) => {
    if (!utcTime || utcTime === '--') return '—';
    return moment.utc(utcTime).tz(region).format('hh:mm:ss A');
  };

  const isAttendance = module === 'attendancelogs';

  // Drop captures with no image path. An <img> with an empty src never fires
  // load/error, so a blank capture would otherwise hang on a permanent spinner.
  // Timestamps / camera types derive from the SAME filtered set so the carousel
  // index stays aligned.
  const validCaptures = useMemo(() => {
    const list = Array.isArray(selectedLog?.imageUrls) ? selectedLog.imageUrls : [];
    return list.filter((item) =>
      typeof item === 'object' ? Boolean(item?.url) : Boolean(item)
    );
  }, [selectedLog?.imageUrls]);

  const fullImageUrls = useMemo(
    () =>
      validCaptures.map((item) =>
        typeof item === 'object' ? BASE_URL + item.url : BASE_URL + item
      ),
    [validCaptures, BASE_URL]
  );

  const displayedCapture = imageResult?.url && fullImageUrls[imageResult.index] === imageResult.url
    ? imageResult
    : null;
  const currentIndex = displayedCapture?.index ?? requestedIndex;

  const fullTimestamps = useMemo(
    () => validCaptures.map((obj) => obj?.timestamp),
    [validCaptures]
  );
  const fullTimestamp = useMemo(() => selectedLog?.timestamp || [], [selectedLog?.timestamp]);
  const fullCameraTypes = useMemo(
    () => validCaptures.map((obj) => obj?.cameraType || null),
    [validCaptures]
  );
  const fullCameraNames = useMemo(
    () => validCaptures.map((obj) => obj?.cameraName || null),
    [validCaptures]
  );

  const handleNext = useCallback(() => {
    setRequestedIndex((prev) => (prev + 1) % fullImageUrls.length);
  }, [fullImageUrls.length]);

  const handlePrevious = useCallback(() => {
    setRequestedIndex((prev) => (prev - 1 + fullImageUrls.length) % fullImageUrls.length);
  }, [fullImageUrls.length]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!isOpen || fullscreen || fullImageUrls.length < 2) return;
      if (e.key === 'ArrowLeft') handlePrevious();
      else if (e.key === 'ArrowRight') handleNext();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, fullscreen, fullImageUrls.length, handleNext, handlePrevious]);

  useEffect(() => {
    if (!isOpen) {
      setRequestedIndex(0);
      setImageResult(null);
      closeFullscreen();
    }
  }, [isOpen, closeFullscreen]);

  // Warm the neighbouring frames while the current one is on screen so
  // next/prev navigation shows instantly instead of re-downloading.
  useEffect(() => {
    if (!isOpen || fullImageUrls.length < 2) return;
    const neighbours = [
      fullImageUrls[(currentIndex + 1) % fullImageUrls.length],
      fullImageUrls[(currentIndex - 1 + fullImageUrls.length) % fullImageUrls.length],
    ];
    neighbours.forEach((url) => {
      if (!url) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
    });
  }, [isOpen, currentIndex, fullImageUrls]);

  const currentImageUrl = fullImageUrls[currentIndex];
  const imageStatus = displayedCapture?.status ?? 'loading';
  const imageLoaded = imageStatus === 'loaded';
  const imageFailed = imageStatus === 'error';
  const imageIndexes = currentIndex === requestedIndex ? [currentIndex] : [currentIndex, requestedIndex];
  const previewWidth = imageLoaded ? displayedCapture.width : 0;
  const previewHeight = imageLoaded ? displayedCapture.height : 0;
  const isPortraitCapture = previewWidth < previewHeight;
  const adjustedWidth = isPortraitCapture
    ? Math.min(
        Math.max(previewWidth * PREVIEW_SHORT_EDGE_SCALE, previewHeight * TARGET_NARROW_PORTRAIT_RATIO),
        previewWidth * MAX_PORTRAIT_WIDTH_SCALE,
        previewHeight
      )
    : previewWidth;
  const adjustedHeight = previewWidth > previewHeight
    ? Math.min(previewHeight * PREVIEW_SHORT_EDGE_SCALE, previewWidth)
    : previewHeight;
  const previewRatio = adjustedWidth / adjustedHeight;
  const maxPreviewWidth = `calc(var(--capture-height) * ${previewRatio})`;

  const cameraType = fullCameraTypes[currentIndex] || '—';

  const cameraName = fullCameraNames[currentIndex]
    || (fullCameraTypes[currentIndex] === 'checkout' ? selectedLog?.checkoutCam : selectedLog?.checkinCam)
    || selectedLog?.checkinCam
    || selectedLog?.checkoutCam
    || '—';

  const dateValue = module === 'accesslogs' && selectedLog?.date
    ? moment.utc(selectedLog.date).tz(region).format('DD/MM/YYYY')
    : selectedLog?.login || selectedLog?.logout
      ? moment.utc(selectedLog.login || selectedLog.logout).tz(region).format('DD/MM/YYYY')
      : '—';

  const timeValue = isAttendance
    ? convertToRegionTime(fullTimestamps[currentIndex])
    : convertToRegionTime(fullTimestamps[currentIndex] || fullTimestamp[currentIndex]);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="w-[95vw] max-w-4xl p-0 overflow-hidden bg-[var(--bg1solid)] border border-[var(--bd)] rounded-3xl shadow-2xl top-1/2 left-1/2 translate-x-[-50%] translate-y-[-50%]"
        closeBtn="text-[var(--tx2)] hover:text-[var(--tx)] top-4 right-4"
        aria-describedby={undefined}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>
            {isAttendance ? 'Attendance Preview' : 'Access Log Preview'} - {selectedLog?.name || 'Employee'}
          </DialogTitle>
        </DialogHeader>

        {/* Gradient accent strip — starts with the employee's avatar colour */}
        <div
          className="w-full h-1.5 shrink-0"
          style={{
            background: `linear-gradient(90deg, ${avatarColor(selectedLog?.name)}, var(--blue), var(--violet))`,
          }}
        />

        <div className="flex flex-col md:flex-row max-h-[85vh] overflow-y-auto md:overflow-hidden md:h-full">
          {/* Left: capture carousel */}
          <div className="group/carousel w-full md:w-1/2 min-w-0 bg-[var(--bg2)] flex flex-col items-center justify-center p-4 sm:p-6 relative">
            <div className="flex h-[var(--capture-height)] w-full shrink-0 items-center justify-center [--capture-height:min(32vh,24rem)] sm:[--capture-height:min(55vh,24rem)]">
              <div
                className="relative max-h-full max-w-full shrink-0 overflow-hidden shadow-xl bg-[var(--bg3)]"
                style={imageLoaded ? {
                  width: isPortraitCapture
                    ? `min(100%, ${maxPreviewWidth})`
                    : `min(100%, ${adjustedWidth}px, ${maxPreviewWidth})`,
                  aspectRatio: previewRatio,
                } : undefined}
              >
                {(!currentImageUrl || imageFailed) && (
                  <div className="flex h-36 w-64 max-w-full flex-col items-center justify-center gap-3 text-[var(--tx3)]">
                    <div className="w-16 h-16 rounded-2xl bg-[var(--bg3)] flex items-center justify-center">
                      <Camera className="w-8 h-8" />
                    </div>
                    <span className="text-sm font-medium">{imageFailed ? 'Capture unavailable' : 'No images available'}</span>
                  </div>
                )}
                {currentImageUrl && (
                  <>
                    {imageStatus === 'loading' && (
                      <div role="status" aria-label="Loading capture" className="flex h-36 w-64 max-w-full items-center justify-center">
                        <div className="w-10 h-10 border-[3px] border-[var(--bg3)] border-t-[var(--blue)] rounded-full animate-spin" />
                      </div>
                    )}
                    {imageIndexes.map((index) => {
                      const url = fullImageUrls[index];
                      const visible = index === currentIndex && imageLoaded;
                      if (!url) return null;

                      return (
                        <img
                          key={JSON.stringify([index, url])}
                          src={url}
                          alt={visible ? `Capture ${index + 1}` : ''}
                          decoding="sync"
                          fetchPriority="high"
                          className={`absolute inset-0 h-full w-full object-fill ${
                            visible ? '' : 'invisible'
                          }`}
                          onLoad={({ currentTarget }) => {
                            if (index === requestedIndex) {
                              setImageResult({
                                index,
                                url,
                                status: 'loaded',
                                width: currentTarget.naturalWidth,
                                height: currentTarget.naturalHeight,
                              });
                            }
                          }}
                          onError={() => {
                            if (index === requestedIndex) setImageResult({ index, url, status: 'error' });
                          }}
                        />
                      );
                    })}
                    {imageLoaded && (
                      <button
                        ref={fullscreenButton}
                        type="button"
                        aria-label="View capture fullscreen"
                        title="View fullscreen"
                        onClick={() => setFullscreen(true)}
                        className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
                      >
                        <Maximize2 aria-hidden="true" className="absolute right-3 top-3 size-8 rounded-lg bg-black/65 p-2 text-white" />
                      </button>
                    )}

                    {fullImageUrls.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={handlePrevious}
                          className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[var(--bg1solid)]/90 text-[var(--tx)] shadow-lg hover:scale-110 transition-all cursor-pointer opacity-100 md:opacity-0 md:group-hover/carousel:opacity-100 md:focus-visible:opacity-100 z-30 backdrop-blur-sm"
                          aria-label="Previous image"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={handleNext}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[var(--bg1solid)]/90 text-[var(--tx)] shadow-lg hover:scale-110 transition-all cursor-pointer opacity-100 md:opacity-0 md:group-hover/carousel:opacity-100 md:focus-visible:opacity-100 z-30 backdrop-blur-sm"
                          aria-label="Next image"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                        {/* Pill-scrim indicator dots — keeps them legible over any photo */}
                        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full bg-black/45 backdrop-blur-sm px-1.5 py-1 shadow-lg z-30">
                          {fullImageUrls.map((_, idx) => (
                            <div
                              key={idx}
                              className={`h-1 rounded-full transition-all ${
                                idx === currentIndex ? 'w-3.5 bg-[var(--blue)]' : 'w-1 bg-white/65'
                              }`}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="mt-3 sm:mt-6 text-center">
              <h2 className="text-lg sm:text-2xl font-bold text-[var(--tx)] break-words">
                {selectedLog?.name || 'Employee Name'}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--tx3)] font-medium mt-0.5">
                {isAttendance ? 'Attendance capture' : 'Access-log capture'}
              </p>
              <div className="mt-2 sm:mt-3 inline-flex items-center px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wide bg-[var(--blue)]/15 text-[var(--blue)]">
                {isAttendance ? 'Attendance' : 'Access Log'}
              </div>
            </div>
          </div>

          {/* Right: capture details */}
          <div className="w-full md:w-1/2 min-w-0 p-4 sm:p-6 md:p-8 md:overflow-y-auto vq-scroll flex flex-col">
            <div className="flex justify-between items-center mb-2">
              <h3 className="text-base sm:text-lg font-bold text-[var(--tx)] flex items-center gap-2">
                <div className="flex items-center justify-center w-8 h-8 rounded-xl bg-[var(--blue)]/10">
                  <ScanFace className="w-5 h-5 text-[var(--blue)]" />
                </div>
                {isAttendance ? 'Attendance Preview' : 'Access Log Preview'}
              </h3>
            </div>
            <p className="text-xs text-[var(--tx3)] mb-4 sm:mb-6">
              Capture details and camera information
            </p>

            {/* Separator */}
            <div className="h-px bg-[var(--bd)] mb-4 sm:mb-6" />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 flex-1">
              <DetailItem icon={Zap} label="Camera Type" value={cameraType} />
              <DetailItem icon={Camera} label={isAttendance ? 'Capture Camera' : 'Camera'} value={cameraName} />
              {isAttendance && (
                <DetailItem icon={Camera} label="Checkout Cam" value={selectedLog?.checkoutCam} />
              )}
              <DetailItem icon={Calendar} label="Date" value={dateValue} />
              <DetailItem icon={Clock} label="Time" value={timeValue} />
            </div>
            {isAttendance && validCaptures[currentIndex]?.description && (
              <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 break-words dark:text-amber-300">
                {validCaptures[currentIndex].description}
              </p>
            )}

            {/* Image counter footer */}
            {fullImageUrls.length > 0 && (
              <div className="mt-4 sm:mt-6 pt-4 border-t border-[var(--bd)]">
                <div className="flex items-center justify-between text-xs text-[var(--tx3)]">
                  <span>
                    Showing capture {currentIndex + 1} of {fullImageUrls.length}
                  </span>
                  {fullImageUrls.length > 1 && (
                    <span className="text-[var(--tx3)]/70">
                      Use ← → to navigate
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {fullscreen && fullImageUrls[currentIndex] && (
          <Dialog open onOpenChange={setFullscreen}>
            <DialogContent
              className="inset-0 border-0 bg-black p-0"
              closeBtn="hidden"
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                fullscreenButton.current?.focus();
              }}
            >
              <DialogHeader className="sr-only">
                <DialogTitle>Attendance capture fullscreen</DialogTitle>
              </DialogHeader>
              <ImagePreviewModal
                fullscreenOnly
                previewImage={fullImageUrls[currentIndex]}
                imageAlt={`Capture ${currentIndex + 1}`}
                hasPrevious={fullImageUrls.length > 1}
                hasNext={fullImageUrls.length > 1}
                onPrevious={fullImageUrls.length > 1 ? handlePrevious : undefined}
                onNext={fullImageUrls.length > 1 ? handleNext : undefined}
                onClose={closeFullscreen}
              />
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default memo(ActionCameraPreview);
