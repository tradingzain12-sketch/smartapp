import { useMemo, useState } from 'react';
import type {
  ExpenseRecord,
  Language,
  MoreSubTab,
  Product,
  ReminderItem,
  ReturnRecord,
  SaleRecord,
  StoreConfig,
  TeamMember,
  TeamRole,
  UdharRecord,
  UserSession,
} from '../types';
import { t } from '../i18n';
import { OwnerAdminGate } from '../components/OwnerAdminGate';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type { DiscountPolicy } from '../utils/posCalculations';
import { CATEGORY_ICON } from '../components/BusinessSwitcherModal';

interface MoreWorkspaceScreenProps {
  lang: Language;
  subTab: MoreSubTab;
  onSelectSubTab: (tab: MoreSubTab) => void;
  session: UserSession;
  store: StoreConfig;
  stores: StoreConfig[];
  products: Product[];
  sales: SaleRecord[];
  returns: ReturnRecord[];
  expenses: ExpenseRecord[];
  teamMembers: TeamMember[];
  reminders: ReminderItem[];
  udharRecords: UdharRecord[];
  pendingSyncCount: number;
  lastBackupLabel: string;
  adminToken: string | null;
  discountPolicy: DiscountPolicy;
  onUpdateDiscountPolicy: (next: DiscountPolicy) => void;
  onAdminAuthenticated: (token: string) => void;
  onAdminLock: () => void;
  onSyncNow: () => Promise<void>;
  onAddExpense: (payload: { title: string; amount: number }) => Promise<void>;
  onInviteStaff: (member: Omit<TeamMember, 'id' | 'ownerId' | 'storeId'>) => Promise<void>;
  onToggleReminder: (reminderId: string, resolved: boolean) => Promise<void>;
  onNavigateInventoryFilter: (filter: 'all' | 'low' | 'expiring' | 'expired') => void;
  onSwitchBranch: (branch: string) => Promise<void>;
  onSwitchStore: (storeId: string) => Promise<void>;
  onOpenBusinessSwitcher: (openAddForm?: boolean) => void;
  onOpenNotifications?: () => void;
  onOpenExcelMigration?: () => void;
  onSignOut: () => void;
}

type DateRangeKey = 'today' | '7d' | '30d';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_MS = 24 * 60 * 60 * 1000;

function getPeriodBounds(range: DateRangeKey): {
  startMs: number;
  endMs: number;
  priorStartMs: number;
  priorEndMs: number;
} {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + DAY_MS;

  if (range === 'today') {
    return {
      startMs: startOfToday,
      endMs: endOfToday,
      priorStartMs: startOfToday - DAY_MS,
      priorEndMs: startOfToday,
    };
  }
  if (range === '7d') {
    const startMs = startOfToday - 6 * DAY_MS;
    return {
      startMs,
      endMs: endOfToday,
      priorStartMs: startMs - 7 * DAY_MS,
      priorEndMs: startMs,
    };
  }
  const startMs = startOfToday - 29 * DAY_MS;
  return {
    startMs,
    endMs: endOfToday,
    priorStartMs: startMs - 30 * DAY_MS,
    priorEndMs: startMs,
  };
}

function formatSignedRs(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded < 0) {
    return `-Rs. ${Math.abs(rounded).toLocaleString()}`;
  }
  return `Rs. ${rounded.toLocaleString()}`;
}

export function MoreWorkspaceScreen({
  lang,
  subTab,
  onSelectSubTab,
  session,
  store,
  stores,
  products,
  sales,
  returns,
  expenses,
  teamMembers,
  reminders,
  udharRecords,
  pendingSyncCount,
  lastBackupLabel,
  adminToken,
  discountPolicy,
  onUpdateDiscountPolicy,
  onAdminAuthenticated,
  onAdminLock,
  onSyncNow,
  onAddExpense,
  onInviteStaff,
  onToggleReminder,
  onNavigateInventoryFilter,
  onSwitchBranch,
  onSwitchStore,
  onOpenBusinessSwitcher,
  onOpenNotifications,
  onOpenExcelMigration,
  onSignOut,
}: MoreWorkspaceScreenProps) {
  const [dateRange, setDateRange] = useState<DateRangeKey>('today');
  const [exportToast, setExportToast] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<TeamRole>('Cashier');
  const [staffBranch, setStaffBranch] = useState(store.activeBranch);
  const [staffDiscount, setStaffDiscount] = useState(5);
  const [policySavedNotice, setPolicySavedNotice] = useState(false);

  const periodData = useMemo(() => {
    const bounds = getPeriodBounds(dateRange);
    const inPeriod = (iso: string) => {
      const ts = new Date(iso).getTime();
      return !Number.isNaN(ts) && ts >= bounds.startMs && ts < bounds.endMs;
    };
    const inPrior = (iso: string) => {
      const ts = new Date(iso).getTime();
      return !Number.isNaN(ts) && ts >= bounds.priorStartMs && ts < bounds.priorEndMs;
    };

    const filteredSales = sales.filter((s) => inPeriod(s.createdAtIso));
    const priorSales = sales.filter((s) => inPrior(s.createdAtIso));
    const filteredReturns = returns.filter((r) => inPeriod(r.createdAtIso));
    const priorReturns = returns.filter((r) => inPrior(r.createdAtIso));
    const filteredExpenses = expenses.filter((e) => inPeriod(e.createdAtIso));

    return {
      bounds,
      filteredSales,
      priorSales,
      filteredReturns,
      priorReturns,
      filteredExpenses,
    };
  }, [dateRange, sales, returns, expenses]);

  const kpis = useMemo(() => {
    const { bounds, filteredSales, priorSales, filteredReturns, priorReturns, filteredExpenses } =
      periodData;
    const grossSales = filteredSales.reduce((acc, s) => acc + s.netTotal, 0);
    const totalRefunds = filteredReturns.reduce((acc, r) => acc + r.refundTotal, 0);
    const totalSales = Math.round(grossSales - totalRefunds);

    const priorGross = priorSales.reduce((acc, s) => acc + s.netTotal, 0);
    const priorRefund = priorReturns.reduce((acc, r) => acc + r.refundTotal, 0);
    const priorTotal = Math.round(priorGross - priorRefund);

    let delta = '0.0%';
    if (priorTotal === 0 && totalSales > 0) {
      delta = '+100%';
    } else if (priorTotal > 0) {
      const pct = ((totalSales - priorTotal) / priorTotal) * 100;
      delta = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    }

    const invoices = filteredSales.length;
    const returnsCount = filteredReturns.length;
    const grossCost = filteredSales.reduce((acc, s) => acc + (s.costTotal || 0), 0);
    const returnedCost = filteredReturns.reduce((acc, r) => acc + (r.costTotal || 0), 0);
    const totalCost = grossCost - returnedCost;
    const grossProfit = Math.round(totalSales - totalCost);
    const marginPct = totalSales > 0 ? ((grossProfit / totalSales) * 100).toFixed(1) : '0.0';
    const totalExpenses = Math.round(filteredExpenses.reduce((acc, e) => acc + e.amount, 0));
    const netProfit = Math.round(grossProfit - totalExpenses);

    // Build 7 dynamic trend buckets
    const buckets: Array<{ key: string; label: string; amount: number }> = [];
    if (dateRange === '30d') {
      const span = Math.ceil((bounds.endMs - bounds.startMs) / 7);
      for (let i = 0; i < 7; i++) {
        const bStart = bounds.startMs + i * span;
        const bEnd = i === 6 ? bounds.endMs : bStart + span;
        const bucketSales = filteredSales.reduce((sum, s) => {
          const ts = new Date(s.createdAtIso).getTime();
          return ts >= bStart && ts < bEnd ? sum + s.netTotal : sum;
        }, 0);
        const bucketRefunds = filteredReturns.reduce((sum, r) => {
          const ts = new Date(r.createdAtIso).getTime();
          return ts >= bStart && ts < bEnd ? sum + r.refundTotal : sum;
        }, 0);
        const startDate = new Date(bStart);
        buckets.push({
          key: `b-${i}`,
          label: `${startDate.getDate()}/${startDate.getMonth() + 1}`,
          amount: Math.max(0, bucketSales - bucketRefunds),
        });
      }
    } else {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      for (let offset = 6; offset >= 0; offset--) {
        const dStart = startOfToday - offset * DAY_MS;
        const dEnd = dStart + DAY_MS;
        const sourceSales = dateRange === 'today' ? sales : filteredSales;
        const sourceReturns = dateRange === 'today' ? returns : filteredReturns;
        const daySales = sourceSales.reduce((sum, s) => {
          const ts = new Date(s.createdAtIso).getTime();
          return ts >= dStart && ts < dEnd ? sum + s.netTotal : sum;
        }, 0);
        const dayRefunds = sourceReturns.reduce((sum, r) => {
          const ts = new Date(r.createdAtIso).getTime();
          return ts >= dStart && ts < dEnd ? sum + r.refundTotal : sum;
        }, 0);
        const dateObj = new Date(dStart);
        buckets.push({
          key: `d-${offset}`,
          label: DAY_NAMES[dateObj.getDay()],
          amount: Math.max(0, daySales - dayRefunds),
        });
      }
    }

    const maxAmount = Math.max(0, ...buckets.map((b) => b.amount));
    const peakBucket = buckets.reduce(
      (best, cur) => (cur.amount > best.amount ? cur : best),
      buckets[0],
    );
    const activeBucketsCount = dateRange === 'today' ? 1 : dateRange === '7d' ? 7 : 30;
    const avgRevenue = Math.round(totalSales / activeBucketsCount);

    const bars = buckets.map((b) => ({
      key: b.key,
      label: b.label,
      amount: Math.round(b.amount),
      heightPx: maxAmount > 0 ? Math.max(6, Math.round((b.amount / maxAmount) * 100)) : 4,
      highlight: maxAmount > 0 && b.amount === maxAmount,
    }));

    return {
      totalSales,
      delta,
      deltaPositive: totalSales >= priorTotal,
      invoices,
      returnsCount,
      totalRefunds: Math.round(totalRefunds),
      marginPct,
      grossProfit,
      expenses: totalExpenses,
      netProfit,
      bars,
      hasChartData: maxAmount > 0,
      peakLabel:
        maxAmount > 0
          ? `Peak: ${peakBucket.label} (Rs. ${Math.round(peakBucket.amount).toLocaleString()})`
          : 'Peak: No sales recorded yet',
      avgLabel: `Avg Rs. ${avgRevenue.toLocaleString()}/day`,
    };
  }, [dateRange, periodData, sales, returns]);

  const udharSummary = useMemo(() => {
    let pendingBalance = 0;
    let recoveredTotal = 0;
    let openAccounts = 0;
    for (const u of udharRecords) {
      pendingBalance += Math.max(0, u.balanceAmount);
      recoveredTotal += Math.max(0, u.paidAmount);
      if (u.balanceAmount > 0) openAccounts += 1;
    }
    return { pendingBalance, recoveredTotal, openAccounts };
  }, [udharRecords]);

  const paymentBreakdown = useMemo(() => {
    const { filteredSales, filteredReturns } = periodData;
    const netByMethod = (method: 'Cash' | 'Card' | 'Digital' | 'Udhar') => {
      const sAmt = filteredSales
        .filter((s) => s.paymentMethod === method)
        .reduce((acc, s) => acc + s.netTotal, 0);
      const rAmt = filteredReturns
        .filter((r) => r.refundMethod === method)
        .reduce((acc, r) => acc + r.refundTotal, 0);
      return Math.round(Math.max(0, sAmt - rAmt));
    };
    const cashAmt = netByMethod('Cash');
    const cardAmt = netByMethod('Card');
    const digitalAmt = netByMethod('Digital');
    const udharAmt = netByMethod('Udhar');
    const sum = cashAmt + cardAmt + digitalAmt + udharAmt;
    if (sum <= 0) {
      return {
        cashAmt: 0,
        cardAmt: 0,
        digitalAmt: 0,
        udharAmt: 0,
        cashPct: 0,
        cardPct: 0,
        digitalPct: 0,
        udharPct: 0,
        hasPayments: false,
      };
    }
    const cashPct = Math.round((cashAmt / sum) * 100);
    const cardPct = Math.round((cardAmt / sum) * 100);
    const digitalPct = Math.round((digitalAmt / sum) * 100);
    const udharPct = Math.max(0, 100 - cashPct - cardPct - digitalPct);
    return {
      cashAmt,
      cardAmt,
      digitalAmt,
      udharAmt,
      cashPct,
      cardPct,
      digitalPct,
      udharPct,
      hasPayments: true,
    };
  }, [periodData]);

  const activityRows = useMemo(() => {
    const grouped = new Map<string, { label: string; total: number; count: number }>();
    for (const s of periodData.filteredSales) {
      const label = `${s.branch} · ${s.cashierName}`;
      const existing = grouped.get(label);
      if (existing) {
        existing.total += s.netTotal;
        existing.count += 1;
      } else {
        grouped.set(label, { label, total: s.netTotal, count: 1 });
      }
    }
    for (const r of periodData.filteredReturns) {
      const label = `${r.branch} · ${r.cashierName}`;
      const existing = grouped.get(label);
      if (existing) {
        existing.total -= r.refundTotal;
      } else {
        grouped.set(label, { label, total: -r.refundTotal, count: 0 });
      }
    }
    return Array.from(grouped.values()).sort((a, b) => b.total - a.total);
  }, [periodData.filteredSales, periodData.filteredReturns]);

  const stockValuation = useMemo(() => {
    const total = products
      .filter((p) => p.status !== 'returned')
      .reduce((acc, p) => {
        const unitsPerBox = Math.max(1, p.stripsPerBox * p.tabsPerStrip);
        return acc + (p.totalUnitsOnHand / unitsPerBox) * p.buyPrice;
      }, 0);
    return Math.round(total);
  }, [products]);

  const stockExpiringCount = useMemo(() => {
    return products.filter((p) => p.status === 'expiring').length;
  }, [products]);

  const handleExportCsv = () => {
    const csvRows = [
      ['Metric', 'Value'],
      ['Store', store.name],
      ['Branch', store.activeBranch],
      ['Period', dateRange],
      ['Total Sales (Rs.)', String(kpis.totalSales)],
      ['Invoices', String(kpis.invoices)],
      ['Gross Profit (Rs.)', String(kpis.grossProfit)],
      ['Gross Margin (%)', String(kpis.marginPct)],
      ['Expenses (Rs.)', String(kpis.expenses)],
      ['Est. Net Profit (Rs.)', String(kpis.netProfit)],
      ['Pending Udhar Receivable (Rs.)', String(udharSummary.pendingBalance)],
      ['Udhar Recovered (Rs.)', String(udharSummary.recoveredTotal)],
      ['Stock Cost Value (Rs.)', String(stockValuation)],
    ];
    const csvContent = csvRows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smartbiz-${dateRange}-report.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setExportToast(true);
    setTimeout(() => setExportToast(false), 3500);
  };

  const handleExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(expenseAmount);
    if (!expenseTitle.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) return;
    await onAddExpense({ title: expenseTitle.trim(), amount: numericAmount });
    setExpenseTitle('');
    setExpenseAmount('');
    setShowExpenseModal(false);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffName.trim()) return;
    const scopeLabel =
      staffRole === 'Owner'
        ? 'All Branches · Full Audit & Billing'
        : staffRole === 'Inventory'
          ? 'Stockroom · OCR & Batch Control'
          : `${staffBranch} · Max ${staffDiscount}% Discount`;

    await onInviteStaff({
      name: staffName.trim(),
      role: staffRole,
      branchAndScope: scopeLabel,
      maxDiscountPct: staffDiscount,
    });
    setStaffName('');
    setShowInviteModal(false);
  };

  const activeReminderCount = reminders.filter((r) => !r.resolved).length;

  return (
    <OwnerAdminGate
      storeId={store.id}
      storeName={store.name}
      adminToken={adminToken}
      onAuthenticated={onAdminAuthenticated}
      onLock={onAdminLock}
    >
      {({ openChangePassword, lockPanel, envOverride }) => (
        <>
          <main className="flex-1 flex flex-col gap-gutter-md p-page-margin pb-24 md:pb-10">
            {/* Owner Security & Controls Banner */}
            <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs">
                <span className="material-symbols-outlined text-title-md text-light-success dark:text-dark-success" aria-hidden="true">
                  verified_user
                </span>
                <div>
                  <p className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                    Owner Admin Panel
                  </p>
                  <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Sales, Net Profit, Expenses &amp; Staff Permissions
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-xs">
                <button
                  type="button"
                  onClick={() => onOpenBusinessSwitcher(true)}
                  className="min-h-9 px-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    add_business
                  </span>
                  <span>+ Add Business ({stores.length})</span>
                </button>
                <PWAInstallButton compact />
                {!envOverride && (
                  <button
                    type="button"
                    onClick={openChangePassword}
                    className="min-h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                      key
                    </span>
                    <span>Password</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={lockPanel}
                  className="min-h-9 px-gutter-sm rounded bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-label-sm inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    lock
                  </span>
                  <span>Lock Panel</span>
                </button>
              </div>
            </div>

            {/* Sub-screen Switcher for Owner Admin (Sales Reports vs Smart Reminders & Team) */}
            <div className="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant">
              <button
                type="button"
                onClick={() => onSelectSubTab('reports')}
                className={`min-h-10 rounded font-label text-label-sm transition-colors duration-state-change ${
                  subTab === 'reports'
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                }`}
              >
                {t(lang, 'reportsTab')}
              </button>
              <button
                type="button"
                onClick={() => onSelectSubTab('team')}
                className={`min-h-10 rounded font-label text-label-sm transition-colors duration-state-change ${
                  subTab === 'team'
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                }`}
              >
                {t(lang, 'teamTab')}
              </button>
            </div>

            {subTab === 'reports' ? (
          <>
            {/* Page Header & Export */}
            <div className="flex items-center justify-between gap-gutter-sm">
              <div>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {t(lang, 'salesAndProfit')}
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t(lang, 'ownerOverview')}
                </p>
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-11 px-gutter-md py-gutter-sm rounded bg-light-surface-container-lowest text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:border-dark-outline-variant font-label text-label-lg hover:bg-light-surface-container-low transition-colors duration-state-change shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  download
                </span>
                <span>{t(lang, 'exportBtn')}</span>
              </button>
            </div>

            {/* Date Range Selector */}
            <div className="flex items-center justify-between gap-gutter-xs" role="group" aria-label="Report period">
              <div className="flex items-center gap-gutter-xs">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7 Days' },
                    { id: '30d', label: '30 Days' },
                  ] as Array<{ id: DateRangeKey; label: string }>
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setDateRange(r.id)}
                    className={`px-gutter-md py-gutter-xs rounded-full font-label text-label-sm shrink-0 transition-colors duration-state-change ${
                      dateRange === r.id
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowExpenseModal(true)}
                className="inline-flex items-center gap-1 px-gutter-sm py-gutter-xs rounded bg-light-surface-container-low text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-primary dark:border-dark-outline-variant font-label text-label-sm shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  add
                </span>
                <span>Expense</span>
              </button>
            </div>

            {exportToast && (
              <div
                role="status"
                className="flex px-gutter-md py-gutter-sm rounded bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container border border-light-outline-variant dark:border-dark-outline-variant items-center justify-between gap-gutter-sm"
              >
                <span className="font-body text-body-md">
                  Report snapshot prepared for download.
                </span>
                <span className="font-mono text-mono-sm">CSV</span>
              </div>
            )}

            {/* 2x2 / 4-col Financial KPI Grid */}
            <section aria-label="Financial metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-sm items-stretch">
              <article className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Total Sales
                  </span>
                  <span
                    className={`font-mono text-mono-sm tabular-nums ${
                      kpis.deltaPositive
                        ? 'text-light-success dark:text-dark-success'
                        : 'text-light-error dark:text-dark-error'
                    }`}
                  >
                    {kpis.delta}
                  </span>
                </div>
                <p className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  {formatSignedRs(kpis.totalSales)}
                </p>
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                  {kpis.invoices.toLocaleString()} {kpis.invoices === 1 ? 'invoice' : 'invoices'}
                  {kpis.returnsCount > 0 ? ` · ${kpis.returnsCount} returns` : ''}
                </span>
              </article>

              <article className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Gross Profit
                  </span>
                  <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                    {kpis.marginPct}%
                  </span>
                </div>
                <p className="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums">
                  {formatSignedRs(kpis.grossProfit)}
                </p>
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {products.some((p) => p.buyPrice <= 0) ? 'Based on entered buy cost' : 'After buy cost'}
                </span>
              </article>

              <article className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Expenses
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowExpenseModal(true)}
                    className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                  >
                    + Add
                  </button>
                </div>
                <p className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  Rs. {kpis.expenses.toLocaleString()}
                </p>
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {periodData.filteredExpenses.length} recorded
                </span>
              </article>

              <article className="h-full rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-xs">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Est. Net Profit
                </span>
                <p
                  className={`font-headline text-headline-md tabular-nums ${
                    kpis.netProfit < 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-success dark:text-dark-success'
                  }`}
                >
                  {formatSignedRs(kpis.netProfit)}
                </p>
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Gross minus expenses
                </span>
              </article>
            </section>

            {/* Weekly Sales Trend Bar Chart */}
            <section
              aria-label="Revenue trend"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="flex items-center justify-between gap-gutter-sm">
                <div>
                  <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Daily Revenue Trend
                  </h3>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {kpis.peakLabel}
                  </p>
                </div>
                <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                  {kpis.avgLabel}
                </span>
              </header>

              <div className="grid grid-cols-7 gap-gutter-xs items-end h-32 pt-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-gutter-xs">
                {kpis.bars.map((bar) => (
                  <div
                    key={bar.key}
                    title={`${bar.label}: Rs. ${bar.amount.toLocaleString()}`}
                    className="flex flex-col items-center justify-end h-full gap-gutter-xs"
                  >
                    <div
                      style={{ height: `${bar.heightPx}px` }}
                      className={`w-full rounded-sm transition-all ${
                        !kpis.hasChartData
                          ? 'bg-light-outline-variant/60 dark:bg-dark-outline-variant/60'
                          : bar.highlight
                            ? 'bg-light-secondary dark:bg-dark-secondary'
                            : 'bg-light-primary/80 dark:bg-dark-primary/80'
                      }`}
                    />
                    <span
                      className={`font-mono text-mono-sm ${
                        bar.highlight
                          ? 'text-light-secondary dark:text-dark-secondary'
                          : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                      }`}
                    >
                      {bar.label}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Payment Breakdown */}
            <section
              aria-label="Payment and branch breakdown"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
            >
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Payment Mix
              </h3>

              <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-light-surface-container-high dark:bg-dark-surface-container-high">
                {paymentBreakdown.hasPayments && (
                  <>
                    <div
                      style={{ width: `${paymentBreakdown.cashPct}%` }}
                      className="bg-light-primary dark:bg-dark-primary"
                    />
                    <div
                      style={{ width: `${paymentBreakdown.cardPct}%` }}
                      className="bg-light-secondary dark:bg-dark-secondary"
                    />
                    <div
                      style={{ width: `${paymentBreakdown.digitalPct}%` }}
                      className="bg-light-tertiary dark:bg-dark-tertiary"
                    />
                    <div
                      style={{ width: `${paymentBreakdown.udharPct}%` }}
                      className="bg-light-error dark:bg-dark-error"
                    />
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-xs pt-gutter-xs">
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                    Cash ({paymentBreakdown.cashPct}%)
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    Rs. {paymentBreakdown.cashAmt.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                    Card ({paymentBreakdown.cardPct}%)
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    Rs. {paymentBreakdown.cardAmt.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                    Digital ({paymentBreakdown.digitalPct}%)
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    Rs. {paymentBreakdown.digitalAmt.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="font-label text-label-sm text-light-error dark:text-dark-error block">
                    Udhar ({paymentBreakdown.udharPct}%)
                  </span>
                  <span className="font-mono text-mono-sm text-light-error dark:text-dark-error tabular-nums">
                    Rs. {paymentBreakdown.udharAmt.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                    Total Pending Udhar Khata ({udharSummary.openAccounts})
                  </span>
                  <span className="font-title text-title-md text-light-error dark:text-dark-error tabular-nums">
                    Rs. {udharSummary.pendingBalance.toLocaleString()}
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant block">
                    Total Udhar Recovered
                  </span>
                  <span className="font-title text-title-md text-light-success dark:text-dark-success tabular-nums">
                    Rs. {udharSummary.recoveredTotal.toLocaleString()}
                  </span>
                </div>
              </div>
            </section>

            {/* Branch & Employee Activity */}
            <section
              aria-label="Branch and cashier activity"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Branch &amp; Cashier Activity
                </h3>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {store.branches.length} Branches
                </span>
              </div>

              <div className="flex flex-col gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                {activityRows.length === 0 ? (
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    No counter sales recorded in this period.
                  </p>
                ) : (
                  activityRows.map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between gap-gutter-sm"
                    >
                      <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                        {row.label} ({row.count})
                      </span>
                      <span className="font-mono text-mono-md text-light-primary dark:text-dark-primary tabular-nums">
                        Rs. {Math.round(row.total).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <footer className="flex items-center justify-between gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                  Stock value: Rs. {stockValuation.toLocaleString()}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateInventoryFilter('expiring')}
                  className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container font-label text-label-sm shrink-0"
                >
                  <span>{stockExpiringCount} Expiring</span>
                </button>
              </footer>
            </section>
          </>
        ) : (
          <>
            {/* Excel Pharmacy Shift & Backup */}
            {onOpenExcelMigration && (
              <section
                aria-label="Shift Pharmacy from Excel"
                className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-primary/40 dark:border-dark-primary/40 p-gutter-md flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm"
              >
                <div className="min-w-0">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Shift Whole Pharmacy from Excel
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Upload your old .xlsx or .csv file to import medicines, cosmetics, stock, prices, expiry & Udhar Khata — or download a backup.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenExcelMigration}
                  className="inline-flex items-center justify-center gap-gutter-xs min-h-10 px-gutter-md py-gutter-xs rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm shrink-0"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    upload_file
                  </span>
                  <span>Upload / Export Excel</span>
                </button>
              </section>
            )}

            {/* Offline Sync & Backup Status */}
            <section
              aria-label="Offline synchronization status"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex items-center justify-between gap-gutter-sm"
            >
              <div className="min-w-0">
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {t(lang, 'offlineQueue')}
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {pendingSyncCount === 0
                    ? lastBackupLabel
                    : `${pendingSyncCount} unsent records · Tap Sync Now`}
                </p>
              </div>
              <button
                type="button"
                disabled={syncing}
                onClick={async () => {
                  setSyncing(true);
                  try {
                    await onSyncNow();
                  } finally {
                    setSyncing(false);
                  }
                }}
                className="inline-flex items-center justify-center gap-gutter-xs min-h-10 px-gutter-md py-gutter-xs rounded bg-light-surface-container-lowest text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:border-dark-outline-variant font-label text-label-sm hover:bg-light-surface-container-low shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  sync
                </span>
                <span>{syncing ? 'Syncing...' : t(lang, 'syncNow')}</span>
              </button>
            </section>

            {/* Smart Reminder Engine */}
            <section aria-label="Smart reminders" className="flex flex-col gap-gutter-sm">
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {t(lang, 'smartReminders')}
                </h2>
                <div className="flex items-center gap-gutter-xs">
                  <span
                    className={`font-mono text-mono-sm ${
                      activeReminderCount > 0
                        ? 'text-light-error dark:text-dark-error'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    {activeReminderCount} Active
                  </span>
                  {onOpenNotifications && (
                    <button
                      type="button"
                      onClick={onOpenNotifications}
                      className="min-h-8 px-gutter-sm rounded border border-light-primary/60 dark:border-dark-primary/60 text-light-primary dark:text-dark-primary font-label text-label-sm inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                        notifications_active
                      </span>
                      <span>Alert Center</span>
                    </button>
                  )}
                </div>
              </div>

              {reminders.length === 0 ? (
                <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md">
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    No active alerts. Low-stock and expiry alerts appear here automatically from your live catalog.
                  </p>
                </div>
              ) : (
                reminders.map((rem) => (
                  <article
                    key={rem.id}
                    className={`rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex items-center justify-between gap-gutter-sm ${
                      rem.resolved ? 'opacity-60' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (rem.badgeLabel === 'Expiring') onNavigateInventoryFilter('expiring');
                        else if (rem.badgeLabel === 'Reorder') onNavigateInventoryFilter('low');
                        else if (rem.badgeLabel === 'Blocked') onNavigateInventoryFilter('expired');
                      }}
                      className="min-w-0 text-left flex-1"
                    >
                      <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {rem.title}
                      </h3>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {rem.description}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleReminder(rem.id, !rem.resolved)}
                      className={`inline-flex items-center px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
                        rem.resolved
                          ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                          : rem.severity === 'error'
                            ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                            : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                      }`}
                    >
                      <span>{rem.resolved ? 'Resolved' : rem.badgeLabel}</span>
                    </button>
                  </article>
                ))
              )}
            </section>

            {/* Employee & Role Access */}
            <section aria-label="Employee roles and permissions" className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {t(lang, 'teamAndRoles')}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowInviteModal(true)}
                  className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                >
                  <span>{t(lang, 'inviteStaff')}</span>
                </button>
              </div>

              <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {teamMembers.map((member) => (
                  <div
                    key={member.id}
                    className="p-gutter-md flex items-center justify-between gap-gutter-sm"
                  >
                    <div>
                      <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {member.name}
                      </p>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {member.branchAndScope}
                      </p>
                    </div>
                    <span
                      className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 ${
                        member.role === 'Owner'
                          ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                          : member.role === 'Manager'
                            ? 'bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface'
                            : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                      }`}
                    >
                      {member.role}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Role Discount Caps & Override PIN */}
            <section
              aria-label="Role discount permissions"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <div>
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Discount Permission Policy
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Requests manager/owner PIN when cashier exceeds limit
                  </p>
                </div>
                {policySavedNotice && (
                  <span className="px-gutter-sm py-1 rounded-full bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-label text-label-sm">
                    Saved
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm">Cashier Max (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={discountPolicy.maxCashierPct}
                    onChange={(e) => {
                      const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                      onUpdateDiscountPolicy({ ...discountPolicy, maxCashierPct: val });
                      setPolicySavedNotice(true);
                      setTimeout(() => setPolicySavedNotice(false), 1800);
                    }}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm">Manager Max (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={discountPolicy.maxManagerPct}
                    onChange={(e) => {
                      const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                      onUpdateDiscountPolicy({ ...discountPolicy, maxManagerPct: val });
                      setPolicySavedNotice(true);
                      setTimeout(() => setPolicySavedNotice(false), 1800);
                    }}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm">Manager/Owner PIN</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    minLength={4}
                    maxLength={12}
                    value={discountPolicy.approvalPin}
                    onChange={(e) => {
                      onUpdateDiscountPolicy({
                        ...discountPolicy,
                        approvalPin: e.target.value.slice(0, 12),
                      });
                      setPolicySavedNotice(true);
                      setTimeout(() => setPolicySavedNotice(false), 1800);
                    }}
                    className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md"
                  />
                </label>
              </div>
              <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Owner role has 100% discount access · Cashier &gt; {discountPolicy.maxCashierPct}% requires PIN
              </p>
            </section>

            {/* Multi-Business Manager (Pharmacy / Cosmetics / Gym / Others) */}
            <section
              aria-label="My Businesses"
              className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <div>
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    My Businesses ({stores.length})
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Run your Pharmacy, Cosmetics store, Gym, or other outlets separately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenBusinessSwitcher(true)}
                  className="min-h-9 px-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm inline-flex items-center gap-1 shrink-0"
                >
                  <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                    add_business
                  </span>
                  <span>+ Add Business</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                {stores.map((s) => {
                  const isCurrent = s.id === store.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => onSwitchStore(s.id)}
                      className={`text-left rounded border p-gutter-sm flex items-center justify-between gap-gutter-xs transition-colors ${
                        isCurrent
                          ? 'border-light-primary dark:border-dark-primary bg-light-primary-container/25 dark:bg-dark-primary-container/20'
                          : 'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low hover:border-light-primary/60'
                      }`}
                    >
                      <div className="flex items-center gap-gutter-xs min-w-0">
                        <span
                          className="material-symbols-outlined text-title-md text-light-primary dark:text-dark-primary shrink-0"
                          aria-hidden="true"
                        >
                          {CATEGORY_ICON[s.category] || 'storefront'}
                        </span>
                        <div className="min-w-0">
                          <p className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface truncate">
                            {s.name}
                          </p>
                          <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                            {s.category} · {s.activeBranch}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full font-label text-label-sm shrink-0 ${
                          isCurrent
                            ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                            : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary'
                        }`}
                      >
                        {isCurrent ? 'Active' : 'Open'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Workspace & Account Switcher */}
            <section className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <div>
                  <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {store.name} ({store.category})
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {session.email} · {session.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="px-gutter-md py-gutter-xs rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-error dark:text-dark-error hover:bg-light-error-container/30"
                >
                  Sign Out
                </button>
              </div>

              <div className="flex items-center gap-gutter-xs pt-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Active Branch:
                </span>
                {store.branches.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => onSwitchBranch(b)}
                    className={`px-gutter-sm py-gutter-xs rounded font-label text-label-sm ${
                      store.activeBranch === b
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {/* Log Expense Modal */}
      {showExpenseModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleExpenseSubmit}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Record Business Expense
            </h3>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Expense Description *</span>
              <input
                required
                type="text"
                value={expenseTitle}
                onChange={(e) => setExpenseTitle(e.target.value)}
                placeholder="e.g., Electricity bill, Shop rent, Courier"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Amount (Rs.) *</span>
              <input
                required
                type="number"
                min={1}
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                placeholder="e.g., 1500"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Save Expense
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Invite Staff Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleInviteSubmit}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Invite Team Member
            </h3>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Full Name *</span>
              <input
                required
                type="text"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="e.g., Ayesha Siddiqui"
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Role</span>
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as TeamRole)}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                >
                  <option value="Cashier">Cashier</option>
                  <option value="Manager">Manager</option>
                  <option value="Inventory">Inventory</option>
                  <option value="Owner">Owner</option>
                </select>
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Max Discount %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={staffDiscount}
                  onChange={(e) => setStaffDiscount(Number(e.target.value))}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-md tabular-nums"
                />
              </label>
            </div>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Branch</span>
              <select
                value={staffBranch}
                onChange={(e) => setStaffBranch(e.target.value)}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              >
                {store.branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
              >
                Add Member
              </button>
            </div>
          </form>
        </div>
      )}
        </>
      )}
    </OwnerAdminGate>
  );
}
