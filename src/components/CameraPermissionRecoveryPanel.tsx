import { useEffect, useState } from 'react';
import {
  detectMobileBrowserPlatform,
  isRunningInIframe,
  queryCameraPermissionState,
  type CameraErrorType,
  type CameraPermissionState,
} from '../utils/barcodeScanner';

interface CameraPermissionRecoveryPanelProps {
  cameraError: string;
  cameraErrorType?: CameraErrorType;
  busy?: boolean;
  compact?: boolean;
  onOpenPhoneCamera: () => void;
  onRetryCamera: () => void;
}

export function CameraPermissionRecoveryPanel({
  cameraError,
  cameraErrorType = 'denied',
  busy = false,
  compact = false,
  onOpenPhoneCamera,
  onRetryCamera,
}: CameraPermissionRecoveryPanelProps) {
  const [permState, setPermState] = useState<CameraPermissionState>('unknown');
  const [showSteps, setShowSteps] = useState(cameraErrorType === 'denied');
  const platform = detectMobileBrowserPlatform();
  const inIframe = isRunningInIframe();

  useEffect(() => {
    let active = true;
    queryCameraPermissionState().then((state) => {
      if (active) {
        setPermState(state);
        if (state === 'denied') setShowSteps(true);
      }
    });
    return () => {
      active = false;
    };
  }, [cameraError, cameraErrorType]);

  const handleCheckAndRetry = async () => {
    const latest = await queryCameraPermissionState();
    setPermState(latest);
    onRetryCamera();
  };

  const isDenied = cameraErrorType === 'denied' || permState === 'denied';

  return (
    <div
      className={`rounded border border-dark-warning/60 bg-dark-surface-container-low/95 text-white flex flex-col gap-gutter-xs ${
        compact ? 'p-gutter-sm' : 'p-gutter-md'
      }`}
    >
      <div className="flex items-start justify-between gap-2 text-left">
        <div className="flex items-start gap-2 min-w-0">
          <span
            className="material-symbols-outlined text-title-lg text-dark-warning shrink-0 mt-0.5"
            aria-hidden="true"
          >
            {isDenied ? 'no_photography' : 'videocam_off'}
          </span>
          <div className="min-w-0">
            <p className="font-label text-label-sm text-dark-warning">
              {isDenied
                ? permState === 'granted'
                  ? 'Camera Permission Allowed — Tap Retry or Reload'
                  : 'Camera Access Denied on Browser'
                : 'Live Camera Unavailable'}
            </p>
            <p className="font-body text-body-md text-white/90">{cameraError}</p>
          </div>
        </div>
        {isDenied && (
          <button
            type="button"
            onClick={() => setShowSteps((s) => !s)}
            className="min-h-8 px-2 rounded border border-white/25 text-xs font-label shrink-0 hover:bg-white/10"
          >
            {showSteps ? 'Hide Guide' : 'How to Allow'}
          </button>
        )}
      </div>

      {/* Step-by-Step Mobile Unlock Guide */}
      {isDenied && showSteps && (
        <div className="rounded bg-black/45 border border-white/15 p-gutter-sm text-left flex flex-col gap-1.5 text-xs leading-relaxed">
          {inIframe ? (
            <p className="text-dark-primary font-label">
              1. Embedded preview mein browser camera block karta hai — neeche &quot;Open New Tab&quot; par tap karke Chrome/Safari mein directly kholein.
            </p>
          ) : platform === 'ios' ? (
            <>
              <p className="font-label text-dark-primary">iPhone / iPad Safari mein Camera Allow karein:</p>
              <p>1. Address bar mein <strong>AA</strong> ya <strong>Puzzle/Tune</strong> icon dabayein.</p>
              <p>2. <strong>Website Settings</strong> → <strong>Camera</strong> ko <strong>Allow</strong> karein.</p>
              <p>3. Neeche <strong>Reload App</strong> dabayein. (Ya iPhone Settings → Safari → Camera → Allow)</p>
            </>
          ) : (
            <>
              <p className="font-label text-dark-primary">Mobile Chrome mein Camera Allow karne ka tareeqa:</p>
              <p>1. Upar address bar ke left par <strong>Lock 🔒 / Tune sliders</strong> icon tap karein.</p>
              <p>2. <strong>Permissions</strong> → <strong>Camera</strong> ko <strong>Allow</strong> par switch karein.</p>
              <p>3. Agar wahan option na aaye: Chrome <strong>⋮ Settings → Site settings → Camera → Blocked</strong> mein is website ko Allow karein, phir <strong>Reload App</strong> dabayein.</p>
            </>
          )}
          <p className="text-white/75">
            Instant Shortcut: Neeche <strong>Open Phone Camera</strong> bina browser permission ke bhi direct scan chalata hai.
          </p>
        </div>
      )}

      {/* Primary Recovery Actions (>= 44px touch targets) */}
      <div className="flex items-center justify-center gap-gutter-xs flex-wrap pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onOpenPhoneCamera}
          className="min-h-11 px-gutter-md rounded bg-dark-primary text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
            photo_camera
          </span>
          <span>{busy ? 'Scanning...' : 'Open Phone Camera'}</span>
        </button>
        <button
          type="button"
          onClick={handleCheckAndRetry}
          className="min-h-11 px-gutter-md rounded bg-dark-surface-container-high text-white border border-white/25 font-label text-label-sm inline-flex items-center gap-1"
        >
          <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
            refresh
          </span>
          <span>Retry Permission</span>
        </button>
        {isDenied && (
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') window.location.reload();
            }}
            className="min-h-11 px-gutter-md rounded bg-dark-surface-container-high text-white border border-white/25 font-label text-label-sm inline-flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
              restart_alt
            </span>
            <span>Reload App</span>
          </button>
        )}
        {inIframe && typeof window !== 'undefined' && (
          <a
            href={window.location.href}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-11 px-gutter-md rounded bg-dark-surface-container-high text-dark-primary border border-dark-primary/50 font-label text-label-sm inline-flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
              open_in_new
            </span>
            <span>Open New Tab</span>
          </a>
        )}
      </div>
    </div>
  );
}
