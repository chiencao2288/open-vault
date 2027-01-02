<script setup lang="ts">
import { Check } from 'lucide-vue-next';

/**
 * Custom vector checkbox primitive with crisp centered checkmark rendering across
 * Linux WebKitGTK, macOS WKWebView, Windows WebView2, Android WebView, and browsers.
 */
defineProps<{
  checked: boolean;
  ariaLabel?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  (e: 'change', value: boolean): void;
}>();
</script>

<template>
  <button
    type="button"
    role="checkbox"
    :aria-checked="checked"
    :aria-label="ariaLabel"
    :disabled="disabled"
    class="inline-flex w-[16px] h-[16px] shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vs-focus-ring)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
    :class="
      checked
        ? 'bg-[var(--vs-accent)] border-[var(--vs-accent)] text-[var(--vs-accent-fg)]'
        : 'bg-[var(--vs-bg-input)] border-[var(--vs-border-strong)] text-transparent hover:border-[var(--vs-accent)]'
    "
    @click="!disabled && emit('change', !checked)"
  >
    <Check v-if="checked" :size="11" :stroke-width="3" />
  </button>
</template>
