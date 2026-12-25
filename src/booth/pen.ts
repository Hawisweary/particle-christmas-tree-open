/**
 * 隔空写字：支持速度压感笔锋与多笔刷（仙女棒、霓虹、粉笔、雪花印章、爱心印章），
 * 取景框和成片共用同一套画法。
 */
import { seeded, sparkle } from './fx.ts';
import type { BrushKind, Stroke } from './options.ts';
import { drawSticker } from './stickers.ts';

type G = CanvasRenderingContext2D;

/** 笔画基础粗细占成片短边的比例 */
export const PEN_W = 0.011;

/** 橡皮擦命中检测：判断屏幕/成片比例点 (px, py) 是否靠近该笔画 */
export function hitStroke(s: Stroke, px: number, py: number, W: number, H: number, radiusPx: number): boolean {
  const p = s.p;
  for (let i = 0; i < p.length; i += 2) {
    if (Math.hypot(p[i]! * W - px, p[i + 1]! * H - py) <= radiusPx) return true;
  }
  return false;
}

/** W、H 是成片尺寸；坐标系是成片像素 */
export function drawStroke(g: G, s: Stroke, W: number, H: number, seed: number) {
  const p = s.p;
  if (p.length < 2) return;
  const brush: BrushKind = s.b ?? 'sparkler';
  if (brush === 'eraser') return;
  const unit = Math.min(W, H);
  const w = unit * PEN_W;
  const at = (i: number): [number, number] => [p[i * 2]! * W, p[i * 2 + 1]! * H];
  const n = p.length / 2;
  const rnd = seeded(seed * 31 + 7);

  // 印章笔刷：沿轨迹等距盖章雪花或爱心
  if (brush === 'flakes' || brush === 'hearts') {
    const kind = brush === 'flakes' ? 'flake' : 'heart';
    let left = 0;
    const step = w * 3.8;
    g.save();
    for (let i = 0; i < n; i++) {
      const [bx, by] = at(i);
      if (i === 0) {
        g.save();
        g.translate(bx, by);
        g.rotate((rnd() - 0.5) * 0.6);
        drawSticker(g, kind, w * (2.6 + rnd() * 1.1));
        g.restore();
        left = step;
        continue;
      }
      const [ax, ay] = at(i - 1);
      const d = Math.hypot(bx - ax, by - ay);
      while (left <= d) {
        const f = left / Math.max(1e-4, d);
        g.save();
        g.translate(ax + (bx - ax) * f, ay + (by - ay) * f);
        g.rotate((rnd() - 0.5) * 0.9);
        drawSticker(g, kind, w * (2.2 + rnd() * 1.6));
        g.restore();
        left += step * (0.85 + rnd() * 0.35);
      }
      left -= d;
    }
    g.restore();
    return;
  }

  // 粉笔笔刷：颗粒散点边缘
  if (brush === 'chalk') {
    g.save();
    g.fillStyle = s.c;
    for (let i = 1; i < n; i++) {
      const [ax, ay] = at(i - 1);
      const [bx, by] = at(i);
      const d = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.round(d / (w * 0.25)));
      for (let k = 0; k < steps; k++) {
        const f = k / steps;
        const cx = ax + (bx - ax) * f;
        const cy = ay + (by - ay) * f;
        for (let m = 0; m < 4; m++) {
          g.globalAlpha = 0.28 + rnd() * 0.45;
          const r = w * (0.14 + rnd() * 0.35);
          g.fillRect(cx + (rnd() - 0.5) * w * 1.15, cy + (rnd() - 0.5) * w * 1.15, r, r);
        }
      }
    }
    g.restore();
    return;
  }

  const hasTime = s.t && s.t.length === n && n > 2;
  const trace = () => {
    g.beginPath();
    const [x0, y0] = at(0);
    g.moveTo(x0, y0);
    if (n === 1) g.lineTo(x0 + 0.01, y0);
    for (let i = 1; i < n - 1; i++) {
      const [x, y] = at(i);
      const [nx, ny] = at(i + 1);
      g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    if (n > 1) g.lineTo(...at(n - 1));
  };

  g.save();
  g.lineCap = g.lineJoin = 'round';
  if (brush === 'neon') {
    g.globalCompositeOperation = 'lighter';
    for (const [k, a] of [[5.6, 0.12], [3.0, 0.32], [1.4, 0.8]] as const) {
      g.globalAlpha = a;
      g.lineWidth = w * k;
      g.strokeStyle = s.c;
      trace();
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.lineWidth = w * 0.52;
    g.strokeStyle = '#ffffff';
    trace();
    g.stroke();
    g.restore();
    return;
  }

  // sparkler（仙女棒）：支持按速度粗细变化的压感笔锋
  g.globalCompositeOperation = 'lighter';
  for (const [k, a] of [[4.4, 0.09], [2.3, 0.26]] as const) {
    g.globalAlpha = a;
    g.lineWidth = w * k;
    g.strokeStyle = s.c;
    trace();
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
  if (hasTime) {
    let smoothW = w;
    for (let i = 1; i < n; i++) {
      const [ax, ay] = at(i - 1);
      const [bx, by] = at(i);
      const dt = Math.max(0.008, s.t![i]! - s.t![i - 1]!);
      const speed = Math.hypot(bx - ax, by - ay) / unit / dt;
      const wantW = w * Math.max(0.48, Math.min(1.42, 1.38 - speed * 0.55));
      smoothW += (wantW - smoothW) * 0.35;
      g.globalAlpha = 1;
      g.lineWidth = smoothW;
      g.strokeStyle = s.c;
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
      g.globalAlpha = 0.9;
      g.lineWidth = smoothW * 0.42;
      g.strokeStyle = '#ffffff';
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
    }
  } else {
    g.globalAlpha = 1;
    g.lineWidth = w;
    g.strokeStyle = s.c;
    trace();
    g.stroke();
    g.lineWidth = w * 0.42;
    g.strokeStyle = '#ffffff';
    g.globalAlpha = 0.9;
    trace();
    g.stroke();
  }
  // 沿笔画撒几颗亮点
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = '#fffaf0';
  let left = rnd() * w * 6;
  for (let i = 1; i < n; i++) {
    const [ax, ay] = at(i - 1);
    const [bx, by] = at(i);
    const d = Math.hypot(bx - ax, by - ay);
    while (left < d) {
      const f = left / d;
      const r = w * (0.6 + Math.pow(rnd(), 3) * 2.2);
      g.globalAlpha = 0.5 + rnd() * 0.5;
      sparkle(g, ax + (bx - ax) * f + (rnd() - 0.5) * w * 3, ay + (by - ay) * f + (rnd() - 0.5) * w * 3, r);
      left += w * (5 + rnd() * 9);
    }
    left -= d;
  }
  g.restore();
}

export function drawStrokes(g: G, list: readonly Stroke[], W: number, H: number) {
  list.forEach((s, i) => drawStroke(g, s, W, H, i + 1));
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  c: string;
}

/** 笔尖迸出的火星，只在取景框里有，成片里不画 */
export class Sparks {
  private list: Spark[] = [];

  emit(x: number, y: number, c: string, unit: number, n = 3) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = unit * (0.05 + Math.random() * 0.22);
      const max = 0.25 + Math.random() * 0.45;
      this.list.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - unit * 0.04, life: max, max, c: Math.random() < 0.6 ? '#fff6dc' : c });
    }
    if (this.list.length > 400) this.list.splice(0, this.list.length - 400);
  }
  tick(dt: number, unit: number) {
    for (const s of this.list) {
      s.life -= dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += unit * 0.5 * dt;
      s.vx *= 1 - dt * 2;
    }
    this.list = this.list.filter((s) => s.life > 0);
  }
  get busy() {
    return this.list.length > 0;
  }
  draw(g: G, unit: number) {
    if (!this.list.length) return;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (const s of this.list) {
      const k = s.life / s.max;
      g.globalAlpha = k;
      g.fillStyle = s.c;
      g.beginPath();
      g.arc(s.x, s.y, unit * 0.0035 * (0.5 + k), 0, 7);
      g.fill();
    }
    g.restore();
  }
}
