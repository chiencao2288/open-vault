const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Checks whether an element is hidden from layout or assistive tech (e.g. `hidden`,
 * `aria-hidden="true"`, Tailwind `.hidden`, or `display: none` / `visibility: hidden`).
 *
 * @param  el
 *         Candidate focusable element.
 * @returns `true` if the element is visibly focusable.
 */
export function isElementVisiblyFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.tabIndex < 0) return false;
  if (el.classList?.contains('hidden')) return false;
  if (typeof el.closest === 'function' && el.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/**
 * Returns all visible, keyboard-focusable elements inside `container` in DOM order.
 *
 * @param  container
 *         Root modal or overlay element.
 * @returns Ordered list of focusable {@link HTMLElement} descendants.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => isElementVisiblyFocusable(el));
}

/**
 * Restores keyboard focus to a previously focused element when it is still mounted in the DOM.
 *
 * @param  el
 *         Previously focused {@link HTMLElement}, or `null`.
 */
export function restoreFocusSafe(el: HTMLElement | null | undefined): void {
  if (!el || !el.isConnected) return;
  if (!isElementVisiblyFocusable(el)) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
}

/**
 * Returns `true` when the user has requested reduced motion via OS/browser preferences.
 *
 * @returns Whether `(prefers-reduced-motion: reduce)` currently matches.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Computes the next focus target index when cycling `Tab` / `Shift+Tab` inside a modal container.
 *
 * @param  currentIndex
 *         Index of the currently focused element in the focusable list (`-1` if outside).
 * @param  count
 *         Total number of focusable elements.
 * @param  shiftKey
 *         Whether `Shift` is held (backward traversal).
 * @returns Next focus index, or `-1` when `count <= 0`.
 */
export function resolveNextFocusIndex(
  currentIndex: number,
  count: number,
  shiftKey: boolean
): number {
  if (count <= 0) return -1;
  if (shiftKey) {
    return currentIndex <= 0 ? count - 1 : currentIndex - 1;
  }
  return currentIndex < 0 || currentIndex >= count - 1 ? 0 : currentIndex + 1;
}

/**
 * Traps `Tab` and `Shift+Tab` focus traversal within `container`.
 *
 * @param  container
 *         Active modal container element.
 * @param  event
 *         Keyboard event originating from inside the modal.
 * @returns `true` if focus was wrapped and the default browser tabbing was prevented.
 */
export function trapFocusInContainer(
  container: HTMLElement | null,
  event: KeyboardEvent
): boolean {
  if (!container || event.key !== 'Tab') return false;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    return true;
  }

  const active = document.activeElement as HTMLElement | null;
  const currentIndex = active ? focusables.indexOf(active) : -1;

  if (currentIndex === -1) {
    event.preventDefault();
    const targetIndex = resolveNextFocusIndex(-1, focusables.length, event.shiftKey);
    focusables[targetIndex]?.focus();
    return true;
  }

  const isWrappingBackward = event.shiftKey && currentIndex === 0;
  const isWrappingForward = !event.shiftKey && currentIndex === focusables.length - 1;
  if (isWrappingBackward || isWrappingForward) {
    event.preventDefault();
    const nextIndex = resolveNextFocusIndex(currentIndex, focusables.length, event.shiftKey);
    focusables[nextIndex]?.focus();
    return true;
  }

  return false;
}
