import { useEffect, useRef, useState } from 'react';
import { setStreamTorch, startSafeCameraStream, type CameraErrorType } from '../utils/barcodeScanner';
import { CameraPermissionRecoveryPanel } from './CameraPermissionRecoveryPanel';

interface CameraBillCaptureModalProps {
  title?: string;
  subtitle?: string;
  onCaptured: (imageBase64: string, mimeType: string) => void;
  onClose: () => void;
}

export function CameraBillCaptureModal({
  title = 'Scan Invoice Bill Live',
  subtitle = 'Point camera at full purchase bill & tap Capture',
  onCaptured,
  onClose,
}: CameraBillCaptureModalProps) {
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [retryKey, setRetryKey] = useState(0);
  const [flashOn, setFlashOn] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraErrorType, setCameraErrorType] = useState<CameraErrorType>(null);
  const [capturing, setCapturing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      stopStream();
      setCameraError(null);
      setCameraErrorType(null);
      await new Promise((r) => window.setTimeout(r, 90));
      if (cancelled) return;
      const { stream, error, errorType } = await startSafeCameraStream(facingMode);
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      if (!stream || error) {
        setCameraError(error || 'Camera unavailable here. Use "Take / Choose Photo" below.');
        setCameraErrorType(errorType);
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.setAttribute('webkit-playsinline', 'true');
        videoRef.current.muted = true;
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // onLoadedMetadata + autoplay playsInline handles recovery
        }
      }
      setCameraReady(true);
    };

    init();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [facingMode, retryKey]);

  const handleToggleFlash = async () => {
    const next = !flashOn;
    setFlashOn(next);
    await setStreamTorch(streamRef.current, next);
  };

  const handleSnapFrame = () => {
    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    setCapturing(true);

    try {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.max(1, Math.round(video.videoWidth * scale));
      const h = Math.max(1, Math.round(video.videoHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setCameraError('Could not capture frame. Try photo upload below.');
        setCapturing(false);
        return;
      }
      ctx.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      stopStream();
      onCaptured(base64, 'image/jpeg');
    } catch {
      setCameraError('Failed to capture image. Use photo button below.');
      setCapturing(false);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      stopStream();
      onCaptured(base64, file.type || 'image/jpeg');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/75 flex items-end sm:items-center justify-center p-gutter-md">
      <div className="w-full max-w-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden flex flex-col">
        <div className="px-gutter-md py-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
          <div className="min-w-0">
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface truncate">
              {title}
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label="Close bill camera"
            className="w-9 h-9 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low shrink-0"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="relative bg-dark-surface-container-lowest text-dark-on-surface min-h-72 flex flex-col justify-between p-gutter-md overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => {
              videoRef.current?.play().catch(() => {});
            }}
            className={`absolute inset-0 w-full h-full object-cover ${cameraReady ? 'opacity-95' : 'opacity-0'}`}
          />

          <div className="relative z-10 flex items-center justify-between gap-gutter-sm">
            <span className="px-gutter-sm py-gutter-xs rounded bg-black/60 font-mono text-mono-sm text-white">
              {cameraReady ? 'Live Bill Viewfinder' : 'Camera Standby'}
            </span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={handleToggleFlash}
                aria-label="Toggle flash"
                className={`w-9 h-9 rounded flex items-center justify-center border ${
                  flashOn
                    ? 'bg-dark-primary text-dark-on-primary border-dark-primary'
                    : 'bg-black/60 text-white border-white/25'
                }`}
              >
                <span className="material-symbols-outlined text-title-md">
                  {flashOn ? 'flash_on' : 'flashlight_on'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
                aria-label="Switch camera"
                className="w-9 h-9 rounded flex items-center justify-center bg-black/60 text-white border border-white/25"
              >
                <span className="material-symbols-outlined text-title-md">cameraswitch</span>
              </button>
            </div>
          </div>

          <div className="relative z-10 my-auto mx-auto w-full border-2 border-dashed border-white/75 rounded px-gutter-md py-gutter-xl flex flex-col items-center justify-center bg-black/20">
            <p className="font-mono text-mono-sm text-white text-center">
              {cameraError
                ? 'Live camera unavailable — use device camera button below'
                : 'Fit medicine rows & totals clearly inside frame'}
            </p>
          </div>
        </div>

        {cameraError && (
          <div className="p-gutter-sm">
            <CameraPermissionRecoveryPanel
              cameraError={cameraError}
              cameraErrorType={cameraErrorType}
              compact
              onOpenPhoneCamera={() => fileInputRef.current?.click()}
              onRetryCamera={() => setRetryKey((k) => k + 1)}
            />
          </div>
        )}

        <div className="p-gutter-md flex flex-col gap-gutter-sm">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFilePick}
            className="hidden"
          />

          <button
            type="button"
            disabled={!cameraReady || capturing}
            onClick={handleSnapFrame}
            className="w-full min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg flex items-center justify-center gap-gutter-xs disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              photo_camera
            </span>
            <span>{capturing ? 'Capturing...' : 'Capture & Read All Medicines'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-primary dark:text-dark-primary font-label text-label-sm flex items-center justify-center gap-gutter-xs"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              add_a_photo
            </span>
            <span>Take Photo with Device Camera / Gallery</span>
          </button>
        </div>
      </div>
    </div>
  );
}
