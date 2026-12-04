# Shiori 3D

A code-only 3D proof of concept of **Shirogane Shiori (白金栞)**, the HEDSPI Nichibu mascot.
There are no model files: every part is three.js code, built with the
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

## Reference art

`refs/` holds the three club images used for measurement and for the comparison sheets.
