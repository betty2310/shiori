import { expect, test, type Page } from '@playwright/test';
import { actions } from '../src/actions';
import { restMouth, type TrackedFace } from '../src/face-rig';

/** The page API that `?test=1` exposes as window.__shiori (see src/main.ts). */
export interface ShioriApi {
  ready: boolean;
  fps: number;
  drawCalls: number;
  currentAction: string;
  face: { expression: string; eye: string; mouth: string; eyeOpen: number; mouthOpen: number; lookX: number; lookY: number };
  bones: Record<string, [number, number, number]>;
  headYaw: number;
  springTips: Record<string, [number, number, number]>;
  springPenetration: number;
  springPenetrations: Record<string, number>;
  vrmExpressions: Record<string, number>;
  tracking: { state: string; weight: number; face: TrackedFace | null; mirror: boolean; delegate: string | null; ms: number };
  track(face: TrackedFace | null): void;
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

// Spring chains are keyed by their last joint; the tip is that joint's tail.
const TASSEL_TIP = 'J_Sec_BraidTassel2';
const visible = Object.entries(actions).filter(([, a]) => !a.hidden);
const lengthOf = (name: string) => actions[name].keys.at(-1)!.t;

/** Opens the page paused in test mode; tests then step time with advance(). */
async function open(page: Page, query = '') {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?test=1&paused=1${query}`);
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 45_000 });
  return errors;
}

test('load: the VRM is ready within 45 s, no console or WebGL errors', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => window.__shiori.advance(1));
  await expect(page.locator('canvas#stage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('loading screen: real download progress, then a prepare step, then it hides', async ({ page }) => {
  // Throttle to about 4 MB/s, so the download takes about a second and reports progress often.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 4e6, uploadThroughput: 1e6 });
  // Record every change of the loader's stage and progress value from the first paint.
  await page.addInitScript(() => {
    const seen: { stages: string[]; values: number[] } = { stages: [], values: [] };
    Object.assign(window, { __loaderSeen: seen });
    document.addEventListener('DOMContentLoaded', () => {
      const loader = document.querySelector<HTMLElement>('#loader')!;
      const bar = loader.querySelector('.loader-bar')!;
      seen.stages.push(loader.dataset.stage!);
      new MutationObserver(() => {
        if (seen.stages.at(-1) !== loader.dataset.stage) seen.stages.push(loader.dataset.stage!);
        const value = bar.getAttribute('aria-valuenow');
        if (value !== null && Number(value) !== seen.values.at(-1)) seen.values.push(Number(value));
      }).observe(loader, { attributes: true, subtree: true, attributeFilter: ['data-stage', 'aria-valuenow'] });
    });
  });
  await page.goto('/?test=1&paused=1');
  await expect(page.locator('#loader')).toBeVisible();
  await expect(page.locator('#loader .loader-title')).toHaveText('Loading Shiori…');
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 45_000 });
  await expect(page.locator('#loader')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/is-loading/);
  await expect(page.locator('#actions button').first()).toBeVisible();

  const seen = await page.evaluate(() => (window as unknown as { __loaderSeen: { stages: string[]; values: number[] } }).__loaderSeen);
  expect(seen.stages).toEqual(['download', 'prepare']);
  expect(seen.values.length, 'progress updates').toBeGreaterThan(5);
  expect(seen.values, 'progress only goes up').toEqual([...seen.values].sort((a, b) => a - b));
  expect(seen.values.at(-1)).toBe(100);
});

test('loading screen: a failed download shows an error; retry loads her', async ({ page }) => {
  let fail = true;
  await page.route('**/models/shiori.vrm', (route) => (fail ? route.abort('connectionfailed') : route.continue()));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?test=1&paused=1');
  await expect(page.locator('#loader .loader-title')).toHaveText('Could not load Shiori');
  await expect(page.locator('#loader .loader-detail')).toContainText('Check your network connection');
  const retry = page.locator('#loader .loader-retry');
  await expect(retry).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(page.locator('#actions')).toBeHidden();

  fail = false;
  await retry.click();
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 45_000 });
  await expect(page.locator('#loader')).toBeHidden();
  expect(errors).toEqual([]);
});

test('not blank: she covers 5–60% of the canvas with her signature colors', async ({ page }) => {
  await open(page);
  const stats = await page.evaluate(() => window.__shiori.pixelStats());
  expect(stats.coverage).toBeGreaterThan(0.05);
  expect(stats.coverage).toBeLessThan(0.6);
  expect(stats.grey, 'silver hair').toBeGreaterThan(0.003);
  expect(stats.dark, 'dark skirt and corset').toBeGreaterThan(0.02);
  expect(stats.white, 'blouse and underskirt').toBeGreaterThan(0.01);
  // The eye is small in the full-body view; look for the red in the face close-up.
  const face = await page.evaluate(() => (window.__shiori.setView('face'), window.__shiori.pixelStats()));
  expect(face.red, 'red eye').toBeGreaterThan(0.0002);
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

test('springs: the braid tassel swings in a twirl and settles; skirt and tassel stay out of colliders', async ({ page }) => {
  await open(page);
  const result = await page.evaluate((tip) => {
    const s = window.__shiori;
    const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // Hair tips in the bangs touch the head colliders a little in the VRoid base too, so only our chains count.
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

test('face: expressions and blink drive the VRM expression weights', async ({ page }) => {
  await open(page);
  const weights = await page.evaluate(() => {
    const s = window.__shiori;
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

test('camera tracking: a face turns her head, closes one eye and opens her mouth over idle and actions', async ({ page }) => {
  await open(page);
  // Her own left eye only, turned toward her left: every channel differs from its mirror image.
  const face: TrackedFace = { yaw: 0.5, pitch: 0, roll: 0, blinkLeft: 1, blinkRight: 0, mouth: { ...restMouth(), aa: 1 } };
  const feed = (seconds: number, action?: string) =>
    page.evaluate(
      ([face, seconds, action]) => {
        const s = window.__shiori;
        if (action) s.play(action as string);
        // The camera sends a face 30 times a second.
        for (let t = 0; t < (seconds as number); t += 1 / 30) (s.track(face as TrackedFace), s.advance(1 / 30));
        const vrm = s.vrmExpressions;
        return { weight: s.tracking.weight, yaw: s.headYaw, action: s.currentAction, blink: vrm.blink, blinkLeft: vrm.blinkLeft, blinkRight: vrm.blinkRight, aa: vrm.aa };
      },
      [face, seconds, action] as const,
    );

  const tracked = await feed(1);
  expect(tracked.weight).toBe(1);
  expect(tracked.yaw).toBeGreaterThan(0.35);
  expect(tracked.blinkLeft).toBeGreaterThan(0.95);
  expect(tracked.blinkRight).toBeLessThan(0.02);
  expect(tracked.blink).toBeLessThan(0.02);
  expect(tracked.aa).toBeGreaterThan(0.7);

  // An action keeps the body; the camera keeps the head.
  const waving = await feed(0.8, 'wave');
  expect(waving.action).toBe('wave');
  expect(waving.yaw).toBeGreaterThan(0.35);

  // No face: she eases back to idle in half a second, not in one jump.
  const after = await page.evaluate(() => {
    const s = window.__shiori;
    s.track(null);
    s.advance(0.15);
    const mid = s.tracking.weight;
    s.advance(4);
    return { mid, weight: s.tracking.weight, yaw: s.headYaw, blinkLeft: s.vrmExpressions.blinkLeft, aa: s.vrmExpressions.aa };
  });
  expect(after.mid).toBeGreaterThan(0.2);
  expect(after.mid).toBeLessThan(0.95);
  expect(after).toMatchObject({ weight: 0, blinkLeft: 0, aa: 0 });
  expect(Math.abs(after.yaw)).toBeLessThan(0.05);
});

test('camera tracking: the camera owns her face; the mouth is fast, a smile eases, closed eyes in a smile are arcs', async ({ page }) => {
  await open(page);
  const rest: TrackedFace = { yaw: 0, pitch: 0, roll: 0, blinkLeft: 0, blinkRight: 0, mouth: restMouth() };
  /** Sends one face 30 times a second, as the camera does, and reads the VRM weights. */
  const feed = (face: TrackedFace, seconds: number) =>
    page.evaluate(
      ([face, seconds]) => {
        const s = window.__shiori;
        for (let t = 0; t < (seconds as number) - 1e-6; t += 1 / 30) (s.track(face as TrackedFace), s.advance(1 / 30));
        return s.vrmExpressions;
      },
      [face, seconds] as const,
    );

  // The Happy button closes her eyes and opens her mouth. A relaxed camera face replaces all of it.
  await page.evaluate(() => window.__shiori.setExpression('happy'));
  const relaxed = await feed(rest, 1);
  for (const name of ['happy', 'relaxed', 'aa', 'blink', 'mouthSmile', 'eyeSmile']) expect(relaxed[name], name).toBeLessThan(0.01);

  // A laugh starts: two camera frames later (67 ms) the mouth is open, and the smile is on its way.
  const laugh = { ...rest, mouth: { ...restMouth(), aa: 1, smile: 1, eyeSmile: 1 } };
  const start = await feed(laugh, 2 / 30);
  expect(start.aa).toBeGreaterThan(0.8);
  expect(start.mouthSmile).toBeGreaterThan(0.3);
  expect(start.mouthSmile).toBeLessThan(0.8);
  const full = await feed(laugh, 1);
  expect(full).toMatchObject({ happy: 0, blink: 0, eyeJoyLeft: 0, eyeJoyRight: 0 });
  for (const name of ['aa', 'mouthSmile', 'eyeSmile']) expect(full[name], name).toBeGreaterThan(0.98);

  // Her left eye closes in the laugh: that eye becomes an arc, and no plain blink adds to it.
  const wink = await feed({ ...laugh, blinkLeft: 1 }, 0.5);
  expect(wink.eyeJoyLeft).toBeGreaterThan(0.95);
  for (const name of ['eyeJoyRight', 'blink', 'blinkLeft', 'blinkRight']) expect(wink[name], name).toBeLessThan(0.05);

  // The mouth shuts: three camera frames later (100 ms) it is closed, and the smile fades slower.
  const shut = await feed(rest, 3 / 30);
  expect(shut.aa).toBeLessThan(0.1);
  expect(shut.mouthSmile).toBeGreaterThan(0.2);

  // The camera stops: the Happy button has her face again.
  const after = await page.evaluate(() => (window.__shiori.track(null), window.__shiori.advance(2), window.__shiori.vrmExpressions));
  expect(after.happy).toBeGreaterThan(0.9);
  expect(after.mouthSmile).toBe(0);
});

test('face: the happy face does not fold a blink on top of its closed eyes', async ({ page }) => {
  await open(page);
  const weights = await page.evaluate(() => {
    const s = window.__shiori;
    s.setExpression('happy');
    s.advance(0.2);
    s.blink();
    s.advance(0.08);
    return s.vrmExpressions;
  });
  expect(weights.happy).toBeGreaterThan(0.9);
  expect(weights.blink).toBeLessThan(0.05);
});

for (const [problem, setup, text] of [
  ['denied', () => (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'))), 'Camera blocked'],
  ['missing', () => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }), 'No camera found'],
] as const) {
  test(`camera mode, camera ${problem}: she says why and keeps following the pointer`, async ({ page }) => {
    await page.addInitScript(setup);
    const errors = await open(page);
    await page.locator('#camera-toggle').click();
    await page.locator('#camera-sheet .sheet-start').click();
    await expect(page.locator('#camera-sheet')).toBeHidden();
    await expect(page.locator('#camera-status')).toContainText(text);
    await expect(page.locator('#camera-video')).toBeHidden();
    await expect(page.locator('#camera-toggle')).toHaveAttribute('data-live', 'false');
    const look = await page.evaluate(() => (window.__shiori.lookAt(1, 0), window.__shiori.advance(1.5), window.__shiori.tracking));
    expect(look.weight).toBe(0);
    expect(await page.evaluate(() => window.__shiori.headYaw)).toBeGreaterThan(0.2);
    // The visitor can close the message.
    await page.locator('[data-camera="stop"]').click();
    await expect(page.locator('#camera-panel')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('click reaction: a click on her starts the reaction; a click on the background does not', async ({ page }) => {
  await open(page);
  // The stage is the space the control panel leaves; she stands in its middle.
  const stage = (await page.locator('canvas#stage').boundingBox())!;
  const x = stage.x + stage.width / 2;
  const y = stage.y + stage.height * 0.45;
  await page.mouse.click(stage.x + 12, stage.y + stage.height * 0.4);
  expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('idle');
  await page.mouse.click(x, y);
  expect(await page.evaluate(() => window.__shiori.currentAction)).toBe('poke');
  // A drag is an orbit, not a click.
  await page.evaluate(() => window.__shiori.advance(3));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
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

test('public API: window.shiori runs actions, expressions, views and camera settings; the log shows each call', async ({ page }) => {
  await open(page);
  const log = page.locator('#command-log li');
  await expect(log).toHaveCount(1);
  await expect(log).toHaveText('Click a button to see the code that controls Shiori');

  // A button goes through the same API as code does.
  await page.locator('button[data-action="bow"]').click();
  await expect(page.locator('button[data-action="bow"]')).toHaveClass(/is-playing/);
  expect(
    await page.evaluate(() => {
      const api = (window as unknown as { shiori: { play(n: string): boolean; setExpression(n: string): boolean; setView(n: string): boolean; camera: { mirror: boolean } } }).shiori;
      const result = [api.play('no-such-action'), api.setExpression('smug'), api.setView('face')];
      api.camera.mirror = false;
      return result;
    }),
  ).toEqual([false, true, true]);
  // The log keeps the last three calls, newest last; the failed call is not in it.
  await expect(log).toHaveText(["shiori.setExpression('smug')", "shiori.setView('face')", 'shiori.camera.mirror = false']);
  expect(await page.evaluate(() => [window.__shiori.face.expression, window.__shiori.tracking.mirror])).toEqual(['smug', false]);
  await expect(page.locator('#expr-switch [data-expr="smug"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-switch [data-view="face"]')).toHaveClass(/is-active/);
  await expect(page.locator('[data-camera="mirror"]')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-camera="mirror"]')).toContainText('Off: Shiori copies you directly');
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
