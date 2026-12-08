import * as THREE from 'three';
import { actions, idlePose, type Action, type Pose, type Vec3 } from './actions';
import { expressions, type Shiori } from './model';
import { MOUTH_CHANNELS, restMouth, type MouthChannel, type TrackedFace } from './face-rig';

const TAU = Math.PI * 2;
const ZERO: Vec3 = [0, 0, 0];
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Camera tracking: the largest head turn she copies (radians), and its timing (seconds). */
const TRACK_LIMIT = { yaw: 0.7, pitch: 0.52, roll: 0.44 };
// main.ts ends tracking when the camera sees no face; this catches a tracker that stalls.
const TRACK_LOST = 1;
const TRACK_FADE = 0.5; // time to blend tracking in or out
/**
 * How fast each mouth channel follows the camera, per second: [toward more, toward less]. Speech
 * needs a fast mouth (time constant 25 to 40 ms). A smile that eases in looks calm, and its slower
 * way back hides the flicker of a smile score that is near its threshold.
 */
const MOUTH_RATE: Record<MouthChannel, [more: number, less: number]> = {
  aa: [40, 30],
  ih: [30, 24],
  ou: [30, 24],
  ee: [30, 24],
  oh: [30, 24],
  smile: [16, 10],
  frown: [12, 8],
  eyeSmile: [12, 8],
};

/**
 * Drives the model every frame. Layers, in order:
 *   1. key-pose blending of the current action (falls back to the idle pose),
 *   2. damping toward that target, so an interrupted action never snaps,
 *   3. procedural life: breathing, sway, blinking, look-at, talking mouth; camera tracking
 *      blends over the head and the face by a 0..1 weight while the body keeps its pose,
 *   4. the VRM update: spring chains (hair, braid tassel, skirt) react to the final pose,
 *      and the face state becomes VRM expressions and look-at.
 */
export class Animator {
  current = 'idle';
  /** Called with the bubble text, or null when the bubble must hide. */
  onSay: (text: string | null) => void = () => {};

  private action: Action | null = null;
  private actionTime = 0;
  private keyIndex = -1;
  private clock = 0;
  private shown: Record<string, Vec3> = {};
  private expression = 'calm';
  private nextBlink: number;
  private blinkTime = -1;
  private blinksLeft = 0;
  private look = new THREE.Vector2();
  private lookShown = new THREE.Vector2();
  private talkUntil = 0;
  private sayUntil = 0;
  private tracked: TrackedFace | null = null;
  private trackedAt = -Infinity;
  private trackShown: TrackedFace = { yaw: 0, pitch: 0, roll: 0, blinkLeft: 0, blinkRight: 0, mouth: restMouth() };
  private trackedMouth = restMouth();
  private trackWeight = 0;

  constructor(
    private shiori: Shiori,
    private random: () => number,
    private procedural = true,
  ) {
    this.nextBlink = 1.5 + this.random() * 3;
    for (const [ch, v] of Object.entries(idlePose)) this.shown[ch] = [...v];
  }

  play(name: string) {
    const action = actions[name];
    if (!action) return false;
    this.unwrapRootTurn();
    this.action = action;
    this.current = name;
    this.actionTime = 0;
    this.keyIndex = -1;
    return true;
  }

  /** Pointer position relative to her head: x and y in -1..1, +x = viewer right, +y = up. */
  setLook(x: number, y: number) {
    this.look.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
  }

  setExpression(name: string) {
    if (!expressions[name]) return false;
    this.expression = name;
    return true;
  }

  /** The newest camera face (see face-rig.ts), or null when the camera stops. */
  setTracking(face: TrackedFace | null) {
    this.tracked = face;
    if (face) this.trackedAt = this.clock;
  }

  /** 0 = idle animation only, 1 = the camera drives her head and her face. */
  get trackingWeight() {
    return this.trackWeight;
  }

  forceBlink() {
    this.blinkTime = 0;
  }

  get expressionName() {
    return this.expression;
  }

  get lookState() {
    return { x: this.lookShown.x, y: this.lookShown.y };
  }

  update(dt: number) {
    this.clock += dt;
    const target = this.targetPose(dt);
    this.applyPose(target, dt);
    this.applyLife(dt);
    this.shiori.root.updateMatrixWorld(true);
    this.shiori.springs.update(dt);
  }

  private targetPose(dt: number): Pose {
    const action = this.action;
    if (!action) return idlePose;
    this.actionTime += dt;
    const keys = action.keys;
    const t = this.actionTime;

    // Fire face and speech events for every key we passed.
    while (this.keyIndex + 1 < keys.length && keys[this.keyIndex + 1].t <= t) {
      const key = keys[++this.keyIndex];
      if (key.face) this.expression = key.face;
      if (key.say) {
        this.onSay(key.say);
        this.talkUntil = this.clock + Math.min(1.6, 0.35 + key.say.length * 0.05);
        this.sayUntil = this.clock + 2.6;
      }
    }

    const last = keys[keys.length - 1];
    if (t >= last.t) {
      this.action = null;
      this.current = 'idle';
      this.expression = 'calm';
      this.unwrapRootTurn();
      return idlePose;
    }

    let i = 0;
    while (i + 1 < keys.length && keys[i + 1].t <= t) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const k = smooth((t - a.t) / (b.t - a.t));
    const pose: Pose = {};
    for (const ch of new Set([...Object.keys(idlePose), ...Object.keys(a.pose), ...Object.keys(b.pose)])) {
      const va = a.pose[ch] ?? idlePose[ch] ?? ZERO;
      const vb = b.pose[ch] ?? idlePose[ch] ?? ZERO;
      pose[ch] = [va[0] + (vb[0] - va[0]) * k, va[1] + (vb[1] - va[1]) * k, va[2] + (vb[2] - va[2]) * k];
    }
    return pose;
  }

  /** A full turn equals no turn: drop whole turns so the idle pose does not spin her back. */
  private unwrapRootTurn() {
    const root = this.shown.root;
    if (root) root[1] -= Math.round(root[1] / TAU) * TAU;
  }

  private applyPose(target: Pose, dt: number) {
    const { bones, root } = this.shiori;
    const gain = 1 - Math.exp(-22 * dt);
    for (const ch of new Set([...Object.keys(this.shown), ...Object.keys(target)])) {
      const goal = target[ch] ?? idlePose[ch] ?? ZERO;
      const cur = (this.shown[ch] ??= [0, 0, 0]);
      for (let i = 0; i < 3; i++) cur[i] += (goal[i] - cur[i]) * gain;
    }
    // Write every bone each frame: the life layer adds on top, so nothing may carry over.
    for (const [name, bone] of Object.entries(bones)) bone.rotation.set(...(this.shown[name] ?? ZERO));
    root.rotation.set(...(this.shown.root ?? ZERO));
    root.position.set(...(this.shown.rootPos ?? ZERO));
  }

  private applyLife(dt: number) {
    const { bones, face } = this.shiori;
    const t = this.clock;
    const w = smooth(this.updateTracking(dt));

    if (this.procedural) {
      // Breathing: chest lifts, shoulders follow, a slow weight shift in the hips.
      const breath = Math.sin((t * TAU) / 3.6);
      bones.chest.rotation.x += -0.018 * breath;
      bones.chest.scale.setScalar(1 + 0.012 * breath);
      bones.upperArmL.rotation.z += 0.012 * breath;
      bones.upperArmR.rotation.z -= 0.012 * breath;
      const sway = Math.sin((t * TAU) / 7.3);
      bones.hips.rotation.z += 0.012 * sway;
      bones.spine.rotation.z += -0.014 * sway;
      // The tracked head has its own small motion; the idle head roll on top would wobble it twice.
      bones.head.rotation.z += 0.018 * (1 - w) * Math.sin((t * TAU) / 5.1 + 1);
    }

    // Look-at: eyes move first and most, the head follows with damping.
    this.lookShown.lerp(this.look, 1 - Math.exp(-7 * dt));
    // Camera tracking replaces the pointer look-at: her eyes then look at the visitor.
    const lx = this.lookShown.x * (1 - w);
    const ly = this.lookShown.y * (1 - w);
    bones.neck.rotation.y += lx * 0.16;
    bones.head.rotation.y += lx * 0.3;
    bones.neck.rotation.x += -ly * 0.07;
    bones.head.rotation.x += -ly * 0.16;
    bones.chest.rotation.y += lx * 0.05;

    // Tracked head: the neck takes part of the turn, so it bends like a real neck.
    const head = this.trackShown;
    bones.chest.rotation.y += head.yaw * 0.1 * w;
    bones.neck.rotation.y += head.yaw * 0.35 * w;
    bones.head.rotation.y += head.yaw * 0.55 * w;
    bones.neck.rotation.x += head.pitch * 0.4 * w;
    bones.head.rotation.x += head.pitch * 0.6 * w;
    bones.neck.rotation.z += head.roll * 0.4 * w;
    bones.head.rotation.z += head.roll * 0.6 * w;

    // Blink: closes in 60 ms, opens in 110 ms; sometimes a double blink.
    if (this.blinkTime < 0 && t >= this.nextBlink) {
      this.blinkTime = 0;
      this.blinksLeft = this.random() < 0.2 ? 1 : 0;
    }
    let eyeOpen = 1;
    if (this.blinkTime >= 0) {
      this.blinkTime += dt;
      const b = this.blinkTime;
      eyeOpen = b < 0.06 ? 1 - b / 0.06 : b < 0.1 ? 0 : Math.min(1, (b - 0.1) / 0.11);
      if (b >= 0.21) {
        this.blinkTime = -1;
        this.nextBlink = this.blinksLeft-- > 0 ? t + 0.12 : t + 2 + this.random() * 4;
      }
    }

    const talking = t < this.talkUntil;
    const talk = talking ? 0.35 + 0.35 * Math.sin(t * 19) + 0.2 * Math.sin(t * 31) : 0;
    for (const channel of MOUTH_CHANNELS) this.trackedMouth[channel] = head.mouth[channel] * w;
    face.set({
      ...expressions[this.expression],
      // While tracked, the visitor's own blinks and mouth replace the random blinks and the talking mouth.
      eyeOpen: eyeOpen + (1 - eyeOpen) * w,
      blinkLeft: head.blinkLeft * w,
      blinkRight: head.blinkRight * w,
      mouthOpen: talk * (1 - w),
      tracked: this.trackedMouth,
      trackWeight: w,
      lookX: lx,
      lookY: ly,
    });

    if (this.sayUntil && t >= this.sayUntil) {
      this.sayUntil = 0;
      this.onSay(null);
    }
  }

  /** Eases the tracking weight and the shown face toward the newest camera face; returns the weight. */
  private updateTracking(dt: number) {
    const face = this.tracked;
    const live = face !== null && this.clock - this.trackedAt < TRACK_LOST;
    this.trackWeight = THREE.MathUtils.clamp(this.trackWeight + (live ? dt : -dt) / TRACK_FADE, 0, 1);
    if (live) {
      // The camera gives 15–30 faces a second; easing fills the frames between them.
      // Blinks must stay fast, or a blink never fully closes.
      const head = 1 - Math.exp(-14 * dt);
      const eyes = 1 - Math.exp(-35 * dt);
      const s = this.trackShown;
      const clamp = THREE.MathUtils.clamp;
      s.yaw += (clamp(face.yaw, -TRACK_LIMIT.yaw, TRACK_LIMIT.yaw) - s.yaw) * head;
      s.pitch += (clamp(face.pitch, -TRACK_LIMIT.pitch, TRACK_LIMIT.pitch) - s.pitch) * head;
      s.roll += (clamp(face.roll, -TRACK_LIMIT.roll, TRACK_LIMIT.roll) - s.roll) * head;
      s.blinkLeft += (face.blinkLeft - s.blinkLeft) * eyes;
      s.blinkRight += (face.blinkRight - s.blinkRight) * eyes;
      for (const channel of MOUTH_CHANNELS) {
        const change = face.mouth[channel] - s.mouth[channel];
        s.mouth[channel] += change * (1 - Math.exp(-MOUTH_RATE[channel][change > 0 ? 0 : 1] * dt));
      }
    }
    return this.trackWeight;
  }
}
