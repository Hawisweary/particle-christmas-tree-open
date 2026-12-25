/**
 * 照片上的特效。每一样都是时间 t 的函数：取景框里逐帧画就会动，
 * 拍照那一刻记下 t，成片里就是按下快门时看到的那一帧。
 */
import type { Theme } from '../themes.ts';
import type { Fx, Rect } from './options.ts';
import { blitSticker, drawSticker } from './stickers.ts';

type G = CanvasRenderingContext2D;

/** 固定种子：同一格、同一种特效，每帧的粒子都是同一批 */
export function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const frac = (v: number) => v - Math.floor(v);

const dots = new Map<string, HTMLCanvasElement>();
/** 柔边光点小图，按颜色缓存；比每次新建渐变快得多 */
function dot(color: string) {
  let c = dots.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const q = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    q.addColorStop(0, color);
    q.addColorStop(0.35, `${color}aa`);
    q.addColorStop(1, `${color}00`);
    g.fillStyle = q;
    g.fillRect(0, 0, 128, 128);
    dots.set(color, c);
  }
  return c;
}
const soft = (g: G, x: number, y: number, R: number, color: string, a: number) => {
  g.globalAlpha = a;
  g.drawImage(dot(color), x - R, y - R, R * 2, R * 2);
};

export function sparkle(g: G, x: number, y: number, r: number) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const q = i % 2 ? r * 0.12 : r;
    g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
  }
  g.closePath();
  g.fill();
}

/** 极光帘幕：一排排竖直的光，下沿亮、上沿淡。t 让帘子慢慢飘 */
export function curtains(g: G, r: Rect, t: Theme, rnd: () => number, alpha: number, time = 0, n = 150) {
  for (let b = 0; b < 3; b++) {
    const p = [rnd() * 6, rnd() * 6, rnd() * 6];
    const drift = time * (0.09 + b * 0.03);
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const base = r.y + r.h * (0.5 + 0.14 * b + 0.16 * Math.sin(f * 5 + p[0]! + drift) + 0.07 * Math.sin(f * 13 + p[1]! - drift * 1.7));
      const ray = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(f * 46 + p[2]! + 3 * Math.sin(f * 17 + drift) + time * 0.5), 1.4);
      const hh = r.h * (0.35 + 0.3 * ray);
      const q = g.createLinearGradient(0, base + r.h * 0.05, 0, base - hh);
      q.addColorStop(0, 'rgba(0,0,0,0)');
      q.addColorStop(0.12, t.aurora[0]);
      q.addColorStop(0.5, t.aurora[1]);
      q.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = alpha * ray * (0.5 + 0.5 * Math.sin(f * Math.PI)) * (0.55 - 0.1 * b) * (0.85 + 0.15 * Math.sin(time * 0.7 + b));
      g.fillStyle = q;
      g.fillRect(r.x + f * r.w, base - hh, r.w / n + 1.5, hh + r.h * 0.05);
    }
  }
  g.globalAlpha = 1;
}

/** 四角的冰晶枝杈，加几片六角雪花 */
export function frost(g: G, r: Rect, t: Theme, seed: number) {
  const rnd = seeded(seed);
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  g.lineCap = 'round';
  const unit = Math.min(r.w, r.h);
  const corners: [number, number, number][] = [
    [r.x, r.y, Math.PI / 4],
    [r.x + r.w, r.y, (Math.PI * 3) / 4],
    [r.x + r.w, r.y + r.h, (-Math.PI * 3) / 4],
    [r.x, r.y + r.h, -Math.PI / 4],
  ];
  for (const [cx, cy, dir] of corners) {
    const mist = g.createRadialGradient(cx, cy, 0, cx, cy, unit * 0.34);
    mist.addColorStop(0, 'rgba(255,255,255,.42)');
    mist.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = mist;
    g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = '#fff';
    for (let i = 0; i < 5; i++) {
      const a = dir + ((i - 2) / 2) * 0.68 + (rnd() - 0.5) * 0.08;
      const len = unit * (0.18 + rnd() * 0.13);
      branch(cx, cy, a, len, 4.2, 2);
    }
  }
  function branch(x: number, y: number, a: number, len: number, lw: number, depth: number) {
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    g.globalAlpha = 0.5 + 0.2 * depth;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(ex, ey);
    g.stroke();
    if (!depth) return;
    for (let i = 1; i <= 5; i++) {
      const f = i / 6;
      for (const s of [-1, 1]) branch(x + (ex - x) * f, y + (ey - y) * f, a + s * 1.05, len * 0.3 * (1.15 - f), lw * 0.55, depth - 1);
    }
  }
  for (let i = 0; i < 9; i++) {
    const edge = rnd() < 0.5;
    const x = r.x + (edge ? rnd() * r.w : rnd() < 0.5 ? rnd() * 0.12 * r.w : r.w * (0.88 + rnd() * 0.12));
    const y = r.y + (edge ? (rnd() < 0.5 ? rnd() * 0.1 * r.h : r.h * (0.9 + rnd() * 0.1)) : rnd() * r.h);
    const s = unit * (0.018 + rnd() * 0.026);
    g.strokeStyle = i % 3 ? '#fff' : t.accent;
    for (let k = 0; k < 6; k++) branch(x, y, (k * Math.PI) / 3 + 0.3, s, 3, 1);
  }
  g.restore();
}

const frostCache = new Map<string, HTMLCanvasElement>();
/** 结霜不会动，逐帧画时用缓存。坐标是成片像素，画布当前的缩放决定缓存图多大 */
function frostLive(g: G, r: Rect, t: Theme, seed: number) {
  const k = Math.hypot(g.getTransform().a, g.getTransform().b);
  const key = `${Math.round(r.w)}x${Math.round(r.h)}@${k.toFixed(3)}:${seed}:${t.accent}`;
  let c = frostCache.get(key);
  if (!c) {
    if (frostCache.size > 12) frostCache.clear();
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(r.w * k));
    c.height = Math.max(1, Math.round(r.h * k));
    const q = c.getContext('2d')!;
    q.scale(c.width / r.w, c.height / r.h);
    frost(q, { x: 0, y: 0, w: r.w, h: r.h }, t, seed);
    frostCache.set(key, c);
  }
  g.drawImage(c, r.x, r.y, r.w, r.h);
}

/**
 * 画一种特效，只画在这一格里。t 是秒；live 为真时用缓存小图、少画几条极光，逐帧画得动。
 */
export function drawFx(g: G, fx: Fx, r: Rect, th: Theme, seed: number, t: number, live = false) {
  const rnd = seeded(seed + fx.length * 13);
  const u = Math.min(r.w, r.h);
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  const area = (r.w * r.h) / (u * u);
  const flake = (w: number) => (live ? blitSticker(g, 'flake', w) : drawSticker(g, 'flake', w));
  const heart = (w: number) => (live ? blitSticker(g, 'heart', w) : drawSticker(g, 'heart', w));
  if (fx === 'snow') {
    // 远处小而密、落得慢，近处大而虚、落得快
    for (let i = 0; i < 260 * area; i++) {
      const k = Math.pow(rnd(), 3.2);
      const R = u * (0.0018 + k * 0.016) * 1.9;
      const [x0, y0, ph] = [rnd(), rnd(), rnd() * 6.3];
      const fall = (0.035 + k * 0.16) * (u / r.h);
      const y = r.y - R + frac(y0 + t * fall) * (r.h + R * 2);
      const x = r.x + frac(x0 + Math.sin(t * (0.5 + k) + ph) * 0.012 * (1 + k * 2)) * r.w;
      soft(g, x, y, R, '#ffffff', 0.9 - k * 0.45);
    }
    for (let i = 0; i < 9 * area; i++) {
      const [x0, y0, a, w] = [rnd(), rnd(), 0.75 + rnd() * 0.25, u * (0.025 + rnd() * 0.035)];
      const spin = (rnd() - 0.5) * 1.2;
      const y = r.y - w + frac(y0 + t * 0.06 * (u / r.h)) * (r.h + w * 2);
      g.save();
      g.globalAlpha = a;
      g.translate(r.x + frac(x0 + Math.sin(t * 0.6 + i) * 0.02) * r.w, y);
      g.rotate(rnd() * 3 + t * spin);
      flake(w);
      g.restore();
    }
  } else if (fx === 'sparkle') {
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#fffaf0';
    for (let i = 0; i < 46 * area; i++) {
      // 靠边的多，脸上少
      const edge = rnd() < 0.8;
      const a = rnd() * Math.PI * 2;
      const k = edge ? 0.36 + rnd() * 0.18 : rnd() * 0.34;
      const x = r.x + r.w * (0.5 + Math.cos(a) * k * 1.15);
      const y = r.y + r.h * (0.5 + Math.sin(a) * k * 1.15);
      const s0 = u * (0.008 + Math.pow(rnd(), 3) * (edge ? 0.05 : 0.006));
      const tw = 0.72 + 0.28 * Math.pow(0.5 + 0.5 * Math.sin(t * (0.65 + rnd() * 0.8) + rnd() * 6.3), 2);
      const s = s0 * (0.55 + 0.45 * tw);
      soft(g, x, y, s * 0.9, th.accent, 0.8 * tw);
      g.globalAlpha = 0.95 * (0.4 + 0.6 * tw);
      sparkle(g, x, y, s);
    }
  } else if (fx === 'bokeh') {
    g.globalCompositeOperation = 'screen';
    const colors = [th.accent, '#ffb35a', th.particles[6], th.particles[3], '#fff2d0'];
    for (let i = 0; i < 30 * area; i++) {
      // 沿上边和两侧，中间留给人
      const R = u * (0.018 + rnd() * 0.06);
      const side = rnd();
      const x0 = side < 0.5 ? r.x + rnd() * r.w : r.x + r.w * (side < 0.75 ? rnd() * 0.2 : 1 - rnd() * 0.2);
      const y0 = side < 0.5 ? r.y + Math.pow(rnd(), 1.3) * r.h * 0.2 : r.y + rnd() * r.h;
      const [ph, a0, c] = [rnd() * 6.3, 0.16 + rnd() * 0.26, colors[Math.floor(rnd() * 5)]!];
      const x = x0 + Math.sin(t * 0.25 + ph) * u * 0.02;
      const y = y0 + Math.cos(t * 0.2 + ph) * u * 0.015;
      g.globalAlpha = a0 * (0.75 + 0.25 * Math.sin(t * 0.7 + ph));
      g.fillStyle = c;
      g.beginPath();
      g.arc(x, y, R, 0, 7);
      g.fill();
      g.globalAlpha *= 0.9;
      g.lineWidth = R * 0.08;
      g.strokeStyle = c;
      g.stroke();
    }
  } else if (fx === 'glow') {
    g.globalCompositeOperation = 'screen';
    const b = (p: number) => 0.85 + 0.15 * Math.sin(t * 0.8 + p);
    soft(g, r.x + r.w * 0.98, r.y + r.h * 0.04, u * 0.78, '#ff9a3c', 0.62 * b(0));
    soft(g, r.x + r.w * 0.02, r.y + r.h * 0.98, u * 0.7, '#ff4f5e', 0.42 * b(2));
    soft(g, r.x + r.w * 0.8, r.y, u * 0.4, '#ffe2a0', 0.5 * b(4));
  } else if (fx === 'hearts') {
    // 沿两侧慢慢往上飘
    for (let i = 0; i < 20 * area; i++) {
      const side = rnd() < 0.5 ? rnd() * 0.26 : 1 - rnd() * 0.26;
      const [y0, a, rot, w] = [rnd(), 0.65 + rnd() * 0.35, (rnd() - 0.5) * 0.9, u * (0.025 + Math.pow(rnd(), 2) * 0.07)];
      const rise = (0.03 + (w / u) * 0.5) * (u / r.h);
      g.save();
      g.globalAlpha = a;
      g.translate(r.x + (side + Math.sin(t * 0.9 + i) * 0.015) * r.w, r.y + r.h + w - frac(y0 + t * rise) * (r.h + w * 2));
      g.rotate(rot + Math.sin(t * 1.2 + i) * 0.15);
      heart(w);
      g.restore();
    }
  } else if (fx === 'aurora') {
    g.globalCompositeOperation = 'screen';
    curtains(g, { ...r, h: r.h * 0.62 }, th, rnd, 0.62, t, live ? 60 : 150);
  } else if (fx === 'meteor') {
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    // 每颗各有周期，错开出现，任何时刻都有两三颗在天上
    const n = Math.max(4, Math.round(6 * area));
    for (let i = 0; i < n; i++) {
      const sx = r.x + r.w * (0.25 + rnd() * 0.85);
      const sy = r.y + r.h * (-0.02 + rnd() * 0.2);
      const l = u * (0.12 + rnd() * 0.22);
      const period = 2.6 + rnd() * 1.6;
      const q = frac(t / period + i / n);
      const life = 0.5;
      if (q > life) continue;
      const p = q / life;
      const [dx, dy] = [-0.83, 0.55];
      const run = u * 0.5 * p;
      const x = sx + dx * run;
      const y = sy + dy * run;
      const tail = l * Math.min(1, p * 3);
      const fade = Math.sin(p * Math.PI);
      const grad = g.createLinearGradient(x, y, x - dx * tail, y - dy * tail);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.2, th.accent);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.95 * fade;
      g.strokeStyle = grad;
      g.lineWidth = u * 0.0055;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - dx * tail, y - dy * tail);
      g.stroke();
      soft(g, x, y, u * 0.03, '#fff6df', fade);
    }
  } else if (fx === 'fgBokeh') {
    g.globalCompositeOperation = 'lighter';
    const orbs: [number, number, number, string, number][] = [
      [0.04 + Math.sin(t * 0.25) * 0.015, 0.14 + Math.cos(t * 0.2) * 0.015, u * 0.24, '#ffb84d', 0.34],
      [0.95 + Math.cos(t * 0.22) * 0.015, 0.82 + Math.sin(t * 0.18) * 0.015, u * 0.28, '#ff7348', 0.3],
      [0.11 + Math.sin(t * 0.19 + 1.5) * 0.012, 0.93, u * 0.19, '#ffdc8c', 0.28],
    ];
    for (const [fx0, fy0, rad, col, a] of orbs) soft(g, r.x + r.w * fx0, r.y + r.h * fy0, rad, col, a);
  } else if (live) frostLive(g, r, th, seed);
  else frost(g, r, th, seed);
  g.restore();
}
