<script setup lang="ts">
import { registerAllBuiltinPlugins } from './builtins';
import { ShellLayout, usePluginsStore, useVaultStore } from './core';

/**
 * Bootstrap sequence (executes synchronously before `<ShellLayout />` mounts):
 * 1. Initialize `useVaultStore()` first so `pluginsStore.bindHostBridge(...)` is wired.
 * 2. Register all 9 Built-in plugins so they are immediately discoverable in
 *    Settings (`Settings -> Plugins -> Installed -> Built-in`) even on the Launcher screen
 *    before any Vault is mounted, and ready when `ShellLayout` restores the last Vault.
 */
useVaultStore();
registerAllBuiltinPlugins(usePluginsStore());
</script>

<template>
  <div class="w-screen h-screen overflow-hidden">
    <ShellLayout />
  </div>
</template>
