import { FolderTree } from 'lucide-vue-next';
import {
  getParentPath,
  useShellStore,
  type BuiltinPluginContext,
  type BuiltinPluginDefinition,
} from '../../core';
import ExplorerPanel from './ExplorerPanel.vue';

/**
 * Built-in File Explorer plugin (`builtin.explorer`).
 *
 * Registers the primary Left Dock directory tree panel (`id: 'files'`, `order: 10`)
 * with quick filtering, drag-and-drop file moving, context menu actions, and automatic
 * ancestor folder expansion whenever a nested Vault file is opened.
 */
export const explorerBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.explorer',
  nameKey: 'builtin.explorer.name',
  descKey: 'builtin.explorer.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx: BuiltinPluginContext): void {
    const shell = useShellStore();

    ctx.registerSidebarPanel({
      id: 'files',
      side: 'left',
      title: () => ctx.t('builtin.explorer.name'),
      icon: FolderTree,
      order: 10,
      component: ExplorerPanel,
    });

    // Ensure parent directories expand automatically when any nested file is opened
    ctx.onEvent('file:opened', ({ path }) => {
      if (!path || path.startsWith('vs-view://')) return;
      const parentDir = getParentPath(path);
      if (parentDir) {
        shell.expandDir(parentDir);
      }
    });
  },
};
