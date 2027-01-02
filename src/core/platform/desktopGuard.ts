/**
 * Checks whether a DOM event target is a text-editable form control or `contenteditable` node.
 *
 * @param  target
 *         Event target node.
 * @returns `true` if the target accepts keyboard text entry.
 */
export function isEditableElement(target: EventTarget | null): target is HTMLElement {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  if (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) {
    return !target.disabled && !target.readOnly;
  }
  if (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) {
    const type = (target.type || 'text').toLowerCase();
    const textTypes = ['text', 'search', 'url', 'tel', 'email', 'password', 'number'];
    return textTypes.includes(type) && !target.disabled && !target.readOnly;
  }
  return target.isContentEditable;
}

/**
 * Checks whether a DOM event target lies inside a region where text selection is allowed
 * (inputs, code blocks, or containers marked `data-selectable="true"`).
 *
 * @param  target
 *         Event target node.
 * @returns `true` if text selection should be permitted.
 */
export function isSelectableElement(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) return false;
  if (isEditableElement(target)) return true;
  return Boolean(
    target.closest('[data-selectable="true"], .select-text, pre, code, input, textarea')
  );
}

/**
 * Checks whether a DOM event target is an interactive widget requiring native focus/click handling.
 *
 * @param  target
 *         Event target node.
 * @returns `true` if the target is an interactive control.
 */
export function isInteractiveControlElement(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, select, option, label, summary, [role="button"], [role="tab"], [data-tauri-drag-region]'
    )
  );
}

/**
 * Clamps a floating context menu's `(x, y)` anchor inside the active viewport.
 *
 * @param  x
 *         Desired left coordinate in viewport pixels.
 * @param  y
 *         Desired top coordinate in viewport pixels.
 * @param  menuWidth
 *         Measured or estimated menu width in pixels.
 * @param  menuHeight
 *         Measured or estimated menu height in pixels.
 * @param  viewportWidth
 *         Current viewport width (`window.innerWidth`).
 * @param  viewportHeight
 *         Current viewport height (`window.innerHeight`).
 * @param  padding
 *         Minimum margin from viewport edges in pixels (default `8`).
 * @returns Clamped `{ left, top }` coordinates.
 */
export function clampMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 8
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportWidth - menuWidth - padding);
  const maxTop = Math.max(padding, viewportHeight - menuHeight - padding);
  return {
    left: Math.min(Math.max(padding, x), maxLeft),
    top: Math.min(Math.max(padding, y), maxTop),
  };
}

/**
 * Normalized mouse event flags evaluated by {@link shouldPreventMouseDownDefault}.
 */
export interface MouseDownGuardInput {
  button: number;
  detail: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isSelectableTarget: boolean;
  isEditableTarget: boolean;
  isInteractiveControl: boolean;
}

/**
 * Determines whether a `mousedown` event's default browser behavior should be suppressed
 * to maintain native desktop application ergonomics.
 *
 * @param  input
 *         Normalized pointer button and target classification flags.
 * @returns `true` if `event.preventDefault()` should be called.
 */
export function shouldPreventMouseDownDefault(input: MouseDownGuardInput): boolean {
  if (input.button === 1 || input.button === 3 || input.button === 4) {
    return true;
  }
  if (input.button === 0 && !input.isSelectableTarget && !input.isEditableTarget) {
    if (input.detail >= 2 || input.shiftKey) return true;
    if (!input.isInteractiveControl) return true;
  }
  return false;
}

/**
 * Normalized keyboard event flags inspected by {@link shouldBlockDesktopShortcut}.
 */
export interface ShortcutKeyInput {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Evaluation result returned by {@link shouldBlockDesktopShortcut}.
 */
export interface ShortcutDecision {
  blocked: boolean;
  reason?: string;
}

/**
 * Evaluates whether a keyboard shortcut should be suppressed to block browser DevTools,
 * View Source, Reload, and Back/Forward history navigation inside the desktop shell.
 *
 * @param  input
 *         Normalized keyboard event flags.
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

  if (mod && !input.shiftKey && !input.altKey) {
    if (key === 'u' || code === 'KeyU') {
      return { blocked: true, reason: 'view-source' };
    }
    if (key === 'r' || code === 'KeyR') {
      return { blocked: true, reason: 'browser-reload-r' };
    }
  }

  if (input.altKey && !mod && (key === 'arrowleft' || key === 'arrowright')) {
    return { blocked: true, reason: 'history-navigation' };
  }

  return { blocked: false };
}
