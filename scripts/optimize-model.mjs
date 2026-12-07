// Makes the web copy of the VRM smaller without changing how she looks or moves.
//
//   node scripts/optimize-model.mjs [model-src/shiori.vrm] [public/models/shiori.vrm]
//
// - Textures: PNG → WebP (EXT_texture_webp). Colour at quality 90 with lossless alpha (alpha-cutout
//   edges stay exact); normal maps near-lossless. The VRM thumbnail (meta.thumbnailImage, which the
//   site does not load) goes to 512 px.
// - Geometry: EXT_meshopt_compression, lossless (no quantization), so skinning, morph targets
//   (expressions) and spring bones get exactly the same numbers.
// The glTF JSON is otherwise copied unchanged: VRMC_vrm (meta and licence, humanoid, expressions,
// look-at), VRMC_springBone and VRMC_materials_mtoon are not touched.
import fs from 'node:fs';
import sharp from 'sharp';
import { MeshoptEncoder } from 'meshoptimizer';

const [src = 'model-src/shiori.vrm', out = 'public/models/shiori.vrm'] = process.argv.slice(2);

// ── Read the GLB ──
const glb = fs.readFileSync(src);
if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error(`${src} is not a GLB file`);
const jsonLength = glb.readUInt32LE(12);
const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
const bin = glb.subarray(28 + jsonLength, 28 + jsonLength + glb.readUInt32LE(20 + jsonLength));
const metaBefore = JSON.stringify(json.extensions.VRMC_vrm.meta);
if (json.extensionsUsed?.some((e) => e === 'EXT_meshopt_compression' || e === 'EXT_texture_webp')) {
  throw new Error(`${src} is already optimized`);
}

const viewBytes = (v) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
/** New bufferView contents, by index. */
const newData = json.bufferViews.map(viewBytes);
const report = [];

// ── Textures ──
const thumbnail = json.extensions.VRMC_vrm.meta.thumbnailImage;
const normalImages = new Set();
for (const m of json.materials) if (m.normalTexture) normalImages.add(json.textures[m.normalTexture.index].source);

const webpImages = new Set();
for (const [i, image] of json.images.entries()) {
  const png = newData[image.bufferView];
  let pipeline = sharp(png);
  const { width } = await pipeline.metadata();
  if (width < 64) continue; // 8×8 fill textures: PNG is smaller.
  let options = { quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true };
  if (normalImages.has(i)) options = { nearLossless: true, quality: 60, effort: 6 };
  if (i === thumbnail) {
    pipeline = pipeline.resize(512, 512);
    options = { quality: 85, effort: 6 };
  }
  const webp = await pipeline.webp(options).toBuffer();
  report.push([image.name, png.length, webp.length]);
  newData[image.bufferView] = webp;
  image.mimeType = 'image/webp';
  webpImages.add(i);
}
for (const texture of json.textures) {
  if (!webpImages.has(texture.source)) continue;
  texture.extensions = { ...texture.extensions, EXT_texture_webp: { source: texture.source } };
  delete texture.source;
}

// ── Geometry ──
await MeshoptEncoder.ready;
const componentBytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const typeCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const triangleIndexViews = new Set();
for (const mesh of json.meshes) {
  for (const p of mesh.primitives) {
    if (p.indices !== undefined && (p.mode ?? 4) === 4) triangleIndexViews.add(json.accessors[p.indices].bufferView);
  }
}
const accessorsByView = new Map();
for (const a of json.accessors) {
  if (a.sparse) throw new Error('sparse accessors are not handled');
  if (a.bufferView !== undefined) accessorsByView.set(a.bufferView, [...(accessorsByView.get(a.bufferView) ?? []), a]);
}

const fallback = json.buffers.length;
json.buffers.push({ byteLength: 0, extensions: { EXT_meshopt_compression: { fallback: true } } });
let fallbackLength = 0;
let geometryBefore = 0;
let geometryAfter = 0;
for (const [i, view] of json.bufferViews.entries()) {
  const users = accessorsByView.get(i);
  if (!users) continue; // images
  // One accessor per view, starting at 0, or the layout is not a plain array of elements.
  if (users.length !== 1 || (users[0].byteOffset ?? 0) !== 0) continue;
  const a = users[0];
  const size = view.byteStride ?? componentBytes[a.componentType] * typeCount[a.type];
  const count = view.byteLength / size;
  let mode = 'ATTRIBUTES';
  if (triangleIndexViews.has(i) && size !== 1 && count % 3 === 0) mode = 'TRIANGLES';
  else if (triangleIndexViews.has(i)) continue;
  if (mode === 'ATTRIBUTES' && (size % 4 !== 0 || size > 256)) continue;
  const raw = newData[i];
  const encoded = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(raw), count, size, mode);
  geometryBefore += raw.length;
  geometryAfter += encoded.length;
  newData[i] = Buffer.from(encoded);
  view.extensions = {
    ...view.extensions,
    EXT_meshopt_compression: { buffer: 0, byteLength: encoded.length, byteStride: size, mode, count },
  };
  // The view itself now points at the empty fallback buffer, in decoded layout.
  view.buffer = fallback;
  view.byteOffset = fallbackLength;
  fallbackLength += Math.ceil(view.byteLength / 4) * 4;
}
json.buffers[fallback].byteLength = fallbackLength;

for (const ext of ['EXT_texture_webp', 'EXT_meshopt_compression']) {
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), ext])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), ext])];
}

// ── Write the GLB ──
const pad4 = (n) => Math.ceil(n / 4) * 4;
const parts = [];
let offset = 0;
for (const [i, view] of json.bufferViews.entries()) {
  const target = view.extensions?.EXT_meshopt_compression ?? view;
  target.byteOffset = offset;
  target.byteLength = newData[i].length;
  parts.push(newData[i], Buffer.alloc(pad4(newData[i].length) - newData[i].length));
  offset = pad4(offset + newData[i].length);
}
json.buffers[0].byteLength = offset;
if (JSON.stringify(json.extensions.VRMC_vrm.meta) !== metaBefore) throw new Error('VRM meta changed');

const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
const jsonChunk = Buffer.concat([jsonBuffer, Buffer.alloc(pad4(jsonBuffer.length) - jsonBuffer.length, 0x20)]);
const binChunk = Buffer.concat(parts);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
const chunkHeader = (length, type) => {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(length, 0);
  b.writeUInt32LE(type, 4);
  return b;
};
fs.writeFileSync(out, Buffer.concat([header, chunkHeader(jsonChunk.length, 0x4e4f534a), jsonChunk, chunkHeader(binChunk.length, 0x004e4942), binChunk]));

const kb = (n) => `${Math.round(n / 1024)} KB`;
for (const [name, a, b] of report) console.log(`texture ${name}: ${kb(a)} → ${kb(b)}`);
console.log(`geometry: ${kb(geometryBefore)} → ${kb(geometryAfter)}`);
console.log(`${src} ${kb(glb.length)} → ${out} ${kb(fs.statSync(out).size)}`);
