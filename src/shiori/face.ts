import * as THREE from 'three';

export type EyeShape = 'normal' | 'happy' | 'surprised' | 'closed' | 'smug';
export type MouthShape = 'smile' | 'open' | 'o' | 'flat' | 'smirk';

export interface FaceState {
  eyeOpen: number; // 0 closed .. 1 open (used by blinking)
  eye: EyeShape;
  mouth: MouthShape;
  mouthOpen: number; // 0..1, for talking / lip sync
  blush: number; // 0..1
  lookX: number; // -1..1 iris offset, viewer-left to viewer-right
  lookY: number; // -1..1 iris offset, down to up
}

export const expressions: Record<string, Partial<FaceState>> = {
  calm: { eye: 'normal', mouth: 'smile', blush: 0 },
  happy: { eye: 'happy', mouth: 'open', blush: 0.6 },
  smug: { eye: 'smug', mouth: 'smirk', blush: 0.15 },
  surprised: { eye: 'surprised', mouth: 'o', blush: 0.2 },
  shy: { eye: 'normal', mouth: 'flat', blush: 1 },
  sleepy: { eye: 'closed', mouth: 'flat', blush: 0 },
};

const SIZE = 1024;
const EYE_Y = 548;
const EYE_DX = 185;
const MOUTH_Y = 772;
const MOUTH_SCALE = 1.7; // the mouth must read at full-body distance
const EYE_SCALE = 1.5; // big anime eyes: about a quarter of the face width

/**
 * The face is drawn by code onto a canvas, like a 2D anime face sheet,
 * and mapped onto the front of the head. Changing expression = redrawing.
 */
export class Face {
  readonly texture: THREE.CanvasTexture;
  readonly state: FaceState = { eyeOpen: 1, eye: 'normal', mouth: 'smile', mouthOpen: 0, blush: 0, lookX: 0, lookY: 0 };
  private ctx: CanvasRenderingContext2D;
  private lastKey = '';

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.redraw(true);
  }

  set(expr: Partial<FaceState>) {
    Object.assign(this.state, expr);
  }

  redraw(force = false) {
    const s = this.state;
    const key = [s.eye, s.mouth, s.eyeOpen.toFixed(2), s.mouthOpen.toFixed(2), s.blush.toFixed(2), s.lookX.toFixed(2), s.lookY.toFixed(2)].join('|');
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    if (s.blush > 0) this.drawBlush(s.blush);
    // Her right eye (viewer-left) is the visible one; the other sits under the bangs.
    for (const side of [-1, 1]) {
      const cx = SIZE / 2 + side * EYE_DX;
      c.save();
      c.translate(cx, EYE_Y);
      c.scale(EYE_SCALE, EYE_SCALE);
      c.translate(-cx, -EYE_Y);
      this.drawEye(cx, side);
      c.restore();
    }
    this.drawBrows();
    this.drawNoseBandage();
    c.save();
    c.translate(SIZE / 2, MOUTH_Y);
    c.scale(MOUTH_SCALE, MOUTH_SCALE);
    c.translate(-SIZE / 2, -MOUTH_Y);
    this.drawMouth();
    c.restore();
    this.texture.needsUpdate = true;
  }

  private drawBlush(a: number) {
    const c = this.ctx;
    for (const side of [-1, 1]) {
      const g = c.createRadialGradient(SIZE / 2 + side * 200, 660, 5, SIZE / 2 + side * 200, 660, 80);
      g.addColorStop(0, `rgba(240,120,130,${0.55 * a})`);
      g.addColorStop(1, 'rgba(240,120,130,0)');
      c.fillStyle = g;
      c.fillRect(SIZE / 2 + side * 200 - 90, 570, 180, 180);
    }
    c.strokeStyle = `rgba(200,80,90,${0.6 * a})`;
    c.lineWidth = 4;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const x = SIZE / 2 + side * 200 - 30 + i * 22;
        c.beginPath();
        c.moveTo(x + 10, 642);
        c.lineTo(x - 2, 672);
        c.stroke();
      }
    }
  }

  private drawEye(cx: number, side: number) {
    const c = this.ctx;
    const s = this.state;
    const open = s.eye === 'closed' ? 0 : s.eyeOpen;
    c.lineCap = 'round';
    c.lineJoin = 'round';

    if (s.eye === 'happy') {
      // ^ ^ shaped closed-happy eye
      c.strokeStyle = '#1d1d22';
      c.lineWidth = 16;
      c.beginPath();
      c.moveTo(cx - 70, EYE_Y + 20);
      c.quadraticCurveTo(cx, EYE_Y - 60, cx + 70, EYE_Y + 20);
      c.stroke();
      return;
    }
    if (open < 0.15) {
      c.strokeStyle = '#1d1d22';
      c.lineWidth = 14;
      c.beginPath();
      c.moveTo(cx - 75, EYE_Y + 5);
      c.quadraticCurveTo(cx, EYE_Y + 40, cx + 75, EYE_Y + 5);
      c.stroke();
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(cx + side * 75, EYE_Y + 5);
      c.lineTo(cx + side * 92, EYE_Y - 8);
      c.stroke();
      return;
    }

    const big = s.eye === 'surprised' ? 1.12 : 1;
    const hw = 78 * big;
    const hTop = 70 * open * big;
    const hBot = 56 * open * big;
    const lidDrop = s.eye === 'smug' ? 0.46 : 0; // half-lidded smug look
    const top = EYE_Y - hTop + hTop * lidDrop * 2;

    // Sclera shape
    c.save();
    c.beginPath();
    c.moveTo(cx - hw, EYE_Y);
    c.bezierCurveTo(cx - hw * 0.6, top, cx + hw * 0.6, top, cx + hw, EYE_Y - 10);
    c.bezierCurveTo(cx + hw * 0.7, EYE_Y + hBot, cx - hw * 0.7, EYE_Y + hBot, cx - hw, EYE_Y);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.fill();
    c.clip();

    // Red iris with concentric rings (her target-like eye)
    const ix = cx + s.lookX * 26;
    const iy = EYE_Y + 4 - s.lookY * 18;
    const ir = (s.eye === 'surprised' ? 44 : 54) * 1;
    const irY = ir * 1.18;
    const grad = c.createRadialGradient(ix, iy - 12, 4, ix, iy, irY);
    grad.addColorStop(0, '#ff6a6a');
    grad.addColorStop(0.55, '#c4202c');
    grad.addColorStop(1, '#5a0c14');
    c.fillStyle = grad;
    c.beginPath();
    c.ellipse(ix, iy, ir, irY, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#3a060c';
    c.lineWidth = 5;
    c.stroke();
    c.strokeStyle = 'rgba(255,170,170,0.8)';
    c.lineWidth = 4;
    c.beginPath();
    c.ellipse(ix, iy + 4, ir * 0.62, irY * 0.62, 0, 0, Math.PI * 2);
    c.stroke();
    // pupil
    c.fillStyle = '#2a0408';
    c.beginPath();
    c.ellipse(ix, iy + 2, ir * 0.3, irY * 0.34, 0, 0, Math.PI * 2);
    c.fill();
    // highlights
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.ellipse(ix - ir * 0.15, iy - irY * 0.35, 13, 15, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.ellipse(ix + ir * 0.35, iy + irY * 0.4, 6, 6, 0, 0, Math.PI * 2);
    c.fill();
    // upper lid shadow on the eyeball
    c.fillStyle = 'rgba(120,120,150,0.25)';
    c.fillRect(cx - hw, top - 5, hw * 2, 26);
    c.restore();

    // Upper lash line: thick with a flick at the outer corner
    c.strokeStyle = '#1b1b20';
    c.lineWidth = 15;
    c.beginPath();
    c.moveTo(cx - hw - 4, EYE_Y + 6);
    c.bezierCurveTo(cx - hw * 0.6, top - 4, cx + hw * 0.6, top - 4, cx + hw + 4, EYE_Y - 12);
    c.stroke();
    c.lineWidth = 8;
    c.beginPath();
    const ox = cx + side * (hw + 2);
    c.moveTo(ox, EYE_Y - 8 * (side > 0 ? 1 : -0.2));
    c.lineTo(ox + side * 22, EYE_Y - 26);
    c.stroke();
    // lower lash
    c.lineWidth = 4;
    c.strokeStyle = '#5a3c40';
    c.beginPath();
    c.moveTo(cx - hw * 0.55, EYE_Y + hBot * 0.95);
    c.quadraticCurveTo(cx, EYE_Y + hBot * 1.12, cx + hw * 0.55, EYE_Y + hBot * 0.9);
    c.stroke();
  }

  private drawBrows() {
    const c = this.ctx;
    const s = this.state;
    c.strokeStyle = '#7a7a82';
    c.lineWidth = 8;
    const lift = s.eye === 'surprised' ? -22 : s.eye === 'smug' ? 24 : 0;
    for (const side of [-1, 1]) {
      const cx = SIZE / 2 + side * EYE_DX;
      c.beginPath();
      c.moveTo(cx - 60, EYE_Y - 150 + lift);
      c.quadraticCurveTo(cx, EYE_Y - 170 + lift, cx + 60, EYE_Y - 154 + lift + (s.eye === 'smug' ? -side * 16 : 0));
      c.stroke();
    }
  }

  private drawNoseBandage() {
    // The small plaster across her nose from the comic panel.
    const c = this.ctx;
    // A white diamond with a bold outline, a little toward the visible eye.
    const x = SIZE / 2 - 12;
    const y = 652;
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI / 4 - 0.12);
    c.fillStyle = '#fffdf8';
    c.strokeStyle = '#2a2a2e';
    c.lineWidth = 9;
    c.lineJoin = 'round';
    c.beginPath();
    c.roundRect(-36, -36, 72, 72, 8);
    c.fill();
    c.stroke();
    c.restore();
  }

  private drawMouth() {
    const c = this.ctx;
    const s = this.state;
    const x = SIZE / 2;
    const y = MOUTH_Y;
    c.strokeStyle = '#3a2528';
    c.lineWidth = 6;
    c.lineCap = 'round';
    const talk = s.mouthOpen;
    if (s.mouth === 'open' || talk > 0.05) {
      const h = s.mouth === 'open' ? 34 : 10 + 30 * talk;
      c.fillStyle = '#9b3a44';
      c.beginPath();
      c.moveTo(x - 34, y - 6);
      c.quadraticCurveTo(x, y - 2, x + 34, y - 6);
      c.quadraticCurveTo(x, y + h, x - 34, y - 6);
      c.fill();
      c.stroke();
      c.fillStyle = '#e88a95';
      c.beginPath();
      c.ellipse(x, y + h * 0.55, 14, h * 0.25, 0, 0, Math.PI * 2);
      c.fill();
      return;
    }
    c.beginPath();
    if (s.mouth === 'o') {
      c.fillStyle = '#9b3a44';
      c.ellipse(x, y + 6, 16, 20, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    } else if (s.mouth === 'flat') {
      c.moveTo(x - 22, y);
      c.lineTo(x + 22, y);
      c.stroke();
    } else if (s.mouth === 'smirk') {
      c.moveTo(x - 30, y + 2);
      c.quadraticCurveTo(x, y + 12, x + 34, y - 10);
      c.stroke();
    } else {
      c.moveTo(x - 34, y - 4);
      c.quadraticCurveTo(x, y + 18, x + 34, y - 4);
      c.stroke();
    }
  }
}
