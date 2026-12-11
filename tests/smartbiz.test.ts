import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBillTotals,
  calculateLinePricing,
  calculateTotalTablets,
  checkDiscountPermission,
  DEFAULT_DISCOUNT_POLICY,
  formatCartItemQtyLabel,
  getCartItemBreakdown,
} from '../src/utils/posCalculations.ts';
import {
  normalizeExpiryDate,
  parseInvoiceQrPayload,
  parseProductQrPayload,
} from '../src/utils/qrParsers.ts';
import {
  enqueueOfflineMutation,
  flushOfflineOutbox,
  readOfflineOutbox,
} from '../src/utils/offlineQueue.ts';
import {
  buildSmartMedicineQrPayload,
  calculateEan13CheckDigit,
  encodeCode128B,
  generateInternalEan13,
} from '../src/utils/barcodeGenerator.ts';
import {
  ALL_BUSINESS_CATEGORIES,
  buildAutomaticReminders,
  classifyNotificationCategory,
  computeProfitMarginPct,
  daysUntilExpiry,
  evaluateProductStatus,
  getCategoryMeta,
  hasCostPrice,
  isBelowCostPrice,
  nextSequentialNumber,
  parseExpiryDate,
  resolveProductDepartment,
} from '../src/utils/inventoryIntelligence.ts';
import {
  allocateCustomerUdharPayment,
  buildUdharCustomerDirectory,
  filterUdharCustomerDirectory,
  filterUdharRecordsSmart,
  formatWhatsAppPhone,
} from '../src/utils/udharSearch.ts';
import {
  autoMapProductColumns,
  autoMapUdharColumns,
  buildProductMigrationPreview,
  buildUdharMigrationPreview,
  detectHeaderRowIndex,
  detectSheetTargetMode,
  normalizeExcelExpiryDate,
  parseDelimitedText,
  parseNumericCell,
} from '../src/utils/excelMigration.ts';
import type { CartItem, Product, UdharRecord } from '../src/types.ts';

function installMemoryStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('SMARTBIZ POS Unit Conversion & Pricing', () => {
  it('calculates combined box + strip + tablet quantity accurately (1 Box + 2 Strips + 5 Tabs = 125 Tabs)', () => {
    const totalTabs = calculateTotalTablets({
      qtyBoxes: 1,
      qtyStrips: 2,
      qtyTabs: 5,
      stripsPerBox: 10,
      tabsPerStrip: 10,
    });
    assert.equal(totalTabs, 125);
  });

  it('respects editable medicine packaging ratios (e.g. 1 Box = 3 Strips × 10 Tabs = 30 Tabs)', () => {
    const totalTabs = calculateTotalTablets({
      qtyBoxes: 2,
      qtyStrips: 1,
      qtyTabs: 4,
      stripsPerBox: 3,
      tabsPerStrip: 10,
    });
    assert.equal(totalTabs, 2 * 30 + 10 + 4);
  });

  it('calculates exact percentage discount, net bill, and change returned', () => {
    const line = calculateLinePricing({
      boxPrice: 500,
      stripsPerBox: 10,
      tabsPerStrip: 10,
      qtyBoxes: 2,
      qtyStrips: 0,
      qtyTabs: 0,
      discountPct: 10,
    });
    assert.equal(line.grossSubtotal, 1000);
    assert.equal(line.discountAmount, 100);
    assert.equal(line.netTotal, 900);

    const cart: CartItem[] = [
      {
        productId: 'p-1',
        brandName: 'Panadol 500mg',
        genericName: 'Paracetamol',
        batchNumber: 'B-1',
        expiryDate: '12/2027',
        nearExpiry: false,
        stripsPerBox: 10,
        tabsPerStrip: 10,
        unitLabel: 'Tabs',
        singleUnitName: 'Tab',
        boxPrice: 500,
        selectedUnit: 'Box',
        quantity: 2,
        qtyBoxes: 2,
        qtyStrips: 0,
        qtyTabs: 0,
      },
    ];
    const bill = calculateBillTotals({
      cart,
      invoiceDiscountMode: 'pct',
      invoiceDiscountValue: 10,
      amountReceived: 1000,
    });
    assert.equal(bill.grossSubtotal, 1000);
    assert.equal(bill.totalDiscountAmount, 100);
    assert.equal(bill.netTotal, 900);
    assert.equal(bill.changeToReturn, 100);
    assert.equal(bill.remainingBalance, 0);
  });

  it('computes remaining balance when customer pays partial cash', () => {
    const cart: CartItem[] = [
      {
        productId: 'p-2',
        brandName: 'Augmentin 625mg',
        genericName: 'Amoxicillin + Clavulanate',
        batchNumber: 'A-9',
        expiryDate: '10/2027',
        nearExpiry: false,
        stripsPerBox: 2,
        tabsPerStrip: 6,
        unitLabel: 'Tabs',
        singleUnitName: 'Tab',
        boxPrice: 450,
        selectedUnit: 'Box',
        quantity: 1,
        qtyBoxes: 1,
        qtyStrips: 1,
        qtyTabs: 0,
      },
    ];
    const bill = calculateBillTotals({
      cart,
      invoiceDiscountMode: 'rs',
      invoiceDiscountValue: 75,
      amountReceived: 500,
    });
    assert.equal(bill.grossSubtotal, 675);
    assert.equal(bill.totalDiscountAmount, 75);
    assert.equal(bill.netTotal, 600);
    assert.equal(bill.changeToReturn, 0);
    assert.equal(bill.remainingBalance, 100);
  });

  it('formats combined cart quantities cleanly and computes stock deduction tablets', () => {
    const item: CartItem = {
      productId: 'p-3',
      brandName: 'Getformin 500mg',
      genericName: 'Metformin',
      batchNumber: 'G-1',
      expiryDate: '08/2027',
      nearExpiry: false,
      stripsPerBox: 5,
      tabsPerStrip: 10,
      unitLabel: 'Tabs',
      singleUnitName: 'Tab',
      boxPrice: 300,
      selectedUnit: 'Box',
      quantity: 1,
      qtyBoxes: 1,
      qtyStrips: 2,
      qtyTabs: 5,
    };
    const bd = getCartItemBreakdown(item);
    assert.equal(bd.totalTablets, 75);
    assert.equal(formatCartItemQtyLabel(item), '1 Box + 2 Strip + 5 Tab');
  });
});

describe('Role-Based Discount Permissions', () => {
  it('blocks unauthorized discounts above Cashier/Manager caps and allows Owner', () => {
    const cashierAllowed = checkDiscountPermission({
      role: 'Cashier',
      requestedDiscountPct: 10,
      policy: DEFAULT_DISCOUNT_POLICY,
    });
    assert.equal(cashierAllowed.allowed, true);
    assert.equal(cashierAllowed.requiresApproval, false);

    const cashierBlocked = checkDiscountPermission({
      role: 'Cashier',
      requestedDiscountPct: 15,
      policy: DEFAULT_DISCOUNT_POLICY,
    });
    assert.equal(cashierBlocked.allowed, false);
    assert.equal(cashierBlocked.requiresApproval, true);

    const managerAllowed = checkDiscountPermission({
      role: 'Manager',
      requestedDiscountPct: 20,
      policy: DEFAULT_DISCOUNT_POLICY,
    });
    assert.equal(managerAllowed.allowed, true);

    const ownerUnlimited = checkDiscountPermission({
      role: 'Owner',
      requestedDiscountPct: 60,
      policy: DEFAULT_DISCOUNT_POLICY,
    });
    assert.equal(ownerUnlimited.allowed, true);
  });
});

describe('Barcode, GS1 & QR Payload Parsers', () => {
  it('parses GS1 pharma DataMatrix (GTIN + Expiry + Batch)', () => {
    const parsed = parseProductQrPayload('(01)08964001029384(17)271231(10)BT991');
    assert.equal(parsed.isStructuredQr, true);
    assert.equal(parsed.ean13, '8964001029384');
    assert.equal(parsed.expiryDate, '12/2027');
    assert.equal(parsed.batchNumber, 'BT991');
  });

  it('parses JSON medicine QR payloads and key-value QR labels', () => {
    const jsonQr = parseProductQrPayload(
      JSON.stringify({
        brandName: 'Panadol Extra',
        genericName: 'Paracetamol + Caffeine',
        ean13: '8964001122334',
        stripsPerBox: 10,
        tabsPerStrip: 10,
        retailPrice: 520,
      }),
    );
    assert.equal(jsonQr.brandName, 'Panadol Extra');
    assert.equal(jsonQr.stripsPerBox, 10);
    assert.equal(jsonQr.retailPrice, 520);

    const kvQr = parseProductQrPayload('Brand: Augmentin 625mg\nBatch: AG12\nExp: 2028-05\nMRP: 450');
    assert.equal(kvQr.brandName, 'Augmentin 625mg');
    assert.equal(kvQr.batchNumber, 'AG12');
    assert.equal(kvQr.expiryDate, '05/2028');
    assert.equal(kvQr.retailPrice, 450);
  });

  it('parses JSON supplier invoice QR payloads and normalizes dates', () => {
    assert.equal(normalizeExpiryDate('260930'), '09/2026');
    const inv = parseInvoiceQrPayload(
      JSON.stringify({
        supplierName: 'Muller & Phipps',
        invoiceNumber: 'MP-9921',
        printedTotal: 2500,
        lines: [
          { itemName: 'Calpol Syrup', boxes: 10, unitCost: 120 },
          { itemName: 'Disprin', boxes: 5, unitCost: 260 },
        ],
      }),
    );
    assert.equal(inv.kind, 'json_invoice');
    assert.equal(inv.supplierName, 'Muller & Phipps');
    assert.equal(inv.lines?.length, 2);
  });
});

describe('Offline Queue Idempotency & Atomic Flush', () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it('deduplicates mutations with identical client IDs and preserves failed queue items atomically', async () => {
    const storeId = 'store-test-1';
    const sampleMutation = {
      id: 'txn-abc-1',
      kind: 'udhar_create' as const,
      createdAtIso: '2026-12-10T00:00:00.000Z',
      udhar: {
        id: 'u-1',
        ownerId: 'owner-1',
        storeId,
        udharNumber: 'UDH-2026-0001',
        invoiceNumber: 'INV-1',
        branch: 'Main Branch',
        cashierName: 'Ali',
        customerName: 'Bilal',
        customerPhone: '03001234567',
        itemsSummary: 'Panadol (1 Box)',
        totalAmount: 500,
        paidAmount: 200,
        balanceAmount: 300,
        status: 'partial' as const,
        lastRecoveryMethod: 'Cash' as const,
        notes: '',
        createdAtIso: '2026-12-10T00:00:00.000Z',
        updatedAtIso: '2026-12-10T00:00:00.000Z',
      },
    };

    enqueueOfflineMutation(storeId, sampleMutation);
    enqueueOfflineMutation(storeId, sampleMutation); // duplicate id must be ignored
    assert.equal(readOfflineOutbox(storeId).length, 1);

    // Simulate offline failure on first try — item must remain queued
    const failed = await flushOfflineOutbox(storeId, async () => {
      throw new Error('Network offline');
    });
    assert.equal(failed.syncedCount, 0);
    assert.equal(failed.remaining.length, 1);

    // Simulate reconnect — item syncs once and cannot be re-enqueued
    let execCount = 0;
    const synced = await flushOfflineOutbox(storeId, async () => {
      execCount += 1;
    });
    assert.equal(execCount, 1);
    assert.equal(synced.syncedCount, 1);
    assert.equal(synced.remaining.length, 0);

    // Re-enqueuing already synced ID is ignored
    enqueueOfflineMutation(storeId, sampleMutation);
    assert.equal(readOfflineOutbox(storeId).length, 0);
  });

  it('queues and flushes sale_update mutations idempotently with linked udharUpdate', async () => {
    const storeId = 'store-test-2';
    const saleEditMutation = {
      id: 'sale-edit-100',
      kind: 'sale_update' as const,
      createdAtIso: '2026-12-10T01:00:00.000Z',
      storeId,
      saleId: 'sale-1',
      updates: {
        paymentMethod: 'Udhar' as const,
        netTotal: 450,
        editReason: 'Customer exchanged strip',
        editedBy: 'Owner',
        editedAtIso: '2026-12-10T01:00:00.000Z',
      },
      udharUpdate: {
        udharId: 'u-1',
        updates: {
          customerName: 'Bilal',
          customerPhone: '03001234567',
          itemsSummary: 'Panadol (1 Box)',
          totalAmount: 450,
          paidAmount: 200,
          balanceAmount: 250,
          status: 'partial' as const,
          notes: 'Bill edited: Customer exchanged strip',
        },
      },
    };
    enqueueOfflineMutation(storeId, saleEditMutation);
    enqueueOfflineMutation(storeId, saleEditMutation);
    assert.equal(readOfflineOutbox(storeId).length, 1);

    let capturedKind = '';
    const flushed = await flushOfflineOutbox(storeId, async (m) => {
      capturedKind = m.kind;
    });
    assert.equal(capturedKind, 'sale_update');
    assert.equal(flushed.syncedCount, 1);
    assert.equal(readOfflineOutbox(storeId).length, 0);
  });
});

describe('Printable Barcode & Smart QR Generator', () => {
  it('computes valid EAN-13 check digits and generates 200-prefix internal store barcodes', () => {
    assert.equal(calculateEan13CheckDigit('400638133393'), '1');
    assert.equal(calculateEan13CheckDigit('590123412345'), '7');

    const generated = generateInternalEan13();
    assert.equal(generated.length, 13);
    assert.ok(generated.startsWith('200'));
    assert.equal(calculateEan13CheckDigit(generated.slice(0, 12)), generated[12]);
  });

  it('encodes ISO/IEC 15417 Code 128B with valid quiet zones, module width, and mod-103 checksum', () => {
    const code = 'SB-9042';
    const encoded = encodeCode128B(code);
    assert.equal(encoded.normalizedValue, code);
    // Start B (11) + 7 chars (77) + Checksum (11) + Stop (13) + 2*10 quiet zone = 132 modules
    assert.equal(encoded.totalModules, (code.length + 2) * 11 + 13 + 20);
    // First bar starts right after 10-module left quiet zone
    assert.equal(encoded.bars[0].x, 10);
    // Last bar ends right before 10-module right quiet zone
    const lastBar = encoded.bars[encoded.bars.length - 1];
    assert.equal(lastBar.x + lastBar.width, encoded.totalModules - 10);
  });

  it('builds Smart Medicine QR labels that round-trip cleanly through QR parser', () => {
    const payload = buildSmartMedicineQrPayload({
      brandName: 'Panadol 500mg Loose',
      genericName: 'Paracetamol',
      ean13: '2001234567893',
      retailPrice: 350,
      batchNumber: 'PN-99',
      expiryDate: '11/2028',
      stripsPerBox: 10,
      tabsPerStrip: 10,
    });
    const parsed = parseProductQrPayload(payload);
    assert.equal(parsed.isStructuredQr, true);
    assert.equal(parsed.brandName, 'Panadol 500mg Loose');
    assert.equal(parsed.ean13, '2001234567893');
    assert.equal(parsed.retailPrice, 350);
    assert.equal(parsed.batchNumber, 'PN-99');
    assert.equal(parsed.expiryDate, '11/2028');
  });
});

describe('Multi-Category Intelligence, Pharmacy Cosmetics & Expiry/Margin Guardrails', () => {
  it('provides complete metadata across all 14 business categories', () => {
    assert.equal(ALL_BUSINESS_CATEGORIES.length, 14);
    const gymMeta = getCategoryMeta('Gym');
    assert.equal(gymMeta.shortLabel, 'Gym');
    assert.ok(gymMeta.formOptions.includes('Supplement Jar'));

    const garmentsMeta = getCategoryMeta('Garments');
    assert.equal(garmentsMeta.hasExpiryByDefault, false);
    assert.equal(garmentsMeta.defaultExpiry, 'N/A');
  });

  it('routes Pharmacy items cleanly between Medicines and Cosmetics Session', () => {
    assert.equal(
      resolveProductDepartment(
        { brandName: 'CeraVe Foaming Cleanser', genericName: 'Ceramides + Niacinamide', dosageForm: 'Face Wash / Cleanser' },
        'Pharmacy',
      ),
      'Cosmetics',
    );
    assert.equal(
      resolveProductDepartment(
        { brandName: 'Panadol 500mg', genericName: 'Paracetamol', dosageForm: 'Tablet' },
        'Pharmacy',
      ),
      'Medicines',
    );
    assert.equal(
      resolveProductDepartment(
        { brandName: 'Custom Lotion', genericName: 'Moisturizing', dosageForm: 'Tube', department: 'Cosmetics' },
        'Pharmacy',
      ),
      'Cosmetics',
    );
  });

  it('evaluates expiry dates, low stock, profit margins, below-cost sales, and sequential numbers', () => {
    const refDate = new Date(2026, 11, 10); // 2026-12-10
    assert.ok(parseExpiryDate('12/2027') !== null);
    assert.equal(parseExpiryDate('N/A'), null);
    assert.ok((daysUntilExpiry('11/2026', refDate) ?? 0) < 0);

    assert.equal(
      evaluateProductStatus(
        { expiryDate: '11/2026', boxesOnHand: 5, totalUnitsOnHand: 50, status: 'ok' },
        refDate,
      ),
      'expired',
    );
    assert.equal(
      evaluateProductStatus(
        { expiryDate: '02/2027', boxesOnHand: 5, totalUnitsOnHand: 50, status: 'ok' },
        refDate,
      ),
      'expiring',
    );
    assert.equal(
      evaluateProductStatus(
        { expiryDate: '12/2028', boxesOnHand: 1, totalUnitsOnHand: 10, status: 'ok' },
        refDate,
      ),
      'low',
    );
    assert.equal(
      evaluateProductStatus(
        { expiryDate: 'N/A', boxesOnHand: 6, totalUnitsOnHand: 6, status: 'ok' },
        refDate,
      ),
      'ok',
    );

    assert.equal(computeProfitMarginPct(800, 1000), 20);
    assert.equal(hasCostPrice(0), false);
    assert.equal(hasCostPrice(250), true);
    assert.equal(computeProfitMarginPct(0, 1000), 0);
    assert.equal(isBelowCostPrice(0, 50), false);
    assert.equal(isBelowCostPrice(100, 95), true);
    assert.equal(isBelowCostPrice(100, 120), false);

    assert.equal(
      classifyNotificationCategory({
        title: 'Edited Bill INV-2026-0001',
        badgeLabel: 'Tamper Alert',
        severity: 'error',
      }),
      'tamper',
    );
    assert.equal(
      classifyNotificationCategory({
        title: 'Reorder Panadol',
        badgeLabel: 'Low Stock',
        severity: 'warning',
      }),
      'stock',
    );
    assert.equal(
      classifyNotificationCategory({
        title: 'Expiring Soon: Syrup',
        badgeLabel: '14d Left',
        severity: 'warning',
      }),
      'expiry',
    );
    assert.equal(
      classifyNotificationCategory({
        title: 'Return RET-2026-0001',
        badgeLabel: 'Return Alert',
        severity: 'info',
      }),
      'billing',
    );

    assert.equal(
      nextSequentialNumber('INV-2026', ['INV-2026-0001', 'INV-2026-0005']),
      'INV-2026-0006',
    );
  });

  it('builds automatic expired/low-stock reminders without duplicating existing unresolved titles', () => {
    const refDate = new Date(2026, 11, 10);
    const sampleProducts: Product[] = [
      {
        id: 'p-exp',
        ownerId: 'u1',
        storeId: 's1',
        brandName: 'Old Syrup',
        genericName: 'Salbutamol',
        dosageForm: 'Syrup',
        manufacturer: 'GSK',
        ean13: '8964001000001',
        batchNumber: 'OLD-1',
        expiryDate: '10/2026',
        status: 'ok',
        boxesOnHand: 4,
        stripsPerBox: 1,
        tabsPerStrip: 1,
        totalUnitsOnHand: 4,
        unitLabel: 'Bottles',
        singleUnitName: 'Bottle',
        buyPrice: 100,
        retailPrice: 130,
      },
      {
        id: 'p-low',
        ownerId: 'u1',
        storeId: 's1',
        brandName: 'CeraVe Cleanser',
        genericName: 'Ceramides',
        dosageForm: 'Face Wash / Cleanser',
        department: 'Cosmetics',
        manufacturer: 'CeraVe',
        ean13: '8964001000002',
        batchNumber: 'CV-2',
        expiryDate: '12/2028',
        status: 'low',
        boxesOnHand: 1,
        stripsPerBox: 1,
        tabsPerStrip: 1,
        totalUnitsOnHand: 1,
        unitLabel: 'Pcs',
        singleUnitName: 'Pc',
        buyPrice: 1800,
        retailPrice: 2400,
      },
    ];

    const first = buildAutomaticReminders(sampleProducts, 'u1', 's1', [], refDate);
    assert.equal(first.length, 2);
    assert.equal(first[0].badgeLabel, 'Expired');
    assert.equal(first[1].badgeLabel, 'Low Stock');

    const second = buildAutomaticReminders(sampleProducts, 'u1', 's1', first, refDate);
    assert.equal(second.length, 0);
  });
});

describe('Udhar Customer Directory & Smart Name/Phone Search', () => {
  const sampleUdhar: UdharRecord[] = [
    {
      id: 'u1',
      ownerId: 'o1',
      storeId: 's1',
      udharNumber: 'UDH-2026-0001',
      invoiceNumber: 'INV-2026-0001',
      branch: 'Main',
      cashierName: 'Ali',
      customerName: 'Haji Akram',
      customerPhone: '0300-1112233',
      itemsSummary: 'Panadol (2 Box)',
      totalAmount: 1000,
      paidAmount: 400,
      balanceAmount: 600,
      status: 'partial',
      lastRecoveryMethod: 'Cash',
      notes: '',
      createdAtIso: '2026-12-01T10:00:00.000Z',
      updatedAtIso: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'u2',
      ownerId: 'o1',
      storeId: 's1',
      udharNumber: 'UDH-2026-0002',
      invoiceNumber: 'INV-2026-0002',
      branch: 'Main',
      cashierName: 'Ali',
      customerName: 'Bilal Ahmed',
      customerPhone: '0321-9988776',
      itemsSummary: 'Calpol Syrup',
      totalAmount: 500,
      paidAmount: 500,
      balanceAmount: 0,
      status: 'paid',
      lastRecoveryMethod: 'Cash',
      notes: '',
      createdAtIso: '2026-12-02T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    },
    {
      id: 'u3',
      ownerId: 'o1',
      storeId: 's1',
      udharNumber: 'UDH-2026-0003',
      invoiceNumber: 'INV-2026-0003',
      branch: 'Main',
      cashierName: 'Ali',
      customerName: 'Haji Akram',
      customerPhone: '0300-1112233',
      itemsSummary: 'Augmentin',
      totalAmount: 700,
      paidAmount: 0,
      balanceAmount: 700,
      status: 'pending',
      lastRecoveryMethod: 'Cash',
      notes: '',
      createdAtIso: '2026-12-04T10:00:00.000Z',
      updatedAtIso: '2026-12-04T10:00:00.000Z',
    },
  ];

  it('aggregates customers cleanly and finds them by name or dashless phone digits', () => {
    const dir = buildUdharCustomerDirectory(sampleUdhar);
    assert.equal(dir.length, 2);
    assert.equal(dir[0].name, 'Haji Akram');
    assert.equal(dir[0].pendingBalance, 1300);

    const byName = filterUdharCustomerDirectory(dir, 'akram haji');
    assert.equal(byName.length, 1);
    assert.equal(byName[0].name, 'Haji Akram');

    const byDigits = filterUdharCustomerDirectory(dir, '03219988');
    assert.equal(byDigits.length, 1);
    assert.equal(byDigits[0].name, 'Bilal Ahmed');
  });

  it('auto-expands search across cleared Udhar records when pending tab would hide the customer', () => {
    const pendingRes = filterUdharRecordsSmart(sampleUdhar, {
      query: 'Bilal',
      filter: 'pending',
    });
    assert.equal(pendingRes.expandedFromFilter, true);
    assert.equal(pendingRes.items.length, 1);
    assert.equal(pendingRes.items[0].customerName, 'Bilal Ahmed');
  });

  it('normalizes Pakistani phone numbers for WhatsApp and allocates customer lump-sum partial payments FIFO', () => {
    assert.equal(formatWhatsAppPhone('0300-1234567'), '923001234567');
    assert.equal(formatWhatsAppPhone('+92 321 9988776'), '923219988776');
    assert.equal(formatWhatsAppPhone('00923451112233'), '923451112233');

    const haffanBills: UdharRecord[] = [
      {
        id: 'h1',
        ownerId: 'o1',
        storeId: 's1',
        udharNumber: 'UDH-2026-0010',
        invoiceNumber: 'INV-2026-0010',
        branch: 'Main',
        cashierName: 'Ali',
        customerName: 'Haffan',
        customerPhone: '0300-5556677',
        itemsSummary: 'Medicines Pack 1',
        totalAmount: 3000,
        paidAmount: 0,
        balanceAmount: 3000,
        status: 'pending',
        lastRecoveryMethod: 'None',
        notes: '',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'h2',
        ownerId: 'o1',
        storeId: 's1',
        udharNumber: 'UDH-2026-0011',
        invoiceNumber: 'INV-2026-0011',
        branch: 'Main',
        cashierName: 'Ali',
        customerName: 'Haffan',
        customerPhone: '0300-5556677',
        itemsSummary: 'Medicines Pack 2',
        totalAmount: 12000,
        paidAmount: 0,
        balanceAmount: 12000,
        status: 'pending',
        lastRecoveryMethod: 'None',
        notes: '',
        createdAtIso: '2026-12-05T10:00:00.000Z',
        updatedAtIso: '2026-12-05T10:00:00.000Z',
      },
    ];

    const alloc = allocateCustomerUdharPayment(haffanBills, {
      customerName: 'Haffan',
      customerPhone: '0300-5556677',
      amountReceived: 5000,
      method: 'Digital',
      note: 'Paid via Easypaisa',
      nowIso: '2026-12-11T10:00:00.000Z',
    });

    assert.equal(alloc.totalApplied, 5000);
    assert.equal(alloc.remainingOutstanding, 10000);
    assert.equal(alloc.updatedRecords.length, 2);
    assert.equal(alloc.updatedRecords[0].appliedAmount, 3000);
    assert.equal(alloc.updatedRecords[0].after.id, 'h1');
    assert.equal(alloc.updatedRecords[0].after.paidAmount, 3000);
    assert.equal(alloc.updatedRecords[0].after.balanceAmount, 0);
    assert.equal(alloc.updatedRecords[0].after.status, 'paid');
    assert.equal(alloc.updatedRecords[1].appliedAmount, 2000);
    assert.equal(alloc.updatedRecords[1].after.id, 'h2');
    assert.equal(alloc.updatedRecords[1].after.paidAmount, 2000);
    assert.equal(alloc.updatedRecords[1].after.balanceAmount, 10000);
    assert.equal(alloc.updatedRecords[1].after.status, 'partial');
    assert.equal(alloc.updatedRecords[1].after.lastRecoveryMethod, 'Digital');
    assert.ok(alloc.updatedRecords[1].after.notes.includes('Paid via Easypaisa'));
    assert.ok(alloc.updatedRecords[1].after.notes.length <= 240);
  });
});

describe('One-Upload Excel Pharmacy Migration Engine', () => {
  it('parses messy CSV/TSV with top title banners, auto-detects headers, routes Pharmacy vs Cosmetics, and merges existing SKUs', () => {
    const csvWithBanner = [
      'AL-SHIFA PHARMACY STOCK SHEET',
      'Printed on 11-Dec-2026',
      'Medicine Name,Formula,Form,Company,Barcode,Batch No,Exp Date,Boxes,Strips/Box,Tabs/Strip,TP,MRP',
      '"Panadol 500mg","Paracetamol","Tablet","GSK","8964001012345","PN-501","2028-11-30","10","20","10","Rs. 490","Rs. 600"',
      '"CeraVe Cleanser 236ml","Ceramides","Face Wash / Cleanser","CeraVe","3337875597357","CV-99","Aug-2028","4","1","1","3,800","4,650"',
      ',,,,8964000000000,,,1,1,1,0,0',
    ].join('\n');

    const rows = parseDelimitedText(csvWithBanner);
    const headerIdx = detectHeaderRowIndex(rows);
    assert.equal(headerIdx, 2);

    const headers = rows[headerIdx].map(String);
    assert.equal(detectSheetTargetMode(headers), 'products');

    const mapping = autoMapProductColumns(headers);
    assert.equal(mapping.brandName, 0);
    assert.equal(mapping.genericName, 1);
    assert.equal(mapping.ean13, 4);
    assert.equal(mapping.buyPrice, 10);
    assert.equal(mapping.retailPrice, 11);

    const existingPanadol: Product = {
      id: 'existing-panadol',
      ownerId: 'u1',
      storeId: 's1',
      brandName: 'Panadol 500mg',
      genericName: 'Paracetamol',
      dosageForm: 'Tablet',
      department: 'Medicines',
      manufacturer: 'GSK',
      ean13: '8964001012345',
      batchNumber: 'PN-400',
      expiryDate: '05/2028',
      status: 'ok',
      boxesOnHand: 5,
      stripsPerBox: 20,
      tabsPerStrip: 10,
      totalUnitsOnHand: 1000,
      unitLabel: 'Tabs',
      singleUnitName: 'Tab',
      buyPrice: 480,
      retailPrice: 580,
    };

    const preview = buildProductMigrationPreview({
      rows,
      headerRowIndex: headerIdx,
      mapping,
      existingProducts: [existingPanadol],
      businessCategory: 'Pharmacy',
      mergeDuplicates: true,
    });

    assert.equal(preview.validRows.length, 2);
    assert.equal(preview.updateCount, 1);
    assert.equal(preview.createCount, 1);
    assert.equal(preview.skippedRows.length, 1);

    const panadolUpdate = preview.validRows[0];
    assert.equal(panadolUpdate.action, 'update');
    assert.equal(panadolUpdate.mergedUpdate?.boxesOnHand, 15);
    assert.equal(panadolUpdate.mergedUpdate?.totalUnitsOnHand, 3000);
    assert.equal(panadolUpdate.mergedUpdate?.expiryDate, '11/2028');
    assert.equal(panadolUpdate.mergedUpdate?.retailPrice, 600);

    const ceraveCreate = preview.validRows[1];
    assert.equal(ceraveCreate.action, 'create');
    assert.equal(ceraveCreate.productInput.department, 'Cosmetics');
    assert.equal(ceraveCreate.productInput.expiryDate, '08/2028');
    assert.equal(ceraveCreate.productInput.buyPrice, 3800);
    assert.equal(ceraveCreate.productInput.retailPrice, 4650);
  });

  it('normalizes JS Date objects, Excel serial numbers, and currency strings cleanly', () => {
    assert.equal(normalizeExcelExpiryDate(new Date(Date.UTC(2028, 8, 15))), '09/2028');
    // Excel serial 46750 is in 2028
    assert.match(normalizeExcelExpiryDate(46750), /^\d{2}\/202[78]$/);
    assert.equal(normalizeExcelExpiryDate('N/A'), 'N/A');
    assert.equal(parseNumericCell('PKR 12,450/-'), 12450);
  });

  it('auto-detects and maps Customer Udhar Khata Excel sheets accurately', () => {
    const udharCsv = [
      'Customer Name;Phone;Total Bill;Jama;Baqi;Details',
      'Haffan Ali;03001234567;15000;5000;10000;Monthly Insulin + Skin Care',
      'Zero Account;03000000000;0;0;0;Cleared',
    ].join('\n');

    const rows = parseDelimitedText(udharCsv);
    const headers = rows[0].map(String);
    assert.equal(detectSheetTargetMode(headers), 'udhar');

    const mapping = autoMapUdharColumns(headers);
    const preview = buildUdharMigrationPreview({
      rows,
      headerRowIndex: 0,
      mapping,
    });

    assert.equal(preview.validRows.length, 1);
    assert.equal(preview.skippedRows.length, 1);
    assert.equal(preview.validRows[0].customerName, 'Haffan Ali');
    assert.equal(preview.validRows[0].totalAmount, 15000);
    assert.equal(preview.validRows[0].paidAmount, 5000);
    assert.equal(preview.validRows[0].balanceAmount, 10000);
  });
});



