import {
  buildViewportMetaContent,
  type DeviceViewportSnapshot,
} from '../domain/pwaDetection';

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

export function applyAdaptiveViewport(): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector('meta[name="viewport"]');
  if (!meta) return;
  const nextContent = buildViewportMetaContent(getDeviceSnapshot());
  if (meta.getAttribute('content') !== nextContent) {
    meta.setAttribute('content', nextContent);
  }
}

let viewportListenersInstalled = false;

export function installAdaptiveViewportSync(): void {
  applyAdaptiveViewport();
  if (viewportListenersInstalled || typeof window === 'undefined') return;
  viewportListenersInstalled = true;
  window.addEventListener('resize', applyAdaptiveViewport);
  window.addEventListener('orientationchange', applyAdaptiveViewport);
}
