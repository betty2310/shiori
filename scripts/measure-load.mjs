// Measures how fast Shiori loads, the way a visitor gets her from GitHub Pages.
//
//   pnpm build && node scripts/measure-load.mjs [distDir] [--runs=3] [--device=desktop,phone] [--net=none,4g,3g]
//
// It serves distDir like GitHub Pages does (gzip, cache-control max-age=600, ETag), opens the page in
// Chromium with software WebGL, and reads the app's performance marks:
//   shiori:model-parsed  the VRM is parsed and set up (loadShiori resolved)
//   shiori:first-frame   the frame after the first render of the model
// Cold runs use a new browser profile (empty disk cache); the warm run then opens the page again in that
// profile, within max-age. (An incognito context has a memory cache that does not keep an 18 MB file.)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from '@playwright/test';

const args = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')),
);
const root = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'dist');
const runs = Number(args.runs ?? 3);

// Chrome DevTools presets. Throughput in bytes per second, latency in ms.
const networks = {
  none: null,
  '4g': { latency: 165, downloadThroughput: (9_000_000 / 8) * 0.9, uploadThroughput: (1_500_000 / 8) * 0.9 },
  '3g': { latency: 562.5, downloadThroughput: (1_600_000 / 8) * 0.9, uploadThroughput: (750_000 / 8) * 0.9 },
};
// The phone profile also slows the CPU 4× (as Lighthouse does for mobile).
const devices = {
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, cpu: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, cpu: 4 },
};
const pick = (list, all) => (list ? list.split(',') : Object.keys(all));

// ── A static server with GitHub Pages headers ──
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
const gzipped = new Map();
const server = http.createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (file.endsWith('/')) file += 'index.html';
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  const stat = fs.statSync(file);
  const etag = `W/"${stat.mtimeMs.toString(16)}-${stat.size.toString(16)}"`;
  const headers = { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=600', etag, vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
  if (!gzipped.has(file)) gzipped.set(file, zlib.gzipSync(fs.readFileSync(file), { level: 6 }));
  const body = gzipped.get(file);
  res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': body.length }).end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

// ── One page load ──
async function load(context, net, cpu) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (net) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...net });
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.addInitScript(() => {
    window.__longTasks = [];
    new PerformanceObserver((list) => window.__longTasks.push(...list.getEntries().map((e) => [e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base, { waitUntil: 'commit' });
  await page.waitForFunction(() => performance.getEntriesByName('shiori:first-frame').length > 0, null, { timeout: 600_000, polling: 100 });
  const m = await page.evaluate(() => {
    const at = (name) => performance.getEntriesByName(name)[0]?.startTime ?? null;
    const resources = performance.getEntriesByType('resource');
    const models = resources.filter((r) => /\.vrm(\?|$)/.test(r.name));
    const model = models[0];
    const scripts = resources.filter((r) => r.initiatorType === 'script' || /\.js(\?|$)/.test(r.name));
    const firstFrame = at('shiori:first-frame');
    return {
      fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
      modelStart: model?.startTime ?? null,
      modelEnd: model?.responseEnd ?? null,
      modelTransfer: model?.transferSize ?? null,
      modelDecoded: model?.decodedBodySize ?? null,
      // 1 when the fetch in loading.ts reuses the <link rel=preload> response.
      modelRequests: models.length,
      jsTransfer: scripts.reduce((s, r) => s + r.transferSize, 0),
      parsed: at('shiori:model-parsed'),
      firstFrame,
      // Total blocking time from navigation to the first frame: what makes the page freeze.
      tbt: window.__longTasks.filter(([s]) => s < firstFrame).reduce((s, [, d]) => s + Math.max(0, d - 50), 0),
      longest: Math.max(0, ...window.__longTasks.filter(([s]) => s < firstFrame).map(([, d]) => d)),
    };
  });
  await page.close();
  if (errors.length) m.errors = errors;
  return m;
}

const rows = [];
const launchArgs = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
for (const deviceName of pick(args.device, devices)) {
  const { cpu, ...device } = devices[deviceName];
  for (const netName of pick(args.net, networks)) {
    for (let i = 0; i < runs; i++) {
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shiori-measure-'));
      const context = await chromium.launchPersistentContext(profile, { ...device, args: launchArgs });
      for (const cache of ['cold', 'warm']) {
        const m = await load(context, networks[netName], cpu);
        const row = { device: deviceName, net: netName, cache, run: i, ...m };
        rows.push(row);
        console.error(JSON.stringify(row));
      }
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  }
}
server.close();

// ── Summary: medians per device, network and cache ──
const median = (xs) => {
  const s = xs.filter((x) => x !== null).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const groups = Object.groupBy(rows, (r) => `${r.device}|${r.net}|${r.cache}`);
const sec = (ms) => (ms === null ? '–' : (ms / 1000).toFixed(2));
console.log('| device | network | cache | FCP s | model downloaded s | parsed s | first frame s | blocking ms | longest task ms | model bytes on wire |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [key, g] of Object.entries(groups)) {
  const [device, net, cache] = key.split('|');
  const med = (k) => median(g.map((r) => r[k]));
  console.log(`| ${device} | ${net} | ${cache} | ${sec(med('fcp'))} | ${sec(med('modelEnd'))} | ${sec(med('parsed'))} | ${sec(med('firstFrame'))} | ${Math.round(med('tbt'))} | ${Math.round(med('longest'))} | ${med('modelTransfer')} |`);
}
if (args.json) fs.writeFileSync(args.json, JSON.stringify(rows, null, 1));
