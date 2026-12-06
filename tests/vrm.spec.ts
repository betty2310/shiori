import { expect, test, type Page } from '@playwright/test';
import { actions } from '../src/shiori/actions';

/** The Blender-made VRM (public/models/shiori.vrm), loaded with ?model=vrm. */
test.skip(({ viewport }) => viewport!.width < 600, 'desktop viewport only: the VRM is slow to load in software WebGL');

interface VrmApi {
  ready: boolean;
  currentAction: string;
  springTips: Record<string, [number, number, number]>;
  springPenetrations: Record<string, number>;
  vrmExpressions: Record<string, number>;
  play(name: string): boolean;
  setExpression(name: string): boolean;
  blink(): void;
  advance(seconds: number): void;
  setView(name: string): void;
  pixelStats(): { coverage: number; grey: number; red: number; dark: number; white: number };
}
async function open(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?test=1&paused=1&model=vrm');
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 45_000 });
  return errors;
}

// Chain ends are keyed by their last joint; the position is its tail (the _end bone).
const TASSEL_TIP = 'J_Sec_BraidTassel2';
const visible = Object.entries(actions).filter(([, a]) => !a.hidden);

test('vrm: loads without errors and shows her colors', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('body')).toHaveAttribute('data-model', 'vrm');
  const stats = await page.evaluate(() => (window.__shiori.advance(1), window.__shiori.pixelStats()));
  expect(stats.coverage).toBeGreaterThan(0.05);
  expect(stats.coverage).toBeLessThan(0.6);
  expect(stats.grey, 'silver hair').toBeGreaterThan(0.003);
  expect(stats.dark, 'corset and skirt').toBeGreaterThan(0.02);
  expect(stats.white, 'sleeves and underskirt').toBeGreaterThan(0.01);
  const face = await page.evaluate(() => (window.__shiori.setView('face'), window.__shiori.pixelStats()));
  expect(face.red, 'red eye').toBeGreaterThan(0.0002);
  expect(errors).toEqual([]);
});

test('vrm: every action plays and returns to idle', async ({ page }) => {
  await open(page);
  for (const [name, action] of visible) {
    await page.locator(`button[data-action="${name}"]`).click();
    const length = action.keys.at(-1)!.t;
    const state = await page.evaluate((t) => {
      const s = window.__shiori;
      const playing = s.currentAction;
      s.advance(t + 1);
      return { playing, after: s.currentAction };
    }, length);
    expect(state, name).toEqual({ playing: name, after: 'idle' });
  }
});

test('vrm: expressions and blink drive the VRM expressions', async ({ page }) => {
  await open(page);
  const weights = await page.evaluate(() => {
    const s = window.__shiori as unknown as VrmApi;
    const read = (name: string) => (s.setExpression(name), s.advance(0.2), s.vrmExpressions);
    const out = { happy: read('happy'), surprised: read('surprised'), calm: read('calm'), blink: {} as Record<string, number> };
    s.blink();
    s.advance(0.08);
    out.blink = s.vrmExpressions;
    return out;
  });
  expect(weights.happy.happy).toBeGreaterThan(0.9);
  expect(weights.surprised.surprised).toBeGreaterThan(0.9);
  expect(weights.calm.happy).toBe(0);
  expect(weights.blink.blink).toBeGreaterThan(0.9);
});

test('vrm: the braid tassel swings in a twirl and settles; skirt and tassel stay out of colliders', async ({ page }) => {
  await open(page);
  const result = await page.evaluate((tip) => {
    const s = window.__shiori as unknown as VrmApi;
    const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const ours = () => Object.entries(s.springPenetrations).filter(([n]) => /Skirt|Tassel/.test(n) && !/Coat/.test(n));
    s.advance(2);
    const rest = s.springTips[tip];
    let swing = 0;
    let penetration = -Infinity;
    for (const name of ['twirl', 'jump', 'bow']) {
      s.play(name);
      for (let t = 0; t < 2.5; t += 0.05) {
        s.advance(0.05);
        swing = Math.max(swing, dist(s.springTips[tip], rest));
        for (const [, v] of ours()) penetration = Math.max(penetration, v);
      }
    }
    s.advance(2);
    const a = s.springTips[tip];
    s.advance(0.25);
    return { swing, penetration, restOffset: dist(a, rest), drift: dist(s.springTips[tip], a), chains: ours().length };
  }, TASSEL_TIP);
  expect(result.chains, 'skirt and tassel chain ends').toBeGreaterThan(20);
  expect(result.swing, 'tassel travel').toBeGreaterThan(0.1);
  expect(result.drift, 'tassel still moving 2 s later').toBeLessThan(0.01);
  expect(result.restOffset, 'tassel back at rest').toBeLessThan(0.03);
  expect(result.penetration, 'skirt or tassel inside a collider').toBeLessThan(0.012);
});
