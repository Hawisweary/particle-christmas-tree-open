/**
 * 跟着身体动的特效：比较前后两帧的人像抠图，动得越厉害，冒出来的雪、礼花、星尘越多。
 * 粒子坐标用摄像头画面比例（已镜像，和取景框一致），拍照时整份存进照片，成片里定格。
 */
import type { Mask } from './cam.ts';
import type { Move, Rect } from './options.ts';

export type PartKind = 'snow' | 'paper' | 'ribbon' | 'dust';
export interface Part {
  k: PartKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 大小，占画面高度的比例 */
  s: number;
  r: number;
  vr: number;
  c: string;
  age: number;
  life: number;
}

const GW = 48;
const CONFETTI = ['#ff5f6d', '#ffd36b', '#7fd8ff', '#9cff8f', '#ff9bd2', '#ffffff'];
const MAX = 520;

export class Body {
  /** 动作强度，0 到 1 */
  energy = 0;
  parts: Part[] = [];
  private prev: Float32Array | null = null;
  private gh = 27;
  private aspect = 16 / 9;
  /** 正在动的边缘点、轮廓点，画面比例坐标（已镜像） */
  private moving: [number, number][] = [];
  private edge: [number, number][] = [];
  private emitAcc = 0;
  private idleAcc = 0;

  update(m: Mask) {
    this.aspect = m.w / m.h;
    const gh = Math.max(8, Math.round(GW / this.aspect));
    const cur = new Float32Array(GW * gh);
    for (let j = 0; j < gh; j++)
      for (let i = 0; i < GW; i++) {
        const x = Math.min(m.w - 1, Math.floor(((i + 0.5) / GW) * m.w));
        const y = Math.min(m.h - 1, Math.floor(((j + 0.5) / gh) * m.h));
        cur[j * GW + i] = m.data[y * m.w + x]! / 255;
      }
    const prev = this.prev && this.gh === gh ? this.prev : null;
    this.prev = cur;
    this.gh = gh;
    let diff = 0;
    let area = 0;
    this.moving = [];
    this.edge = [];
    for (let j = 0; j < gh; j++)
      for (let i = 0; i < GW; i++) {
        const v = cur[j * GW + i]!;
        // 摄像头画面没镜像，这里翻成和取景框一样
        const [x, y] = [1 - (i + 0.5) / GW, (j + 0.5) / gh];
        if (v > 0.5) {
          area++;
          const n = [cur[j * GW + i - 1], cur[j * GW + i + 1], cur[(j - 1) * GW + i], cur[(j + 1) * GW + i]];
          if (n.some((q) => q !== undefined && q < 0.5)) this.edge.push([x, y]);
        }
        if (prev) {
          const d = Math.abs(v - prev[j * GW + i]!);
          diff += d;
          if (d > 0.35) this.moving.push([x, y]);
        }
      }
    if (!prev) return;
    const raw = Math.min(1, (diff / Math.max(area, GW * gh * 0.05)) * 3.2);
    this.energy += (raw - this.energy) * (raw > this.energy ? 0.55 : 0.12);
  }

  /** 发光描边的亮度 */
  get glow() {
    return 0.3 + 0.85 * this.energy;
  }

  clear() {
    this.parts = [];
    this.energy = 0;
    this.prev = null;
    this.moving = [];
    this.edge = [];
  }

  private spot(list: [number, number][]): [number, number] | null {
    return list.length ? list[Math.floor(Math.random() * list.length)]! : null;
  }

  private add(p: Omit<Part, 'age' | 'r' | 'vr'> & Partial<Part>) {
    if (this.parts.length >= MAX) this.parts.shift();
    this.parts.push({ r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 8, age: 0, ...p });
  }

  private emit(move: Move, fromMoving: boolean) {
    const R = Math.random;
    const src = fromMoving ? this.spot(this.moving) : this.spot(this.edge);
    const ia = 1 / this.aspect;
    if (move === 'snow') {
      if (!fromMoving || !src || R() < 0.5) {
        // 从照片上方飘下来
        this.add({ k: 'snow', x: R(), y: -0.03, vx: (R() - 0.5) * 0.03, vy: 0.07 + R() * 0.09, s: 0.006 + Math.pow(R(), 3) * 0.016, c: '#ffffff', life: 9 });
      } else {
        // 从动的地方抖落
        this.add({ k: 'snow', x: src[0], y: src[1], vx: (R() - 0.5) * 0.25 * ia, vy: -0.08 - R() * 0.12, s: 0.005 + R() * 0.008, c: '#ffffff', life: 4 });
      }
    } else if (move === 'confetti') {
      if (!src) return;
      const a = R() * Math.PI * 2;
      const v = 0.25 + R() * 0.45;
      this.add({
        k: R() < 0.3 ? 'ribbon' : 'paper',
        x: src[0], y: src[1],
        vx: Math.cos(a) * v * ia, vy: Math.sin(a) * v - 0.25,
        s: 0.012 + R() * 0.012,
        c: CONFETTI[Math.floor(R() * CONFETTI.length)]!,
        life: 2.6 + R(),
      });
    } else if (move === 'stardust' || move === 'glow') {
      if (!src) return;
      this.add({
        k: 'dust', x: src[0] + (R() - 0.5) * 0.02, y: src[1] + (R() - 0.5) * 0.02,
        vx: (R() - 0.5) * 0.04 * ia, vy: -0.03 - R() * 0.06,
        s: 0.004 + Math.pow(R(), 4) * 0.012,
        c: R() < 0.7 ? '#ffd27a' : R() < 0.5 ? '#ffffff' : '#ff9bd2',
        life: 0.9 + R() * 0.9,
      });
    }
  }

  tick(dt: number, move: Move) {
    if (move === 'none') {
      if (this.parts.length) this.parts = [];
      return;
    }
    const e = this.energy;
    // 动作越大越多；站着不动时只有零星一点
    const rate = { snow: 18 + 260 * e, confetti: e > 0.12 ? 320 * e : 0, stardust: 420 * e, glow: 60 * e, none: 0 }[move];
    const idle = { snow: 0, confetti: 0, stardust: 10, glow: 6, none: 0 }[move];
    this.emitAcc += rate * dt;
    this.idleAcc += idle * dt;
    for (; this.emitAcc >= 1; this.emitAcc--) this.emit(move, move !== 'snow' || Math.random() < e * 1.4);
    for (; this.idleAcc >= 1; this.idleAcc--) this.emit(move, false);
    for (const p of this.parts) {
      p.age += dt;
      if (p.k === 'snow') {
        p.vy += (0.11 - p.vy) * dt * 0.9;
        p.vx += Math.sin(p.age * 1.7 + p.r) * dt * 0.02;
      } else if (p.k === 'dust') {
        p.vx *= 1 - dt * 0.6;
        p.vy -= dt * 0.01;
      } else {
        p.vx *= 1 - dt * 1.6;
        p.vy = p.vy * (1 - dt * 1.6) + dt * 0.9;
        p.vy = Math.min(p.vy, 0.32);
        p.vx += Math.sin(p.age * 6 + p.r) * dt * 0.08;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += p.vr * dt;
    }
    this.parts = this.parts.filter((p) => p.age < p.life && p.y < 1.08 && p.y > -0.2 && p.x > -0.1 && p.x < 1.1);
  }

  /** 拍照那一刻的粒子 */
  snapshot(): Part[] {
    return this.parts.map((p) => ({ ...p }));
  }
}

/** 粒子画进一格照片；换算和道具一样按"铺满居中裁切" */
export function drawParts(g: CanvasRenderingContext2D, parts: readonly Part[], sw: number, sh: number, r: Rect) {
  if (!parts.length || !sw || !sh) return;
  const k = Math.max(r.w / sw, r.h / sh);
  const ox = r.x + (r.w - sw * k) / 2;
  const oy = r.y + (r.h - sh * k) / 2;
  const H = sh * k;
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  for (const p of parts) {
    const fade = Math.min(1, p.age / 0.15, (p.life - p.age) / 0.5);
    if (fade <= 0) continue;
    const [x, y, s] = [ox + p.x * sw * k, oy + p.y * H, p.s * H];
    g.globalAlpha = fade;
    if (p.k === 'snow') {
      g.globalCompositeOperation = 'source-over';
      g.drawImage(dot('#ffffff'), x - s * 1.6, y - s * 1.6, s * 3.2, s * 3.2);
    } else if (p.k === 'dust') {
      g.globalCompositeOperation = 'lighter';
      const tw = 0.6 + 0.4 * Math.sin(p.age * 14 + p.r * 3);
      g.globalAlpha = fade * tw;
      g.drawImage(dot(p.c), x - s * 3, y - s * 3, s * 6, s * 6);
      if (s > H * 0.009) {
        g.strokeStyle = p.c;
        g.lineWidth = Math.max(1, s * 0.18);
        g.beginPath();
        g.moveTo(x - s * 3, y);
        g.lineTo(x + s * 3, y);
        g.moveTo(x, y - s * 3);
        g.lineTo(x, y + s * 3);
        g.stroke();
      }
    } else if (p.k === 'paper') {
      g.globalCompositeOperation = 'source-over';
      g.save();
      g.translate(x, y);
      g.rotate(p.r);
      g.scale(1, Math.cos(p.age * 9 + p.r) * 0.9 + 0.1);
      g.fillStyle = p.c;
      g.fillRect(-s / 2, -s * 0.3, s, s * 0.6);
      g.restore();
    } else {
      g.globalCompositeOperation = 'source-over';
      g.save();
      g.translate(x, y);
      g.rotate(p.r * 0.3);
      g.strokeStyle = p.c;
      g.lineWidth = s * 0.28;
      g.lineCap = 'round';
      g.beginPath();
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const px = (t - 0.5) * s * 2.6;
        const py = Math.sin(t * Math.PI * 2 + p.age * 8) * s * 0.4;
        if (i) g.lineTo(px, py);
        else g.moveTo(px, py);
      }
      g.stroke();
      g.restore();
    }
  }
  g.restore();
}

const dots = new Map<string, HTMLCanvasElement>();
/** 柔边圆点，按颜色缓存 */
function dot(color: string) {
  let c = dots.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    const q = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    q.addColorStop(0, color);
    q.addColorStop(0.35, color);
    q.addColorStop(1, `${color}00`);
    g.fillStyle = q;
    g.fillRect(0, 0, 32, 32);
    dots.set(color, c);
  }
  return c;
}
