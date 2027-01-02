import { Info } from 'lucide-vue-next';
import type { BuiltinPluginContext, BuiltinPluginDefinition } from '../../core';
import FileInfoPanel from './FileInfoPanel.vue';

/**
 * Built-in File Info plugin (`builtin.file-info`).
 *
 * Registers a Right Dock sidebar panel (`id: 'info'`, `order: 20`) displaying active file
 * metadata (name, relative path, formatted byte size, last modified timestamp, and
 * word/character/line counters for Markdown and text files).
 */
export const fileInfoBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.file-info',
  nameKey: 'builtin.fileInfo.name',
  descKey: 'builtin.fileInfo.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx: BuiltinPluginContext): void {
    ctx.registerSidebarPanel({
      id: 'info',
      side: 'right',
      title: () => ctx.t('rightRibbon.info'),
      icon: Info,
      order: 20,
      component: FileInfoPanel,
    });
  },
};
