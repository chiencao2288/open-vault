<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';
import type { DropdownOption } from '../../types';
import { computeDropdownPosition } from '../popoverPosition';

export type { DropdownOption };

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

const instanceId = useId();
const listboxId = `vs-dropdown-list-${instanceId}`;
const open = ref(false);
const highlightedIndex = ref(0);
const containerRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

const activeOptionId = computed(() =>
  open.value && props.options[highlightedIndex.value]
    ? `${listboxId}-opt-${highlightedIndex.value}`
    : undefined
);

const selectedIndex = computed(() =>
  Math.max(
    0,
    props.options.findIndex((opt) => opt.value === props.modelValue)
  )
);

const selectedLabel = computed(
  () => props.options.find((opt) => opt.value === props.modelValue)?.label ?? props.modelValue
);

function updatePosition(): void {
  const trigger = triggerRef.value;
  if (!trigger) return;
  const anchor = trigger.getBoundingClientRect();
  const rect = menuRef.value?.getBoundingClientRect();
  const estimatedHeight = Math.min(240, Math.max(44, props.options.length * 32 + 12));
  const pos = computeDropdownPosition({
    anchor,
    menuWidth: rect?.width || Math.max(anchor.width, 160),
    menuHeight: rect?.height || estimatedHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    preferredPlacement: props.placement,
  });
  menuStyle.value = {
    left: `${pos.left}px`,
    top: `${pos.top}px`,
    minWidth: `${pos.minWidth}px`,
    maxHeight: `${pos.maxHeight}px`,
  };
}

function scrollHighlightedIntoView(): void {
  const listEl = menuRef.value;
  if (!listEl) return;
  const activeEl = listEl.children[highlightedIndex.value] as HTMLElement | undefined;
  activeEl?.scrollIntoView({ block: 'nearest' });
}

function closeMenu(restoreFocus = false): void {
  if (!open.value) return;
  open.value = false;
  if (restoreFocus) {
    triggerRef.value?.focus();
  }
}

function openMenu(initialIndex?: number): void {
  if (props.options.length === 0) return;
  highlightedIndex.value =
    initialIndex !== undefined
      ? Math.max(0, Math.min(props.options.length - 1, initialIndex))
      : selectedIndex.value;
  open.value = true;
}

function toggleMenu(): void {
  if (open.value) closeMenu();
  else openMenu();
}

function selectOption(value: string): void {
  emit('update:modelValue', value);
  closeMenu(true);
}

function handleTriggerKeyDown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (!open.value) {
      openMenu(selectedIndex.value);
    } else if (props.options.length > 0) {
      highlightedIndex.value = (highlightedIndex.value + 1) % props.options.length;
      scrollHighlightedIntoView();
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) {
      openMenu(selectedIndex.value);
    } else if (props.options.length > 0) {
      highlightedIndex.value =
        (highlightedIndex.value - 1 + props.options.length) % props.options.length;
      scrollHighlightedIntoView();
    }
  } else if (event.key === 'Home' && open.value) {
    event.preventDefault();
    highlightedIndex.value = 0;
    scrollHighlightedIntoView();
  } else if (event.key === 'End' && open.value && props.options.length > 0) {
    event.preventDefault();
    highlightedIndex.value = props.options.length - 1;
    scrollHighlightedIntoView();
  } else if ((event.key === 'Enter' || event.key === ' ') && open.value) {
    event.preventDefault();
    const target = props.options[highlightedIndex.value];
    if (target) selectOption(target.value);
  }
}

function onGlobalPointerDown(event: MouseEvent): void {
  const target = event.target as Node | null;
  if (!target) return;
  if (containerRef.value?.contains(target) || menuRef.value?.contains(target)) {
    return;
  }
  closeMenu();
}

function onGlobalKeyDownCapture(event: KeyboardEvent): void {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closeMenu(true);
  } else if (event.key === 'Tab') {
    closeMenu();
  }
}

function onViewportChange(): void {
  if (!open.value) return;
  updatePosition();
}

function attachGlobalListeners(): void {
  window.addEventListener('mousedown', onGlobalPointerDown, true);
  window.addEventListener('keydown', onGlobalKeyDownCapture, true);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
}

function detachGlobalListeners(): void {
  window.removeEventListener('mousedown', onGlobalPointerDown, true);
  window.removeEventListener('keydown', onGlobalKeyDownCapture, true);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
}

watch(open, async (isOpen) => {
  if (isOpen) {
    attachGlobalListeners();
    await nextTick();
    updatePosition();
    await nextTick();
    updatePosition();
    scrollHighlightedIntoView();
  } else {
    detachGlobalListeners();
  }
});

onBeforeUnmount(() => {
  detachGlobalListeners();
});
</script>

<template>
  <div ref="containerRef" class="relative inline-block max-w-full">
    <button
      ref="triggerRef"
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listboxId : undefined"
      :aria-activedescendant="activeOptionId"
      :aria-label="ariaLabel"
      class="flex items-center justify-between gap-1.5 max-w-full rounded-[var(--vs-radius-sm)] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
      :class="[
        props.compact ? 'px-2 py-0.5 text-[11px] h-[20px]' : 'px-3 py-1.5 text-[12.5px]',
        minWidthClass || (props.compact ? 'min-w-[100px]' : 'min-w-[148px]'),
      ]"
      @click="toggleMenu"
      @keydown="handleTriggerKeyDown"
    >
      <span class="truncate">{{ selectedLabel }}</span>
      <ChevronDown
        :size="props.compact ? 11 : 14"
        class="shrink-0 text-[var(--vs-text-muted)] transition-transform duration-150"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        :id="listboxId"
        ref="menuRef"
        role="listbox"
        :aria-label="ariaLabel"
        class="fixed z-[85] w-max max-w-[min(280px,calc(100vw-16px))] overflow-y-auto py-1 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-xl select-none"
        :style="menuStyle"
      >
        <button
          v-for="(opt, idx) in options"
          :id="`${listboxId}-opt-${idx}`"
          :key="opt.value"
          type="button"
          role="option"
          :aria-selected="opt.value === modelValue"
          class="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left text-[12.5px] transition-colors cursor-pointer"
          :class="
            opt.value === modelValue
              ? 'text-[var(--vs-text-primary)] font-medium bg-[var(--vs-bg-active)]'
              : idx === highlightedIndex
                ? 'text-[var(--vs-text-primary)] bg-[var(--vs-bg-hover)]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @mouseenter="highlightedIndex = idx"
          @click="selectOption(opt.value)"
        >
          <span class="truncate">{{ opt.label }}</span>
          <Check
            v-if="opt.value === modelValue"
            :size="13"
            class="shrink-0 text-[var(--vs-accent-text,var(--vs-accent))]"
          />
        </button>
      </div>
    </Teleport>
  </div>
</template>
