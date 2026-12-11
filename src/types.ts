export type BusinessCategory =
  | 'Pharmacy'
  | 'Cosmetics'
  | 'Gym'
  | 'Grocery'
  | 'Garments'
  | 'Electronics'
  | 'Bakery'
  | 'Restaurant'
  | 'Hardware'
  | 'Stationery'
  | 'AutoParts'
  | 'Salon'
  | 'PetShop'
  | 'Retail';

export type UserRole = 'Cashier' | 'Manager' | 'Owner';
export type TeamRole = 'Owner' | 'Manager' | 'Cashier' | 'Inventory';

export type ProductStatus = 'ok' | 'low' | 'expiring' | 'expired' | 'returned';

export type PaymentMethod = 'Cash' | 'Card' | 'Digital' | 'Udhar';

export type UdharStatus = 'pending' | 'partial' | 'paid';

export type SaleUnitType = 'Box' | 'Strip' | 'Single';

export type NavTab = 'pos' | 'inventory' | 'invoices' | 'more';
export type MoreSubTab = 'reports' | 'team';
export type Language = 'en' | 'ur';

export interface StoreConfig {
  id: string;
  ownerId: string;
  name: string;
  category: BusinessCategory;
  activeBranch: string;
  branches: string[];
}

export interface Product {
  id: string;
  ownerId: string;
  storeId: string;
  brandName: string;
  genericName: string;
  dosageForm: string;
  department?: string; // e.g. 'Medicines' | 'Cosmetics' inside Pharmacy
  manufacturer: string;
  ean13: string;
  batchNumber: string;
  expiryDate: string;
  status: ProductStatus;
  boxesOnHand: number;
  stripsPerBox: number;
  tabsPerStrip: number;
  totalUnitsOnHand: number;
  unitLabel: string; // e.g. 'Tabs', 'Caps', 'Bottles'
  singleUnitName: string; // e.g. 'Tab', 'Cap', 'Bottle'
  buyPrice: number; // per Box
  retailPrice: number; // per Box
}

export interface CartItem {
  productId: string;
  brandName: string;
  genericName: string;
  batchNumber: string;
  expiryDate: string;
  nearExpiry: boolean;
  department?: string;
  stripsPerBox: number;
  tabsPerStrip: number;
  unitLabel: string;
  singleUnitName: string;
  boxPrice: number;
  selectedUnit: SaleUnitType;
  quantity: number;
  qtyBoxes?: number;
  qtyStrips?: number;
  qtyTabs?: number;
  itemDiscountPct?: number;
  itemDiscountAmount?: number;
  isUnlisted?: boolean;
  unlistedBuyPrice?: number;
  unlistedMrp?: number;
  unlistedBarcode?: string;
  unlistedSaveToCatalog?: boolean;
  startingStockBoxes?: number;
}

export interface HeldBill {
  id: string;
  createdAt: string;
  items: CartItem[];
  discountPct: number;
  total: number;
}

export type NotificationCategory = 'tamper' | 'stock' | 'expiry' | 'billing';

export interface SaleRecord {
  id: string;
  ownerId: string;
  storeId: string;
  invoiceNumber: string;
  branch: string;
  cashierName: string;
  paymentMethod: PaymentMethod;
  discountPct: number;
  discountAmount: number;
  subtotal: number;
  netTotal: number;
  costTotal: number;
  itemCount: number;
  itemsSummary: string;
  customerName?: string;
  customerPhone?: string;
  amountPaid?: number;
  changeReturned?: number;
  balanceDue?: number;
  clientTxnId?: string;
  createdAtIso: string;
  editedAtIso?: string;
  editedBy?: string;
  editReason?: string;
}

export interface ExpenseRecord {
  id: string;
  ownerId: string;
  storeId: string;
  title: string;
  amount: number;
  branch: string;
  createdAtIso: string;
}

export interface ReturnItem {
  productId: string;
  brandName: string;
  genericName: string;
  batchNumber: string;
  expiryDate: string;
  stripsPerBox: number;
  tabsPerStrip: number;
  unitLabel: string;
  singleUnitName: string;
  unitRefundPrice: number;
  selectedUnit: SaleUnitType;
  quantity: number;
}

export interface ReturnRecord {
  id: string;
  ownerId: string;
  storeId: string;
  returnNumber: string;
  branch: string;
  cashierName: string;
  refundMethod: PaymentMethod;
  reason: string;
  refundTotal: number;
  costTotal: number;
  itemCount: number;
  restocked: boolean;
  itemsSummary: string;
  createdAtIso: string;
}

export type InvoiceLineStatus = 'matched' | 'check_qty' | 'unmapped';

export interface InvoiceLine {
  id: string;
  itemName: string;
  matchedProductId?: string;
  matchedCatalogName: string;
  genericName?: string;
  dosageForm?: string;
  manufacturer?: string;
  ean13?: string;
  stripsPerBox?: number;
  tabsPerStrip?: number;
  boxes: number;
  unitCost: number;
  discountPct?: number;
  discountAmount?: number;
  retailPrice?: number;
  batchNumber: string;
  expiryDate: string;
  confidenceStatus: InvoiceLineStatus;
  note: string;
}

export interface PurchaseInvoiceDraft {
  id: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  printedTotal: number;
  status: 'needs_review' | 'confirmed';
  lines: InvoiceLine[];
}

export interface TeamMember {
  id: string;
  ownerId: string;
  storeId: string;
  name: string;
  role: TeamRole;
  branchAndScope: string;
  maxDiscountPct: number;
}

export interface ReminderItem {
  id: string;
  ownerId: string;
  storeId: string;
  title: string;
  description: string;
  badgeLabel: string;
  severity: 'warning' | 'error' | 'info';
  resolved: boolean;
}

export interface UdharRecord {
  id: string;
  ownerId: string;
  storeId: string;
  udharNumber: string;
  invoiceNumber: string;
  branch: string;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  itemsSummary: string;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  status: UdharStatus;
  lastRecoveryMethod: 'None' | 'Cash' | 'Card' | 'Digital';
  notes: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface UserSession {
  mode: 'firebase' | 'demo';
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  branch: string;
  storeId: string;
}
