import * as THREE from 'three';

/** Lathe around +Y from [radius, y] pairs. zScale flattens front/back depth. */
export function lathe(profile: [number, number][], segments = 32, zScale = 1) {
  // LatheGeometry faces outward only when the profile runs bottom to top.
  const ordered = profile[0][1] > profile[profile.length - 1][1] ? [...profile].reverse() : profile;
  const g = new THREE.LatheGeometry(ordered.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  if (zScale !== 1) g.scale(1, 1, zScale);
  g.computeVertexNormals();
  return g;
}

/**
 * Tapered volumetric hair lock (img2threejs "custom tapered ribbon-loft").
 * The lock follows a Catmull-Rom centreline. Width lies along the scalp,
 * thickness points away from `center`, so locks hug the head without gaps.
 */
export function hairLock(
  points: THREE.Vector3[],
  width: number,
  thickness: number,
  center = new THREE.Vector3(),
  samples = 14,
) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const ring = 6; // lens-shaped cross section
  const pos: number[] = [];
  const idx: number[] = [];
  const widthAt = (t: number) => (t < 0.35 ? 1 - 0.15 * (t / 0.35) : 0.85 * Math.pow(1 - (t - 0.35) / 0.65, 0.9)) + 0.02;
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    curve.getTangentAt(t, T);
    N.copy(p).sub(center).normalize();
    B.crossVectors(T, N).normalize();
    N.crossVectors(B, T).normalize();
    const w = width * widthAt(t);
    const d = thickness * widthAt(t);
    for (let k = 0; k < ring; k++) {
      const a = (k / ring) * Math.PI * 2;
      const v = p.clone().addScaledVector(B, Math.cos(a) * w).addScaledVector(N, Math.sin(a) * d);
      pos.push(v.x, v.y, v.z);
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
  // Close both ends with a fan.
  const capStart = pos.length / 3;
  const p0 = curve.getPointAt(0);
  pos.push(p0.x, p0.y, p0.z);
  const capEnd = pos.length / 3;
  const p1 = curve.getPointAt(1);
  pos.push(p1.x, p1.y, p1.z);
  for (let k = 0; k < ring; k++) {
    idx.push(capStart, k, (k + 1) % ring);
    const base = samples * ring;
    idx.push(capEnd, base + ((k + 1) % ring), base + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Triangle wave in 0..1 with period 2π / n: the zigzag of hair tips and skirt hems. */
export const zigzag = (angle: number, n: number, phase = 0) => {
  const x = (((angle * n) / (Math.PI * 2) + phase) % 1 + 1) % 1;
  return 1 - Math.abs(x * 2 - 1);
};

/**
 * Hair shell: the big silver bob as one closed-top surface, so no view shows a gap.
 * `az` runs around the head (0 = front, +π/2 = her left). Along `s` the surface
 * follows an ellipsoid from the crown to its equator (s = 1), then drops straight
 * down. `end(az)` says where the hair stops, which shapes the fringe and the tips.
 */
export function hairShell(opts: {
  radius: (az: number) => number; // horizontal radius at the equator
  top: number; // height of the crown above the equator
  end: (az: number) => number; // s where the hair ends; below 1 = above the equator
  flare: (az: number, below: number) => number; // extra radius as a fraction, `below` = s − 1
  dropPerS: number; // metres of drop per unit of s below the equator
  cols?: number;
  rows?: number;
}) {
  const { radius, top, end, flare, dropPerS, cols = 144, rows = 22 } = opts;
  /** Point on the shell; `lift` moves it away from the surface (for strands that lie on it). */
  const point = (az: number, s: number, lift = 0) => {
    const r = radius(az) + lift;
    let rad: number;
    let y: number;
    if (s <= 1) {
      const th = (s * Math.PI) / 2;
      rad = r * Math.sin(th);
      y = (top + lift) * Math.cos(th);
    } else {
      rad = r * (1 + flare(az, s - 1));
      y = -(s - 1) * dropPerS;
    }
    return new THREE.Vector3(Math.sin(az) * rad, y, Math.cos(az) * rad);
  };
  const pos: number[] = [];
  const idx: number[] = [];
  for (let c = 0; c <= cols; c++) {
    const az = (c / cols) * Math.PI * 2 - Math.PI;
    const sEnd = end(az);
    for (let j = 0; j <= rows; j++) pos.push(...point(az, (sEnd * j) / rows).toArray());
  }
  for (let c = 0; c < cols; c++) {
    for (let j = 0; j < rows; j++) {
      const a = c * (rows + 1) + j;
      const b = a + rows + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // Weld the seam and the crown so the shading has no crease there.
  const geometry = mergeByPosition(g);
  geometry.computeVertexNormals();
  return { geometry, point };
}

/** Merge vertices that share a position (three's mergeVertices also compares normals and uvs). */
function mergeByPosition(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  const map = new Map<string, number>();
  const remap: number[] = [];
  const pos: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = pos.length / 3;
      map.set(key, id);
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    remap.push(id);
  }
  const index = g.index!.array;
  const idx: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [remap[index[i]], remap[index[i + 1]], remap[index[i + 2]]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}

/**
 * One skirt layer as a single cone-like surface, skinned to `boneCount` spring
 * bones placed around the waist. Each vertex blends the two nearest bones, so
 * the cloth stays in one piece when the bones swing.
 * Built around the origin with the waist ring at y = 0.
 */
export function skirtLayer(opts: {
  radiusAt: (depth: number) => number; // radius at `depth` metres below the waist
  length: (az: number) => number;
  boneCount: number;
  pleats?: number; // number of accordion pleats
  pleatDepth?: number;
  zScale?: number;
  cols?: number;
  rows?: number;
}) {
  const { radiusAt, length, boneCount, pleats = 0, pleatDepth = 0, zScale = 1, cols = 168, rows = 10 } = opts;
  const pos: number[] = [];
  const idx: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  for (let c = 0; c <= cols; c++) {
    const az = (c / cols) * Math.PI * 2;
    const L = length(az);
    const f = (az / (Math.PI * 2)) * boneCount;
    const b0 = Math.floor(f) % boneCount;
    const w1 = f - Math.floor(f);
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const fold = pleats ? pleatDepth * (zigzag(az, pleats) - 0.5) * t : 0;
      const rad = radiusAt(L * t) + fold;
      pos.push(Math.sin(az) * rad, -L * t, Math.cos(az) * rad * zScale);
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
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // The seam column exists twice; copy normals across so the seam does not show.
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
 * Tapered tube that hangs along −Y, skinned to a chain of bones `segment` apart.
 * Used for the long ponytail, so it bends smoothly instead of in rigid links.
 */
export function chainTube(opts: {
  boneCount: number;
  segment: number;
  length: number;
  width: (t: number) => number; // half width at t = 0..1
  thickness: number; // depth as a fraction of the width
  ring?: number;
  perSegment?: number;
}) {
  const { boneCount, segment, length, width, thickness, ring = 10, perSegment = 3 } = opts;
  const rows = Math.ceil(length / segment) * perSegment;
  const pos: number[] = [];
  const idx: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const y = -length * t;
    const f = Math.min(-y / segment, boneCount - 1);
    const b0 = Math.min(Math.floor(f), boneCount - 1);
    const frac = f - b0;
    // Blend into the next bone around each joint to round the bend.
    const b1 = Math.min(b0 + 1, boneCount - 1);
    const w1 = frac > 0.6 ? (frac - 0.6) / 0.8 : 0;
    const bPrev = Math.max(b0 - 1, 0);
    const wPrev = frac < 0.4 ? (0.4 - frac) / 0.8 : 0;
    const w = width(t);
    for (let k = 0; k < ring; k++) {
      const a = (k / ring) * Math.PI * 2;
      pos.push(Math.cos(a) * w, y, Math.sin(a) * w * thickness);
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
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
