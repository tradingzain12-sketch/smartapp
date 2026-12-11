import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

interface OwnerAdminGateProps {
  storeId: string;
  storeName: string;
  adminToken: string | null;
  onAuthenticated: (token: string) => void;
  onLock: () => void;
  children: (controls: {
    openChangePassword: () => void;
    lockPanel: () => void;
    envOverride: boolean;
  }) => ReactNode;
}

export function OwnerAdminGate({
  storeId,
  storeName,
  adminToken,
  onAuthenticated,
  onLock,
  children,
}: OwnerAdminGateProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [envOverride, setEnvOverride] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Change Password modal state
  const [showChangeModal, setShowChangeModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeSuccess, setChangeSuccess] = useState<string | null>(null);
  const [changingPass, setChangingPass] = useState(false);

  useEffect(() => {
    let active = true;
    const checkStatus = async () => {
      setLoadingStatus(true);
      setErrorMsg(null);
      try {
        const resp = await fetch(`/api/admin/status?storeId=${encodeURIComponent(storeId)}`);
        if (resp.ok) {
          const data = (await resp.json()) as { configured?: boolean; envOverride?: boolean };
          if (active) {
            setConfigured(Boolean(data.configured));
            setEnvOverride(Boolean(data.envOverride));
          }
        }
        if (adminToken) {
          const verifyResp = await fetch('/api/admin/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ storeId }),
          });
          if (!verifyResp.ok && active) {
            onLock();
          }
        }
      } catch {
        // Keep current state cleanly if offline briefly
      } finally {
        if (active) setLoadingStatus(false);
      }
    };
    checkStatus();
    return () => {
      active = false;
    };
  }, [storeId, adminToken, onLock]);

  const handleClaimPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password.length < 6) {
      setErrorMsg('Please choose a password of at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId, password }),
      });
      const data = (await resp.json()) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        setErrorMsg(data.error || 'Could not set owner password.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      setConfigured(true);
      onAuthenticated(data.token);
    } catch {
      setErrorMsg('Unable to reach server to save password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!password) {
      setErrorMsg('Enter your owner password.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/admin/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId, password }),
      });
      const data = (await resp.json()) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        setErrorMsg(data.error || 'Incorrect owner password.');
        return;
      }
      setPassword('');
      onAuthenticated(data.token);
    } catch {
      setErrorMsg('Unable to verify password right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangeError(null);
    setChangeSuccess(null);
    if (newPassword.length < 6) {
      setChangeError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setChangeError('New passwords do not match.');
      return;
    }
    if (!adminToken) return;

    setChangingPass(true);
    try {
      const resp = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ storeId, currentPassword, newPassword }),
      });
      const data = (await resp.json()) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        setChangeError(data.error || 'Could not update password.');
        return;
      }
      onAuthenticated(data.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setChangeSuccess('Owner password updated securely.');
      setTimeout(() => {
        setShowChangeModal(false);
        setChangeSuccess(null);
      }, 1200);
    } catch {
      setChangeError('Unable to reach server.');
    } finally {
      setChangingPass(false);
    }
  };

  if (loadingStatus && !adminToken) {
    return (
      <main className="flex-1 flex items-center justify-center p-page-margin pb-24 md:pb-10">
        <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Checking Owner Admin lock...
        </p>
      </main>
    );
  }

  if (!adminToken) {
    return (
      <main className="flex-1 flex items-center justify-center p-page-margin pb-24 md:pb-10">
        <section
          aria-label="Owner Admin Panel Lock"
          className="w-full max-w-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
        >
          <div className="flex items-center gap-gutter-sm">
            <div className="w-11 h-11 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                {configured ? 'lock' : 'shield_lock'}
              </span>
            </div>
            <div>
              <h2 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                {configured ? 'Owner Admin Panel Locked' : 'Set Owner Admin Password'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {configured
                  ? `Enter owner password to view ${storeName} sales, net profit, expenses & staff controls.`
                  : `Create a private owner password to protect ${storeName} profit reports, expenses & team permissions.`}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded px-gutter-md py-gutter-sm bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
            >
              {errorMsg}
            </div>
          )}

          <form
            onSubmit={configured ? handleUnlock : handleClaimPassword}
            className="flex flex-col gap-gutter-sm"
          >
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">
                {configured ? 'Owner Password' : 'Create Owner Password (min 6 chars)'}
              </span>
              <div className="relative flex items-center">
                <input
                  required
                  type={showPass ? 'text' : 'password'}
                  autoComplete={configured ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password..."
                  className="w-full min-h-11 pl-gutter-sm pr-11 rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-2 w-8 h-8 rounded flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    {showPass ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </label>

            {!configured && (
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm">Confirm Owner Password</span>
                <input
                  required
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password..."
                  className="w-full min-h-11 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md focus:border-light-primary focus:outline-none"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 mt-gutter-xs rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-gutter-xs"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                {configured ? 'lock_open' : 'verified_user'}
              </span>
              <span>
                {submitting
                  ? 'Verifying...'
                  : configured
                    ? 'Unlock Admin Panel'
                    : 'Set Password & Unlock'}
              </span>
            </button>
          </form>

          <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Cashier billing counter (POS) stays open while owner financial data stays locked.
          </p>
        </section>
      </main>
    );
  }

  return (
    <>
      {children({
        openChangePassword: () => {
          setChangeError(null);
          setChangeSuccess(null);
          setShowChangeModal(true);
        },
        lockPanel: onLock,
        envOverride,
      })}

      {showChangeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-gutter-md">
          <form
            onSubmit={handleChangePassword}
            className="w-full max-w-sm rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
          >
            <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
              Change Owner Password
            </h3>

            {changeError && (
              <div
                role="alert"
                className="rounded px-gutter-sm py-gutter-xs bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-body text-body-md"
              >
                {changeError}
              </div>
            )}

            {changeSuccess && (
              <div
                role="status"
                className="rounded px-gutter-sm py-gutter-xs bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container font-body text-body-md"
              >
                {changeSuccess}
              </div>
            )}

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Current Password</span>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">New Password (min 6 chars)</span>
              <input
                required
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm">Confirm New Password</span>
              <input
                required
                type="password"
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                className="min-h-10 px-gutter-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md"
              />
            </label>

            <div className="grid grid-cols-2 gap-gutter-sm">
              <button
                type="button"
                onClick={() => setShowChangeModal(false)}
                className="min-h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={changingPass}
                className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm disabled:opacity-60"
              >
                {changingPass ? 'Saving...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
