import { useEffect, useState } from 'react';
import {
  isDesktopSiteModeActive,
  isIOSDevice,
  isTouchPhoneDevice,
  type DeviceViewportSnapshot,
} from '../domain/pwaDetection';
import * as db from './db';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type Listener = () => void;

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
let initialized = false;
const listeners = new Set<Listener>();

function emitChange() {
  listeners.forEach((fn) => fn());
}

export function initPwaListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    installedInSession = true;
    deferredInstallPrompt = null;
    emitChange();
  });
}

function getDeviceSnapshot(): DeviceViewportSnapshot {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      userAgent: '',
      pointerCoarse: false,
      screenWidth: 0,
      innerWidth: 0,
    };
  }
  const nav = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };
  return {
    userAgent: navigator.userAgent || '',
    userAgentDataMobile: nav.userAgentData?.mobile,
    pointerCoarse:
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)').matches
        : false,
    screenWidth: window.screen?.width ?? 0,
    innerWidth: window.innerWidth ?? 0,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    platform: navigator.platform ?? '',
  };
}

export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const displayModeStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayModeStandalone || iosStandalone || installedInSession;
}

export function usePwaInstallBanner() {
  const [, setTick] = useState(0);
  const [dismissed, setDismissed] = useState(() => db.isInstallBannerDismissed());

  useEffect(() => {
    initPwaListeners();
    const update = () => setTick((t) => t + 1);
    listeners.add(update);

    const standaloneMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    standaloneMql?.addEventListener?.('change', update);
    window.addEventListener('resize', update);

    return () => {
      listeners.delete(update);
      standaloneMql?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const snap = getDeviceSnapshot();
  const isPhone = isTouchPhoneDevice(snap);
  const isIOS = isIOSDevice(snap.userAgent, snap.platform, snap.maxTouchPoints);
  const standalone = isRunningStandalone();
  const canPromptInstall = Boolean(deferredInstallPrompt);

  const shouldShow = !standalone && !dismissed && (isPhone || isIOS);

  const triggerInstall = async () => {
    if (!deferredInstallPrompt) return false;
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      installedInSession = true;
      deferredInstallPrompt = null;
      emitChange();
      return true;
    }
    return false;
  };

  const dismiss = () => {
    db.dismissInstallBanner();
    setDismissed(true);
  };

  return {
    shouldShow,
    isIOS,
    canPromptInstall,
    triggerInstall,
    dismiss,
  };
}

export function useDesktopSiteModeBanner() {
  const [isDesktopSite, setIsDesktopSite] = useState(() =>
    isDesktopSiteModeActive(getDeviceSnapshot()),
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const check = () => {
      const next = isDesktopSiteModeActive(getDeviceSnapshot());
      setIsDesktopSite(next);
    };

    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  return {
    shouldShow: isDesktopSite && !dismissed,
    dismiss: () => setDismissed(true),
  };
}
