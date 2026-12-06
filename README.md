# Shiori 3D

A 3D web viewer of **Shirogane Shiori (白金栞)**, the HEDSPI Nichibu mascot.
The default model has no model files: every part is three.js code, built with the
[img2threejs](https://github.com/img2threejs/img2threejs) method (reference image → named bone
tree → parts → render-against-reference review).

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
| `src/shiori/materials.ts` | Palette, toon ramp, inverted-hull outlines |
| `src/shiori/geometry.ts` | Lathe, hair shell, hair lock, skinned skirt layer, skinned braid tube |
| `src/shiori/face.ts` | Canvas face: expressions, blink, iris offset |
| `src/shiori/spring.ts` | Verlet spring chains with sphere colliders |
| `src/shiori/model.ts` | Bone tree and all body parts |
| `src/shiori/actions.ts` | Idle pose and actions as key-pose data |
| `src/animator.ts` | Pose blending, breathing, blink, look-at, speech events |
| `src/main.ts` | Scene, camera, UI, test hooks |

## Add an action

Add one entry to `actions` in `src/shiori/actions.ts`. It gets a button automatically.

## Test mode

`?test=1` gives a fixed time step, seeded random, and `window.__shiori` (see `src/main.ts`).
Extra flags: `&paused=1` (tests step time with `advance()`), `&view=front|right35|left35|side|back|face|bust`.

Visual baselines live in `tests/shiori.spec.ts-snapshots/`. After an intended art change, review
the new renders, then run `pnpm test:e2e --update-snapshots`.

The fps test needs a real GPU: `PERF=1 pnpm test:e2e --headed -g performance`.

## VRM model (`?model=vrm`)

`?model=vrm` loads `public/models/shiori.vrm` with [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)
instead of the code-only model. `src/vrm/vrmShiori.ts` maps it onto the same interface, so the
animator, actions, expressions, look-at and spring tests drive both models. `?vrm=<url>` loads another file.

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
