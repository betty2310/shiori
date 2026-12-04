import { expect, test, type Page } from '@playwright/test';
import { actions } from '../src/shiori/actions';

/** The page API that `?test=1` exposes as window.__shiori (see src/main.ts). */
interface ShioriApi {
  ready: boolean;
  fps: number;
  drawCalls: number;
  currentAction: string;
  face: { expression: string; eye: string; mouth: string; eyeOpen: number; mouthOpen: number; lookX: number; lookY: number };
  bones: Record<string, [number, number, number]>;
  headYaw: number;
  springTips: Record<string, [number, number, number]>;
  springPenetration: number;
  bubble: string | null;
  play(name: string): boolean;
  setExpression(name: string): boolean;
  blink(): void;
  lookAt(x: number, y: number): void;
  pause(value?: boolean): void;
  advance(seconds: number): void;
  setView(name: string): void;
  pixelStats(): { coverage: number; grey: number; red: number; dark: number; white: number; bounds: { left: number; right: number; top: number; bottom: number } };
}
declare global {
  interface Window {
    __shiori: ShioriApi;
  }
}

const BRAID_TIP = 'braid9';
const visible = Object.entries(actions).filter(([, a]) => !a.hidden);
const lengthOf = (name: string) => actions[name].keys.at(-1)!.t;

/** Opens the page paused in test mode; tests then step time with advance(). */
async function open(page: Page, query = '') {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?test=1&paused=1${query}`);
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 5000 });
  return errors;
}

test('load: ready within 5 s, no console or WebGL errors', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => window.__shiori.advance(1));
  await expect(page.locator('canvas#stage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('not blank: she covers 10–60% of the canvas with her signature colors', async ({ page }) => {
  await open(page);
  const stats = await page.evaluate(() => window.__shiori.pixelStats());
  expect(stats.coverage).toBeGreaterThan(0.1);
  expect(stats.coverage).toBeLessThan(0.6);
  expect(stats.grey, 'silver hair').toBeGreaterThan(0.003);
  expect(stats.dark, 'dark skirt and corset').toBeGreaterThan(0.02);
  expect(stats.white, 'blouse and underskirt').toBeGreaterThan(0.02);
  // The eye is small in the full-body view; look for the red in the face close-up.
  const face = await page.evaluate(() => (window.__shiori.setView('face'), window.__shiori.pixelStats()));
  expect(face.red, 'red eye').toBeGreaterThan(0.0004);
});

test.describe('visual baselines', () => {
  test.skip(({ viewport }) => viewport!.width < 600, 'baselines are kept for the desktop viewport only');
  for (const view of ['front', 'right35', 'left35', 'back', 'face']) {
    test(view, async ({ page }) => {
      await open(page);
      await page.evaluate((v) => (window.__shiori.setView(v), window.__shiori.advance(1.5)), view);
      await expect(page).toHaveScreenshot(`${view}.png`);
    });
  }
});

for (const [name, action] of visible) {
  test(`action ${name}: starts from its button, shows its text, returns to idle`, async ({ page }) => {
    await open(page);
    await page.locator(`button[data-action="${name}"]`).click();
    expect(await page.evaluate(() => window.__shiori.currentAction)).toBe(name);

    const said = action.keys.find((k) => k.say);
    if (said) {
      await page.evaluate((t) => window.__shiori.advance(t + 0.1), said.t);
      await expect(page.locator('#bubble')).toBeVisible();
      await expect(page.locator('#bubble')).toHaveText(said.say!);
    }
    await page.evaluate((t) => window.__shiori.advance(t), lengthOf(name) + 1 - (said ? said.t + 0.1 : 0));
    expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('idle');
  });
}

test('pose sanity: no NaN, hands near the body, feet above the floor in every action', async ({ page }) => {
  await open(page);
  for (const name of Object.keys(actions)) {
    const samples = await page.evaluate(
      ({ name, step }) => {
        const s = window.__shiori;
        s.play(name);
        return Array.from({ length: 10 }, () => (s.advance(step), { bones: s.bones, tips: s.springTips }));
      },
      { name, step: lengthOf(name) / 10 },
    );
    for (const [i, { bones, tips }] of samples.entries()) {
      const where = `${name} sample ${i}`;
      for (const v of [...Object.values(bones), ...Object.values(tips)]) expect(v.every(Number.isFinite), where).toBe(true);
      for (const hand of [bones.handL, bones.handR]) {
        expect(Math.hypot(hand[0], hand[2]), `${where}: hand reach`).toBeLessThan(0.75);
        expect(hand[1], `${where}: hand height`).toBeGreaterThan(0.4);
        expect(hand[1], `${where}: hand height`).toBeLessThan(2.3);
      }
      // The ankle bone is 0.08 m above the sole.
      for (const foot of [bones.footL, bones.footR]) expect(foot[1], `${where}: foot above floor`).toBeGreaterThan(0.075);
    }
    await page.evaluate(() => window.__shiori.advance(1.5));
  }
});

test('springs: twirl swings the braid, then it settles, with no collider overlap', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    ({ tip, length }) => {
      const s = window.__shiori;
      const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      s.advance(2);
      const rest = s.springTips[tip];
      s.play('twirl');
      let swing = 0;
      let penetration = -Infinity;
      for (let t = 0; t < length; t += 0.05) {
        s.advance(0.05);
        swing = Math.max(swing, dist(s.springTips[tip], rest));
        penetration = Math.max(penetration, s.springPenetration);
      }
      s.advance(2);
      const a = s.springTips[tip];
      s.advance(0.25);
      return { swing, penetration, restOffset: dist(a, rest), drift: dist(s.springTips[tip], a) };
    },
    { tip: BRAID_TIP, length: lengthOf('twirl') },
  );
  expect(result.swing, 'braid tip travel during the twirl').toBeGreaterThan(0.1);
  expect(result.drift, 'braid still moving 2 s after the twirl').toBeLessThan(0.01);
  expect(result.restOffset, 'braid back at rest 2 s after the twirl').toBeLessThan(0.03);
  expect(result.penetration, 'spring tip inside a collider').toBeLessThanOrEqual(0.001);
});

test('face: every expression sets its state; a forced blink closes the eye', async ({ page }) => {
  await open(page, '&view=face');
  const expected = {
    calm: { eye: 'normal', mouth: 'smile' },
    happy: { eye: 'happy', mouth: 'open' },
    smug: { eye: 'smug', mouth: 'smirk' },
    surprised: { eye: 'surprised', mouth: 'o' },
    shy: { eye: 'normal', mouth: 'flat' },
    sleepy: { eye: 'closed', mouth: 'flat' },
  };
  for (const [name, want] of Object.entries(expected)) {
    const face = await page.evaluate((n) => (window.__shiori.setExpression(n), window.__shiori.advance(0.1), window.__shiori.face), name);
    expect(face).toMatchObject({ expression: name, ...want });
  }
  expect(await page.evaluate(() => window.__shiori.setExpression('no-such-face'))).toBe(false);

  const blink = await page.evaluate(() => {
    const s = window.__shiori;
    s.setExpression('calm');
    s.advance(0.1);
    const before = s.face.eyeOpen;
    s.blink();
    s.advance(0.08);
    const closed = s.face.eyeOpen;
    s.advance(0.3);
    return { before, closed, after: s.face.eyeOpen };
  });
  expect(blink).toEqual({ before: 1, closed: 0, after: 1 });
});

test.describe('face baselines', () => {
  test.skip(({ viewport }) => viewport!.width < 600, 'baselines are kept for the desktop viewport only');
  for (const name of ['happy', 'smug', 'surprised', 'sleepy']) {
    test(name, async ({ page }) => {
      await open(page, '&view=face');
      await page.evaluate((n) => (window.__shiori.setExpression(n), window.__shiori.advance(0.5)), name);
      await expect(page).toHaveScreenshot(`face-${name}.png`);
    });
  }
});

test('look-at: head and iris follow the target to both sides', async ({ page }) => {
  await open(page);
  const look = (x: number) => page.evaluate((x) => (window.__shiori.lookAt(x, 0), window.__shiori.advance(1.5), { yaw: window.__shiori.headYaw, iris: window.__shiori.face.lookX }), x);
  const left = await look(-1);
  const right = await look(1);
  // +x is the viewer's right, which is a positive yaw for a character who faces the camera.
  expect(left.yaw).toBeLessThan(-0.2);
  expect(right.yaw).toBeGreaterThan(0.2);
  expect(left.iris).toBeLessThan(-0.8);
  expect(right.iris).toBeGreaterThan(0.8);
});

test('click reaction: a click on her starts the reaction; a click on the background does not', async ({ page }) => {
  await open(page);
  const { width, height } = page.viewportSize()!;
  await page.mouse.click(12, height * 0.4);
  expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('idle');
  await page.mouse.click(width / 2, height * 0.45);
  expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('poke');
  // A drag is an orbit, not a click.
  await page.evaluate(() => window.__shiori.advance(3));
  await page.mouse.move(width / 2, height * 0.45);
  await page.mouse.down();
  await page.mouse.move(width / 2 + 60, height * 0.45, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('idle');
});

test('layout: every button is on screen and she is fully in view', async ({ page }) => {
  await open(page);
  const { width, height } = page.viewportSize()!;
  const buttons = page.locator('#actions button');
  await expect(buttons).toHaveCount(visible.length);
  for (const button of await buttons.all()) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.height, 'tap target height').toBeGreaterThanOrEqual(36);
  }
  const { bounds } = await page.evaluate(() => window.__shiori.pixelStats());
  expect(bounds.left).toBeGreaterThan(0.01);
  expect(bounds.right).toBeLessThan(0.99);
  expect(bounds.top).toBeGreaterThan(0.01);
  expect(bounds.bottom).toBeLessThan(0.99);
});

test('draw calls stay under 400', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__shiori.drawCalls)).toBeLessThan(400);
});

// Needs a real GPU: run locally with PERF=1 in a headed browser. SwiftShader in CI is far slower.
test('performance: 10 s of idle averages 55 fps or more', async ({ page }) => {
  test.skip(!process.env.PERF, 'set PERF=1 on a machine with a GPU');
  test.skip(page.viewportSize()!.width < 600, 'desktop viewport only');
  await page.goto('/?test=1');
  await page.waitForFunction(() => window.__shiori?.ready);
  await page.waitForTimeout(10_000);
  expect(await page.evaluate(() => window.__shiori.fps)).toBeGreaterThanOrEqual(55);
});
