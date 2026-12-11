import type { BrowserMultiFormatReader } from '@zxing/browser';
import type { DecodeHintType } from '@zxing/library';

interface NativeBarcodeDetection {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeDetection[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
}

export type CameraErrorType = 'denied' | 'insecure' | 'unavailable' | 'busy' | null;

export interface SafeCameraStreamResult {
  stream: MediaStream | null;
  error: string | null;
  errorType: CameraErrorType;
}

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface CameraStreamCapabilities {
  hasTorch: boolean;
  hasZoom: boolean;
  zoomMin: number;
  zoomMax: number;
  zoomStep: number;
  supportsFocus: boolean;
}

let sharedReader: BrowserMultiFormatReader | null = null;
let zxingLoadPromise: Promise<BrowserMultiFormatReader> | null = null;
let sharedNativeDetector: NativeBarcodeDetector | null | undefined;
let sharedRoiCanvas: HTMLCanvasElement | null = null;
let sharedBandCanvas: HTMLCanvasElement | null = null;
let sharedRotateCanvas: HTMLCanvasElement | null = null;
let sharedContrastCanvas: HTMLCanvasElement | null = null;
let sharedAudioCtx: AudioContext | null = null;

async function getZxingReader(): Promise<BrowserMultiFormatReader> {
  if (sharedReader) return sharedReader;
  if (!zxingLoadPromise) {
    zxingLoadPromise = (async () => {
      const [{ BrowserMultiFormatReader: ReaderCtor }, { BarcodeFormat, DecodeHintType: Hints }] =
        await Promise.all([import('@zxing/browser'), import('@zxing/library')]);

      const hints = new Map<DecodeHintType, unknown>();
      hints.set(Hints.TRY_HARDER, true);
      const maybeAlsoInverted = (Hints as unknown as Record<string, DecodeHintType | undefined>)
        .ALSO_INVERTED;
      if (maybeAlsoInverted !== undefined) {
        hints.set(maybeAlsoInverted, true);
      }
      hints.set(Hints.POSSIBLE_FORMATS, [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
        BarcodeFormat.AZTEC,
        BarcodeFormat.PDF_417,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.ITF,
        BarcodeFormat.CODABAR,
      ]);
      sharedReader = new ReaderCtor(hints);
      return sharedReader;
    })();
  }
  return zxingLoadPromise;
}

function getNativeDetector(): NativeBarcodeDetector | null {
  if (sharedNativeDetector !== undefined) return sharedNativeDetector;
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor })
      .BarcodeDetector;
    if (!Ctor) {
      sharedNativeDetector = null;
      return null;
    }
    try {
      sharedNativeDetector = new Ctor({
        formats: [
          'qr_code',
          'data_matrix',
          'aztec',
          'pdf417',
          'ean_13',
          'ean_8',
          'upc_a',
          'upc_e',
          'code_128',
          'code_39',
          'itf',
          'codabar',
        ],
      });
    } catch {
      sharedNativeDetector = new Ctor();
    }
    return sharedNativeDetector;
  } catch {
    sharedNativeDetector = null;
    return null;
  }
}

export function isRunningInIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export type CameraPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export async function queryCameraPermissionState(): Promise<CameraPermissionState> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unknown';
    }
    const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export type MobileBrowserPlatform = 'android' | 'ios' | 'desktop';

export function detectMobileBrowserPlatform(): MobileBrowserPlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export async function listVideoInputDevices(): Promise<CameraDeviceInfo[]> {
  try {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === 'videoinput');
    return cams.map((cam, idx) => ({
      deviceId: cam.deviceId,
      label: cam.label?.trim() || `Camera ${idx + 1}`,
    }));
  } catch {
    return [];
  }
}

export function getStreamCapabilities(stream: MediaStream | null): CameraStreamCapabilities {
  const defaults: CameraStreamCapabilities = {
    hasTorch: false,
    hasZoom: false,
    zoomMin: 1,
    zoomMax: 3,
    zoomStep: 0.25,
    supportsFocus: false,
  };
  if (!stream) return defaults;
  try {
    const [track] = stream.getVideoTracks();
    if (!track || typeof track.getCapabilities !== 'function') return defaults;
    const caps = track.getCapabilities() as MediaTrackCapabilities & {
      torch?: boolean;
      zoom?: { min?: number; max?: number; step?: number };
      focusMode?: string[];
    };
    const hasZoom = Boolean(caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1);
    return {
      hasTorch: Boolean(caps.torch),
      hasZoom,
      zoomMin: caps.zoom?.min ?? 1,
      zoomMax: hasZoom ? Math.min(4, caps.zoom?.max ?? 3) : 3,
      zoomStep: caps.zoom?.step ?? 0.25,
      supportsFocus: Array.isArray(caps.focusMode) && caps.focusMode.length > 0,
    };
  } catch {
    return defaults;
  }
}

export async function triggerCameraRefocus(stream: MediaStream | null): Promise<void> {
  if (!stream) return;
  try {
    const [track] = stream.getVideoTracks();
    if (!track || typeof track.applyConstraints !== 'function') return;
    await track.applyConstraints({
      advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
    });
  } catch {
    // Ignore on cameras without programmatic focus support
  }
}

export async function setStreamZoom(stream: MediaStream | null, zoom: number): Promise<boolean> {
  if (!stream) return false;
  try {
    const [track] = stream.getVideoTracks();
    if (!track || typeof track.applyConstraints !== 'function') return false;
    const caps = getStreamCapabilities(stream);
    if (!caps.hasZoom) return false;
    const clamped = Math.max(caps.zoomMin, Math.min(caps.zoomMax, zoom));
    await track.applyConstraints({
      advanced: [{ zoom: clamped } as unknown as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export async function startSafeCameraStream(
  facingMode: 'environment' | 'user',
  preferredDeviceId?: string,
): Promise<SafeCameraStreamResult> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      stream: null,
      errorType: 'insecure',
      error: 'Live camera requires HTTPS. Use Photo Scan / Phone Camera or open over HTTPS.',
    };
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      errorType: 'unavailable',
      error: 'Live camera API unavailable here. Use Photo Scan / Phone Camera or manual lookup.',
    };
  }

  const attempts: MediaStreamConstraints[] = [];
  if (preferredDeviceId) {
    attempts.push({
      video: {
        deviceId: { exact: preferredDeviceId },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
  }
  attempts.push({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280, min: 640 },
      height: { ideal: 720, min: 480 },
    },
    audio: false,
  });
  attempts.push({
    video: { facingMode },
    audio: false,
  });
  attempts.push({
    video: true,
    audio: false,
  });

  let lastErr: unknown = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      void triggerCameraRefocus(stream);
      return { stream, error: null, errorType: null };
    } catch (err) {
      lastErr = err;
      const errName = err instanceof Error ? err.name : '';
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        return {
          stream: null,
          errorType: 'denied',
          error: isRunningInIframe()
            ? 'Camera blocked inside embedded preview. Tap "Open Phone Camera" below or open in a New Tab.'
            : 'Camera permission blocked in browser. Allow camera in site settings or tap "Open Phone Camera".',
        };
      }
      if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        // Wait briefly in case OS camera lock is releasing before next attempt
        await new Promise((r) => window.setTimeout(r, 120));
      }
    }
  }

  const finalName = lastErr instanceof Error ? lastErr.name : '';
  if (finalName === 'NotReadableError' || finalName === 'TrackStartError') {
    return {
      stream: null,
      errorType: 'busy',
      error: 'Camera is busy in another app. Close other camera apps and tap Retry, or use Photo Scan.',
    };
  }
  const msg = lastErr instanceof Error ? lastErr.message : 'Unable to open camera';
  return {
    stream: null,
    errorType: 'unavailable',
    error: `${msg}. Use Photo Scan / Phone Camera or type code manually.`,
  };
}

export async function setStreamTorch(stream: MediaStream | null, enabled: boolean): Promise<boolean> {
  if (!stream) return false;
  try {
    const [track] = stream.getVideoTracks();
    if (!track || typeof track.applyConstraints !== 'function') return false;
    await track.applyConstraints({
      advanced: [{ torch: enabled } as unknown as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export function playScanBeep(success = true): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(success ? 1320 : 420, sharedAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.08, sharedAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, sharedAudioCtx.currentTime + (success ? 0.08 : 0.16));
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start();
    osc.stop(sharedAudioCtx.currentTime + (success ? 0.085 : 0.17));
  } catch {
    // Ignore audio context restrictions
  }
}

export function triggerScanHaptic(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(45);
    }
  } catch {
    // Ignore unsupported vibration API
  }
}

async function tryZxingDecode(canvas: HTMLCanvasElement): Promise<string | null> {
  try {
    const reader = await getZxingReader();
    const res = reader.decodeFromCanvas(canvas);
    const text = res?.getText()?.trim();
    return text || null;
  } catch {
    return null;
  }
}

async function tryNativeDetect(canvas: HTMLCanvasElement): Promise<string | null> {
  const native = getNativeDetector();
  if (!native) return null;
  try {
    const results = await native.detect(canvas);
    const hit = results.find((r) => r.rawValue && r.rawValue.trim().length > 0);
    return hit?.rawValue?.trim() || null;
  } catch {
    return null;
  }
}

function drawContrastBoostedCrop(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
): HTMLCanvasElement | null {
  try {
    if (!sharedContrastCanvas) {
      sharedContrastCanvas = document.createElement('canvas');
    }
    const w = Math.max(1, Math.round(sw));
    const h = Math.max(1, Math.round(sh));
    if (sharedContrastCanvas.width !== w) sharedContrastCanvas.width = w;
    if (sharedContrastCanvas.height !== h) sharedContrastCanvas.height = h;
    const ctx = sharedContrastCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    let minLum = 255;
    let maxLum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }

    const span = Math.max(16, maxLum - minLum);
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      const stretched = Math.max(0, Math.min(255, Math.round(((lum - minLum) * 255) / span)));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }
    ctx.putImageData(imgData, 0, 0);
    return sharedContrastCanvas;
  } catch {
    return null;
  }
}

function getCenterRoiCanvas(canvas: HTMLCanvasElement, widthPct: number, heightPct: number, target: 'roi' | 'band'): HTMLCanvasElement | null {
  try {
    const holder = target === 'roi' ? (sharedRoiCanvas ??= document.createElement('canvas')) : (sharedBandCanvas ??= document.createElement('canvas'));
    const rw = Math.max(80, Math.round(canvas.width * widthPct));
    const rh = Math.max(80, Math.round(canvas.height * heightPct));
    const rx = Math.round((canvas.width - rw) / 2);
    const ry = Math.round((canvas.height - rh) / 2);
    if (holder.width !== rw) holder.width = rw;
    if (holder.height !== rh) holder.height = rh;
    const ctx = holder.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, rw, rh);
    return holder;
  } catch {
    return null;
  }
}

function getRotated90Canvas(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  try {
    if (!sharedRotateCanvas) {
      sharedRotateCanvas = document.createElement('canvas');
    }
    const rotW = canvas.height;
    const rotH = canvas.width;
    if (sharedRotateCanvas.width !== rotW) sharedRotateCanvas.width = rotW;
    if (sharedRotateCanvas.height !== rotH) sharedRotateCanvas.height = rotH;
    const rotCtx = sharedRotateCanvas.getContext('2d', { willReadFrequently: true });
    if (!rotCtx) return null;
    rotCtx.save();
    rotCtx.translate(rotW / 2, rotH / 2);
    rotCtx.rotate(Math.PI / 2);
    rotCtx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    rotCtx.restore();
    return sharedRotateCanvas;
  } catch {
    return null;
  }
}

export async function decodeBarcodeFromCanvas(
  canvas: HTMLCanvasElement,
  options?: { thorough?: boolean; passIndex?: number },
): Promise<string | null> {
  // GPU-accelerated Native BarcodeDetector (ultra-fast on Android Chrome)
  const nativeHit = await tryNativeDetect(canvas);
  if (nativeHit) return nativeHit;

  // Lightweight alternating pass mode for live video (prevents mobile UI lag!)
  if (!options?.thorough && typeof options?.passIndex === 'number') {
    const mode = options.passIndex % 4;
    if (mode === 0 && canvas.width >= 200 && canvas.height >= 200) {
      const roi = getCenterRoiCanvas(canvas, 0.72, 0.72, 'roi');
      if (roi) {
        const hit = await tryZxingDecode(roi);
        if (hit) return hit;
      }
    } else if (mode === 1 && canvas.width >= 200 && canvas.height >= 200) {
      const band = getCenterRoiCanvas(canvas, 0.84, 0.44, 'band');
      if (band) {
        const hit = await tryZxingDecode(band);
        if (hit) return hit;
      }
    } else if (mode === 2) {
      const fullHit = await tryZxingDecode(canvas);
      if (fullHit) return fullHit;
    } else {
      const rot = getRotated90Canvas(canvas);
      if (rot) {
        const rotNative = await tryNativeDetect(rot);
        if (rotNative) return rotNative;
        const rotZxing = await tryZxingDecode(rot);
        if (rotZxing) return rotZxing;
      }
    }
    return null;
  }

  // Thorough multi-pass mode (for still photos / Snap & AI Read)
  if (canvas.width >= 200 && canvas.height >= 200) {
    const roi = getCenterRoiCanvas(canvas, 0.72, 0.72, 'roi');
    if (roi) {
      const roiHit = await tryZxingDecode(roi);
      if (roiHit) return roiHit;
    }
  }

  const fullHit = await tryZxingDecode(canvas);
  if (fullHit) return fullHit;

  if (canvas.width >= 200 && canvas.height >= 200) {
    const band = getCenterRoiCanvas(canvas, 0.82, 0.48, 'band');
    if (band) {
      const bandHit = await tryZxingDecode(band);
      if (bandHit) return bandHit;
    }
  }

  const rot = getRotated90Canvas(canvas);
  if (rot) {
    const rotNative = await tryNativeDetect(rot);
    if (rotNative) return rotNative;
    const rotZxing = await tryZxingDecode(rot);
    if (rotZxing) return rotZxing;
  }

  if (options?.thorough) {
    const contrastRoi = drawContrastBoostedCrop(
      canvas,
      Math.round(canvas.width * 0.1),
      Math.round(canvas.height * 0.1),
      Math.round(canvas.width * 0.8),
      Math.round(canvas.height * 0.8),
    );
    if (contrastRoi) {
      const cNative = await tryNativeDetect(contrastRoi);
      if (cNative) return cNative;
      const cZxing = await tryZxingDecode(contrastRoi);
      if (cZxing) return cZxing;
    }

    if (sharedRotateCanvas && sharedRotateCanvas.width > 0) {
      const contrastRot = drawContrastBoostedCrop(
        sharedRotateCanvas,
        0,
        0,
        sharedRotateCanvas.width,
        sharedRotateCanvas.height,
      );
      if (contrastRot) {
        const crZxing = await tryZxingDecode(contrastRot);
        if (crZxing) return crZxing;
      }
    }
  }

  return null;
}

export async function decodeBarcodeFromVideo(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
  options?: { thorough?: boolean; passIndex?: number; digitalZoom?: number },
): Promise<string | null> {
  if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }

  const zoom = Math.max(1, Math.min(3.5, options?.digitalZoom ?? 1));
  const srcW = Math.round(video.videoWidth / zoom);
  const srcH = Math.round(video.videoHeight / zoom);
  const srcX = Math.round((video.videoWidth - srcW) / 2);
  const srcY = Math.round((video.videoHeight - srcH) / 2);

  const maxDim = options?.thorough ? 1440 : 760;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;

  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, srcX, srcY, srcW, srcH, 0, 0, w, h);
  return decodeBarcodeFromCanvas(scratchCanvas, options);
}

export async function decodeBarcodeFromFile(file: File): Promise<string | null> {
  let bitmap: ImageBitmap | null = null;
  const objectUrl = URL.createObjectURL(file);
  try {
    let srcW = 640;
    let srcH = 480;
    let drawSource: CanvasImageSource | null = null;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        srcW = bitmap.width;
        srcH = bitmap.height;
        drawSource = bitmap;
      } catch {
        bitmap = null;
      }
    }

    if (!drawSource) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = objectUrl;
      });
      srcW = img.naturalWidth || 640;
      srcH = img.naturalHeight || 480;
      drawSource = img;
    }

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(drawSource, 0, 0, w, h);
    return await decodeBarcodeFromCanvas(canvas, { thorough: true });
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fileToCompressedBase64(
  file: File,
  maxDim = 1280,
): Promise<{ imageBase64: string; mimeType: string } | null> {
  let bitmap: ImageBitmap | null = null;
  const objectUrl = URL.createObjectURL(file);
  try {
    let srcW = 640;
    let srcH = 480;
    let drawSource: CanvasImageSource | null = null;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        srcW = bitmap.width;
        srcH = bitmap.height;
        drawSource = bitmap;
      } catch {
        bitmap = null;
      }
    }

    if (!drawSource) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = objectUrl;
      });
      srcW = img.naturalWidth || 640;
      srcH = img.naturalHeight || 480;
      drawSource = img;
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(drawSource, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const imageBase64 = dataUrl.split(',')[1] || '';
    if (!imageBase64) return null;
    return { imageBase64, mimeType: 'image/jpeg' };
  } catch {
    return null;
  } finally {
    bitmap?.close?.();
    URL.revokeObjectURL(objectUrl);
  }
}

export function videoFrameToBase64(
  video: HTMLVideoElement,
  maxDim = 1280,
): { imageBase64: string; mimeType: string } | null {
  if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const imageBase64 = dataUrl.split(',')[1] || '';
  if (!imageBase64) return null;
  return { imageBase64, mimeType: 'image/jpeg' };
}
