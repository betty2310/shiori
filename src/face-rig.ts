import * as THREE from 'three';

/**
 * Turns one camera result (MediaPipe Face Landmarker blendshapes, lip sizes and head matrix) into
 * Shiori's head angles, blinks, mouth and smile. Pure: no camera, no MediaPipe; tests feed it
 * directly.
 *
 * Sides: MediaPipe names blendshapes and angles by the visitor's own face, in the camera image
 * as it is (not mirrored). In mirror mode Shiori moves like the visitor's reflection, so their
 * left eye closes her right eye, and a turn or tilt goes the other way. Her mouth has no sides.
 */

/**
 * The lips in the camera picture. The unit is the distance between the outer eye corners, so the
 * numbers stay the same when the visitor moves nearer, moves away or turns.
 */
export interface Lips {
  gap: number; // between the inner edges of the upper and the lower lip
  width: number; // between the mouth corners
}

/** One camera result, as the tracker reads it. */
export interface RawFace {
  /** The 52 ARKit blendshape scores by name, 0..1. */
  blendshapes: Record<string, number>;
  /** Facial transformation matrix, 16 numbers in column-major order (canonical face → camera). */
  matrix: number[];
  lips: Lips;
}

/**
 * Her mouth and smile, each 0..1. The five vowels are the VRM visemes; smile and frown turn the
 * mouth corners; eyeSmile lowers her lids the way a smile does. The vowels add up to 1 at most.
 */
export const MOUTH_CHANNELS = ['aa', 'ih', 'ou', 'ee', 'oh', 'smile', 'frown', 'eyeSmile'] as const;
export type MouthChannel = (typeof MOUTH_CHANNELS)[number];
export type MouthPose = Record<MouthChannel, number>;
export const restMouth = (): MouthPose => ({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, smile: 0, frown: 0, eyeSmile: 0 });

/** Shiori's side of the result: radians on her head, 0..1 on her face. */
export interface TrackedFace {
  yaw: number; // + turns her toward her left (the viewer's right)
  pitch: number; // + looks down
  roll: number; // + tilts the top of her head toward her right (the viewer's left)
  blinkLeft: number; // her left eye
  blinkRight: number;
  mouth: MouthPose;
}

export interface HeadAngles {
  yaw: number;
  pitch: number;
  roll: number;
}

/** The visitor's face at rest: the head pose that is straight ahead, and their own lips and lids. */
interface Neutral extends HeadAngles, Lips {
  squint: number; // mean eyeSquint score; a relaxed face scores 0.25 to 0.5, by person
}

const CALIBRATION_FRAMES = 12;
// Some people rest with the lips a little apart. More than this is an open mouth, not a rest pose.
const REST_GAP_LIMIT = 0.05;
// After calibration, each frame with a relaxed mouth moves the rest values this far toward the
// frame. A visitor who smiled or talked during calibration gets the correct values in a second.
const REST_LEARN = 0.06;

/**
 * Mouth tuning. The numbers come from the recorded faces in tests/fixtures/face: lips at rest
 * have a gap below 0.01, speech 0.05 to 0.2, a laugh 0.36 and a mouth as open as it goes 0.5.
 */
const OPEN = { from: 0.012, to: 0.36, curve: 0.75 }; // the curve makes small speech openings visible
const SMILE = { from: 0.15, to: 0.8 }; // mouthSmile score
const WIDER = { from: 0.03, to: 0.22 }; // lips wider than at rest (a full smile: +0.37)
const PUCKER = { from: 0.15, to: 0.7 }; // mouthPucker score
const NARROWER = { from: 0.06, to: 0.28 }; // lips narrower than at rest (ou, oh: −0.35)
// A wink is one eye closed while the other is open. Smaller differences are noise from hair,
// glasses or a turned head, so then both eyes take the mean. Hair also covers part of her left eye.
const WINK_DIFFERENCE = 0.5;

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();
const euler = new THREE.Euler();

const clamp01 = (x: number) => THREE.MathUtils.clamp(x, 0, 1);
/** Linear remap of a score: below `from` gives 0, above `to` gives 1. */
const remap = (x: number, from: number, to: number) => clamp01((x - from) / (to - from));

/**
 * Head angles of the matrix. The camera looks down −z with +y up and +x to the image right; the
 * canonical face looks at the camera along +z. So yaw > 0 turns the nose to the image right
 * (the visitor's own left), pitch > 0 lowers the nose, roll > 0 tips the head top to the image left.
 */
export function headAngles(data: number[]): HeadAngles {
  matrix.fromArray(data).decompose(position, rotation, scale);
  euler.setFromQuaternion(rotation, 'YXZ');
  return { yaw: euler.y, pitch: euler.x, roll: euler.z };
}

/**
 * Her mouth for one result. The rules, with what each one prevents:
 * - The lip gap opens her mouth, not jawOpen: jawOpen scores 0.2 for closed, rounded lips.
 * - A blendshape names a shape (smile, pucker) and the lip width says how much of it there is.
 *   mouthSmile alone also scores 0.4 for a mouth that only opens wide, and mouthPucker jumps
 *   between 0 and 1 from one frame to the next.
 * - Round lips are ou when closed and oh when open; open lips that are not round are aa.
 * - A smile keeps its opening (smile + aa is a laugh). A smile that opens only a little shows
 *   the teeth, which is ee.
 */
function solveMouth(b: Record<string, number>, lips: Lips, neutral: Neutral, gain: { open: number; smile: number }): MouthPose {
  const shape = (name: string) => b[name] ?? 0;
  const pair = (name: string) => (shape(`${name}Left`) + shape(`${name}Right`)) / 2;

  const open = clamp01(remap(lips.gap - neutral.gap, OPEN.from, OPEN.to) ** OPEN.curve * gain.open);
  const wider = lips.width / neutral.width - 1;
  const round = remap(shape('mouthPucker'), PUCKER.from, PUCKER.to) * (0.3 + 0.7 * remap(-wider, NARROWER.from, NARROWER.to));
  const smile = clamp01(remap(pair('mouthSmile'), SMILE.from, SMILE.to) * (0.4 + 0.6 * remap(wider, WIDER.from, WIDER.to)) * gain.smile) * (1 - round);
  // MediaPipe's mouthFrown stays near 0; a frown shows as the lower lip that pushes up.
  const frown = Math.max(remap(shape('mouthShrugLower'), 0.3, 0.8), remap(pair('mouthFrown'), 0.1, 0.4)) * (1 - smile) * (1 - open);
  const teeth = smile * (1 - open);

  const mouth = restMouth();
  const openRound = clamp01(open * 1.4);
  mouth.oh = round * openRound;
  mouth.ou = round * (1 - openRound);
  mouth.ee = teeth * remap(open, 0, 0.3);
  mouth.aa = open * (1 - round) * (1 - 0.5 * teeth);
  mouth.ih = remap(pair('mouthStretch'), 0.15, 0.5) * (1 - round) * (1 - smile);
  // Her vowel morphs add up: more than 1 in total pushes the lips through each other.
  const total = mouth.aa + mouth.ih + mouth.ou + mouth.ee + mouth.oh;
  if (total > 1) for (const vowel of ['aa', 'ih', 'ou', 'ee', 'oh'] as const) mouth[vowel] /= total;
  mouth.smile = smile;
  mouth.frown = frown;
  // Every smile lowers her lids a little; raised cheeks (eyeSquint above the rest value) do the rest.
  mouth.eyeSmile = smile * (0.3 + 0.7 * remap(pair('eyeSquint') - neutral.squint, 0.03, 0.3));
  return mouth;
}

/** A mouth at rest: no smile, no rounded lips, no pushed-up lip, lips together. */
function isRelaxed(b: Record<string, number>, lips: Lips) {
  const smile = ((b.mouthSmileLeft ?? 0) + (b.mouthSmileRight ?? 0)) / 2;
  return smile < 0.08 && (b.mouthPucker ?? 0) < 0.08 && (b.mouthShrugLower ?? 0) < 0.2 && lips.gap < REST_GAP_LIMIT;
}

export class FaceRig {
  mirror = true;
  /** Tuning by hand: 1 is as measured, more makes her mouth open or smile more for the same face. */
  gain = { open: 1, smile: 1 };
  private neutral: Neutral = { yaw: 0, pitch: 0, roll: 0, gap: 0, width: 1, squint: 0 };
  private samples: Neutral[] = [];
  private calibrated = false;

  /** Starts a new calibration: the next frames become her straight-ahead pose and the face at rest. */
  recenter() {
    this.samples = [];
    this.calibrated = false;
  }

  get isCalibrated() {
    return this.calibrated;
  }

  /** Shiori's face for one result; null while the rig still learns the visitor's neutral pose. */
  solve(raw: RawFace): TrackedFace | null {
    const head = headAngles(raw.matrix);
    const b = raw.blendshapes;
    const eyesOpen = Math.max(b.eyeBlinkLeft ?? 0, b.eyeBlinkRight ?? 0) < 0.3;
    const now: Neutral = { ...head, ...raw.lips, squint: ((b.eyeSquintLeft ?? 0) + (b.eyeSquintRight ?? 0)) / 2 };
    if (!this.calibrated) {
      this.samples.push(now);
      if (this.samples.length < CALIBRATION_FRAMES) return null;
      // The median, so a few frames of a nod, a turn or a word do not move the rest values.
      const median = (key: keyof Neutral) => this.samples.map((s) => s[key]).sort((a, b) => a - b)[this.samples.length >> 1];
      this.neutral = {
        yaw: median('yaw'),
        pitch: median('pitch'),
        roll: median('roll'),
        gap: Math.min(median('gap'), REST_GAP_LIMIT),
        width: median('width'),
        squint: median('squint'),
      };
      this.calibrated = true;
    } else if (isRelaxed(b, raw.lips)) {
      const rest = this.neutral;
      // Lips that stay a little apart between words are an open mouth to copy, not a new rest
      // pose: the rest gap falls fast to a smaller gap and rises only over many seconds.
      rest.gap += (now.gap - rest.gap) * (now.gap < rest.gap ? 0.2 : REST_LEARN / 15);
      rest.width += (now.width - rest.width) * REST_LEARN;
      if (eyesOpen) rest.squint += (now.squint - rest.squint) * REST_LEARN;
    }

    // Open eyes score about 0.05–0.25 and closed eyes 0.5 or more.
    let ownLeft = remap(b.eyeBlinkLeft ?? 0, 0.3, 0.55);
    let ownRight = remap(b.eyeBlinkRight ?? 0, 0.3, 0.55);
    if (Math.abs(ownLeft - ownRight) < WINK_DIFFERENCE) ownLeft = ownRight = (ownLeft + ownRight) / 2;

    const side = this.mirror ? -1 : 1;
    return {
      yaw: side * (head.yaw - this.neutral.yaw),
      // Her bones use the same axes (+x lowers the nose), so pitch keeps its sign in both modes.
      pitch: head.pitch - this.neutral.pitch,
      roll: side * (head.roll - this.neutral.roll),
      blinkLeft: this.mirror ? ownRight : ownLeft,
      blinkRight: this.mirror ? ownLeft : ownRight,
      mouth: solveMouth(b, raw.lips, this.neutral, this.gain),
    };
  }
}
