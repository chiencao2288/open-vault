<script setup lang="ts">
import { Minus, Plus } from 'lucide-vue-next';

const props = defineProps<{
  modelValue: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  decreaseLabel: string;
  increaseLabel: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void;
}>();

function decrement(): void {
  const next = Math.max(props.min, props.modelValue - props.step);
  if (next !== props.modelValue) emit('update:modelValue', next);
}

function increment(): void {
  const next = Math.min(props.max, props.modelValue + props.step);
  if (next !== props.modelValue) emit('update:modelValue', next);
}
</script>

<template>
  <div
    role="group"
    class="inline-flex items-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] overflow-hidden shrink-0"
  >
    <button
      type="button"
      :aria-label="decreaseLabel"
      :title="decreaseLabel"
      :disabled="modelValue <= min"
      class="w-7 h-7 flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      @click="decrement"
    >
      <Minus :size="13" />
    </button>
    <span
      class="min-w-[68px] px-2 text-center text-[12px] font-mono tabular-nums text-[var(--vs-text-primary)]"
    >
      {{ modelValue }}{{ unit ? ` ${unit}` : '' }}
    </span>
    <button
      type="button"
      :aria-label="increaseLabel"
      :title="increaseLabel"
      :disabled="modelValue >= max"
      class="w-7 h-7 flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      @click="increment"
    >
      <Plus :size="13" />
    </button>
  </div>
</template>
