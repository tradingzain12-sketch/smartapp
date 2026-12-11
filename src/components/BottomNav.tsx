import type { Language, NavTab } from '../types';
import { t } from '../i18n';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  lang: Language;
  variant?: 'bottom' | 'sidebar';
  adminUnlocked?: boolean;
}

const NAV_ITEMS: Array<{ id: NavTab; icon: string; labelKey: string }> = [
  { id: 'pos', icon: 'point_of_sale', labelKey: 'pos' },
  { id: 'inventory', icon: 'inventory_2', labelKey: 'inventory' },
  { id: 'invoices', icon: 'document_scanner', labelKey: 'invoices' },
  { id: 'more', icon: 'admin_panel_settings', labelKey: 'more' },
];

export function BottomNav({
  activeTab,
  onSelectTab,
  lang,
  variant = 'bottom',
  adminUnlocked = false,
}: BottomNavProps) {
  if (variant === 'sidebar') {
    return (
      <nav aria-label="Primary desktop navigation" className="no-print flex flex-col gap-gutter-xs">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full min-h-11 px-gutter-md py-gutter-sm rounded flex items-center justify-between gap-gutter-sm transition-colors duration-state-change ${
                isActive
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low'
              }`}
            >
              <span className="flex items-center gap-gutter-sm">
                <span
                  className="material-symbols-outlined text-title-lg"
                  style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
                  aria-hidden="true"
                >
                  {item.icon}
                </span>
                <span className="font-label text-label-lg whitespace-nowrap">
                  {t(lang, item.labelKey)}
                </span>
              </span>
              {item.id === 'more' && (
                <span
                  className="material-symbols-outlined text-title-sm opacity-80"
                  aria-label={adminUnlocked ? 'Unlocked' : 'Password locked'}
                >
                  {adminUnlocked ? 'lock_open' : 'lock'}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Primary navigation"
      className="no-print grid grid-cols-4 px-gutter-sm py-gutter-xs"
    >
      {NAV_ITEMS.map((item) => {
        const isActive = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`flex flex-col items-center justify-center py-gutter-xs transition-colors duration-state-change ${
              isActive
                ? 'text-light-primary dark:text-dark-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
            }`}
          >
            <span
              className="material-symbols-outlined text-title-lg"
              style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
              aria-hidden="true"
            >
              {item.icon}
            </span>
            <span className="font-label text-label-sm whitespace-nowrap">
              {t(lang, item.labelKey)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
