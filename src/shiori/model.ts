import * as THREE from 'three';
import { Face } from './face';
import {
  chainTube,
  hairShell,
  lathe,
  mergeGeos,
  petalWave,
  ribbonLoop,
  sculptedBlouse,
  sculptedLock,
  skirtLayer,
} from './geometry';
import { addOutline, mat } from './materials';
import { type Collider, type SpringParams, SpringSystem } from './spring';

/**
 * Shirogane Shiori, built procedurally in Three.js.
 * Units are metres; she faces +Z; her left is +X. Height ≈ 1.68 m (168.2 cm).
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
const band = (x: number, a: number, b: number, edge = 0.08) =>
  sm(x, a - edge, a + edge) * (1 - sm(x, b - edge, b + edge));

const angleDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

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
    if (o.outline !== false) addOutline(m, o.outline ?? 0.0028);
    parent.add(m);
    pickables.push(m);
    return m;
  };
  const part = (parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, o: PartOptions = {}) =>
    place(new THREE.Mesh(geo, material), parent, o);
  const skinned = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    chain: THREE.Bone[],
    o: PartOptions = {},
  ) => {
    const mesh = place(new THREE.SkinnedMesh(geo, material), parent, o);
    mesh.frustumCulled = false;
    skins.push({ mesh, bones: chain });
    return mesh;
  };

  const sphere = (r: number, w = 22, h = 14) => new THREE.SphereGeometry(r, w, h);
  const plate = (points: [number, number][], depth: number) =>
    new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), {
      depth,
      bevelEnabled: false,
    });

  // ───────────── Skeleton ─────────────
  const hips = bone('hips', root, 0, 0.98, 0);
  const spine = bone('spine', hips, 0, 0.07, 0);
  const chest = bone('chest', spine, 0, 0.17, 0);
  const neck = bone('neck', chest, 0, 0.16, 0);
  const head = bone('head', neck, 0, 0.06, 0);

  for (const side of [1, -1] as const) {
    const S = side > 0 ? 'L' : 'R';
    const upper = bone(`upperArm${S}`, chest, 0.104 * side, 0.116, -0.004);
    const fore = bone(`forearm${S}`, upper, 0, -0.27, 0);
    bone(`hand${S}`, fore, 0, -0.24, 0);
    const thigh = bone(`thigh${S}`, hips, 0.058 * side, -0.06, 0);
    const shin = bone(`shin${S}`, thigh, 0, -0.42, 0);
    bone(`foot${S}`, shin, 0, -0.42, 0);
  }

  // ───────────── Head and Anime Face ─────────────
  const HEAD_R = 0.121;
  const HEAD_C = new THREE.Vector3(0, 0.118, 0.013);
  const HEAD_SY = 1.0;

  const deformHead = (g: THREE.BufferGeometry, r: number) => {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const ny = y / r;
      const nz = z / r;

      if (ny < 0) {
        const jaw = sm(-ny, 0.24, 1.0);
        const cheekRound = 0.055 * Math.exp(-Math.pow((ny + 0.34) / 0.26, 2)) * sm(nz, -0.1, 0.65);
        x *= 1 - 0.31 * Math.pow(jaw, 1.55) + cheekRound;
        z *= nz > 0 ? 1 - 0.1 * jaw : 1 - 0.36 * jaw;
        y *= 1 - 0.035 * Math.pow(jaw, 1.4);
      } else {
        x *= 1 - 0.025 * ny;
      }

      if (nz > 0.54) {
        z = r * (0.54 + (nz - 0.54) * 0.78);
      }

      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return g;
  };

  part(head, deformHead(sphere(HEAD_R, 40, 28), HEAD_R), mat.skin, {
    p: HEAD_C.toArray(),
    s: [1, HEAD_SY, 1],
    outline: 0.0028,
  }).name = 'headMesh';

  const face = new Face();
  const FR = HEAD_R * 1.008;
  const faceGeo = deformHead(new THREE.SphereGeometry(FR, 44, 32, Math.PI / 2 - 0.8, 1.6, 0.96, 1.62), FR);
  const faceMesh = new THREE.Mesh(
    faceGeo,
    new THREE.MeshBasicMaterial({
      map: face.texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  faceMesh.position.copy(HEAD_C);
  faceMesh.scale.set(1, HEAD_SY, 1);
  faceMesh.renderOrder = 1;
  faceMesh.name = 'faceMesh';
  head.add(faceMesh);

  // ───────────── Hair: Voluminous Inward-Curling Silver Bob + Crane-Feather Under-Curls ─────────────
  const hairGroup = new THREE.Group();
  hairGroup.name = 'hair';
  hairGroup.position.set(0, 0.125, 0.002);
  head.add(hairGroup);

  const PART_AZ = -0.18;

  const bobEnd = (az: number) => {
    const bob = 2.08 + 0.08 * sm(Math.abs(az), 1.65, 2.75);
    const rightOpen = 0.56 + 0.12 * sm(az, -0.78, -0.34);
    const leftCurtain = 1.0 + 1.04 * sm(az, -0.14, 0.9);
    let e = bob;
    e += band(az, -0.8, -0.18, 0.12) * (rightOpen - bob);
    e += band(az, -0.18, 0.9, 0.12) * (leftCurtain - bob);
    return e;
  };

  const shell = hairShell({
    radius: (az) => {
      const sideFull = 0.017 * Math.pow(Math.sin(az), 2);
      const frontSlim = -0.013 * Math.max(0, Math.cos(az));
      return 0.155 + sideFull + frontSlim;
    },
    top: (az) => {
      const lobeL = 0.024 * Math.exp(-Math.pow(angleDiff(az, -0.76) / 0.56, 2));
      const lobeR = 0.027 * Math.exp(-Math.pow(angleDiff(az, 0.62) / 0.64, 2));
      const backLift = 0.014 * sm(Math.abs(az), 1.4, 2.6);
      return 0.145 + lobeL + lobeR + backLift;
    },
    partDip: (az, s) => {
      const d = angleDiff(az, PART_AZ);
      const azMask = Math.exp(-Math.pow(d / 0.36, 2));
      const sMask = sm(s, 0.01, 0.2) * (1 - sm(s, 0.45, 0.88));
      return 0.024 * azMask * sMask;
    },
    end: bobEnd,
    flare: (az, below) => {
      const sideBackMask = sm(Math.abs(az), 0.52, 1.15);
      // Soft plush cheek curve that tucks smoothly & continuously INWARD around the jaw
      const puff = 0.12 * Math.sin(Math.min(below / 0.94, 1) * Math.PI);
      const inwardCurl = -0.21 * Math.pow(Math.max(0, (below - 0.34) / 0.74), 1.42);
      return sideBackMask * (puff + inwardCurl);
    },
    dropPerS: 0.121,
    hemRoll: 0.015,
    cols: 112,
    rows: 22,
  });
  part(hairGroup, shell.geometry, mat.hair, { outline: 0.0028 }).name = 'hairShell';

  const innerShadow = hairShell({
    radius: () => 0.13,
    top: () => 0.124,
    end: (az) => 0.52 + sm(Math.abs(az), 0.68, 1.05) * 1.48,
    flare: (_az, below) =>
      0.05 * Math.sin(Math.min(below, 1) * Math.PI) - 0.19 * Math.pow(Math.max(0, below - 0.3), 1.4),
    dropPerS: 0.112,
    hemRoll: 0,
    cols: 64,
    rows: 12,
  });
  part(hairGroup, innerShadow.geometry, mat.hairDarkDeep, { outline: false }).name = 'hairInnerShadow';

  // ─── Signature Dark Crane-Feather Under-Curls (layered & clearly visible on BOTH sides!) ───
  {
    const featherGeos: THREE.BufferGeometry[] = [];
    const centerRef = new THREE.Vector3(0, -0.055, 0.0);

    for (const side of [-1, 1] as const) {
      // Viewer-right (+1) feathers sit slightly further forward & lower so they peek symmetrically under the sweeping bang!
      const zBias = side > 0 ? 0.011 : 0.002;
      const yBias = side > 0 ? -0.004 : 0.0;
      const tiers = [
        { y0: -0.024, y1: -0.048, rOut: 0.146, rIn: 0.108, zF: 0.046 + zBias, w: 0.016, t: 0.008 },
        { y0: -0.045, y1: -0.070, rOut: 0.149, rIn: 0.098, zF: 0.044 + zBias, w: 0.018, t: 0.009 },
        { y0: -0.066, y1: -0.092, rOut: 0.146, rIn: 0.086, zF: 0.040 + zBias, w: 0.020, t: 0.009 },
        { y0: -0.086, y1: -0.112, rOut: 0.138, rIn: 0.074, zF: 0.032 + zBias, w: 0.020, t: 0.009 },
        { y0: -0.104, y1: -0.128, rOut: 0.126, rIn: 0.064, zF: 0.024 + zBias, w: 0.018, t: 0.008 },
      ];

      tiers.forEach((tier, idx) => {
        for (const sub of [0, 1]) {
          const zShift = sub === 0 ? 0.012 : -0.022;
          const yShift = (sub === 0 ? 0 : -0.006) + yBias;
          const pts = [
            new THREE.Vector3(side * (tier.rOut - 0.01), tier.y0 + 0.02 + yShift, tier.zF - 0.042 + zShift),
            new THREE.Vector3(side * tier.rOut, tier.y0 + yShift, tier.zF - 0.008 + zShift),
            new THREE.Vector3(
              side * ((tier.rOut + tier.rIn) * 0.52),
              (tier.y0 + tier.y1) * 0.52 + yShift,
              tier.zF + 0.018 + zShift,
            ),
            new THREE.Vector3(side * tier.rIn, tier.y1 + yShift, tier.zF + 0.01 + zShift),
          ];
          featherGeos.push(
            sculptedLock(pts, {
              width: tier.w * (sub === 0 ? 1 : 0.9),
              thickness: tier.t,
              center: centerRef,
              samples: 10,
              ring: 6,
              dome: 0.22,
              roll: (t) => side * (0.28 + 0.35 * t + idx * 0.04),
              widthProfile: (t) => {
                const root = 0.65 + 0.35 * sm(t, 0, 0.24);
                const tip = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.36) / 0.64), 0.72);
                return root * tip + 0.018;
              },
            }),
          );
        }
      });
    }

    part(hairGroup, mergeGeos(featherGeos), mat.hairDark, { outline: 0.0017 }).name = 'hairFeathers';
  }

  // ─── Lush Sculpted Curtain Bangs & Framing Locks ───
  const hairOrigin = new THREE.Vector3(0, 0.01, 0);
  const pt = (az: number, s: number, lift = 0.004) => shell.point(az, s, lift);

  const addLock = (
    name: string,
    pts: THREE.Vector3[],
    width: number,
    thickness: number,
    outline = 0.002,
    extra: Partial<Parameters<typeof sculptedLock>[1]> = {},
  ) => {
    const geo = sculptedLock(pts, { width, thickness, center: hairOrigin, samples: 16, ring: 8, ...extra });
    const mesh = part(hairGroup, geo, mat.hairLock, { outline });
    mesh.name = name;
    return mesh;
  };

  addLock(
    'bangMain',
    [
      pt(-0.19, 0.14, 0.003),
      pt(-0.06, 0.56, 0.011),
      pt(0.14, 1.06, 0.015),
      pt(0.38, 1.54, 0.014),
      pt(0.54, 1.9, 0.005),
      pt(0.6, 2.08, -0.004),
    ],
    0.052,
    0.014,
    0.0022,
    {
      dome: 0.3,
      roll: (t) => -0.15 * t,
      widthProfile: (t) => {
        const swell = 0.54 + 0.46 * sm(t, 0, 0.25);
        const taper = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.38) / 0.62), 0.78);
        return swell * taper + 0.012;
      },
    },
  );

  addLock(
    'bangInner',
    [
      pt(-0.21, 0.18, 0.003),
      pt(-0.1, 0.62, 0.012),
      pt(0.06, 1.12, 0.014),
      pt(0.24, 1.56, 0.01),
      pt(0.42, 1.94, -0.001),
    ],
    0.026,
    0.01,
    0.0019,
    {
      dome: 0.26,
      widthProfile: (t) => {
        const swell = 0.56 + 0.44 * sm(t, 0, 0.24);
        const taper = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.34) / 0.66), 0.84);
        return swell * taper + 0.01;
      },
    },
  );

  addLock(
    'bangCurtainMid',
    [
      pt(-0.04, 0.16, 0.002),
      pt(0.28, 0.64, 0.01),
      pt(0.58, 1.14, 0.011),
      pt(0.8, 1.56, 0.009),
      pt(0.90, 1.94, -0.001),
    ],
    0.042,
    0.012,
    0.0019,
    { dome: 0.24 },
  );

  addLock(
    'bangCurtainOuter',
    [
      pt(0.26, 0.18, 0.002),
      pt(0.68, 0.7, 0.008),
      pt(0.94, 1.24, 0.008),
      pt(1.06, 1.72, 0.005),
      pt(1.06, 2.02, -0.002),
    ],
    0.036,
    0.01,
    0.0017,
  );

  addLock(
    'bangFrameRight',
    [
      pt(-0.22, 0.16, 0.002),
      pt(-0.54, 0.52, 0.008),
      pt(-0.8, 1.02, 0.01),
      pt(-0.96, 1.54, 0.007),
      pt(-0.94, 2.02, -0.003),
    ],
    0.035,
    0.011,
    0.002,
    { dome: 0.25 },
  );

  addLock(
    'hairFlipL',
    [
      pt(0.96, 0.5, 0.0),
      pt(1.22, 0.64, 0.006),
      pt(1.44, 0.7, 0.018),
      pt(1.64, 0.65, 0.038),
    ],
    0.022,
    0.008,
    0.002,
    {
      widthProfile: (t) => (0.85 - 0.15 * t) * Math.pow(1 - t, 0.62) + 0.012,
    },
  );

  {
    const volumeGeos: THREE.BufferGeometry[] = [];
    const backAzimuths = [-2.55, -1.98, 1.98, 2.55, 3.14];
    for (const az of backAzimuths) {
      const pts = [0.22, 0.52, 0.84, 1.16, 1.48, 1.76, 2.04].map((s) =>
        pt(az * (s < 0.5 ? 0.94 : 1.0), s, s > 1.8 ? -0.001 : 0.002),
      );
      volumeGeos.push(
        sculptedLock(pts, { width: 0.03, thickness: 0.006, center: hairOrigin, samples: 12, ring: 6, dome: 0.16 }),
      );
    }
    part(hairGroup, mergeGeos(volumeGeos), mat.hairLock, { outline: 0.0014 }).name = 'hairGrooves';
  }

  // ───────────── Flowing S-Curve Braided Ponytail + Red Bead + Crane Feathers + Lush Hair Tail ─────────────
  const bodyColliders: Collider[] = [
    { node: head, offset: HEAD_C.clone(), radius: 0.122 },
    { node: neck, offset: new THREE.Vector3(0, 0.02, -0.01), radius: 0.048 },
    { node: chest, offset: new THREE.Vector3(0, 0.02, 0), radius: 0.105 },
    { node: spine, offset: new THREE.Vector3(0, 0.04, 0), radius: 0.095 },
    { node: hips, offset: new THREE.Vector3(0, -0.08, 0), radius: 0.19 },
    { node: hips, offset: new THREE.Vector3(0, -0.3, 0), radius: 0.29 },
  ];
  {
    const SEG = 0.068;
    const COUNT = 10;
    const params: SpringParams = { stiffness: 0.95, drag: 0.34, gravity: 0.05, hitRadius: 0.024 };
    const colliders: Collider[] = [
      ...bodyColliders,
      { node: bones.upperArmL, offset: new THREE.Vector3(0, -0.12, 0), radius: 0.064 },
    ];
    const chain: THREE.Bone[] = [];
    let parent: THREE.Object3D = head;
    // Graceful flowing S-wave matching refs/fullbody.png: sweeps smoothly behind left shoulder,
    // arcs gently outward past waist, then drapes downward with natural weight!
    const restCurves: [number, number, number][] = [
      [0.28, 0.05, 0.44],
      [-0.02, 0.02, 0.15],
      [-0.03, 0.02, 0.15],
      [-0.03, 0.01, 0.13],
      [-0.02, 0.01, 0.08],
      [-0.02, 0.0, -0.05],
      [-0.01, -0.01, -0.12],
      [0.0, -0.01, -0.16],
      [0.01, 0.0, -0.15],
      [0.02, 0.0, -0.10],
    ];
    for (let i = 0; i < COUNT; i++) {
      const b =
        i === 0 ? springBone('braid0', head, 0.012, 0.028, -0.108) : springBone(`braid${i}`, parent, 0, -SEG, 0);
      b.rotation.set(...restCurves[i]);
      chain.push(b);
      parent = b;
    }
    for (const b of chain) springs.add(b, new THREE.Vector3(0, -SEG, 0), params, colliders);

    const tube = chainTube({
      boneCount: COUNT,
      segment: SEG,
      length: SEG * COUNT,
      // Lush slightly wider flowing braid tapering gracefully toward the red bead tie
      width: (t) => 0.042 * (1 - 0.44 * t) * (1 + 0.08 * Math.sin(t * Math.PI)),
      thickness: 0.72,
      plait: true,
      ring: 12,
      perSegment: 4,
    });
    skinned(chain[0], tube, mat.hair, chain, { outline: 0.0026 }).name = 'braid';
    // Soft hidden root volume connecting ponytail cleanly under the back of the bob
    part(head, sphere(0.036, 14, 10), mat.hair, { p: [0.008, 0.035, -0.102], outline: false });

    // Ornate ponytail end: dark cord tie, glossy crimson bead, layered crane feathers, & flowing curved hair plume!
    const end = new THREE.Group();
    end.position.set(0, -SEG, 0);
    chain[COUNT - 1].add(end);

    part(end, new THREE.TorusGeometry(0.017, 0.0055, 8, 16), mat.black, { r: [Math.PI / 2, 0, 0], outline: false });
    part(end, sphere(0.022, 18, 14), mat.bead, { p: [0.012, -0.010, 0.016], outline: 0.0024 });
    // Tiny antique gold accent ring framing the crimson bead
    part(end, new THREE.TorusGeometry(0.014, 0.0025, 6, 14), mat.gold, {
      p: [0.004, -0.004, 0.008],
      r: [Math.PI / 2, 0.3, 0],
      outline: false,
    });

    // Lush curved brush-shaped silver tail below the red bead (matches refs/fullbody.png!)
    const tailCenter = new THREE.Vector3(0, -0.06, -0.08);
    const tailGeos: THREE.BufferGeometry[] = [
      sculptedLock(
        [
          new THREE.Vector3(0, -0.006, 0),
          new THREE.Vector3(0.012, -0.056, 0.008),
          new THREE.Vector3(0.008, -0.118, 0.010),
          new THREE.Vector3(-0.016, -0.172, 0.004),
          new THREE.Vector3(-0.044, -0.212, -0.002),
        ],
        {
          width: 0.038,
          thickness: 0.020,
          center: tailCenter,
          samples: 16,
          ring: 8,
          dome: 0.28,
          widthProfile: (t) => (0.42 + 0.72 * Math.sin(Math.min(t * 1.15, 1) * Math.PI)) * (1 - 0.88 * Math.pow(t, 1.5)) + 0.015,
        },
      ),
      // Delicate secondary flowing side wisp curling off the tail
      sculptedLock(
        [
          new THREE.Vector3(0.006, -0.012, 0.004),
          new THREE.Vector3(0.028, -0.064, 0.012),
          new THREE.Vector3(0.036, -0.118, 0.010),
          new THREE.Vector3(0.020, -0.162, 0.004),
        ],
        {
          width: 0.017,
          thickness: 0.009,
          center: tailCenter,
          samples: 12,
          ring: 6,
          widthProfile: (t) => (0.5 + 0.5 * Math.sin(t * Math.PI)) * (1 - 0.9 * t) + 0.01,
        },
      ),
    ];
    part(end, mergeGeos(tailGeos), mat.hairLock, { outline: 0.0022 }).name = 'braidTail';

    // 3 curved dark crane feathers fanning delicately down-left from the red bead tie!
    const plumeGeos: THREE.BufferGeometry[] = [
      sculptedLock(
        [
          new THREE.Vector3(-0.006, -0.008, 0.006),
          new THREE.Vector3(-0.036, -0.046, 0.012),
          new THREE.Vector3(-0.068, -0.092, 0.010),
        ],
        { width: 0.013, thickness: 0.004, center: tailCenter, samples: 10, ring: 6 },
      ),
      sculptedLock(
        [
          new THREE.Vector3(-0.008, -0.012, 0.004),
          new THREE.Vector3(-0.048, -0.034, 0.010),
          new THREE.Vector3(-0.086, -0.064, 0.008),
        ],
        { width: 0.011, thickness: 0.0035, center: tailCenter, samples: 10, ring: 6 },
      ),
      sculptedLock(
        [
          new THREE.Vector3(-0.004, -0.014, 0.002),
          new THREE.Vector3(-0.024, -0.056, 0.008),
          new THREE.Vector3(-0.044, -0.106, 0.006),
        ],
        { width: 0.010, thickness: 0.0035, center: tailCenter, samples: 10, ring: 6 },
      ),
    ];
    part(end, mergeGeos(plumeGeos), mat.hairDark, { outline: 0.0014 }).name = 'braidFeathers';
  }

  // ───────────── Torso: Neck, High Collar, Sculpted Blouse, Layered Gothic Bow, & Victorian Corset ─────────────
  part(neck, new THREE.CylinderGeometry(0.025, 0.030, 0.115, 18), mat.skin, {
    p: [0, 0.028, -0.014],
    outline: 0.0026,
  });
  part(neck, new THREE.CylinderGeometry(0.026, 0.0266, 0.028, 18), mat.skinShadow, {
    p: [0, 0.048, -0.012],
    outline: false,
  });

  // Tailored grey stand-up collar with subtle charcoal trim rings (refs/comic.png)
  part(neck, new THREE.CylinderGeometry(0.038, 0.046, 0.056, 24, 1, true), mat.collar, {
    p: [0, 0.002, -0.004],
    outline: 0.0026,
  });
  part(neck, new THREE.TorusGeometry(0.0385, 0.0028, 6, 24), mat.black, {
    p: [0, 0.028, -0.004],
    r: [Math.PI / 2, 0, 0],
    outline: false,
  });
  part(neck, new THREE.TorusGeometry(0.046, 0.0032, 6, 24), mat.black, {
    p: [0, -0.024, -0.004],
    r: [Math.PI / 2, 0, 0],
    outline: false,
  });

  // Continuous sculpted anime blouse torso (no floating chest spheres or harsh outline rings!)
  part(chest, sculptedBlouse(40, 24), mat.blouse, { outline: 0.0028 }).name = 'blouse';

  // Crisp front button placket strip (ends cleanly above the high-waisted corset!)
  part(chest, new THREE.BoxGeometry(0.015, 0.125, 0.005), mat.underskirt, {
    p: [0, 0.045, 0.089],
    r: [-0.05, 0, 0],
    outline: false,
  });
  for (const [y, z] of [
    [0.068, 0.088],
    [0.022, 0.095],
    [-0.028, 0.089],
  ] as const) {
    part(chest, sphere(0.0052, 10, 8), mat.gold, { p: [0, y, z], outline: 0.0012 });
  }

  // Sculpted Layered Victorian Gothic Collar Bow (folded ribbon loops + double-tier tails + center jabot)
  {
    const bow = new THREE.Group();
    bow.position.set(0, 0.132, 0.084);
    chest.add(bow);

    for (const side of [1, -1] as const) {
      // Main upper folded dark ribbon loop
      part(
        bow,
        ribbonLoop({ length: 0.064, width: 0.024, height: 0.025, side, tiltY: 0.006 }),
        mat.black,
        { p: [0, 0.004, 0.004], outline: 0.0022 },
      );
      // Secondary slightly lower slate-trimmed layered loop (refs/comic.png multi-layered bow!)
      part(
        bow,
        ribbonLoop({ length: 0.056, width: 0.018, height: 0.019, side, tiltY: -0.014 }),
        mat.bowInset,
        { p: [0, -0.006, 0.0], outline: 0.0018 },
      );

      // Spring-driven wide graceful diagonal ribbon tails (clean tailored cut, refs/comic.png!)
      const tail = springBone(`bowTail${side > 0 ? 'L' : 'R'}`, bow, side * 0.006, -0.006, -0.003);
      const ribbonTail: [number, number][] = [
        [0, 0],
        [0.032, 0.002],
        [0.062, -0.086],
        [0.016, -0.062],
      ];
      part(tail, plate(ribbonTail.map(([x, y]) => [x * side, y]), 0.005), mat.bowInset, { outline: 0.0024 });
      springs.add(
        tail,
        new THREE.Vector3(side * 0.034, -0.074, 0.022),
        { stiffness: 2.0, drag: 0.45, gravity: 0.25, hitRadius: 0.01 },
        [{ node: chest, offset: new THREE.Vector3(0, 0.02, 0.01), radius: 0.092 }],
      );
    }

    // Clean pleated center jabot & pinched velvet bow knot
    part(
      bow,
      plate(
        [
          [-0.015, 0],
          [0.015, 0],
          [0.022, -0.048],
          [0, -0.062],
          [-0.022, -0.048],
        ],
        0.006,
      ),
      mat.black,
      { p: [0, -0.002, 0.005], outline: 0.0024 },
    );
    part(bow, new THREE.CylinderGeometry(0.013, 0.014, 0.024, 14), mat.black, {
      p: [0, 0.002, 0.012],
      s: [1.1, 1.0, 0.85],
      outline: 0.0022,
    });
  }

  // Fitted High-Waisted Victorian Corset (cleanly wraps blouse tuck with zero bleed-through!)
  part(
    spine,
    lathe(
      [
        [0.104, 0.122],
        [0.099, 0.075],
        [0.093, 0.012],
        [0.095, -0.025],
        [0.099, -0.044],
      ],
      36,
      0.78,
    ),
    mat.corset,
    { outline: 0.0028 },
  ).name = 'corset';
  // Crisp top & bottom corset trim piping
  part(spine, new THREE.TorusGeometry(0.104, 0.0034, 6, 36), mat.black, {
    p: [0, 0.121, 0],
    r: [Math.PI / 2, 0, 0],
    s: [1, 0.78, 1],
    outline: false,
  });
  part(spine, new THREE.TorusGeometry(0.099, 0.0036, 6, 36), mat.black, {
    p: [0, -0.042, 0],
    r: [Math.PI / 2, 0, 0],
    s: [1, 0.78, 1],
    outline: false,
  });
  // Ornate front corset gold buttons with subtle dark rim bezels
  for (const [y, z] of [
    [0.088, 0.080],
    [0.040, 0.075],
    [-0.008, 0.076],
  ] as const) {
    part(spine, new THREE.CylinderGeometry(0.0115, 0.0115, 0.004, 14), mat.black, {
      p: [0, y, z - 0.001],
      r: [Math.PI / 2, 0, 0],
      outline: false,
    });
    part(spine, sphere(0.0088, 12, 8), mat.gold, {
      p: [0, y, z + 0.0015],
      s: [1, 1, 0.65],
      outline: 0.0015,
    });
  }

  // Pelvis base volume
  part(
    hips,
    lathe(
      [
        [0.02, -0.13],
        [0.088, -0.1],
        [0.098, -0.02],
        [0.092, 0.07],
      ],
      28,
      0.79,
    ),
    mat.tights,
    { outline: false },
  );

  // ───────────── Draped 3-Layer Gothic Handkerchief Skirt (matching refs/fullbody.png!) ─────────────
  {
    const legColliders: Collider[] = [];
    for (const S of ['L', 'R']) {
      legColliders.push(
        { node: bones[`thigh${S}`], offset: new THREE.Vector3(0, -0.2, 0), radius: 0.068 },
        { node: bones[`shin${S}`], offset: new THREE.Vector3(0, -0.05, 0), radius: 0.058 },
        { node: bones[`shin${S}`], offset: new THREE.Vector3(0, -0.24, 0), radius: 0.054 },
      );
    }
    const WAIST_Y = 0.058;
    const TOP_R = 0.094;
    const LENGTH = 0.855;
    const Z_SCALE = 0.84;
    const BONES = 12;
    // Graceful S-bell Gothic A-line silhouette matching refs/fullbody.png!
    const radiusAt = (depth: number, t = depth / LENGTH) => {
      const k = Math.max(0, depth / LENGTH);
      return TOP_R + 0.305 * Math.pow(k, 0.80) + 0.018 * Math.sin(Math.min(t, 1) * Math.PI);
    };

    const ring: THREE.Bone[] = [];
    for (let i = 0; i < BONES; i++) {
      const az = (i / BONES) * Math.PI * 2;
      const b = springBone(`skirt${i}`, hips, Math.sin(az) * TOP_R, WAIST_Y, Math.cos(az) * TOP_R * Z_SCALE);
      const out = radiusAt(LENGTH, 1) - TOP_R;
      springs.add(
        b,
        new THREE.Vector3(Math.sin(az) * out, -LENGTH, Math.cos(az) * out * Z_SCALE),
        { stiffness: 3.1, drag: 0.36, gravity: 0.3, hitRadius: 0.028 },
        legColliders,
      );
      ring.push(b);
    }

    const longerAtBack = (az: number) => (1 - Math.cos(az)) / 2;
    // Subtle front-center arch opening (lifts outer layers slightly in front to showcase inner tiers, like refs/fullbody.png!)
    const frontArch = (az: number) => Math.pow(Math.max(0, Math.cos(az)), 2.2);

    // 1. Luminous pleated white-silver underskirt with 28 crisp soft pleats & billowing hem
    {
      const geo = skirtLayer({
        radiusAt: (d, t) => radiusAt(d, t),
        length: (az) => LENGTH - 0.02 + 0.035 * longerAtBack(az) + 0.014 * Math.sin(az * 7),
        boneCount: BONES,
        pleats: 28,
        pleatDepth: 0.014,
        hemFlare: 0.022,
        zScale: Z_SCALE,
        cols: 144,
        rows: 14,
      });
      skinned(hips, geo, mat.underskirt, ring, { p: [0, WAIST_Y, 0], outline: 0.0024 }).name = 'underskirt';
    }

    // 2. Mid charcoal draped handkerchief petals (clean broad crane-wing points, safely clear of underskirt!)
    {
      const geo = skirtLayer({
        radiusAt: (d, t) => radiusAt(d, t) + THREE.MathUtils.lerp(0.006, 0.024, sm(t, 0, 0.28)),
        length: (az) =>
          0.42 +
          0.175 * petalWave(az, 5, 0.0, 1.25) +
          0.10 * longerAtBack(az),
        boneCount: BONES,
        drapeFolds: 8,
        drapeDepth: 0.007,
        hemFlare: 0.016,
        zScale: Z_SCALE,
        cols: 132,
        rows: 14,
      });
      skinned(hips, geo, mat.skirtDeep, ring, { p: [0, WAIST_Y, 0], outline: 0.0026 }).name = 'skirtInner';
    }

    // 3. Outer deep-slate-green draped over-skirt (graceful swooping asymmetric points framing front center!)
    {
      const geo = skirtLayer({
        radiusAt: (d, t) => radiusAt(d, t) + THREE.MathUtils.lerp(0.012, 0.048, sm(t, 0, 0.28)),
        length: (az) =>
          0.27 +
          0.215 * petalWave(az, 4, 0.5, 1.2) +
          0.11 * longerAtBack(az) -
          0.035 * frontArch(az),
        boneCount: BONES,
        drapeFolds: 8,
        drapeDepth: 0.008,
        hemFlare: 0.018,
        zScale: Z_SCALE,
        cols: 132,
        rows: 14,
      });
      skinned(hips, geo, mat.skirt, ring, { p: [0, WAIST_Y, 0], outline: 0.0028 }).name = 'skirtOuter';
    }
  }

  // ───────────── Arms: Graceful Bishop Sleeves, Layered Bell Lace Cuffs, & Refined Hands ─────────────
  const scallopedRuffle = (r0: number, r1: number, y0: number, y1: number, waves: number, amp = 0.13) => {
    const g = lathe(
      [
        [r0, y0],
        [THREE.MathUtils.lerp(r0, r1, 0.45), THREE.MathUtils.lerp(y0, y1, 0.48)],
        [THREE.MathUtils.lerp(r0, r1, 0.82), THREE.MathUtils.lerp(y0, y1, 0.80)],
        [r1, y1],
      ],
      48,
    );
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const y = p.getY(i);
      const k = Math.pow(Math.max(0, (y0 - y) / (y0 - y1)), 1.2);
      const a = Math.atan2(z, x);
      const f = 1 + amp * k * Math.sin(a * waves);
      p.setXYZ(i, x * f, y + 0.007 * k * Math.cos(a * waves), z * f);
    }
    g.computeVertexNormals();
    return g;
  };

  for (const S of ['L', 'R']) {
    const upper = bones[`upperArm${S}`];
    const fore = bones[`forearm${S}`];
    const hand = bones[`hand${S}`];
    const inward = S === 'L' ? -1 : 1;
    // Slightly tailored cuff on left arm so it frames the book cleanly without clipping through the cover!
    const cuffScale = S === 'L' ? 0.86 : 1.0;

    // Softly gathered shoulder puff & slender upper bishop sleeve
    part(upper, sphere(0.041, 20, 14), mat.blouse, { p: [0, -0.006, 0], s: [0.95, 1.05, 0.92], outline: 0.0024 });
    part(
      upper,
      lathe(
        [
          [0.034, 0.012],
          [0.046, -0.045],
          [0.052, -0.125],
          [0.046, -0.215],
          [0.035, -0.272],
        ],
        28,
      ),
      mat.blouse,
      { outline: 0.0025 },
    );
    // Delicate gathered shoulder ruffle cap (clean, no outline spikes)
    part(upper, scallopedRuffle(0.044, 0.056, -0.048, -0.076, 12, 0.09), mat.underskirt, { outline: 0.0014 });

    // Billowing lower bishop sleeve cinching neatly at the wrist
    part(fore, sphere(0.035, 18, 12), mat.blouse, { outline: 0.0022 });
    part(
      fore,
      lathe(
        [
          [0.035, 0.0],
          [0.051, -0.068],
          [0.056, -0.122],
          [0.044, -0.162],
          [0.031, -0.184],
        ],
        28,
      ),
      mat.blouse,
      { outline: 0.0025 },
    );
    // Crisp gathered wrist cinch band
    part(fore, new THREE.TorusGeometry(0.032, 0.0042, 6, 20), mat.underskirt, {
      p: [0, -0.182, 0],
      r: [Math.PI / 2, 0, 0],
      outline: 0.0014,
    });
    // Lush double-tier flowing scalloped bell lace cuffs with crisp manga ink outline (refs/fullbody.png!)
    part(fore, scallopedRuffle(0.033, 0.082 * cuffScale, -0.180, -0.258, 10, 0.15), mat.blouse, { outline: 0.0023 });
    part(fore, scallopedRuffle(0.031, 0.062 * cuffScale, -0.192, -0.250, 11, 0.13), mat.underskirt, { outline: 0.0016 });

    // Slender graceful anime hand + sculpted fingers & thumb
    part(hand, sphere(1, 16, 12), mat.skin, {
      p: [0, -0.046, 0.004],
      s: [0.021, 0.046, 0.013],
      outline: 0.0022,
    });
    // Tapered fingertips silhouette
    part(hand, sphere(1, 12, 10), mat.skin, {
      p: [0, -0.082, 0.008],
      r: [0.22, 0, 0],
      s: [0.016, 0.026, 0.009],
      outline: 0.0018,
    });
    part(hand, new THREE.CapsuleGeometry(0.007, 0.026, 4, 8), mat.skin, {
      p: [inward * 0.016, -0.034, 0.014],
      r: [0.32, 0, -inward * 0.42],
      outline: 0.0018,
    });
  }

  // ───────────── Legs & Sculpted Gothic Buckled Ankle Boots (refs/fullbody.png!) ─────────────
  for (const S of ['L', 'R']) {
    const thigh = bones[`thigh${S}`];
    const shin = bones[`shin${S}`];
    const foot = bones[`foot${S}`];
    const outSign = S === 'L' ? 1 : -1;

    part(
      thigh,
      lathe(
        [
          [0.058, 0.03],
          [0.058, -0.1],
          [0.046, -0.36],
          [0.040, -0.43],
        ],
        20,
      ),
      mat.tights,
    );
    part(
      shin,
      lathe(
        [
          [0.040, 0.01],
          [0.042, -0.1],
          [0.033, -0.25],
        ],
        20,
      ),
      mat.tights,
    );

    // Sculpted gothic boot folded cuff with violet-indigo interior trim (refs/fullbody.png!)
    part(
      shin,
      lathe(
        [
          [0.052, -0.228],
          [0.056, -0.244],
          [0.046, -0.278],
          [0.040, -0.305],
        ],
        24,
      ),
      mat.boots,
      { outline: 0.0025 },
    );
    // Vibrant violet-indigo inner collar rim & cuff accent piping
    part(shin, new THREE.TorusGeometry(0.051, 0.0055, 8, 24), mat.bootTrim, {
      p: [0, -0.229, 0],
      r: [Math.PI / 2, 0, 0],
      outline: false,
    });
    // Slim fitted glossy leather ankle shaft
    part(
      shin,
      lathe(
        [
          [0.041, -0.295],
          [0.040, -0.368],
          [0.038, -0.425],
        ],
        24,
      ),
      mat.boots,
      { outline: 0.0025 },
    );
    // Dual slim leather ankle straps with silver-steel buckles on outer side
    for (const sy of [-0.318, -0.365]) {
      part(shin, new THREE.TorusGeometry(0.0425, 0.0045, 6, 22), mat.black, {
        p: [0, sy, 0],
        r: [Math.PI / 2, 0, 0],
        outline: false,
      });
      part(shin, new THREE.BoxGeometry(0.007, 0.015, 0.018), mat.steel, {
        p: [outSign * 0.042, sy, 0.012],
        outline: 0.0014,
      });
    }

    // Sleek sculpted almond-toe vamp + proper arched sole & subtle gothic block heel (NO purple Lego brick!)
    part(foot, sphere(1, 22, 14), mat.boots, {
      p: [0, -0.028, 0.044],
      r: [0.06, 0, 0],
      s: [0.040, 0.038, 0.094],
      outline: 0.0025,
    });
    // Front forefoot platform sole
    part(foot, new THREE.CylinderGeometry(0.038, 0.040, 0.016, 18), mat.black, {
      p: [0, -0.066, 0.072],
      s: [1.0, 1.0, 1.55],
      outline: 0.002,
    });
    // Sculpted gothic block heel under the ankle
    part(foot, new THREE.CylinderGeometry(0.030, 0.026, 0.036, 16), mat.black, {
      p: [0, -0.057, -0.014],
      s: [1.05, 1.0, 1.15],
      outline: 0.002,
    });
    // Subtle violet-indigo sole welt accent line (delicate nod to refs/fullbody.png!)
    part(foot, new THREE.TorusGeometry(0.039, 0.0032, 6, 22), mat.bootTrim, {
      p: [0, -0.058, 0.046],
      r: [Math.PI / 2, 0, 0],
      s: [1.0, 2.25, 1.0],
      outline: false,
    });
  }

  // ───────────── Ornate Leather-Bound Book in Her Left Hand (zero cuff clipping!) ─────────────
  const bookBone = bone('book', bones.handL, 0.014, -0.062, 0.040);
  const BW = 0.16;
  const BH = 0.23;
  const half = (side: number) => {
    const g = new THREE.Group();
    part(g, new THREE.BoxGeometry(BW, BH, 0.006), mat.bookCover, { p: [BW / 2, 0, side * 0.02], outline: 0.0024 });
    // Subtle antique gold embossed border frame on front & back cover
    part(g, new THREE.BoxGeometry(BW - 0.024, BH - 0.028, 0.002), mat.gold, {
      p: [BW / 2 + 0.004, 0, side * 0.0235],
      outline: false,
    });
    part(g, new THREE.BoxGeometry(BW - 0.034, BH - 0.038, 0.003), mat.bookCover, {
      p: [BW / 2 + 0.004, 0, side * 0.0236],
      outline: false,
    });
    part(g, new THREE.BoxGeometry(BW - 0.01, BH - 0.012, 0.017), mat.pages, {
      p: [BW / 2, 0, side * 0.0085],
      outline: false,
    });
    return g;
  };
  const book = new THREE.Group();
  book.position.set(0, BH * 0.3, 0);
  bookBone.add(book);
  const front = half(1);
  const back = half(-1);
  book.add(front, back);
  part(book, new THREE.CylinderGeometry(0.023, 0.023, BH, 14, 1, false, Math.PI, Math.PI), mat.bookSpine, {
    outline: 0.0024,
  });
  for (const y of [-0.074, -0.026, 0.026, 0.074]) {
    part(book, new THREE.TorusGeometry(0.0238, 0.0024, 5, 14, Math.PI), mat.gold, {
      p: [0, y, 0],
      r: [Math.PI / 2, 0, Math.PI / 2],
      outline: false,
    });
  }

  // Bind skinned meshes and outline hulls
  root.updateMatrixWorld(true);
  for (const { mesh, bones: chain } of skins) {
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
