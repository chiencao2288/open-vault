import { Clipboard, Copy, Scissors } from 'lucide-vue-next';
import type { TranslationKey } from '../i18n/vi';
import type { ContextMenuEntry } from '../types';
import { isEditableElement } from './desktopGuard';

/**
 * Builds native-style clipboard context menu entries (`Cut`, `Copy`, `Paste`, `Select All`)
 * for an editable element, or a single `Copy` entry when non-editable text is selected.
 *
 * @param  target
 *         Event target from a `contextmenu` event.
 * @param  t
 *         Localization lookup function.
 * @returns Context menu entries matching the target's editability and selection state.
 */
export function buildClipboardContextEntries(
  target: EventTarget | null,
  t: (key: TranslationKey) => string
): ContextMenuEntry[] {
  const editable = isEditableElement(target);
  const selectedText = typeof window !== 'undefined' ? window.getSelection?.()?.toString() || '' : '';

  if (editable && target instanceof HTMLElement) {
    const inputEl =
      target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement ? target : null;
    const hasSel = inputEl
      ? (inputEl.selectionEnd ?? 0) > (inputEl.selectionStart ?? 0)
      : selectedText.length > 0;

    return [
      {
        type: 'item',
        id: 'ctx-cut',
        label: t('ctx.cut'),
        shortcut: 'Ctrl+X',
        icon: Scissors,
        disabled: !hasSel,
        onSelect: () => {
          target.focus();
          document.execCommand('cut');
        },
      },
      {
        type: 'item',
        id: 'ctx-copy',
        label: t('ctx.copy'),
        shortcut: 'Ctrl+C',
        icon: Copy,
        disabled: !hasSel,
        onSelect: async () => {
          const text = inputEl
            ? inputEl.value.slice(inputEl.selectionStart ?? 0, inputEl.selectionEnd ?? 0)
            : selectedText;
          if (text) await navigator.clipboard?.writeText(text).catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'ctx-paste',
        label: t('ctx.paste'),
        shortcut: 'Ctrl+V',
        icon: Clipboard,
        onSelect: async () => {
          target.focus();
          try {
            const clip = await navigator.clipboard.readText();
            if (inputEl && clip) {
              const start = inputEl.selectionStart ?? inputEl.value.length;
              const end = inputEl.selectionEnd ?? inputEl.value.length;
              inputEl.setRangeText(clip, start, end, 'end');
              inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (clip) {
              document.execCommand('insertText', false, clip);
            }
          } catch {
            document.execCommand('paste');
          }
        },
      },
      {
        type: 'item',
        id: 'ctx-select-all',
        label: t('ctx.selectAll'),
        shortcut: 'Ctrl+A',
        onSelect: () => {
          target.focus();
          if (inputEl) inputEl.select();
          else document.execCommand('selectAll');
        },
      },
    ];
  }

  if (selectedText) {
    return [
      {
        type: 'item',
        id: 'ctx-copy-selection',
        label: t('ctx.copy'),
        shortcut: 'Ctrl+C',
        icon: Copy,
        onSelect: async () => {
          await navigator.clipboard?.writeText(selectedText).catch(() => {});
        },
      },
    ];
  }

  return [];
}
