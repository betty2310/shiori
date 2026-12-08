import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { FaceRig, type RawFace } from '../src/face-rig';
// The page API and its window.__shiori type.
import type {} from './shiori.spec';

/** A camera result: a head pose (camera axes, see headAngles) and some blendshapes. */
function raw(rotation: THREE.Matrix4, blendshapes: Record<string, number> = {}): RawFace {
  // The face sits 60 cm in front of the camera; the rig must ignore where it is.
  const pose = new THREE.Matrix4().makeTranslation(3, -2, -60).multiply(rotation);
  return { matrix: pose.toArray(), blendshapes };
}
const still = () => new THREE.Matrix4();

function calibrated(mirror: boolean) {
  const rig = new FaceRig();
  rig.mirror = mirror;
  // Eleven still frames and one quick turn: the turn must not move her straight-ahead pose.
  for (let i = 0; i < 11; i++) rig.solve(raw(still()));
  rig.solve(raw(new THREE.Matrix4().makeRotationY(0.9)));
  expect(rig.isCalibrated).toBe(true);
  return rig;
}

test('face rig: mirror mode swaps sides of turns, tilts and winks; a nod keeps its sign', () => {
  // The visitor turns their nose to the image right (their own left), nods down, tilts.
  const turn = new THREE.Matrix4().makeRotationY(0.4);
  const nod = new THREE.Matrix4().makeRotationX(0.2);
  const tilt = new THREE.Matrix4().makeRotationZ(0.3);
  const wink = { eyeBlinkLeft: 0.7, eyeBlinkRight: 0.1 }; // their own left eye

  const mirrored = calibrated(true);
  expect(mirrored.solve(raw(turn))!.yaw).toBeCloseTo(-0.4, 2);
  expect(mirrored.solve(raw(nod))!.pitch).toBeCloseTo(0.2, 2);
  expect(mirrored.solve(raw(tilt))!.roll).toBeCloseTo(-0.3, 2);
  expect(mirrored.solve(raw(still(), wink))).toMatchObject({ blinkLeft: 0, blinkRight: 1 });

  const direct = calibrated(false);
  expect(direct.solve(raw(turn))!.yaw).toBeCloseTo(0.4, 2);
  expect(direct.solve(raw(nod))!.pitch).toBeCloseTo(0.2, 2);
  expect(direct.solve(raw(tilt))!.roll).toBeCloseTo(0.3, 2);
  expect(direct.solve(raw(still(), wink))).toMatchObject({ blinkLeft: 1, blinkRight: 0 });
});

test('face rig: a small eye difference is noise, so both eyes take the mean; jaw opens the mouth', () => {
  const rig = calibrated(true);
  // 0.5 → 0.8 and 0.4 → 0.4 after the 0.3..0.55 remap: 0.4 apart, under the 0.5 wink limit.
  const half = rig.solve(raw(still(), { eyeBlinkLeft: 0.5, eyeBlinkRight: 0.4 }))!;
  expect(half.blinkLeft).toBeCloseTo(0.6, 5);
  expect(half.blinkRight).toBeCloseTo(0.6, 5);
  expect(rig.solve(raw(still(), { jawOpen: 0.45 }))!.mouthOpen).toBe(1);
  expect(rig.solve(raw(still(), { jawOpen: 0.04 }))!.mouthOpen).toBe(0);
  // Recenter: the next frames are calibration again, and the new pose is straight ahead.
  rig.recenter();
  const turned = new THREE.Matrix4().makeRotationY(0.4);
  for (let i = 0; i < 11; i++) expect(rig.solve(raw(turned))).toBeNull();
  expect(rig.solve(raw(turned))!.yaw).toBeCloseTo(0, 5);
});

// The fake webcam plays tests/fixtures/face: neutral, a turn to the person's own left,
// a wink of their own left eye, an open mouth. MediaPipe runs on the CPU (CI has no GPU).
test('camera mode: the webcam face turns her head, winks one eye, opens her mouth; nothing leaves the site', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // MediaPipe prints one info line through console.error. Full Chromium (this project) also asks
  // for /favicon.ico, which the site does not have.
  const noise = (m: { text(): string; location(): { url: string } }) =>
    m.text().includes('TensorFlow Lite XNNPACK') || m.location().url.endsWith('/favicon.ico');
  page.on('console', (m) => m.type() === 'error' && !noise(m) && errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== 'http://localhost:5173') foreign.push(r.url());
  });

  await page.goto('/?test=1&tracker=cpu');
  await page.waitForFunction(() => window.__shiori?.ready, null, { timeout: 45_000 });

  // It asks first, and says what happens to the video.
  await page.locator('#camera-toggle').click();
  await expect(page.locator('#camera-sheet')).toBeVisible();
  await expect(page.locator('#camera-sheet')).toContainText('Không tải lên, không ghi lại');
  await page.locator('#camera-sheet .sheet-start').click();
  await expect(page.locator('#camera-panel')).toBeVisible();
  await expect(page.locator('#camera-panel')).toHaveClass(/is-mirrored/);
  await expect(page.locator('#camera-status')).toHaveText('Shiori đang bắt chước bạn', { timeout: 60_000 });

  // Watch until each state of the clip has reached her, in mirror mode (the default):
  // their own-left turn and wink are her right (−yaw, right eye).
  const seen = { turn: false, wink: false, mouth: false };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && !(seen.turn && seen.wink && seen.mouth)) {
    const s = await page.evaluate(() => {
      const { tracking, headYaw, vrmExpressions: vrm } = window.__shiori;
      return { weight: tracking.weight, headYaw, vrm };
    });
    if (s.weight > 0.5) {
      seen.turn ||= s.headYaw < -0.2;
      seen.wink ||= s.vrm.blinkRight > 0.8 && s.vrm.blinkLeft < 0.1 && s.vrm.blink < 0.1;
      seen.mouth ||= s.vrm.aa > 0.5;
    }
    await page.waitForTimeout(100);
  }
  expect(seen).toEqual({ turn: true, wink: true, mouth: true });
  await expect(page.locator('#panel #self-view')).toBeVisible();

  // Back on the controls the camera keeps running: the self-view moves over the stage, and an
  // action plays on the body while the camera keeps the head.
  await page.locator('#panel [data-tab="control"]').click();
  await expect(page.locator('body > #self-view')).toBeVisible();
  await expect(page.locator('#camera-toggle')).toHaveAttribute('data-live', 'true');
  await page.locator('button[data-action="wave"]').click();
  const during = await page.evaluate(() => ({ action: window.__shiori.currentAction, weight: window.__shiori.tracking.weight }));
  expect(during.action).toBe('wave');
  expect(during.weight).toBeGreaterThan(0.5);
  await page.locator('#camera-toggle').click();
  expect(await page.evaluate(() => window.__shiori.tracking.delegate)).toBe('CPU');

  // Stop ends the camera stream and gives her back to the idle animation.
  await page.locator('[data-camera="stop"]').click();
  await expect(page.locator('#camera-panel')).toBeHidden();
  expect(await page.evaluate(() => (document.querySelector('#camera-video') as HTMLVideoElement).srcObject)).toBeNull();
  await page.waitForFunction(() => window.__shiori.tracking.weight === 0, null, { timeout: 30_000 });

  expect(foreign, 'requests to other sites').toEqual([]);
  expect(errors).toEqual([]);

  // MediaPipe posts usage metrics 60 s after it starts, past this test's end. The page's policy
  // must refuse that address, so the post never leaves the browser.
  const refused = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true });
        fetch('https://odml.pa.googleapis.com/v1/log', { method: 'POST' }).catch(() => {});
      }),
  );
  expect(refused).toBe('connect-src');
  expect(foreign).toEqual([]);
});
