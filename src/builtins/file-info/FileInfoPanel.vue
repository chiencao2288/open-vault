<script setup lang="ts">
import { computed } from 'vue';
import { Clock, FileCode, FileImage, FileText } from 'lucide-vue-next';
import { useI18nStore, useTabsStore } from '../../core';
import { computeTextStats } from '../markdown/parser/stats';

const i18n = useI18nStore();
const tabs = useTabsStore();

const activeTab = computed(() => tabs.activeTab);

const isFileTab = computed(
  () => Boolean(activeTab.value && activeTab.value.kind !== 'virtual')
);

const stats = computed(() => {
  const tab = activeTab.value;
  if (!tab || (tab.kind !== 'markdown' && tab.kind !== 'text')) return null;
  return computeTextStats(tab.content || '');
});

const formattedModifiedAt = computed(() => {
  const ts = activeTab.value?.lastModified;
  if (!ts || ts <= 0) return '—';
  const locale = i18n.lang === 'vi' ? 'vi-VN' : 'en-US';
  try {
    return new Date(ts).toLocaleString(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toISOString();
  }
});

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
</script>

<template>
  <div class="w-full h-full overflow-y-auto p-3 select-none">
    <div
      v-if="!isFileTab || !activeTab"
      class="py-8 text-center text-[12px] text-[var(--vs-text-muted)]"
    >
      {{ i18n.t('rightPanel.noFileOpen') }}
    </div>

    <div v-else class="space-y-3 text-[12px]">
      <!-- Active File Header -->
      <div class="flex items-center gap-2 pb-2.5 border-b border-[var(--vs-border)]">
        <FileImage
          v-if="activeTab.kind === 'image' || activeTab.kind === 'svg'"
          :size="15"
          class="text-[var(--vs-accent)] shrink-0"
        />
        <FileCode
          v-else-if="activeTab.kind === 'text'"
          :size="15"
          class="text-[var(--vs-accent)] shrink-0"
        />
        <FileText
          v-else
          :size="15"
          class="text-[var(--vs-accent)] shrink-0"
        />
        <span
          class="font-medium text-[var(--vs-text-primary)] truncate"
          :title="activeTab.name"
        >
          {{ activeTab.name }}
        </span>
      </div>

      <!-- Metadata Fields (intentionally omits save status; save status lives on Status Bar) -->
      <dl class="space-y-2.5">
        <div>
          <dt class="text-[11px] uppercase tracking-wider text-[var(--vs-text-muted)]">
            {{ i18n.t('rightPanel.filePath') }}
          </dt>
          <dd
            data-selectable="true"
            class="mt-0.5 font-mono text-[11.5px] text-[var(--vs-text-secondary)] break-all"
          >
            {{ activeTab.path }}
          </dd>
        </div>

        <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
          <dt class="text-[11px] text-[var(--vs-text-muted)]">
            {{ i18n.t('rightPanel.fileSize') }}
          </dt>
          <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)] tabular-nums">
            {{ formatBytes(activeTab.size) }}
          </dd>
        </div>

        <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
          <dt class="flex items-center gap-1 text-[11px] text-[var(--vs-text-muted)]">
            <Clock :size="11" class="shrink-0" />
            <span>{{ i18n.lang === 'vi' ? 'Cập nhật lần cuối' : 'Last modified' }}</span>
          </dt>
          <dd class="mt-0.5 font-mono text-[12px] text-[var(--vs-text-primary)] tabular-nums">
            {{ formattedModifiedAt }}
          </dd>
        </div>

        <div
          v-if="stats"
          class="grid grid-cols-3 gap-2"
        >
          <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
            <dt class="text-[10.5px] text-[var(--vs-text-muted)]">
              {{ i18n.t('rightPanel.words') }}
            </dt>
            <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)] tabular-nums">
              {{ stats.words }}
            </dd>
          </div>
          <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
            <dt class="text-[10.5px] text-[var(--vs-text-muted)]">
              {{ i18n.t('rightPanel.chars') }}
            </dt>
            <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)] tabular-nums">
              {{ stats.chars }}
            </dd>
          </div>
          <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
            <dt class="text-[10.5px] text-[var(--vs-text-muted)]">
              {{ i18n.t('rightPanel.lines') }}
            </dt>
            <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)] tabular-nums">
              {{ stats.lines }}
            </dd>
          </div>
        </div>
      </dl>
    </div>
  </div>
</template>
