// Records what the site's face tracker (src/tracking.ts, MediaPipe on the CPU) reads from
// pictures. The result is the test data of the face rig (tests/fixtures/face/*.json).
//
//   pnpm dev                                                    (in another terminal)
//   node scripts/record-face.mjs <out.json> <repeat> <picture.jpg>...
//
// repeat: how many times each picture goes in. The tracker smooths between frames, so a still
// needs about 15 repeats to settle; the frames of a video clip need 1.
// Output: { shapes: [52 names], frames: [{ name, lips: [gap, width], scores: [52 numbers] }] }
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { chromium } from '@playwright/test';

const [out, repeat, ...files] = process.argv.slice(2);
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
// An empty page of the site, so the import below and the pictures have the site's origin.
await page.route('**/__record', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>record</title>' }));
await page.route('**/__picture/*', (r) => {
  const index = Number(new URL(r.request().url()).pathname.split('/').pop());
  r.fulfill({ contentType: 'image/jpeg', body: readFileSync(files[index]) });
});
await page.goto(`${base}/__record`);
await page.evaluate(async () => {
  const { FaceTracker } = await import('/src/tracking.ts');
  window.tracker = await FaceTracker.create(true);
  window.stamp = 0;
});

let shapes;
const frames = [];
for (const [index, file] of files.entries()) {
  const face = await page.evaluate(
    async ({ index, repeat }) => {
      const picture = new Image();
      picture.src = `/__picture/${index}`;
      await picture.decode();
      let face;
      // One camera frame is 33 ms.
      for (let i = 0; i < repeat; i++) face = window.tracker.detect(picture, (window.stamp += 33));
      return face;
    },
    { index, repeat: Number(repeat) },
  );
  const name = basename(file).replace(/\.\w+$/, '');
  if (!face) {
    console.error(`${name}: no face`);
    continue;
  }
  const round = (x) => Math.round(x * 1000) / 1000;
  shapes ??= Object.keys(face.blendshapes);
  frames.push({ name, lips: [round(face.lips.gap), round(face.lips.width)], scores: shapes.map((s) => round(face.blendshapes[s])) });
}
await browser.close();
writeFileSync(out, `{"shapes":${JSON.stringify(shapes)},"frames":[\n${frames.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`);
console.log(`${out}: ${frames.length} of ${files.length} pictures`);
