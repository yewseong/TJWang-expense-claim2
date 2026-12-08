export interface DeviceViewportSnapshot {
  userAgent: string;
  userAgentDataMobile?: boolean;
  pointerCoarse: boolean;
  screenWidth: number;
  innerWidth: number;
  maxTouchPoints?: number;
  platform?: string;
}

export const DEFAULT_VIEWPORT_CONTENT =
  'width=device-width, initial-scale=1, viewport-fit=cover';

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

/**
 * Computes the silent viewport meta content string.
 * When a touch phone loads with "Desktop site" active, lock the viewport width
 * to screen.width so mobile layout renders naturally without prompts.
 */
export function buildViewportMetaContent(snapshot: DeviceViewportSnapshot): string {
  if (isTouchPhoneDevice(snapshot) && isDesktopSiteModeActive(snapshot) && snapshot.screenWidth > 0) {
    return `width=${Math.round(snapshot.screenWidth)}, initial-scale=1, viewport-fit=cover`;
  }
  return DEFAULT_VIEWPORT_CONTENT;
}
