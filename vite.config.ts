import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@lib': path.resolve(import.meta.dirname, 'src/lib'),
      '@stores': path.resolve(import.meta.dirname, 'src/stores'),
      '@composables': path.resolve(import.meta.dirname, 'src/composables'),
      '@components': path.resolve(import.meta.dirname, 'src/components'),
      '@ui': path.resolve(import.meta.dirname, 'src/components/ui'),
      '@types': path.resolve(import.meta.dirname, 'src/types'),
    },
  },
  optimizeDeps: {
    include: ['vue', 'pinia', 'lucide-vue-next'],
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
  },
});
