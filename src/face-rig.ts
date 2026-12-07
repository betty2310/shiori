import * as THREE from 'three';

/**
 * Turns one camera result (MediaPipe Face Landmarker blendshapes and head matrix) into
 * Shiori's head angles, blinks and mouth. Pure: no camera, no MediaPipe; tests feed it directly.
 *
 * Sides: MediaPipe names blendshapes and angles by the visitor's own face, in the camera image
 * as it is (not mirrored). In mirror mode Shiori moves like the visitor's reflection, so their
 * left eye closes her right eye, and a turn or tilt goes the other way.
 */

/** One camera result, as the tracker reads it. */
export interface RawFace {
  /** The 52 ARKit blendshape scores by name, 0..1. */
  blendshapes: Record<string, number>;
  /** Facial transformation matrix, 16 numbers in column-major order (canonical face → camera). */
  matrix: number[];
}

/** Shiori's side of the result: radians on her head, 0..1 on her face. */
export interface TrackedFace {
  yaw: number; // + turns her toward her left (the viewer's right)
  pitch: number; // + looks down
  roll: number; // + tilts the top of her head toward her right (the viewer's left)
  blinkLeft: number; // her left eye
  blinkRight: number;
  mouthOpen: number;
}

export interface HeadAngles {
  yaw: number;
  pitch: number;
  roll: number;
}

const CALIBRATION_FRAMES = 12;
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

export class FaceRig {
  mirror = true;
  private neutral: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  private samples: HeadAngles[] = [];
  private calibrated = false;

  /** Starts a new calibration: the next frames become her straight-ahead pose. */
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
    if (!this.calibrated) {
      this.samples.push(head);
      if (this.samples.length < CALIBRATION_FRAMES) return null;
      // The median, so a few frames of a nod or a turn do not move her straight-ahead pose.
      const median = (key: keyof HeadAngles) => this.samples.map((s) => s[key]).sort((a, b) => a - b)[this.samples.length >> 1];
      this.neutral = { yaw: median('yaw'), pitch: median('pitch'), roll: median('roll') };
      this.calibrated = true;
    }

    const b = raw.blendshapes;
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
      mouthOpen: remap(b.jawOpen ?? 0, 0.05, 0.45),
    };
  }
}
