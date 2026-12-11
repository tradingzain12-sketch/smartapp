import type {
  BusinessCategory,
  NotificationCategory,
  Product,
  ProductStatus,
  ReminderItem,
} from '../types';

export interface BusinessCategoryMeta {
  id: BusinessCategory;
  label: string;
  shortLabel: string;
  sampleStoreName: string;
  sampleItemPlaceholder: string;
  defaultForm: string;
  defaultExpiry: string;
  defaultBuyPrice: number;
  defaultRetailPrice: number;
  unitLabel: string;
  singleUnitName: string;
  hasExpiryByDefault: boolean;
  formOptions: string[];
}

export const PHARMACY_COSMETIC_FORMS = [
  'Cosmetic Item',
  'Serum / Bottle',
  'Cream / Tube',
  'Perfume / Mist',
  'Face Wash / Cleanser',
  'Sunblock / Lotion',
] as const;

export const ALL_BUSINESS_CATEGORIES: BusinessCategoryMeta[] = [
  {
    id: 'Pharmacy',
    label: 'Pharmacy + Cosmetics',
    shortLabel: 'Pharmacy',
    sampleStoreName: 'Al-Shifa Pharmacy & Cosmetics',
    sampleItemPlaceholder: 'Panadol 500mg / CeraVe Cleanser',
    defaultForm: 'Tablet',
    defaultExpiry: '12/2027',
    defaultBuyPrice: 280,
    defaultRetailPrice: 350,
    unitLabel: 'Tabs',
    singleUnitName: 'Tab',
    hasExpiryByDefault: true,
    formOptions: [
      'Tablet',
      'Capsule',
      'Syrup',
      'Injection',
      'Cream / Ointment',
      'Drops',
      'Sachet',
      'Inhaler',
      ...PHARMACY_COSMETIC_FORMS,
      'Medical Device',
    ],
  },
  {
    id: 'Cosmetics',
    label: 'Cosmetics & Beauty',
    shortLabel: 'Cosmetics',
    sampleStoreName: 'Glow Studio Cosmetics',
    sampleItemPlaceholder: 'Vitamin C Serum 30ml / Matte Lipstick',
    defaultForm: 'Cosmetic Item',
    defaultExpiry: '10/2028',
    defaultBuyPrice: 950,
    defaultRetailPrice: 1450,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: true,
    formOptions: [
      'Cosmetic Item',
      'Serum / Bottle',
      'Cream / Tube',
      'Perfume / Mist',
      'Face Wash / Cleanser',
      'Sunblock / Lotion',
      'Makeup Kit / Palette',
      'Hair Care',
    ],
  },
  {
    id: 'Gym',
    label: 'Gym & Supplements',
    shortLabel: 'Gym',
    sampleStoreName: 'IronCore Fitness & Nutrition',
    sampleItemPlaceholder: 'Whey Protein 2kg / Creatine',
    defaultForm: 'Supplement Jar',
    defaultExpiry: '08/2028',
    defaultBuyPrice: 6500,
    defaultRetailPrice: 8200,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: true,
    formOptions: [
      'Supplement Jar',
      'Protein Pack / Sachet',
      'Energy Drink',
      'Gym Membership / Pass',
      'Fitness Gear / Belt',
      'Bottle / Shaker',
    ],
  },
  {
    id: 'Grocery',
    label: 'Grocery & Mart',
    shortLabel: 'Grocery',
    sampleStoreName: 'FreshMart Superstore',
    sampleItemPlaceholder: 'Tapal Danedar 900g / Cooking Oil',
    defaultForm: 'Grocery Pack',
    defaultExpiry: '06/2027',
    defaultBuyPrice: 420,
    defaultRetailPrice: 520,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: true,
    formOptions: ['Grocery Pack', 'Beverage / Bottle', 'Dairy / Bakery', 'Grain / Bag', 'Spice / Box'],
  },
  {
    id: 'Garments',
    label: 'Garments & Fashion',
    shortLabel: 'Garments',
    sampleStoreName: 'Urban Thread Apparel',
    sampleItemPlaceholder: 'Cotton Polo Shirt / Denim Jeans',
    defaultForm: 'Apparel Item',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 1200,
    defaultRetailPrice: 1850,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: false,
    formOptions: ['Apparel Item', 'Shirt / Kurta', 'Trouser / Jeans', 'Footwear Pair', 'Fabric / Suit'],
  },
  {
    id: 'Electronics',
    label: 'Electronics & Mobile',
    shortLabel: 'Electronics',
    sampleStoreName: 'TechPulse Electronics',
    sampleItemPlaceholder: 'Fast Charger 33W / Earbuds',
    defaultForm: 'Electronics Unit',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 1500,
    defaultRetailPrice: 2200,
    unitLabel: 'Units',
    singleUnitName: 'Unit',
    hasExpiryByDefault: false,
    formOptions: ['Electronics Unit', 'Mobile Accessory', 'Appliance', 'Cable / Adapter', 'Battery / Powerbank'],
  },
  {
    id: 'Bakery',
    label: 'Bakery & Sweets',
    shortLabel: 'Bakery',
    sampleStoreName: 'Royal Oven Bakery',
    sampleItemPlaceholder: 'Fudge Cake / Croissant Box',
    defaultForm: 'Bakery Box',
    defaultExpiry: '12/2026',
    defaultBuyPrice: 600,
    defaultRetailPrice: 900,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: true,
    formOptions: ['Bakery Box', 'Cake / Pastry', 'Biscuits / Rusk', 'Sweets / Mithai', 'Cold Beverage'],
  },
  {
    id: 'Restaurant',
    label: 'Cafe & Fast Food',
    shortLabel: 'Cafe/Food',
    sampleStoreName: 'Spice & Grill Cafe',
    sampleItemPlaceholder: 'Zinger Burger Meal / Cold Coffee',
    defaultForm: 'Meal / Combo',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 380,
    defaultRetailPrice: 650,
    unitLabel: 'Servings',
    singleUnitName: 'Serving',
    hasExpiryByDefault: false,
    formOptions: ['Meal / Combo', 'Fast Food', 'Beverage / Shake', 'BBQ / Platter', 'Dessert'],
  },
  {
    id: 'Hardware',
    label: 'Hardware & Sanitary',
    shortLabel: 'Hardware',
    sampleStoreName: 'Master Tools & Sanitary',
    sampleItemPlaceholder: 'LED Bulb 12W / Paint Gallon',
    defaultForm: 'Hardware Item',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 450,
    defaultRetailPrice: 650,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: false,
    formOptions: ['Hardware Item', 'Electrical', 'Plumbing / Pipe', 'Paint & Coating', 'Power Tool'],
  },
  {
    id: 'Stationery',
    label: 'Books & Stationery',
    shortLabel: 'Books',
    sampleStoreName: 'Scholar Book & Stationery',
    sampleItemPlaceholder: 'Register A4 200p / Gel Pen Box',
    defaultForm: 'Stationery Pack',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 220,
    defaultRetailPrice: 320,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: false,
    formOptions: ['Stationery Pack', 'Notebook / Book', 'Pen / Marker', 'Art Supply', 'Office Paper'],
  },
  {
    id: 'AutoParts',
    label: 'Auto Parts & Oil',
    shortLabel: 'Auto Parts',
    sampleStoreName: 'Highway Auto Parts & Lubes',
    sampleItemPlaceholder: 'Engine Oil 10W-40 / Brake Pad',
    defaultForm: 'Spare Part',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 1800,
    defaultRetailPrice: 2450,
    unitLabel: 'Units',
    singleUnitName: 'Unit',
    hasExpiryByDefault: false,
    formOptions: ['Spare Part', 'Lubricant / Oil', 'Filter / Plug', 'Battery / Tyre', 'Bike Part'],
  },
  {
    id: 'Salon',
    label: 'Salon & Spa',
    shortLabel: 'Salon',
    sampleStoreName: 'Velvet Touch Salon & Spa',
    sampleItemPlaceholder: 'Keratin Mask 500ml / Haircut Package',
    defaultForm: 'Salon Product',
    defaultExpiry: '09/2028',
    defaultBuyPrice: 1200,
    defaultRetailPrice: 1950,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: true,
    formOptions: ['Salon Product', 'Service Package', 'Hair Serum / Dye', 'Facial Kit', 'Grooming Tool'],
  },
  {
    id: 'PetShop',
    label: 'Pet Shop & Vet',
    shortLabel: 'Pet Shop',
    sampleStoreName: 'Happy Paws Pet & Vet Mart',
    sampleItemPlaceholder: 'Cat Food 1.5kg / Vet Shampoo',
    defaultForm: 'Pet Supply',
    defaultExpiry: '05/2028',
    defaultBuyPrice: 1400,
    defaultRetailPrice: 1950,
    unitLabel: 'Packs',
    singleUnitName: 'Pack',
    hasExpiryByDefault: true,
    formOptions: ['Pet Supply', 'Dry Food Bag', 'Wet Food Can', 'Pet Medicine', 'Accessory / Litter'],
  },
  {
    id: 'Retail',
    label: 'General Retail Store',
    shortLabel: 'Retail',
    sampleStoreName: 'Prime General Store',
    sampleItemPlaceholder: 'Gift Box / Household Item',
    defaultForm: 'Retail Unit',
    defaultExpiry: 'N/A',
    defaultBuyPrice: 300,
    defaultRetailPrice: 450,
    unitLabel: 'Pcs',
    singleUnitName: 'Pc',
    hasExpiryByDefault: false,
    formOptions: ['Retail Unit', 'Pack / Box', 'Gift / Accessory', 'Cosmetic Item', 'Household'],
  },
];

export function getCategoryMeta(category: BusinessCategory): BusinessCategoryMeta {
  return ALL_BUSINESS_CATEGORIES.find((c) => c.id === category) || ALL_BUSINESS_CATEGORIES[0];
}

const COSMETIC_KEYWORDS = [
  'cosmetic',
  'serum',
  'sunblock',
  'sunscreen',
  'cleanser',
  'facewash',
  'face wash',
  'lotion',
  'moisturizer',
  'lipstick',
  'mascara',
  'foundation',
  'perfume',
  'mist',
  'shampoo',
  'conditioner',
  'cerave',
  'loreal',
  'garnier',
  'nivea',
  'dove',
  'skin care',
  'skincare',
  'beauty',
  'whitening',
  'toner',
];

export function resolveProductDepartment(
  product: Pick<Product, 'department' | 'dosageForm' | 'brandName' | 'genericName'>,
  storeCategory: BusinessCategory,
): 'Medicines' | 'Cosmetics' | 'General' {
  if (storeCategory === 'Cosmetics') return 'Cosmetics';
  if (storeCategory !== 'Pharmacy') {
    return product.department === 'Cosmetics' ? 'Cosmetics' : 'General';
  }
  const explicit = (product.department || '').trim().toLowerCase();
  if (explicit === 'cosmetics') return 'Cosmetics';
  if (explicit === 'medicines') return 'Medicines';

  const form = (product.dosageForm || '').toLowerCase();
  if (
    form.includes('cosmetic') ||
    form.includes('serum') ||
    form.includes('perfume') ||
    form.includes('face wash') ||
    form.includes('sunblock') ||
    form.includes('hair care') ||
    form.includes('makeup')
  ) {
    return 'Cosmetics';
  }
  const text = `${product.brandName} ${product.genericName}`.toLowerCase();
  if (COSMETIC_KEYWORDS.some((kw) => text.includes(kw))) {
    return 'Cosmetics';
  }
  return 'Medicines';
}

export function parseExpiryDate(expiryStr: string): Date | null {
  const cleaned = (expiryStr || '').trim();
  if (!cleaned || cleaned === 'N/A' || cleaned.toUpperCase().includes('VERIFY')) {
    return null;
  }

  // MM/YYYY or M/YYYY or MM-YYYY
  const mmYyyy = cleaned.match(/^(\d{1,2})[/-](\d{4})$/);
  if (mmYyyy) {
    const month = Number(mmYyyy[1]);
    const year = Number(mmYyyy[2]);
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100) {
      return new Date(year, month, 0, 23, 59, 59, 999);
    }
  }

  // MM/YY or MM-YY
  const mmYy = cleaned.match(/^(\d{1,2})[/-](\d{2})$/);
  if (mmYy) {
    const month = Number(mmYy[1]);
    const year = 2000 + Number(mmYy[2]);
    if (month >= 1 && month <= 12) {
      return new Date(year, month, 0, 23, 59, 59, 999);
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const isoDay = cleaned.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (isoDay) {
    const year = Number(isoDay[1]);
    const month = Number(isoDay[2]);
    const day = Number(isoDay[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(year, month - 1, day, 23, 59, 59, 999);
    }
  }

  // YYYY-MM
  const isoMonth = cleaned.match(/^(\d{4})[/-](\d{1,2})$/);
  if (isoMonth) {
    const year = Number(isoMonth[1]);
    const month = Number(isoMonth[2]);
    if (month >= 1 && month <= 12) {
      return new Date(year, month, 0, 23, 59, 59, 999);
    }
  }

  // GS1 YYMMDD (e.g. 270831)
  if (/^\d{6}$/.test(cleaned)) {
    const year = 2000 + Number(cleaned.slice(0, 2));
    const month = Number(cleaned.slice(2, 4));
    const day = Number(cleaned.slice(4, 6)) || 28;
    if (month >= 1 && month <= 12) {
      return new Date(year, month - 1, Math.min(day, 31), 23, 59, 59, 999);
    }
  }

  return null;
}

export function daysUntilExpiry(expiryStr: string, now: Date = new Date()): number | null {
  const expDate = parseExpiryDate(expiryStr);
  if (!expDate) return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((expDate.getTime() - startOfToday) / (1000 * 60 * 60 * 24));
}

export function evaluateProductStatus(
  product: Pick<Product, 'expiryDate' | 'boxesOnHand' | 'totalUnitsOnHand' | 'status'>,
  now: Date = new Date(),
): ProductStatus {
  if (product.status === 'returned') {
    return 'returned';
  }
  const days = daysUntilExpiry(product.expiryDate, now);
  if (days !== null) {
    if (days < 0) return 'expired';
    if (days <= 90) return 'expiring';
  }
  if (product.boxesOnHand <= 2 || product.totalUnitsOnHand <= 0) {
    return 'low';
  }
  return 'ok';
}

export function hasCostPrice(buyPrice: number | undefined | null): boolean {
  return typeof buyPrice === 'number' && Number.isFinite(buyPrice) && buyPrice > 0;
}

export function computeProfitMarginPct(buyPrice: number, retailPrice: number): number {
  if (!hasCostPrice(buyPrice) || retailPrice <= 0) return 0;
  return Math.round(((retailPrice - buyPrice) / retailPrice) * 1000) / 10;
}

export function isBelowCostPrice(buyPrice: number, effectiveSellingPrice: number): boolean {
  return buyPrice > 0 && effectiveSellingPrice > 0 && effectiveSellingPrice + 0.01 < buyPrice;
}

export function classifyNotificationCategory(rem: Pick<ReminderItem, 'badgeLabel' | 'title' | 'severity'>): NotificationCategory {
  const badge = (rem.badgeLabel || '').toLowerCase();
  const title = (rem.title || '').toLowerCase();
  if (
    badge.includes('tamper') ||
    badge.includes('deleted') ||
    badge.includes('high discount') ||
    badge.includes('below cost') ||
    badge.includes('pin override') ||
    title.includes('tamper') ||
    title.includes('edited bill') ||
    title.includes('deleted sku') ||
    title.includes('sharp stock') ||
    title.includes('price drop') ||
    title.includes('below cost') ||
    title.includes('override')
  ) {
    return 'tamper';
  }
  if (badge.includes('expired') || badge.includes('expiring') || /\d+\s*d\s*left/i.test(badge)) {
    return 'expiry';
  }
  if (badge.includes('stock') || badge.includes('reorder')) {
    return 'stock';
  }
  return 'billing';
}

export function nextSequentialNumber(prefix: string, existingNumbers: string[]): string {
  let maxSeq = 0;
  for (const num of existingNumbers) {
    const match = String(num || '').match(/(\d+)$/);
    if (match) {
      const val = Number(match[1]);
      if (Number.isFinite(val) && val > maxSeq) {
        maxSeq = val;
      }
    }
  }
  return `${prefix}-${String(maxSeq + 1).padStart(4, '0')}`;
}

export function buildAutomaticReminders(
  products: Product[],
  ownerId: string,
  storeId: string,
  existingReminders: ReminderItem[],
  now: Date = new Date(),
): ReminderItem[] {
  const existingTitles = new Set(existingReminders.map((r) => r.title.toLowerCase()));
  const generated: ReminderItem[] = [];

  for (const p of products) {
    const evaluated = evaluateProductStatus(p, now);
    const days = daysUntilExpiry(p.expiryDate, now);

    if (evaluated === 'expired') {
      const title = `Expired: ${p.brandName} (${p.batchNumber})`;
      if (!existingTitles.has(title.toLowerCase())) {
        existingTitles.add(title.toLowerCase());
        generated.push({
          id: `auto-exp-${p.id}`,
          ownerId,
          storeId,
          title: title.slice(0, 120),
          description: `Batch ${p.batchNumber} expired on ${p.expiryDate}. Remove from active shelf immediately.`.slice(0, 240),
          badgeLabel: 'Expired',
          severity: 'error',
          resolved: false,
        });
      }
    } else if (evaluated === 'expiring' && days !== null && days <= 60) {
      const title = `Expiring Soon: ${p.brandName}`;
      if (!existingTitles.has(title.toLowerCase())) {
        existingTitles.add(title.toLowerCase());
        generated.push({
          id: `auto-soon-${p.id}`,
          ownerId,
          storeId,
          title: title.slice(0, 120),
          description: `Batch ${p.batchNumber} expires in ${days} day${days === 1 ? '' : 's'} (${p.expiryDate}). Prioritize clearance.`.slice(0, 240),
          badgeLabel: `${days}d Left`,
          severity: 'warning',
          resolved: false,
        });
      }
    } else if (p.boxesOnHand <= 1 || p.totalUnitsOnHand <= 0) {
      const title = `Reorder Low Stock: ${p.brandName}`;
      if (!existingTitles.has(title.toLowerCase())) {
        existingTitles.add(title.toLowerCase());
        generated.push({
          id: `auto-low-${p.id}`,
          ownerId,
          storeId,
          title: title.slice(0, 120),
          description: `Only ${p.boxesOnHand} box (${p.totalUnitsOnHand} ${p.unitLabel}) remaining in stock.`.slice(0, 240),
          badgeLabel: p.boxesOnHand === 0 ? 'Out of Stock' : 'Low Stock',
          severity: p.boxesOnHand === 0 ? 'error' : 'warning',
          resolved: false,
        });
      }
    }
  }

  return generated.slice(0, 12);
}
