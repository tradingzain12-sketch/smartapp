import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Product } from '../types';
import {
  buildSmartMedicineQrPayload,
  encodeCode128B,
  generateInternalEan13,
  generateShortInternalCode,
} from '../utils/barcodeGenerator';
import { ScannableBarcodeSvg } from './ScannableBarcodeSvg';

interface BarcodeLabelStudioModalProps {
  storeName: string;
  products: Product[];
  initialProduct?: Product | null;
  onSaveProductBarcode?: (productId: string, nextEan13: string) => Promise<void>;
  onAddCustomProduct?: (product: Omit<Product, 'id' | 'ownerId' | 'storeId'>) => Promise<void>;
  onClose: () => void;
}

type LabelLayout = 'combo' | 'barcode' | 'qr';
type StickerSize = 'compact' | 'standard' | 'large';

export function BarcodeLabelStudioModal({
  storeName,
  products,
  initialProduct = null,
  onSaveProductBarcode,
  onAddCustomProduct,
  onClose,
}: BarcodeLabelStudioModalProps) {
  const [sourceMode, setSourceMode] = useState<'existing' | 'custom'>(
    initialProduct || products.length > 0 ? 'existing' : 'custom',
  );
  const [selectedProductId, setSelectedProductId] = useState<string>(
    initialProduct?.id || products[0]?.id || '',
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId],
  );

  const [labelName, setLabelName] = useState(initialProduct?.brandName || '');
  const [labelGeneric, setLabelGeneric] = useState(initialProduct?.genericName || '');
  const [labelCode, setLabelCode] = useState(
    initialProduct?.ean13 || generateInternalEan13(),
  );
  const [labelPrice, setLabelPrice] = useState<number>(initialProduct?.retailPrice || 0);
  const [labelBatch, setLabelBatch] = useState(initialProduct?.batchNumber || '');
  const [labelExpiry, setLabelExpiry] = useState(initialProduct?.expiryDate || '');
  const [stripsPerBox, setStripsPerBox] = useState<number>(initialProduct?.stripsPerBox || 10);
  const [tabsPerStrip, setTabsPerStrip] = useState<number>(initialProduct?.tabsPerStrip || 10);

  const [layout, setLayout] = useState<LabelLayout>('combo');
  const [stickerSize, setStickerSize] = useState<StickerSize>('standard');
  const [copyCount, setCopyCount] = useState<number>(4);
  const [showPriceOnSticker, setShowPriceOnSticker] = useState(true);
  const [showExpiryOnSticker, setShowExpiryOnSticker] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [savingToCatalog, setSavingToCatalog] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (sourceMode === 'existing' && selectedProduct) {
      setLabelName(selectedProduct.brandName);
      setLabelGeneric(selectedProduct.genericName);
      setLabelCode(selectedProduct.ean13 || generateInternalEan13());
      setLabelPrice(selectedProduct.retailPrice);
      setLabelBatch(selectedProduct.batchNumber);
      setLabelExpiry(selectedProduct.expiryDate);
      setStripsPerBox(selectedProduct.stripsPerBox);
      setTabsPerStrip(selectedProduct.tabsPerStrip);
    }
  }, [sourceMode, selectedProduct]);

  const effectiveCode = labelCode.trim() || 'SB-100001';
  const effectiveName = labelName.trim() || 'Pharmacy Item';

  const qrPayload = useMemo(
    () =>
      buildSmartMedicineQrPayload({
        brandName: effectiveName,
        genericName: labelGeneric,
        ean13: effectiveCode,
        retailPrice: labelPrice,
        batchNumber: labelBatch,
        expiryDate: labelExpiry,
        stripsPerBox,
        tabsPerStrip,
      }),
    [effectiveName, labelGeneric, effectiveCode, labelPrice, labelBatch, labelExpiry, stripsPerBox, tabsPerStrip],
  );

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(qrPayload, {
      margin: 1,
      width: 180,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrPayload]);

  const handlePrintSheet = () => {
    document.body.classList.add('printing-labels');
    const cleanup = () => {
      document.body.classList.remove('printing-labels');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 60);
  };

  const handleDownloadPng = async () => {
    const canvas = document.createElement('canvas');
    const width = 560;
    const height = layout === 'combo' ? 280 : 240;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#181C1C';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, width - 8, height - 8);

    ctx.fillStyle = '#005454';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(storeName.slice(0, 28), 20, 28);

    if (showPriceOnSticker && labelPrice > 0) {
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 20px sans-serif';
      const priceText = `Rs. ${Math.round(labelPrice).toLocaleString()}`;
      const metrics = ctx.measureText(priceText);
      ctx.fillText(priceText, width - metrics.width - 20, 32);
    }

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(effectiveName.slice(0, 34), 20, 58);

    if (showExpiryOnSticker && (labelBatch || labelExpiry)) {
      ctx.fillStyle = '#3E4948';
      ctx.font = '13px monospace';
      const meta = [labelBatch ? `Batch ${labelBatch}` : '', labelExpiry ? `Exp ${labelExpiry}` : '']
        .filter(Boolean)
        .join(' · ');
      ctx.fillText(meta, 20, 80);
    }

    const drawBarcodeOnCanvas = (xStart: number, yStart: number, maxWidth: number, barHeight: number) => {
      const encoded = encodeCode128B(effectiveCode);
      const modWidth = Math.max(1.4, maxWidth / encoded.totalModules);
      ctx.fillStyle = '#000000';
      for (const bar of encoded.bars) {
        ctx.fillRect(xStart + bar.x * modWidth, yStart, bar.width * modWidth, barHeight);
      }
      ctx.font = 'bold 14px monospace';
      const txtW = ctx.measureText(encoded.normalizedValue).width;
      ctx.fillText(
        encoded.normalizedValue,
        xStart + (encoded.totalModules * modWidth - txtW) / 2,
        yStart + barHeight + 18,
      );
    };

    if (layout === 'barcode') {
      drawBarcodeOnCanvas(30, 100, width - 60, 95);
    } else if (layout === 'qr' && qrDataUrl) {
      const img = new Image();
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = qrDataUrl;
      });
      ctx.drawImage(img, width / 2 - 68, 92, 136, 136);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 12px monospace';
      const w = ctx.measureText(effectiveCode).width;
      ctx.fillText(effectiveCode, (width - w) / 2, height - 14);
    } else {
      drawBarcodeOnCanvas(18, 108, 340, 105);
      if (qrDataUrl) {
        const img = new Image();
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = qrDataUrl;
        });
        ctx.drawImage(img, width - 160, 96, 136, 136);
      }
    }

    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = `barcode-${effectiveName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    link.click();
    setStatusMessage('Sticker PNG downloaded — ready to print or share');
  };

  const handleSaveBarcodeToCatalog = async () => {
    setSavingToCatalog(true);
    setStatusMessage(null);
    try {
      if (sourceMode === 'existing' && selectedProduct && onSaveProductBarcode) {
        await onSaveProductBarcode(selectedProduct.id, effectiveCode);
        setStatusMessage(`Saved barcode ${effectiveCode} to "${selectedProduct.brandName}"`);
      } else if (sourceMode === 'custom' && onAddCustomProduct && labelName.trim()) {
        const sBox = Math.max(1, Math.round(stripsPerBox));
        const tStrip = Math.max(1, Math.round(tabsPerStrip));
        const safePrice = Math.max(0, Math.round(labelPrice));
        await onAddCustomProduct({
          brandName: effectiveName,
          genericName: labelGeneric.trim() || 'Generic',
          dosageForm: 'Tablet',
          manufacturer: storeName || 'In-House Pack',
          ean13: effectiveCode,
          batchNumber: labelBatch.trim() || `IN-${Math.floor(100 + Math.random() * 900)}`,
          expiryDate: labelExpiry.trim() || '12/2027',
          status: 'ok',
          boxesOnHand: 5,
          stripsPerBox: sBox,
          tabsPerStrip: tStrip,
          totalUnitsOnHand: 5 * sBox * tStrip,
          unitLabel: 'Tabs',
          singleUnitName: 'Tab',
          buyPrice: Math.round(safePrice * 0.8),
          retailPrice: safePrice,
        });
        setStatusMessage(`Added "${effectiveName}" (${effectiveCode}) to Store Inventory — ready to scan at counter!`);
      }
    } finally {
      setSavingToCatalog(false);
    }
  };

  const gridColsClass =
    stickerSize === 'compact'
      ? 'grid-cols-2 sm:grid-cols-3'
      : stickerSize === 'large'
        ? 'grid-cols-1'
        : 'grid-cols-1 sm:grid-cols-2';

  const copiesArray = Array.from({ length: copyCount }, (_, idx) => idx);

  const renderStickerCard = (key: number) => (
    <div
      key={key}
      className="border border-dashed border-black/50 rounded p-2.5 bg-white text-black flex flex-col justify-between gap-1 break-inside-avoid"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-teal-800 truncate">
            {storeName}
          </p>
          <p className="text-[13px] font-bold leading-tight text-black truncate">
            {effectiveName}
          </p>
        </div>
        {showPriceOnSticker && labelPrice > 0 && (
          <span className="text-[13px] font-bold font-mono text-black shrink-0">
            Rs. {Math.round(labelPrice).toLocaleString()}
          </span>
        )}
      </div>

      {showExpiryOnSticker && (labelBatch || labelExpiry) && (
        <p className="text-[10px] font-mono text-neutral-700 truncate">
          {[labelBatch ? `#${labelBatch}` : '', labelExpiry ? `Exp ${labelExpiry}` : '']
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}

      <div
        className={`flex items-center ${
          layout === 'combo' ? 'justify-between gap-2' : 'justify-center'
        } pt-0.5`}
      >
        {layout !== 'qr' && (
          <div className={layout === 'combo' ? 'flex-1 min-w-0' : 'w-full flex justify-center'}>
            <ScannableBarcodeSvg
              value={effectiveCode}
              height={stickerSize === 'compact' ? 36 : stickerSize === 'large' ? 58 : 44}
              className="w-full max-w-[200px] h-auto mx-auto"
            />
          </div>
        )}
        {layout !== 'barcode' && qrDataUrl && (
          <img
            src={qrDataUrl}
            alt={`QR code for ${effectiveName}`}
            className={`${
              layout === 'qr'
                ? 'w-24 h-24'
                : stickerSize === 'compact'
                  ? 'w-12 h-12'
                  : 'w-16 h-16'
            } shrink-0 border border-black/10`}
          />
        )}
      </div>
      {layout === 'qr' && (
        <p className="text-center font-mono text-[10px] font-semibold text-black">
          {effectiveCode}
        </p>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        {/* Header */}
        <div className="no-print flex items-start justify-between gap-gutter-sm">
          <div>
            <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Barcode &amp; Sticker Printer Studio
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Generate real scannable Code-128 barcodes &amp; Smart QR stickers for any medicine or loose pack.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close barcode studio"
            className="w-9 h-9 rounded flex items-center justify-center border border-light-outline-variant dark:border-dark-outline-variant shrink-0"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        {/* Source Switcher */}
        <div className="no-print grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant">
          <button
            type="button"
            disabled={products.length === 0}
            onClick={() => setSourceMode('existing')}
            className={`min-h-10 rounded font-label text-label-sm disabled:opacity-40 ${
              sourceMode === 'existing'
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            From Store Inventory ({products.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceMode('custom');
              if (!labelCode.trim()) setLabelCode(generateInternalEan13());
            }}
            className={`min-h-10 rounded font-label text-label-sm ${
              sourceMode === 'custom'
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            Create Custom Label
          </button>
        </div>

        {/* Configuration Form */}
        <div className="no-print grid grid-cols-1 md:grid-cols-2 gap-gutter-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded p-gutter-sm">
          {sourceMode === 'existing' && products.length > 0 && (
            <label className="md:col-span-2 flex flex-col gap-1">
              <span className="font-label text-label-sm">Select Medicine</span>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.brandName} · Rs. {p.retailPrice} ({p.ean13})
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Label Medicine Name</span>
            <input
              type="text"
              value={labelName}
              onChange={(e) => setLabelName(e.target.value)}
              placeholder="e.g., Panadol 500mg Loose Pack"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Selling Price (Rs.)</span>
            <input
              type="number"
              min={0}
              value={labelPrice}
              onChange={(e) => setLabelPrice(Math.max(0, Number(e.target.value)))}
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>

          <div className="md:col-span-2 flex flex-col gap-1">
            <span className="font-label text-label-sm">Barcode Value (Auto-Generate or Enter Custom)</span>
            <div className="flex flex-wrap items-center gap-gutter-xs">
              <input
                type="text"
                value={labelCode}
                onChange={(e) => setLabelCode(e.target.value)}
                placeholder="200... or SB-..."
                className="flex-1 min-w-[160px] min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              />
              <button
                type="button"
                onClick={() => setLabelCode(generateInternalEan13())}
                className="min-h-10 px-gutter-sm rounded border border-light-primary/60 dark:border-dark-primary/60 text-light-primary dark:text-dark-primary bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm"
              >
                New EAN-13
              </button>
              <button
                type="button"
                onClick={() => setLabelCode(generateShortInternalCode())}
                className="min-h-10 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm"
              >
                New SB Code
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-gutter-xs">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Batch # (Opt)</span>
              <input
                type="text"
                value={labelBatch}
                onChange={(e) => setLabelBatch(e.target.value)}
                placeholder="BT-101"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Expiry (Opt)</span>
              <input
                type="text"
                value={labelExpiry}
                onChange={(e) => setLabelExpiry(e.target.value)}
                placeholder="12/2027"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-gutter-xs">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Style</span>
              <select
                value={layout}
                onChange={(e) => setLayout(e.target.value as LabelLayout)}
                className="min-h-10 px-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                <option value="combo">Barcode + QR</option>
                <option value="barcode">Barcode Only</option>
                <option value="qr">QR Only</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Size</span>
              <select
                value={stickerSize}
                onChange={(e) => setStickerSize(e.target.value as StickerSize)}
                className="min-h-10 px-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                <option value="compact">Compact</option>
                <option value="standard">Standard</option>
                <option value="large">Large Box</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Copies</span>
              <select
                value={copyCount}
                onChange={(e) => setCopyCount(Number(e.target.value))}
                className="min-h-10 px-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              >
                {[1, 2, 4, 6, 8, 12, 24].map((n) => (
                  <option key={n} value={n}>
                    {n}x
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-gutter-sm pt-1">
            <div className="flex flex-wrap items-center gap-gutter-md">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPriceOnSticker}
                  onChange={(e) => setShowPriceOnSticker(e.target.checked)}
                  className="w-4 h-4 accent-light-primary dark:accent-dark-primary rounded"
                />
                <span className="font-label text-label-sm">Show Price</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showExpiryOnSticker}
                  onChange={(e) => setShowExpiryOnSticker(e.target.checked)}
                  className="w-4 h-4 accent-light-primary dark:accent-dark-primary rounded"
                />
                <span className="font-label text-label-sm">Show Batch/Exp</span>
              </label>
            </div>

            {((sourceMode === 'existing' && selectedProduct && onSaveProductBarcode && selectedProduct.ean13 !== effectiveCode) ||
              (sourceMode === 'custom' && onAddCustomProduct && labelName.trim().length > 0)) && (
              <button
                type="button"
                disabled={savingToCatalog}
                onClick={handleSaveBarcodeToCatalog}
                className="min-h-9 px-gutter-sm rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-sm disabled:opacity-50"
              >
                {savingToCatalog
                  ? 'Saving...'
                  : sourceMode === 'existing'
                    ? 'Update Product Barcode'
                    : 'Save Custom Item to Store'}
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <div
            role="status"
            className="no-print rounded px-gutter-sm py-gutter-xs bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
          >
            {statusMessage}
          </div>
        )}

        {/* Printable Sticker Sheet Preview */}
        <div className="print-sheet-only rounded border border-light-outline-variant dark:border-dark-outline-variant bg-neutral-100 dark:bg-neutral-900 p-gutter-sm">
          <div className={`grid ${gridColsClass} gap-2`}>
            {copiesArray.map((idx) => renderStickerCard(idx))}
          </div>
        </div>

        {/* Actions */}
        <div className="no-print grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
          <button
            type="button"
            onClick={handleDownloadPng}
            className="min-h-11 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-label-md inline-flex items-center justify-center gap-1.5"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              download
            </span>
            <span>Download Sticker PNG</span>
          </button>

          <button
            type="button"
            onClick={handlePrintSheet}
            className="min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-md inline-flex items-center justify-center gap-1.5"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              print
            </span>
            <span>Print {copyCount} {copyCount === 1 ? 'Sticker' : 'Stickers'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
