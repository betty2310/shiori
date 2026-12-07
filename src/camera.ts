/**
 * The front camera for camera mode. This file is small and loads with the page, so the permission
 * prompt opens inside the visitor's tap; the face tracker (tracking.ts) loads after it.
 */

/** The camera error a visitor can act on. */
export type CameraProblem = 'denied' | 'missing' | 'busy' | 'insecure' | 'failed';

export function cameraProblem(error: unknown): CameraProblem {
  if (!window.isSecureContext) return 'insecure';
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'failed';
}

/** Asks for the front camera. Call it from a tap, so the browser shows its permission prompt. */
export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('No camera API', window.isSecureContext ? 'NotFoundError' : 'SecurityError');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function closeCamera(video: HTMLVideoElement, stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
  video.srcObject = null;
}
