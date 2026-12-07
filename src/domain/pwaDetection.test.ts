import { describe, expect, it } from 'vitest';
import {
  INSTALL_BANNER_DISMISS_MS,
  isDesktopSiteModeActive,
  isInstallDismissalActive,
  isIOSDevice,
  isTouchPhoneDevice,
} from './pwaDetection';

describe('pwaDetection', () => {
  it('detects touch phone via userAgentData.mobile or coarse pointer <= 820px', () => {
    expect(
      isTouchPhoneDevice({
        userAgent: 'Mozilla/5.0',
        userAgentDataMobile: true,
        pointerCoarse: false,
        screenWidth: 1024,
        innerWidth: 980,
      }),
    ).toBe(true);

    expect(
      isTouchPhoneDevice({
        userAgent: 'Mozilla/5.0',
        pointerCoarse: true,
        screenWidth: 390,
        innerWidth: 390,
      }),
    ).toBe(true);

    expect(
      isTouchPhoneDevice({
        userAgent: 'Mozilla/5.0',
        pointerCoarse: false,
        screenWidth: 1440,
        innerWidth: 1440,
      }),
    ).toBe(false);
  });

  it('flags Desktop site mode only on touch phones when innerWidth > 1.4 * screen.width', () => {
    expect(
      isDesktopSiteModeActive({
        userAgent: 'Mozilla/5.0',
        pointerCoarse: true,
        screenWidth: 390,
        innerWidth: 980,
      }),
    ).toBe(true);

    expect(
      isDesktopSiteModeActive({
        userAgent: 'Mozilla/5.0',
        pointerCoarse: true,
        screenWidth: 390,
        innerWidth: 390,
      }),
    ).toBe(false);

    // Desktop browsers with wide window should never trigger
    expect(
      isDesktopSiteModeActive({
        userAgent: 'Mozilla/5.0',
        pointerCoarse: false,
        screenWidth: 1440,
        innerWidth: 2200,
      }),
    ).toBe(false);
  });

  it('detects iOS devices including Safari Desktop mode on touch Apple devices', () => {
    expect(isIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(
      true,
    );
    expect(isIOSDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0)).toBe(false);
  });

  it('evaluates 30-day dismissal window cleanly', () => {
    const now = 1_700_000_000_000;
    expect(isInstallDismissalActive(now + INSTALL_BANNER_DISMISS_MS, now)).toBe(true);
    expect(isInstallDismissalActive(now - 1, now)).toBe(false);
    expect(isInstallDismissalActive(null, now)).toBe(false);
  });
});
