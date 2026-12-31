/**
 * Checks whether a DOM event target is a text-editable form control or `contenteditable` node.
 *
 * @param target - Event target node.
 * @returns `true` if the target accepts keyboard text entry.
 */
export function isEditableElement(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  if (target instanceof HTMLInputElement) {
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
 * @param target - Event target node.
 * @returns `true` if text selection should be permitted.
 */
export function isSelectableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (isEditableElement(target)) return true;
  return Boolean(
    target.closest('[data-selectable="true"], .select-text, pre, code, input, textarea')
  );
}

/**
 * Checks whether a DOM event target is an interactive widget (button, link, select, label, etc.)
 * that requires native primary-click focus/activation semantics.
 *
 * @param target - Event target node.
 * @returns `true` if the target is an interactive control.
 */
export function isInteractiveControlElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, select, option, label, summary, [role="button"], [role="tab"], [data-tauri-drag-region]'
    )
  );
}
