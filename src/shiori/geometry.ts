import * as THREE from 'three';

/** Lathe around +Y from [radius, y] pairs. zScale flattens front/back depth. */
export function lathe(profile: [number, number][], segments = 32, zScale = 1) {
  const ordered = profile[0][1] > profile[profile.length - 1][1] ? [...profile].reverse() : profile;
  const g = new THREE.LatheGeometry(ordered.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  if (zScale !== 1) g.scale(1, 1, zScale);
  g.computeVertexNormals();
  return g;
}

/** Merge several BufferGeometries sharing position+normal+uv into one draw call. */
export function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let offset = 0;

  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(0, 0);
    }
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + offset);
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(i + offset);
    }
    offset += pos.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  return out;
}

/**
 * Continuous sculpted anime blouse torso: smooth feminine bust & waist contour
 * built directly into one mesh (no separate chest spheres or harsh outline rings!).
 */
export function sculptedBlouse(segments = 40, rings = 24) {
  // Profile from neck collar base (y=0.168) down to corset waist (y=-0.165)
  const yTop = 0.168;
  const yBot = -0.072;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const v = r / rings; // 0 = top neck, 1 = bottom waist
    const y = THREE.MathUtils.lerp(yTop, yBot, v);

    // Base torso width (X) & depth (Z) smoothly interpolated
    let rx: number;
    let rz: number;
    if (v < 0.14) {
      // Neck to graceful sloped shoulders
      const t = v / 0.14;
      rx = THREE.MathUtils.lerp(0.036, 0.098, Math.pow(t, 0.72));
      rz = THREE.MathUtils.lerp(0.034, 0.068, Math.pow(t, 0.75));
    } else if (v < 0.55) {
      // Upper chest & bust fullness
      const t = (v - 0.14) / 0.41;
      rx = 0.098 + 0.008 * Math.sin(t * Math.PI);
      rz = 0.068 + 0.016 * Math.sin(t * Math.PI);
    } else {
      // Gentle blouse drape tapering neatly into high-waisted corset
      const t = (v - 0.55) / 0.45;
      rx = THREE.MathUtils.lerp(0.098, 0.080, t);
      rz = THREE.MathUtils.lerp(0.072, 0.058, t);
    }

    // Subtle smooth anime bust contour (only on front +Z, around v = 0.36..0.64)
    const bustY = Math.exp(-Math.pow((v - 0.48) / 0.15, 2));
    // Soft blouse gathering folds right above the corset waist (v > 0.7)
    const gather = THREE.MathUtils.smoothstep(v, 0.65, 1.0);

    for (let c = 0; c <= segments; c++) {
      const u = c / segments;
      const a = u * Math.PI * 2;
      const sx = Math.sin(a);
      const cz = Math.cos(a);

      let x = sx * rx;
      let z = cz * rz;

      if (cz > 0) {
        // Gentle double-lobe bust contour integrated smoothly into blouse surface
        const sideLobes = 0.72 + 0.28 * Math.pow(Math.sin(a * 2), 2);
        const bustForward = 0.024 * bustY * Math.pow(cz, 1.45) * sideLobes;
        z += bustForward;
      }

      // Subtle delicate vertical blouse drapery folds near waist
      const fold = 0.0028 * gather * Math.sin(a * 12);
      x += sx * fold;
      z += cz * fold;

      pos.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segments + 1;
  for (let r = 0; r < rings; r++) {
    for (let c = 0; c < segments; c++) {
      const a = r * stride + c;
      const b = a + stride;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Weld seam normals
  const n = g.attributes.normal;
  for (let r = 0; r <= rings; r++) {
    const a = r * stride;
    const b = r * stride + segments;
    const vn = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, vn.x, vn.y, vn.z);
    n.setXYZ(b, vn.x, vn.y, vn.z);
  }
  return g;
}

/**
 * Curved ribbon loop / bow wing sculpted from a bent tapered ribbon strip.
 * Used for the layered Victorian gothic collar bow (refs/comic.png & refs/fullbody.png).
 */
export function ribbonLoop(opts: {
  length: number;
  width: number;
  height: number;
  thickness?: number;
  side: 1 | -1;
  tiltY?: number;
}) {
  const { length, width, height, thickness = 0.0045, side, tiltY = 0 } = opts;
  const segU = 18;
  const segV = 8;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= segU; i++) {
    const t = i / segU; // 0 = center knot, 0.5 = outer loop apex, 1 = back to knot
    const ang = t * Math.PI * 2;
    // Teardrop bow loop curve in X-Z plane
    const loopX = side * length * Math.sin(t * Math.PI);
    const loopZ = thickness * 1.4 + Math.sin(ang) * width * 0.45 * Math.sin(t * Math.PI);
    const loopY = tiltY * Math.sin(t * Math.PI);
    // Ribbon height pinches tight at knot (t=0,1) and flares wide at outer loop (t=0.5)
    const halfH = height * (0.28 + 0.72 * Math.pow(Math.sin(t * Math.PI), 0.75));
    const pinchFold = 0.0035 * Math.sin(t * Math.PI);

    for (let j = 0; j <= segV; j++) {
      const v = j / segV; // 0..1 across ribbon height
      const s = v * 2 - 1; // -1..1
      const y = loopY + s * halfH;
      // Subtle center crease fold along ribbon
      const zCrease = loopZ + Math.cos(s * Math.PI * 0.5) * pinchFold;
      pos.push(loopX, y, zCrease);
      uvs.push(t, v);
    }
  }

  const stride = segV + 1;
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * stride + j;
      const b = a + stride;
      if (side > 0) idx.push(a, a + 1, b, b, a + 1, b + 1);
      else idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * High-resolution sculpted anime hair lock (smooth lens/wedge cross-section).
 */
export function sculptedLock(
  points: THREE.Vector3[],
  opts: {
    width: number;
    thickness: number;
    center?: THREE.Vector3;
    samples?: number;
    ring?: number;
    widthProfile?: (t: number) => number;
    thickProfile?: (t: number) => number;
    roll?: (t: number) => number;
    dome?: number;
  },
) {
  const {
    width,
    thickness,
    center = new THREE.Vector3(),
    samples = 16,
    ring = 8,
    widthProfile = (t: number) => {
      const root = THREE.MathUtils.smoothstep(t, 0, 0.14);
      const mid = 0.68 + 0.32 * root;
      const tip = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.32) / 0.68), 0.78);
      return mid * tip + 0.015;
    },
    thickProfile = (t: number) => {
      const root = 0.55 + 0.45 * THREE.MathUtils.smoothstep(t, 0, 0.18);
      const tip = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.35) / 0.65), 0.85);
      return root * tip + 0.015;
    },
    roll = () => 0,
    dome = 0.25,
  } = opts;

  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const Nrot = new THREE.Vector3();
  const Brot = new THREE.Vector3();

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    curve.getTangentAt(t, T);
    N.copy(p).sub(center);
    if (N.lengthSq() < 1e-6) N.set(0, 0, 1);
    N.normalize();
    B.crossVectors(T, N);
    if (B.lengthSq() < 1e-6) B.set(1, 0, 0);
    B.normalize();
    N.crossVectors(B, T).normalize();

    const angle = roll(t);
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    Brot.copy(B).multiplyScalar(ca).addScaledVector(N, sa);
    Nrot.copy(N).multiplyScalar(ca).addScaledVector(B, -sa);

    const w = width * widthProfile(t);
    const d = thickness * thickProfile(t);

    for (let k = 0; k < ring; k++) {
      const a = (k / ring) * Math.PI * 2;
      const cx = Math.cos(a);
      const sy = Math.sin(a);
      const outFactor = sy >= 0 ? 1 + dome * sy * sy : 0.62;
      const v = p
        .clone()
        .addScaledVector(Brot, cx * w)
        .addScaledVector(Nrot, sy * d * outFactor);
      pos.push(v.x, v.y, v.z);
      uvs.push(k / ring, t);
    }
  }

  for (let i = 0; i < samples; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k;
      const b = i * ring + ((k + 1) % ring);
      const c = a + ring;
      const d = b + ring;
      idx.push(a, c, b, b, c, d);
    }
  }

  const capStart = pos.length / 3;
  const p0 = curve.getPointAt(0);
  pos.push(p0.x, p0.y, p0.z);
  uvs.push(0.5, 0);

  const capEnd = pos.length / 3;
  const p1 = curve.getPointAt(1);
  pos.push(p1.x, p1.y, p1.z);
  uvs.push(0.5, 1);

  for (let k = 0; k < ring; k++) {
    idx.push(capStart, k, (k + 1) % ring);
    const base = samples * ring;
    idx.push(capEnd, base + ((k + 1) % ring), base + k);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function hairLock(
  points: THREE.Vector3[],
  width: number,
  thickness: number,
  center = new THREE.Vector3(),
  samples = 14,
) {
  return sculptedLock(points, { width, thickness, center, samples, ring: 8 });
}

/** Triangle wave in 0..1 with period 2π / n. */
export const zigzag = (angle: number, n: number, phase = 0) => {
  const x = (((angle * n) / (Math.PI * 2) + phase) % 1 + 1) % 1;
  return 1 - Math.abs(x * 2 - 1);
};

/** Smooth rounded-petal wave in 0..1 (softer, more draped than harsh triangle zigzag). */
export const petalWave = (angle: number, n: number, phase = 0, sharpness = 1.45) => {
  const s = 0.5 + 0.5 * Math.cos(angle * n + phase * Math.PI * 2);
  return Math.pow(s, sharpness);
};

/**
 * Plush inward-curling anime bob shell with M/heart crown parting and rolled bottom hem.
 */
export function hairShell(opts: {
  radius: (az: number) => number;
  top: (az: number) => number;
  end: (az: number) => number;
  flare: (az: number, below: number) => number;
  dropPerS: number;
  partDip?: (az: number, s: number) => number;
  hemRoll?: number;
  cols?: number;
  rows?: number;
}) {
  const {
    radius,
    top,
    end,
    flare,
    dropPerS,
    partDip = () => 0,
    hemRoll = 0.015,
    cols = 112,
    rows = 22,
  } = opts;

  const point = (az: number, s: number, lift = 0) => {
    const r = radius(az) + lift;
    const tHeight = top(az) + lift;
    let rad: number;
    let y: number;
    if (s <= 1) {
      const th = (s * Math.PI) / 2;
      rad = r * Math.sin(th);
      y = tHeight * Math.cos(th);
    } else {
      const below = s - 1;
      rad = r * (1 + flare(az, below));
      y = -below * dropPerS;
    }
    const dip = partDip(az, s);
    y -= dip;
    return new THREE.Vector3(Math.sin(az) * rad, y, Math.cos(az) * rad);
  };

  const hemSteps = hemRoll > 0 ? 4 : 0;
  const totalRows = rows + hemSteps;

  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let c = 0; c <= cols; c++) {
    const u = c / cols;
    const az = u * Math.PI * 2 - Math.PI;
    const sEnd = end(az);
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      const p = point(az, sEnd * v);
      pos.push(p.x, p.y, p.z);
      uvs.push(u, v);
    }
    if (hemSteps > 0) {
      const pEnd = point(az, sEnd);
      const pPrev = point(az, Math.max(0.05, sEnd - 0.08));
      const down = pEnd.clone().sub(pPrev).normalize();
      const inward = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az));
      for (let h = 1; h <= hemSteps; h++) {
        const a = (h / hemSteps) * Math.PI;
        const p = pEnd
          .clone()
          .addScaledVector(down, Math.sin(a) * hemRoll * 0.45)
          .addScaledVector(inward, (1 - Math.cos(a)) * hemRoll * 0.65);
        if (h === hemSteps) {
          p.y += hemRoll * 1.1;
          p.addScaledVector(inward, hemRoll * 0.7);
        }
        pos.push(p.x, p.y, p.z);
        uvs.push(u, 1);
      }
    }
  }

  const stride = totalRows + 1;
  for (let c = 0; c < cols; c++) {
    for (let j = 0; j < totalRows; j++) {
      const a = c * stride + j;
      const b = a + stride;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }

  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  raw.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  raw.setIndex(idx);
  const geometry = weldVertices(raw);
  geometry.computeVertexNormals();
  return { geometry, point };
}

function weldVertices(g: THREE.BufferGeometry, eps = 1e-4) {
  const src = g.attributes.position;
  const srcUv = g.attributes.uv;
  const index = g.index!.array;
  const map = new Map<string, number>();
  const pos: number[] = [];
  const uvs: number[] = [];
  const remap = new Uint32Array(src.count);
  for (let i = 0; i < src.count; i++) {
    const [x, y, z] = [src.getX(i), src.getY(i), src.getZ(i)];
    const key = `${Math.round(x / eps)},${Math.round(y / eps)},${Math.round(z / eps)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = pos.length / 3;
      map.set(key, id);
      pos.push(x, y, z);
      if (srcUv) uvs.push(srcUv.getX(i), srcUv.getY(i));
    }
    remap[i] = id;
  }
  const idx: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [remap[index[i]], remap[index[i + 1]], remap[index[i + 2]]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (srcUv) out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}

/**
 * Draped gothic skirt layer with organic cloth folds, smooth harmonic pleats,
 * graceful hem flare, UVs for cel-cloth AO shading, and 12-bone waist skinning.
 */
export function skirtLayer(opts: {
  radiusAt: (depth: number, t: number) => number;
  length: (az: number) => number;
  boneCount: number;
  pleats?: number; // smooth sinusoidal accordion pleats (underskirt)
  pleatDepth?: number;
  drapeFolds?: number; // soft organic cloth drapery waves (over-skirt layers)
  drapeDepth?: number;
  hemFlare?: number; // gentle outward billow near bottom hem
  zScale?: number;
  cols?: number;
  rows?: number;
}) {
  const {
    radiusAt,
    length,
    boneCount,
    pleats = 0,
    pleatDepth = 0,
    drapeFolds = 0,
    drapeDepth = 0,
    hemFlare = 0,
    zScale = 1,
    cols = 144,
    rows = 14,
  } = opts;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];

  for (let c = 0; c <= cols; c++) {
    const u = c / cols;
    const az = u * Math.PI * 2;
    const L = length(az);
    const f = u * boneCount;
    const b0 = Math.floor(f) % boneCount;
    const w1 = f - Math.floor(f);

    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      // Smooth sine-based accordion pleats (no harsh knife-edge zigzag artifacts!)
      const pleatFold = pleats
        ? pleatDepth * (0.5 * Math.sin(az * pleats) + 0.14 * Math.sin(az * pleats * 2 + 0.4)) * Math.pow(t, 0.85)
        : 0;
      // Organic cloth drapery folds flowing gently from waist down to scalloped hem
      const drapeFold = drapeFolds
        ? drapeDepth *
          (0.65 * Math.sin(az * drapeFolds + 0.3) + 0.35 * Math.cos(az * (drapeFolds * 2 - 1) - 0.6)) *
          Math.pow(t, 1.15)
        : 0;
      // Gentle billowing outward lift near bottom hem
      const flare = hemFlare * Math.pow(t, 2.2) * (0.65 + 0.35 * Math.sin(az * Math.max(5, drapeFolds || 7)));

      const rad = radiusAt(L * t, t) + pleatFold + drapeFold + flare;
      // Slight subtle vertical ripple along bottom hem matching the folds
      const yRipple = (pleatFold * 0.18 + drapeFold * 0.25) * t;
      pos.push(Math.sin(az) * rad, -L * t + yRipple, Math.cos(az) * rad * zScale);
      uvs.push(u, t);
      skinIndex.push(b0, (b0 + 1) % boneCount, 0, 0);
      skinWeight.push(1 - w1, w1, 0, 0);
    }
  }

  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const a = c * (rows + 1) + r;
      const b = a + rows + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  g.setIndex(idx);
  g.computeVertexNormals();

  // Seamless normal weld across az=0 / az=2π seam
  const n = g.attributes.normal;
  for (let r = 0; r <= rows; r++) {
    const a = r;
    const b = cols * (rows + 1) + r;
    const v = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

/**
 * Tapered sculpted braided ponytail tube hanging along −Y, skinned to a spring bone chain.
 * Includes diagonal interwoven plait relief along its length so it reads as a lush braid!
 */
export function chainTube(opts: {
  boneCount: number;
  segment: number;
  length: number;
  width: (t: number) => number;
  thickness: number;
  plait?: boolean;
  ring?: number;
  perSegment?: number;
}) {
  const { boneCount, segment, length, width, thickness, plait = true, ring = 12, perSegment = 4 } = opts;
  const rows = Math.ceil(length / segment) * perSegment;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const y = -length * t;
    const f = Math.min(-y / segment, boneCount - 1);
    const b0 = Math.min(Math.floor(f), boneCount - 1);
    const frac = f - b0;
    const b1 = Math.min(b0 + 1, boneCount - 1);
    const w1 = frac > 0.6 ? (frac - 0.6) / 0.8 : 0;
    const bPrev = Math.max(b0 - 1, 0);
    const wPrev = frac < 0.4 ? (0.4 - frac) / 0.8 : 0;
    const baseW = width(t);

    for (let k = 0; k < ring; k++) {
      const a = (k / ring) * Math.PI * 2;
      // Alternating diagonal plait lobes (left & right intertwined braid rhythm)
      const plaitRelief = plait
        ? 1 + 0.14 * Math.sin(t * Math.PI * 16 + Math.cos(a) * 1.55) * (1 - 0.25 * t)
        : 1;
      const w = baseW * plaitRelief;
      pos.push(Math.cos(a) * w, y, Math.sin(a) * w * thickness);
      uvs.push(k / ring, t);
      if (wPrev > 0) {
        skinIndex.push(b0, bPrev, 0, 0);
        skinWeight.push(1 - wPrev, wPrev, 0, 0);
      } else {
        skinIndex.push(b0, b1, 0, 0);
        skinWeight.push(1 - w1, w1, 0, 0);
      }
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < ring; k++) {
      const a = r * ring + k;
      const b = r * ring + ((k + 1) % ring);
      idx.push(a, b, a + ring, b, b + ring, a + ring);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
