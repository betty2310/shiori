import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Animator } from './animator';
import { actions } from './actions';
import { expressions, loadShiori } from './model';
import { finishLoading, model, modelUrl } from './loading';
import { closeCamera, cameraProblem, openCamera, type CameraProblem } from './camera';
import { FaceRig, type TrackedFace } from './face-rig';
import type { FaceTracker } from './tracking';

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
scene.add(new THREE.AmbientLight(0xfff5f1, 1.52));
const sun = new THREE.DirectionalLight(0xffffff, 1.85);
sun.position.set(-1.6, 2.6, 3.0);
scene.add(sun);
// Gentle cool-rose rim light from behind to separate silver hair & dark skirt
const rimLight = new THREE.DirectionalLight(0xf6eef8, 0.45);
rimLight.position.set(1.8, 1.6, -2.5);
scene.add(rimLight);

const shiori = await loadShiori(await model, modelUrl);
performance.mark('shiori:model-parsed');
scene.add(shiori.root);
scene.updateMatrixWorld(true);
shiori.springs.reset();

// Soft contact shadow under her feet.
{
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(88, 28, 40, 0.34)');
  g.addColorStop(0.65, 'rgba(88, 28, 40, 0.12)');
  g.addColorStop(1, 'rgba(88, 28, 40, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 1.15),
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
  face: { yaw: 0, target: [0, 1.535, 0.01], height: 0.55, width: 0.52 },
  bust: { yaw: 0, target: [0, 1.37, 0], height: 0.95, width: 0.8 },
};
let currentViewName = params.get('view') ?? 'front';
let view = views[currentViewName] ?? views.front;
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;
controls.enableDamping = !TEST;
controls.minDistance = 0.85;
controls.maxDistance = 9;
controls.maxPolarAngle = Math.PI * 0.55;

function syncViewButtons() {
  document.querySelectorAll<HTMLButtonElement>('#view-switch button').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === currentViewName);
    btn.setAttribute('aria-pressed', String(btn.dataset.view === currentViewName));
  });
}

function frameView() {
  const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dist = Math.max(view.height / 2 / tan, view.width / 2 / (tan * camera.aspect));
  const yaw = THREE.MathUtils.degToRad(view.yaw);
  controls.target.set(...view.target);
  camera.position.set(
    view.target[0] + Math.sin(yaw) * dist,
    view.target[1] + 0.05 * dist,
    view.target[2] + Math.cos(yaw) * dist,
  );
  controls.update();
  syncViewButtons();
}

// The canvas fills the stage: the space the control panel leaves (style.css).
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  frameView();
}
new ResizeObserver(resize).observe(canvas);
resize();

// ───────────── UI: the control panel, its tabs and the speech bubble ─────────────
const icon = (paths: string) =>
  `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ACTION_ICONS: Record<string, string> = {
  wave: icon('<path d="M5.5 11.5V6.5a1.2 1.2 0 1 1 2.4 0v3.5m0-3.5V4.8a1.2 1.2 0 1 1 2.4 0v5.2m0-4.5a1.2 1.2 0 1 1 2.4 0v4.8m0-3.2a1.2 1.2 0 1 1 2.4 0v4.4c0 3.2-2.2 5.2-5 5.2-2.5 0-4.4-1.5-5.3-3.9l-1-2.5a1.2 1.2 0 0 1 2.1-1.1l1.2 1.8"/>'),
  bow: icon('<circle cx="10" cy="5.5" r="2.5"/><path d="M4.5 15.5c1-3.4 3.1-5 5.5-5s4.5 1.6 5.5 5"/><path d="M7.5 15.5h5"/>'),
  peek: icon('<path d="M2.5 10s2.8-4.5 7.5-4.5S17.5 10 17.5 10s-2.8 4.5-7.5 4.5S2.5 10 2.5 10Z"/><circle cx="10" cy="10" r="2.2"/>'),
  read: icon('<path d="M3 5.2A2.2 2.2 0 0 1 5.2 3H10v13.5H5.2A2.2 2.2 0 0 0 3 18.5V5.2Z"/><path d="M17 5.2A2.2 2.2 0 0 0 14.8 3H10v13.5h4.8a2.2 2.2 0 0 1 2.2 2V5.2Z"/>'),
  twirl: icon('<path d="M15.5 7.5A6 6 0 1 0 16 11"/><path d="M13.5 7.5h2.5V5"/>'),
  jump: icon('<path d="M10 3l1.8 4.4L16.5 9l-4.7 1.6L10 15l-1.8-4.4L3.5 9l4.7-1.6L10 3Z"/>'),
  think: icon('<path d="M7.6 7.5a2.6 2.6 0 0 1 4.9 1.2c0 1.6-2.5 2-2.5 3.6"/><circle cx="10" cy="15.3" r="0.8" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="7.5"/>'),
  poke: icon('<path d="M10 3.5v8"/><circle cx="10" cy="15.5" r="0.9" fill="currentColor" stroke="none"/><path d="M4 5l1.8 1.8M16 5l-1.8 1.8"/>'),
};
const EXPRESSION_LABELS: Record<string, string> = { surprised: 'Wow' };
const capitalize = (word: string) => word[0].toUpperCase() + word.slice(1);
/** An action's length in seconds: the time of its last key. */
const actionLength = (name: string) => actions[name].keys.at(-1)!.t;

const animator = new Animator(shiori, random, !params.has('still'));
const bubble = document.querySelector<HTMLDivElement>('#bubble')!;
animator.onSay = (text) => {
  bubble.hidden = text === null;
  if (text !== null) bubble.textContent = text;
};

// Action cards, one per action in actions.ts: name, the code name, and the length.
const actionList = document.querySelector<HTMLElement>('#actions')!;
const actionButtons = new Map<string, HTMLButtonElement>();
for (const [name, action] of Object.entries(actions)) {
  if (action.hidden) continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = name;
  button.title = `shiori.play('${name}')`;
  button.innerHTML = `${ACTION_ICONS[name] ?? ''}<span class="act-name"></span><span class="act-code"></span><span class="act-progress"></span>`;
  // The label without its emoji: '✨ Happy hop' → 'Happy hop'.
  button.querySelector('.act-name')!.textContent = actions[name].label.replace(/^\S+\s+/, '');
  button.querySelector('.act-code')!.textContent = `${name} · ${actionLength(name).toFixed(1)} s`;
  button.querySelector<HTMLElement>('.act-progress')!.style.animationDuration = `${actionLength(name)}s`;
  button.addEventListener('click', () => api.play(name));
  actionList.append(button);
  actionButtons.set(name, button);
}

const exprList = document.querySelector<HTMLElement>('#expr-switch')!;
for (const name of Object.keys(expressions)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.expr = name;
  button.title = `shiori.setExpression('${name}')`;
  button.textContent = EXPRESSION_LABELS[name] ?? capitalize(name);
  button.addEventListener('click', () => api.setExpression(name));
  exprList.append(button);
}

document.querySelectorAll<HTMLButtonElement>('#view-switch button').forEach((btn) => {
  btn.addEventListener('click', () => api.setView(btn.dataset.view!));
});

// Tabs. Desktop shows "Controls" (actions and expressions together) and "Camera";
// a phone shows "Actions", "Expressions" and "Camera". style.css hides the tabs that do not apply.
type Tab = 'actions' | 'expressions' | 'camera';
const panel = document.querySelector<HTMLElement>('#panel')!;
const tabs = panel.querySelectorAll<HTMLButtonElement>('[role="tab"]');
const desktop = matchMedia('(min-width: 761px)');

function selectTab(tab: Tab) {
  panel.dataset.tab = tab;
  for (const button of tabs) {
    const selected = button.dataset.tab === tab || (button.dataset.tab === 'control' && tab !== 'camera');
    button.setAttribute('aria-selected', String(selected));
  }
  placeSelfView();
}
for (const button of tabs) {
  button.addEventListener('click', () => {
    const tab = button.dataset.tab === 'control' ? 'actions' : (button.dataset.tab as Tab);
    selectTab(tab);
    if (tab === 'camera' && !cameraSheet.hidden) cameraSheet.querySelector<HTMLButtonElement>('.sheet-start')!.focus();
  });
}

let lastHudAction = '';
let lastHudExpr = '';
function syncHudState() {
  if (animator.current !== lastHudAction) {
    lastHudAction = animator.current;
    for (const [name, btn] of actionButtons) btn.classList.toggle('is-playing', name === lastHudAction);
  }
  if (animator.expressionName !== lastHudExpr) {
    lastHudExpr = animator.expressionName;
    exprList.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.expr === lastHudExpr);
      btn.setAttribute('aria-pressed', String(btn.dataset.expr === lastHudExpr));
    });
  }
}

/** Restarts the progress bar of an action card, also when the same action plays again. */
function restartProgress(name: string) {
  const bar = actionButtons.get(name)?.querySelector<HTMLElement>('.act-progress');
  if (!bar) return;
  bar.style.animationName = 'none';
  void bar.offsetWidth;
  bar.style.animationName = '';
}

const headWorld = new THREE.Vector3();
function placeBubble() {
  if (bubble.hidden) return;
  const stage = canvas.getBoundingClientRect();
  shiori.bones.head.getWorldPosition(headWorld);
  headWorld.y += 0.34;
  headWorld.project(camera);
  const halfW = bubble.offsetWidth / 2 + 8;
  const x = THREE.MathUtils.clamp(stage.left + ((headWorld.x + 1) / 2) * stage.width, stage.left + halfW, Math.max(stage.left + halfW, stage.right - halfW));
  const y = Math.max(stage.top + ((1 - headWorld.y) / 2) * stage.height, bubble.offsetHeight + 70);
  bubble.style.left = `${x}px`;
  bubble.style.top = `${y}px`;
}

// ───────────── Pointer: look-at and click reaction ─────────────
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt: { x: number; y: number } | null = null;

function toNdc(e: PointerEvent) {
  const stage = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - stage.left) / stage.width) * 2 - 1, 1 - ((e.clientY - stage.top) / stage.height) * 2);
}

addEventListener('pointermove', (e) => {
  if (TEST) return;
  toNdc(e);
  shiori.bones.head.getWorldPosition(headWorld).project(camera);
  animator.setLook((pointer.x - headWorld.x) * 1.4, (pointer.y - headWorld.y) * 1.4);
});
canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
canvas.addEventListener('pointerup', (e) => {
  const wasClick = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6;
  downAt = null;
  if (!wasClick) return;
  toNdc(e);
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObjects(shiori.pickables, false).length > 0) api.play('poke');
});

// ───────────── Camera mode: the visitor's face moves her head, eyes, mouth and smile ─────────────
const cameraToggle = document.querySelector<HTMLButtonElement>('#camera-toggle')!;
const cameraSheet = document.querySelector<HTMLElement>('#camera-sheet')!;
const cameraPanel = document.querySelector<HTMLElement>('#camera-panel')!;
const cameraVideo = document.querySelector<HTMLVideoElement>('#camera-video')!;
const cameraStatus = document.querySelector<HTMLElement>('#camera-status')!;
const mirrorButton = cameraPanel.querySelector<HTMLButtonElement>('[data-camera="mirror"]')!;
const stopButton = cameraPanel.querySelector<HTMLButtonElement>('[data-camera="stop"]')!;
const selfView = document.querySelector<HTMLElement>('#self-view')!;
const selfViewSlot = document.querySelector<HTMLElement>('#self-view-slot')!;

type CameraState = 'off' | 'opening' | 'loading' | 'searching' | 'calibrating' | 'tracking' | 'error';
const CAMERA_TEXT: Record<Exclude<CameraState, 'off' | 'error'>, string> = {
  opening: 'Opening the camera…',
  loading: 'Loading the face tracker…',
  searching: 'No face yet. Look at the camera.',
  calibrating: 'Hold your head straight and relax your face…',
  tracking: 'Shiori is copying you',
};
const PROBLEM_TEXT: Record<CameraProblem | 'tracker', string> = {
  denied: 'Camera blocked. Shiori follows the pointer. Allow the camera in the site settings.',
  missing: 'No camera found. Shiori follows the pointer.',
  busy: 'Another app is using the camera. Close that app and try again.',
  insecure: 'The camera works only on HTTPS pages.',
  failed: 'The camera did not start. Shiori follows the pointer.',
  tracker: 'The face tracker did not load. Check your network and try again.',
};

const rig = new FaceRig();
// Tuning by hand: ?mouth=1.3 opens her mouth more for the same face, ?smile=1.3 makes her smile more.
rig.gain.open = Number(params.get('mouth')) || 1;
rig.gain.smile = Number(params.get('smile')) || 1;
let cameraState: CameraState = 'off';
let cameraStream: MediaStream | null = null;
let tracker: FaceTracker | null = null;
let lastFace: TrackedFace | null = null;
let missedFaces = 0;
// Each start gets a number, so a Stop during the slow start wins over the start.
let cameraRun = 0;

const MIRROR_TEXT = {
  on: 'On: Shiori moves like your reflection. Turn your head to the left of the screen, and she does too.',
  off: 'Off: Shiori copies you directly. Turn to your left, and she turns to her left.',
};

function setCameraState(state: CameraState, text = '') {
  cameraState = state;
  const live = state !== 'off' && state !== 'error';
  cameraSheet.hidden = state !== 'off';
  cameraPanel.hidden = state === 'off';
  cameraPanel.dataset.state = state;
  selfView.hidden = !live;
  cameraToggle.dataset.live = String(live);
  stopButton.textContent = state === 'error' ? 'Close' : 'Stop camera';
  if (state !== 'off') cameraStatus.textContent = state === 'error' ? text : CAMERA_TEXT[state];
}

/** The self-view sits in the Camera tab on desktop; otherwise it is a small picture over the stage. */
function placeSelfView() {
  const parent = desktop.matches && panel.dataset.tab === 'camera' ? selfViewSlot : document.body;
  if (selfView.parentElement === parent) return;
  parent.append(selfView);
  // A move can pause the video in some browsers.
  if (cameraVideo.srcObject) cameraVideo.play().catch(() => {});
}
desktop.addEventListener('change', placeSelfView);

function setMirror(on: boolean) {
  rig.mirror = on;
  cameraPanel.classList.toggle('is-mirrored', on);
  selfView.classList.toggle('is-mirrored', on);
  mirrorButton.setAttribute('aria-checked', String(on));
  mirrorButton.querySelector('.switch-text')!.textContent = on ? MIRROR_TEXT.on : MIRROR_TEXT.off;
}
setMirror(params.get('mirror') !== '0');

function stopCamera() {
  cameraRun++;
  closeCamera(cameraVideo, cameraStream);
  cameraStream = null;
  lastFace = null;
  animator.setTracking(null);
  setCameraState('off');
}

async function startCamera() {
  const run = ++cameraRun;
  setCameraState('opening');
  try {
    // First in the tap, before any other wait, so the browser shows its permission prompt.
    cameraStream = await openCamera(cameraVideo);
  } catch (error) {
    if (run !== cameraRun) return;
    console.warn('Camera mode: no camera.', error);
    setCameraState('error', PROBLEM_TEXT[cameraProblem(error)]);
    return;
  }
  if (run !== cameraRun) return closeCamera(cameraVideo, cameraStream);
  if (!tracker) {
    setCameraState('loading');
    try {
      const { FaceTracker } = await import('./tracking');
      tracker ??= await FaceTracker.create(params.get('tracker') === 'cpu');
    } catch (error) {
      console.warn('Camera mode: the face tracker did not load.', error);
      if (run !== cameraRun) return;
      closeCamera(cameraVideo, cameraStream);
      cameraStream = null;
      setCameraState('error', PROBLEM_TEXT.tracker);
      return;
    }
    if (run !== cameraRun) return;
  }
  rig.recenter();
  setCameraState('searching');
}

/** One step of camera mode, from the frame loop. */
function trackFace(now: number) {
  if (!tracker || !cameraStream || cameraState === 'off' || cameraState === 'error') return;
  const raw = tracker.poll(cameraVideo, now);
  if (raw === undefined) return;
  lastFace = raw && rig.solve(raw);
  // Two misses in a row: the face left the picture, so she goes back to idle. One miss is noise.
  missedFaces = raw ? 0 : missedFaces + 1;
  if (lastFace) animator.setTracking(lastFace);
  else if (missedFaces >= 2) animator.setTracking(null);
  setCameraState(lastFace ? 'tracking' : raw ? 'calibrating' : 'searching');
}

cameraSheet.querySelector('.sheet-start')!.addEventListener('click', () => api.camera.start());
stopButton.addEventListener('click', () => api.camera.stop());
cameraPanel.querySelector('[data-camera="recenter"]')!.addEventListener('click', () => api.camera.recenter());
mirrorButton.addEventListener('click', () => (api.camera.mirror = !rig.mirror));

// ───────────── Public API: window.shiori ─────────────
// Every button calls this API, and the panel's log shows each call. Visitors can run the same
// calls from the browser console, for example shiori.play('bow') or shiori.camera.mirror = false.
const logList = document.querySelector<HTMLOListElement>('#command-log ol')!;
function logCall(line: string) {
  logList.querySelector('.log-empty')?.remove();
  const item = document.createElement('li');
  item.textContent = line;
  logList.append(item);
  while (logList.children.length > 3) logList.firstElementChild!.remove();
}

const api = {
  actions: Object.keys(actions),
  expressions: Object.keys(expressions),
  views: ['front', 'bust', 'face'],
  play(name: string) {
    if (!animator.play(name)) return false;
    logCall(`shiori.play('${name}')`);
    restartProgress(name);
    syncHudState();
    return true;
  },
  setExpression(name: string) {
    if (!animator.setExpression(name)) return false;
    logCall(`shiori.setExpression('${name}')`);
    syncHudState();
    return true;
  },
  setView(name: string) {
    if (!views[name]) return false;
    currentViewName = name;
    view = views[name];
    frameView();
    logCall(`shiori.setView('${name}')`);
    return true;
  },
  /** Where she looks: x and y in -1..1, +x = viewer right, +y = up. */
  lookAt(x: number, y: number) {
    animator.setLook(x, y);
    logCall(`shiori.lookAt(${x}, ${y})`);
  },
  camera: {
    /** Call it from a tap: the browser asks for camera permission. */
    start() {
      logCall('shiori.camera.start()');
      return startCamera();
    },
    stop() {
      logCall('shiori.camera.stop()');
      stopCamera();
    },
    recenter() {
      logCall('shiori.camera.recenter()');
      rig.recenter();
    },
    get mirror() {
      return rig.mirror;
    },
    set mirror(on: boolean) {
      setMirror(on);
      // The neutral pose was measured in the other mirror mode.
      rig.recenter();
      logCall(`shiori.camera.mirror = ${on}`);
    },
    get state() {
      return cameraState;
    },
  },
};
Object.assign(window, { shiori: api });

// ───────────── Loop ─────────────
// Compile the shaders before the first frame: with KHR_parallel_shader_compile the browser
// compiles them off the main thread, so the loading screen keeps moving.
if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);

let paused = params.has('paused');
let last = performance.now();
let fps = 60;
let ready = false;
let dirty = true;

function render() {
  controls.update();
  placeBubble();
  syncHudState();
  renderer.render(scene, camera);
}

function frame(now: number) {
  const real = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (real > 0) fps += (1 / real - fps) * 0.05;
  trackFace(now);
  if (!paused) animator.update(TEST ? FIXED_DT : real);
  // A paused test page draws once per frame at most, after a test steps time or changes the view.
  // Software WebGL is slow: a draw per step would queue seconds of GPU work for the next test.
  if (!(TEST && paused) || dirty) render();
  dirty = false;
  if (!ready) {
    finishLoading();
    requestAnimationFrame(() => performance.mark('shiori:first-frame'));
  }
  ready = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ───────────── Test hooks (only with ?test) ─────────────
function advance(seconds: number) {
  for (let i = 0, n = Math.round(seconds / FIXED_DT); i < n; i++) animator.update(FIXED_DT);
  dirty = true;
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
  const bounds = { left: 1, right: 0, top: 1, bottom: 0 };
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    if (a < 250) continue;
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
  return {
    coverage: covered / total,
    grey: grey / total,
    red: red / total,
    dark: dark / total,
    white: white / total,
    bounds,
  };
}

if (TEST) {
  const worldPositions = (nodes: Record<string, THREE.Object3D>) =>
    Object.fromEntries(
      Object.entries(nodes).map(([name, node]) => [name, node.getWorldPosition(new THREE.Vector3()).toArray()]),
    );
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
      /** Overlap per chain end, and the current VRM expression weights. */
      get springPenetrations() {
        return shiori.springs.penetrations();
      },
      get tracking() {
        return {
          state: cameraState,
          weight: animator.trackingWeight,
          face: lastFace,
          mirror: rig.mirror,
          delegate: tracker?.delegate ?? null,
          ms: tracker?.ms ?? 0,
        };
      },
      /** Sends a camera face straight to the animator, as the tracker does (null: face lost). */
      track: (face: TrackedFace | null) => animator.setTracking(face),
      get vrmExpressions() {
        const em = shiori.vrm.expressionManager;
        return em ? Object.fromEntries(em.expressions.map((e) => [e.expressionName, e.weight])) : null;
      },
      get springPenetration() {
        return shiori.springs.maxPenetration();
      },
      get bubble() {
        return bubble.hidden ? null : bubble.textContent;
      },
      actions: Object.keys(actions),
      play: (name: string) => animator.play(name),
      setExpression: (name: string) => { const ok = animator.setExpression(name); syncHudState(); return ok; },
      blink: () => animator.forceBlink(),
      lookAt: (x: number, y: number) => animator.setLook(x, y),
      pause: (value = true) => (paused = value),
      advance,
      setTime: (t: number) => {
        paused = true;
        animator.play(animator.current);
        advance(t);
      },
      setView: (name: string) => {
        if (views[name]) {
          currentViewName = name;
          view = views[name];
        }
        frameView();
        syncHudState();
        dirty = true;
      },
      setCamera: (pos: [number, number, number], target: [number, number, number]) => {
        controls.target.set(...target);
        camera.position.set(...pos);
        controls.update();
        dirty = true;
      },
      handBookDebug: () => {
        shiori.root.updateMatrixWorld(true);
        const h = shiori.vrm.humanoid;
        const bookNode = shiori.vrm.scene.getObjectByName('J_Adj_L_Book');
        const names = [
          'leftHand',
          'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal',
          'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
          'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal',
          'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
          'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
        ] as const;
        const pts: Record<string, number[]> = {};
        for (const n of names) {
          const nd = h.getNormalizedBoneNode(n);
          if (nd) pts[n] = nd.getWorldPosition(new THREE.Vector3()).toArray();
        }
        if (bookNode) {
          pts.bookOrigin = bookNode.getWorldPosition(new THREE.Vector3()).toArray();
          const m = bookNode.matrixWorld;
          // Book local axes in glTF (bone was built with rz90 on glTF book coords, let's also return matrixWorld)
          pts.bookMat = m.toArray();
        }
        return pts;
      },
      pixelStats,
    },
  });
}
