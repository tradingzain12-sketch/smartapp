import { useMemo, useState } from 'react';
import type { NavTab, NotificationCategory, ReminderItem } from '../types';
import { classifyNotificationCategory } from '../utils/inventoryIntelligence';

interface NotificationCenterModalProps {
  reminders: ReminderItem[];
  onToggleResolved: (reminderId: string) => void;
  onResolveAll: (ids: string[]) => Promise<void> | void;
  onNavigateTab: (tab: NavTab) => void;
  onClose: () => void;
}

type CategoryFilter = 'all' | NotificationCategory;

const CATEGORY_META: Record<
  NotificationCategory,
  { label: string; icon: string; badgeClass: string }
> = {
  tamper: {
    label: 'Tamper / Har Phar',
    icon: 'gpp_maybe',
    badgeClass:
      'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  },
  stock: {
    label: 'Low Stock',
    icon: 'inventory_2',
    badgeClass:
      'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  },
  expiry: {
    label: 'Expiry',
    icon: 'event_busy',
    badgeClass:
      'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  },
  billing: {
    label: 'Billing & Returns',
    icon: 'receipt_long',
    badgeClass:
      'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
  },
};

export function NotificationCenterModal({
  reminders,
  onToggleResolved,
  onResolveAll,
  onNavigateTab,
  onClose,
}: NotificationCenterModalProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'resolved' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [resolvingAll, setResolvingAll] = useState(false);

  const enriched = useMemo(() => {
    return reminders.map((r) => ({
      ...r,
      category: classifyNotificationCategory(r),
    }));
  }, [reminders]);

  const counts = useMemo(() => {
    let active = 0;
    let tamper = 0;
    let stock = 0;
    let expiry = 0;
    let billing = 0;
    for (const item of enriched) {
      if (!item.resolved) {
        active += 1;
        if (item.category === 'tamper') tamper += 1;
        else if (item.category === 'stock') stock += 1;
        else if (item.category === 'expiry') expiry += 1;
        else billing += 1;
      }
    }
    return { active, tamper, stock, expiry, billing };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enriched.filter((item) => {
      if (statusFilter === 'active' && item.resolved) return false;
      if (statusFilter === 'resolved' && !item.resolved) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.badgeLabel.toLowerCase().includes(q)
      );
    });
  }, [enriched, statusFilter, categoryFilter, searchQuery]);

  const unresolvedIds = useMemo(
    () => filtered.filter((r) => !r.resolved).map((r) => r.id),
    [filtered],
  );

  const handleResolveAllVisible = async () => {
    if (unresolvedIds.length === 0 || resolvingAll) return;
    setResolvingAll(true);
    try {
      await onResolveAll(unresolvedIds);
    } finally {
      setResolvingAll(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/65 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-hidden rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant flex flex-col">
        {/* Header */}
        <header className="px-gutter-md py-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-10 h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                notifications_active
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface truncate">
                Notification &amp; Audit Session
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                Real-time tamper (har phar), low stock, expiry &amp; billing alerts
              </p>
            </div>
          </div>
          <div className="flex items-center gap-gutter-xs shrink-0">
            {unresolvedIds.length > 0 && (
              <button
                type="button"
                disabled={resolvingAll}
                onClick={handleResolveAllVisible}
                className="min-h-9 px-gutter-sm rounded border border-light-primary/60 dark:border-dark-primary/60 text-light-primary dark:text-dark-primary font-label text-label-sm disabled:opacity-50"
              >
                {resolvingAll ? 'Clearing...' : `Resolve All (${unresolvedIds.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="w-9 h-9 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
        </header>

        {/* Live Summary Strip */}
        <section
          aria-label="Notification summary"
          className="px-gutter-md py-gutter-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant grid grid-cols-4 gap-gutter-xs"
        >
          <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant block truncate">
              Active Alerts
            </span>
            <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              {counts.active}
            </span>
          </div>
          <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-[11px] text-light-error dark:text-dark-error block truncate">
              Tamper / Har Phar
            </span>
            <span className="font-headline text-title-md text-light-error dark:text-dark-error tabular-nums">
              {counts.tamper}
            </span>
          </div>
          <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-[11px] text-light-warning dark:text-dark-warning block truncate">
              Low Stock
            </span>
            <span className="font-headline text-title-md text-light-warning dark:text-dark-warning tabular-nums">
              {counts.stock}
            </span>
          </div>
          <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xs">
            <span className="font-label text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant block truncate">
              Expiry
            </span>
            <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              {counts.expiry}
            </span>
          </div>
        </section>

        {/* Controls: Category Pills + Status + Search */}
        <div className="px-gutter-md py-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-xs">
          <div className="flex items-center gap-gutter-xs overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all', label: `All (${counts.active})` },
                { id: 'tamper', label: `Tamper / Har Phar (${counts.tamper})` },
                { id: 'stock', label: `Low Stock (${counts.stock})` },
                { id: 'expiry', label: `Expiry (${counts.expiry})` },
                { id: 'billing', label: `Billing (${counts.billing})` },
              ] as Array<{ id: CategoryFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-gutter-sm py-1.5 rounded-full font-label text-label-sm shrink-0 transition-colors ${
                  categoryFilter === tab.id
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-gutter-xs">
            <div className="relative flex-1">
              <span
                className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-title-md text-light-on-surface-variant pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice #, medicine, or alert..."
                className="w-full min-h-9 pl-9 pr-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </div>
            <div className="flex items-center rounded border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden shrink-0">
              {(['active', 'resolved', 'all'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`min-h-9 px-2.5 font-label text-label-sm capitalize ${
                    statusFilter === s
                      ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                      : 'bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Feed */}
        <div className="flex-1 overflow-y-auto p-gutter-md flex flex-col gap-gutter-xs">
          {filtered.length === 0 ? (
            <div className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-xs">
              <span
                className="material-symbols-outlined text-headline-lg text-light-success dark:text-dark-success"
                aria-hidden="true"
              >
                verified_user
              </span>
              <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {statusFilter === 'active'
                  ? 'Zero active alerts in this view'
                  : 'No notifications match your filter'}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Bill edits, manual stock drops, high discounts, low stock, and expiry alerts appear here automatically.
              </p>
            </div>
          ) : (
            filtered.map((rem) => {
              const meta = CATEGORY_META[rem.category];
              return (
                <article
                  key={rem.id}
                  className={`rounded border p-gutter-sm flex flex-col gap-gutter-xs ${
                    rem.resolved
                      ? 'bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/70 border-light-outline-variant dark:border-dark-outline-variant opacity-75'
                      : rem.severity === 'error'
                        ? 'bg-light-error-container/20 dark:bg-dark-error-container/15 border-light-error/50 dark:border-dark-error/50'
                        : rem.severity === 'warning'
                          ? 'bg-light-warning-container/25 dark:bg-dark-warning-container/20 border-light-warning/50 dark:border-dark-warning/50'
                          : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-light-outline-variant dark:border-dark-outline-variant'
                  }`}
                >
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div className="flex items-start gap-gutter-xs min-w-0">
                      <span
                        className={`material-symbols-outlined text-title-md mt-0.5 shrink-0 ${
                          rem.severity === 'error'
                            ? 'text-light-error dark:text-dark-error'
                            : rem.severity === 'warning'
                              ? 'text-light-warning dark:text-dark-warning'
                              : 'text-light-primary dark:text-dark-primary'
                        }`}
                        aria-hidden="true"
                      >
                        {meta.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                            {rem.title}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full font-label text-[11px] shrink-0 ${meta.badgeClass}`}
                          >
                            {rem.badgeLabel}
                          </span>
                        </div>
                        <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                          {rem.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-gutter-xs shrink-0">
                      {(rem.category === 'stock' || rem.category === 'expiry') && (
                        <button
                          type="button"
                          onClick={() => {
                            onNavigateTab('inventory');
                            onClose();
                          }}
                          className="min-h-8 px-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-[11px] text-light-primary dark:text-dark-primary"
                        >
                          Stock
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleResolved(rem.id)}
                        className={`min-h-8 px-2.5 rounded font-label text-label-sm ${
                          rem.resolved
                            ? 'border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant'
                            : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        }`}
                      >
                        {rem.resolved ? 'Reopen' : 'Mark Resolved'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
