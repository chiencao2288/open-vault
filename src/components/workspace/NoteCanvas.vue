<script setup lang="ts">
import { computed } from 'vue';
import {
  BookOpen,
  Columns2,
  Command,
  FilePlus,
  FileText,
  PenLine,
} from 'lucide-vue-next';
import type { MarkdownViewMode } from '../../types';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import { useTabsStore } from '../../stores/tabs.store';
import { useVaultStore } from '../../stores/vault.store';
import BinaryViewer from '../viewers/BinaryViewer.vue';
import ImageViewer from '../viewers/ImageViewer.vue';
import MarkdownViewer from '../viewers/MarkdownViewer.vue';
import PdfViewer from '../viewers/PdfViewer.vue';
import PlainTextViewer from '../viewers/PlainTextViewer.vue';
import PluginViewHost from '../viewers/PluginViewHost.vue';
import PluginViewTabHost from '../viewers/PluginViewTabHost.vue';

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const activeTab = computed(() => tabs.activeTab);

const matchingPluginViews = computed(() =>
  activeTab.value && activeTab.value.kind !== 'plugin-view'
    ? pluginsStore.getFileViewsForFilename(activeTab.value.name)
    : []
);

const activePluginView = computed(() => {
  const tab = activeTab.value;
  if (!tab || matchingPluginViews.value.length === 0) return null;
  return matchingPluginViews.value[0];
});

const actionBarItems = computed(() =>
  pluginsStore.getActionBarItemsForFilename(activeTab.value?.name)
);

const leftActions = computed(() =>
  actionBarItems.value.filter((item) => item.align === 'left')
);
const centerActions = computed(() =>
  actionBarItems.value.filter((item) => item.align === 'center')
);
const rightActions = computed(() =>
  actionBarItems.value.filter((item) => item.align === 'right')
);

const showMarkdownModeSwitcher = computed(() =>
  Boolean(activeTab.value && activeTab.value.kind === 'markdown' && !activePluginView.value)
);

const showActionBar = computed(
  () =>
    leftActions.value.length > 0 ||
    centerActions.value.length > 0 ||
    rightActions.value.length > 0 ||
    showMarkdownModeSwitcher.value
);

function handleModeChange(mode: MarkdownViewMode): void {
  if (!activeTab.value) return;
  tabs.setMarkdownMode(activeTab.value.path, mode);
}
</script>

<template>
  <main class="flex-1 min-w-0 h-full flex flex-col bg-[var(--vs-bg-app)] overflow-hidden">
    <!-- Dedicated 3-Slot Action Bar (Left | Center | Right) directly beneath the top tab bar -->
    <div
      v-if="showActionBar"
      data-testid="plugin-action-bar"
      class="h-[32px] w-full shrink-0 px-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-[var(--vs-bg-sidebar)] border-b border-[var(--vs-border)] select-none"
    >
      <!-- Left Slot: Plugin Left Actions -->
      <div data-slot="left" class="flex items-center justify-start gap-1 min-w-0 overflow-hidden">
        <button
          v-for="item in leftActions"
          :key="item.id"
          type="button"
          :disabled="item.disabled"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
          <span class="truncate max-w-[140px]">{{ item.label }}</span>
        </button>
      </div>

      <!-- Center Slot: Plugin Center Actions -->
      <div data-slot="center" class="flex items-center justify-center gap-1 min-w-0">
        <button
          v-for="item in centerActions"
          :key="item.id"
          type="button"
          :disabled="item.disabled"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
          <span class="truncate max-w-[140px]">{{ item.label }}</span>
        </button>
      </div>

      <!-- Right Slot: Plugin Right Actions + Document Layout / Viewer / Save Actions -->
      <div data-slot="right" class="flex items-center justify-end gap-1.5 min-w-0">
        <button
          v-for="item in rightActions"
          :key="item.id"
          type="button"
          :disabled="item.disabled"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
          <span class="truncate max-w-[140px]">{{ item.label }}</span>
        </button>

        <!-- Markdown Layout Switcher (Write | Split | Read) -->
        <div
          v-if="showMarkdownModeSwitcher"
          class="inline-flex items-center gap-[1px] rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-app)] p-[1px] shrink-0"
        >
          <button
            type="button"
            :title="i18n.t('canvas.modeWrite')"
            :aria-label="i18n.t('canvas.modeWrite')"
            :aria-pressed="activeTab!.mdMode === 'write'"
            class="inline-flex items-center justify-center w-[24px] h-[20px] rounded-[3px] transition-colors cursor-pointer"
            :class="
              activeTab!.mdMode === 'write'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="handleModeChange('write')"
          >
            <PenLine :size="12.5" />
          </button>
          <button
            type="button"
            :title="i18n.t('canvas.modeSplit')"
            :aria-label="i18n.t('canvas.modeSplit')"
            :aria-pressed="activeTab!.mdMode === 'split'"
            class="inline-flex items-center justify-center w-[24px] h-[20px] rounded-[3px] transition-colors cursor-pointer"
            :class="
              activeTab!.mdMode === 'split'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="handleModeChange('split')"
          >
            <Columns2 :size="12.5" />
          </button>
          <button
            type="button"
            :title="i18n.t('canvas.modeRead')"
            :aria-label="i18n.t('canvas.modeRead')"
            :aria-pressed="activeTab!.mdMode === 'read'"
            class="inline-flex items-center justify-center w-[24px] h-[20px] rounded-[3px] transition-colors cursor-pointer"
            :class="
              activeTab!.mdMode === 'read'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="handleModeChange('read')"
          >
            <BookOpen :size="12.5" />
          </button>
        </div>
      </div>
    </div>

    <!-- Empty Workspace State -->
    <div
      v-if="!activeTab"
      class="flex-1 flex flex-col items-center justify-center p-8 text-center"
    >
      <div
        class="w-12 h-12 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-muted)] mb-4"
      >
        <FileText :size="22" />
      </div>
      <h2 class="text-[16px] font-semibold text-[var(--vs-text-primary)]">
        {{ i18n.t('canvas.emptyTitle') }}
      </h2>
      <p class="text-[13px] text-[var(--vs-text-muted)] mt-1.5 max-w-[340px]">
        {{ i18n.t('canvas.emptyDesc') }}
      </p>
      <div class="flex items-center gap-2.5 mt-5">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
          @click="vault.createNewNote('')"
        >
          <FilePlus :size="14" />
          <span>{{ i18n.t('canvas.newNoteBtn') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="shell.commandPaletteOpen = true"
        >
          <Command :size="14" />
          <span>{{ i18n.t('canvas.commandBtn') }}</span>
        </button>
      </div>
    </div>

    <!-- Active File Content Area -->
    <div v-else class="flex-1 min-h-0 overflow-hidden">
      <PluginViewTabHost
        v-if="activeTab.kind === 'plugin-view'"
        :key="activeTab.path"
        :tab="activeTab"
      />
      <PluginViewHost
        v-else-if="activePluginView"
        :key="`${activePluginView.pluginId}:${activeTab.path}`"
        :registration="activePluginView"
        :tab="activeTab"
        @change="(next) => vault.updateFileContent(activeTab!.path, next)"
        @save="() => vault.saveFile(activeTab!.path)"
      />
      <MarkdownViewer
        v-else-if="activeTab.kind === 'markdown'"
        :key="activeTab.path"
        :tab="activeTab"
        @change="(next) => vault.updateFileContent(activeTab!.path, next)"
      />
      <PlainTextViewer
        v-else-if="activeTab.kind === 'text'"
        :key="activeTab.path"
        :tab="activeTab"
        @change="(next) => vault.updateFileContent(activeTab!.path, next)"
      />
      <ImageViewer
        v-else-if="activeTab.kind === 'image' || activeTab.kind === 'svg'"
        :key="activeTab.path"
        :tab="activeTab"
        @change="(next) => vault.updateFileContent(activeTab!.path, next)"
      />
      <PdfViewer
        v-else-if="activeTab.kind === 'pdf'"
        :key="activeTab.path"
        :tab="activeTab"
      />
      <BinaryViewer
        v-else
        :key="activeTab.path"
        :tab="activeTab"
      />
    </div>
  </main>
</template>
