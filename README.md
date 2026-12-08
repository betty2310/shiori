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
| `src/face-rig.ts` | Camera mode: blendshapes, lip sizes and head matrix → her head angles, blinks, mouth and smile |
| `src/main.ts` | Scene, camera, control panel, the `window.shiori` API, test hooks |

## Control panel and the `window.shiori` API

The site shows that code controls Shiori. On desktop a panel on the right has two tabs:
**Controls** (the action cards and the expressions) and **Camera**. On a phone the panel is a
bottom sheet with three tabs: **Actions**, **Expressions** and **Camera**. Each button calls the
public API, and the dark **Recent commands** strip shows the last calls. Visitors can run the same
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

The **Camera** tab lets a visitor's front camera move Shiori's head, blinks, mouth and smile,
like a VTuber. It asks first, then [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
(`@mediapipe/tasks-vision`, Apache-2.0) runs in the page. Its runtime and model
(`public/mediapipe/face_landmarker.task`, float16, SHA-256 `64184e22…bc9ff`) are served by the site,
about 8 MB compressed, downloaded only on the first start.

- **Nothing leaves the device.** Video frames stay in the page. MediaPipe 1.x also posts usage
  metrics to Google every 60 s; the `Content-Security-Policy` meta tag in `index.html`
  (`connect-src 'self'`) blocks them. A camera test checks both.
- **Mirror** is on by default: Shiori moves like the visitor's reflection. MediaPipe gets the frame
  unmirrored; only the self-view is flipped. **Recenter** takes the current head pose as straight
  ahead and the current face as the face at rest.
- Tracking is a layer with a 0..1 weight: breathing, sway and actions keep the body. Without a face
  (or with the camera off, denied or missing) she goes back to idle in 0.5 s.
- Camera access needs HTTPS or `localhost`. To try it on a phone, open the site over HTTPS
  (GitHub Pages, or a tunnel to `pnpm dev`), not `http://<lan-ip>`.

### Mouth and smile

`src/face-rig.ts` turns each camera result into eight channels: the VRM vowels `aa ih ou ee oh`,
and `smile`, `frown`, `eyeSmile`.

- **The lip gap opens her mouth, not `jawOpen`.** The tracker measures the gap between the lips and
  the mouth width from the face landmarks, in units of the distance between the eye corners.
  `jawOpen` scores 0.2 for closed, rounded lips; on the recorded talk the old mapping follows the
  real lip gap with a correlation of 0.80, and the new one with 0.97.
- **A blendshape names the shape, the lip width says how much.** `mouthSmile` also scores 0.4 for a
  mouth that only opens wide, and `mouthPucker` jumps between 0 and 1.
- **Round lips** are `ou` when closed and `oh` when open. **A smile keeps its opening**, so a laugh
  is `smile` + `aa`; raised cheeks (`eyeSquint` above the rest value) lower her lids. An eye that
  closes in a smile closes to a laughing arc.
- **The face at rest is calibrated for each visitor**: 12 frames at the start, then every relaxed
  frame moves the rest values a little, so a smile during calibration corrects itself in a second.
- **Smoothing is per channel** (`MOUTH_RATE` in `src/animator.ts`): the vowels follow in 25 to
  40 ms, the smile eases in and fades out slower, which hides flicker.
- The model file has no smile-only expression. The site binds her existing face morphs
  (`Fcl_MTH_Fun`, `Fcl_MTH_Angry`, `Fcl_EYE_Fun`, `Fcl_EYE_Joy_L/R`) as extra expressions when it
  loads the model (`TRACKING_MORPHS` in `src/model.ts`). The VRM file does not change.
- While the camera tracks a face, it owns her face: the expression buttons have no effect.
- To tune by hand: `?mouth=1.3` opens her mouth more for the same face, `?smile=1.3` makes her
  smile more.

Not yet: eye gaze and brows from the camera, detection in a Worker, microphone lip sync, recording.

## Add an action

Add one entry to `actions` in `src/actions.ts`. It gets an action card automatically, with its
length, and `shiori.play('<name>')` plays it.

## Test mode

`?test=1` gives a fixed time step, seeded random, and `window.__shiori` (see `src/main.ts`).
Extra flags: `&paused=1` (tests step time with `advance()`), `&view=front|right35|left35|side|back|face|bust`,
`&vrm=<url>` (load another VRM file), `&tracker=cpu` (camera mode without the GPU), `&mirror=0`.

The `camera` Playwright project gives Chromium a fake webcam: `tests/fixtures/face/fake-camera.ts`
joins six stills of one synthetic face (made with an image model, not a real person) into an MJPEG
clip. A club member can replace the stills with a real recorded clip later.

The face rig tests run on recorded tracker output, with no camera and no MediaPipe:
`tests/fixtures/face/stills.json` (eight stills of that synthetic face: neutral, open, smile, laugh,
ou, oh, ee, frown) and `talk.json` (10 s of a real talk: seconds 23 to 33 of President Obama's Weekly
Address of 2016-03-12, public domain, from Wikimedia Commons; numbers only, no pictures).
`node scripts/record-face.mjs <out.json> <repeat> <pictures>` records such a file again.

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
