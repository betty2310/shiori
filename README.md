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
| `src/animator.ts` | Pose blending, breathing, blink, look-at, speech events |
| `src/main.ts` | Scene, camera, UI, test hooks |

## Add an action

Add one entry to `actions` in `src/actions.ts`. It gets a button automatically.

## Test mode

`?test=1` gives a fixed time step, seeded random, and `window.__shiori` (see `src/main.ts`).
Extra flags: `&paused=1` (tests step time with `advance()`), `&view=front|right35|left35|side|back|face|bust`,
`&vrm=<url>` (load another VRM file).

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
