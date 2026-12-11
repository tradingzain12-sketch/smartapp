import type { CartItem, SaleUnitType, UserRole } from '../types';

export interface DiscountPolicy {
  maxCashierPct: number;
  maxManagerPct: number;
  approvalPin: string;
}

export const DEFAULT_DISCOUNT_POLICY: DiscountPolicy = {
  maxCashierPct: 10,
  maxManagerPct: 25,
  approvalPin: '1234',
};

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundWholeRs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value + Number.EPSILON);
}

export function normalizePackaging(stripsPerBox: number, tabsPerStrip: number): {
  stripsPerBox: number;
  tabsPerStrip: number;
  unitsPerBox: number;
} {
  const safeStrips = Math.max(1, Math.round(stripsPerBox || 1));
  const safeTabs = Math.max(1, Math.round(tabsPerStrip || 1));
  return {
    stripsPerBox: safeStrips,
    tabsPerStrip: safeTabs,
    unitsPerBox: safeStrips * safeTabs,
  };
}

export function calculateTotalTablets(params: {
  qtyBoxes: number;
  qtyStrips: number;
  qtyTabs: number;
  stripsPerBox: number;
  tabsPerStrip: number;
}): number {
  const pkg = normalizePackaging(params.stripsPerBox, params.tabsPerStrip);
  const b = Math.max(0, Math.round(params.qtyBoxes || 0));
  const s = Math.max(0, Math.round(params.qtyStrips || 0));
  const t = Math.max(0, Math.round(params.qtyTabs || 0));
  return b * pkg.unitsPerBox + s * pkg.tabsPerStrip + t;
}

export function getCartItemBreakdown(item: Pick<
  CartItem,
  'selectedUnit' | 'quantity' | 'qtyBoxes' | 'qtyStrips' | 'qtyTabs' | 'stripsPerBox' | 'tabsPerStrip'
>): {
  qtyBoxes: number;
  qtyStrips: number;
  qtyTabs: number;
  totalTablets: number;
  isCombined: boolean;
} {
  const hasCombined =
    item.qtyBoxes !== undefined || item.qtyStrips !== undefined || item.qtyTabs !== undefined;
  if (hasCombined) {
    const qtyBoxes = Math.max(0, Math.round(item.qtyBoxes || 0));
    const qtyStrips = Math.max(0, Math.round(item.qtyStrips || 0));
    const qtyTabs = Math.max(0, Math.round(item.qtyTabs || 0));
    const totalTablets = calculateTotalTablets({
      qtyBoxes,
      qtyStrips,
      qtyTabs,
      stripsPerBox: item.stripsPerBox,
      tabsPerStrip: item.tabsPerStrip,
    });
    return { qtyBoxes, qtyStrips, qtyTabs, totalTablets, isCombined: true };
  }

  const safeQty = Math.max(1, Math.round(item.quantity || 1));
  const qtyBoxes = item.selectedUnit === 'Box' ? safeQty : 0;
  const qtyStrips = item.selectedUnit === 'Strip' ? safeQty : 0;
  const qtyTabs = item.selectedUnit === 'Single' ? safeQty : 0;
  const totalTablets = calculateTotalTablets({
    qtyBoxes,
    qtyStrips,
    qtyTabs,
    stripsPerBox: item.stripsPerBox,
    tabsPerStrip: item.tabsPerStrip,
  });
  return { qtyBoxes, qtyStrips, qtyTabs, totalTablets, isCombined: false };
}

export function formatCartItemQtyLabel(
  item: Pick<
    CartItem,
    | 'selectedUnit'
    | 'quantity'
    | 'qtyBoxes'
    | 'qtyStrips'
    | 'qtyTabs'
    | 'stripsPerBox'
    | 'tabsPerStrip'
    | 'singleUnitName'
    | 'unitLabel'
  >,
): string {
  const b = getCartItemBreakdown(item);
  const parts: string[] = [];
  if (b.qtyBoxes > 0) parts.push(`${b.qtyBoxes} Box`);
  if (b.qtyStrips > 0) parts.push(`${b.qtyStrips} Strip`);
  if (b.qtyTabs > 0) parts.push(`${b.qtyTabs} ${item.singleUnitName || 'Tab'}`);
  if (parts.length === 0) return `${item.quantity} ${item.selectedUnit}`;
  return parts.join(' + ');
}

export function getUnitPriceForType(
  boxPrice: number,
  stripsPerBox: number,
  tabsPerStrip: number,
  unit: SaleUnitType,
): number {
  const pkg = normalizePackaging(stripsPerBox, tabsPerStrip);
  const cleanBoxPrice = Math.max(0, boxPrice || 0);
  if (unit === 'Box') return roundMoney(cleanBoxPrice);
  if (unit === 'Strip') return roundMoney(cleanBoxPrice / pkg.stripsPerBox);
  return roundMoney(cleanBoxPrice / pkg.unitsPerBox);
}

export function calculateLinePricing(params: {
  boxPrice: number;
  stripsPerBox: number;
  tabsPerStrip: number;
  qtyBoxes: number;
  qtyStrips: number;
  qtyTabs: number;
  discountPct?: number;
  discountRs?: number;
}): {
  totalTablets: number;
  unitPricePerTab: number;
  grossSubtotal: number;
  discountAmount: number;
  netTotal: number;
} {
  const pkg = normalizePackaging(params.stripsPerBox, params.tabsPerStrip);
  const safeBoxPrice = Math.max(0, params.boxPrice || 0);
  const b = Math.max(0, Math.round(params.qtyBoxes || 0));
  const s = Math.max(0, Math.round(params.qtyStrips || 0));
  const t = Math.max(0, Math.round(params.qtyTabs || 0));

  const totalTablets = b * pkg.unitsPerBox + s * pkg.tabsPerStrip + t;
  const unitPricePerTab = roundMoney(safeBoxPrice / pkg.unitsPerBox);

  const exactGross =
    b * safeBoxPrice +
    s * (safeBoxPrice / pkg.stripsPerBox) +
    t * (safeBoxPrice / pkg.unitsPerBox);
  const grossSubtotal = roundWholeRs(exactGross);

  const fixedRs = Math.max(0, roundWholeRs(params.discountRs || 0));
  const pct = Math.min(100, Math.max(0, params.discountPct || 0));
  const pctRs = roundWholeRs((grossSubtotal * pct) / 100);
  const discountAmount = Math.min(grossSubtotal, fixedRs > 0 ? fixedRs : pctRs);
  const netTotal = Math.max(0, grossSubtotal - discountAmount);

  return {
    totalTablets,
    unitPricePerTab,
    grossSubtotal,
    discountAmount,
    netTotal,
  };
}

export function calculateBillTotals(params: {
  cart: CartItem[];
  invoiceDiscountMode: 'pct' | 'rs';
  invoiceDiscountValue: number;
  amountReceived?: number;
}): {
  totalUnitsCount: number;
  grossSubtotal: number;
  itemDiscountTotal: number;
  invoiceDiscountAmount: number;
  totalDiscountAmount: number;
  effectiveDiscountPct: number;
  netTotal: number;
  amountReceived: number;
  changeToReturn: number;
  remainingBalance: number;
} {
  let totalUnitsCount = 0;
  let grossSubtotal = 0;
  let itemDiscountTotal = 0;

  for (const item of params.cart) {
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
    totalUnitsCount += line.totalTablets;
    grossSubtotal += line.grossSubtotal;
    itemDiscountTotal += line.discountAmount;
  }

  const afterItemDiscount = Math.max(0, grossSubtotal - itemDiscountTotal);
  const cleanInvDisc = Math.max(0, params.invoiceDiscountValue || 0);
  const invoiceDiscountAmount =
    params.invoiceDiscountMode === 'pct'
      ? roundWholeRs((afterItemDiscount * Math.min(100, cleanInvDisc)) / 100)
      : Math.min(afterItemDiscount, roundWholeRs(cleanInvDisc));

  const totalDiscountAmount = Math.min(grossSubtotal, itemDiscountTotal + invoiceDiscountAmount);
  const netTotal = Math.max(0, grossSubtotal - totalDiscountAmount);
  const effectiveDiscountPct =
    grossSubtotal > 0 ? Math.round((totalDiscountAmount / grossSubtotal) * 100) : 0;

  const received = Math.max(0, roundWholeRs(params.amountReceived ?? netTotal));
  const changeToReturn = Math.max(0, received - netTotal);
  const remainingBalance = Math.max(0, netTotal - received);

  return {
    totalUnitsCount,
    grossSubtotal,
    itemDiscountTotal,
    invoiceDiscountAmount,
    totalDiscountAmount,
    effectiveDiscountPct,
    netTotal,
    amountReceived: received,
    changeToReturn,
    remainingBalance,
  };
}

export function getAllowedDiscountLimitForRole(role: UserRole, policy: DiscountPolicy): number {
  if (role === 'Owner') return 100;
  if (role === 'Manager') return Math.min(100, Math.max(0, policy.maxManagerPct));
  return Math.min(100, Math.max(0, policy.maxCashierPct));
}

export function checkDiscountPermission(params: {
  role: UserRole;
  requestedDiscountPct: number;
  policy: DiscountPolicy;
}): {
  allowed: boolean;
  limitPct: number;
  requiresApproval: boolean;
} {
  const limitPct = getAllowedDiscountLimitForRole(params.role, params.policy);
  const requiresApproval = params.requestedDiscountPct > limitPct;
  return {
    allowed: !requiresApproval,
    limitPct,
    requiresApproval,
  };
}
