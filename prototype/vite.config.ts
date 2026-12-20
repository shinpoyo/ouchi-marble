import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three') || id.includes('node_modules\\three')) {
            if (id.includes('three.core')) {
              return 'three-core';
            }
            return 'three-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
