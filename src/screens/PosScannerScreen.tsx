import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BusinessCategory,
  CartItem,
  HeldBill,
  Language,
  NavTab,
  PaymentMethod,
  Product,
  ReturnItem,
  ReturnRecord,
  SaleRecord,
  SaleUnitType,
  UdharRecord,
  UserRole,
} from '../types';
import { t } from '../i18n';
import { SmartLiveScanner } from '../components/SmartLiveScanner';
import {
  buildUdharCustomerDirectory,
  filterUdharCustomerDirectory,
  filterUdharRecordsSmart,
} from '../utils/udharSearch';
import { parseProductQrPayload } from '../utils/qrParsers';
import {
  calculateBillTotals,
  calculateLinePricing,
  checkDiscountPermission,
  DEFAULT_DISCOUNT_POLICY,
  formatCartItemQtyLabel,
  getCartItemBreakdown,
  getUnitPriceForType,
  normalizePackaging,
  type DiscountPolicy,
} from '../utils/posCalculations';
import { QuickSaleUnlistedModal } from '../components/QuickSaleUnlistedModal';
import { InvoiceReceiptModal } from '../components/InvoiceReceiptModal';
import { EditBillModal, type EditBillPayload } from '../components/EditBillModal';
import {
  CustomerStatementModal,
  type CustomerKhataSummary,
} from '../components/CustomerStatementModal';

import {
  computeProfitMarginPct,
  daysUntilExpiry,
  isBelowCostPrice,
  resolveProductDepartment,
} from '../utils/inventoryIntelligence';

interface ScannedInsightState {
  rawCode: string;
  source: 'Catalog Match' | 'QR Payload' | 'AI Recognition';
  matchedProduct?: Product;
  loading?: boolean;
  brandName: string;
  genericName: string;
  dosageForm: string;
  department: string;
  manufacturer: string;
  ean13: string;
  batchNumber: string;
  expiryDate: string;
  retailPrice: number;
  buyPrice: number;
  stripsPerBox: number;
  tabsPerStrip: number;
  boxesOnHand?: number;
  totalUnitsOnHand?: number;
  unitLabel?: string;
}

interface PosScannerScreenProps {
  lang: Language;
  storeName: string;
  businessCategory?: BusinessCategory;
  userRole: UserRole;
  discountPolicy?: DiscountPolicy;
  products: Product[];
  sales: SaleRecord[];
  cart: CartItem[];
  heldBills: HeldBill[];
  returnCart: ReturnItem[];
  udharRecords: UdharRecord[];
  unreadNotificationsCount?: number;
  onSetCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  onSetReturnCart: React.Dispatch<React.SetStateAction<ReturnItem[]>>;
  onHoldBill: (discountPct: number, netTotal: number) => void;
  onRestoreBill: (billId: string) => void;
  onNavigateTab: (tab: NavTab) => void;
  onOpenAiCameraEntry: () => void;
  onOpenBarcodeStudio?: () => void;
  onOpenNotifications?: () => void;
  onCompleteSale: (params: {
    paymentMethod: PaymentMethod;
    discountPct: number;
    subtotal: number;
    discountAmount: number;
    netTotal: number;
    customerName?: string;
    customerPhone?: string;
    advancePaid?: number;
    advanceMethod?: 'Cash' | 'Card' | 'Digital';
    udharNotes?: string;
    amountReceived?: number;
    changeReturned?: number;
    balanceDue?: number;
    clientTxnId?: string;
  }) => Promise<SaleRecord>;
  onEditSale: (saleId: string, payload: EditBillPayload) => Promise<void>;
  onCompleteReturn: (params: {
    refundMethod: PaymentMethod;
    reason: string;
    restocked: boolean;
    refundTotal: number;
  }) => Promise<ReturnRecord>;
  onCreateManualUdhar: (params: {
    customerName: string;
    customerPhone: string;
    itemsSummary: string;
    totalAmount: number;
    advancePaid: number;
    notes: string;
  }) => Promise<UdharRecord>;
  onRecordUdharPayment: (
    udharId: string,
    amountReceived: number,
    method: 'Cash' | 'Card' | 'Digital',
    noteUpdate?: string,
  ) => Promise<UdharRecord | null>;
  onRecordCustomerUdharPayment?: (params: {
    customerName: string;
    customerPhone?: string;
    amountReceived: number;
    method: 'Cash' | 'Card' | 'Digital';
    note?: string;
  }) => Promise<{ totalApplied: number; remainingOutstanding: number }>;
}

function getUnitPrice(
  boxPrice: number,
  stripsPerBox: number,
  tabsPerStrip: number,
  unit: SaleUnitType,
): number {
  return getUnitPriceForType(boxPrice, stripsPerBox, tabsPerStrip, unit);
}

function getTabsPerUnit(stripsPerBox: number, tabsPerStrip: number, unit: SaleUnitType): number {
  const pkg = normalizePackaging(stripsPerBox, tabsPerStrip);
  if (unit === 'Box') return pkg.unitsPerBox;
  if (unit === 'Strip') return pkg.tabsPerStrip;
  return 1;
}

function formatTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function PosScannerScreen({
  lang,
  storeName,
  businessCategory = 'Pharmacy',
  userRole,
  discountPolicy = DEFAULT_DISCOUNT_POLICY,
  products,
  sales,
  cart,
  heldBills,
  returnCart,
  udharRecords,
  unreadNotificationsCount = 0,
  onSetCart,
  onSetReturnCart,
  onHoldBill,
  onRestoreBill,
  onNavigateTab,
  onOpenAiCameraEntry,
  onOpenBarcodeStudio,
  onOpenNotifications,
  onCompleteSale,
  onEditSale,
  onCompleteReturn,
  onCreateManualUdhar,
  onRecordUdharPayment,
  onRecordCustomerUdharPayment,
}: PosScannerScreenProps) {
  const [counterMode, setCounterMode] = useState<'sale' | 'quick_sale' | 'history' | 'return' | 'udhar'>('sale');
  const [pharmacySection, setPharmacySection] = useState<'all' | 'Medicines' | 'Cosmetics'>('all');
  const [showLauncher, setShowLauncher] = useState(true);
  const [discMode, setDiscMode] = useState<'pct' | 'rs'>('pct');
  const [discValue, setDiscValue] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('Cash');
  const [returnReason, setReturnReason] = useState<string>('Customer changed mind');
  const [restockReturned, setRestockReturned] = useState<boolean>(true);

  // Payment received & change / optional customer info for any invoice
  const [amountReceivedInput, setAmountReceivedInput] = useState<string>('');
  const [invoiceCustomerName, setInvoiceCustomerName] = useState('');
  const [invoiceCustomerPhone, setInvoiceCustomerPhone] = useState('');

  // Udhar checkout customer details
  const [udharCustomerName, setUdharCustomerName] = useState('');
  const [udharCustomerPhone, setUdharCustomerPhone] = useState('');
  const [udharCheckoutSearch, setUdharCheckoutSearch] = useState('');
  const [udharAdvancePaid, setUdharAdvancePaid] = useState<number>(0);
  const [udharAdvanceMethod, setUdharAdvanceMethod] = useState<'Cash' | 'Card' | 'Digital'>('Cash');
  const [udharNotes, setUdharNotes] = useState('');
  const [udharError, setUdharError] = useState<string | null>(null);

  // Udhar Khata session UI state
  const [udharViewMode, setUdharViewMode] = useState<'invoices' | 'statements'>('invoices');
  const [selectedStatement, setSelectedStatement] = useState<CustomerKhataSummary | null>(null);
  const [udharSearch, setUdharSearch] = useState('');
  const [udharFilter, setUdharFilter] = useState<'pending' | 'paid' | 'all'>('pending');
  const [recoveryRecord, setRecoveryRecord] = useState<UdharRecord | null>(null);
  const [recoveryAmount, setRecoveryAmount] = useState<number>(0);
  const [recoveryMethod, setRecoveryMethod] = useState<'Cash' | 'Card' | 'Digital'>('Cash');
  const [recoveryNotes, setRecoveryNotes] = useState('');
  const [customerRecoveryTarget, setCustomerRecoveryTarget] = useState<CustomerKhataSummary | null>(null);
  const [customerRecoveryAmount, setCustomerRecoveryAmount] = useState<number>(0);
  const [customerRecoveryMethod, setCustomerRecoveryMethod] = useState<'Cash' | 'Card' | 'Digital'>('Cash');
  const [customerRecoveryNotes, setCustomerRecoveryNotes] = useState('');
  const [showManualUdharModal, setShowManualUdharModal] = useState(false);
  const [manualUdharName, setManualUdharName] = useState('');
  const [manualUdharPhone, setManualUdharPhone] = useState('');
  const [manualUdharItems, setManualUdharItems] = useState('');
  const [manualUdharTotal, setManualUdharTotal] = useState('');
  const [manualUdharAdvance, setManualUdharAdvance] = useState('');
  const [manualUdharNotes, setManualUdharNotes] = useState('');
  const [udharSlipModal, setUdharSlipModal] = useState<UdharRecord | null>(null);

  // Quick Sale (unlisted) modal state
  const [showQuickSaleModal, setShowQuickSaleModal] = useState(false);
  const [quickSaleInitialCode, setQuickSaleInitialCode] = useState('');

  // Manager / Owner PIN override modal for discounts above role cap
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [approvalPinInput, setApprovalPinInput] = useState('');
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const [manualQuery, setManualQuery] = useState('');
  const [scannerStartSignal, setScannerStartSignal] = useState(0);
  const [scanIdx, setScanIdx] = useState(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; time: string }>(() => ({
    ok: true,
    text:
      products.length === 0
        ? 'Counter ready · Scan any barcode/QR for Quick Sale or add inventory'
        : `Scanner ready · ${products.length} catalog SKUs loaded`,
    time: formatTimeHHMM(),
  }));

  // Combined Boxes + Strips + Tablets selector modal after scanning/picking catalog medicine
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  const [pendingBoxes, setPendingBoxes] = useState<number>(0);
  const [pendingStrips, setPendingStrips] = useState<number>(1);
  const [pendingTabs, setPendingTabs] = useState<number>(0);
  const [pendingStripsPerBox, setPendingStripsPerBox] = useState<number>(10);
  const [pendingTabsPerStrip, setPendingTabsPerStrip] = useState<number>(10);
  const [pendingDiscType, setPendingDiscType] = useState<'pct' | 'rs'>('pct');
  const [pendingDiscVal, setPendingDiscVal] = useState<number>(0);

  const [receiptModal, setReceiptModal] = useState<SaleRecord | null>(null);
  const [editingSale, setEditingSale] = useState<SaleRecord | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | PaymentMethod | 'edited'>('all');
  const [scannedInsight, setScannedInsight] = useState<ScannedInsightState | null>(null);
  const [returnReceiptModal, setReturnReceiptModal] = useState<ReturnRecord | null>(null);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [completing, setCompleting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const udharNameInputRef = useRef<HTMLInputElement | null>(null);
  const scanBurstRef = useRef<{ chars: string; lastTs: number }>({ chars: '', lastTs: 0 });

  const openProductSelector = (product: Product) => {
    if (product.status === 'expired' || product.status === 'returned') {
      setFeedback({
        ok: false,
        text: `Blocked: Batch #${product.batchNumber} expired ${product.expiryDate} — cannot sell`,
        time: formatTimeHHMM(),
      });
      return;
    }
    if (product.totalUnitsOnHand <= 0) {
      setFeedback({
        ok: false,
        text: `Out of stock: ${product.brandName} has 0 ${product.unitLabel} left`,
        time: formatTimeHHMM(),
      });
      return;
    }

    const existingInCart = cart.find((c) => c.productId === product.id);
    if (existingInCart) {
      const bd = getCartItemBreakdown(existingInCart);
      setPendingBoxes(bd.qtyBoxes);
      setPendingStrips(bd.qtyStrips);
      setPendingTabs(bd.qtyTabs);
      setPendingStripsPerBox(existingInCart.stripsPerBox);
      setPendingTabsPerStrip(existingInCart.tabsPerStrip);
      if ((existingInCart.itemDiscountAmount || 0) > 0) {
        setPendingDiscType('rs');
        setPendingDiscVal(existingInCart.itemDiscountAmount || 0);
      } else {
        setPendingDiscType('pct');
        setPendingDiscVal(existingInCart.itemDiscountPct || 0);
      }
    } else {
      setPendingBoxes(0);
      setPendingStrips(product.stripsPerBox > 1 ? 1 : 0);
      setPendingTabs(product.stripsPerBox <= 1 ? 1 : 0);
      setPendingStripsPerBox(Math.max(1, product.stripsPerBox));
      setPendingTabsPerStrip(Math.max(1, product.tabsPerStrip));
      setPendingDiscType('pct');
      setPendingDiscVal(0);
    }
    setPendingProduct(product);
    setFeedback({
      ok: true,
      text: `Scanned ${product.brandName} — enter Boxes, Strips & ${product.unitLabel}`,
      time: formatTimeHHMM(),
    });
  };

  const confirmPendingProductToCart = () => {
    if (!pendingProduct) return;
    const pkg = normalizePackaging(pendingStripsPerBox, pendingTabsPerStrip);
    const b = Math.max(0, Math.round(pendingBoxes || 0));
    const s = Math.max(0, Math.round(pendingStrips || 0));
    const tabCount = Math.max(0, Math.round(pendingTabs || 0));
    const pricing = calculateLinePricing({
      boxPrice: pendingProduct.retailPrice,
      stripsPerBox: pkg.stripsPerBox,
      tabsPerStrip: pkg.tabsPerStrip,
      qtyBoxes: b,
      qtyStrips: s,
      qtyTabs: tabCount,
    });

    if (pricing.totalTablets <= 0) {
      setFeedback({
        ok: false,
        text: 'Select at least 1 Box, Strip, or Tablet',
        time: formatTimeHHMM(),
      });
      return;
    }

    if (pricing.totalTablets > pendingProduct.totalUnitsOnHand) {
      setFeedback({
        ok: false,
        text: `Only ${pendingProduct.totalUnitsOnHand} ${pendingProduct.unitLabel} available for ${pendingProduct.brandName}`,
        time: formatTimeHHMM(),
      });
      return;
    }

    const cleanDisc = Math.max(0, pendingDiscVal || 0);
    const itemDiscountPct = pendingDiscType === 'pct' ? Math.min(100, cleanDisc) : 0;
    const itemDiscountAmount = pendingDiscType === 'rs' ? Math.round(cleanDisc) : 0;
    const primaryUnit: SaleUnitType =
      b > 0 && s === 0 && tabCount === 0
        ? 'Box'
        : s > 0 && b === 0 && tabCount === 0
          ? 'Strip'
          : 'Single';
    const primaryQty =
      primaryUnit === 'Box' ? b : primaryUnit === 'Strip' ? s : pricing.totalTablets;

    onSetCart((prev) => {
      const existing = prev.find((c) => c.productId === pendingProduct.id);
      if (existing) {
        return prev.map((c) =>
          c.productId === pendingProduct.id
            ? {
                ...c,
                stripsPerBox: pkg.stripsPerBox,
                tabsPerStrip: pkg.tabsPerStrip,
                selectedUnit: primaryUnit,
                quantity: primaryQty,
                qtyBoxes: b,
                qtyStrips: s,
                qtyTabs: tabCount,
                itemDiscountPct,
                itemDiscountAmount,
              }
            : c,
        );
      }
      const newItem: CartItem = {
        productId: pendingProduct.id,
        brandName: pendingProduct.brandName,
        genericName: pendingProduct.genericName,
        batchNumber: pendingProduct.batchNumber,
        expiryDate: pendingProduct.expiryDate,
        nearExpiry: pendingProduct.status === 'expiring',
        department: resolveProductDepartment(pendingProduct, businessCategory),
        stripsPerBox: pkg.stripsPerBox,
        tabsPerStrip: pkg.tabsPerStrip,
        unitLabel: pendingProduct.unitLabel,
        singleUnitName: pendingProduct.singleUnitName,
        boxPrice: pendingProduct.retailPrice,
        selectedUnit: primaryUnit,
        quantity: primaryQty,
        qtyBoxes: b,
        qtyStrips: s,
        qtyTabs: tabCount,
        itemDiscountPct,
        itemDiscountAmount,
      };
      return [...prev, newItem];
    });

    const summaryText = formatCartItemQtyLabel({
      selectedUnit: primaryUnit,
      quantity: primaryQty,
      qtyBoxes: b,
      qtyStrips: s,
      qtyTabs: tabCount,
      stripsPerBox: pkg.stripsPerBox,
      tabsPerStrip: pkg.tabsPerStrip,
      singleUnitName: pendingProduct.singleUnitName,
      unitLabel: pendingProduct.unitLabel,
    });
    setFeedback({
      ok: true,
      text: `Added ${summaryText} (${pricing.totalTablets} ${pendingProduct.unitLabel}) × ${pendingProduct.brandName}`,
      time: formatTimeHHMM(),
    });
    setPendingProduct(null);
  };

  const addProductToReturnCart = (product: Product) => {
    const existing = returnCart.find((r) => r.productId === product.id);
    const boxPrice = Math.max(1, product.retailPrice);
    if (existing) {
      onSetReturnCart((prev) =>
        prev.map((r) =>
          r.productId === product.id ? { ...r, quantity: r.quantity + 1 } : r,
        ),
      );
    } else {
      const newItem: ReturnItem = {
        productId: product.id,
        brandName: product.brandName,
        genericName: product.genericName,
        batchNumber: product.batchNumber,
        expiryDate: product.expiryDate,
        stripsPerBox: product.stripsPerBox,
        tabsPerStrip: product.tabsPerStrip,
        unitLabel: product.unitLabel,
        singleUnitName: product.singleUnitName,
        unitRefundPrice: boxPrice,
        selectedUnit: 'Box',
        quantity: 1,
      };
      onSetReturnCart((prev) => [...prev, newItem]);
    }

    setFeedback({
      ok: true,
      text: `Return item added: ${product.brandName} (${product.ean13})`,
      time: formatTimeHHMM(),
    });
  };

  const findCatalogProductByCode = (rawCode: string): Product | undefined => {
    const parsed = parseProductQrPayload(rawCode);
    const candidates = [parsed.ean13, rawCode, parsed.brandName, parsed.batchNumber]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim().toLowerCase());

    for (const c of candidates) {
      const noLeadZero = c.replace(/^0+/, '');
      const match = products.find((p) => {
        const pEan = p.ean13.trim().toLowerCase();
        const pNoZero = pEan.replace(/^0+/, '');
        return (
          pEan === c ||
          (noLeadZero && pNoZero === noLeadZero) ||
          p.brandName.trim().toLowerCase() === c ||
          p.batchNumber.trim().toLowerCase() === c
        );
      });
      if (match) return match;
    }
    return undefined;
  };

  const openQuickSaleForCode = (code: string) => {
    setQuickSaleInitialCode(code);
    setShowQuickSaleModal(true);
    setFeedback({
      ok: true,
      text: `Unlisted code "${code.slice(0, 28)}" — Smart Quick Sale opened for instant billing`,
      time: formatTimeHHMM(),
    });
  };

  const populateCatalogInsight = (product: Product, rawCode?: string) => {
    const dept = resolveProductDepartment(product, businessCategory);
    setScannedInsight({
      rawCode: rawCode || product.ean13,
      source: 'Catalog Match',
      matchedProduct: product,
      loading: false,
      brandName: product.brandName,
      genericName: product.genericName,
      dosageForm: product.dosageForm,
      department: dept,
      manufacturer: product.manufacturer,
      ean13: product.ean13,
      batchNumber: product.batchNumber,
      expiryDate: product.expiryDate,
      retailPrice: product.retailPrice,
      buyPrice: product.buyPrice,
      stripsPerBox: product.stripsPerBox,
      tabsPerStrip: product.tabsPerStrip,
      boxesOnHand: product.boxesOnHand,
      totalUnitsOnHand: product.totalUnitsOnHand,
      unitLabel: product.unitLabel,
    });
  };

  const inspectUnknownScanInsight = async (code: string) => {
    const parsed = parseProductQrPayload(code);
    const resolvedEan =
      parsed.ean13 || (!/^https?:\/\//i.test(code.trim()) ? code.trim().slice(0, 64) : '');
    setScannedInsight({
      rawCode: code,
      source: parsed.isStructuredQr ? 'QR Payload' : 'AI Recognition',
      loading: true,
      brandName: parsed.brandName || (resolvedEan ? `Scanned Item (${resolvedEan})` : 'Scanned QR Item'),
      genericName: parsed.genericName || 'Identifying formula...',
      dosageForm: parsed.dosageForm || 'Pack',
      department: businessCategory === 'Cosmetics' ? 'Cosmetics' : 'General',
      manufacturer: parsed.manufacturer || 'Pending Lookup',
      ean13: resolvedEan || 'QR',
      batchNumber: parsed.batchNumber || '—',
      expiryDate: parsed.expiryDate || '—',
      retailPrice: parsed.retailPrice || 0,
      buyPrice: parsed.buyPrice || 0,
      stripsPerBox: parsed.stripsPerBox || 10,
      tabsPerStrip: parsed.tabsPerStrip || 10,
    });

    try {
      const resp = await fetch('/api/product/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: resolvedEan,
          rawQrText: code.trim(),
          category: businessCategory,
        }),
      });
      if (!resp.ok) {
        setScannedInsight((prev) => (prev && prev.rawCode === code ? { ...prev, loading: false } : prev));
        return;
      }
      const data = (await resp.json()) as {
        found?: boolean;
        brandName?: string;
        genericName?: string;
        dosageForm?: string;
        manufacturer?: string;
        ean13?: string;
        batchNumber?: string;
        expiryDate?: string;
        stripsPerBox?: number;
        tabsPerStrip?: number;
        buyPrice?: number;
        retailPrice?: number;
      };
      setScannedInsight((prev) => {
        if (!prev || prev.rawCode !== code) return prev;
        return {
          ...prev,
          loading: false,
          source: data.found ? 'AI Recognition' : prev.source,
          brandName: parsed.brandName || data.brandName || prev.brandName,
          genericName:
            parsed.genericName || data.genericName || (data.found ? 'Verified' : 'Unlisted in Store'),
          dosageForm: parsed.dosageForm || data.dosageForm || prev.dosageForm,
          manufacturer: parsed.manufacturer || data.manufacturer || prev.manufacturer,
          ean13: resolvedEan || data.ean13 || prev.ean13,
          batchNumber: parsed.batchNumber || data.batchNumber || prev.batchNumber,
          expiryDate: parsed.expiryDate || data.expiryDate || prev.expiryDate,
          retailPrice: parsed.retailPrice || data.retailPrice || prev.retailPrice,
          buyPrice: parsed.buyPrice || data.buyPrice || prev.buyPrice,
          stripsPerBox: parsed.stripsPerBox || data.stripsPerBox || prev.stripsPerBox,
          tabsPerStrip: parsed.tabsPerStrip || data.tabsPerStrip || prev.tabsPerStrip,
        };
      });
    } catch {
      setScannedInsight((prev) => (prev && prev.rawCode === code ? { ...prev, loading: false } : prev));
    }
  };

  const handleDecodedBarcode = (code: string) => {
    const match = findCatalogProductByCode(code);
    if (!match) {
      inspectUnknownScanInsight(code);
      if (counterMode === 'return') {
        const parsed = parseProductQrPayload(code);
        setFeedback({
          ok: false,
          text: `Code ${parsed.ean13 || parsed.brandName || code} not found in catalog for return`,
          time: formatTimeHHMM(),
        });
        return;
      }
      // Never block sale on unknown medicine — open Smart Quick Sale immediately
      openQuickSaleForCode(code);
      return;
    }
    populateCatalogInsight(match, code);
    if (counterMode === 'return') {
      addProductToReturnCart(match);
    } else {
      openProductSelector(match);
    }
  };

  const latestDecodeHandlerRef = useRef(handleDecodedBarcode);
  latestDecodeHandlerRef.current = handleDecodedBarcode;

  const handleAiVisionImageFallback = async (
    imgPayload: { imageBase64: string; mimeType: string } | null,
  ): Promise<boolean> => {
    if (!imgPayload) return false;
    try {
      const resp = await fetch('/api/product/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imgPayload.imageBase64,
          mimeType: imgPayload.mimeType,
          category: businessCategory,
        }),
      });
      if (!resp.ok) return false;
      const data = (await resp.json()) as {
        found?: boolean;
        brandName?: string;
        genericName?: string;
        dosageForm?: string;
        manufacturer?: string;
        ean13?: string;
        batchNumber?: string;
        expiryDate?: string;
        stripsPerBox?: number;
        tabsPerStrip?: number;
        buyPrice?: number;
        retailPrice?: number;
      };
      const detectedCode = (data.ean13 || '').trim();
      const detectedBrand = (data.brandName || '').trim();
      if (!data.found && !detectedCode && !detectedBrand) {
        return false;
      }

      const catalogMatch =
        (detectedCode ? findCatalogProductByCode(detectedCode) : undefined) ||
        (detectedBrand ? findCatalogProductByCode(detectedBrand) : undefined);

      if (catalogMatch) {
        populateCatalogInsight(catalogMatch, detectedCode || catalogMatch.ean13);
        if (counterMode === 'return') {
          addProductToReturnCart(catalogMatch);
        } else {
          openProductSelector(catalogMatch);
        }
        return true;
      }

      const rawIdentifier = detectedCode || detectedBrand;
      setScannedInsight({
        rawCode: rawIdentifier,
        source: 'AI Recognition',
        loading: false,
        brandName: detectedBrand || `Scanned Item (${detectedCode})`,
        genericName: data.genericName || 'AI Pack Recognition',
        dosageForm: data.dosageForm || 'Pack',
        department: businessCategory === 'Cosmetics' ? 'Cosmetics' : 'General',
        manufacturer: data.manufacturer || '—',
        ean13: detectedCode || 'N/A',
        batchNumber: data.batchNumber || '—',
        expiryDate: data.expiryDate || '—',
        retailPrice: data.retailPrice || 0,
        buyPrice: data.buyPrice || 0,
        stripsPerBox: data.stripsPerBox || 10,
        tabsPerStrip: data.tabsPerStrip || 10,
      });

      if (counterMode === 'return') {
        setFeedback({
          ok: false,
          text: `${detectedBrand || detectedCode} recognized by AI, not found in store catalog for return`,
          time: formatTimeHHMM(),
        });
        return true;
      }

      const quickPayload: Record<string, string | number> = {};
      if (detectedCode) quickPayload.ean13 = detectedCode;
      if (detectedBrand) quickPayload.brandName = detectedBrand;
      if (data.genericName) quickPayload.genericName = data.genericName;
      if (data.dosageForm) quickPayload.dosageForm = data.dosageForm;
      if (data.manufacturer) quickPayload.manufacturer = data.manufacturer;
      if (data.batchNumber) quickPayload.batchNumber = data.batchNumber;
      if (data.expiryDate) quickPayload.expiryDate = data.expiryDate;
      if (data.stripsPerBox && data.stripsPerBox > 0) quickPayload.stripsPerBox = data.stripsPerBox;
      if (data.tabsPerStrip && data.tabsPerStrip > 0) quickPayload.tabsPerStrip = data.tabsPerStrip;
      if (data.retailPrice && data.retailPrice > 0) quickPayload.retailPrice = data.retailPrice;
      if (data.buyPrice && data.buyPrice > 0) quickPayload.buyPrice = data.buyPrice;

      setQuickSaleInitialCode(JSON.stringify(quickPayload));
      setShowQuickSaleModal(true);
      setFeedback({
        ok: true,
        text: `AI recognized "${detectedBrand || detectedCode}" — Quick Sale ready`,
        time: formatTimeHHMM(),
      });
      return true;
    } catch {
      return false;
    }
  };

  const handleTestScan = () => {
    if (products.length === 0) {
      inspectUnknownScanInsight('8964001099012');
      openQuickSaleForCode('8964001099012');
      return;
    }
    const scanOrder = products.slice(0, 6);
    const target = scanOrder[scanIdx % scanOrder.length];
    setScanIdx((prev) => prev + 1);
    populateCatalogInsight(target, target.ean13);
    if (counterMode === 'return') {
      addProductToReturnCart(target);
    } else {
      openProductSelector(target);
    }
  };

  const searchMatches = useMemo(() => {
    const q = manualQuery.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter((p) => {
        if (
          businessCategory === 'Pharmacy' &&
          pharmacySection !== 'all' &&
          resolveProductDepartment(p, businessCategory) !== pharmacySection
        ) {
          return false;
        }
        return (
          p.brandName.toLowerCase().includes(q) ||
          p.genericName.toLowerCase().includes(q) ||
          p.ean13.toLowerCase().includes(q) ||
          p.batchNumber.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
  }, [manualQuery, products, businessCategory, pharmacySection]);

  const quickPickProducts = useMemo(() => {
    return products
      .filter((p) => {
        if (p.status === 'expired' || p.status === 'returned' || p.totalUnitsOnHand <= 0) {
          return false;
        }
        if (
          businessCategory === 'Pharmacy' &&
          pharmacySection !== 'all' &&
          resolveProductDepartment(p, businessCategory) !== pharmacySection
        ) {
          return false;
        }
        return true;
      })
      .slice(0, 8);
  }, [products, businessCategory, pharmacySection]);

  const handleManualAdd = () => {
    const raw = manualQuery.trim();
    if (!raw) return;
    const match = findCatalogProductByCode(raw) ?? searchMatches[0];
    if (!match) {
      if (counterMode === 'return') {
        setFeedback({
          ok: false,
          text: `No catalog match found for "${raw}"`,
          time: formatTimeHHMM(),
        });
        return;
      }
      openQuickSaleForCode(raw);
      setManualQuery('');
      return;
    }
    populateCatalogInsight(match, match.ean13);
    if (counterMode === 'return') {
      addProductToReturnCart(match);
    } else {
      openProductSelector(match);
    }
    setManualQuery('');
  };

  const parsedAmountReceived =
    amountReceivedInput.trim() === '' ? undefined : Math.max(0, Math.round(Number(amountReceivedInput) || 0));

  const cartTotals = useMemo(() => {
    return calculateBillTotals({
      cart,
      invoiceDiscountMode: discMode,
      invoiceDiscountValue: discValue,
      amountReceived: parsedAmountReceived,
    });
  }, [cart, discMode, discValue, parsedAmountReceived]);

  const discountPermission = useMemo(() => {
    return checkDiscountPermission({
      role: userRole,
      requestedDiscountPct: cartTotals.effectiveDiscountPct,
      policy: discountPolicy,
    });
  }, [userRole, cartTotals.effectiveDiscountPct, discountPolicy]);

  const refundTotal = useMemo(() => {
    return Math.round(
      returnCart.reduce((sum, item) => sum + Math.max(0, item.unitRefundPrice) * item.quantity, 0),
    );
  }, [returnCart]);

  const udharStats = useMemo(() => {
    let pendingAmount = 0;
    let recoveredAmount = 0;
    const pendingCustomerSet = new Set<string>();
    let pendingBills = 0;
    for (const rec of udharRecords) {
      pendingAmount += Math.max(0, rec.balanceAmount);
      recoveredAmount += Math.max(0, rec.paidAmount);
      if (rec.balanceAmount > 0) {
        pendingBills += 1;
        pendingCustomerSet.add(rec.customerName.trim().toLowerCase());
      }
    }
    return {
      pendingAmount,
      recoveredAmount,
      pendingCustomers: pendingCustomerSet.size,
      pendingBills,
    };
  }, [udharRecords]);

  const udharCustomerDirectory = useMemo(
    () => buildUdharCustomerDirectory(udharRecords),
    [udharRecords],
  );

  const udharCheckoutCustomers = useMemo(() => {
    const query = udharCheckoutSearch.trim() || udharCustomerName.trim();
    const filtered = filterUdharCustomerDirectory(udharCustomerDirectory, query);
    return query ? filtered.slice(0, 12) : filtered.slice(0, 8);
  }, [udharCustomerDirectory, udharCheckoutSearch, udharCustomerName]);

  const udharQuickJumpCustomers = useMemo(() => {
    const filtered = filterUdharCustomerDirectory(udharCustomerDirectory, udharSearch);
    return filtered.slice(0, 14);
  }, [udharCustomerDirectory, udharSearch]);

  const filteredUdharResult = useMemo(
    () => filterUdharRecordsSmart(udharRecords, { query: udharSearch, filter: udharFilter }),
    [udharRecords, udharSearch, udharFilter],
  );
  const filteredUdharRecords = filteredUdharResult.items;

  const customerStatementsResult = useMemo(() => {
    const map = new Map<string, CustomerKhataSummary>();
    for (const rec of udharRecords) {
      const name = rec.customerName.trim() || 'Walk-in Customer';
      const phone = rec.customerPhone.trim();
      const key = `${name.toLowerCase()}::${phone}`;
      const existing = map.get(key);
      if (existing) {
        existing.totalPurchases += Math.max(0, rec.totalAmount);
        existing.totalPaid += Math.max(0, rec.paidAmount);
        existing.outstandingBalance += Math.max(0, rec.balanceAmount);
        existing.billCount += 1;
        existing.records.push(rec);
      } else {
        map.set(key, {
          key,
          customerName: name,
          customerPhone: phone,
          totalPurchases: Math.max(0, rec.totalAmount),
          totalPaid: Math.max(0, rec.paidAmount),
          outstandingBalance: Math.max(0, rec.balanceAmount),
          billCount: 1,
          records: [rec],
        });
      }
    }
    const q = udharSearch.trim().toLowerCase();
    const qDigits = q.replace(/[^\d]/g, '');
    const allList = Array.from(map.values())
      .filter((c) => {
        if (!q) return true;
        if (qDigits.length >= 3 && c.customerPhone.replace(/[^\d]/g, '').includes(qDigits)) {
          return true;
        }
        return (
          c.customerName.toLowerCase().includes(q) ||
          c.customerPhone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.outstandingBalance - a.outstandingBalance);

    const statusList = allList.filter((c) => {
      if (udharFilter === 'pending') return c.outstandingBalance > 0;
      if (udharFilter === 'paid') return c.outstandingBalance <= 0;
      return true;
    });

    if (q.length > 0 && udharFilter !== 'all' && statusList.length === 0 && allList.length > 0) {
      return { items: allList, expandedFromFilter: true };
    }
    return { items: statusList, expandedFromFilter: false };
  }, [udharRecords, udharSearch, udharFilter]);
  const customerStatements = customerStatementsResult.items;

  const historyStats = useMemo(() => {
    let totalBilled = 0;
    let totalDiscounts = 0;
    let editedCount = 0;
    for (const s of sales) {
      totalBilled += Math.max(0, s.netTotal);
      totalDiscounts += Math.max(0, s.discountAmount);
      if (s.editedAtIso) editedCount += 1;
    }
    return {
      totalBills: sales.length,
      totalBilled,
      totalDiscounts,
      editedCount,
    };
  }, [sales]);

  const filteredSales = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sales
      .filter((s) => {
        if (historyFilter === 'edited' && !s.editedAtIso) return false;
        if (
          historyFilter !== 'all' &&
          historyFilter !== 'edited' &&
          s.paymentMethod !== historyFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          s.invoiceNumber.toLowerCase().includes(q) ||
          s.itemsSummary.toLowerCase().includes(q) ||
          s.cashierName.toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          (s.customerPhone || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  }, [sales, historySearch, historyFilter]);

  const executeSaleCompletion = async (overridePin?: string) => {
    if (cart.length === 0 || completing) return;
    setUdharError(null);
    setCompleting(true);
    try {
      // Optional online server validation check
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        try {
          const resp = await fetch('/api/sales/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              items: cart,
              invoiceDiscountMode: discMode,
              invoiceDiscountValue: discValue,
              amountReceived: parsedAmountReceived,
              role: userRole,
              policy: discountPolicy,
              managerOverridePin: overridePin,
            }),
          });
          if (resp.ok) {
            const check = (await resp.json()) as { authorized?: boolean; limitPct?: number };
            if (check.authorized === false) {
              setApprovalError(`Manager/Owner PIN required (limit ${check.limitPct ?? discountPolicy.maxCashierPct}%).`);
              setShowApprovalModal(true);
              return;
            }
          }
        } catch {
          // Offline fallback uses client verified totals cleanly
        }
      }

      const effectivePaid =
        paymentMethod === 'Udhar'
          ? Math.min(cartTotals.netTotal, Math.max(0, Math.round(udharAdvancePaid || 0)))
          : cartTotals.amountReceived;
      const effectiveChange =
        paymentMethod === 'Udhar' ? 0 : cartTotals.changeToReturn;
      const effectiveBal =
        paymentMethod === 'Udhar'
          ? Math.max(0, cartTotals.netTotal - effectivePaid)
          : cartTotals.remainingBalance;

      const resolvedUdharNote =
        paymentMethod === 'Udhar'
          ? udharNotes.trim() ||
            (effectivePaid > 0
              ? `Paid Rs. ${effectivePaid.toLocaleString()} (${udharAdvanceMethod}) at billing`
              : '')
          : undefined;

      const clientTxnId = `txn-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const sale = await onCompleteSale({
        paymentMethod,
        discountPct: cartTotals.effectiveDiscountPct,
        subtotal: cartTotals.grossSubtotal,
        discountAmount: cartTotals.totalDiscountAmount,
        netTotal: cartTotals.netTotal,
        customerName:
          paymentMethod === 'Udhar'
            ? udharCustomerName.trim()
            : invoiceCustomerName.trim() || undefined,
        customerPhone:
          paymentMethod === 'Udhar'
            ? udharCustomerPhone.trim()
            : invoiceCustomerPhone.trim() || undefined,
        advancePaid: paymentMethod === 'Udhar' ? effectivePaid : undefined,
        advanceMethod: paymentMethod === 'Udhar' ? udharAdvanceMethod : undefined,
        udharNotes: resolvedUdharNote,
        amountReceived: effectivePaid,
        changeReturned: effectiveChange,
        balanceDue: effectiveBal,
        clientTxnId,
      });
      setDiscValue(0);
      setAmountReceivedInput('');
      setInvoiceCustomerName('');
      setInvoiceCustomerPhone('');
      setShowApprovalModal(false);
      setApprovalPinInput('');
      setApprovalError(null);

      if (paymentMethod === 'Udhar') {
        setUdharCustomerName('');
        setUdharCustomerPhone('');
        setUdharCheckoutSearch('');
        setUdharAdvancePaid(0);
        setUdharAdvanceMethod('Cash');
        setUdharNotes('');
        setFeedback({
          ok: true,
          text:
            effectivePaid > 0
              ? `Split bill saved for ${sale.customerName || 'Customer'}: Paid Rs. ${effectivePaid.toLocaleString()} (${udharAdvanceMethod}), Baki Rs. ${effectiveBal.toLocaleString()} in Udhar`
              : `Udhar added for ${sale.customerName || 'Customer'} (Balance Rs. ${effectiveBal.toLocaleString()})`,
          time: formatTimeHHMM(),
        });
      } else {
        setFeedback({
          ok: true,
          text: `Invoice #${sale.invoiceNumber} generated (Rs. ${sale.netTotal.toLocaleString()}) · Ready to print`,
          time: formatTimeHHMM(),
        });
      }
      setReceiptModal(sale);
    } finally {
      setCompleting(false);
    }
  };

  const switchToSplitUdhar = (announce = true) => {
    const paidNow = Math.min(
      cartTotals.netTotal,
      Math.max(0, Math.round(parsedAmountReceived ?? 0)),
    );
    const advMethod: 'Cash' | 'Card' | 'Digital' =
      paymentMethod === 'Card' || paymentMethod === 'Digital' ? paymentMethod : 'Cash';
    setUdharAdvanceMethod(advMethod);
    setUdharAdvancePaid(paidNow);
    if (!udharCustomerName.trim() && invoiceCustomerName.trim()) {
      setUdharCustomerName(invoiceCustomerName.trim());
    }
    if (!udharCustomerPhone.trim() && invoiceCustomerPhone.trim()) {
      setUdharCustomerPhone(invoiceCustomerPhone.trim());
    }
    setPaymentMethod('Udhar');
    setUdharError(null);
    if (announce) {
      const rem = Math.max(0, cartTotals.netTotal - paidNow);
      setFeedback({
        ok: false,
        text: `Partial payment Rs. ${paidNow.toLocaleString()} (${advMethod}) — Select/Enter customer name to put baki Rs. ${rem.toLocaleString()} in Udhar Khata`,
        time: formatTimeHHMM(),
      });
    }
    window.setTimeout(() => {
      udharNameInputRef.current?.focus();
    }, 40);
  };

  const handleCheckout = async () => {
    if (cart.length === 0 || completing) return;
    if (paymentMethod !== 'Udhar' && cartTotals.remainingBalance > 0) {
      switchToSplitUdhar(true);
      return;
    }
    if (paymentMethod === 'Udhar' && !udharCustomerName.trim()) {
      setUdharError('Customer name is required to record an Udhar bill.');
      setFeedback({
        ok: false,
        text: 'Enter customer name before saving Udhar bill',
        time: formatTimeHHMM(),
      });
      udharNameInputRef.current?.focus();
      return;
    }

    if (discountPermission.requiresApproval) {
      setApprovalError(null);
      setApprovalPinInput('');
      setShowApprovalModal(true);
      return;
    }

    await executeSaleCompletion();
  };

  const latestShortcutsRef = useRef({
    counterMode,
    cartLen: cart.length,
    modalOpen: Boolean(pendingProduct || showQuickSaleModal || showApprovalModal),
    handleCheckout,
    onHoldBill: () => onHoldBill(cartTotals.effectiveDiscountPct, cartTotals.netTotal),
  });
  latestShortcutsRef.current = {
    counterMode,
    cartLen: cart.length,
    modalOpen: Boolean(pendingProduct || showQuickSaleModal || showApprovalModal),
    handleCheckout,
    onHoldBill: () => onHoldBill(cartTotals.effectiveDiscountPct, cartTotals.netTotal),
  };

  // PC Keyboard Shortcuts (F2 / "/" search, F9 bill, F4 hold) + Global USB/Bluetooth Barcode Burst Capture
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      const isInputFocused = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const state = latestShortcutsRef.current;

      if (e.key === 'F2' || (e.key === '/' && !isInputFocused)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (
        e.key === 'F9' &&
        (state.counterMode === 'sale' || state.counterMode === 'quick_sale') &&
        state.cartLen > 0 &&
        !state.modalOpen
      ) {
        e.preventDefault();
        state.handleCheckout();
        return;
      }
      if (e.key === 'F4' && (state.counterMode === 'sale' || state.counterMode === 'quick_sale') && state.cartLen > 0) {
        e.preventDefault();
        state.onHoldBill();
        return;
      }

      if (!isInputFocused && !state.modalOpen) {
        const now = Date.now();
        if (e.key === 'Enter') {
          if (scanBurstRef.current.chars.length >= 5 && now - scanBurstRef.current.lastTs <= 120) {
            e.preventDefault();
            const scanned = scanBurstRef.current.chars;
            scanBurstRef.current = { chars: '', lastTs: 0 };
            latestDecodeHandlerRef.current(scanned);
            return;
          }
          scanBurstRef.current = { chars: '', lastTs: 0 };
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (now - scanBurstRef.current.lastTs <= 65) {
            scanBurstRef.current.chars += e.key;
          } else {
            scanBurstRef.current.chars = e.key;
          }
          scanBurstRef.current.lastTs = now;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleProcessReturn = async () => {
    if (returnCart.length === 0 || completing) return;
    setCompleting(true);
    try {
      const ret = await onCompleteReturn({
        refundMethod,
        reason: returnReason,
        restocked: restockReturned,
        refundTotal,
      });
      setFeedback({
        ok: true,
        text: restockReturned
          ? `Return #${ret.returnNumber} processed · Stock restored to inventory`
          : `Return #${ret.returnNumber} processed · Refund Rs. ${ret.refundTotal.toLocaleString()}`,
        time: formatTimeHHMM(),
      });
      setReturnReceiptModal(ret);
    } finally {
      setCompleting(false);
    }
  };

  const handleManualUdharSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericTotal = Number(manualUdharTotal);
    const numericAdvance = Math.max(0, Number(manualUdharAdvance) || 0);
    if (!manualUdharName.trim() || !Number.isFinite(numericTotal) || numericTotal <= 0 || completing) {
      return;
    }
    setCompleting(true);
    try {
      await onCreateManualUdhar({
        customerName: manualUdharName.trim(),
        customerPhone: manualUdharPhone.trim(),
        itemsSummary: manualUdharItems.trim() || 'Direct Udhar Khata Entry',
        totalAmount: numericTotal,
        advancePaid: numericAdvance,
        notes: manualUdharNotes.trim(),
      });
      setManualUdharName('');
      setManualUdharPhone('');
      setManualUdharItems('');
      setManualUdharTotal('');
      setManualUdharAdvance('');
      setManualUdharNotes('');
      setShowManualUdharModal(false);
    } finally {
      setCompleting(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryRecord || recoveryAmount <= 0 || completing) return;
    setCompleting(true);
    try {
      await onRecordUdharPayment(recoveryRecord.id, recoveryAmount, recoveryMethod, recoveryNotes);
      setRecoveryRecord(null);
    } finally {
      setCompleting(false);
    }
  };

  const handleCustomerRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerRecoveryTarget || customerRecoveryAmount <= 0 || completing) return;
    setCompleting(true);
    try {
      if (onRecordCustomerUdharPayment) {
        const res = await onRecordCustomerUdharPayment({
          customerName: customerRecoveryTarget.customerName,
          customerPhone: customerRecoveryTarget.customerPhone,
          amountReceived: customerRecoveryAmount,
          method: customerRecoveryMethod,
          note: customerRecoveryNotes.trim() || undefined,
        });
        setFeedback({
          ok: true,
          text: `${customerRecoveryTarget.customerName}: Paid Rs. ${res.totalApplied.toLocaleString()} (${customerRecoveryMethod}) · Baki Rs. ${res.remainingOutstanding.toLocaleString()}`,
          time: formatTimeHHMM(),
        });
      }
      setCustomerRecoveryTarget(null);
      setSelectedStatement(null);
    } finally {
      setCompleting(false);
    }
  };

  return (
    <>
      <main className="flex-1 flex flex-col gap-gutter-md p-page-margin pb-36 md:pb-12">
        {/* 9-Button Simple Pharmacy Launcher */}
        <section
          aria-label="Quick launcher"
          className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-gutter-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Pharmacy Quick Actions (9-Tool Counter Bar)
            </span>
            <button
              type="button"
              onClick={() => setShowLauncher((v) => !v)}
              className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
            >
              {showLauncher ? 'Hide' : 'Show'}
            </button>
          </div>

          {showLauncher && (
            <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-gutter-xs">
              {(
                [
                  {
                    id: 'scan_barcode',
                    icon: 'barcode_scanner',
                    label: 'Scan Barcode',
                    onClick: () => {
                      setCounterMode('sale');
                      setScannerStartSignal((s) => s + 1);
                    },
                  },
                  {
                    id: 'scan_qr',
                    icon: 'qr_code_scanner',
                    label: 'Scan QR',
                    onClick: () => {
                      setCounterMode('quick_sale');
                      setScannerStartSignal((s) => s + 1);
                    },
                  },
                  {
                    id: 'ai_cam',
                    icon: 'photo_camera',
                    label: t(lang, 'aiCameraEntry'),
                    onClick: onOpenAiCameraEntry,
                  },
                  {
                    id: 'print_barcode',
                    icon: 'print',
                    label: 'Print Barcode',
                    onClick: () => onOpenBarcodeStudio?.(),
                  },
                  {
                    id: 'new_sale',
                    icon: 'point_of_sale',
                    label: 'New Sale',
                    onClick: () => {
                      setCounterMode('sale');
                      searchInputRef.current?.focus();
                    },
                  },
                  {
                    id: 'quick_sale',
                    icon: 'bolt',
                    label: t(lang, 'quickSale'),
                    onClick: () => {
                      setCounterMode('quick_sale');
                      setQuickSaleInitialCode('');
                      setShowQuickSaleModal(true);
                    },
                  },
                  {
                    id: 'create_invoice',
                    icon: 'receipt_long',
                    label: 'Create Invoice',
                    onClick: () => {
                      if (cart.length > 0) {
                        handleCheckout();
                      } else {
                        setQuickSaleInitialCode('');
                        setShowQuickSaleModal(true);
                      }
                    },
                  },
                  {
                    id: 'khata',
                    icon: 'account_balance_wallet',
                    label: 'Customer Khata',
                    onClick: () => setCounterMode('udhar'),
                  },
                  {
                    id: 'billing_history',
                    icon: 'history',
                    label: t(lang, 'billingHistory'),
                    onClick: () => setCounterMode('history'),
                  },
                  {
                    id: 'notifications',
                    icon: unreadNotificationsCount > 0 ? 'notifications_active' : 'notifications',
                    label:
                      unreadNotificationsCount > 0
                        ? `Alerts (${unreadNotificationsCount})`
                        : t(lang, 'notifications'),
                    onClick: () => onOpenNotifications?.(),
                  },
                  {
                    id: 'inventory',
                    icon: 'inventory_2',
                    label: t(lang, 'inventory'),
                    onClick: () => onNavigateTab('inventory'),
                  },
                  {
                    id: 'purchase',
                    icon: 'document_scanner',
                    label: 'Purchase OCR',
                    onClick: () => onNavigateTab('invoices'),
                  },
                ] as const
              ).map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={action.onClick}
                  className="p-gutter-xs rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low hover:border-light-primary dark:hover:border-dark-primary flex flex-col items-center justify-center gap-1 min-h-14 text-center transition-colors"
                >
                  <span
                    className={`material-symbols-outlined text-title-md ${
                      action.id === 'notifications' && unreadNotificationsCount > 0
                        ? 'text-light-error dark:text-dark-error'
                        : 'text-light-primary dark:text-dark-primary'
                    }`}
                    aria-hidden="true"
                  >
                    {action.icon}
                  </span>
                  <span className="font-label text-[11px] leading-tight text-light-on-surface dark:text-dark-on-surface">
                    {action.label}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* 5-Tab Counter Switcher: Sale Counter | Quick Sale | Billing History | Return Session | Udhar Khata */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant">
          <button
            type="button"
            onClick={() => setCounterMode('sale')}
            className={`min-h-10 px-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change truncate ${
              counterMode === 'sale'
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            {t(lang, 'saleCounter')} {cart.length > 0 ? `(${cart.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setCounterMode('quick_sale')}
            className={`min-h-10 px-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change truncate ${
              counterMode === 'quick_sale'
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            {t(lang, 'quickSale')}
          </button>
          <button
            type="button"
            onClick={() => setCounterMode('history')}
            className={`min-h-10 px-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change truncate ${
              counterMode === 'history'
                ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            {t(lang, 'billingHistory')} {sales.length > 0 ? `(${sales.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setCounterMode('return')}
            className={`min-h-10 px-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change truncate ${
              counterMode === 'return'
                ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            {t(lang, 'customerReturn')} {returnCart.length > 0 ? `(${returnCart.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setCounterMode('udhar')}
            className={`min-h-10 px-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change truncate ${
              counterMode === 'udhar'
                ? 'bg-light-tertiary text-light-on-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            }`}
          >
            {t(lang, 'udharSession')} {udharStats.pendingBills > 0 ? `(${udharStats.pendingBills})` : ''}
          </button>
        </div>

        {counterMode === 'history' ? (
          <div className="flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
              <div>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Billing History &amp; Audit Control
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Inspect any completed invoice, print receipts, or edit bills with automatic tamper notifications.
                </p>
              </div>
              {onOpenNotifications && (
                <button
                  type="button"
                  onClick={onOpenNotifications}
                  className="inline-flex items-center gap-1 min-h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm text-light-primary dark:text-dark-primary"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    notifications_active
                  </span>
                  <span>View Audit Notifications ({unreadNotificationsCount})</span>
                </button>
              )}
            </div>

            <section className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm" aria-label="Billing history summary">
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Total Bills
                </span>
                <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface tabular-nums mt-1">
                  {historyStats.totalBills}
                </p>
              </article>
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Total Billed
                </span>
                <p className="font-headline text-title-lg text-light-primary dark:text-dark-primary tabular-nums mt-1">
                  Rs. {historyStats.totalBilled.toLocaleString()}
                </p>
              </article>
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Total Discounts
                </span>
                <p className="font-headline text-title-lg text-light-secondary dark:text-dark-secondary tabular-nums mt-1">
                  Rs. {historyStats.totalDiscounts.toLocaleString()}
                </p>
              </article>
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Edited Bills
                </span>
                <p className="font-headline text-title-lg text-light-warning dark:text-dark-warning tabular-nums mt-1">
                  {historyStats.editedCount}
                </p>
              </article>
            </section>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm flex-wrap">
              <div className="relative flex-1 min-w-[220px]">
                <span
                  className="material-symbols-outlined absolute left-gutter-md top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-md pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search invoice #, medicine, customer, or cashier..."
                  className="w-full min-h-11 pl-10 pr-gutter-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-gutter-xs flex-wrap">
                {(['all', 'Cash', 'Card', 'Digital', 'Udhar', 'edited'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setHistoryFilter(f)}
                    className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
                      historyFilter === f
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {f === 'all' ? `All (${sales.length})` : f === 'edited' ? `Edited (${historyStats.editedCount})` : f}
                  </button>
                ))}
              </div>
            </div>

            {filteredSales.length === 0 ? (
              <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-xs">
                <span className="material-symbols-outlined text-headline-lg text-light-on-surface-variant" aria-hidden="true">
                  receipt_long
                </span>
                <p className="font-title text-title-md">No matching bills found</p>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Completed POS invoices appear here automatically for receipt printing and audited editing.
                </p>
              </div>
            ) : (
              <section aria-label="Completed invoices list" className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-sm">
                {filteredSales.map((s) => {
                  const dtLabel = new Date(s.createdAtIso).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <article
                      key={s.id}
                      className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm justify-between"
                    >
                      <div className="flex flex-col gap-gutter-xs">
                        <header className="flex items-start justify-between gap-gutter-sm">
                          <div className="min-w-0">
                            <div className="flex items-center gap-gutter-xs flex-wrap">
                              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                                #{s.invoiceNumber}
                              </h3>
                              <span className="px-2 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-label text-[11px]">
                                {s.paymentMethod}
                              </span>
                              {s.editedAtIso && (
                                <span className="px-2 py-0.5 rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-[11px]">
                                  Edited
                                </span>
                              )}
                            </div>
                            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {dtLabel} · {s.branch} · Cashier {s.cashierName}
                            </p>
                            {(s.customerName || s.customerPhone) && (
                              <p className="font-label text-label-sm text-light-primary dark:text-dark-primary">
                                {s.customerName || 'Customer'}
                                {s.customerPhone ? ` · ${s.customerPhone}` : ''}
                              </p>
                            )}
                          </div>
                          <span className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface tabular-nums shrink-0">
                            Rs. {s.netTotal.toLocaleString()}
                          </span>
                        </header>

                        <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface bg-light-surface-container-low dark:bg-dark-surface-container-low rounded px-gutter-sm py-gutter-xs">
                          {s.itemsSummary}
                        </p>

                        {s.editedAtIso && (
                          <p className="font-mono text-[11px] text-light-warning dark:text-dark-warning">
                            Edited by {s.editedBy || 'Staff'}: {s.editReason || 'Adjusted'}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant flex-wrap">
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                          Sub Rs. {s.subtotal.toLocaleString()}
                          {s.discountAmount > 0 ? ` · Disc -Rs. ${s.discountAmount.toLocaleString()}` : ''}
                          {(s.balanceDue ?? 0) > 0 ? ` · Due Rs. ${(s.balanceDue ?? 0).toLocaleString()}` : ''}
                        </span>
                        <div className="flex items-center gap-gutter-xs">
                          <button
                            type="button"
                            onClick={() => setReceiptModal(s)}
                            className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm inline-flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                              receipt_long
                            </span>
                            <span>Receipt</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSale(s)}
                            className="min-h-9 px-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                              edit_note
                            </span>
                            <span>{t(lang, 'editBill')}</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}
          </div>
        ) : counterMode === 'udhar' ? (
          <div className="flex flex-col gap-gutter-md">
            {/* Udhar Khata Header & Quick Actions */}
            <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
              <div>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Customer Udhar Khata
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Track customers taking medicines on credit, aggregated customer statements, and recoveries.
                </p>
              </div>
              <div className="flex items-center gap-gutter-xs flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod('Udhar');
                    setCounterMode('sale');
                  }}
                  className="inline-flex items-center gap-1 min-h-10 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    qr_code_scanner
                  </span>
                  <span>Scan Item on Udhar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualUdharModal(true)}
                  className="inline-flex items-center gap-1 min-h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    person_add
                  </span>
                  <span>Direct Khata Entry</span>
                </button>
              </div>
            </div>

            {/* 3 Summary KPI Cards */}
            <section className="grid grid-cols-3 gap-gutter-sm" aria-label="Udhar summary">
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Pending Udhar
                </span>
                <p className="font-headline text-title-lg text-light-error dark:text-dark-error tabular-nums mt-1">
                  Rs. {udharStats.pendingAmount.toLocaleString()}
                </p>
              </article>
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Recovered
                </span>
                <p className="font-headline text-title-lg text-light-success dark:text-dark-success tabular-nums mt-1">
                  Rs. {udharStats.recoveredAmount.toLocaleString()}
                </p>
              </article>
              <article className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                  Pending Customers
                </span>
                <p className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface tabular-nums mt-1">
                  {udharStats.pendingCustomers}
                </p>
              </article>
            </section>

            {/* Search, View Mode (Invoices vs Customer Statements) & Status Filter */}
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm flex-wrap">
                <div className="relative flex-1 min-w-[220px] flex items-center">
                  <span
                    className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-md pointer-events-none"
                    aria-hidden="true"
                  >
                    search
                  </span>
                  <input
                    type="search"
                    value={udharSearch}
                    onChange={(e) => setUdharSearch(e.target.value)}
                    placeholder="Find customer by name, phone #, item, or invoice..."
                    aria-label="Search Udhar customer by name or phone"
                    className="w-full min-h-11 pl-10 pr-10 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                  />
                  {udharSearch && (
                    <button
                      type="button"
                      onClick={() => setUdharSearch('')}
                      aria-label="Clear customer search"
                      className="absolute right-2 w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low"
                    >
                      <span className="material-symbols-outlined text-title-sm">close</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-gutter-xs flex-wrap">
                  <button
                    type="button"
                    onClick={() => setUdharViewMode('invoices')}
                    className={`px-gutter-sm py-gutter-xs rounded font-label text-label-sm ${
                      udharViewMode === 'invoices'
                        ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                        : 'bg-light-surface-container-low border border-light-outline-variant dark:bg-dark-surface-container-low dark:border-dark-outline-variant'
                    }`}
                  >
                    Bills
                  </button>
                  <button
                    type="button"
                    onClick={() => setUdharViewMode('statements')}
                    className={`px-gutter-sm py-gutter-xs rounded font-label text-label-sm ${
                      udharViewMode === 'statements'
                        ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                        : 'bg-light-surface-container-low border border-light-outline-variant dark:bg-dark-surface-container-low dark:border-dark-outline-variant'
                    }`}
                  >
                    Customer Accounts ({udharCustomerDirectory.length})
                  </button>
                  {(
                    [
                      { id: 'pending', label: `Pending (${udharStats.pendingBills})` },
                      { id: 'paid', label: 'Cleared' },
                      { id: 'all', label: `All (${udharRecords.length})` },
                    ] as Array<{ id: 'pending' | 'paid' | 'all'; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setUdharFilter(f.id)}
                      className={`px-gutter-md py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
                        udharFilter === f.id
                          ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                          : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Customer Name Jump Bar */}
              {udharQuickJumpCustomers.length > 0 && (
                <div className="flex items-center gap-gutter-xs overflow-x-auto pb-1">
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                    Customers:
                  </span>
                  {udharSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => setUdharSearch('')}
                      className="min-h-8 px-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-label-sm shrink-0"
                    >
                      All Customers
                    </button>
                  )}
                  {udharQuickJumpCustomers.map((cust) => {
                    const isSelected = udharSearch.trim().toLowerCase() === cust.name.toLowerCase();
                    return (
                      <button
                        key={cust.key}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setUdharSearch('');
                          } else {
                            setUdharSearch(cust.name);
                          }
                        }}
                        className={`min-h-8 px-gutter-sm rounded-full font-label text-label-sm shrink-0 inline-flex items-center gap-1 border transition-colors ${
                          isSelected
                            ? 'bg-light-primary text-light-on-primary border-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:border-dark-primary'
                            : 'bg-light-surface-container-lowest text-light-on-surface border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:border-dark-outline-variant hover:border-light-primary'
                        }`}
                      >
                        <span>{cust.name}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isSelected
                              ? 'opacity-90'
                              : cust.pendingBalance > 0
                                ? 'text-light-error dark:text-dark-error'
                                : 'text-light-success dark:text-dark-success'
                          }`}
                        >
                          {cust.pendingBalance > 0
                            ? `Rs.${cust.pendingBalance.toLocaleString()}`
                            : 'Cleared'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {((udharViewMode === 'invoices' && filteredUdharResult.expandedFromFilter) ||
                (udharViewMode === 'statements' && customerStatementsResult.expandedFromFilter)) && (
                <div className="rounded px-gutter-md py-gutter-xs bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-body text-body-md flex items-center justify-between gap-2">
                  <span>
                    Showing matching records across all Khata history for &quot;{udharSearch.trim()}&quot;
                  </span>
                  <button
                    type="button"
                    onClick={() => setUdharFilter('all')}
                    className="font-label text-label-sm underline shrink-0"
                  >
                    Switch to All
                  </button>
                </div>
              )}
            </div>

            {/* Udhar Ledger Entries OR Aggregated Customer Statements */}
            <section className="flex flex-col gap-gutter-sm" aria-label="Udhar customer entries">
              {udharViewMode === 'statements' ? (
                customerStatements.length === 0 ? (
                  <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center">
                    <p className="font-title text-title-md">No customer statements match this filter</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-sm">
                    {customerStatements.map((cust) => (
                      <article
                        key={cust.key}
                        className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-title text-title-md">{cust.customerName}</h3>
                            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {cust.customerPhone || 'No phone'} · {cust.billCount} Bills
                            </p>
                          </div>
                          <span
                            className={`font-title text-title-md tabular-nums ${
                              cust.outstandingBalance > 0
                                ? 'text-light-error dark:text-dark-error'
                                : 'text-light-success dark:text-dark-success'
                            }`}
                          >
                            Rs. {cust.outstandingBalance.toLocaleString()}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-gutter-xs font-mono text-mono-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                          <div>
                            <span className="text-light-on-surface-variant block">Purchased</span>
                            <span>Rs. {cust.totalPurchases.toLocaleString()}</span>
                          </div>
                          <div>
                            <span className="text-light-on-surface-variant block">Paid</span>
                            <span className="text-light-success dark:text-dark-success">
                              Rs. {cust.totalPaid.toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-gutter-xs flex-wrap col-span-1">
                            {cust.outstandingBalance > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomerRecoveryTarget(cust);
                                  setCustomerRecoveryAmount(cust.outstandingBalance);
                                  setCustomerRecoveryMethod('Cash');
                                  setCustomerRecoveryNotes('');
                                }}
                                className="min-h-9 px-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                              >
                                Receive Payment
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedStatement(cust)}
                              className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
                            >
                              Statement
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )
              ) : filteredUdharRecords.length === 0 ? (
                <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
                  <span
                    className="material-symbols-outlined text-headline-lg text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    aria-hidden="true"
                  >
                    account_balance_wallet
                  </span>
                  <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {udharRecords.length === 0 ? 'No Udhar entries recorded yet' : 'No matching Udhar entries'}
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md">
                    In Sale Counter, choose &quot;Udhar&quot; as the payment method and enter the customer&apos;s name to automatically record their products here.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-sm">
                  {filteredUdharRecords.map((rec) => {
                    const isPaid = rec.balanceAmount <= 0;
                    const createdLabel = new Date(rec.createdAtIso).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <article
                        key={rec.id}
                        className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm justify-between"
                      >
                        <div className="flex flex-col gap-gutter-xs">
                          <header className="flex items-start justify-between gap-gutter-sm">
                            <div className="min-w-0">
                              <div className="flex items-center gap-gutter-xs flex-wrap">
                                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                                  {rec.customerName}
                                </h3>
                                {rec.customerPhone && (
                                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    · {rec.customerPhone}
                                  </span>
                                )}
                              </div>
                              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {rec.udharNumber} · {rec.invoiceNumber} · {createdLabel}
                              </p>
                            </div>
                            <span
                              className={`px-gutter-sm py-1 rounded-full font-label text-label-sm shrink-0 ${
                                isPaid
                                  ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                                  : rec.status === 'partial'
                                    ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                                    : 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                              }`}
                            >
                              {isPaid ? 'Cleared' : rec.status === 'partial' ? 'Partial' : 'Pending'}
                            </span>
                          </header>

                          <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface bg-light-surface-container-low dark:bg-dark-surface-container-low rounded px-gutter-sm py-gutter-xs">
                            {rec.itemsSummary}
                          </p>
                          {rec.notes && (
                            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              Note: {rec.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                          <div className="grid grid-cols-3 gap-gutter-xs font-mono text-mono-sm">
                            <div>
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                                Total Bill
                              </span>
                              <span className="text-light-on-surface dark:text-dark-on-surface tabular-nums">
                                Rs. {rec.totalAmount.toLocaleString()}
                              </span>
                            </div>
                            <div>
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                                Paid
                              </span>
                              <span className="text-light-success dark:text-dark-success tabular-nums">
                                Rs. {rec.paidAmount.toLocaleString()}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                                Remaining
                              </span>
                              <span
                                className={`font-title text-title-sm tabular-nums ${
                                  isPaid
                                    ? 'text-light-success dark:text-dark-success'
                                    : 'text-light-error dark:text-dark-error'
                                }`}
                              >
                                Rs. {rec.balanceAmount.toLocaleString()}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-gutter-xs pt-gutter-xs">
                            <button
                              type="button"
                              onClick={() => setUdharSlipModal(rec)}
                              className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
                            >
                              Print Slip
                            </button>
                            {!isPaid && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRecoveryRecord(rec);
                                  setRecoveryAmount(rec.balanceAmount);
                                  setRecoveryMethod('Cash');
                                  setRecoveryNotes(rec.notes);
                                }}
                                className="min-h-9 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                              >
                                {t(lang, 'receivePayment')}
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
        /* Responsive 2-column grid on PC (lg+), single column on Mobile */
        <div className="flex flex-col gap-gutter-md lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
          {/* LEFT COLUMN (PC): Scanner + Search + Quick Pick Catalog */}
          <div className="flex flex-col gap-gutter-md lg:col-span-5">
            {/* Smart Barcode & QR Scanner Card */}
            <section
              aria-label="Smart Barcode Scanner"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden"
            >
              <SmartLiveScanner
                modeLabel={counterMode === 'return' ? 'Return Scanner' : 'POS Barcode & QR Scanner'}
                startSignal={scannerStartSignal}
                allowContinuousToggle
                showTestScanButton
                testScanLabel={t(lang, 'testScan')}
                footerHint={
                  counterMode === 'return'
                    ? `Return Mode · Restock ${restockReturned ? 'ON' : 'OFF'}`
                    : 'F2 Search · F9 Bill'
                }
                onDetected={handleDecodedBarcode}
                onAiImageDetected={handleAiVisionImageFallback}
                onStatusUpdate={({ ok, text }) =>
                  setFeedback({ ok, text, time: formatTimeHHMM() })
                }
                onQuickTestScan={handleTestScan}
              />

              {/* Scan Feedback Strip */}
              <div
                role="status"
                className={`px-gutter-md py-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm ${
                  feedback.ok
                    ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                    : 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                }`}
              >
                <div className="flex items-center gap-gutter-xs min-w-0">
                  <span className="material-symbols-outlined text-title-md shrink-0" aria-hidden="true">
                    {feedback.ok ? 'check_circle' : 'error'}
                  </span>
                  <p className="font-body text-body-md truncate">{feedback.text}</p>
                </div>
                <span className="font-mono text-mono-sm shrink-0 tabular-nums">{feedback.time}</span>
              </div>

              {/* Manual / USB Scanner Barcode & Medicine Search */}
              <div className="p-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant relative">
                <label className="flex flex-col gap-gutter-xs w-full">
                  <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                    {t(lang, 'manualLookup')}
                  </span>
                  <div className="relative flex items-center gap-gutter-xs">
                    <div className="relative flex-1 flex items-center">
                      <span
                        className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-lg pointer-events-none"
                        aria-hidden="true"
                      >
                        qr_code_2
                      </span>
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={manualQuery}
                        onChange={(e) => setManualQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleManualAdd();
                          }
                        }}
                        placeholder={
                          counterMode === 'return'
                            ? 'Scan or search returned medicine'
                            : 'Scan USB barcode, EAN-13, or medicine name'
                        }
                        className="w-full min-h-11 pl-10 pr-gutter-md rounded bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleManualAdd}
                      aria-label="Select product"
                      className="min-h-11 px-gutter-md rounded bg-light-surface-container-low text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-primary dark:border-dark-outline-variant font-label text-label-lg hover:bg-light-surface-container transition-colors duration-state-change"
                    >
                      <span>{t(lang, 'add')}</span>
                    </button>
                  </div>
                </label>

                {manualQuery.trim() && (
                  <div className="mt-gutter-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {searchMatches.map((p) => {
                      const isCosm =
                        businessCategory === 'Pharmacy' &&
                        resolveProductDepartment(p, businessCategory) === 'Cosmetics';
                      return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          populateCatalogInsight(p, p.ean13);
                          if (counterMode === 'return') {
                            addProductToReturnCart(p);
                          } else {
                            openProductSelector(p);
                          }
                          setManualQuery('');
                        }}
                        className="w-full px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm text-left hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                              {p.brandName}
                            </p>
                            {isCosm && (
                              <span className="px-1.5 py-0.5 rounded bg-light-tertiary-container text-light-on-tertiary-container dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container font-label text-[10px] shrink-0">
                                Cosmetics
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                            {p.ean13} · {p.boxesOnHand} Boxes ({p.totalUnitsOnHand} {p.unitLabel})
                          </p>
                        </div>
                        <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary shrink-0 tabular-nums">
                          Rs. {p.retailPrice}
                        </span>
                      </button>
                      );
                    })}
                    {counterMode !== 'return' && (
                      <button
                        type="button"
                        onClick={() => {
                          openQuickSaleForCode(manualQuery.trim());
                          setManualQuery('');
                        }}
                        className="w-full px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm text-left bg-light-primary-container/25 dark:bg-dark-primary-container/25 text-light-primary dark:text-dark-primary font-label text-label-sm"
                      >
                        <span>+ Quick Sale Unlisted: &quot;{manualQuery.trim()}&quot;</span>
                        <span>Bill Now</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 2030 Smart Scan Product X-Ray Card */}
            {scannedInsight && (() => {
              const expDays = daysUntilExpiry(scannedInsight.expiryDate);
              const margin = computeProfitMarginPct(scannedInsight.buyPrice, scannedInsight.retailPrice);
              return (
                <section
                  aria-label="Smart scan product details"
                  className="rounded border border-light-primary/55 dark:border-dark-primary/55 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest p-gutter-md flex flex-col gap-gutter-xs"
                >
                  <div className="flex items-start justify-between gap-gutter-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-[11px] uppercase">
                          Scan X-Ray · {scannedInsight.source}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-label text-[11px]">
                          {scannedInsight.department}
                        </span>
                        {scannedInsight.loading && (
                          <span className="font-mono text-[11px] text-light-primary dark:text-dark-primary">
                            Enriching...
                          </span>
                        )}
                      </div>
                      <h3 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface mt-1">
                        {scannedInsight.brandName}
                      </h3>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {scannedInsight.genericName} · {scannedInsight.dosageForm} · {scannedInsight.manufacturer}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setScannedInsight(null)}
                      aria-label="Clear scan details"
                      className="w-7 h-7 rounded flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low shrink-0"
                    >
                      <span className="material-symbols-outlined text-title-sm">close</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-xs bg-light-surface-container-low dark:bg-dark-surface-container-low rounded p-gutter-xs font-mono text-mono-sm">
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Barcode / GTIN</span>
                      <span className="tabular-nums break-all">{scannedInsight.ean13}</span>
                    </div>
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Batch &amp; Expiry</span>
                      <span
                        className={`tabular-nums ${
                          expDays !== null && expDays < 0
                            ? 'text-light-error dark:text-dark-error'
                            : expDays !== null && expDays <= 90
                              ? 'text-light-warning dark:text-dark-warning'
                              : ''
                        }`}
                      >
                        {scannedInsight.batchNumber} · {scannedInsight.expiryDate}
                        {expDays !== null ? ` (${expDays < 0 ? 'Expired' : `${expDays}d`})` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Pack Formula</span>
                      <span className="tabular-nums">
                        1 Box = {scannedInsight.stripsPerBox}×{scannedInsight.tabsPerStrip}
                      </span>
                    </div>
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Retail Rate</span>
                      <span className="text-light-primary dark:text-dark-primary tabular-nums">
                        {scannedInsight.retailPrice > 0
                          ? `Rs. ${scannedInsight.retailPrice.toLocaleString()} / Box`
                          : 'Set at Quick Sale'}
                      </span>
                    </div>
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Purchase Cost</span>
                      <span className="tabular-nums">
                        {scannedInsight.buyPrice > 0
                          ? `Rs. ${scannedInsight.buyPrice.toLocaleString()} (+${margin}%)`
                          : 'Optional (Not set)'}
                      </span>
                    </div>
                    <div>
                      <span className="text-light-on-surface-variant block text-[11px]">Live Stock</span>
                      <span className="tabular-nums">
                        {scannedInsight.boxesOnHand !== undefined
                          ? `${scannedInsight.boxesOnHand} Boxes (${scannedInsight.totalUnitsOnHand} ${scannedInsight.unitLabel || 'Units'})`
                          : 'Unlisted SKU'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-gutter-xs">
                    <button
                      type="button"
                      onClick={() => {
                        if (scannedInsight.matchedProduct) {
                          if (counterMode === 'return') {
                            addProductToReturnCart(scannedInsight.matchedProduct);
                          } else {
                            openProductSelector(scannedInsight.matchedProduct);
                          }
                        } else {
                          openQuickSaleForCode(scannedInsight.rawCode);
                        }
                      }}
                      className="min-h-9 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                        add_shopping_cart
                      </span>
                      <span>{scannedInsight.matchedProduct ? 'Add / Edit Qty' : 'Open Quick Sale'}</span>
                    </button>
                  </div>
                </section>
              );
            })()}

            {/* Quick Sale Unlisted Card (Works with zero inventory on Day 1) */}
            {(counterMode === 'quick_sale' || products.length === 0) && (
              <section
                aria-label="Quick Sale Unlisted Medicine"
                className="rounded border border-light-primary/50 dark:border-dark-primary/50 bg-light-primary-container/25 dark:bg-dark-primary-container/20 p-gutter-md flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      Quick Sale (Unlisted Medicines)
                    </h3>
                    <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Scan ANY barcode/QR or add any medicine manually — bill calculates instantly even with empty inventory.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuickSaleInitialCode('');
                    setShowQuickSaleModal(true);
                  }}
                  className="min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg inline-flex items-center justify-center gap-1"
                >
                  <span className="material-symbols-outlined text-title-md">add_shopping_cart</span>
                  <span>+ Add Unlisted Medicine to Bill</span>
                </button>
              </section>
            )}

            {/* Pharmacy Counter Section Switcher (Medicines vs Cosmetics Session) */}
            {businessCategory === 'Pharmacy' && products.length > 0 && (
              <div className="grid grid-cols-3 gap-1 p-1 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant">
                {(
                  [
                    { id: 'all', label: 'All Counter' },
                    { id: 'Medicines', label: 'Medicines' },
                    { id: 'Cosmetics', label: 'Cosmetics' },
                  ] as const
                ).map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setPharmacySection(sec.id)}
                    className={`min-h-8 px-2 rounded font-label text-label-sm transition-colors ${
                      pharmacySection === sec.id
                        ? sec.id === 'Cosmetics'
                          ? 'bg-light-tertiary text-light-on-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary'
                          : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    {sec.label}
                  </button>
                ))}
              </div>
            )}

            {/* Quick Tap Medicine Catalog (Especially handy on PC & Tablet counters) */}
            {quickPickProducts.length > 0 && (
              <section
                aria-label="Quick tap medicines"
                className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {businessCategory === 'Pharmacy' && pharmacySection === 'Cosmetics'
                      ? 'Cosmetics Session · Quick Select'
                      : 'Quick Select from Stock'}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Tap to choose unit & qty
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-gutter-xs">
                  {quickPickProducts.map((p) => {
                    const isCosm =
                      businessCategory === 'Pharmacy' &&
                      resolveProductDepartment(p, businessCategory) === 'Cosmetics';
                    return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        counterMode === 'return' ? addProductToReturnCart(p) : openProductSelector(p)
                      }
                      className="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-sm text-left hover:border-light-primary dark:hover:border-dark-primary transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <p className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface truncate">
                          {p.brandName}
                        </p>
                        {isCosm && (
                          <span className="px-1 py-0.5 rounded bg-light-tertiary-container text-light-on-tertiary-container dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container font-label text-[9px] shrink-0">
                            Cosm
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                        Rs. {p.retailPrice} · {p.totalUnitsOnHand} {p.unitLabel}
                      </p>
                    </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT COLUMN (PC): Active Cart / Return Session + Discount + Checkout */}
          <div className="flex flex-col gap-gutter-md lg:col-span-7">
            {counterMode === 'sale' || counterMode === 'quick_sale' ? (
              <>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-sm">
                    <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                      {counterMode === 'quick_sale' ? 'Quick Sale Bill' : t(lang, 'currentSale')}
                    </h2>
                    <span
                      role="status"
                      className="inline-flex items-center justify-center min-w-6 h-6 px-gutter-xs rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-mono-sm tabular-nums"
                    >
                      <span>{cart.length}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-gutter-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickSaleInitialCode('');
                        setShowQuickSaleModal(true);
                      }}
                      className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                    >
                      + Unlisted Item
                    </button>
                    {heldBills.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowHeldModal(true)}
                        className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                      >
                        Held ({heldBills.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (cart.length > 0) {
                          onHoldBill(cartTotals.effectiveDiscountPct, cartTotals.netTotal);
                          setFeedback({
                            ok: true,
                            text: 'Bill placed on hold — ready for next customer',
                            time: formatTimeHHMM(),
                          });
                        } else if (heldBills.length > 0) {
                          setShowHeldModal(true);
                        }
                      }}
                      className="font-label text-label-sm text-light-secondary dark:text-dark-secondary hover:underline"
                    >
                      {t(lang, 'holdBill')}
                    </button>
                  </div>
                </div>

                {/* Scanned Medicine Cart List */}
                <section aria-label="Scanned medicines" className="flex flex-col gap-gutter-sm">
                  {cart.length === 0 ? (
                    <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
                      <span
                        className="material-symbols-outlined text-headline-lg text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        aria-hidden="true"
                      >
                        shopping_cart
                      </span>
                      <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        Cart is empty
                      </p>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Scan any barcode or QR code — registered items open Box/Strip/Tablet selector, and unknown medicines open Quick Sale automatically!
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setQuickSaleInitialCode('');
                          setShowQuickSaleModal(true);
                        }}
                        className="min-h-10 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                      >
                        + Add Unlisted Medicine (Quick Sale)
                      </button>
                    </div>
                  ) : (
                    cart.map((item) => {
                      const bd = getCartItemBreakdown(item);
                      const line = calculateLinePricing({
                        boxPrice: item.boxPrice,
                        stripsPerBox: item.stripsPerBox,
                        tabsPerStrip: item.tabsPerStrip,
                        qtyBoxes: bd.qtyBoxes,
                        qtyStrips: bd.qtyStrips,
                        qtyTabs: bd.qtyTabs,
                        discountPct: item.itemDiscountPct,
                        discountRs: item.itemDiscountAmount,
                      });
                      const totalTabsPerBox = Math.max(1, item.stripsPerBox * item.tabsPerStrip);
                      const catalogProd = products.find((p) => p.id === item.productId);
                      const perUnitCost =
                        catalogProd && catalogProd.buyPrice > 0
                          ? catalogProd.buyPrice /
                            Math.max(1, catalogProd.stripsPerBox * catalogProd.tabsPerStrip)
                          : item.unlistedBuyPrice && item.unlistedBuyPrice > 0
                            ? item.unlistedBuyPrice / totalTabsPerBox
                            : 0;
                      const effSellPerUnit = line.totalTablets > 0 ? line.netTotal / line.totalTablets : 0;
                      const itemBelowCost = isBelowCostPrice(perUnitCost, effSellPerUnit);
                      const itemIsCosmetic =
                        businessCategory === 'Pharmacy' &&
                        (item.department === 'Cosmetics' ||
                          (catalogProd
                            ? resolveProductDepartment(catalogProd, businessCategory) === 'Cosmetics'
                            : false));
                      const itemDiscMode = (item.itemDiscountAmount || 0) > 0 ? 'rs' : 'pct';
                      const itemDiscVal =
                        itemDiscMode === 'rs'
                          ? item.itemDiscountAmount || 0
                          : item.itemDiscountPct || 0;

                      const updateCombinedQty = (nextB: number, nextS: number, nextT: number) => {
                        const cleanB = Math.max(0, Math.round(nextB || 0));
                        const cleanS = Math.max(0, Math.round(nextS || 0));
                        const cleanT = Math.max(0, Math.round(nextT || 0));
                        if (cleanB === 0 && cleanS === 0 && cleanT === 0) {
                          onSetCart((prev) => prev.filter((c) => c.productId !== item.productId));
                          return;
                        }
                        const totalTabsReq =
                          cleanB * totalTabsPerBox + cleanS * item.tabsPerStrip + cleanT;
                        if (catalogProd && totalTabsReq > catalogProd.totalUnitsOnHand) {
                          setFeedback({
                            ok: false,
                            text: `Max ${catalogProd.totalUnitsOnHand} ${item.unitLabel} in stock`,
                            time: formatTimeHHMM(),
                          });
                          return;
                        }
                        onSetCart((prev) =>
                          prev.map((c) =>
                            c.productId === item.productId
                              ? {
                                  ...c,
                                  qtyBoxes: cleanB,
                                  qtyStrips: cleanS,
                                  qtyTabs: cleanT,
                                  quantity: totalTabsReq,
                                  selectedUnit: 'Single',
                                }
                              : c,
                          ),
                        );
                      };

                      return (
                        <article
                          key={item.productId}
                          className="rounded bg-light-surface-container-lowest border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                        >
                          <header className="flex items-start justify-between gap-gutter-sm">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                                  {item.brandName}
                                </h3>
                                {itemIsCosmetic && (
                                  <span className="px-2 py-0.5 rounded-full bg-light-tertiary-container text-light-on-tertiary-container dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container font-label text-[11px]">
                                    Cosmetics
                                  </span>
                                )}
                                {item.isUnlisted && (
                                  <span className="px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-[11px]">
                                    {item.unlistedSaveToCatalog ? 'Quick Sale · Save' : 'Quick Sale Draft'}
                                  </span>
                                )}
                                {itemBelowCost && (
                                  <span className="px-2 py-0.5 rounded-full bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-[11px]">
                                    Below Cost
                                  </span>
                                )}
                              </div>
                              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {item.genericName} · 1 Box = {item.stripsPerBox}×{item.tabsPerStrip} ({totalTabsPerBox}{' '}
                                {item.unitLabel}) · Box Rs. {item.boxPrice}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-mono text-mono-md text-light-primary dark:text-dark-primary tabular-nums block">
                                Rs. {line.netTotal.toLocaleString()}
                              </span>
                              {line.discountAmount > 0 && (
                                <span className="font-mono text-mono-sm text-light-secondary dark:text-dark-secondary tabular-nums">
                                  -Rs. {line.discountAmount.toLocaleString()} off
                                </span>
                              )}
                            </div>
                          </header>

                          {/* Combined Box + Strip + Tablet Qty Controls */}
                          <div className="grid grid-cols-3 gap-gutter-xs">
                            <label className="flex flex-col gap-0.5 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant px-2 py-1">
                              <span className="font-label text-[11px] text-light-on-surface-variant">
                                Boxes
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={bd.qtyBoxes}
                                onChange={(e) => updateCombinedQty(Number(e.target.value), bd.qtyStrips, bd.qtyTabs)}
                                className="w-full bg-transparent font-mono text-mono-md tabular-nums focus:outline-none"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant px-2 py-1">
                              <span className="font-label text-[11px] text-light-on-surface-variant">
                                Strips
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={bd.qtyStrips}
                                onChange={(e) => updateCombinedQty(bd.qtyBoxes, Number(e.target.value), bd.qtyTabs)}
                                className="w-full bg-transparent font-mono text-mono-md tabular-nums focus:outline-none"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant px-2 py-1">
                              <span className="font-label text-[11px] text-light-on-surface-variant">
                                {item.unitLabel}
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={bd.qtyTabs}
                                onChange={(e) => updateCombinedQty(bd.qtyBoxes, bd.qtyStrips, Number(e.target.value))}
                                className="w-full bg-transparent font-mono text-mono-md tabular-nums focus:outline-none"
                              />
                            </label>
                          </div>

                          {/* Item Discount + Remove Row */}
                          <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                            <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                              {formatCartItemQtyLabel(item)} = {line.totalTablets} {item.unitLabel}
                            </span>

                            <div className="inline-flex items-center gap-1">
                              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                Disc:
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onSetCart((prev) =>
                                    prev.map((c) =>
                                      c.productId === item.productId
                                        ? itemDiscMode === 'pct'
                                          ? { ...c, itemDiscountPct: 0, itemDiscountAmount: itemDiscVal }
                                          : { ...c, itemDiscountPct: Math.min(100, itemDiscVal), itemDiscountAmount: 0 }
                                        : c,
                                    ),
                                  )
                                }
                                className="px-2 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-mono-sm"
                              >
                                {itemDiscMode === 'pct' ? '%' : 'Rs.'}
                              </button>
                              <input
                                type="number"
                                min={0}
                                value={itemDiscVal}
                                onChange={(e) => {
                                  const v = Math.max(0, Number(e.target.value) || 0);
                                  onSetCart((prev) =>
                                    prev.map((c) =>
                                      c.productId === item.productId
                                        ? itemDiscMode === 'pct'
                                          ? { ...c, itemDiscountPct: Math.min(100, v), itemDiscountAmount: 0 }
                                          : { ...c, itemDiscountPct: 0, itemDiscountAmount: v }
                                        : c,
                                    ),
                                  );
                                }}
                                aria-label="Item discount"
                                className="w-16 h-8 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  onSetCart((prev) => prev.filter((c) => c.productId !== item.productId))
                                }
                                aria-label={`Remove ${item.brandName}`}
                                className="w-8 h-8 rounded flex items-center justify-center text-light-error dark:text-dark-error hover:bg-light-error-container/30"
                              >
                                <span className="material-symbols-outlined text-title-md">delete</span>
                              </button>
                            </div>
                          </div>

                          <footer className="flex items-center justify-between pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                              Batch #{item.batchNumber} · Rs. {line.unitPricePerTab}/{item.singleUnitName}
                              {catalogProd ? ` · ${catalogProd.totalUnitsOnHand} left` : ''}
                            </span>
                            <span
                              className={`font-mono text-mono-sm tabular-nums ${
                                item.nearExpiry
                                  ? 'text-light-warning dark:text-dark-warning'
                                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                              }`}
                            >
                              Exp {item.expiryDate}
                            </span>
                          </footer>
                        </article>
                      );
                    })
                  )}
                </section>

                {/* Discount, Cash Received & Payment Summary */}
                <section
                  aria-label="Discount and payment summary"
                  className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                    <div>
                      <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface block">
                        {t(lang, 'invoiceDiscount')}
                      </span>
                      <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Role ({userRole}) Limit: {discountPermission.limitPct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-gutter-xs flex-wrap">
                      {[0, 5, 10, 15].map((pct) => {
                        const active = discMode === 'pct' && discValue === pct;
                        return (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              setDiscMode('pct');
                              setDiscValue(pct);
                            }}
                            className={`px-gutter-sm py-1.5 rounded font-mono text-mono-sm transition-colors duration-state-change ${
                              active
                                ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                                : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                            }`}
                          >
                            {pct}%
                          </button>
                        );
                      })}
                      {/* Custom Discount Input (% or Rs.) */}
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDiscMode((m) => (m === 'pct' ? 'rs' : 'pct'))}
                          className="h-8 px-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-mono-sm text-light-primary dark:text-dark-primary"
                          title="Switch between Percentage (%) and Rupees (Rs.)"
                        >
                          {discMode === 'pct' ? '%' : 'Rs.'}
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={discMode === 'pct' ? 100 : undefined}
                          value={discValue}
                          onChange={(e) => setDiscValue(Math.max(0, Number(e.target.value) || 0))}
                          placeholder="Custom"
                          aria-label="Custom bill discount"
                          className="w-20 h-8 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {discountPermission.requiresApproval && (
                    <div className="rounded px-gutter-sm py-gutter-xs bg-light-warning-container/40 dark:bg-dark-warning-container/30 border border-light-warning dark:border-dark-warning font-label text-label-sm text-light-on-warning-container dark:text-dark-on-warning-container">
                      Discount ({cartTotals.effectiveDiscountPct}%) exceeds {userRole} cap ({discountPermission.limitPct}%) — Manager/Owner PIN required at checkout.
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t(lang, 'subtotal')}
                    </span>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      Rs. {cartTotals.grossSubtotal.toLocaleString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t(lang, 'discount')} ({cartTotals.effectiveDiscountPct}%)
                    </span>
                    <span className="font-mono text-mono-md text-light-secondary dark:text-dark-secondary tabular-nums">
                      - Rs. {cartTotals.totalDiscountAmount.toLocaleString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant flex-wrap">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t(lang, 'payment')}
                    </span>
                    <div className="flex items-center gap-gutter-xs flex-wrap">
                      {(['Cash', 'Card', 'Digital', 'Udhar'] as PaymentMethod[]).map((method) => {
                        const active = paymentMethod === method;
                        return (
                          <button
                            key={method}
                            type="button"
                            onClick={() => {
                              setPaymentMethod(method);
                              if (method !== 'Udhar') setUdharError(null);
                            }}
                            className={`px-gutter-sm py-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change ${
                              active
                                ? method === 'Udhar'
                                  ? 'bg-light-tertiary text-light-on-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary'
                                  : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                                : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                            }`}
                          >
                            {method === 'Udhar' ? 'Udhar (Credit)' : method}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Amount Received & Change Calculator for Cash / Card / Digital */}
                  {paymentMethod !== 'Udhar' && (
                    <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-gutter-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Customer Name (Optional)</span>
                          <input
                            type="text"
                            value={invoiceCustomerName}
                            onChange={(e) => setInvoiceCustomerName(e.target.value)}
                            placeholder="Walk-in / Patient name"
                            className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Phone (for WhatsApp Bill)</span>
                          <input
                            type="tel"
                            value={invoiceCustomerPhone}
                            onChange={(e) => setInvoiceCustomerPhone(e.target.value)}
                            placeholder="0300-1234567"
                            className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                          />
                        </label>
                      </div>

                      <div className="flex items-center justify-between gap-gutter-sm flex-wrap pt-1">
                        <label className="flex items-center gap-2">
                          <span className="font-label text-label-sm">{t(lang, 'amountReceived')}:</span>
                          <input
                            type="number"
                            min={0}
                            value={amountReceivedInput}
                            onChange={(e) => setAmountReceivedInput(e.target.value)}
                            placeholder={String(cartTotals.netTotal)}
                            className="w-28 min-h-9 px-2 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md text-right tabular-nums"
                          />
                        </label>
                        <div className="flex items-center gap-1 flex-wrap">
                          {[cartTotals.netTotal, 500, 1000, 5000].map((preset, i) => (
                            <button
                              key={`${i}-${preset}`}
                              type="button"
                              onClick={() => setAmountReceivedInput(String(preset))}
                              className="px-2 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-mono text-[11px]"
                            >
                              {i === 0 ? 'Exact' : preset}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between font-mono text-mono-sm pt-1 border-t border-light-outline-variant dark:border-dark-outline-variant">
                        <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {cartTotals.remainingBalance > 0 ? 'Baki Remaining:' : `${t(lang, 'changeToReturn')}:`}
                        </span>
                        <span
                          className={`font-title text-title-sm tabular-nums ${
                            cartTotals.remainingBalance > 0
                              ? 'text-light-error dark:text-dark-error'
                              : 'text-light-success dark:text-dark-success'
                          }`}
                        >
                          Rs.{' '}
                          {(cartTotals.remainingBalance > 0
                            ? cartTotals.remainingBalance
                            : cartTotals.changeToReturn
                          ).toLocaleString()}
                        </span>
                      </div>

                      {cartTotals.remainingBalance > 0 && (
                        <div className="mt-1 rounded border border-light-tertiary/60 dark:border-dark-tertiary/60 bg-light-warning-container/40 dark:bg-dark-warning-container/30 p-gutter-sm flex flex-col gap-gutter-xs">
                          <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                            Customer abhi{' '}
                            <strong className="tabular-nums">
                              Rs. {(parsedAmountReceived ?? 0).toLocaleString()}
                            </strong>{' '}
                            de raha hai — Baki{' '}
                            <strong className="text-light-error dark:text-dark-error tabular-nums">
                              Rs. {cartTotals.remainingBalance.toLocaleString()}
                            </strong>{' '}
                            Udhar Khata mein daalein?
                          </p>
                          <button
                            type="button"
                            onClick={() => switchToSplitUdhar(false)}
                            className="min-h-10 px-gutter-md rounded bg-light-tertiary text-light-on-tertiary dark:bg-dark-tertiary dark:text-dark-on-tertiary font-label text-label-sm inline-flex items-center justify-center gap-1.5"
                          >
                            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                              account_balance_wallet
                            </span>
                            <span>
                              Split Bill: Send Baki Rs. {cartTotals.remainingBalance.toLocaleString()} to Udhar Khata
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline Customer Details & Split Payment when Udhar is selected */}
                  {paymentMethod === 'Udhar' && (
                    <div className="rounded border border-light-tertiary/60 dark:border-dark-tertiary/60 bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                      <div className="flex items-center justify-between gap-gutter-xs">
                        <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                          Split Payment / Udhar Customer
                        </span>
                        <span className="font-mono text-mono-sm text-light-tertiary dark:text-dark-tertiary">
                          Baki auto-saved to Khata
                        </span>
                      </div>

                      {udharCustomerDirectory.length > 0 && (
                        <div className="flex flex-col gap-gutter-xs">
                          <div className="relative flex items-center">
                            <span
                              className="material-symbols-outlined absolute left-2.5 text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-sm pointer-events-none"
                              aria-hidden="true"
                            >
                              person_search
                            </span>
                            <input
                              type="search"
                              value={udharCheckoutSearch}
                              onChange={(e) => setUdharCheckoutSearch(e.target.value)}
                              placeholder={`Search ${udharCustomerDirectory.length} existing Udhar customers by name or phone...`}
                              aria-label="Search existing Udhar customer"
                              className="w-full min-h-9 pl-8 pr-8 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                            />
                            {udharCheckoutSearch && (
                              <button
                                type="button"
                                onClick={() => setUdharCheckoutSearch('')}
                                aria-label="Clear search"
                                className="absolute right-1.5 w-7 h-7 rounded flex items-center justify-center text-light-on-surface-variant"
                              >
                                <span className="material-symbols-outlined text-title-sm">close</span>
                              </button>
                            )}
                          </div>
                          {udharCheckoutCustomers.length === 0 ? (
                            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              No existing customer matches &quot;{udharCheckoutSearch.trim()}&quot; — type below to create new account.
                            </p>
                          ) : (
                            <div className="flex items-center gap-1 flex-wrap max-h-24 overflow-y-auto">
                              {udharCheckoutCustomers.map((cust) => {
                                const selected =
                                  udharCustomerName.trim().toLowerCase() === cust.name.toLowerCase();
                                return (
                                  <button
                                    key={cust.key}
                                    type="button"
                                    onClick={() => {
                                      setUdharCustomerName(cust.name);
                                      setUdharCustomerPhone(cust.phone || '');
                                      setUdharCheckoutSearch('');
                                      setUdharError(null);
                                    }}
                                    className={`px-2 py-1 rounded-full border font-label text-label-sm inline-flex items-center gap-1 transition-colors ${
                                      selected
                                        ? 'bg-light-primary text-light-on-primary border-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:border-dark-primary'
                                        : 'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest hover:border-light-primary'
                                    }`}
                                  >
                                    <span>{cust.name}</span>
                                    {cust.pendingBalance > 0 && (
                                      <span
                                        className={`font-mono text-[11px] tabular-nums ${
                                          selected ? 'opacity-90' : 'text-light-error dark:text-dark-error'
                                        }`}
                                      >
                                        · Rs.{cust.pendingBalance.toLocaleString()}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Customer Name *</span>
                          <input
                            ref={udharNameInputRef}
                            type="text"
                            value={udharCustomerName}
                            onChange={(e) => {
                              setUdharCustomerName(e.target.value);
                              if (e.target.value.trim()) setUdharError(null);
                            }}
                            placeholder="e.g., Haffan / Haji Akram"
                            className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Phone # (Optional)</span>
                          <input
                            type="tel"
                            value={udharCustomerPhone}
                            onChange={(e) => setUdharCustomerPhone(e.target.value)}
                            placeholder="0300-1234567"
                            className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Abhi Paid Now (Rs.)</span>
                          <input
                            type="number"
                            min={0}
                            max={cartTotals.netTotal}
                            value={udharAdvancePaid}
                            onChange={(e) =>
                              setUdharAdvancePaid(
                                Math.min(cartTotals.netTotal, Math.max(0, Math.round(Number(e.target.value) || 0))),
                              )
                            }
                            className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                          />
                        </label>
                        <div className="flex flex-col gap-1">
                          <span className="font-label text-label-sm">Abhi Paid Via</span>
                          <div className="grid grid-cols-3 gap-1">
                            {(['Cash', 'Card', 'Digital'] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setUdharAdvanceMethod(m)}
                                className={`min-h-10 rounded font-label text-label-sm transition-colors ${
                                  udharAdvanceMethod === m
                                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                                    : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant'
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Quick Partial Payment Presets */}
                      <div className="flex items-center gap-1 flex-wrap">
                        {[
                          { label: 'Rs. 0 (Full Udhar)', val: 0 },
                          { label: '1,000', val: 1000 },
                          { label: '5,000', val: 5000 },
                          { label: `Half (${Math.floor(cartTotals.netTotal / 2).toLocaleString()})`, val: Math.floor(cartTotals.netTotal / 2) },
                        ]
                          .filter((p) => p.val <= cartTotals.netTotal)
                          .map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => setUdharAdvancePaid(preset.val)}
                              className="px-2 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-mono text-[11px]"
                            >
                              {preset.label}
                            </button>
                          ))}
                      </div>

                      <label className="flex flex-col gap-1">
                        <span className="font-label text-label-sm">Note / Promise Date (Optional)</span>
                        <input
                          type="text"
                          value={udharNotes}
                          onChange={(e) => setUdharNotes(e.target.value)}
                          placeholder="e.g., Baki next week dein ge"
                          className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                        />
                      </label>

                      <div className="grid grid-cols-3 gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm">
                        <div>
                          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                            Total Bill
                          </span>
                          <span className="tabular-nums">Rs. {cartTotals.netTotal.toLocaleString()}</span>
                        </div>
                        <div>
                          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                            Paid ({udharAdvanceMethod})
                          </span>
                          <span className="text-light-success dark:text-dark-success tabular-nums">
                            Rs. {Math.min(cartTotals.netTotal, Math.max(0, Math.round(udharAdvancePaid || 0))).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                            Baki Udhar
                          </span>
                          <span className="text-light-error dark:text-dark-error font-title text-title-sm tabular-nums">
                            Rs.{' '}
                            {Math.max(
                              0,
                              cartTotals.netTotal -
                                Math.min(cartTotals.netTotal, Math.max(0, Math.round(udharAdvancePaid || 0))),
                            ).toLocaleString()}
                          </span>
                        </div>
                      </div>

                      {udharError && (
                        <p role="alert" className="font-label text-label-sm text-light-error dark:text-dark-error">
                          {udharError}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Desktop Inline Checkout Bar */}
                  <div className="hidden md:flex items-center justify-between gap-gutter-md pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <div>
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {paymentMethod === 'Udhar' ? 'Udhar Bill Total' : t(lang, 'netPayable')}
                      </p>
                      <p className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                        Rs. {cartTotals.netTotal.toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={cart.length === 0 || completing}
                      onClick={handleCheckout}
                      className="inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-lg py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors duration-state-change disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        receipt_long
                      </span>
                      <span>
                        {completing
                          ? 'Saving...'
                          : paymentMethod === 'Udhar'
                            ? 'Save to Udhar Khata (F9)'
                            : `${t(lang, 'completeSale')} (F9)`}
                      </span>
                    </button>
                  </div>
                </section>
              </>
            ) : (
              <>
                {/* Customer Return Session Header */}
                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-sm">
                    <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                      Customer Return Items
                    </h2>
                    <span
                      role="status"
                      className="inline-flex items-center justify-center min-w-6 h-6 px-gutter-xs rounded-full bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-mono text-mono-sm tabular-nums"
                    >
                      <span>{returnCart.length}</span>
                    </span>
                  </div>
                  {returnCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onSetReturnCart([])}
                      className="font-label text-label-sm text-light-error dark:text-dark-error hover:underline"
                    >
                      Clear All
                    </button>
                  )}
                </div>

                <section aria-label="Returned items" className="flex flex-col gap-gutter-sm">
                  {returnCart.length === 0 ? (
                    <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
                      <span
                        className="material-symbols-outlined text-headline-lg text-light-secondary dark:text-dark-secondary"
                        aria-hidden="true"
                      >
                        assignment_return
                      </span>
                      <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        No return items added
                      </p>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Scan or search the returned item to restock it back into inventory and issue a refund.
                      </p>
                    </div>
                  ) : (
                    returnCart.map((item) => {
                      const catalogProd = products.find((p) => p.id === item.productId);
                      const unitsRestored =
                        item.quantity *
                        getTabsPerUnit(item.stripsPerBox, item.tabsPerStrip, item.selectedUnit);
                      const lineRefund = Math.round(item.unitRefundPrice * item.quantity);
                      const units: Array<{ id: SaleUnitType; label: string }> = [
                        { id: 'Box', label: 'Box' },
                        { id: 'Strip', label: 'Strip' },
                        { id: 'Single', label: item.singleUnitName || 'Tab' },
                      ];

                      return (
                        <article
                          key={item.productId}
                          className="rounded bg-light-surface-container-lowest border border-light-secondary/40 dark:bg-dark-surface-container-lowest dark:border-dark-secondary/40 p-gutter-md flex flex-col gap-gutter-sm"
                        >
                          <header className="flex items-start justify-between gap-gutter-sm">
                            <div className="min-w-0">
                              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                                {item.brandName}
                              </h3>
                              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {item.genericName} · Batch #{item.batchNumber}
                              </p>
                            </div>
                            <span className="font-mono text-mono-md text-light-secondary dark:text-dark-secondary tabular-nums shrink-0">
                              Refund Rs. {lineRefund.toLocaleString()}
                            </span>
                          </header>

                          <div className="flex items-center justify-between gap-gutter-sm flex-wrap">
                            <div className="inline-flex items-center gap-gutter-xs" role="group" aria-label="Return unit">
                              {units.map((u) => {
                                const active = item.selectedUnit === u.id;
                                return (
                                  <button
                                    key={u.id}
                                    type="button"
                                    onClick={() => {
                                      const suggestedPrice = catalogProd
                                        ? getUnitPrice(
                                            catalogProd.retailPrice,
                                            catalogProd.stripsPerBox,
                                            catalogProd.tabsPerStrip,
                                            u.id,
                                          )
                                        : item.unitRefundPrice;
                                      onSetReturnCart((prev) =>
                                        prev.map((r) =>
                                          r.productId === item.productId
                                            ? { ...r, selectedUnit: u.id, unitRefundPrice: suggestedPrice }
                                            : r,
                                        ),
                                      );
                                    }}
                                    className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm transition-colors duration-state-change ${
                                      active
                                        ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                                        : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                                    }`}
                                  >
                                    {u.label}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="inline-flex items-center gap-gutter-xs bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded px-gutter-xs py-gutter-xs">
                              <button
                                type="button"
                                aria-label="Decrease return quantity"
                                onClick={() =>
                                  onSetReturnCart((prev) =>
                                    item.quantity <= 1
                                      ? prev.filter((r) => r.productId !== item.productId)
                                      : prev.map((r) =>
                                          r.productId === item.productId
                                            ? { ...r, quantity: r.quantity - 1 }
                                            : r,
                                        ),
                                  )
                                }
                                className="w-7 h-7 rounded flex items-center justify-center text-light-on-surface dark:text-dark-on-surface"
                              >
                                <span className="material-symbols-outlined text-title-md">
                                  {item.quantity <= 1 ? 'delete' : 'remove'}
                                </span>
                              </button>
                              <input
                                type="number"
                                min={1}
                                value={item.quantity}
                                onChange={(e) => {
                                  const q = Math.max(1, Math.round(Number(e.target.value) || 1));
                                  onSetReturnCart((prev) =>
                                    prev.map((r) =>
                                      r.productId === item.productId ? { ...r, quantity: q } : r,
                                    ),
                                  );
                                }}
                                className="w-10 text-center bg-transparent font-mono text-mono-md tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label="Increase return quantity"
                                onClick={() =>
                                  onSetReturnCart((prev) =>
                                    prev.map((r) =>
                                      r.productId === item.productId
                                        ? { ...r, quantity: r.quantity + 1 }
                                        : r,
                                    ),
                                  )
                                }
                                className="w-7 h-7 rounded flex items-center justify-center text-light-on-surface dark:text-dark-on-surface"
                              >
                                <span className="material-symbols-outlined text-title-md">add</span>
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                            <span className="font-mono text-mono-sm text-light-success dark:text-dark-success tabular-nums">
                              {restockReturned
                                ? `Restocks +${unitsRestored} ${item.unitLabel}`
                                : 'Refund only (no restock)'}
                            </span>
                            <label className="inline-flex items-center gap-1 font-mono text-mono-sm">
                              <span>Unit Rs.</span>
                              <input
                                type="number"
                                min={0}
                                value={item.unitRefundPrice}
                                onChange={(e) => {
                                  const nextVal = Math.max(0, Number(e.target.value));
                                  onSetReturnCart((prev) =>
                                    prev.map((r) =>
                                      r.productId === item.productId
                                        ? { ...r, unitRefundPrice: nextVal }
                                        : r,
                                    ),
                                  );
                                }}
                                className="w-20 h-8 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-right tabular-nums"
                              />
                            </label>
                          </div>
                        </article>
                      );
                    })
                  )}
                </section>

                <section
                  aria-label="Return options"
                  className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <label className="flex items-center justify-between gap-gutter-sm cursor-pointer">
                    <div>
                      <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface block">
                        Add items back to inventory
                      </span>
                      <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Automatically restores returned stock in system
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={restockReturned}
                      onChange={(e) => setRestockReturned(e.target.checked)}
                      className="w-5 h-5 accent-light-primary"
                    />
                  </label>

                  <label className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Return Reason
                    </span>
                    <select
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                    >
                      <option value="Customer changed mind">Customer changed mind</option>
                      <option value="Wrong item or strength">Wrong item or strength</option>
                      <option value="Excess quantity">Excess quantity</option>
                      <option value="Packaging / Expiry issue">Packaging / Expiry issue</option>
                    </select>
                  </label>

                  <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Refund Method
                    </span>
                    <div className="flex items-center gap-gutter-xs">
                      {(['Cash', 'Card', 'Digital'] as PaymentMethod[]).map((method) => {
                        const active = refundMethod === method;
                        return (
                          <button
                            key={method}
                            type="button"
                            onClick={() => setRefundMethod(method)}
                            className={`px-gutter-sm py-gutter-xs rounded font-label text-label-sm transition-colors duration-state-change ${
                              active
                                ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                                : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                            }`}
                          >
                            {method}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Desktop Inline Return Action */}
                  <div className="hidden md:flex items-center justify-between gap-gutter-md pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <div>
                      <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Refund Payable
                      </p>
                      <p className="font-headline text-headline-md text-light-secondary dark:text-dark-secondary tabular-nums">
                        Rs. {refundTotal.toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={returnCart.length === 0 || completing}
                      onClick={handleProcessReturn}
                      className="inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-md py-gutter-sm rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        assignment_return
                      </span>
                      <span>{completing ? 'Processing...' : t(lang, 'confirmReturn')}</span>
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
        )}
      </main>

      {/* Mobile Sticky Bottom Checkout / Return Action Bar */}
      {(counterMode === 'sale' || counterMode === 'quick_sale') && (
        <div className="no-print md:hidden fixed bottom-[57px] left-0 right-0 z-30 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-t border-light-outline-variant dark:border-dark-outline-variant px-page-margin py-gutter-sm flex items-center justify-between gap-gutter-md">
          <div>
            <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {paymentMethod === 'Udhar' ? 'Udhar Bill Total' : t(lang, 'netPayable')}
            </p>
            <p className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              Rs. {cartTotals.netTotal.toLocaleString()}
            </p>
          </div>

          <button
            type="button"
            disabled={cart.length === 0 || completing}
            onClick={handleCheckout}
            className="inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-lg py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors duration-state-change disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              receipt_long
            </span>
            <span>
              {completing ? 'Saving...' : paymentMethod === 'Udhar' ? 'Save Udhar' : t(lang, 'completeSale')}
            </span>
          </button>
        </div>
      )}
      {counterMode === 'return' && (
        <div className="no-print md:hidden fixed bottom-[57px] left-0 right-0 z-30 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-t border-light-outline-variant dark:border-dark-outline-variant px-page-margin py-gutter-sm flex items-center justify-between gap-gutter-md">
          <div>
            <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Refund Payable
            </p>
            <p className="font-headline text-headline-md text-light-secondary dark:text-dark-secondary tabular-nums">
              Rs. {refundTotal.toLocaleString()}
            </p>
          </div>

          <button
            type="button"
            disabled={returnCart.length === 0 || completing}
            onClick={handleProcessReturn}
            className="inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-md py-gutter-sm rounded bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary font-label text-label-lg hover:opacity-90 transition-opacity duration-state-change disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              assignment_return
            </span>
            <span>{completing ? 'Processing...' : t(lang, 'confirmReturn')}</span>
          </button>
        </div>
      )}

      {/* Combined Box + Strip + Tablet Selector Modal after Scan */}
      {pendingProduct && (() => {
        const pkg = normalizePackaging(pendingStripsPerBox, pendingTabsPerStrip);
        const pricing = calculateLinePricing({
          boxPrice: pendingProduct.retailPrice,
          stripsPerBox: pkg.stripsPerBox,
          tabsPerStrip: pkg.tabsPerStrip,
          qtyBoxes: pendingBoxes,
          qtyStrips: pendingStrips,
          qtyTabs: pendingTabs,
          discountPct: pendingDiscType === 'pct' ? pendingDiscVal : 0,
          discountRs: pendingDiscType === 'rs' ? pendingDiscVal : 0,
        });
        const exceedsStock = pricing.totalTablets > pendingProduct.totalUnitsOnHand;
        const perUnitCost =
          pendingProduct.buyPrice > 0 ? pendingProduct.buyPrice / pkg.unitsPerBox : 0;
        const effectiveSellPerUnit =
          pricing.totalTablets > 0 ? pricing.netTotal / pricing.totalTablets : 0;
        const belowCost = isBelowCostPrice(perUnitCost, effectiveSellPerUnit);

        return (
          <div className="fixed inset-0 z-[65] bg-black/60 flex items-end sm:items-center justify-center p-gutter-md">
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm">
              <div className="flex items-start justify-between gap-gutter-sm">
                <div className="min-w-0">
                  <span className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
                    Smart Combined Unit Selection
                  </span>
                  <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface truncate">
                    {pendingProduct.brandName}
                  </h3>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {pendingProduct.genericName} · Stock: {pendingProduct.boxesOnHand} Boxes ({pendingProduct.totalUnitsOnHand} {pendingProduct.unitLabel})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingProduct(null)}
                  aria-label="Close selection"
                  className="w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>

              {/* Editable Packaging Config */}
              <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-sm">Packaging Config (Editable)</span>
                  <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                    1 Box = {pkg.unitsPerBox} {pendingProduct.unitLabel} · Box Rs. {pendingProduct.retailPrice}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-gutter-xs">
                  <label className="flex items-center justify-between gap-2 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest rounded px-2 py-1 border border-light-outline-variant dark:border-dark-outline-variant">
                    <span className="font-label text-[11px]">Strips/Box</span>
                    <input
                      type="number"
                      min={1}
                      value={pendingStripsPerBox}
                      onChange={(e) => setPendingStripsPerBox(Math.max(1, Number(e.target.value) || 1))}
                      className="w-14 text-right bg-transparent font-mono text-mono-sm tabular-nums focus:outline-none"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest rounded px-2 py-1 border border-light-outline-variant dark:border-dark-outline-variant">
                    <span className="font-label text-[11px]">{pendingProduct.unitLabel}/Strip</span>
                    <input
                      type="number"
                      min={1}
                      value={pendingTabsPerStrip}
                      onChange={(e) => setPendingTabsPerStrip(Math.max(1, Number(e.target.value) || 1))}
                      className="w-14 text-right bg-transparent font-mono text-mono-sm tabular-nums focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {/* Combined Boxes + Strips + Tablets Inputs */}
              <div className="grid grid-cols-3 gap-gutter-xs">
                {[
                  {
                    label: 'Boxes',
                    val: pendingBoxes,
                    setVal: setPendingBoxes,
                    sub: `Rs. ${getUnitPriceForType(pendingProduct.retailPrice, pkg.stripsPerBox, pkg.tabsPerStrip, 'Box')}`,
                  },
                  {
                    label: 'Strips',
                    val: pendingStrips,
                    setVal: setPendingStrips,
                    sub: `Rs. ${getUnitPriceForType(pendingProduct.retailPrice, pkg.stripsPerBox, pkg.tabsPerStrip, 'Strip')}`,
                  },
                  {
                    label: pendingProduct.unitLabel || 'Tabs',
                    val: pendingTabs,
                    setVal: setPendingTabs,
                    sub: `Rs. ${getUnitPriceForType(pendingProduct.retailPrice, pkg.stripsPerBox, pkg.tabsPerStrip, 'Single')}`,
                  },
                ].map((col) => (
                  <div
                    key={col.label}
                    className="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-xs flex flex-col gap-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-label text-label-sm">{col.label}</span>
                      <span className="font-mono text-[10px] text-light-primary">{col.sub}</span>
                    </div>
                    <div className="flex items-center justify-between bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest rounded border border-light-outline-variant dark:border-dark-outline-variant">
                      <button
                        type="button"
                        onClick={() => col.setVal((v) => Math.max(0, v - 1))}
                        className="w-7 h-9 flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined text-title-sm">remove</span>
                      </button>
                      <input
                        type="number"
                        min={0}
                        value={col.val}
                        onChange={(e) => col.setVal(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        className="w-10 h-9 text-center bg-transparent font-mono text-mono-md tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => col.setVal((v) => v + 1)}
                        className="w-7 h-9 flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined text-title-sm">add</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Discount on Item */}
              <div className="flex items-center gap-gutter-xs flex-wrap">
                <span className="font-label text-label-sm">Discount:</span>
                {[0, 5, 10].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setPendingDiscType('pct');
                      setPendingDiscVal(p);
                    }}
                    className={`px-3 h-8 rounded font-mono text-mono-sm border ${
                      pendingDiscType === 'pct' && pendingDiscVal === p
                        ? 'bg-light-secondary text-light-on-secondary border-light-secondary'
                        : 'border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {p}%
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPendingDiscType((tPrev) => (tPrev === 'pct' ? 'rs' : 'pct'))}
                  className="px-2.5 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-primary dark:text-dark-primary"
                >
                  {pendingDiscType === 'pct' ? '%' : 'Rs.'}
                </button>
                <input
                  type="number"
                  min={0}
                  value={pendingDiscVal}
                  onChange={(e) => setPendingDiscVal(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 h-8 px-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-right tabular-nums"
                />
              </div>

              {/* Summary & Confirm */}
              <div className="flex flex-col gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                      Total: {pricing.totalTablets} {pendingProduct.unitLabel} (Rs. {pricing.unitPricePerTab}/{pendingProduct.singleUnitName})
                    </span>
                    {pricing.discountAmount > 0 && (
                      <span className="font-mono text-mono-sm text-light-secondary dark:text-dark-secondary block">
                        Subtotal Rs. {pricing.grossSubtotal} · Disc -Rs. {pricing.discountAmount}
                      </span>
                    )}
                    {belowCost && (
                      <span className="font-label text-label-sm text-light-error dark:text-dark-error block">
                        Below cost price (Buy Rs. {Math.round(perUnitCost)}/{pendingProduct.singleUnitName})
                      </span>
                    )}
                    {exceedsStock && (
                      <span className="font-label text-label-sm text-light-error dark:text-dark-error block">
                        Exceeds available stock ({pendingProduct.totalUnitsOnHand} {pendingProduct.unitLabel})
                      </span>
                    )}
                  </div>
                  <span className="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums">
                    Rs. {pricing.netTotal.toLocaleString()}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => setPendingProduct(null)}
                    className="min-h-11 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={exceedsStock || pricing.totalTablets <= 0}
                    onClick={confirmPendingProductToCart}
                    className="min-h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-50"
                  >
                    Add to Bill
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Held Bills Modal */}
      {showHeldModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-gutter-md">
          <div className="w-full max-w-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Held Bills ({heldBills.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowHeldModal(false)}
                className="w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="flex flex-col gap-gutter-sm max-h-72 overflow-y-auto">
              {heldBills.map((bill) => (
                <div
                  key={bill.id}
                  className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex items-center justify-between gap-gutter-sm"
                >
                  <div>
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {bill.items.length} items · {bill.createdAt}
                    </p>
                    <p className="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                      Rs. {bill.total.toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onRestoreBill(bill.id);
                      setShowHeldModal(false);
                    }}
                    className="px-gutter-md py-gutter-xs rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                  >
                    Resume
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Printable QR-Verified Invoice Receipt Modal */}
      {receiptModal && (
        <InvoiceReceiptModal
          sale={receiptModal}
          storeName={storeName}
          onClose={() => setReceiptModal(null)}
          onOpenUdhar={() => setCounterMode('udhar')}
          onEditSale={() => setEditingSale(receiptModal)}
        />
      )}

      {/* Audited Bill Edit Modal */}
      {editingSale && (
        <EditBillModal
          sale={editingSale}
          userRole={userRole}
          discountPolicy={discountPolicy}
          onSave={async (saleId, payload) => {
            await onEditSale(saleId, payload);
            setFeedback({
              ok: true,
              text: `Bill #${editingSale.invoiceNumber} updated · Audit alert logged`,
              time: formatTimeHHMM(),
            });
          }}
          onClose={() => setEditingSale(null)}
        />
      )}

      {/* Smart Quick Sale Modal for Unlisted Medicines */}
      {showQuickSaleModal && (
        <QuickSaleUnlistedModal
          initialCode={quickSaleInitialCode}
          businessCategory={businessCategory}
          defaultDepartment={
            businessCategory === 'Pharmacy' && pharmacySection === 'Cosmetics'
              ? 'Cosmetics'
              : businessCategory === 'Cosmetics'
                ? 'Cosmetics'
                : 'Medicines'
          }
          onAddToCart={(newItem) => {
            onSetCart((prev) => [...prev, newItem]);
            setFeedback({
              ok: true,
              text: `Quick Sale added: ${newItem.brandName} (${formatCartItemQtyLabel(newItem)})`,
              time: formatTimeHHMM(),
            });
          }}
          onClose={() => setShowQuickSaleModal(false)}
        />
      )}

      {/* Customer Khata Ledger Statement Modal */}
      {selectedStatement && (
        <CustomerStatementModal
          customer={selectedStatement}
          storeName={storeName}
          onReceivePayment={(rec) => {
            setRecoveryRecord(rec);
            setRecoveryAmount(rec.balanceAmount);
            setRecoveryMethod('Cash');
            setRecoveryNotes(rec.notes);
          }}
          onReceiveCustomerPayment={(cust) => {
            setSelectedStatement(null);
            setCustomerRecoveryTarget(cust);
            setCustomerRecoveryAmount(cust.outstandingBalance);
            setCustomerRecoveryMethod('Cash');
            setCustomerRecoveryNotes('');
          }}
          onClose={() => setSelectedStatement(null)}
        />
      )}

      {/* Manager / Owner Discount Approval PIN Modal */}
      {showApprovalModal && (
        <div className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (approvalPinInput.trim() !== discountPolicy.approvalPin) {
                setApprovalError('Incorrect Manager / Owner approval PIN.');
                return;
              }
              await executeSaleCompletion(approvalPinInput.trim());
            }}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div>
              <span className="font-label text-label-sm text-light-warning dark:text-dark-warning uppercase">
                Authorization Required
              </span>
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Manager / Owner Discount Approval
              </h3>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Requested {cartTotals.effectiveDiscountPct}% discount exceeds {userRole} limit ({discountPermission.limitPct}%). Enter approval PIN to proceed.
              </p>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Manager / Owner Approval PIN *</span>
              <input
                required
                autoFocus
                type="password"
                value={approvalPinInput}
                onChange={(e) => {
                  setApprovalPinInput(e.target.value);
                  setApprovalError(null);
                }}
                placeholder="Enter PIN (default 1234)"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md"
              />
            </label>

            {approvalError && (
              <p role="alert" className="font-label text-label-sm text-light-error dark:text-dark-error">
                {approvalError}
              </p>
            )}

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => {
                  setShowApprovalModal(false);
                  setApprovalError(null);
                }}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={completing}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
              >
                {completing ? 'Approving...' : 'Approve & Bill'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receive Udhar Payment Modal */}
      {recoveryRecord && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleRecoverySubmit}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div>
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                {t(lang, 'receivePayment')}
              </h3>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {recoveryRecord.customerName} · Remaining Rs. {recoveryRecord.balanceAmount.toLocaleString()}
              </p>
            </div>

            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setRecoveryAmount(recoveryRecord.balanceAmount)}
                className="px-gutter-sm py-1 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              >
                Full (Rs. {recoveryRecord.balanceAmount.toLocaleString()})
              </button>
              {recoveryRecord.balanceAmount > 1 && (
                <button
                  type="button"
                  onClick={() => setRecoveryAmount(Math.ceil(recoveryRecord.balanceAmount / 2))}
                  className="px-gutter-sm py-1 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                >
                  Half (Rs. {Math.ceil(recoveryRecord.balanceAmount / 2).toLocaleString()})
                </button>
              )}
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Amount Received (Rs.) *</span>
              <input
                required
                type="number"
                min={1}
                max={recoveryRecord.balanceAmount}
                value={recoveryAmount}
                onChange={(e) =>
                  setRecoveryAmount(
                    Math.min(
                      recoveryRecord.balanceAmount,
                      Math.max(0, Math.round(Number(e.target.value) || 0)),
                    ),
                  )
                }
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
              />
            </label>

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Payment Method</span>
              <div className="grid grid-cols-3 gap-gutter-xs">
                {(['Cash', 'Card', 'Digital'] as Array<'Cash' | 'Card' | 'Digital'>).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRecoveryMethod(m)}
                    className={`min-h-9 rounded font-label text-label-sm ${
                      recoveryMethod === m
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Note (Optional)</span>
              <input
                type="text"
                value={recoveryNotes}
                onChange={(e) => setRecoveryNotes(e.target.value)}
                placeholder="Payment note..."
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setRecoveryRecord(null)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={completing || recoveryAmount <= 0}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
              >
                {completing ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receive Customer Lump-Sum / Partial Payment Modal (FIFO across pending bills) */}
      {customerRecoveryTarget && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleCustomerRecoverySubmit}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div>
              <span className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
                Customer Khata Recovery
              </span>
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                {customerRecoveryTarget.customerName}
              </h3>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Total Kul Udhar: <strong className="tabular-nums text-light-error dark:text-dark-error">Rs. {customerRecoveryTarget.outstandingBalance.toLocaleString()}</strong> across {customerRecoveryTarget.records.filter((r) => r.balanceAmount > 0).length} pending bills
              </p>
            </div>

            <div className="flex items-center gap-gutter-xs flex-wrap">
              {[
                { label: `Full (${customerRecoveryTarget.outstandingBalance.toLocaleString()})`, val: customerRecoveryTarget.outstandingBalance },
                ...(customerRecoveryTarget.outstandingBalance > 1
                  ? [{ label: `Half (${Math.ceil(customerRecoveryTarget.outstandingBalance / 2).toLocaleString()})`, val: Math.ceil(customerRecoveryTarget.outstandingBalance / 2) }]
                  : []),
                ...(customerRecoveryTarget.outstandingBalance >= 5000 ? [{ label: 'Rs. 5,000', val: 5000 }] : []),
                ...(customerRecoveryTarget.outstandingBalance >= 1000 ? [{ label: 'Rs. 1,000', val: 1000 }] : []),
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setCustomerRecoveryAmount(preset.val)}
                  className="px-gutter-sm py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm hover:border-light-primary"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Abhi Kitne Paise Mile (Rs.) *</span>
              <input
                required
                type="number"
                min={1}
                max={customerRecoveryTarget.outstandingBalance}
                value={customerRecoveryAmount}
                onChange={(e) =>
                  setCustomerRecoveryAmount(
                    Math.min(
                      customerRecoveryTarget.outstandingBalance,
                      Math.max(0, Math.round(Number(e.target.value) || 0)),
                    ),
                  )
                }
                className="min-h-11 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
              />
            </label>

            <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex items-center justify-between font-mono text-mono-sm">
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Baki After Payment:
              </span>
              <span
                className={`font-title text-title-sm tabular-nums ${
                  Math.max(0, customerRecoveryTarget.outstandingBalance - customerRecoveryAmount) > 0
                    ? 'text-light-error dark:text-dark-error'
                    : 'text-light-success dark:text-dark-success'
                }`}
              >
                Rs. {Math.max(0, customerRecoveryTarget.outstandingBalance - customerRecoveryAmount).toLocaleString()}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Payment Method</span>
              <div className="grid grid-cols-3 gap-gutter-xs">
                {(['Cash', 'Card', 'Digital'] as Array<'Cash' | 'Card' | 'Digital'>).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCustomerRecoveryMethod(m)}
                    className={`min-h-10 rounded font-label text-label-sm ${
                      customerRecoveryMethod === m
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Note (Optional)</span>
              <input
                type="text"
                value={customerRecoveryNotes}
                onChange={(e) => setCustomerRecoveryNotes(e.target.value)}
                placeholder="e.g., Baki next week dein ge"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setCustomerRecoveryTarget(null)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={completing || customerRecoveryAmount <= 0}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
              >
                {completing ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Direct Manual Udhar Entry Modal */}
      {showManualUdharModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleManualUdharSubmit}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-sm"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Direct Udhar Khata Entry
            </h3>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Customer Name *</span>
              <input
                required
                type="text"
                value={manualUdharName}
                onChange={(e) => setManualUdharName(e.target.value)}
                placeholder="e.g., Bilal Ahmed"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Phone # (Optional)</span>
              <input
                type="tel"
                value={manualUdharPhone}
                onChange={(e) => setManualUdharPhone(e.target.value)}
                placeholder="0300-1234567"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Products / Items Taken *</span>
              <input
                required
                type="text"
                value={manualUdharItems}
                onChange={(e) => setManualUdharItems(e.target.value)}
                placeholder="e.g., Getformin 500mg (2 Strips)"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Total Rs. *</span>
                <input
                  required
                  type="number"
                  min={1}
                  value={manualUdharTotal}
                  onChange={(e) => setManualUdharTotal(e.target.value)}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Advance Paid</span>
                <input
                  type="number"
                  min={0}
                  value={manualUdharAdvance}
                  onChange={(e) => setManualUdharAdvance(e.target.value)}
                  placeholder="0"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Note (Optional)</span>
              <input
                type="text"
                value={manualUdharNotes}
                onChange={(e) => setManualUdharNotes(e.target.value)}
                placeholder="Promise date or details"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm pt-1">
              <button
                type="button"
                onClick={() => setShowManualUdharModal(false)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={completing}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-50"
              >
                {completing ? 'Saving...' : 'Save Khata'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Udhar Khata Slip Modal */}
      {udharSlipModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <div className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-sm">
              <div>
                <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Udhar Slip #{udharSlipModal.udharNumber}
                </h3>
                <p className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  {udharSlipModal.customerName}
                  {udharSlipModal.customerPhone ? ` · ${udharSlipModal.customerPhone}` : ''}
                </p>
                <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {udharSlipModal.branch} · {udharSlipModal.invoiceNumber}
                </p>
              </div>
              <span className="px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm uppercase">
                {udharSlipModal.status}
              </span>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {udharSlipModal.itemsSummary}
              </p>
              <div className="flex justify-between pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm">
                <span>Total Bill</span>
                <span className="tabular-nums">Rs. {udharSlipModal.totalAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between font-mono text-mono-sm text-light-success dark:text-dark-success">
                <span>Paid</span>
                <span className="tabular-nums">Rs. {udharSlipModal.paidAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between font-headline text-title-lg pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error">
                <span>Remaining Udhar</span>
                <span className="tabular-nums">Rs. {udharSlipModal.balanceAmount.toLocaleString()}</span>
              </div>
            </div>

            <div className="no-print grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
              >
                Print Slip
              </button>
              <button
                type="button"
                onClick={() => setUdharSlipModal(null)}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Return Receipt Modal */}
      {returnReceiptModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <div className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-sm">
              <div>
                <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                  Return #{returnReceiptModal.returnNumber}
                </h3>
                <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {returnReceiptModal.branch} · {returnReceiptModal.refundMethod}
                </p>
              </div>
              <span className="px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm">
                {returnReceiptModal.restocked ? 'Restocked' : 'Refunded'}
              </span>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {returnReceiptModal.itemsSummary}
              </p>
              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Reason: {returnReceiptModal.reason}
              </p>
              <div className="flex justify-between font-headline text-title-lg pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
                <span>Total Refunded</span>
                <span className="tabular-nums text-light-secondary dark:text-dark-secondary">
                  Rs. {returnReceiptModal.refundTotal.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="no-print grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface dark:text-dark-on-surface"
              >
                Print Slip
              </button>
              <button
                type="button"
                onClick={() => setReturnReceiptModal(null)}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
