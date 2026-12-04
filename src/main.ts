import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Animator } from './animator';
import { actions } from './shiori/actions';
import { buildShiori } from './shiori/model';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const FIXED_DT = 1 / 60;

/** Seeded random (mulberry32), so blink times repeat in test mode. */
function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = seededRandom(TEST ? 20 : Date.now());

// ───────────── Scene ─────────────
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(TEST ? 1 : Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
scene.add(new THREE.AmbientLight(0xfff4f0, 1.55));
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(-1.6, 2.6, 3);
scene.add(sun);

const shiori = buildShiori();
scene.add(shiori.root);
scene.updateMatrixWorld(true);
shiori.springs.reset();

// Soft contact shadow under her feet.
{
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(90,30,40,0.38)');
  g.addColorStop(1, 'rgba(90,30,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.1, 1.1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.001;
  shadow.name = 'floor-shadow';
  scene.add(shadow);
}

// ───────────── Camera ─────────────
const FOV = 26;
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
const views: Record<string, { yaw: number; target: [number, number, number]; height: number; width: number }> = {
  front: { yaw: 0, target: [0, 0.8, 0], height: 1.95, width: 1.25 },
  right35: { yaw: 35, target: [0, 0.8, 0], height: 1.95, width: 1.25 },
  left35: { yaw: -35, target: [0, 0.8, 0], height: 1.95, width: 1.25 },
  side: { yaw: 90, target: [0, 0.8, 0], height: 1.95, width: 1.25 },
  back: { yaw: 180, target: [0, 0.8, 0], height: 1.95, width: 1.25 },
  face: { yaw: 0, target: [0, 1.5, 0], height: 0.52, width: 0.5 },
  bust: { yaw: 0, target: [0, 1.32, 0], height: 0.95, width: 0.8 },
};
let view = views[params.get('view') ?? 'front'] ?? views.front;
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;
controls.enableDamping = !TEST;
controls.minDistance = 1.2;
controls.maxDistance = 9;
controls.maxPolarAngle = Math.PI * 0.55;

function frameView() {
  const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dist = Math.max(view.height / 2 / tan, view.width / 2 / (tan * camera.aspect));
  const yaw = THREE.MathUtils.degToRad(view.yaw);
  controls.target.set(...view.target);
  camera.position.set(view.target[0] + Math.sin(yaw) * dist, view.target[1] + 0.06 * dist, view.target[2] + Math.cos(yaw) * dist);
  controls.update();
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  frameView();
}
addEventListener('resize', resize);
resize();

// ───────────── UI: action buttons and speech bubble ─────────────
const animator = new Animator(shiori, random, !params.has('still'));
const bubble = document.querySelector<HTMLDivElement>('#bubble')!;
animator.onSay = (text) => {
  bubble.hidden = text === null;
  if (text !== null) bubble.textContent = text;
};

const nav = document.querySelector<HTMLElement>('#actions')!;
for (const [name, action] of Object.entries(actions)) {
  if (action.hidden) continue;
  const button = document.createElement('button');
  button.textContent = action.label;
  button.dataset.action = name;
  button.addEventListener('click', () => animator.play(name));
  nav.append(button);
}

const headWorld = new THREE.Vector3();
function placeBubble() {
  if (bubble.hidden) return;
  shiori.bones.head.getWorldPosition(headWorld);
  headWorld.y += 0.33;
  headWorld.project(camera);
  // Keep the whole bubble on screen (it hangs above the anchor point).
  const halfW = bubble.offsetWidth / 2 + 8;
  const x = THREE.MathUtils.clamp(((headWorld.x + 1) / 2) * innerWidth, halfW, Math.max(halfW, innerWidth - halfW));
  const y = Math.max(((1 - headWorld.y) / 2) * innerHeight, bubble.offsetHeight + 70);
  bubble.style.left = `${x}px`;
  bubble.style.top = `${y}px`;
}

// ───────────── Pointer: look-at and click reaction ─────────────
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt: { x: number; y: number } | null = null;

function toNdc(e: PointerEvent) {
  pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
}

addEventListener('pointermove', (e) => {
  if (TEST) return; // tests drive the look target through __shiori.lookAt
  toNdc(e);
  shiori.bones.head.getWorldPosition(headWorld).project(camera);
  animator.setLook((pointer.x - headWorld.x) * 1.4, (pointer.y - headWorld.y) * 1.4);
});
canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
canvas.addEventListener('pointerup', (e) => {
  const wasClick = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6;
  downAt = null;
  if (!wasClick) return; // it was an orbit drag
  toNdc(e);
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObjects(shiori.pickables, false).length > 0) animator.play('poke');
});

// ───────────── Loop ─────────────
let paused = params.has('paused');
let last = performance.now();
let fps = 60;
let ready = false;

function render() {
  controls.update();
  placeBubble();
  renderer.render(scene, camera);
}

function frame(now: number) {
  const real = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (real > 0) fps += (1 / real - fps) * 0.05;
  if (!paused) animator.update(TEST ? FIXED_DT : real);
  render();
  ready = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ───────────── Test hooks (only with ?test) ─────────────
function advance(seconds: number) {
  for (let i = 0, n = Math.round(seconds / FIXED_DT); i < n; i++) animator.update(FIXED_DT);
  render();
}

/** Reads the rendered canvas: how much of it she covers and which signature colors are present. */
function pixelStats() {
  render();
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let covered = 0;
  let grey = 0;
  let red = 0;
  let dark = 0;
  let white = 0;
  // Bounds of the character in 0..1 of the canvas (y measured from the top).
  const bounds = { left: 1, right: 0, top: 1, bottom: 0 };
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    if (a < 250) continue; // background and the soft floor shadow
    covered++;
    const x = ((i / 4) % w) / w;
    const y = 1 - Math.floor(i / 4 / w) / h;
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (r > 150 && g < 90 && b < 100) red++;
    else if (r < 80 && g < 80 && b < 80) dark++;
    else if (spread < 22 && r > 225) white++;
    else if (spread < 22 && r > 130) grey++;
  }
  const total = w * h;
  return { coverage: covered / total, grey: grey / total, red: red / total, dark: dark / total, white: white / total, bounds };
}

if (TEST) {
  const worldPositions = (nodes: Record<string, THREE.Object3D>) =>
    Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, node.getWorldPosition(new THREE.Vector3()).toArray()]));
  Object.assign(window, {
    __shiori: {
      get ready() {
        return ready;
      },
      get fps() {
        return fps;
      },
      get drawCalls() {
        return renderer.info.render.calls;
      },
      get currentAction() {
        return animator.current;
      },
      get face() {
        const { eye, mouth, eyeOpen, mouthOpen, lookX, lookY } = shiori.face.state;
        return { expression: animator.expressionName, eye, mouth, eyeOpen, mouthOpen, lookX, lookY };
      },
      get bones() {
        return worldPositions(shiori.bones);
      },
      get headYaw() {
        return shiori.bones.head.rotation.y + shiori.bones.neck.rotation.y;
      },
      get springTips() {
        return Object.fromEntries(Object.entries(shiori.springs.tips()).map(([name, v]) => [name, v.toArray()]));
      },
      get springPenetration() {
        return shiori.springs.maxPenetration();
      },
      get bubble() {
        return bubble.hidden ? null : bubble.textContent;
      },
      actions: Object.keys(actions),
      play: (name: string) => animator.play(name),
      setExpression: (name: string) => animator.setExpression(name),
      blink: () => animator.forceBlink(),
      lookAt: (x: number, y: number) => animator.setLook(x, y),
      pause: (value = true) => (paused = value),
      advance,
      /** Restart the current action and jump to `t` seconds into it. */
      setTime: (t: number) => {
        paused = true;
        animator.play(animator.current);
        advance(t);
      },
      setView: (name: string) => {
        view = views[name] ?? view;
        frameView();
        render();
      },
      pixelStats,
    },
  });
}
