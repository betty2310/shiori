# Shiori 3D

A 3D web viewer of **Shirogane Shiori (白金栞)**, the HEDSPI Nichibu mascot.
The site loads her VRM model (`public/models/shiori.vrm`, a compressed copy of `model-src/shiori.vrm`) with
[@pixiv/three-vrm](https://github.com/pixiv/three-vrm) and animates it with key-pose actions,
VRM expressions, look-at and spring bones.

## Run

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm build        # type check + production build in dist/
pnpm test:e2e     # Playwright, desktop 1280×720 and phone 390×844
pnpm compare      # review sheets (render next to the art) in compare/
pnpm optimize-model  # model-src/shiori.vrm → public/models/shiori.vrm (WebP textures, meshopt)
pnpm build && node scripts/measure-load.mjs  # load timings: network, cache, desktop and phone
```

## Layout

| File | Content |
| --- | --- |
| `src/loading.ts` | Page entry: loading screen, model download with progress, error and retry |
| `src/model.ts` | Loads the VRM; proxy bones, face (expressions, look-at) and springs for the animator |
| `src/actions.ts` | Idle pose and actions as key-pose data |
| `src/animator.ts` | Pose blending, breathing, blink, look-at, speech events, camera tracking layer |
| `src/camera.ts` | Camera mode: front camera permission, stream, error kinds |
| `src/tracking.ts` | Camera mode: MediaPipe Face Landmarker, loaded only when the camera turns on |
| `src/face-rig.ts` | Camera mode: blendshapes and head matrix → her head angles, blinks, mouth |
| `src/main.ts` | Scene, camera, control panel, the `window.shiori` API, test hooks |

## Control panel and the `window.shiori` API

The site shows that code controls Shiori. On desktop a panel on the right has two tabs:
**Điều khiển** (the action cards and the expressions) and **Camera**. On a phone the panel is a
bottom sheet with three tabs: **Hành động**, **Biểu cảm** and **Camera**. Each button calls the
public API, and the dark **Lệnh vừa chạy** strip shows the last calls. Visitors can run the same
calls from the browser console:

```js
shiori.play('bow')              // an action from src/actions.ts; false for an unknown name
shiori.setExpression('happy')   // calm, happy, smug, shy, surprised, sleepy
shiori.setView('face')          // front, bust, face
shiori.lookAt(-1, 0.3)          // x and y in -1..1, +x = viewer right
shiori.camera.start()           // from a tap: the browser asks for camera permission
shiori.camera.mirror = false    // also recenter(), stop(), and the read-only state
```

## Camera mode

The **Camera** tab lets a visitor's front camera move Shiori's head, blinks and mouth, like a
VTuber. It asks first, then [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
(`@mediapipe/tasks-vision`, Apache-2.0) runs in the page. Its runtime and model
(`public/mediapipe/face_landmarker.task`, float16, SHA-256 `64184e22…bc9ff`) are served by the site,
about 8 MB compressed, downloaded only on the first start.

- **Nothing leaves the device.** Video frames stay in the page. MediaPipe 1.x also posts usage
  metrics to Google every 60 s; the `Content-Security-Policy` meta tag in `index.html`
  (`connect-src 'self'`) blocks them. A camera test checks both.
- **Mirror** is on by default: Shiori moves like the visitor's reflection. MediaPipe gets the frame
  unmirrored; only the self-view is flipped. **Căn giữa** takes the current head pose as straight ahead.
- Tracking is a layer with a 0..1 weight: breathing, sway and actions keep the body. Without a face
  (or with the camera off, denied or missing) she goes back to idle in 0.5 s.
- Camera access needs HTTPS or `localhost`. To try it on a phone, open the site over HTTPS
  (GitHub Pages, or a tunnel to `pnpm dev`), not `http://<lan-ip>`.

Not yet: eye gaze from the camera, the vowel shapes (ih, ou, ee, oh), detection in a Worker,
microphone lip sync, recording.

## Add an action

Add one entry to `actions` in `src/actions.ts`. It gets an action card automatically, with its
length, and `shiori.play('<name>')` plays it.

## Test mode

`?test=1` gives a fixed time step, seeded random, and `window.__shiori` (see `src/main.ts`).
Extra flags: `&paused=1` (tests step time with `advance()`), `&view=front|right35|left35|side|back|face|bust`,
`&vrm=<url>` (load another VRM file), `&tracker=cpu` (camera mode without the GPU), `&mirror=0`.

The `camera` Playwright project gives Chromium a fake webcam: `tests/fixtures/face/fake-camera.ts`
joins four stills of one synthetic face (made with an image model, not a real person) into an MJPEG
clip. A club member can replace the stills with a real recorded clip later.

The fps test needs a real GPU: `PERF=1 pnpm test:e2e --headed -g performance`.

## The VRM model

The model was made in two steps:

1. A base model in VRoid Studio (`shiori-base.vrm`, not in this repository).
2. `blender/build.py`, run headless in Blender 4.5 with the
   [VRM Add-on for Blender](https://github.com/saturday06/VRM-Addon-for-Blender), edits it to match
   the reference art: outfit colours, high-waisted skirt, pleated underskirt, flared sleeves,
   layered hair with dark under-tips, silver brows, braid bead, nose plaster, book, springs and
   colliders.

```sh
blender -b -P blender/build.py -- shiori-base.vrm model-src/shiori.vrm /tmp/shiori-debug
pnpm optimize-model
```

`model-src/shiori.vrm` is the full-size file. The site serves `public/models/shiori.vrm`, which
`scripts/optimize-model.mjs` makes from it: WebP textures (`EXT_texture_webp`) and lossless meshopt
geometry (`EXT_meshopt_compression`), 18.4 MB → 5.3 MB. The VRM data (licence meta, humanoid,
expressions, springs, MToon) is copied unchanged. Run it again after every change to the model.

## Licence

The source code is MIT (see `LICENSE`). The VRM model is **not**: it is all rights reserved by
HEDSPI Nichibu, with no redistribution and no modification (see `public/models/LICENSE.md`).
The art in `refs/` belongs to the club.

## Reference art

`refs/` holds the three club images used for measurement and for the comparison sheets.
