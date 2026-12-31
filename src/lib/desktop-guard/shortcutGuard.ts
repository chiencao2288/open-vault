/** Minimal keyboard event descriptor inspected by {@link shouldBlockDesktopShortcut}. */
export interface ShortcutKeyInput {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Result returned by {@link shouldBlockDesktopShortcut}. */
export interface ShortcutDecision {
  blocked: boolean;
  reason?: string;
}

/**
 * Evaluates whether a keyboard shortcut should be suppressed to keep VaultShell
 * behaving like a native desktop shell (blocking browser DevTools, View Source,
 * Reload, and Back/Forward navigation hotkeys while preserving app/editor keys).
 *
 * @param input - Normalized keyboard event flags.
 * @returns Decision indicating whether the shortcut must be prevented.
 */
export function shouldBlockDesktopShortcut(input: ShortcutKeyInput): ShortcutDecision {
  const key = (input.key || '').toLowerCase();
  const code = input.code || '';
  const mod = input.ctrlKey || input.metaKey;

  if (key === 'f12' || code === 'F12') {
    return { blocked: true, reason: 'devtools-f12' };
  }
  if (key === 'f5' || code === 'F5') {
    return { blocked: true, reason: 'browser-reload-f5' };
  }

  // Ctrl/Cmd + Shift + I / J / C / K (DevTools / Inspector / Console)
  if (mod && input.shiftKey && !input.altKey) {
    if (
      key === 'i' ||
      key === 'j' ||
      key === 'c' ||
      key === 'k' ||
      code === 'KeyI' ||
      code === 'KeyJ' ||
      code === 'KeyC' ||
      code === 'KeyK'
    ) {
      return { blocked: true, reason: 'devtools-combo' };
    }
  }

  // macOS Option + Cmd + I / J / C / U
  if (input.metaKey && input.altKey && !input.ctrlKey) {
    if (
      key === 'i' ||
      key === 'j' ||
      key === 'c' ||
      key === 'u' ||
      code === 'KeyI' ||
      code === 'KeyJ' ||
      code === 'KeyC' ||
      code === 'KeyU'
    ) {
      return { blocked: true, reason: 'devtools-mac-alt-combo' };
    }
  }

  // Ctrl/Cmd + U (View Source) & Ctrl/Cmd + R (Browser Reload)
  if (mod && !input.shiftKey && !input.altKey) {
    if (key === 'u' || code === 'KeyU') {
      return { blocked: true, reason: 'view-source' };
    }
    if (key === 'r' || code === 'KeyR') {
      return { blocked: true, reason: 'browser-reload-r' };
    }
  }

  // Alt + Left / Right (Browser history navigation)
  if (input.altKey && !mod && (key === 'arrowleft' || key === 'arrowright')) {
    return { blocked: true, reason: 'history-navigation' };
  }

  return { blocked: false };
}
