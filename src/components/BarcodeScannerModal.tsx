import { useState } from 'react';
import { SmartLiveScanner } from './SmartLiveScanner';

interface BarcodeScannerModalProps {
  title?: string;
  subtitle?: string;
  onDetected: (barcode: string) => void;
  onClose: () => void;
}

export function BarcodeScannerModal({
  title = 'Scan Product QR / Barcode',
  subtitle = 'Point camera at QR code, GS1 DataMatrix, or EAN-13 barcode',
  onDetected,
  onClose,
}: BarcodeScannerModalProps) {
  const [manualCode, setManualCode] = useState('');

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onDetected(cleaned);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/75 flex items-end sm:items-center justify-center p-gutter-md">
      <div className="w-full max-w-md rounded-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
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
            onClick={onClose}
            aria-label="Close scanner"
            className="w-11 h-11 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low shrink-0"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        {/* Next-Gen Rebuilt Mobile Scanner Engine */}
        <SmartLiveScanner
          modeLabel="Product Scanner"
          autoStart
          allowContinuousToggle={false}
          footerHint="Supports QR · DataMatrix · EAN-13 · Code128"
          onDetected={onDetected}
        />

        {/* Manual Code Input */}
        <div className="p-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant">
          <form onSubmit={handleManualSubmit} className="flex items-center gap-gutter-xs">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Or type barcode / QR text"
              className="flex-1 min-h-11 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
            />
            <button
              type="submit"
              className="min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm shrink-0"
            >
              Use Code
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
