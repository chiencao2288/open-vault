import { ListTree } from 'lucide-vue-next';
import type { BuiltinPluginContext, BuiltinPluginDefinition } from '../../core';
import OutlinePanel from './OutlinePanel.vue';

/**
 * Built-in Document Outline plugin (`builtin.outline`).
 *
 * Registers a Right Dock sidebar panel (`id: 'outline'`, `order: 10`) that extracts
 * Markdown headings with clean stripped labels and jumps accurately by line number
 * in both preview (`read`/`split`) and editor (`write`/`split`) modes.
 */
export const outlineBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.outline',
  nameKey: 'builtin.outline.name',
  descKey: 'builtin.outline.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx: BuiltinPluginContext): void {
    ctx.registerSidebarPanel({
      id: 'outline',
      side: 'right',
      title: () => ctx.t('rightRibbon.outline'),
      icon: ListTree,
      order: 10,
      component: OutlinePanel,
    });
  },
};
