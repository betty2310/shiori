# Shiori 3D

A 3D web viewer of **Shirogane Shiori (白金栞)**, the HEDSPI Nichibu mascot.
The site loads her VRM model (`public/models/shiori.vrm`) with
[@pixiv/three-vrm](https://github.com/pixiv/three-vrm) and animates it with key-pose actions,
VRM expressions, look-at and spring bones.

## Run

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm build        # type check + production build in dist/
pnpm test:e2e     # Playwright, desktop 1280×720 and phone 390×844
pnpm compare      # review sheets (render next to the art) in compare/
```

## Layout

| File | Content |
| --- | --- |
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
blender -b -P blender/build.py -- shiori-base.vrm public/models/shiori.vrm /tmp/shiori-debug
```

## Licence

The source code is MIT (see `LICENSE`). The VRM model is **not**: it is all rights reserved by
HEDSPI Nichibu, with no redistribution and no modification (see `public/models/LICENSE.md`).
The art in `refs/` belongs to the club.

## Reference art

`refs/` holds the three club images used for measurement and for the comparison sheets.
