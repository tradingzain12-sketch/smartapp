import { useState } from 'react';
import type { BusinessCategory, Language, UserRole } from '../types';
import { t } from '../i18n';
import { ALL_BUSINESS_CATEGORIES, getCategoryMeta } from '../utils/inventoryIntelligence';

interface AuthSetupScreenProps {
  lang: Language;
  isDark: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onGoogleAuthSubmit: (payload: {
    isRegister: boolean;
    category: BusinessCategory;
    storeName: string;
    workEmail: string;
    branch: string;
    role: UserRole;
  }) => void;
  onDemoEnter: (payload: {
    isRegister: boolean;
    category: BusinessCategory;
    storeName: string;
    workEmail: string;
    branch: string;
    role: UserRole;
  }) => void;
}

const CATEGORIES: BusinessCategory[] = ALL_BUSINESS_CATEGORIES.map((c) => c.id);

export function AuthSetupScreen({
  lang,
  isDark,
  isLoading,
  errorMessage,
  onToggleLang,
  onToggleTheme,
  onGoogleAuthSubmit,
  onDemoEnter,
}: AuthSetupScreenProps) {
  const [isRegister, setIsRegister] = useState(false);
  const [category, setCategory] = useState<BusinessCategory>('Pharmacy');
  const [storeName, setStoreName] = useState('Al-Shifa');
  const [workEmail, setWorkEmail] = useState('tariq@alshifapharmacy.pk');
  const [password, setPassword] = useState('••••••••••••');
  const [showPassword, setShowPassword] = useState(false);
  const [branch, setBranch] = useState('Main Branch');
  const [role, setRole] = useState<UserRole>('Cashier');
  const [resetToast, setResetToast] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onGoogleAuthSubmit({
      isRegister,
      category,
      storeName: storeName.trim() || 'Al-Shifa',
      workEmail,
      branch,
      role,
    });
  };

  return (
    <div className="min-h-screen max-w-md mx-auto flex flex-col justify-between bg-light-surface dark:bg-dark-surface border-x border-light-outline-variant dark:border-dark-outline-variant p-page-margin">
      {/* Top Utility Bar */}
      <header className="flex items-center justify-between gap-gutter-sm py-gutter-xs">
        <div className="flex items-center gap-gutter-sm">
          <div className="w-9 h-9 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              qr_code_scanner
            </span>
          </div>
          <div>
            <span className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface block leading-tight">
              {t(lang, 'appName')}
            </span>
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t(lang, 'appTagline')}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-gutter-xs">
          <button
            type="button"
            onClick={onToggleLang}
            aria-label="Switch language"
            className="h-9 px-gutter-sm rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-label text-label-sm hover:bg-light-surface-container transition-colors duration-state-change whitespace-nowrap"
          >
            <span>{lang === 'en' ? 'EN / اردو' : 'اردو / EN'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle dark mode"
            className="inline-flex items-center justify-center w-9 h-9 rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant hover:bg-light-surface-container transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              {isDark ? 'light_mode' : 'dark_mode'}
            </span>
          </button>
        </div>
      </header>

      {/* Centered Auth Card */}
      <main className="my-auto py-gutter-lg flex flex-col gap-gutter-md">
        <div className="rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant">
            <button
              type="button"
              onClick={() => setIsRegister(false)}
              className={`min-h-10 rounded font-label text-label-lg transition-colors duration-state-change ${
                !isRegister
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setIsRegister(true)}
              className={`min-h-10 rounded font-label text-label-lg transition-colors duration-state-change ${
                isRegister
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
              }`}
            >
              Register Store
            </button>
          </div>

          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              {isRegister ? t(lang, 'registerTitle') : t(lang, 'signInTitle')}
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Isolated tenant access with offline sync support.
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded px-gutter-md py-gutter-sm bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
            >
              {errorMessage}
            </div>
          )}

          {resetToast && (
            <div
              role="status"
              className="rounded px-gutter-md py-gutter-sm bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
            >
              Use Google account sign-in or enter offline demo counter below.
            </div>
          )}

          {/* Business Category Selector */}
          {isRegister && (
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                Business Category
              </span>
              <div className="flex flex-wrap gap-gutter-xs">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm transition-colors duration-state-change ${
                      category === cat
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form className="flex flex-col gap-gutter-md" onSubmit={handleSubmit}>
            {/* Store Name (Register only) */}
            {isRegister && (
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  Business Name
                </span>
                <input
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder={`e.g., ${getCategoryMeta(category).sampleStoreName}`}
                  className="w-full min-h-11 px-gutter-md rounded bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
              </label>
            )}

            {/* Work Email */}
            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                Work Email
              </span>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-lg pointer-events-none"
                  aria-hidden="true"
                >
                  mail
                </span>
                <input
                  type="email"
                  inputMode="email"
                  value={workEmail}
                  onChange={(e) => setWorkEmail(e.target.value)}
                  className="w-full min-h-11 pl-10 pr-gutter-md rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
              </div>
            </label>

            {/* Password */}
            <label className="flex flex-col gap-gutter-xs w-full">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  Password
                </span>
                <button
                  type="button"
                  onClick={() => setResetToast(true)}
                  className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-title-lg pointer-events-none"
                  aria-hidden="true"
                >
                  lock
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-11 pl-10 pr-10 rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label="Toggle password visibility"
                  className="absolute right-gutter-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </label>

            {/* Branch & Role Selector */}
            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  Branch
                </span>
                <select
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="w-full min-h-11 px-gutter-sm rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-body text-body-md"
                >
                  <option value="Main Branch">Main Branch</option>
                  <option value="Gulberg Branch">Gulberg Branch</option>
                </select>
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                  Role
                </span>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full min-h-11 px-gutter-sm rounded bg-light-surface-container-low text-light-on-surface border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:border-dark-outline-variant font-body text-body-md"
                >
                  <option value="Cashier">Cashier</option>
                  <option value="Manager">Manager</option>
                  <option value="Owner">Owner</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full inline-flex items-center justify-center gap-gutter-sm min-h-11 px-gutter-lg py-gutter-sm rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                login
              </span>
              <span>
                {isLoading
                  ? 'Connecting...'
                  : isRegister
                    ? t(lang, 'registerBtn')
                    : t(lang, 'signInBtn')}
              </span>
            </button>

            <button
              type="button"
              disabled={isLoading}
              onClick={() =>
                onDemoEnter({
                  isRegister,
                  category,
                  storeName: storeName.trim() || 'Al-Shifa',
                  workEmail,
                  branch,
                  role,
                })
              }
              className="w-full min-h-10 px-gutter-md py-gutter-xs rounded bg-light-surface-container-low text-light-primary border border-light-outline-variant dark:bg-dark-surface-container-low dark:text-dark-primary dark:border-dark-outline-variant font-label text-label-sm hover:bg-light-surface-container transition-colors duration-state-change"
            >
              Open Counter in Offline Cache Mode
            </button>
          </form>
        </div>
      </main>

      {/* Footer Trust Note */}
      <footer className="py-gutter-sm text-center flex flex-col gap-gutter-xs">
        <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Row-level tenant isolation · Offline POS cache ready
        </p>
        <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Free 14-day trial · No card required
        </p>
      </footer>
    </div>
  );
}
