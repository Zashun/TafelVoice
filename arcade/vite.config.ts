import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: '../public/arcade',
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: false,
  },
});
