<script setup lang="ts">
import type { VaultThemeSwatches } from '../../types';

defineProps<{
  swatches: VaultThemeSwatches;
}>();
</script>

<template>
  <div
    class="w-full h-[54px] rounded-[var(--vs-radius-sm)] overflow-hidden border flex"
    :style="{
      backgroundColor: swatches.bgApp,
      borderColor: swatches.border,
    }"
  >
    <!-- Mini Sidebar -->
    <div
      class="w-[32%] h-full p-1.5 flex flex-col gap-1 border-r"
      :style="{
        backgroundColor: swatches.bgSidebar,
        borderColor: swatches.border,
      }"
    >
      <div
        class="h-1.5 w-3/4 rounded-full opacity-75"
        :style="{ backgroundColor: swatches.textPrimary }"
      />
      <div
        class="h-1.5 w-1/2 rounded-full opacity-40"
        :style="{ backgroundColor: swatches.textPrimary }"
      />
      <div
        class="h-1.5 w-2/3 rounded-full mt-auto"
        :style="{ backgroundColor: swatches.accent }"
      />
    </div>

    <!-- Mini Canvas -->
    <div class="flex-1 p-2 flex flex-col justify-between">
      <div class="space-y-1.5">
        <div
          class="h-2 w-2/3 rounded-full"
          :style="{ backgroundColor: swatches.textPrimary }"
        />
        <div
          class="h-1.5 w-full rounded-full opacity-35"
          :style="{ backgroundColor: swatches.textPrimary }"
        />
        <div
          class="h-1.5 w-4/5 rounded-full opacity-25"
          :style="{ backgroundColor: swatches.textPrimary }"
        />
      </div>
      <div class="flex items-center gap-1 justify-end">
        <span
          class="w-2.5 h-2.5 rounded-full"
          :style="{ backgroundColor: swatches.accent }"
        />
      </div>
    </div>
  </div>
</template>
