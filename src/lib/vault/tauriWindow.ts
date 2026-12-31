import { getTauriInternals } from './tauriAdapter';

/**
 * Minimizes the active Tauri desktop window.
 *
 * @returns Promise resolving once the OS minimize request completes.
 */
export async function minimizeTauriWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_minimize');
}

/**
 * Toggles the active Tauri desktop window between maximized and restored states.
 *
 * @returns Promise resolving to the new maximized boolean state.
 */
export async function toggleMaximizeTauriWindow(): Promise<boolean> {
  const tauri = getTauriInternals();
  if (!tauri) return false;
  return tauri.invoke<boolean>('window_toggle_maximize');
}

/**
 * Queries whether the active Tauri desktop window is currently maximized.
 *
 * @returns Promise resolving to `true` when maximized.
 */
export async function isTauriWindowMaximized(): Promise<boolean> {
  const tauri = getTauriInternals();
  if (!tauri) return false;
  return tauri.invoke<boolean>('window_is_maximized');
}

/**
 * Closes the active Tauri desktop window.
 *
 * @returns Promise resolving once the close command is dispatched.
 */
export async function closeTauriWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_close');
}

/**
 * Begins an OS-native drag move operation on the frameless Tauri window.
 *
 * @returns Promise resolving once drag initiation completes.
 */
export async function startDraggingTauriWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_start_dragging');
}

/**
 * Switches the Tauri desktop window between compact launcher mode and full workspace mode.
 *
 * @param mode - Target window layout mode (`'launcher'` or `'workspace'`).
 * @returns Promise resolving once the native window dimensions have been updated.
 */
export async function setTauriWindowMode(mode: 'launcher' | 'workspace'): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_set_mode', { mode });
}

/**
 * Opens (or focuses if already open) the dedicated native Tauri Settings window.
 *
 * @param tab - Optional initial settings tab identifier (`'general'`, `'plugins'`, or `'plugin:<id>'`).
 * @param themeHint - Optional current base mode and background hex to eliminate initial paint flash.
 */
export async function openTauriSettingsWindow(
  tab = 'general',
  themeHint?: { mode: 'dark' | 'light'; bgHex: string }
): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('open_settings_window', {
    tab,
    mode: themeHint?.mode ?? null,
    bgHex: themeHint?.bgHex ?? null,
  });
}

/**
 * Reveals the current Tauri window after its initial styled frame is painted.
 */
export async function showTauriWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('window_show');
}

/**
 * Closes the dedicated native Tauri Settings window if it is open.
 */
export async function closeTauriSettingsWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('close_settings_window');
}

/**
 * Brings the main VaultShell window back into focus.
 */
export async function focusTauriMainWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('focus_main_window');
}

/**
 * Opens (or focuses if already open) the dedicated native Tauri Vault Launcher window.
 */
export async function openTauriLauncherWindow(
  themeHint?: { mode: 'dark' | 'light'; bgHex: string }
): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('open_launcher_window', {
    mode: themeHint?.mode ?? null,
    bgHex: themeHint?.bgHex ?? null,
  });
}

/**
 * Closes the dedicated native Tauri Vault Launcher window if it is open.
 */
export async function closeTauriLauncherWindow(): Promise<void> {
  const tauri = getTauriInternals();
  if (!tauri) return;
  await tauri.invoke<void>('close_launcher_window');
}

/**
 * Reads the current document theme hint (`mode` & `--vs-bg-app`) for flash-free child windows.
 */
export function getCurrentThemeHint(): { mode: 'dark' | 'light'; bgHex: string } {
  const mode: 'dark' | 'light' =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';
  const bgHex =
    typeof window !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--vs-bg-app').trim() ||
        (mode === 'light' ? '#ffffff' : '#1f1f1f')
      : '#1f1f1f';
  return { mode, bgHex };
}

/**
 * Checks whether the current webview is running as the standalone Settings window.
 */
export function isSettingsWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('window') === 'settings';
}

/**
 * Checks whether the current webview is running as the standalone Vault Launcher window.
 */
export function isLauncherWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('window') === 'launcher';
}

/**
 * Reads the requested initial Settings tab from the standalone window query string.
 */
export function getInitialSettingsTab(): string {
  if (typeof window === 'undefined') return 'general';
  return new URLSearchParams(window.location.search).get('tab') || 'general';
}
