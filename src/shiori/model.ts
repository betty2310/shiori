import * as THREE from 'three';
import { Face } from './face';
import { chainTube, hairLock, hairShell, lathe, skirtLayer, zigzag } from './geometry';
import { addOutline, mat } from './materials';
import { type Collider, type SpringParams, SpringSystem } from './spring';

/**
 * Shirogane Shiori, built only from code.
 *
 * Structure follows the img2threejs character layers:
 *  - a named bone tree (hips → spine → chest → neck → head, arms, legs),
 *  - rigid parts attached to one bone each,
 *  - deformable parts skinned to spring chains: ponytail braid, skirt, bow tails,
 *  - hair as one closed shell plus tapered locks for the line work,
 *  - the face as a code-drawn texture (expressions = redraw).
 * Units are metres; she faces +Z; her left is +X. Height ≈ 1.68 m (168.2 cm).
 * Proportions were measured on the full-body reference art (refs/fullbody.png).
 */
export interface Shiori {
  root: THREE.Group;
  /** Bones that poses can turn. Spring bones are not in this list. */
  bones: Record<string, THREE.Object3D>;
  face: Face;
  springs: SpringSystem;
  book: { front: THREE.Object3D; back: THREE.Object3D };
  pickables: THREE.Object3D[];
}

type V3 = [number, number, number];
interface PartOptions {
  p?: V3;
  r?: V3;
  s?: V3;
  outline?: number | false;
}

const sm = THREE.MathUtils.smoothstep;
/** 1 inside [a, b], 0 outside, with a soft edge. */
const band = (x: number, a: number, b: number, edge = 0.07) => sm(x, a - edge, a + edge) * (1 - sm(x, b - edge, b + edge));

export function buildShiori(): Shiori {
  const root = new THREE.Group();
  root.name = 'shiori';
  const bones: Record<string, THREE.Object3D> = {};
  const pickables: THREE.Object3D[] = [];
  const springs = new SpringSystem();
  const skins: { mesh: THREE.SkinnedMesh; bones: THREE.Bone[] }[] = [];

  const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = springBone(name, parent, x, y, z);
    bones[name] = b;
    return b;
  };
  const springBone = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  const place = <T extends THREE.Mesh>(m: T, parent: THREE.Object3D, o: PartOptions) => {
    if (o.p) m.position.set(...o.p);
    if (o.r) m.rotation.set(...o.r);
    if (o.s) m.scale.set(...o.s);
    if (o.outline !== false) addOutline(m, o.outline ?? 0.0035);
    parent.add(m);
    pickables.push(m);
    return m;
  };
  const part = (parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, o: PartOptions = {}) =>
    place(new THREE.Mesh(geo, material), parent, o);
  /** A mesh that bends with a set of spring bones. It is bound after the whole tree exists. */
  const skinned = (parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, chain: THREE.Bone[], o: PartOptions = {}) => {
    const mesh = place(new THREE.SkinnedMesh(geo, material), parent, o);
    mesh.frustumCulled = false;
    skins.push({ mesh, bones: chain });
    return mesh;
  };

  const sphere = (r: number, w = 24, h = 16) => new THREE.SphereGeometry(r, w, h);
  /** Flat plate cut from a 2D outline (bow tails, jabot). */
  const plate = (points: [number, number][], depth: number) =>
    new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false });

  // ───────────── Skeleton ─────────────
  const hips = bone('hips', root, 0, 0.98, 0);
  const spine = bone('spine', hips, 0, 0.07, 0);
  const chest = bone('chest', spine, 0, 0.17, 0);
  const neck = bone('neck', chest, 0, 0.16, 0);
  const head = bone('head', neck, 0, 0.06, 0);

  for (const side of [1, -1] as const) {
    const S = side > 0 ? 'L' : 'R';
    const upper = bone(`upperArm${S}`, chest, 0.105 * side, 0.115, -0.005);
    const fore = bone(`forearm${S}`, upper, 0, -0.27, 0);
    bone(`hand${S}`, fore, 0, -0.24, 0);
    const thigh = bone(`thigh${S}`, hips, 0.06 * side, -0.06, 0);
    const shin = bone(`shin${S}`, thigh, 0, -0.42, 0);
    bone(`foot${S}`, shin, 0, -0.42, 0);
  }

  // ───────────── Head and face ─────────────
  const HEAD_R = 0.118;
  const HEAD_C = new THREE.Vector3(0, 0.125, 0.005);
  const HEAD_SY = 1.06;
  // Anime head: narrow V chin, flat face plane, round skull.
  const deformHead = (g: THREE.BufferGeometry, r: number) => {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const ny = y / r;
      const nz = z / r;
      if (ny < 0) {
        const k = Math.pow(-ny, 1.6);
        x *= 1 - 0.42 * k;
        z *= nz > 0 ? 1 - 0.08 * k : 1 - 0.3 * k;
        y *= 1 + 0.1 * k;
      }
      if (nz > 0.5) z = r * (0.5 + (z / r - 0.5) * 0.72);
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return g;
  };
  part(head, deformHead(sphere(HEAD_R, 48, 36), HEAD_R), mat.skin, { p: HEAD_C.toArray(), s: [1, HEAD_SY, 1], outline: 0.003 });

  const face = new Face();
  const FR = HEAD_R * 1.008;
  const faceGeo = deformHead(new THREE.SphereGeometry(FR, 64, 48, Math.PI / 2 - 0.85, 1.7, 0.95, 1.7), FR);
  const faceMesh = new THREE.Mesh(
    faceGeo,
    new THREE.MeshBasicMaterial({ map: face.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  faceMesh.position.copy(HEAD_C);
  faceMesh.scale.set(1, HEAD_SY, 1);
  faceMesh.renderOrder = 1;
  head.add(faceMesh);

  // ───────────── Hair ─────────────
  // az: 0 = front, +π/2 = her left. s: 0 = crown, 1 = widest ring, then 0.1 m of drop per unit.
  const hairGroup = new THREE.Group();
  hairGroup.name = 'hair';
  hairGroup.position.set(0, 0.132, -0.004);
  head.add(hairGroup);

  const hairEnd = (az: number) => {
    const bob = 2.02 + 0.13 * zigzag(az, 9) + 0.1 * sm(Math.abs(az), 1.7, 2.7);
    // Short fringe over her right eye: the eye stays visible.
    const fringe = 1.0 + 0.26 * zigzag(az, 26, 0.3);
    // Long curtain that hides her left eye, longest at the outer side.
    const curtain = 1.5 + 0.55 * sm(az, 0.0, 0.75) + 0.14 * zigzag(az, 15, 0.5);
    return bob + band(az, -0.8, 0.03) * (fringe - bob) + band(az, 0.03, 1.0) * (curtain - bob);
  };
  const shell = hairShell({
    // Narrow at the fringe so it lies on the face, full at the sides and the back.
    radius: (az) => 0.148 - 0.014 * Math.cos(az),
    top: 0.143,
    end: hairEnd,
    // The bob swells at cheek level, then curls back in at the tips.
    flare: (az, below) => 0.24 * sm(Math.abs(az), 0.7, 1.3) * Math.sin(Math.min(below / 1.15, 1.1) * Math.PI * 0.8),
    dropPerS: 0.1,
  });
  part(hairGroup, shell.geometry, mat.hair, { outline: 0.003 }).name = 'hairShell';

  // Dark feathery under-layer that shows below the bob at the jaw (two-tone tips in the art).
  const under = hairShell({
    radius: () => 0.121,
    top: 0.118,
    end: (az) => 0.5 + sm(Math.abs(az), 0.8, 1.05) * (1.75 + 0.22 * zigzag(az, 34)),
    flare: (_az, below) => 0.3 * Math.pow(below, 1.6),
    dropPerS: 0.1,
    cols: 204,
  });
  part(hairGroup, under.geometry, mat.hairDark, { outline: 0.002 }).name = 'hairUnder';

  // Locks that lie on the shell. Their outlines give the drawn hair lines.
  const origin = new THREE.Vector3();
  const lock = (pts: [number, number, number?][], w: number, t: number) =>
    part(hairGroup, hairLock(pts.map(([az, s, lift]) => shell.point(az, s, lift ?? 0.003)), w, t, origin), mat.hair, { outline: 0.002 });
  for (const az of [-2.5, -1.75, -1.15, 1.3, 1.95, 2.6, 3.14]) {
    lock([[az * 0.92, 0.22], [az, 0.8], [az, 1.5], [az * 1.01, 2.0]], 0.02, 0.006);
  }
  lock([[-0.25, 0.25], [0.1, 0.8], [0.3, 1.4], [0.42, 1.95]], 0.022, 0.006); // inner edge of the curtain
  lock([[-0.05, 0.3], [0.4, 0.8], [0.66, 1.4], [0.74, 2.0]], 0.02, 0.006);
  lock([[-0.3, 0.3], [-0.14, 0.75], [-0.07, 1.1], [-0.04, 1.4]], 0.008, 0.004); // strand between the eyes
  lock([[-0.5, 0.3], [-0.85, 0.8], [-0.95, 1.4], [-0.93, 1.9]], 0.018, 0.006); // right sideburn
  // Outward flip on her left side.
  lock([[1.2, 0.62, 0.0], [1.45, 0.76, 0.008], [1.68, 0.82, 0.022], [1.85, 0.78, 0.04]], 0.016, 0.006);

  // ───────────── Ponytail braid (spring chain) with the red bead ─────────────
  const bodyColliders: Collider[] = [
    { node: head, offset: HEAD_C.clone(), radius: 0.12 },
    { node: neck, offset: new THREE.Vector3(0, 0.02, 0), radius: 0.05 },
    { node: chest, offset: new THREE.Vector3(0, 0.02, 0), radius: 0.105 },
    { node: spine, offset: new THREE.Vector3(0, 0.04, 0), radius: 0.095 },
    { node: hips, offset: new THREE.Vector3(0, -0.08, 0), radius: 0.19 },
    { node: hips, offset: new THREE.Vector3(0, -0.3, 0), radius: 0.29 },
  ];
  {
    const SEG = 0.065;
    const COUNT = 10;
    // Stiff and light: the rest pose, not gravity, gives the sweep to her left side (as in the art).
    const params: SpringParams = { stiffness: 0.9, drag: 0.3, gravity: 0.04, hitRadius: 0.025 };
    const colliders: Collider[] = [...bodyColliders, { node: bones.upperArmL, offset: new THREE.Vector3(0, -0.12, 0), radius: 0.065 }];
    const chain: THREE.Bone[] = [];
    let parent: THREE.Object3D = head;
    for (let i = 0; i < COUNT; i++) {
      const b = i === 0 ? springBone('braid0', head, 0, 0.035, -0.105) : springBone(`braid${i}`, parent, 0, -SEG, 0);
      // Back and out at the root, then each link turns a little more outward.
      if (i === 0) b.rotation.set(0.4, 0, 0.42);
      else b.rotation.z = 0.115;
      chain.push(b);
      parent = b;
    }
    for (const b of chain) springs.add(b, new THREE.Vector3(0, -SEG, 0), params, colliders);
    const tube = chainTube({
      boneCount: COUNT,
      segment: SEG,
      length: SEG * COUNT,
      // Bumps along the length read as the plait of a braid.
      width: (t) => 0.034 * (1 - 0.4 * t) * (1 + 0.16 * Math.abs(Math.sin(t * Math.PI * 11))),
      thickness: 0.8,
    });
    skinned(chain[0], tube, mat.hair, chain, { outline: 0.003 }).name = 'braid';
    part(head, sphere(0.03, 14, 10), mat.hair, { p: [0, 0.04, -0.1], outline: false });

    const end = new THREE.Group();
    end.position.set(0, -SEG, 0);
    chain[COUNT - 1].add(end);
    part(end, new THREE.TorusGeometry(0.015, 0.005, 8, 16), mat.black, { r: [Math.PI / 2, 0, 0], outline: false });
    part(end, sphere(0.02), mat.bead, { p: [0.012, -0.012, 0.016], outline: 0.0025 });
    for (const [x, z, len] of [[0, 0, 0.13], [0.012, 0.006, 0.09], [-0.012, -0.004, 0.1]]) {
      part(end, new THREE.ConeGeometry(0.013, len, 8), mat.hair, { p: [x, -0.01 - len / 2, z], r: [Math.PI, 0, x * 8], outline: 0.002 });
    }
    // dark feather tucked into the tie
    part(end, new THREE.ConeGeometry(0.012, 0.09, 6), mat.hairDark, { p: [-0.022, -0.04, 0.01], r: [Math.PI, 0, -0.5], s: [1, 1, 0.3], outline: false });
  }

  // ───────────── Torso: blouse, collar, bow, corset ─────────────
  part(neck, new THREE.CylinderGeometry(0.03, 0.033, 0.12, 16), mat.skin, { p: [0, 0.03, 0], outline: 0.003 });
  part(neck, new THREE.CylinderGeometry(0.04, 0.047, 0.055, 20, 1, true), mat.collar, { p: [0, 0.0, 0.002], outline: 0.003 });
  part(chest, lathe([[0.03, 0.172], [0.062, 0.16], [0.095, 0.125], [0.106, 0.06], [0.104, 0.0], [0.094, -0.09], [0.088, -0.17]], 32, 0.74), mat.blouse);
  for (const side of [1, -1]) part(chest, sphere(0.045), mat.blouse, { p: [side * 0.042, 0.005, 0.046], s: [1, 0.9, 0.85], outline: 0.003 });
  for (const y of [0.075, 0.03, -0.02]) part(chest, sphere(0.005, 8, 6), mat.gold, { p: [0, y, y < 0.05 ? 0.086 : 0.08], outline: false });

  // Black bow with wide tails and a jabot under the collar
  {
    const bow = new THREE.Group();
    bow.position.set(0, 0.128, 0.076);
    chest.add(bow);
    for (const side of [1, -1]) {
      part(bow, sphere(1, 16, 12), mat.black, { p: [side * 0.04, 0.004, 0], r: [0, 0, side * 0.25], s: [0.042, 0.026, 0.012], outline: 0.003 });
      part(bow, sphere(1, 12, 8), mat.bowInset, { p: [side * 0.042, 0.004, 0.006], r: [0, 0, side * 0.25], s: [0.026, 0.012, 0.008], outline: false });
      // Tails swing on small springs
      const tail = springBone(`bowTail${side > 0 ? 'L' : 'R'}`, bow, side * 0.006, -0.006, -0.004);
      const shape: [number, number][] = [[0, 0], [0.036, 0.004], [0.062, -0.088], [0.012, -0.062]];
      part(tail, plate(shape.map(([x, y]) => [x * side, y]), 0.005), mat.bowInset, { outline: 0.003 });
      springs.add(tail, new THREE.Vector3(side * 0.035, -0.075, 0), { stiffness: 1.6, drag: 0.4, gravity: 0.3, hitRadius: 0.01 }, [
        { node: chest, offset: new THREE.Vector3(0, 0.03, 0), radius: 0.07 },
      ]);
    }
    part(bow, plate([[-0.017, 0], [0.017, 0], [0.024, -0.05], [0, -0.064], [-0.024, -0.05]], 0.006), mat.black, { p: [0, 0, 0.002], outline: 0.003 });
    part(bow, sphere(0.014, 12, 10), mat.black, { p: [0, 0.002, 0.008], s: [1, 1, 0.8], outline: 0.003 });
  }

  part(spine, lathe([[0.104, 0.118], [0.098, 0.06], [0.093, 0.0], [0.097, -0.035]], 32, 0.78), mat.corset);
  for (const y of [0.085, 0.04, -0.005]) part(spine, sphere(0.009, 10, 8), mat.gold, { p: [0, y, 0.078], outline: 0.002 });

  // Pelvis volume (hidden under the skirt, keeps the silhouette solid)
  part(hips, lathe([[0.02, -0.13], [0.09, -0.1], [0.1, -0.02], [0.094, 0.07]], 28, 0.8), mat.tights, { outline: false });

  // ───────────── Skirt: white pleated under-layer + two dark pointed layers ─────────────
  // All three layers bend with one ring of spring bones at the waist.
  {
    const legColliders: Collider[] = [];
    for (const S of ['L', 'R']) {
      legColliders.push(
        { node: bones[`thigh${S}`], offset: new THREE.Vector3(0, -0.2, 0), radius: 0.07 },
        { node: bones[`shin${S}`], offset: new THREE.Vector3(0, -0.05, 0), radius: 0.06 },
        { node: bones[`shin${S}`], offset: new THREE.Vector3(0, -0.24, 0), radius: 0.055 },
      );
    }
    const WAIST_Y = 0.06;
    const TOP_R = 0.097;
    const LENGTH = 0.85;
    const Z_SCALE = 0.85;
    const BONES = 12;
    const radiusAt = (depth: number) => TOP_R + 0.29 * Math.pow(depth / LENGTH, 0.72);
    const ring: THREE.Bone[] = [];
    for (let i = 0; i < BONES; i++) {
      const az = (i / BONES) * Math.PI * 2;
      const b = springBone(`skirt${i}`, hips, Math.sin(az) * TOP_R, WAIST_Y, Math.cos(az) * TOP_R * Z_SCALE);
      const out = radiusAt(LENGTH) - TOP_R;
      springs.add(b, new THREE.Vector3(Math.sin(az) * out, -LENGTH, Math.cos(az) * out * Z_SCALE), { stiffness: 3, drag: 0.35, gravity: 0.3, hitRadius: 0.03 }, legColliders);
      ring.push(b);
    }
    const layer = (name: string, material: THREE.Material, offset: number, length: (az: number) => number, pleats = 0) => {
      const geo = skirtLayer({ radiusAt: (d) => radiusAt(d) + offset, length, boneCount: BONES, pleats, pleatDepth: 0.024, zScale: Z_SCALE });
      skinned(hips, geo, material, ring, { p: [0, WAIST_Y, 0], outline: 0.003 }).name = name;
    };
    const longerAtBack = (az: number) => (1 - Math.cos(az)) / 2;
    layer('underskirt', mat.underskirt, 0, () => LENGTH, 26);
    layer('skirtInner', mat.skirtDeep, 0.014, (az) => 0.43 + 0.13 * zigzag(az, 6, 0.5) + 0.08 * longerAtBack(az));
    layer('skirtOuter', mat.skirt, 0.028, (az) => 0.3 + 0.17 * zigzag(az, 5) + 0.1 * longerAtBack(az));
  }

  // ───────────── Arms: puffy sleeves, frilled cuffs, hands ─────────────
  const frill = (r0: number, r1: number, y0: number, y1: number, waves: number) => {
    const g = lathe([[r0, y0], [r1 * 0.8, (y0 + y1) / 2], [r1, y1]], 48);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const y = p.getY(i);
      const k = (y0 - y) / (y0 - y1);
      const a = Math.atan2(z, x);
      const f = 1 + 0.12 * k * Math.sin(a * waves);
      p.setXYZ(i, x * f, y + 0.008 * k * Math.cos(a * waves), z * f);
    }
    g.computeVertexNormals();
    return g;
  };
  for (const S of ['L', 'R']) {
    const upper = bones[`upperArm${S}`];
    const fore = bones[`forearm${S}`];
    const hand = bones[`hand${S}`];
    const inward = S === 'L' ? -1 : 1;
    part(upper, sphere(0.044), mat.blouse, { p: [0, -0.005, 0], outline: 0.003 });
    part(upper, lathe([[0.036, 0.02], [0.05, -0.05], [0.06, -0.14], [0.056, -0.22], [0.04, -0.275]], 24), mat.blouse);
    part(upper, frill(0.048, 0.062, -0.055, -0.08, 12), mat.underskirt, { outline: 0.002 });
    part(fore, sphere(0.04), mat.blouse, { outline: 0.003 });
    part(fore, lathe([[0.04, 0.0], [0.055, -0.07], [0.058, -0.13], [0.04, -0.185]], 24), mat.blouse);
    part(fore, frill(0.04, 0.085, -0.175, -0.27, 9), mat.underskirt, { outline: 0.002 });
    part(fore, frill(0.035, 0.06, -0.19, -0.26, 11), mat.underskirt, { outline: false });
    part(hand, sphere(1, 16, 12), mat.skin, { p: [0, -0.05, 0.004], s: [0.024, 0.052, 0.015], outline: 0.0025 });
    part(hand, new THREE.CapsuleGeometry(0.008, 0.028, 4, 8), mat.skin, { p: [inward * 0.017, -0.035, 0.014], r: [0.3, 0, -inward * 0.4], outline: 0.002 });
  }

  // ───────────── Legs: dark tights and buckled ankle boots ─────────────
  for (const S of ['L', 'R']) {
    const thigh = bones[`thigh${S}`];
    const shin = bones[`shin${S}`];
    const foot = bones[`foot${S}`];
    part(thigh, lathe([[0.06, 0.03], [0.06, -0.1], [0.048, -0.36], [0.042, -0.43]], 20), mat.tights);
    part(shin, lathe([[0.042, 0.01], [0.044, -0.1], [0.034, -0.27]], 20), mat.tights);
    part(shin, lathe([[0.06, -0.232], [0.05, -0.27], [0.045, -0.3]], 20), mat.boots); // folded cuff
    part(shin, new THREE.TorusGeometry(0.06, 0.006, 6, 24), mat.bootTrim, { p: [0, -0.232, 0], r: [Math.PI / 2, 0, 0], outline: false });
    part(shin, lathe([[0.045, -0.28], [0.045, -0.38], [0.041, -0.43]], 20), mat.boots);
    part(shin, new THREE.TorusGeometry(0.047, 0.006, 6, 20), mat.black, { p: [0, -0.335, 0], r: [Math.PI / 2, 0, 0], outline: false });
    part(shin, new THREE.BoxGeometry(0.024, 0.02, 0.008), mat.steel, { p: [0.02, -0.335, 0.044], outline: 0.002 });
    part(foot, sphere(1, 20, 14), mat.boots, { p: [0, -0.033, 0.04], s: [0.046, 0.044, 0.095] });
    part(foot, new THREE.BoxGeometry(0.086, 0.018, 0.186), mat.bootTrim, { p: [0, -0.071, 0.036], outline: 0.002 });
  }

  // ───────────── Book in her left hand (hinged covers) ─────────────
  const bookBone = bone('book', bones.handL, 0, -0.06, 0.02);
  const BW = 0.16;
  const BH = 0.23;
  const half = (side: number) => {
    const g = new THREE.Group();
    part(g, new THREE.BoxGeometry(BW, BH, 0.006), mat.bookCover, { p: [BW / 2, 0, side * 0.02], outline: 0.0025 });
    part(g, new THREE.BoxGeometry(BW - 0.01, BH - 0.012, 0.017), mat.pages, { p: [BW / 2, 0, side * 0.0085], outline: false });
    return g;
  };
  const book = new THREE.Group();
  book.position.set(0, BH * 0.3, 0);
  bookBone.add(book);
  const front = half(1);
  const back = half(-1);
  book.add(front, back);
  part(book, new THREE.CylinderGeometry(0.023, 0.023, BH, 12, 1, false, Math.PI, Math.PI), mat.bookSpine, { outline: 0.0025 });
  for (const y of [-0.07, -0.025, 0.025, 0.07]) part(book, new THREE.TorusGeometry(0.0235, 0.002, 4, 12, Math.PI), mat.gold, { p: [0, y, 0], r: [Math.PI / 2, 0, Math.PI / 2], outline: false });

  // Bind the skinned meshes (and their outline hulls) now that every bone has its place.
  root.updateMatrixWorld(true);
  for (const { mesh, bones: chain } of skins) {
    // A chain mesh is modelled straight, so bind it with the links straight;
    // the rest curve of the links then bends it.
    const isChain = chain.every((b, i) => i === 0 || b.parent === chain[i - 1]);
    const rest = chain.map((b) => b.quaternion.clone());
    if (isChain) for (const b of chain.slice(1)) b.quaternion.identity();
    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(chain);
    mesh.bind(skeleton);
    for (const child of mesh.children) if (child instanceof THREE.SkinnedMesh) child.bind(skeleton);
    chain.forEach((b, i) => b.quaternion.copy(rest[i]));
  }
  root.updateMatrixWorld(true);

  return { root, bones, face, springs, book: { front, back }, pickables };
}
