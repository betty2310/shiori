import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The fake webcam for the camera tests: Chrome plays an MJPEG file as the camera, in a loop,
 * at 30 frames a second. An MJPEG file is JPEG frames one after another, so we join the stills.
 * The stills are one synthetic face (made with an image model; no real person) in six states.
 * A club member can record a real 4 s clip later and replace them.
 *
 * The script, in seconds. The turn and the wink are of the person's own left (the image right).
 */
export const SCRIPT: [still: string, seconds: number][] = [
  ['neutral', 3],
  ['turn', 2],
  ['neutral', 1],
  ['wink', 2],
  ['neutral', 1],
  ['mouth', 2],
  ['neutral', 1],
  ['smile', 2],
  ['neutral', 1],
  ['laugh', 2],
  ['neutral', 1],
];

/** Writes the MJPEG file once and returns its path. */
export function fakeCameraFile(): string {
  const file = join(tmpdir(), 'shiori-fake-camera-v2.mjpeg');
  if (existsSync(file)) return file;
  const frames = SCRIPT.flatMap(([still, seconds]) =>
    Array<Buffer>(seconds * 30).fill(readFileSync(join(import.meta.dirname, `${still}.jpg`))),
  );
  // Playwright loads this config in several processes: write aside, then move into place.
  const part = `${file}.${process.pid}`;
  writeFileSync(part, Buffer.concat(frames));
  renameSync(part, file);
  return file;
}
