<script setup lang="ts">
/**
 * Accessible toggle switch primitive with exact pixel geometry so the circular
 * thumb sits symmetrically centered inside the track regardless of root font size.
 */
defineProps<{
  checked: boolean;
  ariaLabel: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  (e: 'change', value: boolean): void;
}>();
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="checked"
    :aria-label="ariaLabel"
    :disabled="disabled"
    class="relative inline-flex w-[36px] h-[20px] p-[3px] shrink-0 items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vs-focus-ring)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
    :style="{
      backgroundColor: checked ? 'var(--vs-accent)' : 'var(--vs-border-strong)',
    }"
    @click="!disabled && emit('change', !checked)"
  >
    <span
      class="block w-[14px] h-[14px] rounded-full bg-white shadow-xs transition-transform duration-150 ease-out"
      :style="{
        transform: checked ? 'translateX(16px)' : 'translateX(0px)',
      }"
    />
  </button>
</template>
