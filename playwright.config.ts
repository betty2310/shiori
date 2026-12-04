import { defineConfig } from '@playwright/test';

// Headless Chromium has no GPU in CI; SwiftShader gives software WebGL.
const launchOptions = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };

export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // Software WebGL is slow, so a stable screenshot needs more than the default 5 s.
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, timeout: 30_000 } },
  workers: process.env.CI ? 2 : undefined,
  use: { baseURL: 'http://localhost:5173', launchOptions },
  webServer: { command: 'pnpm dev', url: 'http://localhost:5173', reuseExistingServer: true },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 720 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
