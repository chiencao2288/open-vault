import { defineAsyncComponent } from 'vue';
import type { BuiltinPluginDefinition } from '../../core';

/**
 * Lazy-loaded Image & SVG viewer component.
 */
const AsyncImageViewer = defineAsyncComponent(() => import('./ImageViewer.vue'));

/**
 * Built-in Image & SVG Viewer plugin (`builtin.image`).
 *
 * Registers an interactive raster image and editable SVG viewer into Slot 1
 * (`FileViewerSlot`) at built-in priority `20`. Supports pixel-accurate zooming
 * without negative scroll clipping, `Ctrl + Wheel` smooth scaling, Fit-to-Window,
 * and live Blob-URL SVG previews for unsaved source edits.
 */
export const imageBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.image',
  nameKey: 'builtin.image.name',
  descKey: 'builtin.image.desc',
  version: '1.0.0',
  defaultEnabled: true,
  activate(ctx) {
    ctx.registerFileViewer({
      id: 'image-viewer',
      label: 'Image & SVG Viewer',
      extensions: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico', '.svg'],
      priority: 20,
      component: AsyncImageViewer,
    });
  },
};
