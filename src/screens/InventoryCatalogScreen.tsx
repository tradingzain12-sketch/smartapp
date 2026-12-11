import { useMemo, useRef, useState } from 'react';
import type { BusinessCategory, Language, Product, ProductStatus } from '../types';
import { t } from '../i18n';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { normalizeDosageForm, parseProductQrPayload } from '../utils/qrParsers';
import { generateInternalEan13 } from '../utils/barcodeGenerator';
import {
  computeProfitMarginPct,
  daysUntilExpiry,
  evaluateProductStatus,
  getCategoryMeta,
  isBelowCostPrice,
  PHARMACY_COSMETIC_FORMS,
  resolveProductDepartment,
} from '../utils/inventoryIntelligence';

interface InventoryCatalogScreenProps {
  lang: Language;
  businessCategory?: BusinessCategory;
  products: Product[];
  initialFilter?: 'all' | 'low' | 'expiring' | 'expired';
  onAddProduct: (
    product: Omit<Product, 'id' | 'ownerId' | 'storeId'>,
    mergeExistingId?: string,
  ) => Promise<'added' | 'restocked'>;
  onAdjustProduct: (
    productId: string,
    updates: Partial<Omit<Product, 'id' | 'ownerId' | 'storeId'>>,
  ) => Promise<void>;
  onDeleteProduct?: (productId: string) => Promise<void>;
  onCreateReorderReminder: (product: Product) => Promise<void>;
  onLoadSampleCatalog: () => Promise<void>;
  onOpenAiCameraModal?: () => void;
  onOpenBarcodeStudio?: (product?: Product | null) => void;
  onOpenExcelMigration?: () => void;
}

type FilterKey = 'all' | 'low' | 'expiring' | 'expired';

export function InventoryCatalogScreen({
  lang,
  businessCategory = 'Pharmacy',
  products,
  initialFilter = 'all',
  onAddProduct,
  onAdjustProduct,
  onDeleteProduct,
  onCreateReorderReminder,
  onLoadSampleCatalog,
  onOpenAiCameraModal,
  onOpenBarcodeStudio,
  onOpenExcelMigration,
}: InventoryCatalogScreenProps) {
  const [activeFilter, setActiveFilter] = useState<FilterKey>(initialFilter);
  const [departmentFilter, setDepartmentFilter] = useState<'all' | 'Medicines' | 'Cosmetics'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [confirmDeleteEdit, setConfirmDeleteEdit] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  // Add Product form state
  const [brandName, setBrandName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablet');
  const [department, setDepartment] = useState<'Medicines' | 'Cosmetics'>('Medicines');
  const [manufacturer, setManufacturer] = useState('');
  const [ean13, setEan13] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('12/2027');
  const [boxesOnHand, setBoxesOnHand] = useState(1);
  const [stripsPerBox, setStripsPerBox] = useState(3);
  const [tabsPerStrip, setTabsPerStrip] = useState(10);
  const [totalStripsInput, setTotalStripsInput] = useState(3);
  const [totalUnitsInput, setTotalUnitsInput] = useState(30);
  const [restockExisting, setRestockExisting] = useState(true);
  const [buyPrice, setBuyPrice] = useState(250);
  const [retailPrice, setRetailPrice] = useState(310);
  const [scanTarget, setScanTarget] = useState<'add_product' | 'search' | null>(null);
  const [barcodeLookupStatus, setBarcodeLookupStatus] = useState<string | null>(null);
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const packPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Adjust Stock form state
  const [adjBoxes, setAdjBoxes] = useState(0);
  const [adjBuy, setAdjBuy] = useState(0);
  const [adjRetail, setAdjRetail] = useState(0);

  const categoryMeta = useMemo(() => getCategoryMeta(businessCategory), [businessCategory]);
  const isPharmacy = businessCategory === 'Pharmacy';

  const matchedExistingProduct = useMemo(() => {
    const cleanEan = ean13.trim().toLowerCase();
    const cleanBrand = brandName.trim().toLowerCase();
    if (!cleanEan && !cleanBrand) return null;
    return (
      products.find(
        (p) =>
          (cleanEan && p.ean13.trim().toLowerCase() === cleanEan) ||
          (cleanBrand && p.brandName.trim().toLowerCase() === cleanBrand),
      ) || null
    );
  }, [products, ean13, brandName]);

  const departmentScopedProducts = useMemo(() => {
    if (!isPharmacy || departmentFilter === 'all') return products;
    return products.filter((p) => resolveProductDepartment(p, businessCategory) === departmentFilter);
  }, [products, isPharmacy, departmentFilter, businessCategory]);

  const pharmacySectionCounts = useMemo(() => {
    if (!isPharmacy) return { medicines: 0, cosmetics: 0 };
    let medicines = 0;
    let cosmetics = 0;
    for (const p of products) {
      if (resolveProductDepartment(p, 'Pharmacy') === 'Cosmetics') cosmetics += 1;
      else medicines += 1;
    }
    return { medicines, cosmetics };
  }, [products, isPharmacy]);

  const metrics = useMemo(() => {
    const activeCount = departmentScopedProducts.filter((p) => evaluateProductStatus(p) !== 'returned').length;
    const lowCount = departmentScopedProducts.filter((p) => evaluateProductStatus(p) === 'low').length;
    const expiringCount = departmentScopedProducts.filter((p) => {
      const s = evaluateProductStatus(p);
      return s === 'expiring' || s === 'expired';
    }).length;
    return {
      activeDisplay: activeCount.toLocaleString(),
      lowDisplay: lowCount.toLocaleString(),
      expiringDisplay: expiringCount.toLocaleString(),
    };
  }, [departmentScopedProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return departmentScopedProducts.filter((p) => {
      const liveStatus = evaluateProductStatus(p);
      const matchesFilter = activeFilter === 'all' || liveStatus === activeFilter || p.status === activeFilter;
      const matchesSearch =
        !q ||
        p.brandName.toLowerCase().includes(q) ||
        p.genericName.toLowerCase().includes(q) ||
        p.manufacturer.toLowerCase().includes(q) ||
        p.ean13.toLowerCase().includes(q) ||
        p.batchNumber.toLowerCase().includes(q);
      return matchesFilter && matchesSearch;
    });
  }, [departmentScopedProducts, activeFilter, searchQuery]);

  const showToast = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(null), 3000);
  };

  const formOptions = useMemo(() => {
    return categoryMeta.formOptions.map((val) => ({
      value: val,
      label: val,
    }));
  }, [categoryMeta]);

  const getUnitLabelsForForm = (form: string): { unitLabel: string; singleUnitName: string } => {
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
      case 'Bottle / Shaker':
      case 'Drinks / Shake':
      case 'Beverage / Bottle':
      case 'Beverage / Shake':
      case 'Bottle / Jar':
        return { unitLabel: 'Bottles', singleUnitName: 'Bottle' };
      case 'Injection':
        return { unitLabel: 'Vials', singleUnitName: 'Vial' };
      case 'Cream':
      case 'Cream / Ointment':
      case 'Cream / Tube':
      case 'Sunblock / Lotion':
        return { unitLabel: 'Tubes', singleUnitName: 'Tube' };
      case 'Membership Pass':
      case 'Gym Membership / Pass':
        return { unitLabel: 'Passes', singleUnitName: 'Pass' };
      case 'Supplement Tub':
      case 'Supplement Jar':
        return { unitLabel: 'Tubs', singleUnitName: 'Tub' };
      case 'Training Package':
      case 'Service Package':
        return { unitLabel: 'Sessions', singleUnitName: 'Session' };
      case 'Meal / Combo':
      case 'Fast Food':
      case 'BBQ / Platter':
      case 'Dessert':
        return { unitLabel: 'Servings', singleUnitName: 'Serving' };
      case 'Electronics Unit':
      case 'Mobile Accessory':
      case 'Appliance':
      case 'Cable / Adapter':
      case 'Battery / Powerbank':
      case 'Spare Part':
        return { unitLabel: 'Units', singleUnitName: 'Unit' };
      default:
        return {
          unitLabel: categoryMeta.unitLabel || 'Pcs',
          singleUnitName: categoryMeta.singleUnitName || 'Pc',
        };
    }
  };

  const syncStockFromBoxes = (nextBoxes: number, nextStripsPerBox = stripsPerBox, nextTabsPerStrip = tabsPerStrip) => {
    const safeBoxes = Math.max(0, Math.round(nextBoxes));
    const safeStripsPerBox = Math.max(1, Math.round(nextStripsPerBox));
    const safeTabsPerStrip = Math.max(1, Math.round(nextTabsPerStrip));
    const calcStrips = safeBoxes * safeStripsPerBox;
    const calcUnits = calcStrips * safeTabsPerStrip;
    setBoxesOnHand(safeBoxes);
    setStripsPerBox(safeStripsPerBox);
    setTabsPerStrip(safeTabsPerStrip);
    setTotalStripsInput(calcStrips);
    setTotalUnitsInput(calcUnits);
  };

  const handleStripsCountChange = (rawStrips: number) => {
    const safeStrips = Math.max(0, Math.round(rawStrips));
    const safeTabsPerStrip = Math.max(1, tabsPerStrip);
    const safeStripsPerBox = Math.max(1, stripsPerBox);
    setTotalStripsInput(safeStrips);
    setTotalUnitsInput(safeStrips * safeTabsPerStrip);
    setBoxesOnHand(Math.floor(safeStrips / safeStripsPerBox));
  };

  const handleTotalUnitsChange = (rawUnits: number) => {
    const safeUnits = Math.max(0, Math.round(rawUnits));
    const safeTabsPerStrip = Math.max(1, tabsPerStrip);
    const safeStripsPerBox = Math.max(1, stripsPerBox);
    setTotalUnitsInput(safeUnits);
    setTotalStripsInput(Math.floor(safeUnits / safeTabsPerStrip));
    setBoxesOnHand(Math.floor(safeUnits / (safeStripsPerBox * safeTabsPerStrip)));
  };

  const openCreateModal = (presetDepartment?: 'Medicines' | 'Cosmetics') => {
    const resolvedDept =
      presetDepartment || (departmentFilter === 'Cosmetics' ? 'Cosmetics' : 'Medicines');
    setEditingProduct(null);
    setConfirmDeleteEdit(false);
    setBrandName('');
    setGenericName('');
    const defaultForm =
      isPharmacy && resolvedDept === 'Cosmetics'
        ? 'Cosmetic Item'
        : categoryMeta.defaultForm || formOptions[0]?.value || 'Tablet';
    setDosageForm(defaultForm);
    setDepartment(resolvedDept);
    setManufacturer('');
    setEan13('');
    setBatchNumber('');
    setExpiryDate(categoryMeta.defaultExpiry || '12/2027');
    setBuyPrice(0);
    setRetailPrice(resolvedDept === 'Cosmetics' ? 1450 : categoryMeta.defaultRetailPrice);
    setBarcodeLookupStatus(null);
    setRestockExisting(true);
    if (isPharmacy && resolvedDept === 'Medicines') {
      syncStockFromBoxes(1, 3, 10);
    } else if (businessCategory === 'Gym') {
      syncStockFromBoxes(10, 1, 1);
    } else {
      syncStockFromBoxes(1, 1, 6);
    }
    setShowAddModal(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setConfirmDeleteEdit(false);
    setBrandName(p.brandName);
    setGenericName(p.genericName);
    setDosageForm(p.dosageForm || categoryMeta.defaultForm);
    setDepartment(resolveProductDepartment(p, businessCategory) === 'Cosmetics' ? 'Cosmetics' : 'Medicines');
    setManufacturer(p.manufacturer);
    setEan13(p.ean13);
    setBatchNumber(p.batchNumber);
    setExpiryDate(p.expiryDate);
    setBuyPrice(p.buyPrice);
    setRetailPrice(p.retailPrice);
    setBarcodeLookupStatus(null);
    setRestockExisting(false);
    const safeStripsPerBox = Math.max(1, p.stripsPerBox);
    const safeTabsPerStrip = Math.max(1, p.tabsPerStrip);
    const totalUnits = Math.max(0, p.totalUnitsOnHand);
    setStripsPerBox(safeStripsPerBox);
    setTabsPerStrip(safeTabsPerStrip);
    setTotalUnitsInput(totalUnits);
    setTotalStripsInput(Math.floor(totalUnits / safeTabsPerStrip));
    setBoxesOnHand(Math.max(0, p.boxesOnHand));
    setShowAddModal(true);
  };

  const handleSaveNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandName.trim()) return;
    const { unitLabel, singleUnitName } = getUnitLabelsForForm(dosageForm);
    const resolvedDept = isPharmacy ? department : businessCategory === 'Cosmetics' ? 'Cosmetics' : undefined;

    if (editingProduct) {
      const safeStripsPerBox = Math.max(1, stripsPerBox);
      const safeTabsPerStrip = Math.max(1, tabsPerStrip);
      const unitsPerBox = safeStripsPerBox * safeTabsPerStrip;
      const totalUnits = Math.max(0, totalUnitsInput);
      const derivedBoxes = Math.max(0, Math.floor(totalUnits / unitsPerBox));
      const cleanExpiry = expiryDate.trim() || editingProduct.expiryDate;
      const nextStatus: ProductStatus =
        editingProduct.status === 'returned'
          ? 'returned'
          : evaluateProductStatus({
              expiryDate: cleanExpiry,
              boxesOnHand: derivedBoxes,
              totalUnitsOnHand: totalUnits,
              status: 'ok',
            });

      await onAdjustProduct(editingProduct.id, {
        brandName: brandName.trim(),
        genericName: genericName.trim() || 'Standard',
        dosageForm: dosageForm.trim() || categoryMeta.defaultForm,
        ...(resolvedDept ? { department: resolvedDept } : {}),
        manufacturer: manufacturer.trim() || 'Brand',
        ean13: ean13.trim() || editingProduct.ean13,
        batchNumber: batchNumber.trim() || editingProduct.batchNumber,
        expiryDate: cleanExpiry,
        status: nextStatus,
        boxesOnHand: derivedBoxes,
        stripsPerBox: safeStripsPerBox,
        tabsPerStrip: safeTabsPerStrip,
        totalUnitsOnHand: totalUnits,
        unitLabel,
        singleUnitName,
        buyPrice: Math.max(0, buyPrice),
        retailPrice: Math.max(0, retailPrice),
      });

      const savedName = brandName.trim();
      setShowAddModal(false);
      setEditingProduct(null);
      setConfirmDeleteEdit(false);
      showToast(`Updated "${savedName}" in inventory`);
      return;
    }

    const isMerging = Boolean(matchedExistingProduct && restockExisting);
    const effectiveStripsPerBox = isMerging && matchedExistingProduct ? matchedExistingProduct.stripsPerBox : Math.max(1, stripsPerBox);
    const effectiveTabsPerStrip = isMerging && matchedExistingProduct ? matchedExistingProduct.tabsPerStrip : Math.max(1, tabsPerStrip);
    const unitsPerBox = Math.max(1, effectiveStripsPerBox * effectiveTabsPerStrip);
    const totalUnits = Math.max(0, totalUnitsInput);
    const derivedBoxes = totalUnits > 0 ? Math.max(boxesOnHand, Math.floor(totalUnits / unitsPerBox)) : 0;
    const cleanExpiry = expiryDate.trim() || categoryMeta.defaultExpiry || 'N/A';
    const status = evaluateProductStatus({
      expiryDate: cleanExpiry,
      boxesOnHand: derivedBoxes,
      totalUnitsOnHand: totalUnits,
      status: 'ok',
    });

    const outcome = await onAddProduct(
      {
        brandName: brandName.trim(),
        genericName: genericName.trim() || (resolvedDept === 'Cosmetics' ? 'Cosmetics' : 'Standard'),
        dosageForm: dosageForm.trim() || categoryMeta.defaultForm,
        ...(resolvedDept ? { department: resolvedDept } : {}),
        manufacturer: manufacturer.trim() || 'Brand',
        ean13: ean13.trim() || `896400${Math.floor(1000000 + Math.random() * 8999999)}`,
        batchNumber: batchNumber.trim() || `BT-${Math.floor(100 + Math.random() * 900)}`,
        expiryDate: cleanExpiry,
        status,
        boxesOnHand: derivedBoxes,
        stripsPerBox: effectiveStripsPerBox,
        tabsPerStrip: effectiveTabsPerStrip,
        totalUnitsOnHand: totalUnits,
        unitLabel,
        singleUnitName,
        buyPrice,
        retailPrice,
      },
      isMerging && matchedExistingProduct ? matchedExistingProduct.id : undefined,
    );

    setShowAddModal(false);
    setBrandName('');
    setGenericName('');
    setManufacturer('');
    setEan13('');
    setBatchNumber('');
    setBarcodeLookupStatus(null);
    setRestockExisting(true);
    syncStockFromBoxes(1, 3, 10);
    showToast(
      outcome === 'restocked'
        ? `Added incoming stock to "${matchedExistingProduct?.brandName || brandName.trim()}"`
        : 'Product added to catalog',
    );
  };

  const applyEnrichedProductFields = (data: {
    brandName?: string;
    genericName?: string;
    dosageForm?: string;
    manufacturer?: string;
    ean13?: string;
    batchNumber?: string;
    expiryDate?: string;
    stripsPerBox?: number;
    tabsPerStrip?: number;
    boxesOnHand?: number;
    buyPrice?: number;
    retailPrice?: number;
  }) => {
    if (data.brandName) setBrandName(data.brandName);
    if (data.genericName) setGenericName(data.genericName);
    const normalizedForm = normalizeDosageForm(data.dosageForm);
    if (normalizedForm) setDosageForm(normalizedForm);
    if (data.manufacturer) setManufacturer(data.manufacturer);
    if (data.ean13) setEan13(data.ean13);
    if (data.batchNumber) setBatchNumber(data.batchNumber);
    if (data.expiryDate) setExpiryDate(data.expiryDate);
    const nextStrips = data.stripsPerBox && data.stripsPerBox > 0 ? Math.round(data.stripsPerBox) : stripsPerBox;
    const nextTabs = data.tabsPerStrip && data.tabsPerStrip > 0 ? Math.round(data.tabsPerStrip) : tabsPerStrip;
    const nextBoxes = data.boxesOnHand && data.boxesOnHand > 0 ? Math.round(data.boxesOnHand) : boxesOnHand;
    if (data.stripsPerBox || data.tabsPerStrip || data.boxesOnHand) {
      syncStockFromBoxes(nextBoxes, nextStrips, nextTabs);
    }
    if (data.retailPrice && data.retailPrice > 0) {
      const rp = Math.round(data.retailPrice);
      setRetailPrice(rp);
    }
    if (data.buyPrice && data.buyPrice > 0) {
      const bp = Math.round(data.buyPrice);
      setBuyPrice(bp);
      if (!data.retailPrice || data.retailPrice <= 0) {
        setRetailPrice(Math.round(bp * 1.2));
      }
    }
  };

  const handleBarcodeScannedForProduct = async (rawScanned: string) => {
    setScanTarget(null);
    const parsed = parseProductQrPayload(rawScanned);
    const resolvedEan =
      parsed.ean13 || (!/^https?:\/\//i.test(rawScanned.trim()) ? rawScanned.trim().slice(0, 64) : '');

    // Apply immediately any structured fields found directly inside the QR / GS1 payload
    applyEnrichedProductFields({
      ...parsed,
      ean13: resolvedEan || undefined,
    });

    // Check existing catalog by EAN-13 (including leading-zero variants) or brand name
    const stripZeros = (v: string) => v.replace(/^0+/, '');
    const existing = products.find(
      (p) =>
        (resolvedEan &&
          (p.ean13.trim().toLowerCase() === resolvedEan.toLowerCase() ||
            stripZeros(p.ean13.trim()) === stripZeros(resolvedEan))) ||
        (parsed.brandName && p.brandName.trim().toLowerCase() === parsed.brandName.toLowerCase()),
    );
    if (existing) {
      setRestockExisting(true);
      applyEnrichedProductFields({
        brandName: parsed.brandName || existing.brandName,
        genericName: parsed.genericName || existing.genericName,
        dosageForm: parsed.dosageForm || existing.dosageForm,
        manufacturer: parsed.manufacturer || existing.manufacturer,
        ean13: resolvedEan || existing.ean13,
        batchNumber: parsed.batchNumber || existing.batchNumber,
        expiryDate: parsed.expiryDate || existing.expiryDate,
        stripsPerBox: existing.stripsPerBox,
        tabsPerStrip: existing.tabsPerStrip,
        boxesOnHand: parsed.boxesOnHand && parsed.boxesOnHand > 0 ? parsed.boxesOnHand : 1,
        buyPrice: parsed.buyPrice || existing.buyPrice,
        retailPrice: parsed.retailPrice || existing.retailPrice,
      });
      setBarcodeLookupStatus(
        `Matched "${existing.brandName}" (${existing.boxesOnHand} Boxes in stock) — enter incoming Boxes/Strips to add stock`,
      );
      return;
    }

    // If structured QR already had brand, generic, and price, we're ready immediately
    if (parsed.brandName && parsed.genericName && (parsed.retailPrice || parsed.buyPrice)) {
      setBarcodeLookupStatus(`QR decoded — all details for "${parsed.brandName}" auto-filled`);
      return;
    }

    setLookingUpBarcode(true);
    setBarcodeLookupStatus(
      parsed.isStructuredQr
        ? 'QR scanned — fetching complete medicine details...'
        : `Code ${resolvedEan || 'QR'} captured — auto-filling details...`,
    );
    try {
      const resp = await fetch('/api/product/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: resolvedEan,
          rawQrText: parsed.raw,
          category: businessCategory,
        }),
      });
      if (resp.ok) {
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
          source?: string;
        };
        if (data.found || data.brandName) {
          applyEnrichedProductFields({
            brandName: parsed.brandName || data.brandName,
            genericName: parsed.genericName || data.genericName,
            dosageForm: parsed.dosageForm || data.dosageForm,
            manufacturer: parsed.manufacturer || data.manufacturer,
            ean13: resolvedEan || data.ean13,
            batchNumber: parsed.batchNumber || data.batchNumber,
            expiryDate: parsed.expiryDate || data.expiryDate,
            stripsPerBox: parsed.stripsPerBox || data.stripsPerBox,
            tabsPerStrip: parsed.tabsPerStrip || data.tabsPerStrip,
            buyPrice: parsed.buyPrice || data.buyPrice,
            retailPrice: parsed.retailPrice || data.retailPrice,
          });
          setBarcodeLookupStatus(
            `Auto-filled full details${data.brandName ? ` for "${data.brandName}"` : ''} (${data.source || 'AI Lookup'})`,
          );
          return;
        }
      }
      setBarcodeLookupStatus(
        resolvedEan
          ? `Code ${resolvedEan} scanned — you can also tap "Scan Pack Photo" or confirm fields below`
          : 'QR captured — confirm medicine details below',
      );
    } catch {
      setBarcodeLookupStatus(
        resolvedEan
          ? `Code ${resolvedEan} scanned — review or enter fields below`
          : 'QR captured — review fields below',
      );
    } finally {
      setLookingUpBarcode(false);
    }
  };

  const handlePackPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLookingUpBarcode(true);
    setBarcodeLookupStatus('Reading medicine pack / label photo with AI...');

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = String(reader.result || '');
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        const resp = await fetch('/api/product/enrich', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64,
            mimeType: file.type || 'image/jpeg',
            category: businessCategory,
          }),
        });
        if (resp.ok) {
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
          if (data.brandName || data.genericName) {
            applyEnrichedProductFields(data);
            setBarcodeLookupStatus(`Pack photo read — auto-filled "${data.brandName || 'medicine'}"`);
            return;
          }
        }
        setBarcodeLookupStatus('Could not read text from pack photo — try closer lighting');
      } catch {
        setBarcodeLookupStatus('Pack photo scan failed — please check details manually');
      } finally {
        setLookingUpBarcode(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const openAdjust = (p: Product) => {
    setAdjustTarget(p);
    setAdjBoxes(p.boxesOnHand);
    setAdjBuy(p.buyPrice);
    setAdjRetail(p.retailPrice);
  };

  const handleSaveAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const unitsPerBox = Math.max(1, adjustTarget.stripsPerBox * adjustTarget.tabsPerStrip);
    const nextTotal = Math.max(0, adjBoxes * unitsPerBox);
    const nextStatus: ProductStatus =
      adjustTarget.status === 'expired'
        ? 'expired'
        : adjBoxes <= 2
          ? 'low'
          : adjustTarget.status === 'expiring'
            ? 'expiring'
            : 'ok';

    await onAdjustProduct(adjustTarget.id, {
      boxesOnHand: adjBoxes,
      totalUnitsOnHand: nextTotal,
      status: nextStatus,
      buyPrice: adjBuy,
      retailPrice: adjRetail,
    });
    setAdjustTarget(null);
    showToast(`Stock updated for ${adjustTarget.brandName}`);
  };

  const renderBadge = (p: Product) => {
    const liveStatus = evaluateProductStatus(p);
    const expDays = daysUntilExpiry(p.expiryDate);
    if (liveStatus === 'returned' || liveStatus === 'expired') {
      return (
        <span
          role="status"
          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-label-sm shrink-0"
        >
          <span>{liveStatus === 'returned' ? 'Returned' : 'Expired'}</span>
        </span>
      );
    }
    if (liveStatus === 'expiring') {
      return (
        <span
          role="status"
          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm shrink-0"
        >
          <span>{expDays !== null ? `Exp ${expDays}d` : `Exp ${p.expiryDate}`}</span>
        </span>
      );
    }
    if (liveStatus === 'low') {
      return (
        <span
          role="status"
          className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm shrink-0"
        >
          <span>Low Stock</span>
        </span>
      );
    }
    return (
      <span
        role="status"
        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-label text-label-sm shrink-0"
      >
        <span>In Stock</span>
      </span>
    );
  };

  return (
    <>
      <main className="flex-1 flex flex-col gap-gutter-md p-page-margin pb-24 md:pb-10">
        {/* Page Title & Primary Actions */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              {t(lang, 'catalogAndStock')}
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t(lang, 'batchLedger')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
            {onOpenExcelMigration && (
              <button
                type="button"
                onClick={onOpenExcelMigration}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded border border-light-primary/60 dark:border-dark-primary/60 bg-light-surface-container-lowest text-light-primary dark:bg-dark-surface-container-lowest dark:text-dark-primary font-label text-label-md hover:bg-light-primary-container/20 transition-colors shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  upload_file
                </span>
                <span>Excel Shift</span>
              </button>
            )}
            {onOpenBarcodeStudio && (
              <button
                type="button"
                onClick={() => onOpenBarcodeStudio(null)}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest text-light-on-surface dark:bg-dark-surface-container-lowest dark:text-dark-on-surface font-label text-label-md hover:bg-light-surface-container-low transition-colors shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  print
                </span>
                <span>Print Barcodes</span>
              </button>
            )}
            {onOpenAiCameraModal && (
              <button
                type="button"
                onClick={onOpenAiCameraModal}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container/30 text-light-primary dark:bg-dark-primary-container/30 dark:text-dark-primary font-label text-label-md hover:opacity-90 transition-opacity shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  photo_camera
                </span>
                <span>{t(lang, 'aiCameraEntry')}</span>
              </button>
            )}
            {isPharmacy && (
              <button
                type="button"
                onClick={() => openCreateModal('Cosmetics')}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded border border-light-secondary dark:border-dark-secondary bg-light-secondary-container/40 text-light-secondary dark:bg-dark-secondary-container/40 dark:text-dark-secondary font-label text-label-md hover:opacity-90 transition-opacity shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  face_retouching_natural
                </span>
                <span>+ Cosmetics Item</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors duration-state-change shrink-0"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                add
              </span>
              <span>{t(lang, 'addProduct')}</span>
            </button>
          </div>
        </div>

        {actionToast && (
          <div
            role="status"
            className="rounded px-gutter-md py-gutter-sm bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
          >
            {actionToast}
          </div>
        )}

        {/* Inventory Health Metrics */}
        <section aria-label="Inventory summary" className="grid grid-cols-3 gap-gutter-sm items-stretch">
          <div className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t(lang, 'activeSkus')}
            </span>
            <span className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              {metrics.activeDisplay}
            </span>
          </div>

          <div className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t(lang, 'lowStock')}
            </span>
            <span className="font-headline text-headline-md text-light-warning dark:text-dark-warning tabular-nums">
              {metrics.lowDisplay}
            </span>
          </div>

          <div className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col justify-between gap-gutter-xs">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t(lang, 'expiring')}
            </span>
            <span className="font-headline text-headline-md text-light-error dark:text-dark-error tabular-nums">
              {metrics.expiringDisplay}
            </span>
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section aria-label="Search and filter catalog" className="flex flex-col gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs w-full">
            <label className="flex-1 flex flex-col gap-gutter-xs">
              <span className="sr-only">Search medicines by brand, generic, barcode, or batch</span>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-lg pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search brand, generic, EAN-13, or batch"
                  className="w-full min-h-11 pl-10 pr-gutter-md rounded bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
              </div>
            </label>
            <button
              type="button"
              onClick={() => setScanTarget('search')}
              aria-label="Scan barcode to search inventory"
              className="min-h-11 px-gutter-sm rounded bg-light-surface-container-lowest text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:border-dark-outline-variant inline-flex items-center gap-1 font-label text-label-sm shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                qr_code_scanner
              </span>
              <span>Scan</span>
            </button>
          </div>

          {/* Pharmacy Section Switcher: All | Medicines | Cosmetics Session */}
          {isPharmacy && (
            <div
              className="flex items-center gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant"
              role="group"
              aria-label="Pharmacy department session"
            >
              {(
                [
                  { id: 'all', label: `All Inventory (${products.length})` },
                  { id: 'Medicines', label: `Medicines (${pharmacySectionCounts.medicines})` },
                  { id: 'Cosmetics', label: `Cosmetics Session (${pharmacySectionCounts.cosmetics})` },
                ] as const
              ).map((sec) => {
                const active = departmentFilter === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setDepartmentFilter(sec.id)}
                    className={`flex-1 min-h-9 px-gutter-sm rounded font-label text-label-sm transition-colors ${
                      active
                        ? sec.id === 'Cosmetics'
                          ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                          : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    {sec.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter Chips */}
          <div
            className="flex items-center gap-gutter-xs overflow-x-auto pb-gutter-xs"
            role="group"
            aria-label="Filter by stock status"
          >
            {(
              [
                { id: 'all', label: `All (${departmentScopedProducts.length})` },
                { id: 'low', label: 'Low Stock' },
                { id: 'expiring', label: 'Expiring' },
                { id: 'expired', label: 'Expired' },
              ] as Array<{ id: FilterKey; label: string }>
            ).map((chip) => {
              const active = activeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setActiveFilter(chip.id)}
                  className={`px-gutter-md py-gutter-xs rounded-full font-label text-label-sm shrink-0 transition-colors duration-state-change ${
                    active
                      ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                      : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Product Catalog List */}
        {filteredProducts.length > 0 ? (
          <section aria-label="Product inventory list" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-sm">
            {filteredProducts.map((p) => {
              const liveStatus = evaluateProductStatus(p);
              const isExpired = liveStatus === 'expired' || liveStatus === 'returned';
              const isLow = liveStatus === 'low';
              const totalTabsPerBox = p.stripsPerBox * p.tabsPerStrip;
              const isSingleBottle = p.unitLabel === 'Bottles';
              const resolvedDept = resolveProductDepartment(p, businessCategory);
              const marginPct = computeProfitMarginPct(p.buyPrice, p.retailPrice);
              const belowCost = isBelowCostPrice(p.buyPrice, p.retailPrice);

              return (
                <article
                  key={p.id}
                  className="rounded bg-light-surface-container-lowest border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <header className="flex items-start justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                          {p.brandName}
                        </h3>
                        {isPharmacy && resolvedDept === 'Cosmetics' && (
                          <span className="px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container font-label text-[11px]">
                            Cosmetics
                          </span>
                        )}
                      </div>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {p.genericName} · {p.dosageForm} · {p.manufacturer}
                      </p>
                    </div>
                    {renderBadge(p)}
                  </header>

                  <div className="grid grid-cols-2 gap-gutter-xs bg-light-surface-container-low dark:bg-dark-surface-container-low rounded p-gutter-sm">
                    <div>
                      <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                        {isExpired ? 'Quarantined' : 'On Hand'}
                      </span>
                      <span
                        className={`font-mono text-mono-md tabular-nums ${
                          isExpired
                            ? 'text-light-error dark:text-dark-error'
                            : isLow
                              ? 'text-light-warning dark:text-dark-warning'
                              : 'text-light-on-surface dark:text-dark-on-surface'
                        }`}
                      >
                        {isExpired
                          ? `${p.boxesOnHand} ${p.unitLabel} (${p.status === 'returned' ? 'Returned' : 'Blocked'})`
                          : `${p.boxesOnHand} Boxes (${p.totalUnitsOnHand} ${p.unitLabel})`}
                      </span>
                    </div>
                    <div>
                      <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                        {p.buyPrice > 0
                          ? `Buy / Retail ${p.retailPrice > 0 ? `(${marginPct >= 0 ? `+${marginPct}%` : `${marginPct}%`})` : ''}`
                          : 'Retail Price (Buy Opt.)'}
                      </span>
                      <span
                        className={`font-mono text-mono-md tabular-nums ${
                          belowCost
                            ? 'text-light-error dark:text-dark-error'
                            : 'text-light-primary dark:text-dark-primary'
                        }`}
                      >
                        {p.buyPrice > 0
                          ? `Rs. ${p.buyPrice.toLocaleString()} / Rs. ${p.retailPrice.toLocaleString()}`
                          : `Rs. ${p.retailPrice.toLocaleString()}`}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-gutter-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="font-mono text-mono-sm tabular-nums">EAN {p.ean13}</span>
                    <span className="font-mono text-mono-sm tabular-nums">
                      {isSingleBottle
                        ? '1 Bottle · 90ml'
                        : `1 Box = ${p.stripsPerBox} Strips · ${totalTabsPerBox} ${p.unitLabel}`}
                    </span>
                  </div>

                  <footer className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${
                        isExpired
                          ? 'text-light-error dark:text-dark-error'
                          : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                      }`}
                    >
                      Batch #{p.batchNumber} · Exp {p.expiryDate}
                    </span>

                    <div className="flex items-center gap-gutter-sm shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline inline-flex items-center gap-0.5"
                      >
                        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                          edit
                        </span>
                        <span>Edit</span>
                      </button>

                      {isExpired ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onAdjustProduct(p.id, {
                              status: 'returned',
                              boxesOnHand: 0,
                              totalUnitsOnHand: 0,
                            });
                            showToast(`Batch #${p.batchNumber} marked for supplier return`);
                          }}
                          className="font-label text-label-sm text-light-error dark:text-dark-error hover:underline"
                        >
                          Return Batch
                        </button>
                      ) : (
                        <>
                          {isLow ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await onCreateReorderReminder(p);
                                showToast(`Reorder alert queued for ${p.brandName}`);
                              }}
                              className="font-label text-label-sm text-light-warning dark:text-dark-warning hover:underline"
                            >
                              Reorder
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openAdjust(p)}
                              className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:underline"
                            >
                              Stock
                            </button>
                          )}
                          {onOpenBarcodeStudio && (
                            <button
                              type="button"
                              onClick={() => onOpenBarcodeStudio(p)}
                              className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline inline-flex items-center gap-0.5"
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                barcode
                              </span>
                              <span>Print Barcode</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </footer>
                </article>
              );
            })}
          </section>
        ) : (
          <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm">
            <span
              className="material-symbols-outlined text-headline-lg text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              inventory_2
            </span>
            <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              {products.length === 0 ? 'Catalog is empty (0 SKUs)' : 'No matching medicines'}
            </p>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {products.length === 0
                ? 'Add your first product or scan a purchase invoice to populate stock.'
                : 'Try another brand name, generic, or barcode, or add a new product.'}
            </p>
            {products.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
                {onOpenExcelMigration && (
                  <button
                    type="button"
                    onClick={onOpenExcelMigration}
                    className="min-h-10 px-gutter-md rounded border border-light-primary dark:border-dark-primary bg-light-primary-container/25 text-light-primary dark:bg-dark-primary-container/25 dark:text-dark-primary font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      upload_file
                    </span>
                    <span>Upload Excel (.xlsx / .csv)</span>
                  </button>
                )}
                {onOpenAiCameraModal && (
                  <button
                    type="button"
                    onClick={onOpenAiCameraModal}
                    className="min-h-10 px-gutter-md rounded border border-light-primary dark:border-dark-primary bg-light-primary-container/30 text-light-primary dark:bg-dark-primary-container/30 dark:text-dark-primary font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      photo_camera
                    </span>
                    <span>{t(lang, 'aiCameraEntry')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="min-h-10 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
                >
                  Add First Product
                </button>
                <button
                  type="button"
                  onClick={onLoadSampleCatalog}
                  className="min-h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm text-light-primary dark:text-dark-primary"
                >
                  Load Sample Catalog
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Add Product Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-gutter-md">
          <form
            onSubmit={handleSaveNewProduct}
            className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                {editingProduct ? `Edit: ${editingProduct.brandName}` : 'Add New Product'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowAddModal(false);
                  setEditingProduct(null);
                  setConfirmDeleteEdit(false);
                }}
                className="w-8 h-8 rounded flex items-center justify-center"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {/* Quick Mobile QR / Barcode & Pack Label Auto-Fill */}
            <input
              ref={packPhotoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePackPhotoUpload}
              className="hidden"
            />
            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                disabled={lookingUpBarcode}
                onClick={() => setScanTarget('add_product')}
                className="min-h-11 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-primary/50 dark:border-dark-primary/50 text-light-primary dark:text-dark-primary font-label text-label-sm flex items-center justify-center gap-gutter-xs hover:bg-light-surface-container transition-colors disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  qr_code_scanner
                </span>
                <span>{lookingUpBarcode ? 'Auto-filling...' : 'Scan QR / Barcode'}</span>
              </button>
              <button
                type="button"
                disabled={lookingUpBarcode}
                onClick={() => {
                  if (onOpenAiCameraModal) {
                    setShowAddModal(false);
                    setEditingProduct(null);
                    onOpenAiCameraModal();
                  } else {
                    packPhotoInputRef.current?.click();
                  }
                }}
                className="min-h-11 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface font-label text-label-sm flex items-center justify-center gap-gutter-xs hover:bg-light-surface-container transition-colors disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  photo_camera
                </span>
                <span>{onOpenAiCameraModal ? 'Multi-Photo AI Entry' : 'Scan Pack Photo'}</span>
              </button>
            </div>

            {barcodeLookupStatus && (
              <div
                role="status"
                className="rounded px-gutter-sm py-gutter-xs bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
              >
                {barcodeLookupStatus}
              </div>
            )}

            {!editingProduct && matchedExistingProduct && (
              <div className="rounded bg-light-primary-container/35 dark:bg-dark-primary-container/30 border border-light-primary/50 dark:border-dark-primary/50 p-gutter-sm flex flex-col gap-gutter-xs">
                <div className="flex items-start justify-between gap-gutter-xs">
                  <div>
                    <p className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                      Already in Stock: {matchedExistingProduct.brandName}
                    </p>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                      Current: {matchedExistingProduct.boxesOnHand} Boxes ({matchedExistingProduct.totalUnitsOnHand} {matchedExistingProduct.unitLabel})
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => setRestockExisting(true)}
                    className={`min-h-9 px-gutter-xs rounded font-label text-label-sm ${
                      restockExisting
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    + Add to Existing Stock
                  </button>
                  <button
                    type="button"
                    onClick={() => setRestockExisting(false)}
                    className={`min-h-9 px-gutter-xs rounded font-label text-label-sm ${
                      !restockExisting
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    Save Separate Batch
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-gutter-sm">
              {isPharmacy && (
                <div className="flex items-center justify-between gap-2 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-2">
                  <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                    Pharmacy Department:
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(['Medicines', 'Cosmetics'] as const).map((dept) => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => {
                          setDepartment(dept);
                          if (dept === 'Cosmetics' && dosageForm === 'Tablet') {
                            setDosageForm('Cosmetic Item');
                            syncStockFromBoxes(boxesOnHand, 1, 6);
                          } else if (dept === 'Medicines' && (PHARMACY_COSMETIC_FORMS as readonly string[]).includes(dosageForm)) {
                            setDosageForm('Tablet');
                            syncStockFromBoxes(boxesOnHand, 3, 10);
                          }
                        }}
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

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">
                  {businessCategory === 'Gym'
                    ? 'Plan / Product Name *'
                    : businessCategory === 'Cosmetics' || (isPharmacy && department === 'Cosmetics')
                      ? 'Cosmetic / Beauty Product Name *'
                      : 'Product / Brand Name *'}
                </span>
                <input
                  required
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder={`e.g., ${categoryMeta.sampleItemPlaceholder}`}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                />
              </label>

              <div className="grid grid-cols-2 gap-gutter-sm">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">
                    {isPharmacy && department === 'Medicines' ? 'Generic Name' : 'Category / Details'}
                  </span>
                  <input
                    type="text"
                    value={genericName}
                    onChange={(e) => setGenericName(e.target.value)}
                    placeholder={
                      isPharmacy && department === 'Medicines'
                        ? 'Metformin / Cefixime'
                        : 'Category / Variant'
                    }
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                  />
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">
                    {businessCategory === 'Gym' ? 'Brand / Coach' : isPharmacy ? 'Manufacturer / Brand' : 'Brand'}
                  </span>
                  <input
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder={
                      isPharmacy && department === 'Cosmetics'
                        ? 'CeraVe / Loreal / Garnier'
                        : isPharmacy
                          ? 'Getz / GSK'
                          : 'Brand / Supplier'
                    }
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-gutter-sm">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Form</span>
                  <select
                    value={dosageForm}
                    onChange={(e) => {
                      const nextForm = e.target.value;
                      setDosageForm(nextForm);
                      if (isPharmacy && (PHARMACY_COSMETIC_FORMS as readonly string[]).includes(nextForm)) {
                        setDepartment('Cosmetics');
                      }
                      if (
                        nextForm !== 'Tablet' &&
                        nextForm !== 'Capsule'
                      ) {
                        syncStockFromBoxes(boxesOnHand, 1, 1);
                      }
                    }}
                    className="min-h-10 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                  >
                    {formOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                    {!formOptions.some((o) => o.value === dosageForm) && (
                      <option value={dosageForm}>{dosageForm}</option>
                    )}
                  </select>
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Batch #</span>
                  <input
                    type="text"
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="CF-301"
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Expiry</span>
                  <input
                    type="text"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    placeholder="12/2027"
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">EAN-13 / QR Barcode</span>
                <div className="flex flex-wrap items-center gap-gutter-xs">
                  <input
                    type="text"
                    value={ean13}
                    onChange={(e) => setEan13(e.target.value)}
                    placeholder="89640010... or tap Generate / Scan"
                    className="flex-1 min-w-[140px] min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const code = generateInternalEan13();
                      setEan13(code);
                      setBarcodeLookupStatus(`Generated printable internal EAN-13: ${code}`);
                    }}
                    className="min-h-10 px-gutter-sm rounded border border-light-primary/60 dark:border-dark-primary/60 bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-primary dark:text-dark-primary font-label text-label-sm shrink-0"
                  >
                    Generate
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanTarget('add_product')}
                    aria-label="Scan barcode with camera"
                    className="min-h-10 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-primary dark:text-dark-primary inline-flex items-center gap-1 font-label text-label-sm shrink-0"
                  >
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      photo_camera
                    </span>
                    <span>Scan</span>
                  </button>
                </div>
              </label>

              {/* Pack Ratio Setup */}
              <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                    Pack Formula &amp; Auto-Calculated Stock
                  </span>
                  <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                    1 Box = {stripsPerBox}×{tabsPerStrip}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-gutter-sm">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">Strips / Box</span>
                    <input
                      type="number"
                      min={1}
                      disabled={Boolean(!editingProduct && matchedExistingProduct && restockExisting)}
                      value={!editingProduct && matchedExistingProduct && restockExisting ? matchedExistingProduct.stripsPerBox : stripsPerBox}
                      onChange={(e) => syncStockFromBoxes(boxesOnHand, Number(e.target.value), tabsPerStrip)}
                      className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums disabled:opacity-60"
                    />
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm">
                      {getUnitLabelsForForm(dosageForm).unitLabel} / Strip
                    </span>
                    <input
                      type="number"
                      min={1}
                      disabled={Boolean(!editingProduct && matchedExistingProduct && restockExisting)}
                      value={!editingProduct && matchedExistingProduct && restockExisting ? matchedExistingProduct.tabsPerStrip : tabsPerStrip}
                      onChange={(e) => syncStockFromBoxes(boxesOnHand, stripsPerBox, Number(e.target.value))}
                      className="min-h-9 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums disabled:opacity-60"
                    />
                  </label>
                </div>

                {/* 3 Separate Boxes: Boxes | Total Strips (Auto) | Total Tablets (Auto) */}
                <div className="grid grid-cols-3 gap-gutter-xs">
                  <label className="flex flex-col gap-1 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-primary/40 dark:border-dark-primary/40 p-gutter-xs">
                    <span className="font-label text-label-sm text-light-primary dark:text-dark-primary">
                      Boxes
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={boxesOnHand}
                      onChange={(e) => syncStockFromBoxes(Number(e.target.value))}
                      className="w-full min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                    />
                  </label>

                  <label className="flex flex-col gap-1 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Strips (Auto)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={totalStripsInput}
                      onChange={(e) => handleStripsCountChange(Number(e.target.value))}
                      className="w-full min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                    />
                  </label>

                  <label className="flex flex-col gap-1 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {getUnitLabelsForForm(dosageForm).unitLabel} (Auto)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={totalUnitsInput}
                      onChange={(e) => handleTotalUnitsChange(Number(e.target.value))}
                      className="w-full min-h-9 px-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                    />
                  </label>
                </div>

                <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                  Retail Rate: Box Rs. {retailPrice} · Strip Rs.{' '}
                  {Math.round((retailPrice / Math.max(1, stripsPerBox)) * 100) / 100} ·{' '}
                  {getUnitLabelsForForm(dosageForm).singleUnitName} Rs.{' '}
                  {Math.round((retailPrice / Math.max(1, stripsPerBox * tabsPerStrip)) * 100) / 100}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-gutter-sm">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Buy Price / Box (Optional)</span>
                  <input
                    type="number"
                    min={0}
                    value={buyPrice || ''}
                    onChange={(e) => setBuyPrice(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="Optional"
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm">Retail Price / Box (Rs.)</span>
                  <input
                    type="number"
                    min={0}
                    value={retailPrice}
                    onChange={(e) => setRetailPrice(Number(e.target.value))}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm tabular-nums"
                  />
                </label>
              </div>
              {retailPrice > 0 && (
                <p
                  className={`font-mono text-mono-sm ${
                    isBelowCostPrice(buyPrice, retailPrice)
                      ? 'text-light-error dark:text-dark-error'
                      : buyPrice > 0
                        ? 'text-light-success dark:text-dark-success'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                  }`}
                >
                  {buyPrice <= 0
                    ? `Retail Rate: Rs. ${retailPrice.toLocaleString()} / Box · Purchase cost skipped (optional)`
                    : isBelowCostPrice(buyPrice, retailPrice)
                      ? `Warning: Retail Rs. ${retailPrice} is below Buy Cost Rs. ${buyPrice} (${computeProfitMarginPct(buyPrice, retailPrice)}% margin)`
                      : `Estimated Profit Margin: +${computeProfitMarginPct(buyPrice, retailPrice)}% (Rs. ${(retailPrice - buyPrice).toLocaleString()} / Box)`}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm pt-gutter-xs">
              <button
                type="button"
                onClick={() => {
                  setShowAddModal(false);
                  setEditingProduct(null);
                  setConfirmDeleteEdit(false);
                }}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                {editingProduct
                  ? 'Save Changes'
                  : matchedExistingProduct && restockExisting
                    ? 'Add Stock Now'
                    : 'Save Product'}
              </button>
            </div>

            {editingProduct && onDeleteProduct && (
              <div className="pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Wrong or duplicate entry?
                </span>
                {confirmDeleteEdit ? (
                  <div className="flex items-center gap-gutter-xs">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteEdit(false)}
                      className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const targetId = editingProduct.id;
                        const targetName = editingProduct.brandName;
                        await onDeleteProduct(targetId);
                        setShowAddModal(false);
                        setEditingProduct(null);
                        setConfirmDeleteEdit(false);
                        showToast(`Deleted "${targetName}" from inventory`);
                      }}
                      className="min-h-9 px-gutter-sm rounded bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error font-label text-label-sm"
                    >
                      Confirm Delete
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteEdit(true)}
                    className="min-h-9 px-gutter-sm rounded border border-light-error/50 text-light-error dark:border-dark-error/50 dark:text-dark-error font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      delete
                    </span>
                    <span>Delete Product</span>
                  </button>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* Adjust Stock Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleSaveAdjust}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Adjust {adjustTarget.brandName}
            </h3>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Boxes On Hand</span>
              <input
                type="number"
                min={0}
                value={adjBoxes}
                onChange={(e) => setAdjBoxes(Number(e.target.value))}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Buy (Optional)</span>
                <input
                  type="number"
                  min={0}
                  value={adjBuy || ''}
                  onChange={(e) => setAdjBuy(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="Optional"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Retail (Rs.)</span>
                <input
                  type="number"
                  min={0}
                  value={adjRetail}
                  onChange={(e) => setAdjRetail(Number(e.target.value))}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Save Update
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mobile Camera QR & Barcode Scanner */}
      {scanTarget && (
        <BarcodeScannerModal
          title={scanTarget === 'add_product' ? 'Scan Product QR or Barcode' : 'Find Product by QR / Barcode'}
          subtitle="Reads QR codes, GS1 pharma codes, EAN-13 & UPC automatically"
          onDetected={(code) => {
            if (scanTarget === 'add_product') {
              handleBarcodeScannedForProduct(code);
            } else {
              const parsed = parseProductQrPayload(code);
              setSearchQuery(parsed.ean13 || parsed.brandName || code);
              setScanTarget(null);
            }
          }}
          onClose={() => setScanTarget(null)}
        />
      )}
    </>
  );
}
