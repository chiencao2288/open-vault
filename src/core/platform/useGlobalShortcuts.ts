import { onBeforeUnmount, onMounted } from 'vue';
import { captureDevScreenshot } from '../dev/captureScreenshot';
import { commandRegistry } from '../kernel/commandRegistry';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';

/**
 * Component-scoped composable binding Open Vault's global keyboard shortcuts:
 * - `Escape` — Dismisses context menus, active FIFO dialog, Command Palette, Launcher Modal, or Settings
 * - `Ctrl/Cmd + Shift + S` (when Dev CLI is active) — Captures Dev Screenshot
 * - Dynamically dispatches EVERY Core, Built-in, and External command shortcut registered
 *   in {@link commandRegistry} (honoring user-customized shortcut overrides).
 */
export function useGlobalShortcuts(): void {
  const shell = useShellStore();
  const overlay = useOverlayStore();

  function onKeyDown(event: KeyboardEvent): void {
    // Never fire global shortcuts while IME composition is active or recording a shortcut
    if (event.isComposing || event.keyCode === 229 || commandRegistry.isRecordingShortcut.value) {
      return;
    }

    const mod = event.ctrlKey || event.metaKey;
    const key = (event.key || '').toLowerCase();

    if (shell.devCliEnabled && mod && event.shiftKey && !event.altKey && key === 's') {
      event.preventDefault();
      void captureDevScreenshot();
      return;
    }

    if (key === 'escape') {
      if (overlay.contextMenu) {
        overlay.closeContextMenu();
        return;
      }
      if (overlay.activeDialog) {
        overlay.cancelActiveDialog();
        return;
      }
      if (shell.commandPaletteOpen) {
        shell.commandPaletteOpen = false;
        return;
      }
      if (shell.launcherModalOpen) {
        shell.closeLauncherModal();
        return;
      }
      if (shell.settingsOpen) {
        shell.closeSettings();
      }
      return;
    }

    // Do not hijack shortcuts while a modal dialog is awaiting input
    if (overlay.activeDialog) return;

    // Dispatch any registered Core, Built-in, or External command shortcut
    commandRegistry.matchAndRunShortcut(event);
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDown);
  });
}
