import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Animator } from './animator';
import { actions } from './actions';
import { loadShiori } from './model';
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

// ───────────── UI: crisp SVG action icons, dock, HUD, and speech bubble ─────────────
const ACTION_ICONS: Record<string, string> = {
  wave: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 11.5V6.5a1.2 1.2 0 1 1 2.4 0v3.5m0-3.5V4.8a1.2 1.2 0 1 1 2.4 0v5.2m0-4.5a1.2 1.2 0 1 1 2.4 0v4.8m0-3.2a1.2 1.2 0 1 1 2.4 0v4.4c0 3.2-2.2 5.2-5 5.2-2.5 0-4.4-1.5-5.3-3.9l-1-2.5a1.2 1.2 0 0 1 2.1-1.1l1.2 1.8"/></svg>',
  bow: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="5.5" r="2.5"/><path d="M4.5 15.5c1-3.4 3.1-5 5.5-5s4.5 1.6 5.5 5"/><path d="M7.5 15.5h5"/></svg>',
  peek: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 10s2.8-4.5 7.5-4.5S17.5 10 17.5 10s-2.8 4.5-7.5 4.5S2.5 10 2.5 10Z"/><circle cx="10" cy="10" r="2.2"/></svg>',
  read: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.2A2.2 2.2 0 0 1 5.2 3H10v13.5H5.2A2.2 2.2 0 0 0 3 18.5V5.2Z"/><path d="M17 5.2A2.2 2.2 0 0 0 14.8 3H10v13.5h4.8a2.2 2.2 0 0 1 2.2 2V5.2Z"/></svg>',
  twirl: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 7.5A6 6 0 1 0 16 11"/><path d="M13.5 7.5h2.5V5"/></svg>',
  jump: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3l1.8 4.4L16.5 9l-4.7 1.6L10 15l-1.8-4.4L3.5 9l4.7-1.6L10 3Z"/></svg>',
  think: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7.6 7.5a2.6 2.6 0 0 1 4.9 1.2c0 1.6-2.5 2-2.5 3.6"/><circle cx="10" cy="15.3" r="0.8" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="7.5"/></svg>',
};

const ACTION_LABELS: Record<string, string> = {
  wave: 'Wave',
  bow: 'Bow',
  peek: 'Peek',
  read: 'Read',
  twirl: 'Twirl',
  jump: 'Hop',
  think: 'Think',
};

const animator = new Animator(shiori, random, !params.has('still'));
const bubble = document.querySelector<HTMLDivElement>('#bubble')!;
animator.onSay = (text) => {
  bubble.hidden = text === null;
  if (text !== null) bubble.textContent = text;
};

const nav = document.querySelector<HTMLElement>('#actions')!;
const actionButtons = new Map<string, HTMLButtonElement>();
for (const [name, action] of Object.entries(actions)) {
  if (action.hidden) continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = name;
  const icon = ACTION_ICONS[name];
  const cleanLabel = ACTION_LABELS[name] ?? action.label.replace(/^\S+\s+/, '');
  if (icon) {
    const iconSpan = document.createElement('span');
    iconSpan.className = 'act-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.innerHTML = icon;
    const textSpan = document.createElement('span');
    textSpan.textContent = cleanLabel;
    button.append(iconSpan, textSpan);
  } else {
    button.textContent = cleanLabel;
  }
  button.addEventListener('click', () => {
    animator.play(name);
    syncHudState();
  });
  nav.append(button);
  actionButtons.set(name, button);
}

// Wire top-right view switcher & expression switcher
document.querySelectorAll<HTMLButtonElement>('#view-switch button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const v = btn.dataset.view;
    if (v && views[v]) {
      currentViewName = v;
      view = views[v];
      frameView();
    }
  });
});

document.querySelectorAll<HTMLButtonElement>('#expr-switch button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const expr = btn.dataset.expr;
    if (expr) {
      animator.setExpression(expr);
      syncHudState();
    }
  });
});

let lastHudAction = '';
let lastHudExpr = '';
function syncHudState() {
  if (animator.current !== lastHudAction) {
    lastHudAction = animator.current;
    for (const [name, btn] of actionButtons) {
      btn.classList.toggle('is-playing', name === lastHudAction);
    }
  }
  if (animator.expressionName !== lastHudExpr) {
    lastHudExpr = animator.expressionName;
    document.querySelectorAll<HTMLButtonElement>('#expr-switch button').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.expr === lastHudExpr);
    });
  }
}

const headWorld = new THREE.Vector3();
function placeBubble() {
  if (bubble.hidden) return;
  shiori.bones.head.getWorldPosition(headWorld);
  headWorld.y += 0.34;
  headWorld.project(camera);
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
  if (raycaster.intersectObjects(shiori.pickables, false).length > 0) animator.play('poke');
});

// ───────────── Camera mode: the visitor's face moves her head, eyes and mouth ─────────────
const cameraToggle = document.querySelector<HTMLButtonElement>('#camera-toggle')!;
const cameraSheet = document.querySelector<HTMLElement>('#camera-sheet')!;
const cameraPanel = document.querySelector<HTMLElement>('#camera-panel')!;
const cameraVideo = document.querySelector<HTMLVideoElement>('#camera-video')!;
const cameraStatus = document.querySelector<HTMLElement>('#camera-status')!;
const mirrorButton = cameraPanel.querySelector<HTMLButtonElement>('[data-camera="mirror"]')!;

type CameraState = 'off' | 'opening' | 'loading' | 'searching' | 'calibrating' | 'tracking' | 'error';
const CAMERA_TEXT: Record<Exclude<CameraState, 'off' | 'error'>, string> = {
  opening: 'Đang mở camera…',
  loading: 'Đang tải bộ nhận diện khuôn mặt…',
  searching: 'Chưa thấy khuôn mặt. Nhìn vào camera nhé.',
  calibrating: 'Giữ đầu thẳng một chút…',
  tracking: 'Shiori đang bắt chước bạn',
};
const PROBLEM_TEXT: Record<CameraProblem | 'tracker', string> = {
  denied: 'Camera bị chặn. Shiori nhìn theo con trỏ. Bật lại trong cài đặt trang.',
  missing: 'Không tìm thấy camera. Shiori nhìn theo con trỏ.',
  busy: 'Camera đang được ứng dụng khác dùng. Đóng ứng dụng đó rồi thử lại.',
  insecure: 'Camera chỉ chạy trên trang HTTPS.',
  failed: 'Không bật được camera. Shiori nhìn theo con trỏ.',
  tracker: 'Không tải được bộ nhận diện khuôn mặt. Kiểm tra mạng rồi thử lại.',
};

const rig = new FaceRig();
let cameraState: CameraState = 'off';
let cameraStream: MediaStream | null = null;
let tracker: FaceTracker | null = null;
let lastFace: TrackedFace | null = null;
let missedFaces = 0;
// Each start gets a number, so a Stop during the slow start wins over the start.
let cameraRun = 0;

function setCameraState(state: CameraState, text = '') {
  cameraState = state;
  cameraPanel.hidden = state === 'off';
  cameraPanel.dataset.state = state;
  cameraToggle.setAttribute('aria-pressed', String(state !== 'off' && state !== 'error'));
  if (state !== 'off') cameraStatus.textContent = state === 'error' ? text : CAMERA_TEXT[state];
}

function setMirror(on: boolean) {
  rig.mirror = on;
  cameraPanel.classList.toggle('is-mirrored', on);
  mirrorButton.setAttribute('aria-pressed', String(on));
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
  cameraSheet.hidden = true;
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

cameraToggle.addEventListener('click', () => {
  if (cameraState === 'off' || cameraState === 'error') {
    cameraPanel.hidden = true;
    cameraSheet.hidden = false;
    cameraSheet.querySelector<HTMLButtonElement>('.sheet-start')!.focus();
  } else {
    stopCamera();
  }
});
cameraSheet.querySelector('.sheet-start')!.addEventListener('click', startCamera);
cameraSheet.querySelector('.sheet-cancel')!.addEventListener('click', () => {
  cameraSheet.hidden = true;
  cameraToggle.focus();
});
cameraSheet.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cameraSheet.querySelector<HTMLButtonElement>('.sheet-cancel')!.click();
});
cameraPanel.querySelector('[data-camera="stop"]')!.addEventListener('click', stopCamera);
cameraPanel.querySelector('[data-camera="recenter"]')!.addEventListener('click', () => rig.recenter());
mirrorButton.addEventListener('click', () => {
  setMirror(!rig.mirror);
  // The neutral pose was measured in the other mirror mode.
  rig.recenter();
});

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
      pixelStats,
    },
  });
}
