import * as THREE from 'three';
import { actions, idlePose, type Action, type Pose, type Vec3 } from './shiori/actions';
import { expressions } from './shiori/face';
import type { Shiori } from './shiori/model';

const TAU = Math.PI * 2;
const ZERO: Vec3 = [0, 0, 0];
const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * Drives the model every frame. Layers, in order:
 *   1. key-pose blending of the current action (falls back to the idle pose),
 *   2. damping toward that target, so an interrupted action never snaps,
 *   3. procedural life: breathing, sway, blinking, look-at, talking mouth,
 *   4. spring chains (braid, skirt, bow tails) react to the final pose.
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
    this.shiori.face.redraw();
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
    const { bones, root, book } = this.shiori;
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
    const open = this.shown.bookOpen?.[0] ?? 0;
    book.front.rotation.y = -open * 1.25;
    book.back.rotation.y = open * 1.25;
  }

  private applyLife(dt: number) {
    const { bones, face } = this.shiori;
    const t = this.clock;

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
      bones.head.rotation.z += 0.018 * Math.sin((t * TAU) / 5.1 + 1);
    }

    // Look-at: eyes move first and most, the head follows with damping.
    this.lookShown.lerp(this.look, 1 - Math.exp(-7 * dt));
    const lx = this.lookShown.x;
    const ly = this.lookShown.y;
    bones.neck.rotation.y += lx * 0.16;
    bones.head.rotation.y += lx * 0.3;
    bones.neck.rotation.x += -ly * 0.07;
    bones.head.rotation.x += -ly * 0.16;
    bones.chest.rotation.y += lx * 0.05;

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
    face.set({
      ...expressions[this.expression],
      eyeOpen,
      mouthOpen: talking ? 0.35 + 0.35 * Math.sin(t * 19) + 0.2 * Math.sin(t * 31) : 0,
      lookX: lx,
      lookY: ly,
    });

    if (this.sayUntil && t >= this.sayUntil) {
      this.sayUntil = 0;
      this.onSay(null);
    }
  }
}
