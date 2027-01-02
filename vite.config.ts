import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@core': path.resolve(import.meta.dirname, 'src/core'),
      '@builtins': path.resolve(import.meta.dirname, 'src/builtins'),
    },
  },
  optimizeDeps: {
    include: ['vue', 'pinia'],
  },
  build: {
    target: 'es2022',
    cssMinify: true,
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
  },
});
