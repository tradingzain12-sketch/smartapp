import { useCallback, useEffect, useRef, useState } from 'react';
import {
  decodeBarcodeFromFile,
  decodeBarcodeFromVideo,
  fileToCompressedBase64,
  getStreamCapabilities,
  listVideoInputDevices,
  playScanBeep,
  setStreamTorch,
  setStreamZoom,
  startSafeCameraStream,
  triggerCameraRefocus,
  triggerScanHaptic,
  videoFrameToBase64,
  type CameraDeviceInfo,
  type CameraErrorType,
  type CameraStreamCapabilities,
} from '../utils/barcodeScanner';
import { CameraPermissionRecoveryPanel } from './CameraPermissionRecoveryPanel';

export interface SmartLiveScannerProps {
  modeLabel?: string;
  autoStart?: boolean;
  startSignal?: number;
  initialContinuous?: boolean;
  allowContinuousToggle?: boolean;
  showTestScanButton?: boolean;
  testScanLabel?: string;
  footerHint?: string;
  onDetected: (code: string) => void;
  onAiImageDetected?: (payload: { imageBase64: string; mimeType: string }) => Promise<boolean>;
  onStatusUpdate?: (msg: { ok: boolean; text: string }) => void;
  onQuickTestScan?: () => void;
  onCameraActiveChange?: (active: boolean) => void;
}

export function SmartLiveScanner({
  modeLabel = 'Smart Barcode & QR Scanner',
  autoStart = false,
  startSignal = 0,
  initialContinuous = false,
  allowContinuousToggle = true,
  showTestScanButton = false,
  testScanLabel = 'Demo Scan',
  footerHint = 'F2 Search · F9 Bill',
  onDetected,
  onAiImageDetected,
  onStatusUpdate,
  onQuickTestScan,
  onCameraActiveChange,
}: SmartLiveScannerProps) {
  const [cameraActive, setCameraActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [caps, setCaps] = useState<CameraStreamCapabilities>({
    hasTorch: false,
    hasZoom: false,
    zoomMin: 1,
    zoomMax: 3,
    zoomStep: 0.25,
    supportsFocus: false,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [flashOn, setFlashOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [continuousMode, setContinuousMode] = useState(initialContinuous);
  const [expanded, setExpanded] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraErrorType, setCameraErrorType] = useState<CameraErrorType>(null);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [localBanner, setLocalBanner] = useState<string | null>(null);
  const [focusPulse, setFocusPulse] = useState(false);
  const [scanFlash, setScanFlash] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shutterInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const decodingRef = useRef(false);
  const passCounterRef = useRef(0);
  const lastHitRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const continuousRef = useRef(continuousMode);
  continuousRef.current = continuousMode;

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onStatusRef = useRef(onStatusUpdate);
  onStatusRef.current = onStatusUpdate;
  const onActiveChangeRef = useRef(onCameraActiveChange);
  onActiveChangeRef.current = onCameraActiveChange;

  const notify = useCallback((ok: boolean, text: string) => {
    setLocalBanner(ok ? null : text);
    onStatusRef.current?.({ ok, text });
  }, []);

  const stopStreamCompletely = useCallback(async () => {
    requestSeqRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // Ignore pause errors
      }
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setCameraActive(false);
      setStarting(false);
      setFlashOn(false);
      onActiveChangeRef.current?.(false);
    }
  }, []);

  const attachAndPlayVideo = useCallback(async (stream: MediaStream): Promise<boolean> => {
    const video = videoRef.current;
    if (!video) return false;
    video.setAttribute('playsinline', 'true');
    video.setAttribute('webkit-playsinline', 'true');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    try {
      await video.play();
    } catch {
      // Wait for loadedmetadata below
    }

    if (video.videoWidth > 0 && video.readyState >= 2) {
      return true;
    }

    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('canplay', onMeta);
        resolve();
      };
      const onMeta = () => {
        video.play().catch(() => {});
        done();
      };
      video.addEventListener('loadedmetadata', onMeta);
      video.addEventListener('canplay', onMeta);
      window.setTimeout(done, 1100);
    });

    return Boolean(video.srcObject === stream);
  }, []);

  const startCamera = useCallback(
    async (opts?: { facing?: 'environment' | 'user'; deviceId?: string }) => {
      const targetFacing = opts?.facing ?? facingMode;
      const targetDevice = opts?.deviceId !== undefined ? opts.deviceId : selectedDeviceId;

      await stopStreamCompletely();
      const mySeq = requestSeqRef.current;

      if (mountedRef.current) {
        setStarting(true);
        setCameraError(null);
        setCameraErrorType(null);
        setLocalBanner(null);
      }

      // Brief pause lets Android camera HAL release previous lock cleanly
      await new Promise((r) => window.setTimeout(r, 90));
      if (!mountedRef.current || mySeq !== requestSeqRef.current) return;

      const result = await startSafeCameraStream(targetFacing, targetDevice || undefined);
      if (!mountedRef.current || mySeq !== requestSeqRef.current) {
        result.stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!result.stream || result.error) {
        setStarting(false);
        setCameraActive(false);
        setCameraError(result.error || 'Camera unavailable — tap Open Phone Camera below.');
        setCameraErrorType(result.errorType);
        onActiveChangeRef.current?.(false);
        notify(false, result.error || 'Camera permission needed or blocked');
        return;
      }

      streamRef.current = result.stream;
      const streamCaps = getStreamCapabilities(result.stream);
      setCaps(streamCaps);
      await attachAndPlayVideo(result.stream);

      if (!mountedRef.current || mySeq !== requestSeqRef.current) {
        result.stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // Refresh labeled lens list after permission is granted
      listVideoInputDevices().then((cams) => {
        if (mountedRef.current && cams.length > 0) {
          setDevices(cams);
        }
      });

      if (zoomRef.current > 1 && streamCaps.hasZoom) {
        void setStreamZoom(result.stream, zoomRef.current);
      }

      setStarting(false);
      setCameraActive(true);
      onActiveChangeRef.current?.(true);
      notify(true, `Live scanner ready (${targetFacing === 'environment' ? 'Rear' : 'Front'})`);
    },
    [attachAndPlayVideo, facingMode, notify, selectedDeviceId, stopStreamCompletely],
  );

  // Auto-start when requested (e.g. BarcodeScannerModal)
  useEffect(() => {
    mountedRef.current = true;
    if (autoStart) {
      void startCamera();
    }
    return () => {
      mountedRef.current = false;
      void stopStreamCompletely();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External start signal (e.g. clicking "Scan Barcode" or "Scan QR" launcher button)
  const prevSignalRef = useRef(startSignal);
  useEffect(() => {
    if (startSignal !== prevSignalRef.current) {
      prevSignalRef.current = startSignal;
      if (!cameraActive && !starting) {
        void startCamera();
      }
    }
  }, [cameraActive, startCamera, startSignal, starting]);

  const handleCodeMatched = useCallback(
    (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!cleaned) return;
      const now = Date.now();
      if (cleaned === lastHitRef.current.code && now - lastHitRef.current.at < 1800) {
        return;
      }
      lastHitRef.current = { code: cleaned, at: now };

      if (soundRef.current) {
        playScanBeep(true);
      }
      triggerScanHaptic();
      setScanFlash(true);
      window.setTimeout(() => {
        if (mountedRef.current) setScanFlash(false);
      }, 260);

      if (!continuousRef.current) {
        void stopStreamCompletely();
      }
      onDetectedRef.current(cleaned);
    },
    [stopStreamCompletely],
  );

  // High-speed alternating-pass decode loop (zero main-thread freeze on Android)
  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let timerId: number | null = null;

    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
    }

    const tick = async () => {
      if (cancelled || !mountedRef.current) return;
      if (!decodingRef.current && videoRef.current && canvasRef.current) {
        decodingRef.current = true;
        try {
          const passIdx = passCounterRef.current;
          passCounterRef.current += 1;
          const digitalZoom = caps.hasZoom ? 1 : zoomRef.current;
          const code = await decodeBarcodeFromVideo(videoRef.current, canvasRef.current, {
            passIndex: passIdx,
            digitalZoom,
          });
          if (code && !cancelled && mountedRef.current) {
            handleCodeMatched(code);
            if (!continuousRef.current) return;
          }
        } finally {
          decodingRef.current = false;
        }
      }
      if (!cancelled && mountedRef.current) {
        timerId = window.setTimeout(tick, 155);
      }
    };

    timerId = window.setTimeout(tick, 180);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [cameraActive, caps.hasZoom, handleCodeMatched]);

  const handleToggleCamera = () => {
    if (cameraActive || starting) {
      void stopStreamCompletely();
      notify(true, 'Camera paused · Tap Scan to resume');
    } else {
      void startCamera();
    }
  };

  const handleFlipCamera = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    setSelectedDeviceId('');
    void startCamera({ facing: nextFacing, deviceId: '' });
  };

  const handleCycleOrPickDevice = (nextDeviceId: string) => {
    setSelectedDeviceId(nextDeviceId);
    void startCamera({ deviceId: nextDeviceId });
  };

  const handleZoomChange = (nextZoom: number) => {
    setZoom(nextZoom);
    if (streamRef.current && caps.hasZoom) {
      void setStreamZoom(streamRef.current, nextZoom);
    }
  };

  const handleToggleFlash = async () => {
    const next = !flashOn;
    const applied = await setStreamTorch(streamRef.current, next);
    setFlashOn(applied ? next : false);
    if (!applied && next) {
      setLocalBanner('Flashlight hardware unavailable on this lens — use good room lighting.');
    }
  };

  const handleTapToFocus = () => {
    setFocusPulse(true);
    window.setTimeout(() => {
      if (mountedRef.current) setFocusPulse(false);
    }, 500);
    if (streamRef.current) {
      void triggerCameraRefocus(streamRef.current);
    } else if (!cameraActive && !starting) {
      void startCamera();
    }
  };

  const defaultAiFrameEnrich = async (payload: {
    imageBase64: string;
    mimeType: string;
  }): Promise<boolean> => {
    try {
      const resp = await fetch('/api/product/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) return false;
      const data = (await resp.json()) as { ean13?: string; brandName?: string };
      const hit = (data.ean13 || '').trim() || (data.brandName || '').trim();
      if (!hit) return false;
      handleCodeMatched(hit);
      return true;
    } catch {
      return false;
    }
  };

  const handleSnapAndAiRead = async () => {
    if (!videoRef.current || !cameraActive || busyPhoto) return;
    setBusyPhoto(true);
    setLocalBanner('Reading sharp frame + AI Vision...');
    try {
      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const thoroughHit = await decodeBarcodeFromVideo(videoRef.current, canvasRef.current, {
        thorough: true,
        digitalZoom: caps.hasZoom ? 1 : zoom,
      });
      if (thoroughHit) {
        setLocalBanner(null);
        handleCodeMatched(thoroughHit);
        return;
      }
      const frame = videoFrameToBase64(videoRef.current, 1280);
      if (frame) {
        const handled = onAiImageDetected
          ? await onAiImageDetected(frame)
          : await defaultAiFrameEnrich(frame);
        if (handled) {
          setLocalBanner(null);
          if (soundRef.current) playScanBeep(true);
          triggerScanHaptic();
          if (!continuousRef.current) {
            void stopStreamCompletely();
          }
          return;
        }
      }
      setLocalBanner('Hold closer with steady light and tap Snap & AI Read again.');
    } finally {
      if (mountedRef.current) setBusyPhoto(false);
    }
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busyPhoto) return;
    setBusyPhoto(true);
    setLocalBanner('Scanning barcode / QR from photo...');
    try {
      const code = await decodeBarcodeFromFile(file);
      if (code) {
        setLocalBanner(null);
        handleCodeMatched(code);
        return;
      }
      setLocalBanner('Barcode faint — reading pack & digits with AI Vision...');
      const compressed = await fileToCompressedBase64(file, 1280);
      if (compressed) {
        const handled = onAiImageDetected
          ? await onAiImageDetected(compressed)
          : await defaultAiFrameEnrich(compressed);
        if (handled) {
          setLocalBanner(null);
          if (soundRef.current) playScanBeep(true);
          triggerScanHaptic();
          return;
        }
      }
      setLocalBanner('No clear barcode or label read. Try brighter light or enter code below.');
    } finally {
      if (mountedRef.current) setBusyPhoto(false);
    }
  };

  const previewScale = !caps.hasZoom && zoom > 1 ? zoom : 1;

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-[80] bg-black flex flex-col justify-between'
          : 'relative bg-dark-surface-container-lowest text-dark-on-surface flex flex-col justify-between overflow-hidden'
      }
    >
      {/* Hidden native mobile camera & gallery triggers (always work even if live WebRTC blocked) */}
      <input
        ref={shutterInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoFileChange}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoFileChange}
        className="hidden"
      />

      {/* Viewfinder Canvas */}
      <div
        className={`relative w-full overflow-hidden flex flex-col justify-between gap-2 p-gutter-md ${
          expanded ? 'flex-1 min-h-0' : 'min-h-60'
        }`}
      >
        {/* Always mounted video element for instant mobile Safari/Chrome playback */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={() => {
            videoRef.current?.play().catch(() => {});
          }}
          style={
            previewScale > 1
              ? { transform: `scale(${previewScale})`, transformOrigin: 'center center' }
              : undefined
          }
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
            cameraActive ? 'opacity-95' : 'opacity-0 pointer-events-none'
          }`}
        />

        {/* Green confirmation flash on successful scan */}
        {scanFlash && (
          <div className="absolute inset-0 bg-emerald-400/25 border-4 border-emerald-400 pointer-events-none z-20" />
        )}

        {/* Top Control Strip */}
        <div className="relative z-10 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleToggleCamera}
            disabled={starting}
            className="min-h-11 px-3 rounded bg-black/70 text-white border border-white/25 font-label text-label-sm inline-flex items-center gap-1.5 hover:bg-black/85 disabled:opacity-60"
          >
            <span
              className={`material-symbols-outlined text-title-md ${
                cameraActive ? 'text-emerald-400' : 'text-dark-primary'
              }`}
              aria-hidden="true"
            >
              {starting
                ? 'hourglass_top'
                : cameraActive
                  ? 'stop_circle'
                  : cameraError
                    ? 'no_photography'
                    : 'videocam'}
            </span>
            <span>
              {starting
                ? 'Opening...'
                : cameraActive
                  ? `Stop (${facingMode === 'environment' ? 'Rear' : 'Front'})`
                  : cameraError
                    ? 'Retry Camera'
                    : 'Start Live Scan'}
            </span>
          </button>

          <div className="flex items-center gap-1.5">
            {allowContinuousToggle && (
              <button
                type="button"
                onClick={() => setContinuousMode((v) => !v)}
                title="Toggle single scan vs rapid multi-item scan"
                className={`min-h-11 px-2.5 rounded border font-label text-xs inline-flex items-center gap-1 ${
                  continuousMode
                    ? 'bg-dark-primary text-dark-on-primary border-dark-primary'
                    : 'bg-black/70 text-white border-white/25'
                }`}
              >
                <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                  all_inclusive
                </span>
                <span className="hidden sm:inline">{continuousMode ? 'Multi' : 'Single'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              aria-label={soundEnabled ? 'Mute beep' : 'Enable beep'}
              className="w-11 h-11 rounded bg-black/70 text-white border border-white/25 inline-flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                {soundEnabled ? 'volume_up' : 'volume_off'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleFlash}
              aria-label="Toggle flashlight"
              className={`w-11 h-11 rounded border inline-flex items-center justify-center ${
                flashOn
                  ? 'bg-dark-primary text-dark-on-primary border-dark-primary'
                  : 'bg-black/70 text-white border-white/25'
              }`}
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                {flashOn ? 'flash_on' : 'flashlight_on'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleFlipCamera}
              aria-label="Switch front or rear camera"
              className="w-11 h-11 rounded bg-black/70 text-white border border-white/25 inline-flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                cameraswitch
              </span>
            </button>

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? 'Exit fullscreen scanner' : 'Expand fullscreen scanner'}
              className="w-11 h-11 rounded bg-black/70 text-white border border-white/25 inline-flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                {expanded ? 'close_fullscreen' : 'open_in_full'}
              </span>
            </button>
          </div>
        </div>

        {/* Multi-lens selector when Android exposes rear main/macro/wide sensors */}
        {cameraActive && devices.length > 1 && (
          <div className="relative z-10 flex items-center gap-2">
            <label className="flex items-center gap-1.5 bg-black/70 border border-white/20 rounded px-2 py-1 text-xs text-white max-w-full">
              <span className="material-symbols-outlined text-title-sm shrink-0" aria-hidden="true">
                camera
              </span>
              <select
                value={selectedDeviceId}
                onChange={(e) => handleCycleOrPickDevice(e.target.value)}
                aria-label="Select camera lens"
                className="bg-transparent text-white text-xs focus:outline-none max-w-48 truncate"
              >
                <option value="" className="text-black">
                  Auto Lens ({facingMode === 'environment' ? 'Rear' : 'Front'})
                </option>
                {devices.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId} className="text-black">
                    {cam.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {/* Center Reticle OR Permission Recovery Panel */}
        {cameraError && !cameraActive ? (
          <div className="relative z-10 my-auto w-full">
            <CameraPermissionRecoveryPanel
              cameraError={cameraError}
              cameraErrorType={cameraErrorType}
              busy={busyPhoto}
              compact={!expanded}
              onOpenPhoneCamera={() => shutterInputRef.current?.click()}
              onRetryCamera={() => void startCamera()}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={handleTapToFocus}
            className={`relative z-10 my-auto mx-auto w-full max-w-xs border-2 rounded-lg px-gutter-md py-gutter-lg flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              focusPulse
                ? 'border-emerald-400 bg-black/45'
                : cameraActive
                  ? 'border-dark-primary bg-black/25'
                  : 'border-white/35 bg-black/45 hover:border-dark-primary'
            }`}
          >
            <div className="w-full h-0.5 bg-dark-primary/90" />
            <p className="font-mono text-mono-sm text-white text-center">
              {cameraActive
                ? 'Hold barcode / QR inside frame · Tap to refocus'
                : `Tap to start ${modeLabel}`}
            </p>
            {cameraActive && zoom > 1 && (
              <span className="font-mono text-xs text-dark-primary tabular-nums">
                Zoom {zoom.toFixed(1)}x
              </span>
            )}
          </button>
        )}

        {/* Zoom + AI / Shutter Bottom Action Bar */}
        <div className="relative z-10 flex flex-col gap-2">
          {cameraActive && (
            <div className="flex items-center justify-between gap-2 bg-black/65 border border-white/15 rounded px-2.5 py-1.5">
              <span className="font-mono text-xs text-white/85 shrink-0 tabular-nums">
                Zoom {zoom.toFixed(1)}x
              </span>
              <div className="flex items-center gap-1">
                {[1, 1.5, 2, 3].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleZoomChange(preset)}
                    className={`min-h-8 px-2 rounded font-mono text-xs tabular-nums ${
                      Math.abs(zoom - preset) < 0.2
                        ? 'bg-dark-primary text-dark-on-primary'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {preset}x
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-mono text-xs text-white/75">{footerHint}</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {cameraActive && (
                <button
                  type="button"
                  disabled={busyPhoto}
                  onClick={handleSnapAndAiRead}
                  className="min-h-11 px-3 rounded bg-dark-primary text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    auto_awesome
                  </span>
                  <span>{busyPhoto ? 'Reading...' : 'Snap & AI Read'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busyPhoto}
                onClick={() => shutterInputRef.current?.click()}
                className="min-h-11 px-3 rounded bg-black/75 text-white border border-white/25 font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                  photo_camera
                </span>
                <span>{busyPhoto ? 'Scanning...' : 'Phone Camera'}</span>
              </button>

              <button
                type="button"
                disabled={busyPhoto}
                onClick={() => galleryInputRef.current?.click()}
                aria-label="Pick barcode photo from gallery"
                className="min-h-11 px-2.5 rounded bg-black/75 text-white border border-white/25 font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                  image
                </span>
                <span className="hidden sm:inline">Gallery</span>
              </button>

              {showTestScanButton && onQuickTestScan && (
                <button
                  type="button"
                  onClick={onQuickTestScan}
                  className="min-h-11 px-3 rounded bg-dark-secondary text-dark-on-secondary font-label text-label-sm inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    barcode_scanner
                  </span>
                  <span>{testScanLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {localBanner && (
        <div className="px-gutter-md py-2 bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-body text-xs">
          {localBanner}
        </div>
      )}
    </div>
  );
}
