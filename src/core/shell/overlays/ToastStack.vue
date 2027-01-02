<script setup lang="ts">
import { computed } from 'vue';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useShellStore } from '../../stores/shell.store';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();

/**
 * Centers toast feedback at the top of the active modal when Settings, Vault Switcher,
 * or a Dialog is open so notifications never float detached in the dimmed corner.
 */
const isModalContext = computed<boolean>(
  () =>
    shell.settingsOpen ||
    shell.launcherModalOpen ||
    shell.commandPaletteOpen ||
    Boolean(overlay.activeDialog)
);
</script>

<template>
  <Teleport to="body">
    <TransitionGroup
      v-if="overlay.toasts.length > 0"
      name="vs-toast"
      tag="div"
      class="fixed z-[95] flex flex-col gap-2 pointer-events-none transition-all duration-150"
      :class="
        isModalContext
          ? 'top-5 left-1/2 -translate-x-1/2 w-[360px] max-w-[calc(100vw-32px)] items-center'
          : 'bottom-8 right-[56px] w-[320px] max-w-[calc(100vw-72px)]'
      "
    >
      <div
        v-for="toast in overlay.toasts"
        :key="toast.id"
        :role="toast.level === 'error' ? 'alert' : 'status'"
        :aria-live="toast.level === 'error' ? 'assertive' : 'polite'"
        class="pointer-events-auto w-full p-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl flex items-start gap-2.5"
      >
        <CheckCircle2
          v-if="toast.level === 'success'"
          :size="16"
          class="text-[var(--vs-success)] shrink-0 mt-0.5"
        />
        <AlertTriangle
          v-else-if="toast.level === 'warning'"
          :size="16"
          class="text-[var(--vs-warning)] shrink-0 mt-0.5"
        />
        <AlertCircle
          v-else-if="toast.level === 'error'"
          :size="16"
          class="text-[var(--vs-danger)] shrink-0 mt-0.5"
        />
        <Info v-else :size="16" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5" />

        <div class="flex-1 min-w-0 break-words">
          <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)] leading-snug">
            {{ toast.title }}
          </div>
          <div
            v-if="toast.message"
            class="text-[11.5px] text-[var(--vs-text-secondary)] mt-0.5 leading-snug break-words"
          >
            {{ toast.message }}
          </div>
          <button
            v-if="toast.action"
            type="button"
            class="mt-1.5 text-[11.5px] font-medium text-[var(--vs-accent-text,var(--vs-accent))] hover:underline cursor-pointer"
            @click="toast.action.onClick()"
          >
            {{ toast.action.label }}
          </button>
        </div>

        <button
          type="button"
          :aria-label="i18n.t('overlay.closeToast')"
          :title="i18n.t('overlay.closeToast')"
          class="p-0.5 rounded text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer shrink-0"
          @click="overlay.dismissToast(toast.id)"
        >
          <X :size="13" />
        </button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>
