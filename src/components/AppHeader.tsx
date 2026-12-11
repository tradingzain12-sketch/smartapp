import type { BusinessCategory, Language } from '../types';
import { t } from '../i18n';
import { PWAInstallButton } from './PWAInstallButton';
import { CATEGORY_ICON } from './BusinessSwitcherModal';

interface AppHeaderProps {
  storeName: string;
  branchName: string;
  category: BusinessCategory;
  storesCount?: number;
  syncState: 'synced' | 'syncing' | 'local';
  lang: Language;
  isDark: boolean;
  unreadNotificationsCount?: number;
  hasTamperAlert?: boolean;
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onStatusClick?: () => void;
  onOpenBusinessSwitcher?: () => void;
  onOpenNotifications?: () => void;
}

export function AppHeader({
  storeName,
  branchName,
  category,
  storesCount = 1,
  syncState,
  lang,
  isDark,
  unreadNotificationsCount = 0,
  hasTamperAlert = false,
  onToggleLang,
  onToggleTheme,
  onStatusClick,
  onOpenBusinessSwitcher,
  onOpenNotifications,
}: AppHeaderProps) {
  const badgeText =
    syncState === 'syncing'
      ? t(lang, 'syncing')
      : syncState === 'local'
        ? t(lang, 'offlineMode')
        : t(lang, 'synced');

  return (
    <header className="no-print sticky top-0 z-30 bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border-b border-light-outline-variant dark:border-dark-outline-variant px-page-margin py-gutter-md flex items-center justify-between gap-gutter-sm">
      <button
        type="button"
        onClick={onOpenBusinessSwitcher}
        title="Switch or Add Business (Pharmacy, Cosmetics, Gym & 14+ categories)"
        className="flex items-center gap-gutter-sm min-w-0 text-left rounded p-1 -ml-1 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors"
      >
        <div className="w-9 h-9 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            {CATEGORY_ICON[category] || 'local_pharmacy'}
          </span>
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <h1 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface leading-tight truncate">
              {storeName}
            </h1>
            <span className="material-symbols-outlined text-title-sm text-light-primary dark:text-dark-primary shrink-0" aria-hidden="true">
              expand_more
            </span>
          </div>
          <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
            {category} · {branchName}
            {storesCount > 1 ? ` · ${storesCount} Businesses` : ' · + Add Business'}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-gutter-xs shrink-0">
        <PWAInstallButton compact />
        <button
          type="button"
          onClick={onStatusClick}
          role="status"
          className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 transition-colors duration-state-change ${
            syncState === 'local'
              ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
              : 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              syncState === 'local'
                ? 'bg-light-warning dark:bg-dark-warning'
                : 'bg-light-success dark:bg-dark-success'
            }`}
            aria-hidden="true"
          />
          <span className="whitespace-nowrap">{badgeText}</span>
        </button>

        <button
          type="button"
          onClick={onToggleLang}
          aria-label="Switch language"
          className="h-9 px-gutter-sm rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-label text-label-sm hover:bg-light-surface-container transition-colors duration-state-change shrink-0 whitespace-nowrap"
        >
          <span>{lang === 'en' ? 'EN / اردو' : 'اردو / EN'}</span>
        </button>

        {onOpenNotifications && (
          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label={`Notifications (${unreadNotificationsCount} active)`}
            title="Notification & Tamper Audit Session"
            className={`relative inline-flex items-center justify-center w-9 h-9 rounded border transition-colors duration-state-change shrink-0 ${
              hasTamperAlert
                ? 'bg-light-error-container text-light-on-error-container border-light-error/50 dark:bg-dark-error-container dark:text-dark-on-error-container dark:border-dark-error/50'
                : 'bg-light-surface-container-low text-light-on-surface border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant hover:bg-light-surface-container'
            }`}
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              {unreadNotificationsCount > 0 ? 'notifications_active' : 'notifications'}
            </span>
            {unreadNotificationsCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error font-mono text-[10px] leading-4 text-center tabular-nums">
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle dark mode"
          className="inline-flex items-center justify-center w-9 h-9 rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant hover:bg-light-surface-container transition-colors duration-state-change shrink-0"
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            {isDark ? 'light_mode' : 'dark_mode'}
          </span>
        </button>
      </div>
    </header>
  );
}
