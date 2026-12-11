import { useMemo, useRef, useState } from 'react';
import type { InvoiceLine, Language, Product, PurchaseInvoiceDraft } from '../types';
import { t } from '../i18n';
import { SAMPLE_INVOICE_DRAFT } from '../data/seedData';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { CameraBillCaptureModal } from '../components/CameraBillCaptureModal';
import { normalizeDosageForm, normalizeExpiryDate, parseInvoiceQrPayload } from '../utils/qrParsers';

interface InvoiceReaderScreenProps {
  lang: Language;
  products: Product[];
  draft: PurchaseInvoiceDraft;
  onUpdateDraft: React.Dispatch<React.SetStateAction<PurchaseInvoiceDraft>>;
  onConfirmStock: (
    verifiedTotal: number,
    newCatalogItems: Array<Omit<Product, 'id' | 'ownerId' | 'storeId'>>,
    confirmedDraftOverride?: PurchaseInvoiceDraft,
  ) => Promise<void>;
}

function getUnitMetaForDosage(form?: string): {
  dosageForm: string;
  unitLabel: string;
  singleUnitName: string;
  defaultStrips: number;
  defaultTabs: number;
} {
  const normalized = normalizeDosageForm(form) || 'Tablet';
  switch (normalized) {
    case 'Capsule':
      return {
        dosageForm: 'Capsule',
        unitLabel: 'Caps',
        singleUnitName: 'Cap',
        defaultStrips: 2,
        defaultTabs: 10,
      };
    case 'Suspension':
      return {
        dosageForm: 'Suspension',
        unitLabel: 'Bottles',
        singleUnitName: 'Bottle',
        defaultStrips: 1,
        defaultTabs: 1,
      };
    case 'Injection':
      return {
        dosageForm: 'Injection',
        unitLabel: 'Vials',
        singleUnitName: 'Vial',
        defaultStrips: 1,
        defaultTabs: 1,
      };
    case 'Cream':
      return {
        dosageForm: 'Cream',
        unitLabel: 'Tubes',
        singleUnitName: 'Tube',
        defaultStrips: 1,
        defaultTabs: 1,
      };
    case 'Drops':
      return {
        dosageForm: 'Drops',
        unitLabel: 'Bottles',
        singleUnitName: 'Bottle',
        defaultStrips: 1,
        defaultTabs: 1,
      };
    default:
      return {
        dosageForm: 'Tablet',
        unitLabel: 'Tabs',
        singleUnitName: 'Tab',
        defaultStrips: 3,
        defaultTabs: 10,
      };
  }
}

export function InvoiceReaderScreen({
  lang,
  products,
  draft,
  onUpdateDraft,
  onConfirmStock,
}: InvoiceReaderScreenProps) {
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [autoAddOnScan, setAutoAddOnScan] = useState(true);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [showBillCamera, setShowBillCamera] = useState(false);
  const [confirmMismatch, setConfirmMismatch] = useState(false);

  // Edit / Map single line modal state
  const [mappingLine, setMappingLine] = useState<InvoiceLine | null>(null);
  const [mapMode, setMapMode] = useState<'existing' | 'new'>('new');
  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || '');
  const [editBoxes, setEditBoxes] = useState<number>(1);
  const [mappedUnitCost, setMappedUnitCost] = useState<number>(115);
  const [newBrandName, setNewBrandName] = useState('');
  const [newGenericName, setNewGenericName] = useState('');
  const [newDosageForm, setNewDosageForm] = useState('Tablet');
  const [newManufacturer, setNewManufacturer] = useState('');
  const [newEan13, setNewEan13] = useState('');
  const [newStripsPerBox, setNewStripsPerBox] = useState(3);
  const [newTabsPerStrip, setNewTabsPerStrip] = useState(10);
  const [newRetailPrice, setNewRetailPrice] = useState(145);
  const [editBatchNumber, setEditBatchNumber] = useState('');
  const [editExpiryDate, setEditExpiryDate] = useState('12/2027');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const verifiedTotal = useMemo(() => {
    return Math.round(
      draft.lines.reduce((sum, l) => {
        const lineGross = Math.max(0, l.boxes) * Math.max(0, l.unitCost);
        const lineDisc =
          l.discountAmount && l.discountAmount > 0
            ? Math.min(lineGross, l.discountAmount)
            : l.discountPct && l.discountPct > 0
              ? (lineGross * Math.min(100, l.discountPct)) / 100
              : 0;
        return sum + Math.max(0, lineGross - lineDisc);
      }, 0),
    );
  }, [draft.lines]);

  const flaggedCount = useMemo(() => {
    return draft.lines.filter((l) => l.confidenceStatus !== 'matched').length;
  }, [draft.lines]);

  const mismatchDelta = Math.round(verifiedTotal - (draft.printedTotal || 0));
  const hasTotalMismatch =
    draft.lines.length > 0 && draft.printedTotal > 0 && Math.abs(mismatchDelta) > 1;
  const requiresReviewConfirmation = hasTotalMismatch || flaggedCount > 0;

  const buildNewProductFromLine = (
    l: InvoiceLine,
    supplierName: string,
    idx: number,
  ): Omit<Product, 'id' | 'ownerId' | 'storeId'> => {
    const unitMeta = getUnitMetaForDosage(l.dosageForm);
    const stripsPerBox =
      l.stripsPerBox && l.stripsPerBox > 0 ? Math.round(l.stripsPerBox) : unitMeta.defaultStrips;
    const tabsPerStrip =
      l.tabsPerStrip && l.tabsPerStrip > 0 ? Math.round(l.tabsPerStrip) : unitMeta.defaultTabs;
    const boxes = Math.max(1, Math.round(l.boxes || 1));
    const unitsPerBox = Math.max(1, stripsPerBox * tabsPerStrip);
    const buyPrice = Math.max(0, Math.round(l.unitCost || 0));
    const retailPrice =
      l.retailPrice && l.retailPrice > 0
        ? Math.round(l.retailPrice)
        : Math.max(buyPrice, Math.round(buyPrice * 1.2));

    return {
      brandName: (l.matchedCatalogName || l.itemName).replace(/"/g, '').trim() || `Medicine ${idx + 1}`,
      genericName: (l.genericName || 'Generic').trim(),
      dosageForm: unitMeta.dosageForm,
      manufacturer: (l.manufacturer || supplierName || 'Pharma').trim(),
      ean13:
        (l.ean13 || '').trim() ||
        `896400${String(Math.floor(1000000 + Math.random() * 8999999)).slice(0, 7)}`,
      batchNumber: (l.batchNumber || `BT-${101 + idx}`).trim(),
      expiryDate: normalizeExpiryDate(l.expiryDate) || '12/2027',
      status: boxes <= 2 ? 'low' : 'ok',
      boxesOnHand: boxes,
      stripsPerBox,
      tabsPerStrip,
      totalUnitsOnHand: boxes * unitsPerBox,
      unitLabel: unitMeta.unitLabel,
      singleUnitName: unitMeta.singleUnitName,
      buyPrice,
      retailPrice,
    };
  };

  const finalizeDraftAndMaybeAutoStock = async (
    nextDraft: PurchaseInvoiceDraft,
    sourceLabel: string,
  ) => {
    setConfirmMismatch(false);
    onUpdateDraft(nextDraft);

    const calcTotal = Math.round(
      nextDraft.lines.reduce((sum, l) => {
        const lineGross = Math.max(0, l.boxes) * Math.max(0, l.unitCost);
        const lineDisc =
          l.discountAmount && l.discountAmount > 0
            ? Math.min(lineGross, l.discountAmount)
            : l.discountPct && l.discountPct > 0
              ? (lineGross * Math.min(100, l.discountPct)) / 100
              : 0;
        return sum + Math.max(0, lineGross - lineDisc);
      }, 0),
    );
    const readyLines = nextDraft.lines.filter(
      (l) =>
        l.confidenceStatus === 'matched' ||
        (l.itemName.trim() && l.boxes > 0 && (l.unitCost > 0 || (l.retailPrice ?? 0) > 0)),
    );
    const hasUnmappedZero = nextDraft.lines.some(
      (l) => !l.matchedProductId && l.unitCost <= 0 && (l.retailPrice ?? 0) <= 0,
    );
    const hasFlagged = nextDraft.lines.some((l) => l.confidenceStatus !== 'matched');
    const hasMismatch = nextDraft.printedTotal > 0 && Math.abs(nextDraft.printedTotal - calcTotal) > 1;

    if (
      autoAddOnScan &&
      nextDraft.lines.length > 0 &&
      !hasUnmappedZero &&
      !hasFlagged &&
      !hasMismatch &&
      readyLines.length > 0
    ) {
      const newCatalogItems = nextDraft.lines
        .filter((l) => !l.matchedProductId)
        .map((l, idx) => buildNewProductFromLine(l, nextDraft.supplierName, idx));

      const matchedUpdatedCount = nextDraft.lines.filter((l) => Boolean(l.matchedProductId)).length;
      await onConfirmStock(calcTotal, newCatalogItems, nextDraft);
      setStatusNotice(
        `${sourceLabel}: ${newCatalogItems.length} new medicine(s) added & ${matchedUpdatedCount} existing item(s) restocked in your store!`,
      );
      return;
    }

    setStatusNotice(
      hasMismatch
        ? `${sourceLabel}: Total mismatch detected (Printed Rs. ${nextDraft.printedTotal.toLocaleString()} vs Calculated Rs. ${calcTotal.toLocaleString()}). Review & confirm below.`
        : `${sourceLabel}: Extracted ${nextDraft.lines.length} medicine(s). Review below and tap "${t(lang, 'confirmStock')}".`,
    );
  };

  const mapRawLineToInvoiceLine = (
    l: {
      itemName?: string;
      matchedCatalogName?: string;
      genericName?: string;
      dosageForm?: string;
      manufacturer?: string;
      ean13?: string;
      stripsPerBox?: number;
      tabsPerStrip?: number;
      boxes?: number;
      unitCost?: number;
      discountPct?: number;
      discountAmount?: number;
      retailPrice?: number;
      batchNumber?: string;
      expiryDate?: string;
      confidenceStatus?: string;
      note?: string;
    },
    idx: number,
  ): InvoiceLine => {
    const cleanName = (l.itemName || 'Unknown Medicine').trim();
    const cleanEan = (l.ean13 || '').trim();
    const matchedProd = products.find(
      (p) =>
        (cleanEan && p.ean13.trim().toLowerCase() === cleanEan.toLowerCase()) ||
        p.brandName.toLowerCase() === (l.matchedCatalogName || '').toLowerCase() ||
        p.brandName.toLowerCase() === cleanName.toLowerCase(),
    );
    const boxes = Math.max(1, Number(l.boxes) || 1);
    const unitCost = Math.max(0, Number(l.unitCost) || 0);
    const discountPct = Number(l.discountPct) > 0 ? Math.min(100, Number(l.discountPct)) : undefined;
    const discountAmount = Number(l.discountAmount) > 0 ? Number(l.discountAmount) : undefined;
    const unitMeta = getUnitMetaForDosage(l.dosageForm || matchedProd?.dosageForm);
    const retailPrice =
      Number(l.retailPrice) > 0
        ? Math.round(Number(l.retailPrice))
        : matchedProd?.retailPrice || (unitCost > 0 ? Math.round(unitCost * 1.2) : 0);

    const status =
      l.confidenceStatus === 'matched' ||
      l.confidenceStatus === 'check_qty' ||
      l.confidenceStatus === 'unmapped'
        ? l.confidenceStatus
        : cleanName !== 'Unknown Medicine' && (unitCost > 0 || retailPrice > 0)
          ? 'matched'
          : 'unmapped';

    const generic = (l.genericName || matchedProd?.genericName || '').trim();
    const maker = (l.manufacturer || matchedProd?.manufacturer || '').trim();

    return {
      id: `ocr-line-${Date.now()}-${idx}`,
      itemName: cleanName,
      matchedProductId: matchedProd?.id,
      matchedCatalogName: matchedProd?.brandName || l.matchedCatalogName || cleanName,
      genericName: generic || undefined,
      dosageForm: unitMeta.dosageForm,
      manufacturer: maker || undefined,
      ean13: cleanEan || matchedProd?.ean13 || undefined,
      stripsPerBox:
        Number(l.stripsPerBox) > 0
          ? Math.round(Number(l.stripsPerBox))
          : matchedProd?.stripsPerBox || unitMeta.defaultStrips,
      tabsPerStrip:
        Number(l.tabsPerStrip) > 0
          ? Math.round(Number(l.tabsPerStrip))
          : matchedProd?.tabsPerStrip || unitMeta.defaultTabs,
      boxes,
      unitCost,
      discountPct,
      discountAmount,
      retailPrice,
      batchNumber: (l.batchNumber || '').trim() || 'UNVERIFIED',
      expiryDate: normalizeExpiryDate(l.expiryDate) || 'UNVERIFIED',
      confidenceStatus: status,
      note:
        l.note ||
        `${generic ? `${generic} · ` : ''}${boxes} Boxes × Rs. ${unitCost}${discountPct ? ` (-${discountPct}%)` : discountAmount ? ` (-Rs. ${discountAmount})` : ''}${retailPrice > 0 ? ` · MRP Rs. ${retailPrice}` : ''}`,
    };
  };

  const runGeminiExtraction = async (
    payload: {
      imageBase64?: string;
      mimeType?: string;
      rawText?: string;
    },
    sourceLabel = 'AI Invoice Scan',
  ) => {
    setParsing(true);
    setParseError(null);
    setStatusNotice(null);
    try {
      const response = await fetch('/api/invoice/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          catalogNames: products.map((p) => p.brandName),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to parse invoice');
      }

      const lines: InvoiceLine[] = (data.lines || []).map(mapRawLineToInvoiceLine);
      if (lines.length === 0) {
        throw new Error('No medicine items detected. Try clearer lighting or upload a sharper image.');
      }

      const nextDraft: PurchaseInvoiceDraft = {
        id: `inv-${Date.now()}`,
        supplierName: data.supplierName || 'Extracted Supplier',
        invoiceNumber: data.invoiceNumber || `INV-${Math.floor(1000 + Math.random() * 8999)}`,
        invoiceDate: data.invoiceDate || new Date().toLocaleDateString('en-GB'),
        printedTotal: Number(data.printedTotal) || 0,
        status: 'needs_review',
        lines,
      };

      await finalizeDraftAndMaybeAutoStock(nextDraft, sourceLabel);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to extract invoice');
    } finally {
      setParsing(false);
    }
  };

  const handleInvoiceQrScanned = async (rawQr: string) => {
    setShowQrScanner(false);
    setParseError(null);
    setStatusNotice(null);

    const parsedQr = parseInvoiceQrPayload(rawQr);
    if (parsedQr.kind === 'json_invoice' && parsedQr.lines && parsedQr.lines.length > 0) {
      const lines = parsedQr.lines.map((line, idx) =>
        mapRawLineToInvoiceLine(
          {
            ...line,
            confidenceStatus: line.unitCost > 0 ? 'matched' : 'unmapped',
          },
          idx,
        ),
      );
      const calcTotal = lines.reduce((s, l) => s + l.boxes * l.unitCost, 0);
      const nextDraft: PurchaseInvoiceDraft = {
        id: `inv-qr-${Date.now()}`,
        supplierName: parsedQr.supplierName || 'QR Invoice Supplier',
        invoiceNumber: parsedQr.invoiceNumber || `QR-${Math.floor(1000 + Math.random() * 8999)}`,
        invoiceDate: parsedQr.invoiceDate || new Date().toLocaleDateString('en-GB'),
        printedTotal: parsedQr.printedTotal || calcTotal,
        status: 'needs_review',
        lines,
      };
      await finalizeDraftAndMaybeAutoStock(nextDraft, 'Invoice QR');
      return;
    }

    // For invoice URLs or formatted QR text, let backend Gemini AI extract & enrich all medicine details
    await runGeminiExtraction({ rawText: parsedQr.raw }, 'Invoice QR');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type === 'text/plain') {
      const reader = new FileReader();
      reader.onload = () => {
        runGeminiExtraction({ rawText: String(reader.result || '') }, 'Text Invoice');
      };
      reader.readAsText(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        runGeminiExtraction(
          {
            imageBase64: base64,
            mimeType: file.type || 'image/jpeg',
          },
          'Uploaded Invoice',
        );
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const openMapModal = (line: InvoiceLine) => {
    setMappingLine(line);
    setMapMode(line.matchedProductId ? 'existing' : 'new');
    setSelectedProductId(line.matchedProductId || products[0]?.id || '');
    setEditBoxes(Math.max(1, line.boxes || 1));
    setMappedUnitCost(line.unitCost > 0 ? line.unitCost : 115);
    setNewBrandName((line.matchedCatalogName || line.itemName).replace(/"/g, ''));
    setNewGenericName(line.genericName || '');
    const meta = getUnitMetaForDosage(line.dosageForm);
    setNewDosageForm(meta.dosageForm);
    setNewManufacturer(line.manufacturer || draft.supplierName || '');
    setNewEan13(line.ean13 || '');
    setNewStripsPerBox(line.stripsPerBox || meta.defaultStrips);
    setNewTabsPerStrip(line.tabsPerStrip || meta.defaultTabs);
    setNewRetailPrice(
      line.retailPrice && line.retailPrice > 0
        ? line.retailPrice
        : line.unitCost > 0
          ? Math.round(line.unitCost * 1.2)
          : 145,
    );
    setEditBatchNumber(line.batchNumber || '');
    setEditExpiryDate(line.expiryDate || '12/2027');
  };

  const handleApplyMapping = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mappingLine) return;

    if (mapMode === 'existing') {
      const target = products.find((p) => p.id === selectedProductId);
      if (!target) return;
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'needs_review',
        lines: prev.lines.map((l) =>
          l.id === mappingLine.id
            ? {
                ...l,
                matchedProductId: target.id,
                matchedCatalogName: target.brandName,
                genericName: target.genericName,
                dosageForm: target.dosageForm,
                manufacturer: target.manufacturer,
                ean13: target.ean13,
                boxes: Math.max(1, editBoxes),
                unitCost: Math.max(0, mappedUnitCost),
                batchNumber: editBatchNumber.trim() || l.batchNumber,
                expiryDate: normalizeExpiryDate(editExpiryDate) || l.expiryDate,
                confidenceStatus: 'matched',
                note: `${editBoxes} Boxes × Rs. ${mappedUnitCost} · Batch #${editBatchNumber.trim() || l.batchNumber} · Exp ${editExpiryDate}`,
              }
            : l,
        ),
      }));
    } else {
      const cleanBrand = newBrandName.trim() || mappingLine.itemName;
      const cleanGeneric = newGenericName.trim() || 'Generic';
      onUpdateDraft((prev) => ({
        ...prev,
        status: 'needs_review',
        lines: prev.lines.map((l) =>
          l.id === mappingLine.id
            ? {
                ...l,
                matchedProductId: undefined,
                itemName: cleanBrand,
                matchedCatalogName: cleanBrand,
                genericName: cleanGeneric,
                dosageForm: newDosageForm,
                manufacturer: newManufacturer.trim() || prev.supplierName || 'Pharma',
                ean13: newEan13.trim() || undefined,
                stripsPerBox: Math.max(1, newStripsPerBox),
                tabsPerStrip: Math.max(1, newTabsPerStrip),
                boxes: Math.max(1, editBoxes),
                unitCost: Math.max(0, mappedUnitCost),
                retailPrice: Math.max(0, newRetailPrice),
                batchNumber: editBatchNumber.trim() || l.batchNumber,
                expiryDate: normalizeExpiryDate(editExpiryDate) || l.expiryDate,
                confidenceStatus: 'matched',
                note: `New SKU (${cleanGeneric}) · ${editBoxes} Boxes × Rs. ${mappedUnitCost} · MRP Rs. ${newRetailPrice}`,
              }
            : l,
        ),
      }));
    }
    setMappingLine(null);
  };

  const handleConfirm = async () => {
    if (confirming || draft.status === 'confirmed') return;
    setConfirming(true);
    try {
      const newCatalogItems: Array<Omit<Product, 'id' | 'ownerId' | 'storeId'>> = [];
      draft.lines.forEach((l, idx) => {
        if (
          !l.matchedProductId &&
          (l.confidenceStatus === 'matched' || (l.itemName && (l.unitCost > 0 || (l.retailPrice ?? 0) > 0)))
        ) {
          newCatalogItems.push(buildNewProductFromLine(l, draft.supplierName, idx));
        }
      });
      await onConfirmStock(verifiedTotal, newCatalogItems, draft);
      setStatusNotice(
        `Confirmed! Added ${newCatalogItems.length} new medicine(s) and updated store inventory.`,
      );
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      <main className="flex-1 flex flex-col gap-gutter-md p-page-margin pb-36 md:pb-6">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.pdf,.txt"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Capture / Upload Action Card */}
        <section
          aria-label="Scan purchase invoice"
          className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
        >
          <div className="flex items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {t(lang, 'aiInvoiceReader')}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Scan invoice bill live, scan invoice QR, or upload photo to auto-add medicines to your store.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-gutter-xs">
            <button
              type="button"
              disabled={parsing}
              onClick={() => setShowBillCamera(true)}
              className="inline-flex flex-col items-center justify-center gap-1 min-h-14 px-gutter-xs py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm hover:bg-light-primary-container transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                photo_camera
              </span>
              <span className="text-center leading-tight">
                {parsing ? 'Reading...' : 'Scan Bill'}
              </span>
            </button>

            <button
              type="button"
              disabled={parsing}
              onClick={() => setShowQrScanner(true)}
              className="inline-flex flex-col items-center justify-center gap-1 min-h-14 px-gutter-xs py-gutter-sm rounded bg-light-surface-container-lowest text-light-primary border border-light-primary/50 dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:border-dark-primary/50 font-label text-label-sm hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                qr_code_scanner
              </span>
              <span className="text-center leading-tight">Scan QR</span>
            </button>

            <button
              type="button"
              disabled={parsing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex flex-col items-center justify-center gap-1 min-h-14 px-gutter-xs py-gutter-sm rounded bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:border-dark-outline-variant font-label text-label-sm hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                upload_file
              </span>
              <span className="text-center leading-tight">{t(lang, 'uploadFile')}</span>
            </button>
          </div>

          <label className="flex items-center gap-gutter-xs pt-gutter-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoAddOnScan}
              onChange={(e) => setAutoAddOnScan(e.target.checked)}
              className="w-4 h-4 accent-light-primary dark:accent-dark-primary rounded"
            />
            <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
              Auto-add all extracted medicines & stock to store after scan
            </span>
          </label>

          {statusNotice && (
            <div
              role="status"
              className="rounded px-gutter-md py-gutter-sm bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
            >
              {statusNotice}
            </div>
          )}

          {parseError && (
            <div
              role="alert"
              className="rounded px-gutter-md py-gutter-sm bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
            >
              {parseError}
            </div>
          )}
        </section>

        {/* Extracted Supplier & Total Comparison */}
        <section
          aria-label="Extracted invoice header"
          className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
        >
          <div className="flex items-start justify-between gap-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                Supplier
              </span>
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {draft.supplierName}
              </h3>
            </div>
            <span
              role="status"
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
                draft.status === 'confirmed'
                  ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                  : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
              }`}
            >
              <span>{draft.status === 'confirmed' ? 'Added to Store' : 'Needs Review'}</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-gutter-xs bg-light-surface-container-low dark:bg-dark-surface-container-low rounded p-gutter-sm">
            <div>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                Invoice # / Date
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                {draft.invoiceNumber} · {draft.invoiceDate}
              </span>
            </div>
            <div>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                Original vs Calc.
              </span>
              <span
                className={`font-mono text-mono-sm tabular-nums ${
                  hasTotalMismatch
                    ? 'text-light-error dark:text-dark-error font-bold'
                    : 'text-light-success dark:text-dark-success'
                }`}
              >
                Rs. {draft.printedTotal.toLocaleString()} / {verifiedTotal.toLocaleString()}
              </span>
            </div>
          </div>

          {hasTotalMismatch && draft.status !== 'confirmed' && (
            <div
              role="alert"
              className="rounded border border-light-warning dark:border-dark-warning bg-light-warning-container/40 dark:bg-dark-warning-container/30 p-gutter-sm flex flex-col gap-gutter-xs"
            >
              <p className="font-title text-title-sm text-light-on-warning-container dark:text-dark-on-warning-container">
                Total Mismatch Warning ({mismatchDelta > 0 ? `+Rs. ${mismatchDelta}` : `-Rs. ${Math.abs(mismatchDelta)}`})
              </p>
              <p className="font-body text-body-md text-light-on-warning-container dark:text-dark-on-warning-container">
                Printed invoice total (Rs. {draft.printedTotal.toLocaleString()}) differs from calculated lines (Rs. {verifiedTotal.toLocaleString()}). Check quantities, prices, or discounts before confirming.
              </p>
              <label className="flex items-center gap-gutter-xs pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmMismatch}
                  onChange={(e) => setConfirmMismatch(e.target.checked)}
                  className="w-4 h-4 accent-light-primary dark:accent-dark-primary rounded"
                />
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  I reviewed all lines and confirm posting Rs. {verifiedTotal.toLocaleString()} to stock
                </span>
              </label>
            </div>
          )}

          {!hasTotalMismatch && flaggedCount > 0 && draft.status !== 'confirmed' && (
            <div
              role="alert"
              className="rounded border border-light-warning dark:border-dark-warning bg-light-warning-container/40 dark:bg-dark-warning-container/30 p-gutter-sm flex flex-col gap-gutter-xs"
            >
              <p className="font-body text-body-md text-light-on-warning-container dark:text-dark-on-warning-container">
                {flaggedCount} item(s) have unverified OCR values. Confirm quantities or check below to continue.
              </p>
              <label className="flex items-center gap-gutter-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmMismatch}
                  onChange={(e) => setConfirmMismatch(e.target.checked)}
                  className="w-4 h-4 accent-light-primary dark:accent-dark-primary rounded"
                />
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  I verified all flagged lines above
                </span>
              </label>
            </div>
          )}
        </section>

        {/* Extracted Line Items for Human Review */}
        <div className="flex items-center justify-between gap-gutter-sm">
          <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
            Extracted Lines ({draft.lines.length})
          </h3>
          <span className="font-mono text-mono-sm text-light-secondary dark:text-dark-secondary">
            {flaggedCount} Flagged
          </span>
        </div>

        <section aria-label="Extracted invoice items" className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          {draft.lines.length === 0 && (
            <div className="md:col-span-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
              <span
                className="material-symbols-outlined text-headline-lg text-light-on-surface-variant dark:text-dark-on-surface-variant"
                aria-hidden="true"
              >
                document_scanner
              </span>
              <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                No invoice extracted yet
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Tap "Scan Bill", "Scan QR", or "Upload File" above to extract & auto-add all medicines to your store.
              </p>
              <button
                type="button"
                onClick={() => onUpdateDraft(SAMPLE_INVOICE_DRAFT)}
                className="min-h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm text-light-primary dark:text-dark-primary"
              >
                Load Sample Invoice
              </button>
            </div>
          )}

          {draft.lines.map((line) => {
            if (line.confidenceStatus === 'matched') {
              return (
                <article
                  key={line.id}
                  className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-xs"
                >
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <h4 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {line.matchedCatalogName || line.itemName}
                      </h4>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {[line.genericName, line.dosageForm, line.manufacturer]
                          .filter(Boolean)
                          .join(' · ') || 'Ready for store'}
                      </p>
                      <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                        {line.boxes} Boxes × Rs. {line.unitCost}
                        {line.retailPrice ? ` · Retail Rs. ${line.retailPrice}` : ''} · Batch #{line.batchNumber} · Exp {line.expiryDate}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        role="status"
                        className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-label text-label-sm"
                      >
                        <span>{line.matchedProductId ? 'In Catalog' : 'New Medicine'}</span>
                      </span>
                      {draft.status !== 'confirmed' && (
                        <button
                          type="button"
                          onClick={() => openMapModal(line)}
                          className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            }

            if (line.confidenceStatus === 'check_qty') {
              return (
                <article
                  key={line.id}
                  className="rounded bg-light-warning-container/40 dark:bg-dark-warning-container/30 border border-light-warning dark:border-dark-warning p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div>
                      <h4 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {line.itemName}
                      </h4>
                      <p className="font-body text-body-md text-light-on-warning-container dark:text-dark-on-warning-container">
                        {line.note}
                      </p>
                    </div>
                    <div className="flex items-center gap-gutter-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => openMapModal(line)}
                        className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraft((prev) => ({
                            ...prev,
                            lines: prev.lines.map((l) =>
                              l.id === line.id
                                ? {
                                    ...l,
                                    confidenceStatus: 'matched',
                                    note: `${l.boxes} Boxes × Rs. ${l.unitCost} · Batch #${l.batchNumber} · Exp ${l.expiryDate}`,
                                  }
                                : l,
                            ),
                          }))
                        }
                        className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm hover:opacity-90"
                      >
                        <span>Confirm Qty</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-gutter-sm">
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                        Boxes
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={line.boxes}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          onUpdateDraft((prev) => ({
                            ...prev,
                            lines: prev.lines.map((l) =>
                              l.id === line.id ? { ...l, boxes: val } : l,
                            ),
                          }));
                        }}
                        className="w-full min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                        Unit Cost (Rs.)
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={line.unitCost}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          onUpdateDraft((prev) => ({
                            ...prev,
                            lines: prev.lines.map((l) =>
                              l.id === line.id ? { ...l, unitCost: val } : l,
                            ),
                          }));
                        }}
                        className="w-full min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                      />
                    </label>
                  </div>
                </article>
              );
            }

            return (
              <article
                key={line.id}
                className="rounded bg-light-error-container/40 dark:bg-dark-error-container/30 border border-light-error dark:border-dark-error p-gutter-md flex flex-col gap-gutter-xs"
              >
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div>
                    <h4 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {line.itemName}
                    </h4>
                    <p className="font-body text-body-md text-light-on-error-container dark:text-dark-on-error-container">
                      {line.note}
                    </p>
                  </div>
                  <span
                    role="status"
                    className="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-label-sm shrink-0"
                  >
                    <span>Needs Details</span>
                  </span>
                </div>
                <div className="pt-gutter-xs">
                  <button
                    type="button"
                    onClick={() => openMapModal(line)}
                    className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                  >
                    <span>Edit Medicine Details or Map Existing</span>
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      </main>

      {/* Sticky Authorization Bar above Bottom Nav on mobile, inline card on PC */}
      <div className="no-print fixed bottom-[57px] left-0 right-0 z-30 max-w-md mx-auto md:static md:max-w-none md:mx-page-margin md:mb-gutter-lg md:rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-t border-x md:border border-light-outline-variant dark:border-dark-outline-variant px-page-margin py-gutter-sm flex items-center justify-between gap-gutter-md">
        <div className="shrink-0">
          <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t(lang, 'verifiedTotal')}
          </p>
          <p className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
            Rs. {verifiedTotal.toLocaleString()}
          </p>
        </div>

        <button
          type="button"
          disabled={
            confirming ||
            draft.status === 'confirmed' ||
            draft.lines.length === 0 ||
            (requiresReviewConfirmation && !confirmMismatch)
          }
          onClick={handleConfirm}
          className={`inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-lg py-gutter-sm rounded font-label text-label-lg transition-colors duration-state-change shrink-0 disabled:opacity-50 ${
            draft.status === 'confirmed'
              ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
              : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary hover:bg-light-primary-container'
          }`}
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            verified
          </span>
          <span>
            {confirming
              ? 'Updating...'
              : draft.status === 'confirmed'
                ? t(lang, 'stockUpdated')
                : t(lang, 'confirmStock')}
          </span>
        </button>
      </div>

      {/* Edit / Map Line Modal */}
      {mappingLine && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-gutter-md">
          <form
            onSubmit={handleApplyMapping}
            className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Edit {mappingLine.itemName}
            </h3>

            <div className="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant">
              <button
                type="button"
                onClick={() => setMapMode('new')}
                className={`min-h-9 rounded font-label text-label-sm ${
                  mapMode === 'new'
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                }`}
              >
                Add as New Medicine
              </button>
              <button
                type="button"
                disabled={products.length === 0}
                onClick={() => setMapMode('existing')}
                className={`min-h-9 rounded font-label text-label-sm disabled:opacity-40 ${
                  mapMode === 'existing'
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                }`}
              >
                Map Existing
              </button>
            </div>

            {mapMode === 'existing' ? (
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Catalog Product</span>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.brandName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Medicine / Brand Name</span>
                  <input
                    required
                    type="text"
                    value={newBrandName}
                    onChange={(e) => setNewBrandName(e.target.value)}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                  />
                </label>
                <div className="grid grid-cols-2 gap-gutter-sm">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Generic / Salt</span>
                    <input
                      type="text"
                      value={newGenericName}
                      onChange={(e) => setNewGenericName(e.target.value)}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    />
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Manufacturer</span>
                    <input
                      type="text"
                      value={newManufacturer}
                      onChange={(e) => setNewManufacturer(e.target.value)}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-gutter-sm">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Form</span>
                    <select
                      value={newDosageForm}
                      onChange={(e) => setNewDosageForm(e.target.value)}
                      className="min-h-10 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    >
                      <option value="Tablet">Tablet</option>
                      <option value="Capsule">Capsule</option>
                      <option value="Suspension">Syrup</option>
                      <option value="Injection">Injection</option>
                      <option value="Cream">Cream</option>
                      <option value="Drops">Drops</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Strips/Box</span>
                    <input
                      type="number"
                      min={1}
                      value={newStripsPerBox}
                      onChange={(e) => setNewStripsPerBox(Number(e.target.value))}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Tabs/Strip</span>
                    <input
                      type="number"
                      min={1}
                      value={newTabsPerStrip}
                      onChange={(e) => setNewTabsPerStrip(Number(e.target.value))}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">EAN-13 / Barcode</span>
                  <input
                    type="text"
                    value={newEan13}
                    onChange={(e) => setNewEan13(e.target.value)}
                    placeholder="Optional barcode"
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                  />
                </label>
              </>
            )}

            <div className="grid grid-cols-3 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Boxes</span>
                <input
                  type="number"
                  min={1}
                  value={editBoxes}
                  onChange={(e) => setEditBoxes(Number(e.target.value))}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Buy (Optional)</span>
                <input
                  type="number"
                  min={0}
                  value={mappedUnitCost || ''}
                  onChange={(e) => setMappedUnitCost(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="Optional"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
              {mapMode === 'new' && (
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Retail (Rs.)</span>
                  <input
                    type="number"
                    min={1}
                    value={newRetailPrice}
                    onChange={(e) => setNewRetailPrice(Number(e.target.value))}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Batch #</span>
                <input
                  type="text"
                  value={editBatchNumber}
                  onChange={(e) => setEditBatchNumber(e.target.value)}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Expiry (MM/YYYY)</span>
                <input
                  type="text"
                  value={editExpiryDate}
                  onChange={(e) => setEditExpiryDate(e.target.value)}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setMappingLine(null)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Save Line
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live In-App Invoice Bill Camera */}
      {showBillCamera && (
        <CameraBillCaptureModal
          onCaptured={(base64, mimeType) => {
            setShowBillCamera(false);
            runGeminiExtraction({ imageBase64: base64, mimeType }, 'Live Bill Scan');
          }}
          onClose={() => setShowBillCamera(false)}
        />
      )}

      {/* Live In-App Invoice QR Scanner */}
      {showQrScanner && (
        <BarcodeScannerModal
          title="Scan Invoice QR Code"
          subtitle="Scans supplier JSON QR, digital invoice URL, or receipt QR"
          onDetected={handleInvoiceQrScanned}
          onClose={() => setShowQrScanner(false)}
        />
      )}
    </>
  );
}
