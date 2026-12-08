import { AlertTriangle, Download, Share, Smartphone, X } from 'lucide-react';
import { useDesktopSiteModeBanner, usePwaInstallBanner } from '../services/pwa';

export function DesktopModeBanner() {
  const { shouldShow, dismiss } = useDesktopSiteModeBanner();

  if (!shouldShow) return null;

  return (
    <div
      role="alert"
      className="no-print border-b border-amber-300 bg-amber-50 px-4 py-3 text-amber-950"
    >
      <div className="mx-auto flex max-w-6xl items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs sm:text-sm leading-snug">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>
            Your browser is showing the desktop version. Turn off &lsquo;Desktop site&rsquo; in
            your browser menu (Chrome: ⋮ menu → untick Desktop site; Safari: aA → Request Mobile
            Website).
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss desktop site warning"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-amber-800 hover:bg-amber-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function InstallAppBanner() {
  const { shouldShow, isIOS, canPromptInstall, triggerInstall, dismiss } =
    usePwaInstallBanner();

  if (!shouldShow) return null;

  return (
    <div
      role="region"
      aria-label="Install TJ Wang"
      className="no-print rounded-lg border border-teal-200 bg-white px-4 py-3 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <img
            src="https://tjwang.com.my/assets/TJW-Logo-50thAnniversary.png"
            alt="TJ Wang"
            referrerPolicy="no-referrer"
            className="h-8 w-auto object-contain shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Smartphone className="h-4 w-4 shrink-0 text-teal-800" />
              <span>Install TJ Wang on your phone for the best experience</span>
            </div>
            {isIOS ? (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-600">
                <Share className="h-3.5 w-3.5 shrink-0 text-teal-800" />
                <span>Tap Share, then Add to Home Screen</span>
              </p>
            ) : !canPromptInstall ? (
              <p className="mt-0.5 text-xs text-slate-600">
                Open your browser menu (⋮) and tap Add to Home screen
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canPromptInstall && (
            <button
              type="button"
              onClick={() => void triggerInstall()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-teal-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-950"
            >
              <Download className="h-3.5 w-3.5" />
              Install
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss install banner"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
