import { useEffect, useState } from 'react';
import type { BusinessCategory, CartItem } from '../types';
import { calculateLinePricing, normalizePackaging } from '../utils/posCalculations';
import { parseProductQrPayload } from '../utils/qrParsers';
import { getCategoryMeta } from '../utils/inventoryIntelligence';

interface QuickSaleUnlistedModalProps {
  initialCode?: string;
  businessCategory?: BusinessCategory;
  defaultDepartment?: 'Medicines' | 'Cosmetics';
  onAddToCart: (item: CartItem) => void;
  onClose: () => void;
}

export function QuickSaleUnlistedModal({
  initialCode = '',
  businessCategory = 'Pharmacy',
  defaultDepartment = 'Medicines',
  onAddToCart,
  onClose,
}: QuickSaleUnlistedModalProps) {
  const parsedInitial = initialCode ? parseProductQrPayload(initialCode) : null;
  const resolvedInitialBarcode =
    parsedInitial?.ean13 ||
    (initialCode && !/^https?:\/\//i.test(initialCode.trim()) ? initialCode.trim().slice(0, 64) : '');

  const [brandName, setBrandName] = useState(parsedInitial?.brandName || '');
  const [genericName, setGenericName] = useState(parsedInitial?.genericName || '');
  const [barcode, setBarcode] = useState(resolvedInitialBarcode);
  const [stripsPerBox, setStripsPerBox] = useState<number>(parsedInitial?.stripsPerBox || 10);
  const [tabsPerStrip, setTabsPerStrip] = useState<number>(parsedInitial?.tabsPerStrip || 10);

  const [qtyBoxes, setQtyBoxes] = useState<number>(0);
  const [qtyStrips, setQtyStrips] = useState<number>(1);
  const [qtyTabs, setQtyTabs] = useState<number>(0);

  const [sellingBoxPrice, setSellingBoxPrice] = useState<number>(parsedInitial?.retailPrice || 0);
  const [buyPrice, setBuyPrice] = useState<number>(parsedInitial?.buyPrice || 0);
  const [mrpPrice, setMrpPrice] = useState<number>(parsedInitial?.retailPrice || 0);
  const [discMode, setDiscMode] = useState<'pct' | 'rs'>('pct');
  const [discVal, setDiscVal] = useState<number>(0);
  const [batchNumber, setBatchNumber] = useState(parsedInitial?.batchNumber || '');
  const [expiryDate, setExpiryDate] = useState(parsedInitial?.expiryDate || '');
  const [saveToInventory, setSaveToInventory] = useState<boolean>(true);
  const [department, setDepartment] = useState<'Medicines' | 'Cosmetics'>(defaultDepartment);
  const [startingStockBoxes, setStartingStockBoxes] = useState<number>(Math.max(1, qtyBoxes));
  const [enriching, setEnriching] = useState<boolean>(false);
  const [lookupHint, setLookupHint] = useState<string | null>(
    initialCode
      ? 'Barcode / QR not in store catalog yet — Quick Sale mode ready!'
      : 'Sell any unlisted item immediately without pre-entering inventory.',
  );

  // Background lookup for unknown scanned barcode/QR without blocking the cashier
  useEffect(() => {
    if (!initialCode.trim()) return;
    let cancelled = false;

    const runLookup = async () => {
      setEnriching(true);
      try {
        const resp = await fetch('/api/product/enrich', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: resolvedInitialBarcode,
            rawQrText: initialCode.trim(),
            category: businessCategory,
          }),
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as {
          found?: boolean;
          brandName?: string;
          genericName?: string;
          stripsPerBox?: number;
          tabsPerStrip?: number;
          buyPrice?: number;
          retailPrice?: number;
          batchNumber?: string;
          expiryDate?: string;
          source?: string;
        };
        if (cancelled || !data.found) return;

        setBrandName((prev) => prev || data.brandName || '');
        setGenericName((prev) => prev || data.genericName || '');
        if (data.stripsPerBox && data.stripsPerBox > 0) {
          setStripsPerBox((prev) => (prev === 10 ? Math.round(data.stripsPerBox!) : prev));
        }
        if (data.tabsPerStrip && data.tabsPerStrip > 0) {
          setTabsPerStrip((prev) => (prev === 10 ? Math.round(data.tabsPerStrip!) : prev));
        }
        if (data.retailPrice && data.retailPrice > 0) {
          setSellingBoxPrice((prev) => (prev <= 0 ? Math.round(data.retailPrice!) : prev));
          setMrpPrice((prev) => (prev <= 0 ? Math.round(data.retailPrice!) : prev));
        }
        if (data.buyPrice && data.buyPrice > 0) {
          setBuyPrice((prev) => (prev <= 0 ? Math.round(data.buyPrice!) : prev));
        }
        if (data.batchNumber) setBatchNumber((prev) => prev || data.batchNumber!);
        if (data.expiryDate) setExpiryDate((prev) => prev || data.expiryDate!);
        setLookupHint(`Identified "${data.brandName}" (${data.source || 'AI Lookup'}) — verify price & qty.`);
      } catch {
        // Offline or unreachable — quick sale remains completely unblocked
      } finally {
        if (!cancelled) setEnriching(false);
      }
    };

    runLookup();
    return () => {
      cancelled = true;
    };
  }, [initialCode, resolvedInitialBarcode]);

  const pkg = normalizePackaging(stripsPerBox, tabsPerStrip);
  const pricing = calculateLinePricing({
    boxPrice: sellingBoxPrice,
    stripsPerBox: pkg.stripsPerBox,
    tabsPerStrip: pkg.tabsPerStrip,
    qtyBoxes,
    qtyStrips,
    qtyTabs,
    discountPct: discMode === 'pct' ? discVal : 0,
    discountRs: discMode === 'rs' ? discVal : 0,
  });

  const canSubmit =
    brandName.trim().length > 0 && sellingBoxPrice > 0 && pricing.totalTablets > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const cleanName = brandName.trim();
    const cleanBarcode =
      barcode.trim() || `QS-${Date.now().toString().slice(-8)}`;
    const primaryUnit =
      qtyBoxes > 0 && qtyStrips === 0 && qtyTabs === 0
        ? 'Box'
        : qtyStrips > 0 && qtyBoxes === 0 && qtyTabs === 0
          ? 'Strip'
          : 'Single';

    const catMeta = getCategoryMeta(businessCategory);
    const item: CartItem = {
      productId: `unlisted-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      brandName: cleanName,
      genericName: genericName.trim() || (businessCategory === 'Pharmacy' && department === 'Cosmetics' ? 'Cosmetics Section' : 'Quick Sale Item'),
      batchNumber: batchNumber.trim() || 'QS-BATCH',
      expiryDate: expiryDate.trim() || catMeta.defaultExpiry || 'N/A',
      nearExpiry: false,
      ...(businessCategory === 'Pharmacy' ? { department } : {}),
      stripsPerBox: pkg.stripsPerBox,
      tabsPerStrip: pkg.tabsPerStrip,
      unitLabel: businessCategory === 'Pharmacy' && department === 'Medicines' ? 'Tabs' : catMeta.unitLabel,
      singleUnitName: businessCategory === 'Pharmacy' && department === 'Medicines' ? 'Tab' : catMeta.singleUnitName,
      boxPrice: Math.max(1, Math.round(sellingBoxPrice)),
      selectedUnit: primaryUnit,
      quantity: primaryUnit === 'Box' ? qtyBoxes : primaryUnit === 'Strip' ? qtyStrips : pricing.totalTablets,
      qtyBoxes,
      qtyStrips,
      qtyTabs,
      itemDiscountPct: discMode === 'pct' ? Math.min(100, Math.max(0, discVal)) : 0,
      itemDiscountAmount: discMode === 'rs' ? Math.max(0, Math.round(discVal)) : 0,
      isUnlisted: true,
      unlistedBuyPrice: buyPrice > 0 ? Math.round(buyPrice) : 0,
      unlistedMrp: mrpPrice > 0 ? Math.round(mrpPrice) : Math.round(sellingBoxPrice),
      unlistedBarcode: cleanBarcode,
      unlistedSaveToCatalog: saveToInventory,
      startingStockBoxes: Math.max(qtyBoxes, startingStockBoxes),
    };

    onAddToCart(item);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/65 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm"
      >
        <div className="flex items-start justify-between gap-gutter-sm">
          <div className="min-w-0">
            <span className="font-label text-label-sm text-light-secondary dark:text-dark-secondary uppercase">
              Smart Quick Sale · Unlisted Medicine
            </span>
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Instant Bill Without Pre-Entry
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick Sale"
            className="w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        {lookupHint && (
          <div className="rounded px-gutter-sm py-gutter-xs bg-light-primary-container/35 dark:bg-dark-primary-container/30 border border-light-primary/35 font-body text-body-md text-light-on-surface dark:text-dark-on-surface flex items-center justify-between gap-2">
            <span>{lookupHint}</span>
            {enriching && (
              <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary shrink-0">
                Searching...
              </span>
            )}
          </div>
        )}

        {businessCategory === 'Pharmacy' && (
          <div className="flex items-center justify-between gap-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-2">
            <span className="font-label text-label-sm">Section:</span>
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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">1. Product Name *</span>
            <input
              required
              autoFocus
              type="text"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder={`e.g., ${getCategoryMeta(businessCategory).sampleItemPlaceholder}`}
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Scanned Barcode / QR</span>
            <input
              type="text"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Optional or scanned code"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
            />
          </label>
        </div>

        {/* Editable Packaging Structure */}
        <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm">Packaging Formula (Editable)</span>
            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
              1 Box = {pkg.stripsPerBox}×{pkg.tabsPerStrip} ({pkg.unitsPerBox} Tabs)
            </span>
          </div>
          <div className="grid grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Strips per Box</span>
              <input
                type="number"
                min={1}
                value={stripsPerBox}
                onChange={(e) => setStripsPerBox(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Tablets per Strip</span>
              <input
                type="number"
                min={1}
                value={tabsPerStrip}
                onChange={(e) => setTabsPerStrip(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
              />
            </label>
          </div>
        </div>

        {/* Boxes + Strips + Tablets Combined Quantity */}
        <div className="grid grid-cols-3 gap-gutter-xs">
          <label className="flex flex-col gap-1 rounded border border-light-primary/40 dark:border-dark-primary/40 p-gutter-xs">
            <span className="font-label text-label-sm text-light-primary dark:text-dark-primary">
              2. Boxes
            </span>
            <input
              type="number"
              min={0}
              value={qtyBoxes}
              onChange={(e) => setQtyBoxes(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1 rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-label-sm">3. Strips</span>
            <input
              type="number"
              min={0}
              value={qtyStrips}
              onChange={(e) => setQtyStrips(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1 rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-label-sm">4. Tablets</span>
            <input
              type="number"
              min={0}
              value={qtyTabs}
              onChange={(e) => setQtyTabs(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
            />
          </label>
        </div>

        {/* Pricing */}
        <div className="grid grid-cols-3 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">5. Selling / Box (Rs.) *</span>
            <input
              required
              type="number"
              min={1}
              value={sellingBoxPrice || ''}
              onChange={(e) => setSellingBoxPrice(Math.max(0, Number(e.target.value) || 0))}
              placeholder="e.g., 500"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-primary/60 font-mono text-mono-md tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">6. Purchase (Opt.)</span>
            <input
              type="number"
              min={0}
              value={buyPrice || ''}
              onChange={(e) => setBuyPrice(Math.max(0, Number(e.target.value) || 0))}
              placeholder="Buy cost"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">7. MRP (Opt.)</span>
            <input
              type="number"
              min={0}
              value={mrpPrice || ''}
              onChange={(e) => setMrpPrice(Math.max(0, Number(e.target.value) || 0))}
              placeholder="Printed MRP"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
            />
          </label>
        </div>

        {/* Discount + Optional Batch / Expiry */}
        <div className="grid grid-cols-3 gap-gutter-sm">
          <div className="flex flex-col gap-1">
            <span className="font-label text-label-sm">8. Discount</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDiscMode((m) => (m === 'pct' ? 'rs' : 'pct'))}
                className="h-10 px-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-primary"
              >
                {discMode === 'pct' ? '%' : 'Rs.'}
              </button>
              <input
                type="number"
                min={0}
                value={discVal}
                onChange={(e) => setDiscVal(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-10 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
              />
            </div>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">9. Batch # (Opt.)</span>
            <input
              type="text"
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
              placeholder="Optional"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">10. Expiry (Opt.)</span>
            <input
              type="text"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              placeholder="MM/YYYY"
              className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
            />
          </label>
        </div>

        {/* Save permanently option */}
        <div className="p-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-xs">
          <label className="flex items-start gap-gutter-xs cursor-pointer">
            <input
              type="checkbox"
              checked={saveToInventory}
              onChange={(e) => setSaveToInventory(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-light-primary"
            />
            <div>
              <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface block">
                Save permanently to Store Inventory
              </span>
              <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Next time you scan this barcode/QR, SMARTBIZ recognizes it automatically.
              </span>
            </div>
          </label>
          {saveToInventory && (
            <label className="flex items-center justify-between gap-2 pl-6 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Opening Boxes in Stock (before this bill)
              </span>
              <input
                type="number"
                min={Math.max(1, qtyBoxes)}
                value={Math.max(Math.max(1, qtyBoxes), startingStockBoxes)}
                onChange={(e) => setStartingStockBoxes(Math.max(Math.max(1, qtyBoxes), Math.round(Number(e.target.value) || 1)))}
                className="w-20 min-h-8 px-2 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
              />
            </label>
          )}
        </div>

        {/* Live Total Bar */}
        <div className="flex items-center justify-between pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
          <div>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              Total: {pricing.totalTablets} Tablets · Rs. {pricing.unitPricePerTab}/Tab
            </p>
            {pricing.discountAmount > 0 && (
              <p className="font-mono text-mono-sm text-light-secondary dark:text-dark-secondary tabular-nums">
                Discount: -Rs. {pricing.discountAmount.toLocaleString()}
              </p>
            )}
          </div>
          <p className="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums">
            Rs. {pricing.netTotal.toLocaleString()}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-gutter-sm">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-50"
          >
            Add to Bill
          </button>
        </div>
      </form>
    </div>
  );
}
