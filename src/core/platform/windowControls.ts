import { getTauriInternals } from './capabilities';

/**
 * Minimizes the single native Tauri application window.
 */
export async function minimizeWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_minimize');
}

/**
 * Toggles maximized state on the single native Tauri window.
 *
 * @returns Promise resolving to the new maximized boolean state.
 */
export async function toggleMaximizeWindow(): Promise<boolean> {
  const tauri = getTauriInternals();
  if (!tauri) return false;
  return tauri.invoke<boolean>('window_toggle_maximize');
}

/**
 * Queries whether the native Tauri window is currently maximized.
 *
 * @returns Promise resolving to `true` when maximized.
 */
export async function isWindowMaximized(): Promise<boolean> {
  const tauri = getTauriInternals();
  if (!tauri) return false;
  return tauri.invoke<boolean>('window_is_maximized');
}

/**
 * Closes the single native Tauri application window.
 */
export async function closeWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_close');
}

/**
 * Initiates an OS-native window drag gesture from the custom frameless titlebar.
 */
export async function startDraggingWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_start_dragging');
}

/** Supported edge/corner resize directions for frameless desktop windows. */
export type WindowResizeDirection =
  | 'North'
  | 'South'
  | 'East'
  | 'West'
  | 'NorthEast'
  | 'NorthWest'
  | 'SouthEast'
  | 'SouthWest';

/**
 * Initiates an OS-native edge or corner resize drag gesture on frameless desktop windows
 * via Tauri's `core:window` plugin (`startResizeDragging`).
 *
 * @param  direction
 *         Target edge or corner handle being dragged.
 */
export async function startResizeDraggingWindow(direction: WindowResizeDirection): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startResizeDragging(direction);
}

/**
 * Resizes and centers the single native window to match `'launcher'` or `'workspace'` layout mode.
 *
 * @param  mode
 *         Target single-window layout mode (`'launcher'` or `'workspace'`).
 */
export async function setWindowMode(mode: 'launcher' | 'workspace'): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke<void>('window_set_mode', { mode });
  } catch {
    // Ignore on platforms where window resizing is not supported (e.g. mobile)
  }
}

/**
 * Opens an external `http(s)` URL using the host operating system's default browser.
 *
 * @param  url
 *         Absolute URL to launch externally.
 */
export async function openExternalUrl(url: string): Promise<void> {
  const tauri = getTauriInternals();
  if (tauri) {
    await tauri.invoke<void>('open_external_url', { url });
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

// ============================================================================
// Embedded Native Browser Child Webview Bridge
// ============================================================================

/**
 * Bounding rectangle in logical viewport pixels for an embedded browser child webview.
 */
export interface EmbeddedBrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Native embedded browser engine & Ad/Tracker Shield configuration passed to
 * Tauri's `browser_configure` IPC command.
 */
export interface BrowserEngineConfig {
  /** Master toggle for native ad & tracker blocking across embedded webviews. */
  adblockEnabled: boolean;
  /** Enables the built-in EasyList ad-blocking ruleset. */
  easyListEnabled: boolean;
  /** Enables the built-in EasyPrivacy tracker-blocking ruleset. */
  easyPrivacyEnabled: boolean;
  /** Enables cosmetic DOM hiding of ad banners and placeholders. */
  cosmeticFilteringEnabled: boolean;
  /** Blocks unsolicited pop-up windows spawned by embedded pages. */
  blockPopups: boolean;
  /** Enables ephemeral private browsing sessions without persistent cookies/storage. */
  incognito: boolean;
  /** Optional custom User-Agent override (`null` uses the host system default). */
  userAgent: string | null;
  /** Hostnames where the Ad/Tracker Shield is temporarily paused. */
  allowlistedDomains: string[];
  /** User-authored custom uBlock / EasyList filter lines. */
  customRules: string;
  /** Enabled remote filter list subscription URLs cached locally on disk. */
  filterListUrls: string[];
}

/**
 * Metadata returned by `browser_fetch_filter_list` after downloading and caching
 * a remote EasyList / uBlock / Hosts filter list.
 */
export interface FilterListFetchResult {
  /** Normalized source subscription URL. */
  url: string;
  /** Extracted `! Title:` header or hostname/filename fallback. */
  title: string;
  /** Number of effective blocking/cosmetic rules parsed from the list. */
  ruleCount: number;
  /** Downloaded file size in bytes. */
  bytes: number;
  /** Unix epoch timestamp in milliseconds when the list was cached. */
  updatedAt: number;
}

/**
 * Pushes updated embedded browser engine and Ad/Tracker Shield settings to the
 * native Tauri backend (`browser_configure`).
 *
 * @param  config
 *         Full {@link BrowserEngineConfig} payload applied to active and future sessions.
 */
export async function configureEmbeddedBrowser(config: BrowserEngineConfig): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_configure', { config });
}

/**
 * Downloads and caches a remote EasyList / uBlock / Hosts filter list via Rust's
 * SSRF-protected HTTP client (up to 12 MiB).
 *
 * @param  url
 *         Remote `http://` or `https://` filter list URL.
 * @returns Parsed {@link FilterListFetchResult} metadata.
 */
export async function fetchBrowserFilterList(url: string): Promise<FilterListFetchResult> {
  const tauri = getTauriInternals();
  if (!tauri) {
    throw new Error('Downloading remote filter lists requires the native Open Vault app.');
  }
  return tauri.invoke<FilterListFetchResult>('browser_fetch_filter_list', { url });
}

/**
 * Deletes the locally cached filter list file for a removed subscription URL.
 *
 * @param  url
 *         Subscription URL to remove from disk cache.
 */
export async function deleteBrowserFilterList(url: string): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke<void>('browser_delete_filter_list', { url });
  } catch {
    // Ignore cleanup errors for missing cache files
  }
}

/**
 * Navigates (or creates) an embedded native child webview for a Browser virtual tab.
 *
 * @param  params
 *         Session ID, target URL, viewport bounds, and initial visibility flag.
 */
export async function navigateEmbeddedBrowser(params: {
  sessionId: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_navigate', params);
}

/**
 * Updates the viewport position and dimensions of an active embedded browser child webview.
 *
 * @param  sessionId
 *         Target browser tab session identifier.
 * @param  bounds
 *         Updated viewport bounds in CSS pixels.
 */
export async function setEmbeddedBrowserBounds(
  sessionId: string,
  bounds: EmbeddedBrowserBounds
): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_set_bounds', { sessionId, ...bounds });
}

/**
 * Toggles visibility of a single embedded browser child webview.
 *
 * @param  sessionId
 *         Target browser tab session identifier.
 * @param  visible
 *         Whether the child webview should be visible on screen.
 */
export async function setEmbeddedBrowserVisible(
  sessionId: string,
  visible: boolean
): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_set_visible', { sessionId, visible });
}

/**
 * Hides all native embedded browser child webviews immediately so in-window overlays
 * (Settings, Launcher Modal, Command Palette, Dialogs, Context Menus) are never obscured.
 */
export async function hideAllEmbeddedBrowsers(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke<void>('browser_hide_all');
  } catch {
    // Ignore when embedded browser is unsupported or inactive
  }
}

/**
 * Reloads the current page inside an embedded browser session.
 *
 * @param  sessionId
 *         Target browser tab session identifier.
 */
export async function reloadEmbeddedBrowser(sessionId: string): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_reload', { sessionId });
}

/**
 * Navigates back or forward in an embedded browser session's history stack.
 *
 * @param  sessionId
 *         Target browser tab session identifier.
 * @param  direction
 *         History direction (`'back'` or `'forward'`).
 */
export async function navigateEmbeddedBrowserHistory(
  sessionId: string,
  direction: 'back' | 'forward'
): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('browser_nav_history', { sessionId, direction });
}

/**
 * Closes and destroys a single embedded browser child webview.
 *
 * @param  sessionId
 *         Target browser tab session identifier.
 */
export async function closeEmbeddedBrowser(sessionId: string): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke<void>('browser_close', { sessionId });
  } catch {
    // Ignore if already closed
  }
}

/**
 * Closes and destroys every active embedded browser child webview (e.g. on Vault close).
 */
export async function closeAllEmbeddedBrowsers(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  try {
    await tauri.invoke<void>('browser_close_all');
  } catch {
    // Ignore when unsupported
  }
}
