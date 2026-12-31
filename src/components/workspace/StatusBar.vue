<script setup lang="ts">
import { computed } from 'vue';
import { computeTextStats } from '../../lib/markdown/stats';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useTabsStore } from '../../stores/tabs.store';

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const tabs = useTabsStore();

const activeTab = computed(() => tabs.activeTab);

const textStats = computed(() => {
  const tab = activeTab.value;
  if (!tab || (tab.kind !== 'markdown' && tab.kind !== 'text')) return null;
  return computeTextStats(tab.content || '');
});

const leftPluginItems = computed(() =>
  pluginsStore.pluginStatusBarItems.filter((item) => item.align === 'left')
);

const centerPluginItems = computed(() =>
  pluginsStore.pluginStatusBarItems.filter((item) => item.align === 'center')
);

const rightPluginItems = computed(() =>
  pluginsStore.pluginStatusBarItems.filter(
    (item) => item.align !== 'left' && item.align !== 'center'
  )
);
</script>

<template>
  <footer
    data-testid="workspace-status-bar"
    class="h-[26px] w-full shrink-0 px-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-[var(--vs-bg-ribbon)] border-t border-[var(--vs-border)] text-[11.5px] text-[var(--vs-text-secondary)] select-none"
  >
    <!-- Left Status Region: File Path / Saved Status + Left Plugin Status Items -->
    <div class="flex items-center justify-start gap-2 min-w-0">
      <span
        v-if="activeTab && activeTab.kind !== 'plugin-view'"
        :title="activeTab.path"
        class="truncate max-w-[260px] text-[var(--vs-text-muted)] font-mono text-[11px]"
      >
        {{ activeTab.path }}
      </span>

      <span
        v-if="activeTab && activeTab.kind !== 'plugin-view'"
        class="text-[11px] shrink-0"
        :class="activeTab.isDirty ? 'text-[var(--vs-accent)] font-medium' : 'text-[var(--vs-text-muted)]'"
      >
        · {{ activeTab.isDirty ? i18n.t('canvas.unsaved') : i18n.t('canvas.saved') }}
      </span>

      <template v-for="item in leftPluginItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded text-[11px] transition-colors cursor-pointer shrink-0"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </button>
        <span
          v-else
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1 text-[11px] text-[var(--vs-text-muted)] shrink-0"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </span>
      </template>
    </div>

    <!-- Center Status Region: Center Plugin Status Items -->
    <div class="flex items-center justify-center gap-2 min-w-0">
      <template v-for="item in centerPluginItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded text-[11px] transition-colors cursor-pointer shrink-0"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </button>
        <span
          v-else
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1 text-[11px] text-[var(--vs-text-muted)] shrink-0"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </span>
      </template>
    </div>

    <!-- Right Status Region: Right Plugin Status Items + Pure Document Stats -->
    <div class="flex items-center justify-end gap-2.5 shrink-0">
      <template v-for="item in rightPluginItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded text-[11px] transition-colors cursor-pointer"
          :class="
            item.active
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </button>
        <span
          v-else
          :title="item.title || item.label"
          class="inline-flex items-center gap-1 px-1 text-[11px] text-[var(--vs-text-muted)]"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ item.label }}</span>
        </span>
      </template>

      <span
        v-if="textStats"
        class="text-[11px] text-[var(--vs-text-muted)] tabular-nums"
      >
        {{ i18n.t('rightPanel.words') }}: {{ textStats.words }} · {{ i18n.t('rightPanel.chars') }}: {{ textStats.chars }}
      </span>
    </div>
  </footer>
</template>
