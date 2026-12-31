import { onBeforeUnmount, onMounted } from 'vue';
import {
  Clipboard,
  Command,
  Copy,
  FilePlus,
  FolderPlus,
  Moon,
  Scissors,
  Settings,
  Sun,
} from 'lucide-vue-next';
import type { ContextMenuEntry } from '../types';
import {
  isEditableElement,
  isInteractiveControlElement,
  isSelectableElement,
} from '../lib/desktop-guard/domPredicates';
import { shouldPreventMouseDownDefault } from '../lib/desktop-guard/mouseGuard';
import { shouldBlockDesktopShortcut } from '../lib/desktop-guard/shortcutGuard';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';
import { useThemeStore } from '../stores/theme.store';
import { useVaultStore } from '../stores/vault.store';

/**
 * Pure component-scoped composable enforcing native desktop shell input semantics:
 * - Blocks browser DevTools, View Source, Reload, and Back/Forward shortcuts
 * - Overrides browser primary/middle/side mouse defaults on non-selectable chrome
 * - Replaces the native browser right-click menu with VaultShell's custom context menu
 */
export function useDesktopGuard(): void {
  const i18n = useI18nStore();
  const overlay = useOverlayStore();
  const shell = useShellStore();
  const theme = useThemeStore();
  const vault = useVaultStore();

  function onKeyDownCapture(event: KeyboardEvent): void {
    const decision = shouldBlockDesktopShortcut({
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    });
    if (decision.blocked) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onMouseDownCapture(event: MouseEvent): void {
    if (event.button === 0 && overlay.contextMenu) {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('[data-vs-context-menu="true"]')) {
        overlay.closeContextMenu();
      }
    }

    const shouldPrevent = shouldPreventMouseDownDefault({
      button: event.button,
      detail: event.detail,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      isSelectableTarget: isSelectableElement(event.target),
      isEditableTarget: isEditableElement(event.target),
      isInteractiveControl: isInteractiveControlElement(event.target),
    });

    if (shouldPrevent) {
      event.preventDefault();
    }
  }

  function onAuxClickCapture(event: MouseEvent): void {
    if (event.button === 1 || event.button === 3 || event.button === 4) {
      event.preventDefault();
    }
  }

  function onContextMenu(event: MouseEvent): void {
    if (event.defaultPrevented) return;
    event.preventDefault();

    const target = event.target;
    const editable = isEditableElement(target);
    const selectedText = window.getSelection?.()?.toString() || '';
    const entries: ContextMenuEntry[] = [];

    if (editable && target instanceof HTMLElement) {
      const inputEl =
        target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement ? target : null;
      const hasSel = inputEl
        ? (inputEl.selectionEnd ?? 0) > (inputEl.selectionStart ?? 0)
        : selectedText.length > 0;

      entries.push(
        {
          type: 'item',
          id: 'ctx-cut',
          label: i18n.t('ctx.cut'),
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
          label: i18n.t('ctx.copy'),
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
          label: i18n.t('ctx.paste'),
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
              }
            } catch {
              document.execCommand('paste');
            }
          },
        },
        {
          type: 'item',
          id: 'ctx-select-all',
          label: i18n.t('ctx.selectAll'),
          shortcut: 'Ctrl+A',
          onSelect: () => {
            target.focus();
            if (inputEl) inputEl.select();
            else document.execCommand('selectAll');
          },
        }
      );
    } else if (selectedText) {
      entries.push({
        type: 'item',
        id: 'ctx-copy-selection',
        label: i18n.t('ctx.copy'),
        shortcut: 'Ctrl+C',
        icon: Copy,
        onSelect: async () => {
          await navigator.clipboard?.writeText(selectedText).catch(() => {});
        },
      });
    }

    if (vault.session) {
      if (entries.length > 0) entries.push({ type: 'separator', id: 'sep-vault' });
      entries.push(
        {
          type: 'item',
          id: 'ctx-new-note',
          label: i18n.t('explorer.newNote'),
          icon: FilePlus,
          onSelect: () => vault.createNewNote(''),
        },
        {
          type: 'item',
          id: 'ctx-new-folder',
          label: i18n.t('explorer.newFolder'),
          icon: FolderPlus,
          onSelect: () => vault.createNewFolder(''),
        }
      );
    }

    if (entries.length > 0) entries.push({ type: 'separator', id: 'sep-app' });
    entries.push(
      {
        type: 'item',
        id: 'ctx-cmd-palette',
        label: i18n.t('ctx.commandPalette'),
        shortcut: 'Ctrl+K',
        icon: Command,
        onSelect: () => {
          shell.commandPaletteOpen = true;
        },
      },
      {
        type: 'item',
        id: 'ctx-toggle-theme',
        label: i18n.t('ctx.toggleTheme'),
        icon: theme.effectiveBaseMode === 'dark' ? Sun : Moon,
        onSelect: () => vault.setBaseMode(theme.effectiveBaseMode === 'dark' ? 'light' : 'dark'),
      },
      {
        type: 'item',
        id: 'ctx-open-settings',
        label: i18n.t('ctx.openSettings'),
        shortcut: 'Ctrl+,',
        icon: Settings,
        onSelect: () => shell.openSettings('general'),
      }
    );

    overlay.openContextMenu(event.clientX, event.clientY, entries);
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDownCapture, true);
    window.addEventListener('mousedown', onMouseDownCapture, true);
    window.addEventListener('auxclick', onAuxClickCapture, true);
    window.addEventListener('contextmenu', onContextMenu);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDownCapture, true);
    window.removeEventListener('mousedown', onMouseDownCapture, true);
    window.removeEventListener('auxclick', onAuxClickCapture, true);
    window.removeEventListener('contextmenu', onContextMenu);
  });
}
