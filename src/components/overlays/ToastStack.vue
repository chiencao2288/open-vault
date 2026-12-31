<script setup lang="ts">
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';

const i18n = useI18nStore();
const overlay = useOverlayStore();
</script>

<template>
  <Teleport to="body">
    <div
      v-if="overlay.toasts.length > 0"
      class="fixed bottom-4 right-[56px] z-[95] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-72px)] pointer-events-none"
    >
      <div
        v-for="toast in overlay.toasts"
        :key="toast.id"
        class="pointer-events-auto p-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-xl flex items-start gap-2.5"
      >
        <CheckCircle2
          v-if="toast.level === 'success'"
          :size="16"
          class="text-emerald-400 shrink-0 mt-0.5"
        />
        <AlertTriangle
          v-else-if="toast.level === 'warning'"
          :size="16"
          class="text-amber-400 shrink-0 mt-0.5"
        />
        <AlertCircle
          v-else-if="toast.level === 'error'"
          :size="16"
          class="text-red-400 shrink-0 mt-0.5"
        />
        <Info v-else :size="16" class="text-[var(--vs-accent)] shrink-0 mt-0.5" />

        <div class="flex-1 min-w-0">
          <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
            {{ toast.title }}
          </div>
          <div v-if="toast.message" class="text-[11.5px] text-[var(--vs-text-secondary)] mt-0.5">
            {{ toast.message }}
          </div>
          <button
            v-if="toast.action"
            type="button"
            class="mt-1.5 text-[11.5px] font-medium text-[var(--vs-accent)] hover:underline cursor-pointer"
            @click="toast.action.onClick()"
          >
            {{ toast.action.label }}
          </button>
        </div>

        <button
          type="button"
          :aria-label="i18n.t('overlay.closeToast')"
          class="p-0.5 rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="overlay.dismissToast(toast.id)"
        >
          <X :size="13" />
        </button>
      </div>
    </div>
  </Teleport>
</template>
