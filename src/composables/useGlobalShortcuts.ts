import { onBeforeUnmount, onMounted } from 'vue';
import { isSettingsWindow } from '../lib/vault/tauriWindow';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';
import { useVaultStore } from '../stores/vault.store';

/**
 * Pure component-scoped composable binding VaultShell's global keyboard shortcuts:
 * - `Ctrl/Cmd + K` — Toggle Command Palette
 * - `Ctrl/Cmd + ,` — Toggle Settings Modal / Window
 * - `Ctrl/Cmd + B` — Toggle Left File Explorer
 * - `Ctrl/Cmd + Shift + B` — Toggle Right Sidebar
 * - `Ctrl/Cmd + S` — Save active file immediately
 * - `Escape` — Dismiss active overlay (or close standalone Settings window)
 */
export function useGlobalShortcuts(): void {
  const shell = useShellStore();
  const overlay = useOverlayStore();
  const vault = useVaultStore();

  function onKeyDown(event: KeyboardEvent): void {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const standaloneSettings = isSettingsWindow();

    if (standaloneSettings) {
      if ((mod && !event.shiftKey && !event.altKey && (key === ',' || key === 'w'))) {
        event.preventDefault();
        shell.closeSettings();
        return;
      }
      if (key === 'escape') {
        if (overlay.contextMenu) {
          overlay.closeContextMenu();
          return;
        }
        if (overlay.activeDialog) {
          const dlg = overlay.activeDialog;
          if (dlg.kind === 'alert') dlg.resolve();
          else if (dlg.kind === 'confirm') dlg.resolve(false);
          else dlg.resolve(null);
          return;
        }
        shell.closeSettings();
      }
      return;
    }

    if (mod && !event.shiftKey && !event.altKey && key === 'k') {
      event.preventDefault();
      shell.commandPaletteOpen = !shell.commandPaletteOpen;
      return;
    }

    if (mod && !event.shiftKey && !event.altKey && key === ',') {
      event.preventDefault();
      if (shell.settingsOpen) shell.closeSettings();
      else shell.openSettings('general');
      return;
    }

    if (mod && !event.altKey && key === 'b') {
      event.preventDefault();
      if (event.shiftKey) {
        shell.toggleRightSidebar();
      } else {
        shell.toggleSidebar();
      }
      return;
    }

    if (mod && !event.shiftKey && !event.altKey && key === 's') {
      event.preventDefault();
      void vault.saveFile();
      return;
    }

    if (key === 'escape') {
      if (overlay.contextMenu) {
        overlay.closeContextMenu();
        return;
      }
      if (overlay.activeDialog) {
        const dlg = overlay.activeDialog;
        if (dlg.kind === 'alert') dlg.resolve();
        else if (dlg.kind === 'confirm') dlg.resolve(false);
        else dlg.resolve(null);
        return;
      }
      if (shell.commandPaletteOpen) {
        shell.commandPaletteOpen = false;
        return;
      }
      if (shell.settingsOpen) {
        shell.closeSettings();
      }
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDown);
  });
}
