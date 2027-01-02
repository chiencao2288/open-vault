import { defineAsyncComponent } from 'vue';
import type { BuiltinPluginDefinition } from '../../core';

/**
 * Lazy-loaded PDF viewer component so `pdfjs-dist` and its worker bundle are
 * never parsed or allocated until the user actually opens a `.pdf` file.
 */
const AsyncPdfViewer = defineAsyncComponent(() => import('./PdfViewer.vue'));

/**
 * Built-in PDF Viewer plugin (`builtin.pdf`).
 *
 * Registers an asynchronous, memory-bounded PDF.js document viewer into Slot 1
 * (`FileViewerSlot`) at built-in priority `20`, allowing external community PDF
 * viewers (`priority >= 100`) to override it seamlessly.
 *
 * Features include lazy page rasterization, offscreen canvas & text-layer memory
 * eviction (`±4` pages around the active viewport), thumbnail sidebar, outline
 * bookmark tree, rotation, smooth zoom, and full-document text search.
 */
export const pdfBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.pdf',
  nameKey: 'builtin.pdf.name',
  descKey: 'builtin.pdf.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx) {
    ctx.registerFileViewer({
      id: 'pdf-viewer',
      label: 'PDF Viewer',
      extensions: ['.pdf'],
      priority: 20,
      component: AsyncPdfViewer,
    });
  },
};
