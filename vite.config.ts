import { statSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base, so the build works on GitHub Pages under any path.
  base: './',
  // The loading bar needs the model size: GitHub Pages gzips the file, so Content-Length is not it.
  define: { __MODEL_BYTES__: statSync('public/models/shiori.vrm').size },
  // The 3D code (three.js, three-vrm) is about 800 kB; it is a separate chunk that loads
  // while the loading screen shows.
  build: { chunkSizeWarningLimit: 900 },
  server: { port: 5173, strictPort: true, allowedHosts: true },
  preview: { port: 5173, strictPort: true, allowedHosts: true },
});
