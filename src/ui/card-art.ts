/**
 * 信封和贺卡的画面，全用画布现画，不带图片。
 * 信封：酒红纸、烫金边、金色火漆，里衬是深蓝的星夜。贺卡：封面是金粉聚成的圣诞树，里面是米白的纸。
 */
import { seeded } from '../scene/prelude.ts';

type G = CanvasRenderingContext2D;
export const SCRIPT = '"Pinyon Script","Kaiti SC","STKaiti","KaiTi",cursive';
const TAU = Math.PI * 2;

/** 按屏幕清晰度摆好画布，之后都用 CSS 像素画 */
export function prep(cv: HTMLCanvasElement, w: number, h: number): G {
  const k = Math.min(2.5, devicePixelRatio || 1);
  cv.width = Math.round(w * k);
  cv.height = Math.round(h * k);
  const g = cv.getContext('2d')!;
  g.scale(cv.width / w, cv.height / h);
  return g;
}

const GOLD: [number, string][] = [[0, '#9a6a22'], [0.2, '#f3d58c'], [0.38, '#c8933a'], [0.55, '#fff1c4'], [0.74, '#c48d35'], [1, '#8f5f1c']];
/** 烫金的字要看得清，不用太暗的金 */
const INK: [number, string][] = [[0, '#e6bb66'], [0.25, '#fff0c2'], [0.5, '#e3b156'], [0.75, '#fff4d2'], [1, '#e0ae54']];
function gold(g: G, x0: number, y0: number, x1: number, y1: number, stops = GOLD) {
  const f = g.createLinearGradient(x0, y0, x1, y1);
  for (const [t, c] of stops) f.addColorStop(t, c);
  return f;
}

let tile: HTMLCanvasElement | null = null;
/** 纸的颗粒：只落在已经画了东西的地方 */
function grain(g: G, w: number, h: number, a: number) {
  if (!tile) {
    tile = document.createElement('canvas');
    tile.width = tile.height = 160;
    const t = tile.getContext('2d')!;
    const d = t.createImageData(160, 160);
    const rnd = seeded(5);
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = d.data[i + 1] = d.data[i + 2] = rnd() < 0.5 ? 0 : 255;
      d.data[i + 3] = 255 * rnd() ** 2;
    }
    t.putImageData(d, 0, 0);
  }
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.globalAlpha = a;
  g.fillStyle = g.createPattern(tile, 'repeat')!;
  g.scale(0.6, 0.6);
  g.fillRect(0, 0, w / 0.6, h / 0.6);
  g.restore();
}

function round(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** 立体的五角星：每个角一半亮一半暗，和树顶那颗一样 */
function star(g: G, x: number, y: number, r: number, light = '#fff0bf', dark = '#b67a26') {
  const p = (i: number, k: number): [number, number] => [x + Math.sin((i * TAU) / 10) * r * k, y - Math.cos((i * TAU) / 10) * r * k];
  for (let i = 0; i < 10; i++) {
    const [a, b] = [p(i, i % 2 ? 0.42 : 1), p(i + 1, i % 2 ? 1 : 0.42)];
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(...a);
    g.lineTo(...b);
    g.closePath();
    g.fillStyle = g.strokeStyle = i % 2 ? light : dark;
    g.lineWidth = r * 0.02;
    g.fill();
    g.stroke();
  }
}

/** 花体字：放不下就缩小 */
function script(g: G, text: string, x: number, y: number, size: number, max: number) {
  g.font = `400 ${size}px ${SCRIPT}`;
  const w = g.measureText(text).width;
  if (w > max) g.font = `400 ${(size * max) / w}px ${SCRIPT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
}

function red(g: G, h: number, lift = 0) {
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, lift ? '#b32337' : '#a21c2f');
  f.addColorStop(1, lift ? '#8f1526' : '#7c0f20');
  return f;
}

/** 里衬：深蓝的夜空，撒着金色的星星和雪花 */
function lining(g: G, w: number, h: number) {
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, '#0c1a42');
  f.addColorStop(1, '#17306b');
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  const rnd = seeded(31);
  const step = w / 13;
  for (let j = 0; j * step * 0.86 < h + step; j++) for (let i = 0; i < 15; i++) {
    const x = (i + (j % 2) * 0.5 - 0.5) * step;
    const y = j * step * 0.86;
    g.globalAlpha = 0.55 + 0.4 * rnd();
    if ((i + j * 2) % 3 === 0) star(g, x, y, step * 0.17, '#f6dc97', '#b98a3c');
    else if ((i + j * 2) % 3 === 1) {
      g.strokeStyle = '#d9e6ff';
      g.lineWidth = step * 0.022;
      for (let k = 0; k < 6; k++) {
        const [c, s] = [Math.cos((k * TAU) / 6), Math.sin((k * TAU) / 6)];
        const q = step * 0.17;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + c * q, y + s * q);
        for (const e of [-1, 1]) {
          g.moveTo(x + c * q * 0.55, y + s * q * 0.55);
          g.lineTo(x + c * q * 0.8 - s * e * q * 0.24, y + s * q * 0.8 + c * e * q * 0.24);
        }
        g.stroke();
      }
    } else {
      g.fillStyle = '#e9c777';
      g.beginPath();
      g.arc(x, y, step * 0.035, 0, TAU);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

/** 三角形的一片纸：尖角是圆的 */
function fold(g: G, a: [number, number], tip: [number, number], b: [number, number], r: number) {
  g.beginPath();
  g.moveTo(...a);
  g.arcTo(...tip, ...b, r);
  g.lineTo(...b);
  g.closePath();
}

/** 正面：收信人和邮票 */
export function drawFront(g: G, w: number, h: number, to: string) {
  round(g, 0, 0, w, h, w * 0.018);
  g.fillStyle = red(g, h, 1);
  g.fill();
  grain(g, w, h, 0.09);
  round(g, w * 0.028, w * 0.028, w * 0.944, h - w * 0.056, w * 0.012);
  g.strokeStyle = gold(g, 0, 0, w, h);
  g.lineWidth = w * 0.0032;
  g.stroke();
  // 邮票：齿孔边，一棵小树
  const [sw, sh] = [w * 0.135, w * 0.168];
  const [sx, sy] = [w * 0.945 - sw, w * 0.055];
  g.save();
  g.translate(sx + sw / 2, sy + sh / 2);
  g.rotate(0.03);
  g.translate(-sw / 2, -sh / 2);
  g.shadowColor = 'rgba(0,0,0,.4)';
  g.shadowBlur = w * 0.012;
  g.shadowOffsetY = w * 0.004;
  const tooth = sw / 11;
  g.beginPath();
  g.rect(0, 0, sw, sh);
  const holes = (len: number, at: (d: number) => [number, number]) => {
    const n = Math.round(len / tooth);
    for (let i = 0; i <= n; i++) {
      const [x, y] = at((i * len) / n);
      g.moveTo(x + tooth * 0.3, y);
      g.arc(x, y, tooth * 0.3, 0, TAU);
    }
  };
  holes(sw, (d) => [d, 0]);
  holes(sw, (d) => [d, sh]);
  holes(sh, (d) => [0, d]);
  holes(sh, (d) => [sw, d]);
  g.fillStyle = '#fbf3df';
  g.fill('evenodd');
  g.shadowColor = 'transparent';
  const m = sw * 0.1;
  const night = g.createLinearGradient(0, 0, 0, sh);
  night.addColorStop(0, '#0d1d49');
  night.addColorStop(1, '#25508f');
  g.fillStyle = night;
  g.fillRect(m, m, sw - m * 2, sh - m * 2);
  g.beginPath();
  g.rect(m, m, sw - m * 2, sh - m * 2);
  g.clip();
  goldTree(g, sw / 2, sh * 0.24, sh * 0.56, sw * 0.27, 520, sw * 0.011, false);
  star(g, sw / 2, sh * 0.22, sw * 0.085);
  g.restore();
  // 邮戳：两个圈和几道波浪，盖住邮票一角
  g.save();
  g.translate(sx - w * 0.02, sy + sh * 0.62);
  g.rotate(-0.12);
  g.strokeStyle = 'rgba(255,238,210,.5)';
  g.lineWidth = w * 0.0024;
  for (const r of [0.05, 0.036]) {
    g.beginPath();
    g.arc(0, 0, w * r, 0, TAU);
    g.stroke();
  }
  star(g, 0, 0, w * 0.018, 'rgba(255,238,210,.55)', 'rgba(255,238,210,.3)');
  for (let k = 0; k < 4; k++) {
    g.beginPath();
    for (let i = 0; i <= 40; i++) {
      const x = -w * 0.055 - (i / 40) * w * 0.15;
      const y = (k - 1.5) * w * 0.017 + Math.sin(i * 0.62) * w * 0.004;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }
  g.restore();
  g.fillStyle = gold(g, w * 0.1, h * 0.5, w * 0.9, h * 0.7, INK);
  script(g, to, w * 0.5, h * 0.6, w * 0.115, w * 0.78);
  g.strokeStyle = 'rgba(243,213,140,.55)';
  g.lineWidth = w * 0.002;
  g.beginPath();
  g.moveTo(w * 0.27, h * 0.76);
  g.quadraticCurveTo(w * 0.5, h * 0.735, w * 0.73, h * 0.76);
  g.stroke();
}

/** 背面最里层：里衬 */
export function drawInside(g: G, w: number, h: number) {
  round(g, 0, 0, w, h, w * 0.018);
  g.save();
  g.clip();
  g.fillStyle = red(g, h);
  g.fillRect(0, 0, w, h);
  g.save();
  g.beginPath();
  g.rect(w * 0.022, 0, w * 0.956, h);
  g.clip();
  lining(g, w, h);
  g.restore();
  // 袋口往里越来越暗
  const f = g.createLinearGradient(0, 0, 0, h * 0.62);
  f.addColorStop(0, 'rgba(2,5,18,.1)');
  f.addColorStop(1, 'rgba(2,5,18,.62)');
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  g.restore();
}

/** 背面前层：左右两片和下面一片折过来 */
export function drawPocket(g: G, w: number, h: number) {
  const c = w / 2;
  round(g, 0, 0, w, h, w * 0.018);
  g.clip();
  g.shadowColor = 'rgba(20,0,6,.55)';
  g.shadowBlur = h * 0.03 * Math.min(2.5, devicePixelRatio || 1);
  for (const s of [0, 1]) {
    const x = s ? w : 0;
    const d = s ? -1 : 1;
    fold(g, [x, 0], [c + d * w * 0.03, h * 0.565], [x, h * 1.1], h * 0.05);
    const f = g.createLinearGradient(x, 0, c, 0);
    f.addColorStop(0, '#94192b');
    f.addColorStop(1, '#7f1122');
    g.fillStyle = f;
    g.fill();
  }
  g.shadowOffsetY = -h * 0.006;
  fold(g, [-w * 0.02, h * 1.02], [c, h * 0.45], [w * 1.02, h * 1.02], h * 0.09);
  g.fillStyle = red(g, h, 1);
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = 'rgba(255,190,170,.16)';
  g.lineWidth = Math.max(0.8, h * 0.003);
  g.stroke();
  grain(g, w, h, 0.09);
}

const FLAP = 0.63;
function flapPath(g: G, w: number, h: number, inset = 0) {
  const i = inset * h;
  fold(g, [i * 2.1, i * 0.8], [w / 2, h * FLAP - i * 1.15], [w - i * 2.1, i * 0.8], h * 0.085);
}
/** 封口外面：烫金线和火漆 */
export function drawFlap(g: G, w: number, h: number) {
  g.save();
  g.shadowColor = 'rgba(15,0,5,.6)';
  g.shadowBlur = h * 0.045 * Math.min(2.5, devicePixelRatio || 1);
  g.shadowOffsetY = h * 0.014 * Math.min(2.5, devicePixelRatio || 1);
  flapPath(g, w, h);
  g.fillStyle = red(g, h * FLAP, 1);
  g.fill();
  g.restore();
  // 颗粒只落在纸上，不落在影子上
  g.save();
  flapPath(g, w, h);
  g.clip();
  grain(g, w, h, 0.08);
  g.restore();
  flapPath(g, w, h, 0.042);
  g.strokeStyle = gold(g, 0, 0, w, h * FLAP);
  g.lineWidth = Math.max(1, h * 0.0048);
  g.stroke();
  seal(g, w / 2, h * (FLAP - 0.075), h * 0.112);
}
/** 封口里面：也是里衬 */
export function drawFlapInside(g: G, w: number, h: number) {
  flapPath(g, w, h);
  g.fillStyle = red(g, h * FLAP);
  g.fill();
  g.save();
  flapPath(g, w, h, 0.03);
  g.clip();
  lining(g, w, h);
  g.restore();
}

/** 火漆：边缘不圆，中间压着一颗星 */
function seal(g: G, x: number, y: number, r: number) {
  const blob = (k: number) => {
    g.beginPath();
    for (let i = 0; i <= 90; i++) {
      const a = (i / 90) * TAU;
      const q = r * k * (1 + 0.035 * Math.sin(3 * a + 1) + 0.022 * Math.sin(5 * a + 2.2) + 0.012 * Math.sin(9 * a));
      g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    g.closePath();
  };
  g.save();
  g.shadowColor = 'rgba(20,0,0,.65)';
  g.shadowBlur = r * 0.5;
  g.shadowOffsetY = r * 0.16;
  blob(1);
  const f = g.createRadialGradient(x - r * 0.35, y - r * 0.45, r * 0.05, x, y, r * 1.1);
  f.addColorStop(0, '#ffe7a6');
  f.addColorStop(0.45, '#dba445');
  f.addColorStop(1, '#8c5716');
  g.fillStyle = f;
  g.fill();
  g.restore();
  // 印面压下去一圈：上沿暗、下沿亮
  g.lineWidth = r * 0.06;
  g.strokeStyle = 'rgba(90,50,8,.6)';
  g.beginPath();
  g.arc(x, y, r * 0.73, 0, TAU);
  g.stroke();
  g.lineWidth = r * 0.04;
  g.strokeStyle = 'rgba(255,240,190,.75)';
  g.beginPath();
  g.arc(x, y + r * 0.045, r * 0.75, 0.25, Math.PI - 0.25);
  g.stroke();
  g.fillStyle = 'rgba(120,70,14,.28)';
  g.beginPath();
  g.arc(x, y, r * 0.7, 0, TAU);
  g.fill();
  star(g, x, y + r * 0.03, r * 0.56, '#fff2c6', '#b47724');
  g.fillStyle = 'rgba(255,255,255,.55)';
  g.beginPath();
  g.ellipse(x - r * 0.52, y - r * 0.66, r * 0.2, r * 0.07, -0.7, 0, TAU);
  g.fill();
}

/** 金粉聚成的树：和网页里那棵一样，绕着一圈圈灯带 */
function goldTree(g: G, cx: number, top: number, tall: number, half: number, n: number, dot: number, balls = true) {
  const rnd = seeded(1225);
  const wide = (v: number) => half * (0.05 + 0.95 * v ** 1.12) * (1 + 0.1 * Math.sin(v * 31));
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const v = Math.sqrt(rnd());
    const a = rnd() * TAU;
    const rr = 0.35 + 0.65 * Math.sqrt(rnd());
    const depth = 0.5 + 0.5 * Math.cos(a);
    const [x, y] = [cx + Math.sin(a) * wide(v) * rr, top + v * tall + Math.cos(a) * half * 0.1 * v];
    const t = rnd();
    g.fillStyle = t < 0.55 ? '#f2c66a' : t < 0.85 ? '#fff0c9' : '#bcd4ff';
    g.globalAlpha = (0.16 + 0.6 * depth) * (0.4 + 0.6 * rnd());
    g.beginPath();
    g.arc(x, y, dot * (0.35 + 0.85 * rnd() ** 2), 0, TAU);
    g.fill();
  }
  // 灯带：一圈圈绕上去，转到后面就暗下来
  const m = Math.round(n * 0.42);
  for (let i = 0; i < m; i++) {
    const v = 0.04 + 0.96 * Math.sqrt(i / m);
    const a = Math.sqrt(i / m) * TAU * 5.2;
    const depth = 0.5 + 0.5 * Math.cos(a);
    const [x, y] = [cx + Math.sin(a) * wide(v) * 1.04, top + v * tall + Math.cos(a) * half * 0.3 * v];
    g.fillStyle = rnd() < 0.8 ? '#ffc965' : '#fff3d0';
    g.globalAlpha = 0.75 * depth ** 2.2 * (0.35 + 0.65 * rnd());
    g.beginPath();
    g.arc(x + (rnd() - 0.5) * dot * 4, y + (rnd() - 0.5) * dot * 4, dot * (0.5 + 1.1 * rnd() ** 2), 0, TAU);
    g.fill();
  }
  g.restore();
  if (!balls) return;
  for (let i = 0; i < 22; i++) {
    const v = 0.2 + 0.78 * ((i + 0.5) / 22);
    const x = cx + Math.sin(i * 2.4) * wide(v) * 0.86;
    const y = top + v * tall;
    const r = dot * (3 + 1.5 * v);
    const [lo, hi] = [['#7d0f1f', '#ff7b7b'], ['#8d5c16', '#ffeab0'], ['#1d3f86', '#a9ccff']][i % 3]!;
    const f = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
    f.addColorStop(0, hi!);
    f.addColorStop(0.5, lo!);
    f.addColorStop(1, lo!);
    g.fillStyle = f;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
}

/** 两道细金边，四角各一颗小星 */
function frame(g: G, w: number, h: number, a = 1) {
  g.save();
  g.globalAlpha = a;
  g.strokeStyle = gold(g, 0, 0, w, h);
  const m = w * 0.05;
  const c = w * 0.045;
  for (const [k, lw] of [[0, 0.0045], [0.017, 0.002]] as const) {
    const q = m + w * k;
    g.lineWidth = w * lw;
    // 四角往里收一个小弧，给星星让位置
    g.beginPath();
    g.moveTo(q + c, q);
    g.lineTo(w - q - c, q);
    g.arc(w - q, q, c, Math.PI, Math.PI / 2, true);
    g.lineTo(w - q, h - q - c);
    g.arc(w - q, h - q, c, -Math.PI / 2, Math.PI, true);
    g.lineTo(q + c, h - q);
    g.arc(q, h - q, c, 0, -Math.PI / 2, true);
    g.lineTo(q, q + c);
    g.arc(q, q, c, Math.PI / 2, 0, true);
    g.stroke();
  }
  for (const x of [m, w - m]) for (const y of [m, h - m]) star(g, x + (x < w / 2 ? 1 : -1) * w * 0.006, y + (y < h / 2 ? 1 : -1) * w * 0.006, w * 0.021);
  g.restore();
}

/** 贺卡封面 */
export function drawCover(g: G, w: number, h: number, title: string) {
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, '#07112e');
  f.addColorStop(0.62, '#15306a');
  f.addColorStop(1, '#0a1838');
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  grain(g, w, h, 0.05);
  const rnd = seeded(88);
  // 夜空里的星和落雪
  for (let i = 0; i < 150; i++) {
    g.globalAlpha = 0.15 + 0.6 * rnd() ** 2;
    g.fillStyle = rnd() < 0.3 ? '#ffe2a0' : '#e6efff';
    g.beginPath();
    g.arc(w * rnd(), h * 0.7 * rnd(), w * (0.0012 + 0.0032 * rnd() ** 3), 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  const [cx, top, tall] = [w / 2, h * 0.2, h * 0.475];
  g.globalCompositeOperation = 'lighter';
  for (const [y, r, c] of [[top, w * 0.4, 'rgba(220,130,40,.5)'], [top + tall * 0.62, w * 0.55, 'rgba(200,110,40,.26)']] as const) {
    const q = g.createRadialGradient(cx, y, 0, cx, y, r);
    q.addColorStop(0, c);
    q.addColorStop(1, 'rgba(180,90,20,0)');
    g.fillStyle = q;
    g.fillRect(0, 0, w, h);
  }
  // 树下一圈金光
  g.save();
  g.translate(cx, top + tall + h * 0.012);
  g.scale(1, 0.16);
  const pool = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.42);
  pool.addColorStop(0, 'rgba(235,150,60,.55)');
  pool.addColorStop(1, 'rgba(180,90,20,0)');
  g.fillStyle = pool;
  g.fillRect(-w / 2, -w / 2, w, w);
  g.restore();
  g.globalCompositeOperation = 'source-over';
  goldTree(g, cx, top + h * 0.012, tall, w * 0.28, 5200, w * 0.0031);
  star(g, cx, top, w * 0.052);
  g.fillStyle = gold(g, w * 0.12, h * 0.78, w * 0.88, h * 0.87, INK);
  script(g, title, cx, h * 0.825, w * 0.142, w * 0.78);
  frame(g, w, h);
}

/** 贺卡里面的一页；hinge 是折痕在哪边 */
export function drawPage(g: G, w: number, h: number, hinge: 'left' | 'right') {
  const f = g.createLinearGradient(0, 0, w, h);
  f.addColorStop(0, '#fdf8ec');
  f.addColorStop(1, '#f4e9d2');
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  grain(g, w, h, 0.045);
  const s = hinge === 'left' ? g.createLinearGradient(0, 0, w * 0.16, 0) : g.createLinearGradient(w, 0, w * 0.84, 0);
  s.addColorStop(0, 'rgba(96,60,20,.3)');
  s.addColorStop(0.25, 'rgba(96,60,20,.1)');
  s.addColorStop(1, 'rgba(96,60,20,0)');
  g.fillStyle = s;
  g.fillRect(0, 0, w, h);
  frame(g, w, h, 0.85);
  if (hinge === 'right') wreath(g, w / 2, h * 0.49, w * 0.27);
  else sprig(g, w / 2, h * 0.885, w * 0.12);
}

function needle(g: G, x: number, y: number, a: number, len: number, wide: number, c: string) {
  g.strokeStyle = c;
  g.lineWidth = wide;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo(x + Math.cos(a) * len * 0.6, y + Math.sin(a) * len * 0.6, x + Math.cos(a + 0.12) * len, y + Math.sin(a + 0.12) * len);
  g.stroke();
}
const GREENS = ['#1d4a34', '#2c6447', '#3f7f5a', '#17402d', '#5a9670'];
function berry(g: G, x: number, y: number, r: number) {
  const f = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
  f.addColorStop(0, '#ff9c93');
  f.addColorStop(0.4, '#c5202f');
  f.addColorStop(1, '#7c0d1b');
  g.fillStyle = f;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
}
/** 松枝花环：红果子，底下一颗金星 */
function wreath(g: G, x: number, y: number, r: number) {
  const rnd = seeded(12);
  g.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const a = rnd() * TAU;
    const q = r * (1 + (rnd() - 0.5) * 0.2);
    const out = rnd() < 0.5 ? 1 : -1;
    needle(g, x + Math.cos(a) * q, y + Math.sin(a) * q, a + Math.PI / 2 + out * (0.25 + 0.75 * rnd()), r * (0.12 + 0.14 * rnd()), r * 0.011, GREENS[Math.floor(rnd() * 5)]!);
  }
  for (let k = 0; k < 11; k++) {
    const a = (k / 11) * TAU + 0.35;
    if (Math.abs(Math.sin(a) - 1) < 0.06) continue;
    for (let j = 0; j < 3; j++) berry(g, x + Math.cos(a) * r + Math.cos(j * 2.1 + k) * r * 0.05, y + Math.sin(a) * r + Math.sin(j * 2.1 + k) * r * 0.05, r * 0.04);
  }
  for (let k = 0; k < 40; k++) {
    const a = rnd() * TAU;
    const q = r * (0.85 + 0.3 * rnd());
    g.fillStyle = 'rgba(222,176,84,.8)';
    g.beginPath();
    g.arc(x + Math.cos(a) * q, y + Math.sin(a) * q, r * 0.011, 0, TAU);
    g.fill();
  }
  star(g, x, y + r * 1.0, r * 0.2, '#ffe9ae', '#b47a28');
}
/** 页脚的一小枝松 */
function sprig(g: G, x: number, y: number, r: number) {
  const rnd = seeded(9);
  g.lineCap = 'round';
  for (const d of [-1, 1]) for (let i = 0; i < 90; i++) {
    const u = i / 90;
    const a = d > 0 ? 0 : Math.PI;
    needle(g, x + d * r * (0.1 + u * 0.9), y + Math.sin(u * 2.6) * r * 0.08, a + (i % 2 ? 1 : -1) * (0.5 + 0.35 * rnd()) , r * (0.3 - 0.16 * u), r * 0.02, GREENS[Math.floor(rnd() * 5)]!);
  }
  for (const [bx, by] of [[-0.09, 0.02], [0.09, 0.03], [0, -0.09]] as const) berry(g, x + bx * r, y + by * r, r * 0.085);
}
