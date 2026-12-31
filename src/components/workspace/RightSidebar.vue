<script setup lang="ts">
import { computed } from 'vue';
import { Bell, CheckCheck, FileText, Info, ListTree, Trash2, X } from 'lucide-vue-next';
import { extractMarkdownOutline } from '../../lib/markdown/outline';
import { computeTextStats } from '../../lib/markdown/stats';
import { useResizablePanel } from '../../composables/useResizablePanel';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useShellStore } from '../../stores/shell.store';
import { useTabsStore } from '../../stores/tabs.store';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();

const { isResizing, startResize } = useResizablePanel({
  side: 'right',
  getWidth: () => shell.rightSidebarWidth,
  onResize: (nextWidth) => shell.setRightSidebarWidth(nextWidth),
});

const activeTab = computed(() => tabs.activeTab);

const outlineItems = computed(() => {
  if (!activeTab.value || activeTab.value.kind !== 'markdown') return [];
  return extractMarkdownOutline(activeTab.value.content);
});

const stats = computed(() => {
  if (!activeTab.value) return null;
  return computeTextStats(activeTab.value.content || '');
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function scrollToHeading(text: string): void {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-vs-heading]'));
  const target = nodes.find((el) => el.getAttribute('data-vs-heading') === text);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
</script>

<template>
  <aside
    data-testid="right-sidebar"
    class="relative shrink-0 h-full flex flex-col bg-[var(--vs-bg-sidebar)] border-l border-[var(--vs-border)] select-none"
    :style="{ width: `${shell.rightSidebarWidth}px` }"
  >
    <!-- Left-edge Resize Handle -->
    <div
      class="absolute top-0 left-0 w-[4px] h-full cursor-col-resize transition-colors"
      :class="isResizing ? 'bg-[var(--vs-accent)]' : 'hover:bg-[var(--vs-accent)]/60'"
      @mousedown="startResize"
    />

    <!-- Panel Header -->
    <div class="h-[32px] px-3 flex items-center justify-between border-b border-[var(--vs-border)]">
      <div class="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--vs-text-primary)] min-w-0">
        <ListTree v-if="shell.rightSidebarTab === 'outline'" :size="14" class="text-[var(--vs-text-muted)] shrink-0" />
        <Info v-else-if="shell.rightSidebarTab === 'info'" :size="14" class="text-[var(--vs-text-muted)] shrink-0" />
        <Bell v-else :size="14" class="text-[var(--vs-text-muted)] shrink-0" />
        <span class="truncate">
          {{
            shell.rightSidebarTab === 'outline'
              ? i18n.t('rightRibbon.outline')
              : shell.rightSidebarTab === 'info'
                ? i18n.t('rightRibbon.info')
                : i18n.t('overlay.notiTitle')
          }}
        </span>
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <template v-if="shell.rightSidebarTab === 'notifications'">
          <button
            type="button"
            :aria-label="i18n.t('overlay.markAllRead')"
            :title="i18n.t('overlay.markAllRead')"
            class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="overlay.markAllNotificationsRead()"
          >
            <CheckCheck :size="13" />
          </button>
          <button
            type="button"
            :aria-label="i18n.t('overlay.clearAll')"
            :title="i18n.t('overlay.clearAll')"
            class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-red-400 transition-colors cursor-pointer"
            @click="overlay.clearNotifications()"
          >
            <Trash2 :size="13" />
          </button>
        </template>

        <button
          type="button"
          :aria-label="i18n.t('rightRibbon.hideSidebar')"
          :title="i18n.t('rightRibbon.hideSidebar')"
          class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="shell.rightSidebarOpen = false"
        >
          <X :size="13" />
        </button>
      </div>
    </div>

    <!-- Body -->
    <div class="flex-1 overflow-y-auto p-3">
      <!-- Notifications View (available regardless of whether a note is open) -->
      <template v-if="shell.rightSidebarTab === 'notifications'">
        <div
          v-if="overlay.notifications.length === 0"
          class="py-10 text-center text-[12px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('overlay.notiEmpty') }}
        </div>

        <div v-else class="space-y-2">
          <div
            v-for="item in overlay.notifications"
            :key="item.id"
            class="p-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-1"
            :class="item.read ? 'opacity-70' : ''"
          >
            <div class="flex items-center justify-between gap-2 text-[11px] text-[var(--vs-text-muted)]">
              <span class="font-medium truncate">{{ item.source }}</span>
              <span class="shrink-0">{{ formatTime(item.timestamp) }}</span>
            </div>
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)] break-words">
              {{ item.title }}
            </div>
            <div v-if="item.body" class="text-[12px] text-[var(--vs-text-secondary)] break-words">
              {{ item.body }}
            </div>
          </div>
        </div>
      </template>

      <div
        v-else-if="!activeTab"
        class="py-8 text-center text-[12px] text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('rightPanel.noFileOpen') }}
      </div>

      <!-- Outline View -->
      <template v-else-if="shell.rightSidebarTab === 'outline'">
        <div
          v-if="outlineItems.length === 0"
          class="py-6 text-center text-[12px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('rightPanel.outlineEmpty') }}
        </div>
        <ul v-else class="space-y-0.5">
          <li v-for="(item, idx) in outlineItems" :key="`${item.line}-${idx}`">
            <button
              type="button"
              class="w-full text-left py-1.5 pr-2 rounded-[var(--vs-radius-sm)] text-[12.5px] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors truncate cursor-pointer"
              :style="{ paddingLeft: `${8 + (item.level - 1) * 12}px` }"
              @click="scrollToHeading(item.text)"
            >
              {{ item.text }}
            </button>
          </li>
        </ul>
      </template>

      <!-- File Info View -->
      <template v-else>
        <div class="space-y-3 text-[12px]">
          <div class="flex items-center gap-2 pb-2.5 border-b border-[var(--vs-border)]">
            <FileText :size="15" class="text-[var(--vs-accent)] shrink-0" />
            <span class="font-medium text-[var(--vs-text-primary)] truncate">
              {{ activeTab.name }}
            </span>
          </div>

          <dl class="space-y-2.5">
            <div>
              <dt class="text-[11px] uppercase tracking-wider text-[var(--vs-text-muted)]">
                {{ i18n.t('rightPanel.filePath') }}
              </dt>
              <dd class="mt-0.5 font-mono text-[11.5px] text-[var(--vs-text-secondary)] break-all" data-selectable="true">
                {{ activeTab.path }}
              </dd>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
                <dt class="text-[11px] text-[var(--vs-text-muted)]">{{ i18n.t('rightPanel.fileSize') }}</dt>
                <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)]">
                  {{ formatBytes(activeTab.size) }}
                </dd>
              </div>
              <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
                <dt class="text-[11px] text-[var(--vs-text-muted)]">{{ i18n.t('rightPanel.status') }}</dt>
                <dd class="mt-0.5 text-[12px] text-[var(--vs-text-primary)]">
                  {{ activeTab.isDirty ? i18n.t('canvas.unsaved') : i18n.t('canvas.saved') }}
                </dd>
              </div>
            </div>

            <div
              v-if="stats && (activeTab.kind === 'markdown' || activeTab.kind === 'text')"
              class="grid grid-cols-3 gap-2"
            >
              <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
                <dt class="text-[10.5px] text-[var(--vs-text-muted)]">{{ i18n.t('rightPanel.words') }}</dt>
                <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)]">{{ stats.words }}</dd>
              </div>
              <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
                <dt class="text-[10.5px] text-[var(--vs-text-muted)]">{{ i18n.t('rightPanel.chars') }}</dt>
                <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)]">{{ stats.chars }}</dd>
              </div>
              <div class="p-2 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
                <dt class="text-[10.5px] text-[var(--vs-text-muted)]">{{ i18n.t('rightPanel.lines') }}</dt>
                <dd class="mt-0.5 font-mono text-[12.5px] text-[var(--vs-text-primary)]">{{ stats.lines }}</dd>
              </div>
            </div>
          </dl>
        </div>
      </template>
    </div>
  </aside>
</template>
