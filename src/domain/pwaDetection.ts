export const INSTALL_BANNER_DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

export interface DeviceViewportSnapshot {
  userAgent: string;
  userAgentDataMobile?: boolean;
  pointerCoarse: boolean;
  screenWidth: number;
  innerWidth: number;
  maxTouchPoints?: number;
  platform?: string;
}

export function isTouchPhoneDevice(snapshot: DeviceViewportSnapshot): boolean {
  if (snapshot.userAgentDataMobile === true) {
    return true;
  }
  return snapshot.pointerCoarse && snapshot.screenWidth > 0 && snapshot.screenWidth <= 820;
}

export function isDesktopSiteModeActive(snapshot: DeviceViewportSnapshot): boolean {
  if (!isTouchPhoneDevice(snapshot)) {
    return false;
  }
  if (snapshot.screenWidth <= 0) {
    return false;
  }
  return snapshot.innerWidth > 1.4 * snapshot.screenWidth;
}

export function isIOSDevice(
  userAgent: string,
  platform = '',
  maxTouchPoints = 0,
): boolean {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) {
    return true;
  }
  // iPadOS Safari in Desktop mode reports Macintosh with touch points
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

export function isInstallDismissalActive(
  dismissedUntilMs: number | null,
  nowMs: number = Date.now(),
): boolean {
  return dismissedUntilMs !== null && Number.isFinite(dismissedUntilMs) && dismissedUntilMs > nowMs;
}
