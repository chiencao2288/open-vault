import {
  useTabsStore,
  type BuiltinPluginContext,
  type BuiltinPluginDefinition,
  type OpenTab,
} from '../../core';
import { computeTextStats } from '../markdown/parser/stats';

/**
 * Determines whether a workspace tab supports editable save-state tracking.
 *
 * Read-only binary, image, PDF, and virtual tabs return `false` so the Status Bar
 * never displays a misleading "Saved" indicator on non-editable documents.
 *
 * @param  tab
 *         Active workspace tab or `null`.
 * @returns `true` if save state (`Đã lưu` / `Chưa lưu`) should be shown.
 */
export function isEditableStatusTab(tab: OpenTab | null): boolean {
  if (!tab || tab.kind === 'virtual') return false;
  return (
    tab.kind === 'markdown' ||
    tab.kind === 'text' ||
    tab.kind === 'svg' ||
    tab.isDirty
  );
}

/**
 * Built-in Workspace Status Bar plugin (`builtin.workspace-status`).
 *
 * Registers three reactive Status Bar items into Slot 6:
 * - Left (`priority: 10`): Active file relative path (hidden on Virtual Tabs)
 * - Left (`priority: 20`): Save state (`· Chưa lưu` / `· Đã lưu`, visible only for editable tabs)
 * - Right (`priority: 90`): Word & character counter for Markdown and plain-text files
 */
export const workspaceStatusBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.workspace-status',
  nameKey: 'builtin.workspaceStatus.name',
  descKey: 'builtin.workspaceStatus.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx: BuiltinPluginContext): void {
    const tabs = useTabsStore();

    // Left Zone (priority 10): Active Vault file path
    ctx.registerStatusBarItem({
      id: 'active-path',
      align: 'left',
      priority: 10,
      visible: () => {
        const tab = tabs.activeTab;
        return Boolean(tab && tab.kind !== 'virtual');
      },
      label: () => tabs.activeTab?.path ?? '',
      title: () => tabs.activeTab?.path ?? '',
      tone: 'muted',
    });

    // Left Zone (priority 20): Save status (editable tabs only)
    ctx.registerStatusBarItem({
      id: 'save-status',
      align: 'left',
      priority: 20,
      visible: () => isEditableStatusTab(tabs.activeTab),
      label: () => {
        const tab = tabs.activeTab;
        if (!tab) return '';
        return `· ${tab.isDirty ? ctx.t('canvas.unsaved') : ctx.t('canvas.saved')}`;
      },
      tone: () => (tabs.activeTab?.isDirty ? 'accent' : 'muted'),
    });

    // Right Zone (priority 90): Word & character counter for text/markdown tabs (memoized by content)
    let lastStatsContent: string | null = null;
    let lastStatsValue = { words: 0, chars: 0, lines: 0 };
    ctx.registerStatusBarItem({
      id: 'text-metrics',
      align: 'right',
      priority: 90,
      visible: () => {
        const tab = tabs.activeTab;
        return Boolean(tab && (tab.kind === 'markdown' || tab.kind === 'text'));
      },
      label: () => {
        const tab = tabs.activeTab;
        if (!tab) return '';
        const text = tab.content || '';
        if (text !== lastStatsContent) {
          lastStatsContent = text;
          lastStatsValue = computeTextStats(text);
        }
        return `${ctx.t('rightPanel.words')}: ${lastStatsValue.words} · ${ctx.t('rightPanel.chars')}: ${lastStatsValue.chars}`;
      },
      tone: 'muted',
    });
  },
};
