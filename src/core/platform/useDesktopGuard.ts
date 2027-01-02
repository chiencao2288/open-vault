import { onBeforeUnmount, onMounted } from 'vue';
import {
  Command,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from 'lucide-vue-next';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';
import { useThemeStore } from '../stores/theme.store';
import { useVaultStore } from '../stores/vault.store';
import type { ContextMenuEntry } from '../types';
import { buildClipboardContextEntries } from './contextMenuHelpers';
import {
  isEditableElement,
  isInteractiveControlElement,
  isSelectableElement,
  shouldBlockDesktopShortcut,
  shouldPreventMouseDownDefault,
} from './desktopGuard';

/**
 * Component-scoped composable enforcing native desktop shell input semantics:
 * - Blocks browser DevTools, View Source, Reload, and Back/Forward shortcuts
 * - Prevents accidental chrome text selection and middle/side-button browser defaults
 * - Replaces the native right-click menu with Open Vault's custom context menu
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
    const targetEl = target instanceof Element ? target : null;

    // 1. Standalone editable inputs (Search box, Settings, Dialogs, Omnibox):
    //    show pure clipboard actions without unrelated app/vault commands.
    if (isEditableElement(target)) {
      const clipEntries = buildClipboardContextEntries(target, i18n.t);
      if (clipEntries.length > 0) {
        overlay.openContextMenu(event.clientX, event.clientY, clipEntries);
      }
      return;
    }

    // 2. Inside modals/dialogs/settings non-editable areas: show Copy only if text is selected;
    //    otherwise suppress the native browser menu cleanly without popping up shell chrome items.
    if (targetEl?.closest('[role="dialog"], [role="alertdialog"], [data-vs-modal="true"]')) {
      const clipEntries = buildClipboardContextEntries(target, i18n.t);
      if (clipEntries.length > 0) {
        overlay.openContextMenu(event.clientX, event.clientY, clipEntries);
      }
      return;
    }

    // 3. App Shell Chrome fallback (Ribbons, Titlebar blank area, Status Bar, Launcher)
    const entries: ContextMenuEntry[] = buildClipboardContextEntries(target, i18n.t);

    if (vault.session) {
      if (entries.length > 0) entries.push({ type: 'separator', id: 'sep-chrome-layout' });
      entries.push(
        {
          type: 'item',
          id: 'ctx-toggle-left-sidebar',
          label: shell.sidebarOpen
            ? i18n.t('ctx.hideLeftSidebar')
            : i18n.t('ctx.showLeftSidebar'),
          shortcut: 'Ctrl+B',
          icon: PanelLeft,
          onSelect: () => {
            shell.toggleSidebar();
          },
        },
        {
          type: 'item',
          id: 'ctx-toggle-right-sidebar',
          label: shell.rightSidebarOpen
            ? i18n.t('ctx.hideRightSidebar')
            : i18n.t('ctx.showRightSidebar'),
          shortcut: 'Ctrl+Shift+B',
          icon: PanelRight,
          onSelect: () => {
            shell.toggleRightSidebar();
          },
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
