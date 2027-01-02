<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { installDevInspectionBridge } from '../dev/devBridge';
import { detectPlatformCapabilities, isTauriRuntime, usePlatformCapabilities } from '../platform/capabilities';
import { useDesktopGuard } from '../platform/useDesktopGuard';
import { useGlobalShortcuts } from '../platform/useGlobalShortcuts';
import {
  isWindowMaximized,
  startResizeDraggingWindow,
  type WindowResizeDirection,
} from '../platform/windowControls';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';
import { useThemeStore } from '../stores/theme.store';
import { useVaultStore } from '../stores/vault.store';
import { getFocusableElements, restoreFocusSafe, trapFocusInContainer } from './focusTrap';
import DockRibbon from './DockRibbon.vue';
import DockSidebar from './DockSidebar.vue';
import WindowTitlebar from './WindowTitlebar.vue';
import WorkspaceCanvas from './WorkspaceCanvas.vue';
import WorkspaceStatusBar from './WorkspaceStatusBar.vue';
import ContextMenuHost from './overlays/ContextMenuHost.vue';
import ToastStack from './overlays/ToastStack.vue';

// Lazy-load heavy modal/dialog surfaces so they are neither parsed nor mounted until opened
const VaultLauncher = defineAsyncComponent(() => import('./VaultLauncher.vue'));
const SettingsHost = defineAsyncComponent(() => import('./settings/SettingsHost.vue'));
const CommandPalette = defineAsyncComponent(() => import('./overlays/CommandPalette.vue'));
const DialogHost = defineAsyncComponent(() => import('./overlays/DialogHost.vue'));

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();
const capabilities = usePlatformCapabilities();
const launcherModalRef = ref<HTMLElement | null>(null);
const isWindowMax = ref(false);
let launcherPrevFocus: HTMLElement | null = null;

const hasActiveOverlay = computed(
  () =>
    shell.settingsOpen ||
    shell.launcherModalOpen ||
    shell.commandPaletteOpen ||
    Boolean(overlay.activeDialog) ||
    Boolean(overlay.contextMenu)
);

const showResizeHandles = computed(
  () =>
    capabilities.value.supportsWindowControls &&
    !isWindowMax.value &&
    !hasActiveOverlay.value
);

watch(
  () => shell.launcherModalOpen,
  async (open) => {
    if (open) {
      launcherPrevFocus = document.activeElement as HTMLElement | null;
      await nextTick();
      const first = launcherModalRef.value
        ? getFocusableElements(launcherModalRef.value)[0]
        : null;
      (first ?? launcherModalRef.value)?.focus();
    } else {
      const target = launcherPrevFocus;
      launcherPrevFocus = null;
      await nextTick();
      restoreFocusSafe(target);
    }
  }
);

async function syncMaximizedFlag(): Promise<void> {
  if (!capabilities.value.supportsWindowControls) return;
  try {
    isWindowMax.value = await isWindowMaximized();
  } catch {
    // Ignore outside desktop runtime
  }
}

function handleResizeMouseDown(direction: WindowResizeDirection): void {
  void startResizeDraggingWindow(direction).catch(() => {});
}

useGlobalShortcuts();
useDesktopGuard();

let uninstallDevBridge: (() => void) | null = null;

onMounted(async () => {
  await detectPlatformCapabilities();
  await syncMaximizedFlag();
  window.addEventListener('resize', syncMaximizedFlag);
  if (isTauriRuntime()) {
    void shell.refreshDevCliStatus();
  }
  uninstallDevBridge = installDevInspectionBridge();
  await vault.restoreLastVault();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncMaximizedFlag);
  uninstallDevBridge?.();
});
</script>

<template>
  <div
    class="relative w-full h-full flex flex-col overflow-hidden bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)]"
    :class="capabilities.supportsWindowControls ? 'vs-window-frame' : ''"
  >
    <!-- Optional Plugin Wallpaper Backdrop & Scrim -->
    <template v-if="theme.activeWallpaper?.url">
      <div
        class="vs-wallpaper-backdrop"
        :style="{ backgroundImage: `url(${theme.activeWallpaper.url})` }"
      />
      <div class="vs-wallpaper-scrim" />
    </template>

    <!-- Foreground Single-Window Shell Frame -->
    <div class="vs-shell-foreground flex-1 min-h-0 flex flex-col overflow-hidden">
      <WindowTitlebar />

      <!-- Workspace View (when a Vault is mounted) -->
      <template v-if="vault.session">
        <div class="flex-1 min-h-0 flex overflow-hidden relative">
          <DockRibbon side="left" />
          <DockSidebar side="left" />
          <WorkspaceCanvas />
          <DockSidebar side="right" />
          <DockRibbon side="right" />
        </div>
        <WorkspaceStatusBar />
      </template>

      <!-- Launcher View (when no Vault is mounted) -->
      <VaultLauncher v-else class="flex-1 min-h-0" />
    </div>

    <!-- Single-Window In-App Vault Switcher Modal -->
    <Teleport to="body">
      <div
        v-if="shell.launcherModalOpen"
        ref="launcherModalRef"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="i18n.t('launcher.switcherTitle')"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--vs-backdrop)] p-4 focus:outline-none"
        @mousedown.self="shell.closeLauncherModal()"
        @keydown.tab="trapFocusInContainer(launcherModalRef, $event)"
      >
        <VaultLauncher modal />
      </div>
    </Teleport>

    <!-- Global Overlays (Lazy-mounted heavy modals + always-ready lightweight menus/toasts) -->
    <SettingsHost v-if="shell.settingsOpen" />
    <CommandPalette v-if="shell.commandPaletteOpen" />
    <ContextMenuHost />
    <DialogHost v-if="overlay.activeDialog" />
    <ToastStack />

    <!-- Frameless Desktop Window Edge & Corner Mouse Resize Handles
         Thin perimeter strips sitting below modals/context menus (z-45/46) and hidden when
         overlays are open so they never swallow titlebar buttons, scrollbars, or status bar clicks -->
    <template v-if="showResizeHandles">
      <div
        aria-hidden="true"
        class="fixed top-0 left-[6px] right-[6px] h-[3px] z-[45] cursor-n-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('North')"
      />
      <div
        aria-hidden="true"
        class="fixed bottom-0 left-[8px] right-[8px] h-[3px] z-[45] cursor-s-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('South')"
      />
      <div
        aria-hidden="true"
        class="fixed top-[6px] bottom-[8px] left-0 w-[4px] z-[45] cursor-w-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('West')"
      />
      <div
        aria-hidden="true"
        class="fixed top-[6px] bottom-[8px] right-0 w-[4px] z-[45] cursor-e-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('East')"
      />
      <div
        aria-hidden="true"
        class="fixed top-0 left-0 w-[6px] h-[6px] z-[46] cursor-nw-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('NorthWest')"
      />
      <div
        aria-hidden="true"
        class="fixed top-0 right-0 w-[6px] h-[6px] z-[46] cursor-ne-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('NorthEast')"
      />
      <div
        aria-hidden="true"
        class="fixed bottom-0 left-0 w-[8px] h-[8px] z-[46] cursor-sw-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('SouthWest')"
      />
      <div
        aria-hidden="true"
        class="fixed bottom-0 right-0 w-[8px] h-[8px] z-[46] cursor-se-resize"
        @mousedown.left.prevent.stop="handleResizeMouseDown('SouthEast')"
      />
    </template>
  </div>
</template>
