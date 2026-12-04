// Capture deterministic renders: node scripts/shot.mjs <outDir> <view[:action@time][:expr]>...
// Example: node scripts/shot.mjs /tmp/shots front back face:peek@1.2
import { chromium } from '@playwright/test';

const [outDir, ...specs] = process.argv.slice(2);
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const size = (process.env.SIZE ?? '900x1200').split('x').map(Number);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
page.on('console', (m) => m.type() === 'error' && console.error('console error:', m.text().slice(0, 600)));
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`${base}/?test=1&paused=1${process.env.QUERY ?? ''}`);
await page.waitForFunction(() => window.__shiori?.ready);
for (const spec of specs) {
  const [view, act, expr] = spec.split(':');
  await page.evaluate(
    ({ view, act, expr }) => {
      const s = window.__shiori;
      s.setView(view);
      if (expr) s.setExpression(expr);
      if (act) {
        const [name, t] = act.split('@');
        s.play(name);
        s.advance(Number(t ?? 1));
      } else s.advance(1.5);
    },
    { view, act, expr },
  );
  const file = `${outDir}/${spec.replace(/[:@]/g, '-')}.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
