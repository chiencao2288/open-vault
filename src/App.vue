<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { SettingsTabId } from './types';
import { useDesktopGuard } from './composables/useDesktopGuard';
import { useGlobalShortcuts } from './composables/useGlobalShortcuts';
import {
  getSyncedActiveVault,
  setSyncedActiveVault,
  subscribeWindowSync,
} from './lib/sync/windowSync';
import { isTauriRuntime } from './lib/vault/tauriAdapter';
import {
  getInitialSettingsTab,
  isLauncherWindow,
  isSettingsWindow,
  isTauriWindowMaximized,
  setTauriWindowMode,
  showTauriWindow,
} from './lib/vault/tauriWindow';
import { getLastVaultId } from './lib/vault/recentVaults';
import { useShellStore } from './stores/shell.store';
import { useThemeStore } from './stores/theme.store';
import { useVaultStore } from './stores/vault.store';
import VaultLauncher from './components/launcher/VaultLauncher.vue';
import CommandPalette from './components/overlays/CommandPalette.vue';
import ContextMenuHost from './components/overlays/ContextMenuHost.vue';
import DialogHost from './components/overlays/DialogHost.vue';
import ToastStack from './components/overlays/ToastStack.vue';
import SettingsModal from './components/settings/SettingsModal.vue';
import DesktopTitlebar from './components/workspace/DesktopTitlebar.vue';
import FileExplorer from './components/workspace/FileExplorer.vue';
import LeftRibbon from './components/workspace/LeftRibbon.vue';
import NoteCanvas from './components/workspace/NoteCanvas.vue';
import RightRibbon from './components/workspace/RightRibbon.vue';
import RightSidebar from './components/workspace/RightSidebar.vue';
import StatusBar from './components/workspace/StatusBar.vue';

const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();

const wallpaperStyle = computed(() =>
  theme.activeWallpaper?.url
    ? { backgroundImage: `url("${theme.activeWallpaper.url.replace(/"/g, '\\"')}")` }
    : undefined
);

const standaloneSettings = isSettingsWindow();
const standaloneLauncher = isLauncherWindow();
const isRestoringLastVault = ref(
  !standaloneSettings && !standaloneLauncher && Boolean(getLastVaultId())
);
const isMaximized = ref(false);

const showDesktopTitlebar = computed(() => {
  if (isTauriRuntime()) return true;
  if (typeof window !== 'undefined') {
    return new URLSearchParams(window.location.search).get('desktop') === '1';
  }
  return false;
});

const showWindowFrame = computed(() => showDesktopTitlebar.value && !isMaximized.value);

async function syncMaximizedState(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    isMaximized.value = await isTauriWindowMaximized();
  } catch {
    // Ignore outside Tauri runtime
  }
}

// Activate pure desktop input guards and keyboard shortcuts
useDesktopGuard();
useGlobalShortcuts();

// Sync native Tauri window size between compact Vault Launcher and full Workspace (main window only)
if (!standaloneSettings && !standaloneLauncher) {
  watch(
    [() => Boolean(vault.session), isRestoringLastVault],
    ([hasSession, restoring]) => {
      if (!isTauriRuntime() || restoring) return;
      void setTauriWindowMode(hasSession ? 'workspace' : 'launcher');
    },
    { immediate: true }
  );
}

let stopWindowSync: (() => void) | null = null;

onMounted(() => {
  void syncMaximizedState();
  window.addEventListener('resize', syncMaximizedState);

  stopWindowSync = subscribeWindowSync((msg) => {
    void vault.applyRemoteSync(msg);
  });

  if (standaloneSettings) {
    shell.settingsTab = getInitialSettingsTab() as SettingsTabId;
    const activeVault = getSyncedActiveVault();
    if (activeVault) {
      void vault.attachSettingsVault(activeVault.rootPath, activeVault.name);
    }
    if (isTauriRuntime()) {
      // Do NOT use requestAnimationFrame here: WebKitGTK/Wayland pauses rAF on hidden windows.
      window.setTimeout(() => {
        void showTauriWindow();
      }, 25);
    }
  } else if (standaloneLauncher) {
    if (isTauriRuntime()) {
      window.setTimeout(() => {
        void showTauriWindow();
      }, 25);
    }
  } else if (!vault.session) {
    setSyncedActiveVault(null);
    if (isRestoringLastVault.value) {
      void vault.restoreLastVault().finally(() => {
        isRestoringLastVault.value = false;
      });
    }
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncMaximizedState);
  stopWindowSync?.();
  stopWindowSync = null;
});
</script>

<template>
  <!-- Dedicated Standalone Settings Window (Tauri Multi-Window) -->
  <div
    v-if="standaloneSettings"
    class="w-screen h-screen overflow-hidden flex flex-col bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)]"
    :class="{ 'vs-window-frame': showWindowFrame }"
  >
    <DesktopTitlebar v-if="showDesktopTitlebar" mode="settings" />
    <SettingsModal standalone />

    <!-- Overlays scoped to Settings Window (Prompts, Permission Approval, Toasts) -->
    <DialogHost />
    <ContextMenuHost />
    <ToastStack />
  </div>

  <!-- Dedicated Standalone Vault Launcher Window (Tauri Multi-Window) -->
  <div
    v-else-if="standaloneLauncher"
    class="w-screen h-screen overflow-hidden flex flex-col bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)]"
    :class="{ 'vs-window-frame': showWindowFrame }"
  >
    <DesktopTitlebar
      v-if="showDesktopTitlebar"
      mode="launcher"
      :show-window-controls="showDesktopTitlebar"
    />
    <VaultLauncher />

    <SettingsModal />
    <DialogHost />
    <ContextMenuHost />
    <ToastStack />
  </div>

  <!-- Primary Application Window (Launcher / Workspace) -->
  <div
    v-else
    class="w-screen h-screen overflow-hidden flex flex-col bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)]"
    :class="{ 'vs-window-frame': showWindowFrame }"
  >
    <!-- Optional Global Wallpaper Backdrop (controlled via Theme Engine / theme:global) -->
    <template v-if="wallpaperStyle">
      <div class="vs-wallpaper-backdrop" :style="wallpaperStyle" />
      <div class="vs-wallpaper-scrim" />
    </template>

    <div class="vs-shell-foreground flex-1 min-h-0 flex flex-col overflow-hidden">
      <!-- Compact Top Titlebar (with integrated Open File Tabs in Workspace mode) -->
      <DesktopTitlebar
        v-if="showDesktopTitlebar || vault.session"
        mode="main"
        :show-window-controls="showDesktopTitlebar"
      />

      <!-- Main Shell Body -->
      <div class="flex-1 min-h-0 flex overflow-hidden">
        <!-- Launcher View when no Vault is mounted -->
        <VaultLauncher v-if="!vault.session" />

        <!-- Active Workspace Shell -->
        <template v-else>
          <LeftRibbon />
          <FileExplorer v-if="shell.sidebarOpen" />
          <NoteCanvas />
          <RightSidebar v-if="shell.rightSidebarOpen" />
          <RightRibbon />
        </template>
      </div>

      <!-- Compact Plugin-Extensible Bottom Status Bar -->
      <StatusBar v-if="vault.session" />
    </div>

    <!-- Global Overlays -->
    <SettingsModal />
    <CommandPalette />
    <DialogHost />
    <ContextMenuHost />
    <ToastStack />
  </div>
</template>
