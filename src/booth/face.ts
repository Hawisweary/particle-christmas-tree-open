/**
 * 跟着脸走的道具：人脸结果换算、逐帧平滑，以及每套道具的画法。
 * 取景框和成片用同一套画法，所以拍下来的样子和看到的一样。
 */
import type { Face3dFrame, FaceFrame } from '../input/recognizer.ts';
import { OneEuroAngle, OneEuroFilter, OneEuroVec2 } from '../utils/oneEuro.ts';
import type { Prop, Rect } from './options.ts';
import { blitSticker, drawSticker } from './stickers.ts';

/**
 * 一张脸，坐标是画面比例（已按显示方向镜像好）。
 * x、y 是两眼中点；s 是脸宽占画面高度的比例；r 是两眼连线的倾角。
 * yaw、pitch、lm、bs 在按需启用 FaceLandmarker 后填充。
 */
export interface Face {
  x: number;
  y: number;
  s: number;
  r: number;
  nx: number;
  ny: number;
  a: number;
  wx: number;
  wy: number;
  yaw?: number;
  pitch?: number;
  /** 镜像后的 478 个 3D 关键点 */
  lm?: { x: number; y: number; z: number }[];
  bs?: Face3dFrame['bs'];
}

/** 从 4×4 列主序变换矩阵近似提取偏航角 yaw / 俯仰角 pitch（弧度） */
function matrixAngles(m?: number[]): { yaw: number; pitch: number } {
  if (!m || m.length < 11) return { yaw: 0, pitch: 0 };
  const yaw = Math.atan2(m[8]!, Math.hypot(m[9]!, m[10]!));
  const pitch = Math.atan2(-m[9]!, m[10]!);
  return { yaw: Math.max(-0.9, Math.min(0.9, yaw)), pitch: Math.max(-0.7, Math.min(0.7, pitch)) };
}

/** 识别结果 → Face。aspect 是画面宽高比，mirror 为真时左右翻转 */
export function toFace(f: FaceFrame, aspect: number, mirror: boolean, ext?: Face3dFrame): Face {
  const X = (v: number) => (mirror ? 1 - v : v);
  const k = f.kp;
  let e = [
    [X(k[0]!), k[1]!],
    [X(k[2]!), k[3]!],
  ] as [number, number][];
  e = e.sort((p, q) => p[0] - q[0]);
  const [l, r] = e as [[number, number], [number, number]];
  const ang = matrixAngles(ext?.matrix);
  return {
    x: (l[0] + r[0]) / 2,
    y: (l[1] + r[1]) / 2,
    s: f.box[2] * aspect,
    r: Math.atan2(r[1] - l[1], (r[0] - l[0]) * aspect),
    nx: X(k[4]!),
    ny: k[5]!,
    a: 1,
    wx: 0,
    wy: 0,
    yaw: mirror ? -ang.yaw : ang.yaw,
    pitch: ang.pitch,
    lm: ext?.lm.map((p) => ({ x: X(p.x), y: p.y, z: p.z })),
    bs: ext?.bs,
  };
}

interface Track {
  goal: Face;
  cur: Face;
  seen: number;
  vx: number;
  vy: number;
  sx: number;
  sy: number;
  posF: OneEuroVec2;
  noseF: OneEuroVec2;
  sizeF: OneEuroFilter;
  rotF: OneEuroAngle;
}

const lerpAngle = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** 识别每秒十几到二十几次，用 1€ Filter 自适应平滑：静止极稳、转头几乎零延迟 */
export class FaceTracker {
  private tracks: Track[] = [];
  private aspect = 16 / 9;

  update(list: Face[], aspect: number, now: number) {
    this.aspect = aspect;
    const free = new Set(this.tracks);
    // 大脸先配，多人入镜时不串
    for (const f of [...list].sort((a, b) => b.s - a.s).slice(0, 3)) {
      let best: Track | null = null;
      let bestD = Infinity;
      for (const t of free) {
        const d = Math.hypot((t.goal.x - f.x) * aspect, t.goal.y - f.y);
        if (d < bestD && d < Math.max(0.12, t.goal.s * 0.9)) [best, bestD] = [t, d];
      }
      if (!best) {
        const tSec = now / 1000;
        const posF = new OneEuroVec2({ minCutoff: 1.2, beta: 0.08 });
        const noseF = new OneEuroVec2({ minCutoff: 1.3, beta: 0.08 });
        const sizeF = new OneEuroFilter({ minCutoff: 1.0, beta: 0.05 });
        const rotF = new OneEuroAngle({ minCutoff: 1.1, beta: 0.06 });
        posF.reset(f.x, f.y, tSec);
        noseF.reset(f.nx, f.ny, tSec);
        sizeF.reset(f.s, tSec);
        rotF.reset(f.r, tSec);
        this.tracks.push({ goal: { ...f }, cur: { ...f, a: 0 }, seen: now, vx: 0, vy: 0, sx: 0, sy: 0, posF, noseF, sizeF, rotF });
        continue;
      }
      free.delete(best);
      const tSec = now / 1000;
      const g = best.goal;
      [g.x, g.y] = best.posF.filter(f.x, f.y, tSec);
      [g.nx, g.ny] = best.noseF.filter(f.nx, f.ny, tSec);
      g.s = best.sizeF.filter(f.s, tSec);
      g.r = best.rotF.filter(f.r, tSec);
      g.yaw = f.yaw;
      g.pitch = f.pitch;
      g.lm = f.lm;
      g.bs = f.bs;
      best.seen = now;
    }
  }

  tick(dt: number, now: number) {
    const k = 1 - Math.exp(-dt * 24);
    const step = Math.max(1e-3, dt);
    this.tracks = this.tracks.filter((t) => {
      const c = t.cur;
      const g = t.goal;
      const visible = now - t.seen < 380;
      c.a += ((visible ? 1 : 0) - c.a) * (1 - Math.exp(-dt * (visible ? 9 : 6)));
      const [px, py] = [c.x, c.y];
      c.x += (g.x - c.x) * k;
      c.y += (g.y - c.y) * k;
      c.nx += (g.nx - c.nx) * k;
      c.ny += (g.ny - c.ny) * k;
      c.s += (g.s - c.s) * k;
      c.r = lerpAngle(c.r, g.r, k);
      c.yaw = (c.yaw ?? 0) + ((g.yaw ?? 0) - (c.yaw ?? 0)) * k;
      c.pitch = (c.pitch ?? 0) + ((g.pitch ?? 0) - (c.pitch ?? 0)) * k;
      c.lm = g.lm;
      c.bs = g.bs;
      // 头一动，发箍上的星星往反方向甩一下再弹回来
      const vx = ((c.x - px) * this.aspect) / Math.max(0.05, c.s) / step;
      const vy = (c.y - py) / Math.max(0.05, c.s) / step;
      const ax = (vx - t.vx) / step;
      const ay = (vy - t.vy) / step;
      [t.vx, t.vy] = [vx, vy];
      t.sx += (-140 * c.wx - 7 * t.sx - Math.max(-60, Math.min(60, ax)) * 0.6) * step;
      t.sy += (-140 * c.wy - 7 * t.sy - Math.max(-60, Math.min(60, ay)) * 0.6) * step;
      c.wx = Math.max(-0.25, Math.min(0.25, c.wx + t.sx * step));
      c.wy = Math.max(-0.25, Math.min(0.25, c.wy + t.sy * step));
      return visible || c.a > 0.01;
    });
  }

  get faces(): Face[] {
    return this.tracks.filter((t) => t.cur.a > 0.01).map((t) => ({ ...t.cur }));
  }
  get seeing() {
    return this.tracks.some((t) => t.cur.a > 0.5);
  }
  clear() {
    this.tracks = [];
  }
}

type G = CanvasRenderingContext2D;

/**
 * 把道具画进一格照片。sw、sh 是原始画面尺寸，r 是这一格在画布上的位置；
 * 和照片一样按"铺满居中裁切"换算。live 为真时用缓存小图，逐帧画得动。
 */
export interface Extras {
  scarf?: boolean;
  makeup?: boolean;
  eyeLight?: boolean;
  autoPair?: boolean;
  reactions?: boolean;
  faceMesh?: boolean;
  exprSens?: number;
}
const PAIR_PROPS: Exclude<Prop, 'none'>[] = ['santa', 'deer', 'stars', 'crown'];
export function drawProps(g: G, prop: Prop, faces: readonly Face[], sw: number, sh: number, r: Rect, t: number, live = false, extra: Extras = {}) {
  const showReact = extra.reactions !== false;
  const hasReaction = showReact && faces.some((f) => f.bs);
  const showMesh = !!extra.faceMesh && faces.some((f) => f.lm && f.lm.length >= 468);
  const autoOn = !!extra.autoPair && faces.length >= 2;
  if ((prop === 'none' && !extra.scarf && !extra.makeup && !extra.eyeLight && !hasReaction && !showMesh && !autoOn) || !faces.length || !sw || !sh) return;
  const sens = Math.max(0.5, Math.min(1.5, extra.exprSens ?? 1));
  const k = Math.max(r.w / sw, r.h / sh);
  const ox = r.x + (r.w - sw * k) / 2;
  const oy = r.y + (r.h - sh * k) / 2;
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  faces.forEach((f, idx) => {
    if (f.a <= 0.01) return;
    const activeProp: Prop = autoOn ? PAIR_PROPS[idx % PAIR_PROPS.length]! : prop;
    const W = f.s * sh * k;
    const cx = ox + f.x * sw * k;
    const cy = oy + f.y * sh * k;
    // 鼻尖换到脸的局部坐标
    const [dx, dy] = [ox + f.nx * sw * k - cx, oy + f.ny * sh * k - cy];
    const nose: [number, number] = [dx * Math.cos(-f.r) - dy * Math.sin(-f.r), dx * Math.sin(-f.r) + dy * Math.cos(-f.r)];
    const yawShift = (f.yaw ?? 0) * W * 0.24;
    const pitchShift = (f.pitch ?? 0) * W * 0.16;
    const foreshort = Math.max(0.76, Math.cos(f.yaw ?? 0));
    const mapCtx = { ox, oy, sw, sh, k, cx, cy };
    // 挑眉时头饰轻轻弹起
    const browBounce = showReact && f.bs && f.bs.browUp > 0.42 / sens ? -W * Math.min(0.18, (f.bs.browUp - 0.42 / sens) * 0.35) : 0;
    g.save();
    g.globalAlpha = f.a;
    g.translate(cx, cy);
    g.rotate(f.r);
    if (extra.eyeLight) drawEyeLight(g, W, f, mapCtx);
    if (extra.makeup) makeup(g, W, nose, t, live, f, mapCtx);
    if (extra.scarf) {
      g.save();
      // 围巾跟着脖子走，并随头部偏航做轻微 3D 透视偏移
      g.rotate(-f.r * 0.7);
      g.translate(yawShift * 0.35, -pitchShift * 0.25);
      scarf(g, W);
      g.restore();
    }
    if (extra.faceMesh && f.lm && f.lm.length >= 468) drawFaceMesh(g, W, f, nose, mapCtx);
    // 表情彩蛋（启用 FaceLandmarker 后无需戴道具也会触发）
    if (showReact && f.bs) drawReactions(g, W, f, nose, t, live, mapCtx, sens);
    if (activeProp !== 'none') {
      g.save();
      g.translate(yawShift, pitchShift + browBounce);
      g.scale(foreshort, 1);
      PAINT[activeProp](g, W, f, nose, t, live);
      if (showReact && f.bs && f.bs.browUp > 0.45 / sens) glow(g, 0, -W * 1.15, W * 0.28, '#ffe9a8', 0.48);
      g.restore();
    }
    g.restore();
  });
  // 实时 AR 姿态与表情读数（仅在取景框中显示，成片导出不印调试数据）
  if (live && extra.faceMesh && faces[0]?.bs) {
    drawPoseHud(g, r, faces[0]);
  }
  g.restore();
}

const MESH_LOOPS: number[][] = [
  // 面部外轮廓
  [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10],
  // 左右眉
  [70, 63, 105, 66, 107],
  [300, 293, 334, 296, 336],
  // 左右眼眶
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33],
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 263],
  // 鼻梁与鼻翼
  [168, 6, 197, 195, 5, 4, 1],
  [98, 97, 2, 326, 327],
  // 外唇与内唇
  [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 61],
  [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191, 78],
  // 颧骨与下颌结构线
  [234, 117, 118, 101, 36, 205, 50, 123, 147],
  [454, 346, 347, 330, 266, 425, 280, 352, 376],
  [10, 151, 9, 8, 168],
];

/** AR 专业模式：绘制 478 点拓扑线框、虹膜光环与 3D 姿态三轴 */
function drawFaceMesh(g: G, W: number, f: Face, nose: [number, number], m: MapCtx) {
  const lm = f.lm;
  if (!lm || lm.length < 468) return;
  g.save();
  g.lineWidth = Math.max(1, W * 0.0045);
  g.strokeStyle = 'rgba(135, 232, 255, 0.52)';
  g.lineJoin = 'round';
  for (const loop of MESH_LOOPS) {
    g.beginPath();
    loop.forEach((idx, i) => {
      const pt = lm[idx];
      if (!pt) return;
      const [lx, ly] = toLocal(pt, f.r, m);
      if (i) g.lineTo(lx, ly);
      else g.moveTo(lx, ly);
    });
    g.stroke();
  }
  // 虹膜定位环
  g.strokeStyle = 'rgba(255, 218, 128, 0.85)';
  g.lineWidth = Math.max(1.2, W * 0.0055);
  for (const idx of [468, 473]) {
    const pt = lm[idx];
    if (!pt) continue;
    const [ix, iy] = toLocal(pt, f.r, m);
    g.beginPath();
    g.arc(ix, iy, W * 0.036, 0, Math.PI * 2);
    g.stroke();
  }
  // 稀疏发光顶点（避免过密花眼）
  g.fillStyle = 'rgba(255, 236, 178, 0.82)';
  for (let i = 0; i < 468; i += 9) {
    const pt = lm[i];
    if (!pt) continue;
    const [px, py] = toLocal(pt, f.r, m);
    g.beginPath();
    g.arc(px, py, Math.max(1.1, W * 0.006), 0, Math.PI * 2);
    g.fill();
  }
  // 头部 3D 姿态坐标轴（鼻尖出发：红 X / 绿 Y / 蓝 Z）
  const [nx, ny] = nose;
  const yaw = f.yaw ?? 0;
  const pitch = f.pitch ?? 0;
  const L = W * 0.24;
  g.lineWidth = Math.max(1.6, W * 0.009);
  const axis = (tx: number, ty: number, color: string) => {
    g.strokeStyle = color;
    g.beginPath();
    g.moveTo(nx, ny);
    g.lineTo(nx + tx, ny + ty);
    g.stroke();
  };
  axis(Math.cos(yaw) * L, Math.sin(yaw) * Math.sin(pitch) * L, 'rgba(255,95,112,0.9)');
  axis(0, -Math.cos(pitch) * L * 0.88, 'rgba(92,235,160,0.9)');
  axis(Math.sin(yaw) * L * 1.15, Math.sin(pitch) * L * 0.9, 'rgba(110,195,255,0.95)');
  g.restore();
}

/** 实时取景框 3D 姿态与表情 Blendshape 读数 */
function drawPoseHud(g: G, r: Rect, f: Face) {
  const bs = f.bs!;
  const deg = (rad = 0) => `${Math.round((rad * 180) / Math.PI)}°`;
  const active: string[] = [];
  if (bs.smile > 0.2) active.push(`SMILE ${Math.round(bs.smile * 100)}%`);
  if (bs.blinkL > 0.25) active.push(`BLINK_L ${Math.round(bs.blinkL * 100)}%`);
  if (bs.blinkR > 0.25) active.push(`BLINK_R ${Math.round(bs.blinkR * 100)}%`);
  if (bs.jawOpen > 0.15) active.push(`JAW ${Math.round(bs.jawOpen * 100)}%`);
  if (bs.pucker > 0.25) active.push(`PUCKER ${Math.round(bs.pucker * 100)}%`);
  if (bs.browUp > 0.25) active.push(`BROW ${Math.round(bs.browUp * 100)}%`);
  const line1 = `3D AR · YAW ${deg(f.yaw)}  PITCH ${deg(f.pitch)}  ROLL ${deg(f.r)}`;
  const line2 = active.length ? active.slice(0, 3).join(' · ') : 'NEUTRAL · 等待表情';
  const fs = Math.max(12, Math.min(20, Math.round(Math.min(r.w, r.h) * 0.022)));
  g.save();
  g.font = `600 ${fs}px ui-monospace, Menlo, Consolas, monospace`;
  const w = Math.max(g.measureText(line1).width, g.measureText(line2).width) + fs * 1.6;
  const h = fs * 3.1;
  const x = r.x + fs * 0.9;
  const y = r.y + fs * 0.9;
  g.fillStyle = 'rgba(8, 12, 22, 0.62)';
  g.strokeStyle = 'rgba(135, 232, 255, 0.45)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.roundRect(x, y, w, h, fs * 0.55);
  g.fill();
  g.stroke();
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillStyle = 'rgba(150, 236, 255, 0.95)';
  g.fillText(line1, x + fs * 0.8, y + fs * 0.45);
  g.fillStyle = active.length ? '#ffd984' : 'rgba(244,239,230,0.68)';
  g.fillText(line2, x + fs * 0.8, y + fs * 1.75);
  g.restore();
}

/** 不按画面换算，直接在原点画一套：按钮上的小图用 */
export function paintProp(g: G, prop: Prop, W: number, t = 0) {
  if (prop === 'none') return;
  const f: Face = { x: 0, y: 0, s: 1, r: 0, nx: 0, ny: 0, a: 1, wx: 0, wy: 0 };
  PAINT[prop](g, W, f, [0, W * 0.42], t, false);
}

const sticker = (g: G, kind: 'hat' | 'antlers' | 'star' | 'flake' | 'holly', w: number, live: boolean) => (live ? blitSticker(g, kind, w) : drawSticker(g, kind, w));

/** 发光点，叠加模式 */
function glow(g: G, x: number, y: number, R: number, color: string, a: number) {
  const q = g.createRadialGradient(x, y, 0, x, y, R);
  q.addColorStop(0, color);
  q.addColorStop(1, `${color}00`);
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha *= a;
  g.fillStyle = q;
  g.fillRect(x - R, y - R, R * 2, R * 2);
  g.restore();
}

/** 头顶一道弧上均匀排开的点：从左耳上方到右耳上方 */
const crownArc = (n: number, W: number, from = 0.16, to = 0.84): [number, number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const f = n === 1 ? 0.5 : from + ((to - from) * i) / (n - 1);
    const a = Math.PI * (1 + f);
    return [Math.cos(a) * W * 0.6, -W * 0.5 + Math.sin(a) * W * 0.5, a + Math.PI / 2];
  });

/** 每套道具：原点在两眼中点，y 向下，W 是脸宽 */
const PAINT: Record<Exclude<Prop, 'none'>, (g: G, W: number, f: Face, nose: [number, number], t: number, live: boolean) => void> = {
  santa(g, W, f, _n, t, live) {
    g.save();
    g.translate(W * 0.06, -W * 0.92);
    g.rotate(-0.08);
    sticker(g, 'hat', W * 1.5, live);
    if (f.bs && f.bs.smile > 0.35) glow(g, W * 0.62, -W * 0.1, W * 0.22, '#fff0b8', 0.6 + 0.25 * Math.sin(t * 7));
    g.restore();
  },
  deer(g, W, f, nose, t, live) {
    g.save();
    g.translate(0, -W * 1.16);
    sticker(g, 'antlers', W * 1.4, live);
    g.restore();
    // 红鼻子，微笑时会明显亮起来
    const [x, y] = nose;
    const smileBoost = f.bs && f.bs.smile > 0.35 ? 0.55 : 0;
    const R = W * (0.085 + smileBoost * 0.015);
    glow(g, x, y, R * (3.2 + smileBoost * 1.4), '#ff3b3b', 0.35 + smileBoost * 0.45 + 0.2 * Math.sin(t * 3));
    const q = g.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.05, x, y, R * 1.05);
    q.addColorStop(0, '#ffb0a8');
    q.addColorStop(0.45, '#e8242f');
    q.addColorStop(1, '#8a0b14');
    g.fillStyle = q;
    g.beginPath();
    g.arc(x, y, R, 0, 7);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.75)';
    g.beginPath();
    g.ellipse(x - R * 0.35, y - R * 0.42, R * 0.26, R * 0.16, -0.5, 0, 7);
    g.fill();
  },
  stars(g, W, f, _n, t, live) {
    // 发箍
    g.lineCap = 'round';
    for (const [lw, c] of [[0.075, '#7a0f1c'], [0.05, '#d8283a'], [0.014, 'rgba(255,220,220,.6)']] as const) {
      g.lineWidth = W * lw;
      g.strokeStyle = c;
      g.beginPath();
      g.ellipse(0, -W * 0.42, W * 0.6, W * 0.52, 0, Math.PI * 1.06, Math.PI * 1.94);
      g.stroke();
    }
    // 两根弹簧，顶上各一颗星星，头动时晃
    for (const s of [-1, 1]) {
      const bx = s * W * 0.3;
      const by = -W * 0.86;
      const ex = bx + s * W * 0.14 + f.wx * W * 1.6;
      const ey = by - W * 0.5 + f.wy * W * 1.2;
      g.lineWidth = W * 0.018;
      g.strokeStyle = '#e9edf5';
      g.beginPath();
      const n = 26;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const wig = Math.sin(u * Math.PI * 9) * W * 0.035 * (1 - u * 0.3);
        const [px, py] = [bx + (ex - bx) * u, by + (ey - by) * u];
        const [nx, ny] = [-(ey - by), ex - bx];
        const l = Math.hypot(nx, ny) || 1;
        g.lineTo(px + (nx / l) * wig, py + (ny / l) * wig);
      }
      g.stroke();
      glow(g, ex, ey, W * 0.3, '#ffd36a', 0.55 + 0.25 * Math.sin(t * 4 + s));
      g.save();
      g.translate(ex, ey);
      g.rotate(s * 0.25 + f.wx * 2);
      sticker(g, 'star', W * 0.36, live);
      g.restore();
    }
  },
  halo(g, W, _f, _n, t) {
    const y = -W * 1.32 + Math.sin(t * 2.2) * W * 0.035;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (const [lw, a, c] of [[0.2, 0.18, '#ffcf6a'], [0.1, 0.4, '#ffd98a'], [0.045, 0.85, '#ffeec2'], [0.016, 1, '#ffffff']] as const) {
      g.globalAlpha = a;
      g.lineWidth = W * lw;
      g.strokeStyle = c;
      g.beginPath();
      g.ellipse(0, y, W * 0.46, W * 0.12, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
    // 光环上转圈的小光点
    for (let i = 0; i < 5; i++) {
      const a = t * 1.3 + (i * Math.PI * 2) / 5;
      const front = Math.sin(a) > 0;
      glow(g, Math.cos(a) * W * 0.46, y + Math.sin(a) * W * 0.12, W * (front ? 0.07 : 0.045), '#ffffff', front ? 0.9 : 0.5);
    }
  },
  crown(g, W, _f, _n, t, live) {
    const pts = crownArc(7, W, 0.12, 0.88);
    pts.forEach(([x, y, a], i) => {
      const mid = 1 - Math.abs(i - 3) / 3;
      const s = W * (0.17 + mid * 0.17);
      glow(g, x, y - mid * W * 0.08, s * 0.62, '#bfe4ff', 0.3 + 0.18 * Math.sin(t * 3 + i));
      g.save();
      g.translate(x, y - mid * W * 0.08);
      g.rotate(a * 0.3 + t * 0.25 * (i % 2 ? 1 : -1));
      sticker(g, 'flake', s, live);
      g.restore();
    });
  },
  wreath(g, W, _f, _n, t, live) {
    const pts = crownArc(6, W, 0.08, 0.92);
    pts.forEach(([x, y, a], i) => {
      g.save();
      g.translate(x, y);
      g.rotate(a + (i % 2 ? 0.5 : -0.4));
      sticker(g, 'holly', W * 0.42, live);
      g.restore();
    });
    // 中间一颗小金铃似的光点
    glow(g, 0, -W * 1.0, W * 0.16, '#ffe39a', 0.5 + 0.2 * Math.sin(t * 2.5));
  },
  beard(g, W, _f, nose) {
    // 复古金丝圆眼镜
    g.save();
    g.strokeStyle = '#f2c972';
    g.lineWidth = W * 0.028;
    for (const s of [-1, 1]) {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.beginPath();
      g.arc(s * W * 0.25, 0, W * 0.19, 0, 7);
      g.fill();
      g.stroke();
    }
    g.beginPath();
    g.moveTo(-W * 0.06, 0);
    g.quadraticCurveTo(0, -W * 0.05, W * 0.06, 0);
    g.stroke();
    // 蓬松白胡子 + 卷翘八字胡
    const [nx, ny] = nose;
    g.fillStyle = '#fffdf8';
    g.shadowColor = 'rgba(0,0,0,0.2)';
    g.shadowBlur = W * 0.04;
    for (const [dx, dy, r] of [
      [-0.36, 0.32, 0.17], [0.36, 0.32, 0.17], [-0.28, 0.52, 0.2], [0.28, 0.52, 0.2],
      [-0.14, 0.68, 0.21], [0.14, 0.68, 0.21], [0, 0.78, 0.23],
    ] as const) {
      g.beginPath();
      g.arc(nx + dx * W, ny + dy * W, r * W, 0, 7);
      g.fill();
    }
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(nx, ny + W * 0.12);
      g.bezierCurveTo(nx + s * W * 0.18, ny + W * 0.04, nx + s * W * 0.38, ny + W * 0.22, nx + s * W * 0.44, ny + W * 0.08);
      g.bezierCurveTo(nx + s * W * 0.32, ny + W * 0.3, nx + s * W * 0.12, ny + W * 0.24, nx, ny + W * 0.18);
      g.fill();
    }
    g.restore();
  },
  elf(g, W, _f, _n, t, live) {
    // 冰雪精灵尖耳 + 金耳扣 + 额心雪花宝石
    g.save();
    for (const s of [-1, 1]) {
      const q = g.createLinearGradient(s * W * 0.54, 0, s * W * 0.96, -W * 0.24);
      q.addColorStop(0, '#f4cfbe');
      q.addColorStop(0.7, '#ffe0d4');
      q.addColorStop(1, '#ffd4c8');
      g.fillStyle = q;
      g.beginPath();
      g.moveTo(s * W * 0.54, W * 0.04);
      g.quadraticCurveTo(s * W * 0.78, -W * 0.02, s * W * 0.98, -W * 0.22);
      g.quadraticCurveTo(s * W * 0.84, W * 0.22, s * W * 0.56, W * 0.26);
      g.closePath();
      g.fill();
      g.strokeStyle = '#f5ca6d';
      g.lineWidth = W * 0.022;
      g.beginPath();
      g.arc(s * W * 0.78, W * 0.02, W * 0.05, 0, 7);
      g.stroke();
    }
    glow(g, 0, -W * 0.32, W * 0.22, '#bcecff', 0.45 + 0.2 * Math.sin(t * 2.8));
    g.translate(0, -W * 0.32);
    sticker(g, 'flake', W * 0.2, live);
    g.restore();
  },
  ice(g, W, _f, _n, t) {
    // 冰晶雕花半面面具
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(205,238,255,0.88)';
    g.lineWidth = W * 0.022;
    g.fillStyle = 'rgba(170,220,255,0.18)';
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(0, W * 0.05);
      g.bezierCurveTo(s * W * 0.14, -W * 0.26, s * W * 0.58, -W * 0.22, s * W * 0.62, -W * 0.04);
      g.bezierCurveTo(s * W * 0.54, W * 0.14, s * W * 0.22, W * 0.18, 0, W * 0.05);
      g.fill();
      g.stroke();
      fourPointStar(g, s * W * 0.5, -W * 0.08, W * 0.09, '#eaf7ff');
    }
    fourPointStar(g, 0, -W * 0.24, W * (0.11 + 0.02 * Math.sin(t * 3.2)), '#ffffff');
    g.restore();
  },
  gems(g, W, _f, _n, t) {
    // 泪痣碎钻妆：眼下泪滴珍珠钻 + 额头星芒贴钻
    g.save();
    const pts: [number, number, number][] = [
      [-0.28, 0.16, 0.032], [-0.21, 0.18, 0.02], [-0.35, 0.19, 0.022],
      [0.28, 0.16, 0.032], [0.21, 0.18, 0.02], [0.35, 0.19, 0.022],
      [0, -0.34, 0.048], [-0.08, -0.31, 0.022], [0.08, -0.31, 0.022],
    ];
    pts.forEach(([px, py, rr], i) => {
      const tw = 0.72 + 0.28 * Math.sin(t * 4.2 + i * 1.1);
      glow(g, px * W, py * W, rr * W * 3.2, '#e8f6ff', 0.6 * tw);
      fourPointStar(g, px * W, py * W, rr * W * 2.1, '#ffffff');
    });
    g.restore();
  },
};

interface MapCtx { ox: number; oy: number; sw: number; sh: number; k: number; cx: number; cy: number }
function toLocal(p: { x: number; y: number }, r: number, m: MapCtx): [number, number] {
  const dx = m.ox + p.x * m.sw * m.k - m.cx;
  const dy = m.oy + p.y * m.sh * m.k - m.cy;
  return [dx * Math.cos(-r) - dy * Math.sin(-r), dx * Math.sin(-r) + dy * Math.cos(-r)];
}

/** 四芒星火花路径，比纯圆光晕在亮背景下更清晰 */
function fourPointStar(g: G, x: number, y: number, r: number, color: string) {
  g.save();
  g.translate(x, y);
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.22;
    if (i === 0) g.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  g.closePath();
  g.fill();
  g.restore();
}

/** 美图级眼神光 + 轻微去黑眼圈 + 微笑牙白提亮 */
function drawEyeLight(g: G, W: number, f: Face, m: MapCtx) {
  const lm = f.lm;
  if (lm && lm.length >= 474) {
    // 双层窗花高光眼神光
    for (const idx of [468, 473]) {
      const pt = lm[idx];
      if (!pt) continue;
      const [ex, ey] = toLocal(pt, f.r, m);
      glow(g, ex - W * 0.012, ey - W * 0.016, W * 0.048, '#ffffff', 0.92);
      g.save();
      g.fillStyle = 'rgba(255,255,255,0.86)';
      g.fillRect(ex - W * 0.022, ey - W * 0.028, W * 0.015, W * 0.015);
      g.fillRect(ex + W * 0.008, ey + W * 0.004, W * 0.009, W * 0.009);
      g.restore();
    }
    // 眼下轻微提亮（减淡黑眼圈）
    for (const idx of [145, 374]) {
      const pt = lm[idx];
      if (!pt) continue;
      const [ux, uy] = toLocal(pt, f.r, m);
      glow(g, ux, uy + W * 0.04, W * 0.13, '#ffeede', 0.14);
    }
    // 微笑/张嘴时唇内轻微提亮牙白
    if (f.bs && (f.bs.smile > 0.28 || f.bs.jawOpen > 0.18)) {
      const inner = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
      g.save();
      g.globalCompositeOperation = 'screen';
      g.globalAlpha *= 0.18;
      g.fillStyle = '#fffef8';
      g.beginPath();
      inner.forEach((idx, i) => {
        const [lx, ly] = toLocal(lm[idx]!, f.r, m);
        if (i) g.lineTo(lx, ly);
        else g.moveTo(lx, ly);
      });
      g.closePath();
      g.fill();
      g.restore();
    }
  } else {
    for (const s of [-1, 1]) glow(g, s * W * 0.26 - W * 0.01, -W * 0.012, W * 0.05, '#ffffff', 0.85);
  }
}

/** 478 点表情触发动效：微笑飘爱心与星芒、眨眼眼角四角星、张嘴/嘟嘴吐清晰冬日白雾与彩色星尘 */
function drawReactions(g: G, W: number, f: Face, nose: [number, number], t: number, live: boolean, m: MapCtx, sens = 1) {
  const bs = f.bs;
  if (!bs) return;
  const smileT = 0.35 / sens;
  const blinkT = 0.45 / sens;
  const jawT = 0.28 / sens;
  const puckerT = 0.4 / sens;
  if (bs.smile > smileT) {
    const k = Math.min(1, (bs.smile - smileT) / 0.35);
    // 两颊暖粉红晕
    for (const s of [-1, 1]) glow(g, s * W * 0.34, W * 0.26, W * 0.22, '#ff85a8', 0.28 * k);
    for (let i = 0; i < 6; i++) {
      const side = i % 2 ? 1 : -1;
      const p = (t * 0.72 + i * 0.17) % 1;
      const x = side * W * (0.42 + p * 0.34 + Math.sin(t * 2.8 + i * 1.4) * 0.05);
      const y = W * (0.28 - p * 0.92);
      const sz = W * (0.14 + (i % 3) * 0.03) * (0.75 + Math.sin(p * Math.PI) * 0.45);
      g.save();
      g.globalAlpha *= Math.sin(p * Math.PI) * (0.55 + 0.45 * k);
      g.translate(x, y);
      g.rotate(Math.sin(t * 2 + i) * 0.22);
      if (i % 2 === 0) {
        if (live) blitSticker(g, 'heart', sz);
        else drawSticker(g, 'heart', sz);
      } else {
        if (live) blitSticker(g, 'star', sz * 0.95);
        else drawSticker(g, 'star', sz * 0.95);
      }
      g.restore();
    }
  }
  if (bs.blinkL > blinkT || bs.blinkR > blinkT) {
    const isLeft = bs.blinkL > bs.blinkR;
    const strength = Math.min(1, (Math.max(bs.blinkL, bs.blinkR) - blinkT) / 0.35);
    const lmPt = f.lm?.[isLeft ? 263 : 33];
    const [ex, ey] = lmPt ? toLocal(lmPt, f.r, m) : [isLeft ? -W * 0.28 : W * 0.28, -W * 0.02];
    const r = W * (0.18 + strength * 0.1);
    glow(g, ex, ey, r * 1.35, '#ffe89a', 0.85 * strength);
    g.save();
    g.globalAlpha *= 0.95;
    fourPointStar(g, ex, ey, r, '#fffdf0');
    fourPointStar(g, ex + (isLeft ? -1 : 1) * W * 0.13, ey - W * 0.1, r * 0.45, '#ffd470');
    g.restore();
  }
  if (bs.jawOpen > jawT || bs.pucker > puckerT) {
    const mp = f.lm?.[13] ? toLocal(f.lm[13], f.r, m) : [nose[0], nose[1] + W * 0.24] as [number, number];
    const power = Math.min(1, Math.max((bs.jawOpen - jawT) / 0.35, (bs.pucker - puckerT) / 0.35));
    g.save();
    for (let i = 0; i < 6; i++) {
      const p = (t * 0.85 + i * 0.165) % 1;
      const r = W * (0.12 + p * 0.34);
      const x = mp[0] + Math.sin(t * 2.2 + i * 1.3) * W * 0.08 * p;
      const y = mp[1] + W * 0.03 - p * W * 0.42;
      const q = g.createRadialGradient(x, y, 0, x, y, r);
      const a = Math.max(0.1, power) * Math.sin(p * Math.PI) * 0.56;
      q.addColorStop(0, `rgba(245,250,255,${a.toFixed(3)})`);
      q.addColorStop(0.6, `rgba(225,240,255,${(a * 0.45).toFixed(3)})`);
      q.addColorStop(1, 'rgba(225,240,255,0)');
      g.fillStyle = q;
      g.fillRect(x - r, y - r, r * 2, r * 2);
      if (i % 2 === 0 && p > 0.15 && p < 0.85) {
        g.save();
        g.globalAlpha *= Math.sin(p * Math.PI) * power * 0.85;
        g.translate(x + W * (i % 4 === 0 ? 0.06 : -0.06), y);
        const kind = i % 6 === 0 ? 'heart' : i % 4 === 0 ? 'star' : 'flake';
        if (live) blitSticker(g, kind, W * 0.095);
        else drawSticker(g, kind, W * 0.095);
        g.restore();
      }
    }
    g.restore();
  }
}

/** 圣诞妆：两颊腮红、鼻梁金色亮片、眼角雪花；有 478 点时精确贴合唇釉与颧骨 */
function makeup(g: G, W: number, nose: [number, number], t: number, live: boolean, f?: Face, m?: MapCtx) {
  g.save();
  // 有 478 点时按真实唇轮廓画水润红润唇釉
  const lm = f?.lm;
  if (lm && m && lm.length >= 468) {
    const outer = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
    g.save();
    g.globalAlpha *= 0.38;
    g.fillStyle = '#d93855';
    g.beginPath();
    outer.forEach((idx, i) => {
      const [lx, ly] = toLocal(lm[idx]!, f.r, m);
      if (i) g.lineTo(lx, ly);
      else g.moveTo(lx, ly);
    });
    g.closePath();
    g.fill();
    g.restore();
    // 瞳孔星光 Catchlight
    for (const idx of [468, 473]) {
      const pt = lm[idx];
      if (!pt) continue;
      const [ex, ey] = toLocal(pt, f.r, m);
      glow(g, ex - W * 0.012, ey - W * 0.015, W * 0.045, '#fffdf5', 0.85);
    }
  }
  const cheekPts: [number, number][] = lm && m && lm.length >= 468
    ? [toLocal(lm[117]!, f!.r, m), toLocal(lm[346]!, f!.r, m)]
    : [[-W * 0.37, W * 0.36], [W * 0.37, W * 0.36]];
  for (const [x, y] of cheekPts) {
    g.save();
    g.translate(x, y);
    g.scale(1, 0.72);
    const q = g.createRadialGradient(0, 0, 0, 0, 0, W * 0.2);
    q.addColorStop(0, 'rgba(255,92,128,.42)');
    q.addColorStop(0.6, 'rgba(255,110,140,.2)');
    q.addColorStop(1, 'rgba(255,120,150,0)');
    g.fillStyle = q;
    g.beginPath();
    g.arc(0, 0, W * 0.2, 0, 7);
    g.fill();
    g.restore();
  }
  g.globalCompositeOperation = 'lighter';
  const dots = [[-0.24, 0.27], [-0.17, 0.22], [-0.08, 0.2], [0.08, 0.2], [0.17, 0.22], [0.24, 0.27], [-0.3, 0.33], [0.3, 0.33], [0, nose[1] / W - 0.12]];
  dots.forEach(([dx, dy], i) => {
    const tw = 0.55 + 0.45 * Math.sin(t * 5 + i * 1.7);
    const R = W * (0.012 + (i % 3) * 0.004);
    const q = g.createRadialGradient(dx! * W, dy! * W, 0, dx! * W, dy! * W, R * 3);
    q.addColorStop(0, `rgba(255,250,230,${0.95 * tw})`);
    q.addColorStop(0.35, `rgba(255,210,120,${0.6 * tw})`);
    q.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = q;
    g.fillRect(dx! * W - R * 3, dy! * W - R * 3, R * 6, R * 6);
  });
  g.globalCompositeOperation = 'source-over';
  g.translate(W * 0.5, W * 0.06);
  g.rotate(t * 0.4);
  sticker(g, 'flake', W * 0.13, live);
  g.restore();
}

/** 红白条纹的毛线围巾，一头垂下来 */
function scarf(g: G, W: number) {
  const y = W * 1.18;
  const hw = W * 0.72;
  const th = W * 0.3;
  const red = g.createLinearGradient(0, y - th, 0, y + th);
  red.addColorStop(0, '#e2343d');
  red.addColorStop(0.5, '#c21f2c');
  red.addColorStop(1, '#8e1420');
  const band = () => {
    g.beginPath();
    g.moveTo(-hw, y - th * 0.55);
    g.quadraticCurveTo(0, y + th * 0.25, hw, y - th * 0.55);
    g.lineTo(hw * 1.02, y + th * 0.45);
    g.quadraticCurveTo(0, y + th * 1.35, -hw * 1.02, y + th * 0.45);
    g.closePath();
  };
  // 垂下来的一头
  g.save();
  g.translate(hw * 0.42, y + th * 0.5);
  g.rotate(-0.12);
  const [tw, tl] = [W * 0.3, W * 0.95];
  g.fillStyle = red;
  g.beginPath();
  g.roundRect(-tw / 2, 0, tw, tl, W * 0.04);
  g.fill();
  g.fillStyle = '#fff3ea';
  for (const k of [0.45, 0.62]) g.fillRect(-tw / 2, tl * k, tw, tl * 0.07);
  g.strokeStyle = '#d42a35';
  g.lineWidth = W * 0.02;
  g.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const x = -tw / 2 + (tw * (i + 0.5)) / 6;
    g.beginPath();
    g.moveTo(x, tl);
    g.lineTo(x + W * 0.01, tl + W * 0.09);
    g.stroke();
  }
  g.restore();
  // 绕脖子的一圈
  g.save();
  g.shadowColor = 'rgba(0,0,0,.3)';
  g.shadowBlur = W * 0.06;
  g.shadowOffsetY = W * 0.03;
  g.fillStyle = red;
  band();
  g.fill();
  g.restore();
  g.save();
  band();
  g.clip();
  g.fillStyle = '#fff3ea';
  for (const k of [-0.15, 0.32]) {
    g.beginPath();
    g.moveTo(-hw * 1.1, y + th * k - th * 0.08);
    g.quadraticCurveTo(0, y + th * (k + 0.8), hw * 1.1, y + th * k - th * 0.08);
    g.lineTo(hw * 1.1, y + th * k + th * 0.08);
    g.quadraticCurveTo(0, y + th * (k + 0.96), -hw * 1.1, y + th * k + th * 0.08);
    g.fill();
  }
  // 毛线纹路
  g.strokeStyle = 'rgba(0,0,0,.14)';
  g.lineWidth = W * 0.012;
  for (let x = -hw; x < hw; x += W * 0.07) {
    g.beginPath();
    g.moveTo(x, y - th);
    g.lineTo(x + W * 0.035, y + th * 1.3);
    g.stroke();
  }
  g.restore();
}
