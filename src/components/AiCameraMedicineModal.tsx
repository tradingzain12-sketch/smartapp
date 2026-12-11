import { useEffect, useMemo, useRef, useState } from 'react';
import type { BusinessCategory, Product } from '../types';
import { setStreamTorch, startSafeCameraStream, type CameraErrorType } from '../utils/barcodeScanner';
import { CameraPermissionRecoveryPanel } from './CameraPermissionRecoveryPanel';
import { normalizeDosageForm, normalizeExpiryDate } from '../utils/qrParsers';
import { evaluateProductStatus, getCategoryMeta, PHARMACY_COSMETIC_FORMS } from '../utils/inventoryIntelligence';

type PhotoSlotKey = 'front' | 'back' | 'barcode';

interface CapturedSlot {
  label: PhotoSlotKey;
  base64: string;
  mimeType: string;
  previewUrl: string;
}

interface AiCameraExtractionResult {
  brandName?: string;
  genericName?: string;
  strength?: string;
  manufacturer?: string;
  dosageForm?: string;
  stripsPerBox?: number;
  tabsPerStrip?: number;
  printedMrp?: number;
  buyPriceEstimate?: number;
  batchNumber?: string;
  expiryDate?: string;
  barcodeNumber?: string;
  unverifiedFields?: string[];
  warnings?: string[];
}

interface AiCameraMedicineModalProps {
  businessCategory?: BusinessCategory;
  onSaveProduct: (product: Omit<Product, 'id' | 'ownerId' | 'storeId'>) => Promise<void>;
  onClose: () => void;
}

function getUnitMeta(form: string, fallbackCatMeta: ReturnType<typeof getCategoryMeta>): { unitLabel: string; singleUnitName: string } {
  switch (form) {
    case 'Capsule':
      return { unitLabel: 'Caps', singleUnitName: 'Cap' };
    case 'Tablet':
      return { unitLabel: 'Tabs', singleUnitName: 'Tab' };
    case 'Suspension':
    case 'Syrup':
    case 'Drops':
    case 'Serum / Bottle':
    case 'Perfume / Mist':
    case 'Face Wash / Cleanser':
      return { unitLabel: 'Bottles', singleUnitName: 'Bottle' };
    case 'Injection':
      return { unitLabel: 'Vials', singleUnitName: 'Vial' };
    case 'Cream':
    case 'Cream / Ointment':
    case 'Cream / Tube':
    case 'Sunblock / Lotion':
      return { unitLabel: 'Tubes', singleUnitName: 'Tube' };
    default:
      return {
        unitLabel: fallbackCatMeta.unitLabel || 'Pcs',
        singleUnitName: fallbackCatMeta.singleUnitName || 'Pc',
      };
  }
}

export function AiCameraMedicineModal({
  businessCategory = 'Pharmacy',
  onSaveProduct,
  onClose,
}: AiCameraMedicineModalProps) {
  const categoryMeta = useMemo(() => getCategoryMeta(businessCategory), [businessCategory]);
  const [department, setDepartment] = useState<'Medicines' | 'Cosmetics'>('Medicines');
  const [activeSlot, setActiveSlot] = useState<PhotoSlotKey>('front');
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlotKey, CapturedSlot>>>({});
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [retryKey, setRetryKey] = useState(0);
  const [flashOn, setFlashOn] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraErrorType, setCameraErrorType] = useState<CameraErrorType>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [hasAnalyzed, setHasAnalyzed] = useState(false);
  const [saving, setSaving] = useState(false);

  // Extracted editable fields
  const [brandName, setBrandName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablet');
  const [stripsPerBox, setStripsPerBox] = useState<number>(0);
  const [tabsPerStrip, setTabsPerStrip] = useState<number>(0);
  const [boxesOnHand, setBoxesOnHand] = useState<number>(1);
  const [retailPrice, setRetailPrice] = useState<number>(0);
  const [buyPrice, setBuyPrice] = useState<number>(0);
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [barcodeNumber, setBarcodeNumber] = useState('');
  const [unverifiedFields, setUnverifiedFields] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [userConfirmed, setUserConfirmed] = useState(false);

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
    if (hasAnalyzed) {
      stopStream();
      return;
    }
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
        setCameraError(error || 'Camera unavailable here. Use "Upload / Take Photo" below.');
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
          // playsInline + onLoadedMetadata handles autoplay
        }
      }
      setCameraReady(true);
    };

    init();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [facingMode, hasAnalyzed, retryKey]);

  const handleToggleFlash = async () => {
    const next = !flashOn;
    setFlashOn(next);
    await setStreamTorch(streamRef.current, next);
  };

  const storeSlotPhoto = (slot: PhotoSlotKey, base64: string, mimeType: string) => {
    const previewUrl = `data:${mimeType};base64,${base64}`;
    setPhotos((prev) => ({
      ...prev,
      [slot]: { label: slot, base64, mimeType, previewUrl },
    }));
    // Advance slot cleanly to guide multi-angle capture
    if (slot === 'front') setActiveSlot('back');
    else if (slot === 'back') setActiveSlot('barcode');
  };

  const handleSnapFrame = () => {
    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    storeSlotPhoto(activeSlot, base64, 'image/jpeg');
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      storeSlotPhoto(activeSlot, base64, file.type || 'image/jpeg');
    };
    reader.readAsDataURL(file);
  };

  const photoList = (['front', 'back', 'barcode'] as PhotoSlotKey[])
    .map((k) => photos[k])
    .filter((v): v is CapturedSlot => Boolean(v));

  const handleAnalyzePhotos = async () => {
    if (photoList.length === 0 || analyzing) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const resp = await fetch('/api/product/ai-camera-entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: businessCategory,
          images: photoList.map((p) => ({
            label: p.label,
            imageBase64: p.base64,
            mimeType: p.mimeType,
          })),
        }),
      });
      const data = (await resp.json()) as AiCameraExtractionResult & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'AI pack scan failed');
      }

      const normForm = normalizeDosageForm(data.dosageForm) || categoryMeta.defaultForm || 'Tablet';
      const combinedName = [data.brandName?.trim(), data.strength?.trim()]
        .filter((v, idx, arr) => Boolean(v) && !(idx === 1 && arr[0]?.toLowerCase().includes(v!.toLowerCase())))
        .join(' ');

      setBrandName(combinedName || '');
      setGenericName((data.genericName || '').trim());
      setStrength((data.strength || '').trim());
      setManufacturer((data.manufacturer || '').trim());
      setDosageForm(normForm);
      if (businessCategory === 'Pharmacy' && (PHARMACY_COSMETIC_FORMS as readonly string[]).includes(normForm)) {
        setDepartment('Cosmetics');
      }
      setStripsPerBox(data.stripsPerBox && data.stripsPerBox > 0 ? Math.round(data.stripsPerBox) : 0);
      setTabsPerStrip(data.tabsPerStrip && data.tabsPerStrip > 0 ? Math.round(data.tabsPerStrip) : 0);
      setRetailPrice(data.printedMrp && data.printedMrp > 0 ? Math.round(data.printedMrp) : 0);
      setBuyPrice(data.buyPriceEstimate && data.buyPriceEstimate > 0 ? Math.round(data.buyPriceEstimate) : 0);
      setBatchNumber((data.batchNumber || '').trim());
      setExpiryDate(normalizeExpiryDate(data.expiryDate) || '');
      setBarcodeNumber((data.barcodeNumber || '').trim());
      setUnverifiedFields(Array.isArray(data.unverifiedFields) ? data.unverifiedFields : []);
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setUserConfirmed(false);
      setHasAnalyzed(true);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Failed to analyze medicine photos');
    } finally {
      setAnalyzing(false);
    }
  };

  const isFieldUnverified = (fieldKey: string, currentEmpty: boolean): boolean => {
    return currentEmpty || unverifiedFields.includes(fieldKey);
  };

  const handleConfirmSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandName.trim() || retailPrice <= 0 || !userConfirmed || saving) return;

    setSaving(true);
    try {
      const safeStrips = Math.max(1, Math.round(stripsPerBox || 1));
      const safeTabs = Math.max(1, Math.round(tabsPerStrip || 1));
      const safeBoxes = Math.max(0, Math.round(boxesOnHand || 0));
      const totalUnits = safeBoxes * safeStrips * safeTabs;
      const cleanExpiry = normalizeExpiryDate(expiryDate) || categoryMeta.defaultExpiry || 'VERIFY-EXP';
      const status = evaluateProductStatus({
        expiryDate: cleanExpiry,
        boxesOnHand: safeBoxes,
        totalUnitsOnHand: totalUnits,
        status: 'ok',
      });
      const meta = getUnitMeta(dosageForm, categoryMeta);
      const resolvedDept =
        businessCategory === 'Pharmacy' ? department : businessCategory === 'Cosmetics' ? 'Cosmetics' : undefined;

      await onSaveProduct({
        brandName: brandName.trim(),
        genericName: genericName.trim() || 'Unverified Details',
        dosageForm,
        ...(resolvedDept ? { department: resolvedDept } : {}),
        manufacturer: manufacturer.trim() || 'Brand',
        ean13: barcodeNumber.trim() || `896400${Math.floor(1000000 + Math.random() * 8999999)}`,
        batchNumber: batchNumber.trim() || 'PENDING-BATCH',
        expiryDate: cleanExpiry,
        status,
        boxesOnHand: safeBoxes,
        stripsPerBox: safeStrips,
        tabsPerStrip: safeTabs,
        totalUnitsOnHand: totalUnits,
        unitLabel: meta.unitLabel,
        singleUnitName: meta.singleUnitName,
        buyPrice: Math.max(0, Math.round(buyPrice || 0)),
        retailPrice: Math.max(1, Math.round(retailPrice)),
      });
      stopStream();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant flex flex-col">
        {/* Header */}
        <div className="px-gutter-md py-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm sticky top-0 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest z-20">
          <div className="min-w-0">
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface truncate">
              AI Camera Medicine Entry
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
              {hasAnalyzed
                ? 'Verify unreadable/highlighted fields before saving'
                : 'Capture Front, Back & Barcode photos for AI extraction'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label="Close AI camera entry"
            className="w-9 h-9 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low shrink-0"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        {!hasAnalyzed ? (
          <div className="p-gutter-md flex flex-col gap-gutter-sm">
            {/* Multi-photo slot selector */}
            <div className="grid grid-cols-3 gap-gutter-xs">
              {(
                [
                  { id: 'front' as PhotoSlotKey, label: '1. Front Pack' },
                  { id: 'back' as PhotoSlotKey, label: '2. Back / Batch' },
                  { id: 'barcode' as PhotoSlotKey, label: '3. Barcode / QR' },
                ]
              ).map((slot) => {
                const captured = photos[slot.id];
                const active = activeSlot === slot.id;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => setActiveSlot(slot.id)}
                    className={`p-gutter-xs rounded border text-left transition-colors ${
                      active
                        ? 'border-light-primary bg-light-primary-container/25 dark:border-dark-primary dark:bg-dark-primary-container/25'
                        : 'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low'
                    }`}
                  >
                    <span className="font-label text-label-sm block truncate">{slot.label}</span>
                    <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {captured ? 'Captured ✓' : 'Optional'}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Live camera viewfinder */}
            <div className="relative rounded overflow-hidden bg-dark-surface-container-lowest text-dark-on-surface min-h-56 flex flex-col justify-between p-gutter-sm">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`absolute inset-0 w-full h-full object-cover ${cameraReady ? 'opacity-95' : 'opacity-0'}`}
              />
              <div className="relative z-10 flex items-center justify-between gap-gutter-xs">
                <span className="px-gutter-sm py-1 rounded bg-black/60 font-mono text-mono-sm text-white">
                  Capturing: {activeSlot.toUpperCase()}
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
                    onClick={() => setFacingMode((p) => (p === 'environment' ? 'user' : 'environment'))}
                    aria-label="Switch camera"
                    className="w-9 h-9 rounded flex items-center justify-center bg-black/60 text-white border border-white/25"
                  >
                    <span className="material-symbols-outlined text-title-md">cameraswitch</span>
                  </button>
                </div>
              </div>

              <div className="relative z-10 my-auto mx-auto w-full max-w-xs border-2 border-dashed border-white/75 rounded px-gutter-md py-gutter-md bg-black/25 text-center">
                <p className="font-mono text-mono-sm text-white">
                  {cameraError
                    ? 'Camera unavailable — use device shutter below'
                    : `Aim at medicine ${activeSlot} label clearly`}
                </p>
              </div>
            </div>

            {cameraError && (
              <CameraPermissionRecoveryPanel
                cameraError={cameraError}
                cameraErrorType={cameraErrorType}
                compact
                onOpenPhoneCamera={() => fileInputRef.current?.click()}
                onRetryCamera={() => setRetryKey((k) => k + 1)}
              />
            )}

            {/* Thumbnail previews */}
            {photoList.length > 0 && (
              <div className="grid grid-cols-3 gap-gutter-xs">
                {(['front', 'back', 'barcode'] as PhotoSlotKey[]).map((key) => {
                  const item = photos[key];
                  if (!item) return null;
                  return (
                    <div key={key} className="relative rounded overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant h-20">
                      <img src={item.previewUrl} alt={`${key} pack`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setPhotos((prev) => {
                            const next = { ...prev };
                            delete next[key];
                            return next;
                          })
                        }
                        aria-label={`Remove ${key} photo`}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined text-sm">close</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFilePick}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-gutter-xs">
              <button
                type="button"
                disabled={!cameraReady}
                onClick={handleSnapFrame}
                className="min-h-11 px-gutter-sm rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-sm flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-title-md">photo_camera</span>
                <span>Capture {activeSlot}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-11 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-label-sm flex items-center justify-center gap-1"
              >
                <span className="material-symbols-outlined text-title-md">add_a_photo</span>
                <span>Phone Camera / File</span>
              </button>
            </div>

            {analyzeError && (
              <div
                role="alert"
                className="rounded px-gutter-sm py-gutter-xs bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
              >
                {analyzeError}
              </div>
            )}

            <button
              type="button"
              disabled={photoList.length === 0 || analyzing}
              onClick={handleAnalyzePhotos}
              className="min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg flex items-center justify-center gap-gutter-xs disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-title-md">auto_awesome</span>
              <span>
                {analyzing
                  ? 'Reading Medicine Labels...'
                  : `Extract Details (${photoList.length} ${photoList.length === 1 ? 'Photo' : 'Photos'})`}
              </span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleConfirmSave} className="p-gutter-md flex flex-col gap-gutter-sm">
            {/* Unverified / Warnings banner */}
            {(unverifiedFields.length > 0 || warnings.length > 0 || !batchNumber || !expiryDate) && (
              <div className="rounded border border-light-warning dark:border-dark-warning bg-light-warning-container/40 dark:bg-dark-warning-container/30 p-gutter-sm flex flex-col gap-1">
                <p className="font-label text-label-sm text-light-on-warning-container dark:text-dark-on-warning-container flex items-center gap-1">
                  <span className="material-symbols-outlined text-title-md">warning</span>
                  <span>AI Safety Check — Review highlighted unverified/missing fields</span>
                </p>
                {warnings.map((w, i) => (
                  <p key={i} className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    • {w}
                  </p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Brand Name *{' '}
                  {isFieldUnverified('brandName', !brandName.trim()) && (
                    <span className="text-light-warning dark:text-dark-warning">(Unverified)</span>
                  )}
                </span>
                <input
                  required
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="Enter exact brand name"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-body text-body-md ${
                    isFieldUnverified('brandName', !brandName.trim())
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Generic Name{' '}
                  {isFieldUnverified('genericName', !genericName.trim()) && (
                    <span className="text-light-warning dark:text-dark-warning">(Check)</span>
                  )}
                </span>
                <input
                  type="text"
                  value={genericName}
                  onChange={(e) => setGenericName(e.target.value)}
                  placeholder="Active ingredient / salt"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-gutter-sm">
              {businessCategory === 'Pharmacy' && (
                <div className="col-span-3 flex items-center justify-between gap-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-2">
                  <span className="font-label text-label-sm">Pharmacy Section:</span>
                  <div className="flex items-center gap-1.5">
                    {(['Medicines', 'Cosmetics'] as const).map((dept) => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => setDepartment(dept)}
                        className={`px-3 py-1 rounded font-label text-label-sm ${
                          department === dept
                            ? dept === 'Cosmetics'
                              ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                              : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                            : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant'
                        }`}
                      >
                        {dept}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Strength / Size</span>
                <input
                  type="text"
                  value={strength}
                  onChange={(e) => setStrength(e.target.value)}
                  placeholder="500mg / 200ml"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Form</span>
                <select
                  value={dosageForm}
                  onChange={(e) => setDosageForm(e.target.value)}
                  className="min-h-10 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                >
                  {categoryMeta.formOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  {!categoryMeta.formOptions.includes(dosageForm) && (
                    <option value={dosageForm}>{dosageForm}</option>
                  )}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Manufacturer</span>
                <input
                  type="text"
                  value={manufacturer}
                  onChange={(e) => setManufacturer(e.target.value)}
                  placeholder="Company"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Strips/Box *{' '}
                  {isFieldUnverified('stripsPerBox', stripsPerBox <= 0) && (
                    <span className="text-light-warning dark:text-dark-warning">(Verify)</span>
                  )}
                </span>
                <input
                  required
                  type="number"
                  min={1}
                  value={stripsPerBox || ''}
                  onChange={(e) => setStripsPerBox(Math.max(1, Number(e.target.value) || 0))}
                  placeholder="e.g. 10"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm tabular-nums ${
                    isFieldUnverified('stripsPerBox', stripsPerBox <= 0)
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Tabs/Strip *{' '}
                  {isFieldUnverified('tabsPerStrip', tabsPerStrip <= 0) && (
                    <span className="text-light-warning dark:text-dark-warning">(Verify)</span>
                  )}
                </span>
                <input
                  required
                  type="number"
                  min={1}
                  value={tabsPerStrip || ''}
                  onChange={(e) => setTabsPerStrip(Math.max(1, Number(e.target.value) || 0))}
                  placeholder="e.g. 10"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm tabular-nums ${
                    isFieldUnverified('tabsPerStrip', tabsPerStrip <= 0)
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Boxes in Stock</span>
                <input
                  type="number"
                  min={0}
                  value={boxesOnHand}
                  onChange={(e) => setBoxesOnHand(Math.max(0, Number(e.target.value) || 0))}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Printed MRP / Box (Rs.) *{' '}
                  {isFieldUnverified('printedMrp', retailPrice <= 0) && (
                    <span className="text-light-warning dark:text-dark-warning">(Verify)</span>
                  )}
                </span>
                <input
                  required
                  type="number"
                  min={1}
                  value={retailPrice || ''}
                  onChange={(e) => setRetailPrice(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="Enter MRP"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm tabular-nums ${
                    isFieldUnverified('printedMrp', retailPrice <= 0)
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Buy Price / Box (Optional)
                </span>
                <input
                  type="number"
                  min={0}
                  value={buyPrice || ''}
                  onChange={(e) => setBuyPrice(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="Optional"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Batch #{' '}
                  {isFieldUnverified('batchNumber', !batchNumber.trim()) && (
                    <span className="text-light-warning dark:text-dark-warning">(Missing)</span>
                  )}
                </span>
                <input
                  type="text"
                  value={batchNumber}
                  onChange={(e) => setBatchNumber(e.target.value)}
                  placeholder="Unreadable / Enter"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm ${
                    isFieldUnverified('batchNumber', !batchNumber.trim())
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">
                  Expiry (MM/YYYY){' '}
                  {isFieldUnverified('expiryDate', !expiryDate.trim()) && (
                    <span className="text-light-warning dark:text-dark-warning">(Missing)</span>
                  )}
                </span>
                <input
                  type="text"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  placeholder="MM/YYYY"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm ${
                    isFieldUnverified('expiryDate', !expiryDate.trim())
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Barcode / GTIN</span>
                <input
                  type="text"
                  value={barcodeNumber}
                  onChange={(e) => setBarcodeNumber(e.target.value)}
                  placeholder="EAN-13 / QR"
                  className={`min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border font-mono text-mono-sm ${
                    isFieldUnverified('barcodeNumber', !barcodeNumber.trim())
                      ? 'border-light-warning dark:border-dark-warning'
                      : 'border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                />
              </label>
            </div>

            <label className="flex items-start gap-gutter-xs p-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant cursor-pointer">
              <input
                type="checkbox"
                checked={userConfirmed}
                onChange={(e) => setUserConfirmed(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-light-primary"
              />
              <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                I have verified the medicine name, packaging formula, printed price, batch number, and expiry date above.
              </span>
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm pt-1">
              <button
                type="button"
                onClick={() => setHasAnalyzed(false)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Retake Photos
              </button>
              <button
                type="submit"
                disabled={!userConfirmed || !brandName.trim() || retailPrice <= 0 || saving}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Confirm & Save Medicine'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
