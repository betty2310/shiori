import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { VRMExpression, VRMExpressionMorphTargetBind, VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import { restMouth, type MouthPose } from './face-rig';

/**
 * Loads Shirogane Shiori's VRM (made in VRoid Studio, finished by blender/build.py)
 * and gives the animator a small interface: proxy bones, a face, and springs.
 *
 * The animator writes Euler poses onto proxy bones whose bind pose has the arms down.
 * VRM normalized bones have identity rest rotations in a T-pose, so every frame the
 * proxies are copied onto the normalized bones with an arm-down offset.
 */

export type EyeShape = 'normal' | 'happy' | 'surprised' | 'closed' | 'smug';
export type MouthShape = 'smile' | 'open' | 'o' | 'flat' | 'smirk';

export interface FaceState {
  eyeOpen: number; // 0 closed .. 1 open (used by blinking)
  blinkLeft: number; // 0..1, extra closure of her left eye only (camera tracking)
  blinkRight: number; // 0..1, extra closure of her right eye only
  eye: EyeShape;
  mouth: MouthShape;
  mouthOpen: number; // 0..1, for talking
  tracked: MouthPose; // the camera's mouth and smile, already scaled by the tracking weight
  trackWeight: number; // 0..1; at 1 the camera owns her face and the expression above has no effect
  lookX: number; // -1..1, viewer-left to viewer-right
  lookY: number; // -1..1, down to up
}

/** The animator's expressions, by name. */
export const expressions: Record<string, Partial<FaceState>> = {
  calm: { eye: 'normal', mouth: 'smile' },
  happy: { eye: 'happy', mouth: 'open' },
  smug: { eye: 'smug', mouth: 'smirk' },
  surprised: { eye: 'surprised', mouth: 'o' },
  shy: { eye: 'normal', mouth: 'flat' },
  sleepy: { eye: 'closed', mouth: 'flat' },
};

/** Animator bone name → VRM humanoid bone. */
const BONE_MAP: Record<string, VRMHumanBoneName> = {
  hips: 'hips',
  spine: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  upperArmL: 'leftUpperArm',
  forearmL: 'leftLowerArm',
  handL: 'leftHand',
  upperArmR: 'rightUpperArm',
  forearmR: 'rightLowerArm',
  handR: 'rightHand',
  thighL: 'leftUpperLeg',
  shinL: 'leftLowerLeg',
  footL: 'leftFoot',
  thighR: 'rightUpperLeg',
  shinR: 'rightLowerLeg',
  footR: 'rightFoot',
};

// Turns a T-pose arm (her left along +X, her right along −X) down along −Y.
const Z = new THREE.Vector3(0, 0, 1);
const ARM_DOWN = {
  L: new THREE.Quaternion().setFromAxisAngle(Z, -Math.PI / 2),
  R: new THREE.Quaternion().setFromAxisAngle(Z, Math.PI / 2),
};
const ARM_UP = { L: ARM_DOWN.L.clone().invert(), R: ARM_DOWN.R.clone().invert() };

/** Where the book sits in the arm-down hand frame (blender/build.py builds it here). */
const BOOK_OFFSET = new THREE.Vector3(0.014, -0.062, 0.04);
const BOOK_NODE = 'J_Adj_L_Book';

/** Animator expression → VRM expression weights. Blink and mouth are added per frame. */
const EXPRESSION_WEIGHTS: Record<string, Record<string, number>> = {
  calm: { relaxed: 0.15 },
  happy: { happy: 1 },
  smug: { relaxed: 0.75 },
  surprised: { surprised: 1 },
  shy: { happy: 0.3, sad: 0.25 },
  sleepy: { relaxed: 0.4, blink: 0.75 },
};

/**
 * Camera mode's own expressions → the face morph that each one drives. The VRM file has these
 * morphs, but it binds them only inside its full-face emotions: `happy` closes the eyes and opens
 * the mouth at the same time. A mirrored face needs the smile and the eyes apart, so the site
 * binds them when it loads the model. The VRM file does not change.
 */
const TRACKING_MORPHS = {
  mouthSmile: 'Fcl_MTH_Fun', // closed smile; adds to the vowels (with aa: a laugh)
  mouthFrown: 'Fcl_MTH_Angry',
  eyeSmile: 'Fcl_EYE_Fun', // lids half lowered, as in a smile
  eyeJoyLeft: 'Fcl_EYE_Joy_L', // eye closed to a laughing arc
  eyeJoyRight: 'Fcl_EYE_Joy_R',
};
/** Every expression that redraw() writes, each frame. */
const WRITTEN = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'blinkLeft', 'blinkRight', ...Object.keys(TRACKING_MORPHS)];

function addTrackingExpressions(vrm: VRM) {
  const meshes: THREE.Mesh[] = [];
  vrm.scene.traverse((o) => {
    if ((o as THREE.Mesh).morphTargetDictionary) meshes.push(o as THREE.Mesh);
  });
  for (const [name, morph] of Object.entries(TRACKING_MORPHS)) {
    // A model without the morph (?vrm=<url>) keeps the expression at no effect.
    const primitives = meshes.filter((m) => morph in m.morphTargetDictionary!);
    if (primitives.length === 0) continue;
    const expression = new VRMExpression(name);
    expression.addBind(new VRMExpressionMorphTargetBind({ primitives, index: primitives[0].morphTargetDictionary![morph], weight: 1 }));
    vrm.expressionManager?.registerExpression(expression);
  }
}

export class VrmFace {
  readonly state: FaceState = {
    eyeOpen: 1,
    blinkLeft: 0,
    blinkRight: 0,
    eye: 'normal',
    mouth: 'smile',
    mouthOpen: 0,
    tracked: restMouth(),
    trackWeight: 0,
    lookX: 0,
    lookY: 0,
  };
  constructor(private vrm: VRM) {}

  set(expr: Partial<FaceState>) {
    Object.assign(this.state, expr);
  }

  /** Writes the state to VRM expressions and look-at; vrm.update() applies them. */
  redraw() {
    const em = this.vrm.expressionManager;
    if (em) {
      const { eye, mouth, tracked } = this.state;
      const name = eye === 'normal' ? (mouth === 'flat' ? 'shy' : 'calm') : eye === 'closed' ? 'sleepy' : eye;
      // The emotions move the full face, mouth included, so they fade out while the camera drives it.
      const want: Record<string, number> = {};
      for (const [key, weight] of Object.entries(EXPRESSION_WEIGHTS[name] ?? {})) want[key] = weight * (1 - this.state.trackWeight);
      // The happy face already closes her eyes to arcs; a full blink on top folds the lids twice.
      const open = 1 - (want.happy ?? 0);
      const both = Math.max(want.blink ?? 0, 1 - this.state.eyeOpen);
      let left = Math.max(both, this.state.blinkLeft) * open;
      let right = Math.max(both, this.state.blinkRight) * open;
      // An eye that closes in a smile closes to a laughing arc, not to a plain blink.
      want.eyeJoyLeft = left * tracked.smile;
      want.eyeJoyRight = right * tracked.smile;
      // The smiling lids are half a blink already, and the arcs replace them.
      want.eyeSmile = tracked.eyeSmile * (1 - Math.max(want.eyeJoyLeft, want.eyeJoyRight));
      const plain = (1 - tracked.smile) * (1 - 0.5 * want.eyeSmile);
      left *= plain;
      right *= plain;
      // The shared closure goes to blink and the rest to one eye: the morphs add up, so each eye
      // closes by exactly its own amount.
      want.blink = Math.min(left, right);
      want.blinkLeft = left - want.blink;
      want.blinkRight = right - want.blink;
      want.aa = this.state.mouthOpen * 0.8 + tracked.aa;
      for (const vowel of ['ih', 'ou', 'ee', 'oh'] as const) want[vowel] = tracked[vowel];
      want.mouthSmile = tracked.smile;
      want.mouthFrown = tracked.frown;
      for (const name of WRITTEN) em.setValue(name, want[name] ?? 0);
    }
    const lookAt = this.vrm.lookAt;
    if (lookAt) {
      lookAt.yaw = this.state.lookX * 22;
      lookAt.pitch = this.state.lookY * 14;
    }
  }
}

export class VrmSprings {
  constructor(private vrm: VRM, private beforeUpdate: () => void) {}

  update(dt: number) {
    this.beforeUpdate();
    this.vrm.update(Math.min(dt, 1 / 30));
  }

  reset() {
    this.beforeUpdate();
    this.vrm.update(0);
    this.vrm.scene.updateMatrixWorld(true);
    this.vrm.springBoneManager?.setInitState();
  }

  /** The last joint of every chain. */
  private ends() {
    const joints = [...(this.vrm.springBoneManager?.joints ?? [])];
    const bones = new Set(joints.map((j) => j.bone));
    return joints.filter((j) => !j.bone.children.some((c) => bones.has(c)));
  }

  /** World position of every chain end, by bone name (for tests). */
  tips(): Record<string, THREE.Vector3> {
    const out: Record<string, THREE.Vector3> = {};
    for (const j of this.ends()) out[j.bone.name] = (j.child ?? j.bone).getWorldPosition(new THREE.Vector3());
    return out;
  }

  /** Deepest overlap in metres between a chain end and its colliders; 0 or less means none. */
  maxPenetration(): number {
    return Math.max(...Object.values(this.penetrations()));
  }

  /** Overlap per chain end, by bone name. */
  penetrations(): Record<string, number> {
    const out: Record<string, number> = {};
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const j of this.ends()) {
      // Collisions act on a joint's tail: its child bone, or the bone itself at the end of a chain.
      (j.child ?? j.bone).getWorldPosition(pos);
      for (const group of j.colliderGroups) {
        for (const col of group.colliders) {
          const d = -col.shape.calculateCollision(col.matrixWorld, pos, j.settings.hitRadius, dir);
          out[j.bone.name] = Math.max(out[j.bone.name] ?? -Infinity, d);
        }
      }
    }
    return out;
  }
}

export interface Shiori {
  vrm: VRM;
  root: THREE.Group;
  /** Proxy bones that poses turn, by animator name (see BONE_MAP), plus the book. */
  bones: Record<string, THREE.Object3D>;
  face: VrmFace;
  springs: VrmSprings;
  pickables: THREE.Object3D[];
}

/** Parses the VRM file (downloaded by loading.ts); url resolves any external files it names. */
export async function loadShiori(data: ArrayBuffer, url: string): Promise<Shiori> {
  const loader = new GLTFLoader();
  // public/models/shiori.vrm has meshopt geometry and WebP textures (scripts/optimize-model.mjs).
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(data, THREE.LoaderUtils.extractUrlBase(url));
  const vrm = gltf.userData.vrm as VRM;
  VRMUtils.removeUnnecessaryVertices(vrm.scene);
  VRMUtils.combineSkeletons(vrm.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => (o.frustumCulled = false));

  const root = new THREE.Group();
  root.name = 'shiori-vrm';
  root.add(vrm.scene);

  // Proxy bones: plain nodes the animator turns, with the arms-down bind pose.
  const bones: Record<string, THREE.Object3D> = {};
  for (const name of [...Object.keys(BONE_MAP), 'book', 'bookPos', 'gripL', 'gripR']) {
    bones[name] = new THREE.Object3D();
    bones[name].name = name;
  }
  // The look-at test hook reads head and neck; place them where the VRM bones are.
  const humanoid = vrm.humanoid;
  const node = (name: string) => humanoid.getNormalizedBoneNode(BONE_MAP[name])!;
  const bookNode = vrm.scene.getObjectByName(BOOK_NODE) ?? null;
  const handL = humanoid.getNormalizedBoneNode('leftHand')!;

  const q = new THREE.Quaternion();
  const tmp = new THREE.Matrix4();
  const parentInv = new THREE.Matrix4();
  const bookOff = new THREE.Vector3();
  /** The book frame: arm-down hand frame · (offset + pose shift) · book pose. */
  const bookFrame = (euler: THREE.Euler, pos: THREE.Euler | null, target: THREE.Matrix4) => {
    bookOff.copy(BOOK_OFFSET);
    if (pos) bookOff.x += pos.x, bookOff.y += pos.y, bookOff.z += pos.z;
    return target
      .copy(handL.matrixWorld)
      .multiply(tmp.makeRotationFromQuaternion(ARM_UP.L))
      .multiply(tmp.makeTranslation(bookOff.x, bookOff.y, bookOff.z))
      .multiply(tmp.makeRotationFromEuler(euler));
  };
  // The book mesh is authored in that frame at rest, so book = frame(now) · frame(rest)⁻¹ · bone(rest).
  vrm.scene.updateMatrixWorld(true);
  const restToBook = new THREE.Matrix4();
  if (bookNode) restToBook.copy(bookFrame(new THREE.Euler(), null, new THREE.Matrix4()).invert().multiply(bookNode.matrixWorld));
  const bookWorld = new THREE.Matrix4();

  const syncPose = () => {
    for (const [name, target] of Object.entries(BONE_MAP)) {
      const proxy = bones[name];
      const bone = humanoid.getNormalizedBoneNode(target);
      if (!bone) continue;
      q.setFromEuler(proxy.rotation);
      const side = name.endsWith('L') ? 'L' : 'R';
      if (name.startsWith('upperArm')) bone.quaternion.copy(q).multiply(ARM_DOWN[side]);
      else if (name.startsWith('forearm') || name.startsWith('hand')) bone.quaternion.copy(ARM_UP[side]).multiply(q).multiply(ARM_DOWN[side]);
      else bone.quaternion.copy(q);
    }
    // Anatomical per-finger posing driven by gripL / gripR: [curl, thumbOpp, style]
    //   style = 0: relaxed natural hand (graduated ulnar cascade + soft splay)
    //   style = 1: idle book cradle (index reaches spine corner, middle-pinky wrap under bottom edge, thumb rests on front cover)
    //   style = 2: peek/read book hold (fingers curve onto front/lower cover, thumb opposes behind)
    const applyGrip = (side: 'left' | 'right', vec: THREE.Euler) => {
      const s = side === 'left' ? -1 : 1;
      const curl = vec.x;
      const thumb = vec.y;
      const style = vec.z;
      const w1 = Math.max(0, 1 - Math.abs(style - 1));
      const w2 = Math.max(0, Math.min(1, style - 1));
      const w0 = Math.max(0, 1 - w1 - w2);

      // Per-finger [prox, inter, dist, splayY] targets for each style (radians before curl scaling)
      // Natural human hands show an ulnar cascade: index least curled, pinky most curled.
      const S0: [number, number, number, number][] = [
        [0.18, 0.26, 0.16, 0.06],
        [0.28, 0.38, 0.22, 0.01],
        [0.40, 0.50, 0.28, -0.02],
        [0.52, 0.62, 0.34, -0.06],
      ];
      const S1: [number, number, number, number][] = [
        [0.36, 0.54, 0.38, 0.09], // index: cradles lower front rim & bottom spine corner
        [0.52, 0.72, 0.48, 0.02], // middle: wraps firmly under bottom edge
        [0.64, 0.84, 0.54, -0.02], // ring: supports underside
        [0.74, 0.92, 0.58, -0.06], // little: natural ulnar tuck underneath
      ];
      const S2: [number, number, number, number][] = [
        [0.24, 0.42, 0.32, 0.08], // index: rests gently higher along cover (poster pose)
        [0.44, 0.64, 0.44, 0.01],
        [0.58, 0.76, 0.50, -0.03],
        [0.70, 0.86, 0.56, -0.07],
      ];

      const fingers = ['Index', 'Middle', 'Ring', 'Little'] as const;
      fingers.forEach((f, i) => {
        const proxA = (w0 * S0[i][0] + w1 * S1[i][0] + w2 * S2[i][0]) * curl;
        const interA = (w0 * S0[i][1] + w1 * S1[i][1] + w2 * S2[i][1]) * curl;
        const distA = (w0 * S0[i][2] + w1 * S1[i][2] + w2 * S2[i][2]) * curl;
        const splayA = w0 * S0[i][3] + w1 * S1[i][3] + w2 * S2[i][3];
        const prox = humanoid.getNormalizedBoneNode(`${side}${f}Proximal` as VRMHumanBoneName);
        const inter = humanoid.getNormalizedBoneNode(`${side}${f}Intermediate` as VRMHumanBoneName);
        const dist = humanoid.getNormalizedBoneNode(`${side}${f}Distal` as VRMHumanBoneName);
        // Proximal has subtle natural abduction/splay around Y and flexion around Z
        if (prox) prox.rotation.set(0, -s * splayA, s * proxA);
        if (inter) inter.rotation.set(0, 0, s * interA);
        if (dist) dist.rotation.set(0, 0, s * distA);
      });

      const tMeta = humanoid.getNormalizedBoneNode(`${side}ThumbMetacarpal` as VRMHumanBoneName);
      const tProx = humanoid.getNormalizedBoneNode(`${side}ThumbProximal` as VRMHumanBoneName);
      const tDist = humanoid.getNormalizedBoneNode(`${side}ThumbDistal` as VRMHumanBoneName);
      // Thumb opposition: rests gracefully along the front book cover without tucking under the palm
      const metaX = (w0 * 0.08 + w1 * 0.10 + w2 * 0.20) * thumb;
      const metaY = (w0 * 0.14 + w1 * 0.08 + w2 * 0.26) * thumb;
      const metaZ = (w0 * 0.12 + w1 * 0.16 + w2 * 0.22) * thumb;
      const proxY = (w0 * 0.10 + w1 * 0.08 + w2 * 0.16) * thumb;
      const proxZ = (w0 * 0.12 + w1 * 0.14 + w2 * 0.20) * thumb;
      const distZ = (w0 * 0.14 + w1 * 0.22 + w2 * 0.24) * thumb;
      if (tMeta) tMeta.rotation.set(metaX, -s * metaY, s * metaZ);
      if (tProx) tProx.rotation.set(0, -s * proxY, s * proxZ);
      if (tDist) tDist.rotation.set(0, 0, s * distZ);
    };
    applyGrip('left', bones.gripL.rotation);
    applyGrip('right', bones.gripR.rotation);

    if (bookNode?.parent) {
      vrm.scene.updateMatrixWorld(true);
      bookFrame(bones.book.rotation, bones.bookPos.rotation, bookWorld).multiply(restToBook);
      parentInv.copy(bookNode.parent.matrixWorld).invert();
      tmp.multiplyMatrices(parentInv, bookWorld);
      tmp.decompose(bookNode.position, bookNode.quaternion, bookNode.scale);
    }
  };

  addTrackingExpressions(vrm);
  const face = new VrmFace(vrm);
  const springs = new VrmSprings(vrm, () => {
    syncPose();
    face.redraw();
  });

  // Head and neck proxies follow the real bones, so world-position hooks and the bubble work.
  for (const name of Object.keys(BONE_MAP)) {
    const real = node(name);
    const proxy = bones[name];
    proxy.getWorldPosition = (target: THREE.Vector3) => real.getWorldPosition(target);
  }

  const pickables: THREE.Object3D[] = [];
  vrm.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) pickables.push(o);
  });

  root.updateMatrixWorld(true);
  return { vrm, root, bones, face, springs, pickables };
}
