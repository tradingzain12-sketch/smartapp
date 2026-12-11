import { useState } from 'react';
import type { BusinessCategory, StoreConfig } from '../types';
import { ALL_BUSINESS_CATEGORIES } from '../utils/inventoryIntelligence';

export const CATEGORY_ICON: Record<BusinessCategory, string> = {
  Pharmacy: 'local_pharmacy',
  Cosmetics: 'face_retouching_natural',
  Gym: 'fitness_center',
  Grocery: 'shopping_basket',
  Garments: 'checkroom',
  Electronics: 'devices',
  Bakery: 'bakery_dining',
  Restaurant: 'restaurant',
  Hardware: 'hardware',
  Stationery: 'menu_book',
  AutoParts: 'directions_car',
  Salon: 'content_cut',
  PetShop: 'pets',
  Retail: 'storefront',
};

export const BUSINESS_CATEGORIES: Array<{
  id: BusinessCategory;
  label: string;
  icon: string;
  placeholder: string;
}> = ALL_BUSINESS_CATEGORIES.map((meta) => ({
  id: meta.id,
  label: meta.label,
  icon: CATEGORY_ICON[meta.id] || 'storefront',
  placeholder: `e.g., ${meta.sampleStoreName}`,
}));

interface BusinessSwitcherModalProps {
  stores: StoreConfig[];
  activeStoreId: string;
  isBusy: boolean;
  initialShowAddForm?: boolean;
  onSwitchStore: (storeId: string) => Promise<void>;
  onCreateStore: (payload: {
    name: string;
    category: BusinessCategory;
    branch: string;
    loadStarterItems: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function BusinessSwitcherModal({
  stores,
  activeStoreId,
  isBusy,
  initialShowAddForm = false,
  onSwitchStore,
  onCreateStore,
  onClose,
}: BusinessSwitcherModalProps) {
  const [showAddForm, setShowAddForm] = useState(initialShowAddForm);
  const [category, setCategory] = useState<BusinessCategory>('Cosmetics');
  const [categoryQuery, setCategoryQuery] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [loadStarterItems, setLoadStarterItems] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedMeta =
    BUSINESS_CATEGORIES.find((c) => c.id === category) || BUSINESS_CATEGORIES[0];

  const filteredCategories = categoryQuery.trim()
    ? BUSINESS_CATEGORIES.filter(
        (c) =>
          c.id.toLowerCase().includes(categoryQuery.trim().toLowerCase()) ||
          c.label.toLowerCase().includes(categoryQuery.trim().toLowerCase()),
      )
    : BUSINESS_CATEGORIES;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = businessName.trim();
    if (!cleanName) {
      setFormError('Please enter a business name (e.g. Noor Cosmetics or Power Gym).');
      return;
    }
    setFormError(null);
    try {
      await onCreateStore({
        name: cleanName,
        category,
        branch: branchName.trim() || 'Main Branch',
        loadStarterItems,
      });
      setBusinessName('');
      setShowAddForm(false);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create business');
    }
  };

  return (
    <div className="fixed inset-0 z-[75] bg-black/60 flex items-end sm:items-center justify-center p-gutter-sm sm:p-gutter-md">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex items-start justify-between gap-gutter-sm">
          <div>
            <span className="font-label text-label-sm text-light-primary dark:text-dark-primary uppercase">
              Multi-Business Workspace
            </span>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              My Businesses ({stores.length})
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Switch between Pharmacy, Cosmetics, Gym, Grocery, Restaurant, Electronics &amp; more with isolated stock and Khata ledgers.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close business switcher"
            className="w-9 h-9 rounded flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        {/* Existing Businesses List */}
        <div className="flex flex-col gap-gutter-xs">
          {stores.map((s) => {
            const isActive = s.id === activeStoreId;
            return (
              <button
                key={s.id}
                type="button"
                disabled={isBusy || isActive}
                onClick={async () => {
                  await onSwitchStore(s.id);
                  onClose();
                }}
                className={`w-full text-left rounded border p-gutter-sm flex items-center justify-between gap-gutter-sm transition-colors ${
                  isActive
                    ? 'border-light-primary dark:border-dark-primary bg-light-primary-container/25 dark:bg-dark-primary-container/20'
                    : 'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low hover:border-light-primary/60'
                }`}
              >
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <div
                    className={`w-10 h-10 rounded flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      {CATEGORY_ICON[s.category] || 'storefront'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {s.name}
                    </p>
                    <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {s.category} · {s.activeBranch}
                    </p>
                  </div>
                </div>

                {isActive ? (
                  <span className="px-gutter-sm py-1 rounded-full bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-label text-label-sm shrink-0">
                    Active
                  </span>
                ) : (
                  <span className="px-gutter-sm py-1 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest font-label text-label-sm text-light-primary dark:text-dark-primary shrink-0">
                    {isBusy ? 'Opening...' : 'Switch'}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Toggle or Display Add New Business Form */}
        {!showAddForm ? (
          <button
            type="button"
            onClick={() => setShowAddForm(true)}
            className="w-full min-h-11 px-gutter-md rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg inline-flex items-center justify-center gap-gutter-xs"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              add_business
            </span>
            <span>+ Add Business (14 Categories Available)</span>
          </button>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm"
          >
            <div className="flex items-center justify-between gap-gutter-xs">
              <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Add New Business ({BUSINESS_CATEGORIES.length} Categories)
              </h3>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="font-label text-label-sm text-light-on-surface-variant hover:underline"
              >
                Cancel
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded px-gutter-sm py-gutter-xs bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
              >
                {formError}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  Select Business Category *
                </span>
                <input
                  type="search"
                  value={categoryQuery}
                  onChange={(e) => setCategoryQuery(e.target.value)}
                  placeholder="Filter category..."
                  className="w-36 min-h-8 px-2 rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-gutter-xs max-h-48 overflow-y-auto pr-0.5">
                {filteredCategories.map((cat) => {
                  const selected = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`min-h-10 px-gutter-xs py-1.5 rounded border font-label text-label-sm inline-flex items-center gap-1.5 justify-start transition-colors ${
                        selected
                          ? 'bg-light-primary text-light-on-primary border-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:border-dark-primary'
                          : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest text-light-on-surface dark:text-dark-on-surface border-light-outline-variant dark:border-dark-outline-variant'
                      }`}
                    >
                      <span className="material-symbols-outlined text-title-sm shrink-0" aria-hidden="true">
                        {cat.icon}
                      </span>
                      <span className="truncate">{cat.id}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Business Name *</span>
                <input
                  required
                  autoFocus
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder={selectedMeta.placeholder}
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm">Branch Name</span>
                <input
                  type="text"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="Main Branch"
                  className="min-h-10 px-gutter-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
                />
              </label>
            </div>

            <label className="flex items-start gap-gutter-xs cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={loadStarterItems}
                onChange={(e) => setLoadStarterItems(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-light-primary"
              />
              <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Pre-fill sample {category} items so you can start billing immediately
              </span>
            </label>

            <button
              type="submit"
              disabled={isBusy}
              className="w-full min-h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-50"
            >
              {isBusy ? 'Creating Workspace...' : `Create ${category} Business`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
