import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { FaceRig, type Lips, type MouthChannel, type RawFace } from '../src/face-rig';
// The page API and its window.__shiori type.
import type {} from './shiori.spec';

const REST_LIPS: Lips = { gap: 0.005, width: 0.56 };

/** A camera result: a head pose (camera axes, see headAngles), some blendshapes and the lips. */
function raw(rotation: THREE.Matrix4, blendshapes: Record<string, number> = {}, lips = REST_LIPS): RawFace {
  // The face sits 60 cm in front of the camera; the rig must ignore where it is.
  const pose = new THREE.Matrix4().makeTranslation(3, -2, -60).multiply(rotation);
  return { matrix: pose.toArray(), blendshapes, lips };
}
const still = () => new THREE.Matrix4();

/**
 * What MediaPipe read from recorded faces (scripts/record-face.mjs), as camera results with a
 * straight head. `stills` is the synthetic face of this folder, one frame for each picture.
 * `talk` is 10 s of a person who talks to a camera, 30 frames a second.
 */
function recorded(file: 'stills' | 'talk'): { name: string; raw: RawFace }[] {
  const text = readFileSync(join(import.meta.dirname, 'fixtures/face', `${file}.json`), 'utf8');
  const { shapes, frames } = JSON.parse(text) as { shapes: string[]; frames: { name: string; lips: [number, number]; scores: number[] }[] };
  return frames.map((f) => ({
    name: f.name,
    raw: raw(still(), Object.fromEntries(shapes.map((shape, i) => [shape, f.scores[i]])), { gap: f.lips[0], width: f.lips[1] }),
  }));
}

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

test('face rig: a small eye difference is noise, so both eyes take the mean; the lip gap opens the mouth', () => {
  const rig = calibrated(true);
  // 0.5 → 0.8 and 0.4 → 0.4 after the 0.3..0.55 remap: 0.4 apart, under the 0.5 wink limit.
  const half = rig.solve(raw(still(), { eyeBlinkLeft: 0.5, eyeBlinkRight: 0.4 }))!;
  expect(half.blinkLeft).toBeCloseTo(0.6, 5);
  expect(half.blinkRight).toBeCloseTo(0.6, 5);
  expect(rig.solve(raw(still(), {}, { gap: 0.5, width: 0.56 }))!.mouth.aa).toBe(1);
  // A dropped jaw behind closed lips is a closed mouth.
  expect(rig.solve(raw(still(), { jawOpen: 0.3 }, { gap: 0.01, width: 0.56 }))!.mouth.aa).toBe(0);
  // Recenter: the next frames are calibration again, and the new pose is straight ahead.
  rig.recenter();
  const turned = new THREE.Matrix4().makeRotationY(0.4);
  for (let i = 0; i < 11; i++) expect(rig.solve(raw(turned))).toBeNull();
  expect(rig.solve(raw(turned))!.yaw).toBeCloseTo(0, 5);
});

test('face rig: each recorded face gives its own mouth: open, smile, laugh, ou, oh, ee, frown', () => {
  const faces = Object.fromEntries(recorded('stills').map((f) => [f.name, f.raw]));
  const rig = new FaceRig();
  for (let i = 0; i < 12; i++) rig.solve(faces.neutral);
  // Each face: [at least, at most] for the channels it moves. Every other channel: 0.1 at most.
  const expected: Record<string, Partial<Record<MouthChannel, [number, number]>>> = {
    neutral: {},
    // mouthSmile scores 0.42 for this face, but the lips are not wider: it is not a smile.
    mouth: { aa: [0.9, 1], smile: [0, 0.35] },
    smile: { smile: [0.85, 1], eyeSmile: [0.4, 0.8] },
    // A laugh is a smile that keeps its opening, with the cheeks up.
    laugh: { smile: [0.85, 1], aa: [0.85, 1], eyeSmile: [0.85, 1] },
    // mouthPucker scores 1.0 for both; only the lip gap tells ou from oh.
    ou: { ou: [0.85, 1] },
    oh: { oh: [0.6, 1], ou: [0, 0.4] },
    ee: { ee: [0.15, 0.5], aa: [0.2, 0.5], smile: [0.3, 0.6], eyeSmile: [0, 0.3] },
    // mouthFrown scores 0.04 for this face; the pushed-up lower lip shows the frown.
    frown: { frown: [0.85, 1] },
  };
  for (const [name, ranges] of Object.entries(expected)) {
    const mouth = rig.solve(faces[name])!.mouth;
    for (const [channel, value] of Object.entries(mouth)) {
      const [least, most] = ranges[channel as MouthChannel] ?? [0, 0.1];
      expect(value, `${name}: ${channel}`).toBeGreaterThanOrEqual(least);
      expect(value, `${name}: ${channel}`).toBeLessThanOrEqual(most);
    }
  }
});

test('face rig: a smile during calibration is not the rest face for long', () => {
  const faces = Object.fromEntries(recorded('stills').map((f) => [f.name, f.raw]));
  const rig = new FaceRig();
  for (let i = 0; i < 12; i++) rig.solve(faces.smile);
  // The lips are as wide as the wrong rest value, so only a part of the smile shows.
  expect(rig.solve(faces.smile)!.mouth.smile).toBeLessThan(0.5);
  // One second of a relaxed face: narrower than the wrong rest value, but not ou (no pucker).
  for (let i = 0; i < 30; i++) expect(rig.solve(faces.neutral)!.mouth).toMatchObject({ smile: 0, ou: 0, oh: 0 });
  expect(rig.solve(faces.smile)!.mouth.smile).toBeGreaterThan(0.85);
});

test('face rig: on a recorded talk her mouth follows the lips, closes with them and does not smile', () => {
  // Calibration is the first 12 frames, in the middle of a sentence, as a visitor would do it.
  const rig = new FaceRig();
  const frames = recorded('talk').flatMap((f) => {
    const face = rig.solve(f.raw);
    return face ? [{ name: f.name, gap: f.raw.lips.gap, ...face.mouth }] : [];
  });
  expect(frames.length).toBeGreaterThan(280);

  const correlation = (a: number[], b: number[]) => {
    const mean = (x: number[]) => x.reduce((sum, v) => sum + v, 0) / x.length;
    const [ma, mb] = [mean(a), mean(b)];
    const cross = (x: number[], mx: number, y: number[], my: number) => x.reduce((sum, v, i) => sum + (v - mx) * (y[i] - my), 0);
    return cross(a, ma, b, mb) / Math.sqrt(cross(a, ma, a, ma) * cross(b, mb, b, mb));
  };
  // Her opening against the real lip gap. Milestone 1 (jawOpen → aa) gives 0.80 on this clip.
  const opening = frames.map((f) => f.aa + f.oh + f.ee);
  expect(correlation(opening, frames.map((f) => f.gap))).toBeGreaterThan(0.93);

  // Closed lips are a closed mouth. jawOpen scores up to 0.23 in these frames.
  const closed = frames.filter((f) => f.gap < 0.03);
  expect(closed.length).toBeGreaterThan(20);
  expect(Math.max(...closed.map((f) => f.aa + f.oh + f.ee))).toBeLessThan(0.05);
  // "oo" in frames 0195 to 0197: round, closed lips.
  for (const f of frames.filter((f) => f.name >= '0195' && f.name <= '0197')) {
    expect(f.ou, f.name).toBeGreaterThan(0.8);
    expect(f.aa, f.name).toBeLessThan(0.1);
  }
  // Speech stretches the lips (mouthSmile to 0.67 here), which is not a smile or a frown.
  const mean = (channel: 'smile' | 'frown') => frames.reduce((sum, f) => sum + f[channel], 0) / frames.length;
  expect(mean('smile')).toBeLessThan(0.03);
  expect(mean('frown')).toBeLessThan(0.03);
  expect(Math.max(...frames.map((f) => f.aa + f.ih + f.ou + f.ee + f.oh))).toBeLessThan(1.001);
});

// The fake webcam plays tests/fixtures/face: neutral, a turn to the person's own left,
// a wink of their own left eye, an open mouth, a smile, a laugh. MediaPipe runs on the CPU
// (CI has no GPU).
test('camera mode: the webcam face turns her head, winks one eye, opens her mouth, smiles and laughs; nothing leaves the site', async ({ page }) => {
  test.setTimeout(210_000);
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // MediaPipe prints one info line through console.error. Full Chromium (this project) also asks
  // for /favicon.ico, which the site does not have. On a slow machine the test passes the 60 s
  // mark, and Chrome logs the blocked metrics post; the end of the test checks that block.
  const noise = (m: { text(): string; location(): { url: string } }) =>
    m.text().includes('TensorFlow Lite XNNPACK') ||
    m.location().url.endsWith('/favicon.ico') ||
    m.text().includes('odml.pa.googleapis.com');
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
  await expect(page.locator('#camera-sheet')).toContainText('Nothing is uploaded or recorded');
  await page.locator('#camera-sheet .sheet-start').click();
  await expect(page.locator('#camera-panel')).toBeVisible();
  await expect(page.locator('#camera-panel')).toHaveClass(/is-mirrored/);
  await expect(page.locator('#camera-status')).toHaveText('Shiori is copying you', { timeout: 60_000 });

  // Watch until each state of the clip has reached her, in mirror mode (the default):
  // their own-left turn and wink are her right (−yaw, right eye).
  const seen = { turn: false, wink: false, mouth: false, smile: false, laugh: false };
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline && !Object.values(seen).every(Boolean)) {
    const s = await page.evaluate(() => {
      const { tracking, headYaw, vrmExpressions: vrm } = window.__shiori;
      return { weight: tracking.weight, headYaw, vrm };
    });
    if (s.weight > 0.5) {
      seen.turn ||= s.headYaw < -0.2;
      seen.wink ||= s.vrm.blinkRight > 0.8 && s.vrm.blinkLeft < 0.1 && s.vrm.blink < 0.1;
      seen.mouth ||= s.vrm.aa > 0.5 && s.vrm.mouthSmile < 0.4;
      // A smile with closed lips, and a laugh: the smile with an open mouth and smiling eyes.
      seen.smile ||= s.vrm.mouthSmile > 0.6 && s.vrm.aa < 0.2;
      seen.laugh ||= s.vrm.mouthSmile > 0.6 && s.vrm.aa > 0.5 && s.vrm.eyeSmile > 0.3;
    }
    await page.waitForTimeout(100);
  }
  expect(seen).toEqual({ turn: true, wink: true, mouth: true, smile: true, laugh: true });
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
