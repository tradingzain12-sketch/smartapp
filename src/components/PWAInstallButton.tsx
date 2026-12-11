import { useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const shareUrl =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://ais-pre-4nigvttjxwjfwfgsrkgqlt-1031728635097.asia-east1.run.app';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2400);
    } catch {
      setCopiedUrl(false);
    }
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      {isInstallable ? (
        <button
          type="button"
          onClick={install}
          className={`inline-flex items-center justify-center gap-1.5 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm hover:opacity-90 transition-opacity shrink-0 ${
            compact ? 'h-9 px-gutter-sm' : 'min-h-10 px-gutter-md'
          }`}
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            install_mobile
          </span>
          <span className="whitespace-nowrap">{compact ? 'Install' : 'Install Free App'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          title="100% Free Android App & APK Guide"
          className={`inline-flex items-center justify-center gap-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-primary dark:text-dark-primary font-label text-label-sm hover:bg-light-surface-container transition-colors shrink-0 ${
            compact ? 'h-9 px-gutter-sm' : 'min-h-10 px-gutter-md'
          }`}
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            {isIOS ? 'ios_share' : 'install_mobile'}
          </span>
          <span className="whitespace-nowrap">{compact ? 'Free App' : 'Free App / APK'}</span>
        </button>
      )}

      {showGuide && (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-gutter-md">
          <div className="w-full max-w-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-lowest border border-light-outline-variant dark:border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                100% Free Mobile App & APK
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface"
                aria-label="Close install guide"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {isIOS ? (
              <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-3 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                1. Tap the <strong>Share</strong> button in Safari toolbar.<br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
              </div>
            ) : (
              <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-3 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant flex flex-col gap-2.5">
                <p>
                  <strong>1. Free Instant Android App (Chrome WebAPK — Rs. 0):</strong><br />
                  Open the link below in Android Chrome, tap menu (<strong>⋮</strong>) →{' '}
                  <strong>Install App</strong>. Google Chrome automatically installs it like a real Android APK with Home icon, full-screen camera scanner & offline cache.
                </p>
                <p>
                  <strong>2. Free Shareable .APK File (GitHub Cloud Builder — Rs. 0):</strong><br />
                  This project already includes a free auto-builder. Save project to your free GitHub account → open{' '}
                  <strong>Actions → Build Free Android APK → Run workflow</strong> → download{' '}
                  <code>SMARTBIZ-Android-APK</code> (<code>app-debug.apk</code>) and share on WhatsApp!
                </p>
                <p>
                  <strong>3. Free Local PC CLI (Google Bubblewrap — Rs. 0):</strong><br />
                  Run <code>npx @bubblewrap/cli init</code> and <code>npx @bubblewrap/cli build</code> with your public URL — completely open-source & free.
                </p>
              </div>
            )}

            <div className="rounded border border-light-outline-variant dark:border-dark-outline-variant p-2.5 flex flex-col gap-2">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Tester App Link (Open in Mobile Chrome)
              </span>
              <code className="font-mono text-xs break-all text-light-on-surface dark:text-dark-on-surface bg-light-surface-container dark:bg-dark-surface-container px-2 py-1.5 rounded">
                {shareUrl}
              </code>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="min-h-10 rounded border border-light-primary text-light-primary dark:border-dark-primary dark:text-dark-primary font-label text-label-sm inline-flex items-center justify-center gap-1.5 hover:bg-light-primary/10"
              >
                <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
                  {copiedUrl ? 'check' : 'content_copy'}
                </span>
                <span>{copiedUrl ? 'Link Copied!' : 'Copy Free App Link'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="min-h-10 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-sm"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="no-print fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded bg-light-warning text-light-on-warning px-3 py-1.5 font-label text-label-sm shadow-lg"
    >
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      <span>Offline Mode — Local cache active</span>
    </div>
  );
}
