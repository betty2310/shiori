#!/usr/bin/env bash
# Builds the review sheets: our renders next to the reference art.
# Usage: scripts/compare.sh [outDir]   (the dev server must run on :5173)
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-compare}"
tmp="$(mktemp -d)"
mkdir -p "$out"
mkdir -p "$tmp/phone"

SIZE=720x1200 node scripts/shot.mjs "$tmp" front right35 left35 back side >/dev/null
SIZE=800x800 node scripts/shot.mjs "$tmp" bust face::happy face::smug face::surprised face::shy face::sleepy bust:peek@1.5 >/dev/null
SIZE=600x800 node scripts/shot.mjs "$tmp" front:wave@1.0 front:bow@1.0 front:peek@1.5 front:read@2 front:twirl@0.8 front:jump@0.45 front:think@1.2 front:poke@0.4 >/dev/null
SIZE=390x844 node scripts/shot.mjs "$tmp/phone" front >/dev/null

side() { magick "$1" -resize "x$3" "$tmp/a.png"; magick "$2" -resize "x$3" "$tmp/b.png"; magick "$tmp/a.png" "$tmp/b.png" +append "$4"; }

magick refs/fullbody.png -crop 720x1440+230+370 +repage "$tmp/ref-full.png"
side "$tmp/ref-full.png" "$tmp/front.png" 1200 "$out/1-fullbody-vs-render.png"
magick refs/comic.png -crop 1300x1300+70+60 +repage "$tmp/ref-bust.png"
side "$tmp/ref-bust.png" "$tmp/bust.png" 800 "$out/2-bust-vs-render.png"
magick refs/poster.png -crop 480x480+0+130 +repage "$tmp/ref-peek.png"
side "$tmp/ref-peek.png" "$tmp/bust-peek-1.5.png" 800 "$out/3-poster-pose-vs-render.png"
magick "$tmp/right35.png" "$tmp/left35.png" "$tmp/side.png" "$tmp/back.png" +append -resize 50% "$out/4-turnaround.png"
magick "$tmp"/face--{happy,smug,surprised,shy,sleepy}.png +append -resize 50% "$out/5-expressions.png"
magick "$tmp"/front-{wave-1.0,bow-1.0,peek-1.5,read-2}.png +append "$tmp/r1.png"
magick "$tmp"/front-{twirl-0.8,jump-0.45,think-1.2,poke-0.4}.png +append "$tmp/r2.png"
magick "$tmp/r1.png" "$tmp/r2.png" -append -resize 60% "$out/6-actions.png"
cp "$tmp/phone/front.png" "$out/7-phone.png"
rm -rf "$tmp"
ls "$out"
