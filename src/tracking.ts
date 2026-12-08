/// <reference types="vite/client" />
import { FaceLandmarker, type FaceLandmarkerResult } from '@mediapipe/tasks-vision';
// The site serves MediaPipe's runtime and model itself, so no request goes to a CDN.
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import type { RawFace } from './face-rig';

/**
 * Camera mode's face tracker, loaded on demand (main.ts imports it when the visitor first turns
 * the camera on): MediaPipe Face Landmarker on the camera video. Frames stay in this page.
 * MediaPipe also reports usage metrics to Google; the page's Content-Security-Policy
 * (index.html) blocks them.
 */

const MODEL_URL = 'mediapipe/face_landmarker.task';

export type Delegate = 'GPU' | 'CPU';

async function createLandmarker(delegate: Delegate) {
  return FaceLandmarker.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      // One face also turns on MediaPipe's own smoothing between frames.
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    },
  );
}

export class FaceTracker {
  /** Smoothed time of one detection, in ms. */
  ms = 0;
  private lastVideoTime = -1;
  private lastRun = -Infinity;
  private lastStamp = 0;

  private constructor(
    private landmarker: FaceLandmarker,
    readonly delegate: Delegate,
    private baseGap: number,
  ) {}

  /** Loads the model: WebGL first, the CPU when the GPU path fails (old phones, no WebGL). */
  static async create(preferCpu: boolean): Promise<FaceTracker> {
    // Phones detect at 15 Hz and laptops at 30 Hz; the render loop stays at the screen rate.
    const gap = matchMedia('(pointer: coarse)').matches ? 1000 / 15 : 1000 / 30;
    if (!preferCpu) {
      try {
        return new FaceTracker(await createLandmarker('GPU'), 'GPU', gap);
      } catch (error) {
        console.warn('Face tracker: GPU failed, using the CPU.', error);
      }
    }
    return new FaceTracker(await createLandmarker('CPU'), 'CPU', gap);
  }

  /**
   * Detects on the newest camera frame when the rate allows. Returns the face, null when the
   * frame has no face, or undefined when it did not run. Detection blocks the main thread, so the
   * gap grows when a detection is slow, which keeps the page responsive on slow phones.
   */
  poll(video: HTMLVideoElement, now: number): RawFace | null | undefined {
    if (video.readyState < 2 || video.currentTime === this.lastVideoTime) return undefined;
    if (now - this.lastRun < Math.max(this.baseGap, this.ms * 1.5)) return undefined;
    this.lastVideoTime = video.currentTime;
    this.lastRun = now;
    const start = performance.now();
    const face = this.detect(video, now);
    const took = performance.now() - start;
    this.ms = this.ms ? this.ms + (took - this.ms) * 0.1 : took;
    return face;
  }

  /** Detects on one frame now, with no rate limit. scripts/record-face.mjs records test data with it. */
  detect(frame: HTMLVideoElement | HTMLImageElement, now: number): RawFace | null {
    // Timestamps must always grow, or MediaPipe stops the task.
    this.lastStamp = Math.max(Math.round(now), this.lastStamp + 1);
    const result = this.landmarker.detectForVideo(frame, this.lastStamp);
    const [width, height] = frame instanceof HTMLVideoElement ? [frame.videoWidth, frame.videoHeight] : [frame.naturalWidth, frame.naturalHeight];
    return toRawFace(result, width, height);
  }
}

// Face mesh points: the inner edges of the lips, the mouth corners, the outer eye corners.
const UPPER_LIP = 13;
const LOWER_LIP = 14;
const MOUTH_CORNERS = [61, 291] as const;
const EYE_CORNERS = [33, 263] as const;

function toRawFace(result: FaceLandmarkerResult, width: number, height: number): RawFace | null {
  const shapes = result.faceBlendshapes[0]?.categories;
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  const points = result.faceLandmarks[0];
  if (!shapes || !matrix || !points) return null;
  const blendshapes: Record<string, number> = {};
  for (const c of shapes) blendshapes[c.categoryName] = c.score;
  // Landmarks are fractions of the picture, and z has the scale of x. In pixels and in 3D, a
  // distance on the face stays the same when the head turns (measured: 1% at a 30° turn).
  const distance = (a: number, b: number) =>
    Math.hypot((points[a].x - points[b].x) * width, (points[a].y - points[b].y) * height, (points[a].z - points[b].z) * width);
  const eyes = distance(...EYE_CORNERS);
  return { blendshapes, matrix: [...matrix], lips: { gap: distance(UPPER_LIP, LOWER_LIP) / eyes, width: distance(...MOUTH_CORNERS) / eyes } };
}
