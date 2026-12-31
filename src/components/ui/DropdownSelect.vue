<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';
import { useClickOutside } from '../../composables/useClickOutside';

export interface DropdownOption {
  value: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: DropdownOption[];
    ariaLabel?: string;
    minWidthClass?: string;
    placement?: 'down' | 'up';
    compact?: boolean;
  }>(),
  {
    placement: 'down',
    compact: false,
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();

const open = ref(false);
const containerRef = ref<HTMLElement | null>(null);

useClickOutside(
  containerRef,
  () => open.value,
  () => {
    open.value = false;
  }
);

const selectedLabel = computed(
  () => props.options.find((opt) => opt.value === props.modelValue)?.label ?? props.modelValue
);

function selectOption(value: string): void {
  emit('update:modelValue', value);
  open.value = false;
}
</script>

<template>
  <div ref="containerRef" class="relative inline-block">
    <button
      type="button"
      role="combobox"
      :aria-expanded="open"
      :aria-label="ariaLabel"
      class="flex items-center justify-between gap-1.5 rounded-[var(--vs-radius-sm)] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
      :class="[
        props.compact ? 'px-2 py-0.5 text-[11px] h-[20px]' : 'px-3 py-1.5 text-[12.5px]',
        minWidthClass || (props.compact ? 'min-w-[100px]' : 'min-w-[144px]'),
      ]"
      @click="open = !open"
    >
      <span class="truncate">{{ selectedLabel }}</span>
      <ChevronDown
        :size="props.compact ? 11 : 14"
        class="shrink-0 text-[var(--vs-text-muted)] transition-transform duration-150"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <div
      v-if="open"
      role="listbox"
      class="absolute right-0 min-w-full w-max max-w-[260px] py-1 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-xl z-50"
      :class="props.placement === 'up' ? 'bottom-full mb-1.5' : 'mt-1.5'"
    >
      <button
        v-for="opt in options"
        :key="opt.value"
        type="button"
        role="option"
        :aria-selected="opt.value === modelValue"
        class="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left text-[12.5px] transition-colors cursor-pointer hover:bg-[var(--vs-bg-hover)]"
        :class="
          opt.value === modelValue
            ? 'text-[var(--vs-text-primary)] font-medium bg-[var(--vs-bg-active)]'
            : 'text-[var(--vs-text-secondary)]'
        "
        @click="selectOption(opt.value)"
      >
        <span class="truncate">{{ opt.label }}</span>
        <Check
          v-if="opt.value === modelValue"
          :size="13"
          class="shrink-0 text-[var(--vs-accent)]"
        />
      </button>
    </div>
  </div>
</template>
