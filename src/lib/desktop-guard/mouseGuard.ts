/** Minimal mouse event descriptor evaluated by {@link shouldPreventMouseDownDefault}. */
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
 * Determines whether a `mousedown` event's default browser behavior should be
 * suppressed (such as middle-click auto-scroll, side-button history navigation,
 * or accidental chrome text selection).
 *
 * @param input - Normalized pointer button and target classification flags.
 * @returns `true` if `event.preventDefault()` should be called.
 */
export function shouldPreventMouseDownDefault(input: MouseDownGuardInput): boolean {
  // Middle button (auto-scroll) & mouse back/forward side buttons
  if (input.button === 1 || input.button === 3 || input.button === 4) {
    return true;
  }

  // Primary click on non-selectable UI chrome
  if (input.button === 0 && !input.isSelectableTarget && !input.isEditableTarget) {
    if (input.detail >= 2 || input.shiftKey) return true;
    if (!input.isInteractiveControl) return true;
  }

  return false;
}
