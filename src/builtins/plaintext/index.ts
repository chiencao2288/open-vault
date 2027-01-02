import { defineAsyncComponent } from 'vue';
import type { BuiltinPluginContext, BuiltinPluginDefinition } from '../../core';

const PLAINTEXT_EXTENSIONS = [
  '.txt',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.css',
  '.scss',
  '.html',
  '.htm',
  '.xml',
  '.csv',
  '.tsv',
  '.log',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.vue',
  '.rs',
  '.py',
  '.go',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.sh',
  '.sql',
  '.env',
];

const LazyPlainTextViewer = defineAsyncComponent(() => import('./PlainTextViewer.vue'));

/**
 * Built-in Plain Text & Source Code Editor plugin (`builtin.plaintext`).
 *
 * Registers a lazy-loaded monospaced editor into Slot 1 (`priority: 5`) supporting
 * common code/configuration extensions and any tab classified as `kind === 'text'`.
 */
export const plaintextBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.plaintext',
  nameKey: 'builtin.plaintext.name',
  descKey: 'builtin.plaintext.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx: BuiltinPluginContext): void {
    ctx.registerFileViewer({
      id: 'viewer',
      label: ctx.t('builtin.plaintext.name'),
      extensions: PLAINTEXT_EXTENSIONS,
      matcher: (tab) => tab.kind === 'text',
      priority: 5,
      component: LazyPlainTextViewer,
    });
  },
};
