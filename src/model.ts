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
  for (const name of [...Object.keys(BONE_MAP), 'book', 'gripL', 'gripR']) {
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
  /** The book frame: arm-down hand frame · offset · book pose. */
  const bookFrame = (euler: THREE.Euler, target: THREE.Matrix4) =>
    target
      .copy(handL.matrixWorld)
      .multiply(tmp.makeRotationFromQuaternion(ARM_UP.L))
      .multiply(tmp.makeTranslation(BOOK_OFFSET))
      .multiply(tmp.makeRotationFromEuler(euler));
  // The book mesh is authored in that frame at rest, so book = frame(now) · frame(rest)⁻¹ · bone(rest).
  vrm.scene.updateMatrixWorld(true);
  const restToBook = new THREE.Matrix4();
  if (bookNode) restToBook.copy(bookFrame(new THREE.Euler(), new THREE.Matrix4()).invert().multiply(bookNode.matrixWorld));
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
    // Natural finger curling driven by gripL / gripR proxy channels: [fingerCurl, thumbCurl, spread]
    const applyGrip = (side: 'left' | 'right', vec: THREE.Euler) => {
      const sign = side === 'left' ? -1 : 1;
      const curl = vec.x;
      const thumb = vec.y;
      const fingers = ['Index', 'Middle', 'Ring', 'Little'] as const;
      fingers.forEach((f, idx) => {
        const k = curl * (0.88 + idx * 0.08);
        const prox = humanoid.getNormalizedBoneNode(`${side}${f}Proximal` as VRMHumanBoneName);
        const inter = humanoid.getNormalizedBoneNode(`${side}${f}Intermediate` as VRMHumanBoneName);
        const dist = humanoid.getNormalizedBoneNode(`${side}${f}Distal` as VRMHumanBoneName);
        if (prox) prox.rotation.set(0, 0, sign * k * 0.72);
        if (inter) inter.rotation.set(0, 0, sign * k * 0.85);
        if (dist) dist.rotation.set(0, 0, sign * k * 0.55);
      });
      const tMeta = humanoid.getNormalizedBoneNode(`${side}ThumbMetacarpal` as VRMHumanBoneName);
      const tProx = humanoid.getNormalizedBoneNode(`${side}ThumbProximal` as VRMHumanBoneName);
      const tDist = humanoid.getNormalizedBoneNode(`${side}ThumbDistal` as VRMHumanBoneName);
      if (tMeta) tMeta.rotation.set(0, -sign * thumb * 0.35, sign * thumb * 0.25);
      if (tProx) tProx.rotation.set(0, -sign * thumb * 0.30, sign * thumb * 0.25);
      if (tDist) tDist.rotation.set(0, 0, sign * thumb * 0.40);
    };
    applyGrip('left', bones.gripL.rotation);
    applyGrip('right', bones.gripR.rotation);

    if (bookNode?.parent) {
      vrm.scene.updateMatrixWorld(true);
      bookFrame(bones.book.rotation, bookWorld).multiply(restToBook);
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
