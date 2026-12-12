/**
 * Shiori's actions, written as data. Add a new action here and it gets a button.
 *
 * A pose maps a bone name to Euler angles [x, y, z] in radians, relative to the
 * bind pose (arms straight down). Bones a key does not name fall back to the idle
 * pose, so a key with an empty pose means "back to idle". Special channels:
 *   root     [x, y, z]  turns the whole body
 *   rootPos  [x, y, z]  metres, moves the whole body (jumps, bows)
 *
 * Bone names: hips spine chest neck head, upperArmL/R forearmL/R handL/R,
 * thighL/R shinL/R footL/R, book.
 * Rotation hints: arm "z" swings sideways (+ for L moves outward, − for R),
 * negative "x" swings forward, forearm negative "x" bends the elbow.
 * The book is in her LEFT hand. It stays upright when its "x" cancels the sum
 * of the left arm "x" angles.
 */
export type Vec3 = [number, number, number];
export type Pose = Record<string, Vec3>;

export interface Key {
  t: number; // seconds from action start
  pose: Pose;
  face?: string; // expression name from face.ts
  say?: string; // speech bubble text
}

export interface Action {
  label: string;
  keys: Key[];
  hidden?: boolean; // no button; started by code (click reaction)
}

/** Idle pose from the full-body art: right arm relaxed, left hand holds the book at her hip. */
export const idlePose: Pose = {
  upperArmR: [-0.08, 0.06, -0.28],
  forearmR: [-0.22, 0.06, 0.06],
  handR: [0.04, 0.14, 0.06],
  gripR: [0.65, 0.45, 0],
  // Left arm holds book upright against left waist (viewer-right of gold buttons, clear of bust & bow), matching fullbody ref
  upperArmL: [0.02, -0.10, 0.28],
  forearmL: [-1.30, 0.16, -0.20],
  handL: [-0.04, -0.18, -0.24],
  gripL: [0.96, 0.72, 1],
  book: [Math.PI / 2, Math.PI / 2 - 0.04, -0.20],
  bookPos: [-0.048, -0.032, -0.024],
  thighL: [0, 0, 0.015],
  thighR: [0, 0, -0.015],
};

const ARM_UP: Pose = { upperArmR: [0, 0, -2.55], forearmR: [0, 0, -0.2] };
const wave = (t0: number, n: number, period: number): Key[] =>
  Array.from({ length: n }, (_, i) => ({
    t: t0 + i * period,
    pose: { upperArmR: [0, 0, -2.55], forearmR: [0, 0, i % 2 ? -0.55 : 0.05], handR: [0, 0, i % 2 ? -0.2 : 0.2] },
  }));

const BOW: Pose = {
  spine: [0.35, 0, 0], chest: [0.2, 0, 0], neck: [0.15, 0, 0], head: [0.15, 0, 0],
  upperArmR: [-0.25, 0, -0.05], forearmR: [-0.6, 0, 0.5],
  rootPos: [0, 0, -0.02],
};
// The poster pose: book raised to hide her mouth, one red eye watching.
const PEEK: Pose = {
  upperArmL: [-0.96, -0.42, 0.18], forearmL: [-1.72, 0.14, -0.18], handL: [-0.06, -0.08, -0.16],
  gripL: [0.94, 0.72, 2], book: [Math.PI / 2, Math.PI / 2 + 0.05, -0.18],
  bookPos: [-0.048, -0.030, -0.024],
  head: [0.08, -0.10, -0.06], neck: [0.04, 0, 0],
};
const READ: Pose = {
  upperArmL: [-0.48, -0.24, 0.24], forearmL: [-1.36, 0.65, -0.10], handL: [0.12, 0.15, -0.14],
  gripL: [0.90, 0.72, 1], book: [Math.PI / 2 - 0.20, Math.PI / 2 - 0.25, -0.08],
  bookPos: [-0.048, -0.030, -0.024],
  upperArmR: [-0.48, 0.16, -0.24], forearmR: [-1.36, -0.45, 0.12], handR: [0.10, -0.10, 0.14], gripR: [0.72, 0.55, 0],
  head: [0.32, 0, 0], neck: [0.1, 0, 0],
};
const THINK: Pose = { upperArmR: [-0.45, 0.3, -0.25], forearmR: [-2.2, 0, 0.3], handR: [0.3, 0, 0], head: [0.05, 0.15, 0.18] };

export const actions: Record<string, Action> = {
  wave: {
    label: '👋 Wave',
    keys: [
      { t: 0, pose: {} },
      { t: 0.35, pose: ARM_UP, face: 'happy', say: 'Hi everyone!' },
      ...wave(0.55, 6, 0.22),
      { t: 2.0, pose: ARM_UP },
      { t: 2.5, pose: {}, face: 'calm' },
    ],
  },

  bow: {
    label: '🙇 Bow',
    keys: [
      { t: 0, pose: {} },
      { t: 0.5, pose: BOW, face: 'sleepy', say: 'Nice to meet you, HEDSPI Nichibu!' },
      { t: 1.6, pose: BOW },
      { t: 2.2, pose: {}, face: 'calm' },
    ],
  },

  peek: {
    label: '📕 Peek',
    keys: [
      { t: 0, pose: {} },
      { t: 0.5, pose: PEEK, face: 'smug', say: '...Club meeting notice, 19/11' },
      { t: 2.6, pose: PEEK },
      { t: 3.1, pose: {}, face: 'calm' },
    ],
  },

  read: {
    label: '📖 Read',
    keys: [
      { t: 0, pose: {} },
      { t: 0.6, pose: READ, face: 'calm' },
      { t: 1.1, pose: READ, say: 'Kanji... so interesting.' },
      { t: 3.2, pose: { ...READ, head: [0.32, -0.12, -0.05] } },
      { t: 3.6, pose: READ },
      { t: 4.1, pose: {}, face: 'calm' },
    ],
  },

  twirl: {
    // Shows the spring physics: skirt flares and the braid swings out.
    label: '💃 Twirl',
    keys: [
      { t: 0, pose: {} },
      { t: 0.25, pose: { upperArmR: [0, 0, -0.7], root: [0, 0, 0] }, face: 'happy' },
      { t: 1.15, pose: { upperArmR: [0, 0, -0.9], root: [0, Math.PI * 2, 0] } },
      { t: 1.6, pose: { root: [0, Math.PI * 2, 0] }, face: 'calm' },
    ],
  },

  jump: {
    label: '✨ Happy hop',
    keys: [
      { t: 0, pose: {} },
      { t: 0.2, pose: { rootPos: [0, -0.02, 0], thighL: [-0.4, 0, 0.015], shinL: [0.7, 0, 0], thighR: [-0.4, 0, -0.015], shinR: [0.7, 0, 0], spine: [0.15, 0, 0] } },
      { t: 0.45, pose: { rootPos: [0, 0.22, 0], upperArmR: [0, 0, -2.3], shinL: [0.4, 0, 0], shinR: [0.4, 0, 0] }, face: 'happy', say: 'Yay!' },
      { t: 0.75, pose: { rootPos: [0, -0.015, 0], thighL: [-0.3, 0, 0.015], shinL: [0.55, 0, 0], thighR: [-0.3, 0, -0.015], shinR: [0.55, 0, 0] } },
      { t: 1.1, pose: {}, face: 'calm' },
    ],
  },

  think: {
    label: '🤔 Think',
    keys: [
      { t: 0, pose: {} },
      { t: 0.5, pose: THINK, face: 'surprised', say: 'Hmm...?' },
      { t: 2.0, pose: THINK, face: 'shy' },
      { t: 2.5, pose: {}, face: 'calm' },
    ],
  },

  poke: {
    // A small startle, then a shy smile. Also plays when a visitor clicks on her.
    label: 'Poke',
    keys: [
      { t: 0, pose: {} },
      { t: 0.12, pose: { rootPos: [0, 0.035, 0], spine: [-0.06, 0, 0], head: [-0.1, 0, -0.06], upperArmR: [0.05, 0, -0.4], forearmR: [-0.5, 0, 0] }, face: 'surprised', say: 'Eh?!' },
      { t: 0.5, pose: { head: [0.05, 0, -0.12], upperArmR: [0.05, 0, -0.25] }, face: 'shy' },
      { t: 1.3, pose: { head: [0.05, 0, -0.12] }, face: 'happy' },
      { t: 1.8, pose: {}, face: 'calm' },
    ],
  },
};
