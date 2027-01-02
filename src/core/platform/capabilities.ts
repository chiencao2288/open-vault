import { ref, type Ref } from 'vue';
import type { PlatformCapabilities } from '../types';

/**
 * Minimal typed surface for Tauri v2's injected global IPC bridge (`window.__TAURI_INTERNALS__`).
 */
export interface TauriInternalsBridge {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

/**
 * Retrieves Tauri v2's global IPC bridge when executing inside a native Tauri webview.
 *
 * @returns Active {@link TauriInternalsBridge} handle or `null` in standard web browsers.
 */
export function getTauriInternals(): TauriInternalsBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternalsBridge };
  return w.__TAURI_INTERNALS__ ?? null;
}

/**
 * Checks whether Open Vault is currently running inside a Tauri v2 native container.
 *
 * @returns `true` if Tauri internals are present on `window`.
 */
export function isTauriRuntime(): boolean {
  return getTauriInternals() !== null;
}

function defaultWebCapabilities(): PlatformCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  return {
    platform: isMobile ? 'mobile-web' : 'web',
    isMobile,
    supportsWindowControls: false,
    supportsEmbeddedBrowser: false,
  };
}

const capabilitiesRef: Ref<PlatformCapabilities> = ref<PlatformCapabilities>(
  isTauriRuntime()
    ? {
        platform: 'desktop',
        isMobile: false,
        supportsWindowControls: true,
        supportsEmbeddedBrowser: true,
      }
    : defaultWebCapabilities()
);

let capabilitiesLoaded = false;

/**
 * Queries the Rust backend's `platform_capabilities` command (or web fallback)
 * and updates the shared reactive capabilities state.
 *
 * @returns Resolved {@link PlatformCapabilities}.
 */
export async function detectPlatformCapabilities(): Promise<PlatformCapabilities> {
  const tauri = getTauriInternals();
  if (!tauri) {
    const webCaps = defaultWebCapabilities();
    capabilitiesRef.value = webCaps;
    capabilitiesLoaded = true;
    return webCaps;
  }

  try {
    const nativeCaps = await tauri.invoke<PlatformCapabilities>('platform_capabilities');
    capabilitiesRef.value = {
      platform: String(nativeCaps.platform || 'desktop'),
      isMobile: Boolean(nativeCaps.isMobile),
      supportsWindowControls: Boolean(nativeCaps.supportsWindowControls),
      supportsEmbeddedBrowser: Boolean(nativeCaps.supportsEmbeddedBrowser),
    };
  } catch {
    // Keep desktop Tauri defaults if backend probe fails
  }
  capabilitiesLoaded = true;
  return capabilitiesRef.value;
}

/**
 * Returns the shared reactive {@link PlatformCapabilities} ref, kicking off
 * backend detection lazily on first access.
 *
 * @returns Reactive ref holding current platform capabilities.
 */
export function usePlatformCapabilities(): Ref<PlatformCapabilities> {
  if (!capabilitiesLoaded && typeof window !== 'undefined') {
    void detectPlatformCapabilities();
  }
  return capabilitiesRef;
}
