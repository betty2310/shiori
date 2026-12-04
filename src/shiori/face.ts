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
  happy: { eye: 'happy', mouth: 'open', blush: 0.65 },
  smug: { eye: 'smug', mouth: 'smirk', blush: 0.2 },
  surprised: { eye: 'surprised', mouth: 'o', blush: 0.25 },
  shy: { eye: 'normal', mouth: 'flat', blush: 1 },
  sleepy: { eye: 'closed', mouth: 'flat', blush: 0.1 },
};

const SIZE = 1024;
const EYE_Y = 564;
const EYE_DX = 202;
const MOUTH_Y = 796;
const MOUTH_SCALE = 1.62;
const EYE_SCALE = 1.68;

/**
 * The face is drawn procedurally onto a high-res 1024x1024 canvas, modeled directly
 * after refs/comic.png and the eye detail inset in refs/fullbody.png.
 */
export class Face {
  readonly texture: THREE.CanvasTexture;
  readonly state: FaceState = {
    eyeOpen: 1,
    eye: 'normal',
    mouth: 'smile',
    mouthOpen: 0,
    blush: 0,
    lookX: 0,
    lookY: 0,
  };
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
    const key = [
      s.eye,
      s.mouth,
      s.eyeOpen.toFixed(2),
      s.mouthOpen.toFixed(2),
      s.blush.toFixed(2),
      s.lookX.toFixed(2),
      s.lookY.toFixed(2),
    ].join('|');
    if (!force && key === this.lastKey) return;
    this.lastKey = key;

    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);

    // Subtle soft anime ambient blush (warm peach-rose glow on cheeks even when calm)
    this.drawCheekBlush(s.blush);
    // Subtle cast shadow under the sweeping bang across the forehead/right cheek
    this.drawHairShadow();

    // Draw both eyes: side = -1 is her right eye (viewer-left, visible), side = +1 sits under the curtain bang.
    for (const side of [-1, 1] as const) {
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

  private drawHairShadow() {
    const c = this.ctx;
    c.save();
    const g = c.createLinearGradient(SIZE * 0.44, 240, SIZE * 0.68, 700);
    g.addColorStop(0, 'rgba(128, 118, 142, 0.14)');
    g.addColorStop(0.55, 'rgba(128, 118, 142, 0.06)');
    g.addColorStop(1, 'rgba(128, 118, 142, 0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(SIZE * 0.42, 160);
    c.quadraticCurveTo(SIZE * 0.56, 460, SIZE * 0.88, 720);
    c.lineTo(SIZE, 720);
    c.lineTo(SIZE, 160);
    c.closePath();
    c.fill();
    c.restore();
  }

  private drawCheekBlush(blush: number) {
    const c = this.ctx;
    const intensity = 0.34 + 0.66 * blush;
    for (const side of [-1, 1] as const) {
      const bx = SIZE / 2 + side * 228;
      const by = 696;
      const rx = 124;
      const ry = 72;
      c.save();
      c.translate(bx, by);
      c.scale(1, ry / rx);
      const g = c.createRadialGradient(0, 0, 6, 0, 0, rx);
      g.addColorStop(0, `rgba(247, 136, 138, ${0.44 * intensity})`);
      g.addColorStop(0.55, `rgba(248, 156, 150, ${0.22 * intensity})`);
      g.addColorStop(1, 'rgba(248, 156, 150, 0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, rx, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    if (blush >= 0.35) {
      const ha = THREE.MathUtils.clamp((blush - 0.3) / 0.7, 0, 1);
      c.save();
      c.strokeStyle = `rgba(216, 86, 98, ${0.52 * ha})`;
      c.lineWidth = 4.2;
      c.lineCap = 'round';
      for (const side of [-1, 1] as const) {
        const baseX = SIZE / 2 + side * 224;
        for (let i = -1; i <= 1; i++) {
          const x = baseX + i * 24;
          c.beginPath();
          c.moveTo(x + 9, 678);
          c.lineTo(x - 4, 708);
          c.stroke();
        }
      }
      c.restore();
    }
  }

  private drawEye(cx: number, side: -1 | 1) {
    const c = this.ctx;
    const s = this.state;
    const open = s.eye === 'closed' ? 0 : s.eyeOpen;
    c.lineCap = 'round';
    c.lineJoin = 'round';

    const out = side;
    const inn = -side;

    if (s.eye === 'happy') {
      c.save();
      c.strokeStyle = '#1e1a20';
      c.lineWidth = 14;
      c.beginPath();
      c.moveTo(cx + inn * 66, EYE_Y + 14);
      c.quadraticCurveTo(cx + out * 4, EYE_Y - 52, cx + out * 74, EYE_Y + 12);
      c.stroke();
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(cx + out * 68, EYE_Y + 6);
      c.lineTo(cx + out * 86, EYE_Y - 4);
      c.stroke();
      c.restore();
      return;
    }

    if (open < 0.15) {
      c.save();
      c.strokeStyle = '#1e1a20';
      c.lineWidth = 12;
      c.beginPath();
      c.moveTo(cx + inn * 68, EYE_Y + 4);
      c.quadraticCurveTo(cx, EYE_Y + 34, cx + out * 74, EYE_Y + 2);
      c.stroke();
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(cx + out * 68, EYE_Y + 3);
      c.lineTo(cx + out * 88, EYE_Y - 8);
      c.stroke();
      c.restore();
      return;
    }

    const big = s.eye === 'surprised' ? 1.1 : 1;
    const hw = 86 * big;
    const hTop = 69 * open * big;
    const hBot = 53 * open * big;
    const lidDrop = s.eye === 'smug' ? 0.44 : 0;
    const topY = EYE_Y - hTop + hTop * lidDrop * 1.85;

    const innerX = cx + inn * (hw * 0.92);
    const innerY = EYE_Y + 6;
    const outerX = cx + out * hw;
    const outerY = EYE_Y - 10;

    c.save();
    c.beginPath();
    c.moveTo(innerX, innerY);
    c.bezierCurveTo(
      cx + inn * hw * 0.45,
      topY - 4,
      cx + out * hw * 0.55,
      topY - 8,
      outerX,
      outerY,
    );
    c.bezierCurveTo(
      cx + out * hw * 0.68,
      EYE_Y + hBot * 0.98,
      cx + inn * hw * 0.48,
      EYE_Y + hBot * 1.02,
      innerX,
      innerY,
    );
    c.closePath();

    c.fillStyle = '#ffffff';
    c.fill();
    c.clip();

    const scleraGrad = c.createLinearGradient(cx, topY, cx, EYE_Y + hBot);
    scleraGrad.addColorStop(0, 'rgba(182, 174, 200, 0.32)');
    scleraGrad.addColorStop(0.28, 'rgba(225, 222, 236, 0.08)');
    scleraGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    c.fillStyle = scleraGrad;
    c.fillRect(cx - hw - 10, topY - 20, hw * 2 + 20, hTop + hBot + 40);

    // ─── Multi-layered Shirogane Shiori Crimson Iris ───
    const ix = cx + s.lookX * 26 + inn * 2;
    const iy = EYE_Y + 3 - s.lookY * 18;
    const irX = s.eye === 'surprised' ? 45 : 54;
    const irY = irX * 1.12;

    const irisGrad = c.createLinearGradient(ix, iy - irY, ix, iy + irY);
    irisGrad.addColorStop(0.0, '#42050f');
    irisGrad.addColorStop(0.32, '#9e0f22');
    irisGrad.addColorStop(0.68, '#da2034');
    irisGrad.addColorStop(1.0, '#f24d5d');
    c.fillStyle = irisGrad;
    c.beginPath();
    c.ellipse(ix, iy, irX, irY, 0, 0, Math.PI * 2);
    c.fill();

    // Signature luminous coral-rose lower crescent
    c.save();
    c.beginPath();
    c.ellipse(ix, iy, irX * 0.92, irY * 0.92, 0, 0, Math.PI * 2);
    c.clip();
    const glowGrad = c.createRadialGradient(ix, iy + irY * 0.56, 3, ix, iy + irY * 0.45, irX * 0.85);
    glowGrad.addColorStop(0, 'rgba(255, 214, 220, 0.96)');
    glowGrad.addColorStop(0.45, 'rgba(255, 134, 148, 0.84)');
    glowGrad.addColorStop(1, 'rgba(220, 38, 56, 0)');
    c.fillStyle = glowGrad;
    c.beginPath();
    c.ellipse(ix, iy + irY * 0.52, irX * 0.82, irY * 0.54, 0, 0, Math.PI * 2);
    c.fill();

    c.strokeStyle = 'rgba(92, 8, 20, 0.55)';
    c.lineWidth = 3.5;
    c.beginPath();
    c.ellipse(ix, iy + 2, irX * 0.64, irY * 0.64, 0, 0, Math.PI * 2);
    c.stroke();

    c.strokeStyle = 'rgba(70, 5, 16, 0.25)';
    c.lineWidth = 2.2;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      c.beginPath();
      c.moveTo(ix + Math.cos(a) * irX * 0.34, iy + Math.sin(a) * irY * 0.34);
      c.lineTo(ix + Math.cos(a) * irX * 0.88, iy + Math.sin(a) * irY * 0.88);
      c.stroke();
    }
    c.restore();

    // Outer dark maroon limbal ring
    c.strokeStyle = '#2a040a';
    c.lineWidth = 5.5;
    c.beginPath();
    c.ellipse(ix, iy, irX, irY, 0, 0, Math.PI * 2);
    c.stroke();

    // Deep crimson-black pupil
    c.fillStyle = '#2c040b';
    c.beginPath();
    c.ellipse(ix, iy - 1, irX * 0.34, irY * 0.36, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(255, 110, 125, 0.45)';
    c.lineWidth = 2.5;
    c.beginPath();
    c.ellipse(ix, iy - 1, irX * 0.38, irY * 0.40, 0, 0, Math.PI * 2);
    c.stroke();

    // Upper eyelid cast shadow
    c.fillStyle = 'rgba(45, 16, 30, 0.24)';
    c.beginPath();
    c.moveTo(innerX - 10, topY - 14);
    c.bezierCurveTo(
      cx + inn * hw * 0.4,
      topY + 24,
      cx + out * hw * 0.5,
      topY + 20,
      outerX + 10,
      outerY + 12,
    );
    c.lineTo(outerX + 10, topY - 26);
    c.lineTo(innerX - 10, topY - 26);
    c.closePath();
    c.fill();

    // Crisp Manga Specular Catchlights
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.ellipse(ix - 3, iy - 5, 10.5, 11.5, 0, 0, Math.PI * 2);
    c.fill();

    c.save();
    c.translate(ix - irX * 0.42, iy - irY * 0.42);
    c.rotate(-0.4);
    c.fillStyle = 'rgba(255, 255, 255, 0.94)';
    c.beginPath();
    c.ellipse(0, 0, 12.5, 8.5, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    c.fillStyle = 'rgba(255, 245, 248, 0.92)';
    c.beginPath();
    c.arc(ix + irX * 0.36, iy + irY * 0.36, 5.2, 0, Math.PI * 2);
    c.fill();

    c.restore(); // end sclera clip

    // ─── Sculpted Tapered Manga Upper Eyelash ───
    c.save();
    c.fillStyle = '#1b171d';
    c.beginPath();
    c.moveTo(innerX - inn * 4, innerY + 3);
    c.bezierCurveTo(
      cx + inn * hw * 0.45,
      topY - 14,
      cx + out * hw * 0.58,
      topY - 20,
      outerX + out * 16,
      outerY - 14,
    );
    c.quadraticCurveTo(outerX + out * 8, outerY + 3, outerX - out * 2, outerY + 4);
    c.bezierCurveTo(
      cx + out * hw * 0.54,
      topY - 2,
      cx + inn * hw * 0.44,
      topY - 1,
      innerX - inn * 4,
      innerY + 3,
    );
    c.closePath();
    c.fill();

    // Delicate outer lash flicks
    c.strokeStyle = '#1b171d';
    c.lineWidth = 4.2;
    c.beginPath();
    c.moveTo(outerX - out * 2, outerY - 8);
    c.quadraticCurveTo(outerX + out * 16, outerY - 14, outerX + out * 25, outerY - 24);
    c.stroke();

    c.lineWidth = 3.2;
    c.beginPath();
    c.moveTo(outerX - out * 14, topY + 6);
    c.quadraticCurveTo(outerX + out * 4, topY - 4, outerX + out * 14, topY - 14);
    c.stroke();

    // Delicate double-eyelid crease line
    c.strokeStyle = 'rgba(62, 46, 52, 0.72)';
    c.lineWidth = 3.2;
    c.beginPath();
    c.moveTo(cx + inn * hw * 0.72, topY - 17);
    c.bezierCurveTo(
      cx + inn * hw * 0.2,
      topY - 29,
      cx + out * hw * 0.42,
      topY - 31,
      outerX - out * 4,
      outerY - 19,
    );
    c.stroke();

    // Crisp, thin lower lash line hugging the lower sclera cleanly
    c.strokeStyle = '#2a1e24';
    c.lineWidth = 4.2;
    c.beginPath();
    c.moveTo(cx + inn * hw * 0.34, EYE_Y + hBot * 0.96);
    c.quadraticCurveTo(cx + out * hw * 0.25, EYE_Y + hBot * 1.01, outerX - out * 6, outerY + 14);
    c.stroke();
    c.restore();
  }

  private drawBrows() {
    const c = this.ctx;
    const s = this.state;
    c.save();
    c.strokeStyle = '#4a4654';
    c.lineWidth = 6.2;
    c.lineCap = 'round';
    const lift = s.eye === 'surprised' ? -22 : s.eye === 'smug' ? 18 : s.eye === 'happy' ? -10 : 0;
    for (const side of [-1, 1] as const) {
      const cx = SIZE / 2 + side * EYE_DX;
      const out = side;
      const inn = -side;
      const innerLift = s.eye === 'smug' ? 18 : s.blush >= 0.8 ? -14 : 0;
      const outerLift = s.eye === 'smug' ? -14 : s.blush >= 0.8 ? 14 : 6;
      c.beginPath();
      c.moveTo(cx + inn * 74, EYE_Y - 136 + lift + innerLift);
      c.quadraticCurveTo(cx + out * 4, EYE_Y - 160 + lift, cx + out * 84, EYE_Y - 138 + lift + outerLift);
      c.stroke();
    }
    c.restore();
  }

  private drawNoseBandage() {
    // Crisp signature white diamond plaster across her nose (refs/comic.png)
    const c = this.ctx;
    const x = SIZE / 2 - 4;
    const y = 690;
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI / 4);
    c.fillStyle = 'rgba(82, 52, 56, 0.15)';
    c.beginPath();
    c.roundRect(-27, -23, 58, 58, 5);
    c.fill();
    c.fillStyle = '#fffdf9';
    c.strokeStyle = '#201c22';
    c.lineWidth = 7.5;
    c.lineJoin = 'round';
    c.beginPath();
    c.roundRect(-28, -28, 56, 56, 5);
    c.fill();
    c.stroke();
    c.restore();
  }

  private drawMouth() {
    const c = this.ctx;
    const s = this.state;
    const x = SIZE / 2;
    const y = MOUTH_Y;
    c.strokeStyle = '#2b1e22';
    c.lineWidth = 4.6;
    c.lineCap = 'round';
    c.lineJoin = 'round';

    const talk = s.mouthOpen;
    if (s.mouth === 'open' || talk > 0.05) {
      const h = s.mouth === 'open' ? 30 : 9 + 26 * talk;
      c.fillStyle = '#9e3c48';
      c.beginPath();
      c.moveTo(x - 30, y - 5);
      c.quadraticCurveTo(x, y - 1, x + 30, y - 5);
      c.quadraticCurveTo(x, y + h, x - 30, y - 5);
      c.fill();
      c.stroke();
      c.fillStyle = '#ee8e9a';
      c.beginPath();
      c.ellipse(x, y + h * 0.56, 13, h * 0.24, 0, 0, Math.PI * 2);
      c.fill();
      return;
    }

    c.beginPath();
    if (s.mouth === 'o') {
      c.fillStyle = '#a8414e';
      c.ellipse(x, y + 4, 13, 16, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    } else if (s.mouth === 'flat') {
      c.moveTo(x - 20, y + 1);
      c.quadraticCurveTo(x, y + 4, x + 20, y + 1);
      c.stroke();
    } else if (s.mouth === 'smirk') {
      c.moveTo(x - 26, y + 2);
      c.quadraticCurveTo(x + 2, y + 10, x + 32, y - 9);
      c.stroke();
    } else {
      c.moveTo(x - 28, y - 3);
      c.quadraticCurveTo(x, y + 12, x + 28, y - 3);
      c.stroke();
    }
  }
}
