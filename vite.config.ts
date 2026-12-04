import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base, so the build works on GitHub Pages under any path.
  base: './',
  server: { port: 5173, strictPort: true, allowedHosts: true },
  preview: { port: 5173, strictPort: true, allowedHosts: true },
});
