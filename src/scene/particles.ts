/** 粒子位置生成。每颗粒子预存礼物盒、小鹿、雪花、树、星河、取景框几套位置，运动都在显卡里算。 */
import { armAngle, GAL } from './galaxy.ts';
import { buildSkin, TAG, type Skin } from './deer.ts';

export const WATER_Y = -3.05;
export const TREE_BOTTOM = -2.8;
export const TREE_TOP = 2.95;
export const STAR_Y = TREE_TOP + 0.3;
const TREE_H = TREE_TOP - TREE_BOTTOM;
const TREE_R = 2.3;
export const TIERS = 9;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** 图层编号，着色器里用同样的数字 */
export const KIND = { needle: 0, glitter: 1, strand: 2, bulb: 3, swirl: 4 } as const;

type V3 = [number, number, number];
type V4 = [number, number, number, number];
const rnd = Math.random;
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

const envelope = (h: number) => TREE_R * Math.pow(Math.max(0, 1 - h), 0.86);
/** 高度 h（0 底 1 顶）处的树半径：圆锥轮廓上叠 9 层蓬松的裙摆 */
export function treeRadius(h: number): number {
  const t = h * TIERS;
  const f = t - Math.floor(t);
  return envelope(h) * (1.06 - 0.36 * Math.pow(f, 0.8)) + 0.05;
}
export const treeY = (h: number) => TREE_BOTTOM + h * TREE_H;

/** 金色光带：从树脚一圈圈螺旋绕到树顶 */
const TURNS = 4.6;
function spiral(u: number): V3 {
  const h = 0.03 + u * 0.9;
  const a = u * TURNS * Math.PI * 2 + 0.6;
  const r = envelope(h) * 1.03 + 0.08;
  return [Math.sin(a) * r, treeY(h) + 0.035 * Math.sin(a * 3 + 1), Math.cos(a) * r];
}
/** 按弧长取点：树顶那几圈短，不会挤成一团 */
const SPIRAL_N = 800;
const SPIRAL_CUM = (() => {
  const out = [0];
  let prev = spiral(0);
  for (let i = 1; i <= SPIRAL_N; i++) {
    const p = spiral(i / SPIRAL_N);
    out.push(out[i - 1]! + Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]));
    prev = p;
  }
  return out;
})();
function along(x: number): V3 {
  const want = Math.min(1, Math.max(0, x)) * SPIRAL_CUM[SPIRAL_N]!;
  let lo = 0;
  let hi = SPIRAL_N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (SPIRAL_CUM[mid]! < want) lo = mid;
    else hi = mid;
  }
  const f = (want - SPIRAL_CUM[lo]!) / Math.max(1e-6, SPIRAL_CUM[hi]! - SPIRAL_CUM[lo]!);
  return spiral((lo + f) / SPIRAL_N);
}

export interface TreeData {
  tree: Float32Array;
  flake: Float32Array;
  galaxy: Float32Array;
  box: Float32Array;
  frame: Float32Array;
  /** 小鹿皮上的点：位置和哪只鹿、法线、跟哪两根骨头 */
  skinP: Float32Array;
  skinN: Float32Array;
  skinB: Float32Array;
  rand: Float32Array;
  /** 图层、大小、明暗 */
  meta: Float32Array;
  color: Float32Array;
  /** 雪花上是否金色、星河里离核心的距离、名字书写顺序 (0..1) */
  extra: Float32Array;
}

/** 礼物盒轮廓：棱、十字丝带、蝴蝶结 */
export function boxPoint(w: number, h: number): V3 {
  const u = rnd() - 0.5;
  const pick = rnd();
  const j = () => gauss() * 0.008;
  if (pick < 0.34) {
    const v = rnd() - 0.5;
    const f = Math.floor(rnd() * 5);
    const s = f % 2 ? 0.5 : -0.5;
    if (f === 4) return [u * w, h, v * w];
    return f < 2 ? [u * w, (v + 0.5) * h, s * w] : [s * w, (v + 0.5) * h, u * w];
  }
  const q = (pick - 0.34) / 0.66;
  if (q < 0.5) {
    const e = Math.floor(rnd() * 12);
    const a = e & 1 ? 0.5 : -0.5;
    const b = e & 2 ? 0.5 : -0.5;
    if (e < 4) return [u * w, a < 0 ? j() : h + j(), b * w];
    if (e < 8) return [b * w, a < 0 ? j() : h + j(), u * w];
    return [a * w + j(), (u + 0.5) * h, b * w + j()];
  }
  if (q < 0.8) {
    const t = (rnd() - 0.5) * 0.12 * w;
    const k = Math.floor(rnd() * 6);
    const s = k & 1 ? 0.5 : -0.5;
    return k < 2 ? [t, (u + 0.5) * h, s * w] : k < 4 ? [s * w, (u + 0.5) * h, t] : k === 4 ? [u * w, h, t] : [t, h, u * w];
  }
  const a = rnd() * Math.PI * 2;
  const side = rnd() < 0.5 ? 1 : -1;
  const lx = side * (0.5 + 0.5 * Math.cos(a)) * 0.34 * w;
  return [lx, h + 0.06 * w + Math.sin(a) * 0.15 * w + Math.abs(lx) * 0.35, gauss() * 0.02 * w];
}

/** 雪花：一个 60 度扇区里的线段，转六次。第五个数是金色标记 */
const FLAKE: [number, number, number, number, number][] = (() => {
  const s: [number, number, number, number, number][] = [[0.0, 0, 0.84, 0, 0], [0.0, 0, 0.84, 0, 0]];
  for (const [x, l] of [[0.4, 0.17], [0.52, 0.27], [0.63, 0.23], [0.73, 0.16], [0.81, 0.09]] as const)
    for (const k of [1, -1]) {
      const [cx, cy] = [Math.cos(1.0), Math.sin(1.0) * k];
      s.push([x, 0, x + l * cx, l * cy, 0]);
      if (l > 0.2) for (const t of [0.45, 0.72]) s.push([x + l * t * cx, l * t * cy, x + l * t * cx + 0.075, l * t * cy, 0]);
    }
  // 臂尖的菱形
  for (const k of [1, -1]) s.push([0.82, 0, 0.91, 0.048 * k, 0.4], [0.91, 0.048 * k, 1.03, 0, 0.4]);
  // 内圈六角星与花瓣，用金色
  const at = (r: number, deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r];
  for (const k of [1, -1]) {
    s.push([...at(0.34, 0), ...at(0.2, 30 * k), 1], [...at(0.2, 30 * k), ...at(0.085, 0), 1]);
    s.push([...at(0.34, 0), ...at(0.34, 60 * k), 0.3]);
    const [tipx, tipy] = at(0.64, 30 * k);
    s.push([...at(0.36, 30 * k), ...at(0.5, 30 * k - 8), 1], [...at(0.5, 30 * k - 8), tipx, tipy, 1], [...at(0.36, 30 * k), ...at(0.5, 30 * k + 8), 1], [...at(0.5, 30 * k + 8), tipx, tipy, 1]);
  }
  return s;
})();
const FLAKE_CUM = (() => {
  let n = 0;
  return FLAKE.map(([a, b, c, d]) => (n += Math.hypot(c - a, d - b) + 0.02));
})();
function flakePoint(): { p: V3; gold: number } {
  const x = rnd() * FLAKE_CUM[FLAKE_CUM.length - 1]!;
  const s = FLAKE[FLAKE_CUM.findIndex((c) => c >= x)]!;
  const t = rnd();
  const j = 0.007;
  const px = s[0] + (s[2] - s[0]) * t + gauss() * j;
  const py = s[1] + (s[3] - s[1]) * t + gauss() * j;
  const a = (Math.floor(rnd() * 6) * Math.PI) / 3 + Math.PI / 6;
  const R = 2.75;
  return { p: [(px * Math.cos(a) - py * Math.sin(a)) * R, (px * Math.sin(a) + py * Math.cos(a)) * R, gauss() * 0.035], gold: rnd() < s[4] ? 1 : 0 };
}

/** 星河：棒状核球、两条主臂加两条次臂、臂内侧留暗带、外围星晕 */
/**
 * 星河里的一颗星：位置和光谱（t：0 红、0.5 黄、1 蓝，大于 1.2 是粉色的电离氢云）。
 * 核球和棒是老年的橙黄星，旋臂上多是年轻的蓝白星，盘面上散着黄白星，外面一圈稀稀拉拉的晕。形状见 galaxy.ts
 */
function galaxyPoint(): { p: V3; t: number } {
  const k = rnd();
  const { bar, barA, r: R } = GAL;
  if (k < 0.1) {
    // 核球：越往中间越密
    const r = -Math.log(1 - rnd() * 0.985) * 0.5;
    const z = 2 * rnd() - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - z * z);
    return { p: [Math.cos(a) * s * r, z * r * 0.62, Math.sin(a) * s * r], t: 0.12 + 0.3 * rnd() };
  }
  if (k < 0.18) {
    const u = gauss() * bar * 0.48;
    const v = gauss() * bar * 0.15;
    return { p: [Math.cos(barA) * u - Math.sin(barA) * v, gauss() * 0.13, Math.sin(barA) * u + Math.cos(barA) * v], t: 0.15 + 0.35 * rnd() };
  }
  if (k < 0.215) {
    const r = 2 + Math.sqrt(rnd()) * (R - 1);
    const z = 2 * rnd() - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - z * z);
    return { p: [Math.cos(a) * s * r, z * r * 0.6, Math.sin(a) * s * r], t: 0.05 + 0.25 * rnd() };
  }
  if (k < 0.5) {
    // 盘面上旋臂之间的星：指数分布
    const r = Math.min(R, 1.2 - Math.log(1 - rnd() * 0.97) * 3.6);
    const a = rnd() * Math.PI * 2;
    return { p: [Math.cos(a) * r, gauss() * 0.11 * (1 - r / (R * 1.4)), Math.sin(a) * r], t: 0.3 + 0.42 * rnd() };
  }
  const major = rnd() < 0.68;
  const arm = major ? (rnd() < 0.5 ? 0 : 2) : rnd() < 0.5 ? 1 : 3;
  const r = Math.min(R, bar * 0.95 - Math.log(1 - rnd() * 0.97) * 3.4);
  const w = (major ? 0.45 : 0.55) + 0.06 * r;
  const hii = rnd() < 0.07;
  // 旋臂内侧边缘清楚（尘埃带挡着），外侧慢慢散开
  let off = gauss() * w * (hii ? 0.35 : 1);
  if (off < 0) off *= 0.7;
  // 沿着旋臂一团一团的
  const knot = 0.12 * Math.sin(r * 5.3 + arm * 2.1) + 0.06 * Math.sin(r * 13.7 + arm);
  const a = armAngle(arm, r) + (off + knot) / r;
  const young = rnd() < 0.72;
  return { p: [Math.cos(a) * r, gauss() * 0.06, Math.sin(a) * r], t: hii ? 1.5 : young ? 0.62 + 0.38 * Math.pow(rnd(), 0.7) : 0.35 + 0.3 * rnd() };
}

let skin: Skin | null = null;
/**
 * 小鹿身上的一颗粒子：皮上哪个点（站姿下的位置、法线）、哪只鹿、跟哪两根骨头动。
 * 粒子比皮上的点多，同一个点上的几颗沿着皮面错开一点。每只鹿身上有二十来颗亮成十字的星，鼻尖一定有
 */
function deerPoint(count: number): { p: V4; n: V3; b: V4 } {
  skin ??= buildSkin(12000);
  const deer = rnd() < 0.42 ? 1 : 0;
  const star = rnd() < 26 / count;
  let i = Math.floor(rnd() * skin.n);
  if (star && rnd() < 0.12) while (skin.bind[i * 4 + 3] !== TAG.nose) i = Math.floor(rnd() * skin.n);
  const [nx, ny, nz] = [skin.normal[i * 3]!, skin.normal[i * 3 + 1]!, skin.normal[i * 3 + 2]!];
  const j: V3 = [(rnd() - 0.5) * 0.02, (rnd() - 0.5) * 0.02, (rnd() - 0.5) * 0.02];
  const off = j[0] * nx + j[1] * ny + j[2] * nz;
  const [b0, b1, w, tag] = [skin.bind[i * 4]!, skin.bind[i * 4 + 1]!, skin.bind[i * 4 + 2]!, skin.bind[i * 4 + 3]!];
  const k = tag === TAG.antler || tag === TAG.eye || tag === TAG.nose ? 0.3 : 1;
  return {
    p: [skin.pos[i * 3]! + (j[0] - off * nx) * k, skin.pos[i * 3 + 1]! + (j[1] - off * ny) * k, skin.pos[i * 3 + 2]! + (j[2] - off * nz) * k, deer],
    n: [nx, ny, nz],
    b: [b0, b1, w, tag + (star ? 10 : 0)],
  };
}

export function buildTree(count: number): TreeData {
  const f = (n: number) => new Float32Array(count * n);
  const d: TreeData = { tree: f(3), flake: f(3), galaxy: f(3), box: f(3), frame: f(3), skinP: f(4), skinN: f(3), skinB: f(4), rand: f(4), meta: f(3), color: f(3), extra: f(3) };
  // 打乱写入顺序：只画前 k 颗也是均匀抽样，降档、倒影和拍照减半都靠它
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }

  let cursor = 0;
  const push = (p: V3, kind: number, size: number, shade: number, c: V3, w = rnd()) => {
    if (cursor >= count) return;
    const i = order[cursor++]!;
    d.tree.set(p, i * 3);
    const fl = flakePoint();
    d.flake.set(fl.p, i * 3);
    const g = galaxyPoint();
    d.galaxy.set(g.p, i * 3);
    d.extra.set([fl.gold, g.t, rnd()], i * 3);
    const b = boxPoint(2.1, 1.6);
    d.box.set([b[0], b[1] + WATER_Y + 0.5, b[2]], i * 3);
    const q = deerPoint(count);
    d.skinP.set(q.p, i * 4);
    d.skinN.set(q.n, i * 3);
    d.skinB.set(q.b, i * 4);
    // 取景框：沿边位置、向外偏移；少量粒子在画面前飘（z > 0）
    const drift = rnd() < 0.04;
    d.frame.set(drift ? [rnd(), rnd(), 1 + rnd()] : [rnd(), Math.pow(rnd(), 3.4) * 0.85, 0], i * 3);
    d.rand.set([rnd(), rnd(), rnd(), w], i * 4);
    d.meta.set([kind, size, shade], i * 3);
    d.color.set(c, i * 3);
  };
  const n = (pct: number) => Math.round((count * pct) / 100);

  // 树身：黄金角铺满表面的银白闪粉，枝条成簇，层底亮、层顶被上一层压暗
  const nNeedle = n(57);
  for (let i = 0; i < nNeedle; i++) {
    const h = 1 - Math.sqrt((i + 0.5) / nNeedle);
    const a = i * GOLDEN + gauss() * 0.03;
    const tier = h * TIERS;
    const fr = tier - Math.floor(tier);
    const branch = Math.pow(0.5 + 0.5 * Math.cos(a * (15 - Math.floor(tier)) + Math.floor(tier) * 2.1), 0.7);
    const depth = 0.84 + 0.2 * Math.pow(rnd(), 0.7);
    const r = treeRadius(h) * depth * (0.92 + 0.12 * branch);
    const y = treeY(h) - 0.1 * (1 - fr) * (1 - h) + gauss() * 0.02;
    const shade = (0.3 + 0.7 * Math.pow(1 - fr, 0.8)) * (0.55 + 0.45 * branch);
    push([Math.sin(a) * r, y, Math.cos(a) * r], KIND.needle, 0.8 + rnd() * 0.7, shade, [0, 1, 0.3 + 0.7 * Math.pow(rnd(), 0.55)]);
  }
  const nGlit = n(18);
  for (let i = 0; i < nGlit; i++) {
    const h = 1 - Math.sqrt((i + 0.5) / nGlit);
    const a = i * GOLDEN + rnd();
    const r = treeRadius(h) * (1.0 + gauss() * 0.04);
    const warm = rnd() < 0.6;
    push([Math.sin(a) * r, treeY(h) + gauss() * 0.04, Math.cos(a) * r], KIND.glitter, 0.75 + Math.pow(rnd(), 4) * (warm ? 2.1 : 1.5), 1, warm ? [2, 5, rnd() * 0.7] : [4, 5, rnd() * 0.25]);
  }
  // 金色光带与灯泡：沿着螺旋排，带有点宽度
  const nStrand = n(9);
  for (let i = 0; i < nStrand; i++) {
    const p = along((i + rnd()) / nStrand);
    const w = gauss() * 0.028;
    push([p[0] * (1 + w / 2), p[1] + gauss() * 0.022, p[2] * (1 + w / 2)], KIND.strand, 1.15 + rnd() * 0.6, 1, [2, 5, rnd() * 0.4], i / nStrand);
  }
  const nBulb = Math.min(330, n(1.4));
  for (let i = 0; i < nBulb; i++) {
    const big = i % 9 === 0;
    push(along((i + 0.5) / nBulb), KIND.bulb, big ? 5.6 : 1.8, 1, [5, 2, big ? 0.35 : 0.55], i / nBulb);
  }
  // 树脚水面上的光涡
  while (cursor < count) {
    const u = rnd();
    const band = Math.floor(rnd() * 5);
    const r = 2.25 + band * 0.24 + gauss() * 0.03 + 0.1 * Math.sin(u * 12.6 + band);
    const a = u * Math.PI * 2;
    push([Math.sin(a) * r, WATER_Y + 0.05 + Math.abs(gauss()) * 0.05, Math.cos(a) * r], KIND.swirl, 0.45 + rnd() * 0.45, 1, [4, 5, rnd()], band / 5);
  }
  return d;
}

/** 飘雪与星空。kind 0 小雪点，1 六角雪花，2 虚焦光斑，3 星星 */
export function buildSnow(count: number) {
  const pos = new Float32Array(count * 3);
  const meta = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const k = rnd();
    const kind = i < 46 ? 1 : i < 76 ? 2 : k < 0.3 ? 0 : 3;
    if (kind < 3) pos.set([(rnd() - 0.5) * 17, rnd() * 11, (rnd() - 0.5) * 12], i * 3);
    else {
      const a = rnd() * Math.PI * 2;
      const c = 0.02 + rnd() * 0.97;
      const s = Math.sqrt(1 - c * c);
      pos.set([Math.cos(a) * s * 50, c * 50 + WATER_Y, Math.sin(a) * s * 50], i * 3);
    }
    const size = kind === 0 ? 0.4 + rnd() * 0.7 : kind === 1 ? 3.5 + rnd() * 5 : kind === 2 ? 8 + rnd() * 9 : 1.6 + Math.pow(rnd(), 6) * 6;
    meta.set([kind, size, rnd(), rnd()], i * 4);
  }
  return { pos, meta };
}

/** 倒计时数字：把字画在离屏画布上，从笔画里随机取点 */
export function digitPoints(text: string, count: number): Float32Array {
  const S = 220;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.font = `600 ${S * 0.95}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, S / 2, S / 2 + 8);
  const px = g.getImageData(0, 0, S, S).data;
  const hit: number[] = [];
  for (let i = 0; i < S * S; i++) if (px[i * 4 + 3]! > 128) hit.push(i);
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const k = hit[Math.floor(rnd() * hit.length)] ?? 0;
    out[i * 3] = ((k % S) + rnd()) / S - 0.5;
    out[i * 3 + 1] = 0.5 - (Math.floor(k / S) + rnd()) / S;
    out[i * 3 + 2] = gauss() * 0.02;
  }
  return out;
}

/**
 * 歌名那句的字：全大写的英文用端正的衬线体（花体大写认不清），别的英文用花体，中文用黑体；有空格就拆成两行。
 * 每颗五个数：x、y、z、是不是笔画边上（边上亮一点，字更清楚）、扫笔顺序 (0..1)。
 * 整体宽约 5.7，中心在原点
 */
export function wordPoints(text: string, count: number): Float32Array {
  const parts = text.trim().split(/\s+/);
  const lines = parts.length > 1 ? [parts[0]!, parts.slice(1).join(' ')] : [text.trim()];
  const W = 1200;
  const H = lines.length > 1 ? 720 : 640;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  // 优先使用已打包的 Pinyon Script，避免 Windows/Android 退化成衬线体
  const latin = (px: number) => `400 ${px}px "Pinyon Script", "Snell Roundhand", "Apple Chancery", "Segoe Script", "Brush Script MT", Georgia, serif`;
  const caps = (px: number) => `400 ${px}px "Hoefler Text", Georgia, "Noto Serif", "Times New Roman", serif`;
  const han = (px: number) => `600 ${px}px "PingFang SC", "Hiragino Sans GB", "Source Han Sans SC", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  const isHan = (t: string) => /[\u3400-\u9fff]/.test(t);
  const isCaps = (t: string) => /^[A-Z!&.♥]+$/.test(t);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  lines.forEach((t, i) => {
    let px = lines.length > 1 ? 330 : isCaps(t) ? 520 : 340;
    const font = isHan(t) ? han : isCaps(t) ? caps : latin;
    g.font = font(px);
    const w = g.measureText(t).width;
    if (w > W * 0.92) g.font = font((px = (px * W * 0.92) / w));
    g.fillText(t, W / 2, lines.length > 1 ? H * (i ? 0.73 : 0.29) : H / 2);
  });
  const px = g.getImageData(0, 0, W, H).data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && px[(y * W + x) * 4 + 3]! > 120;
  const fill: number[] = [];
  const edge: number[] = [];
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!on(x, y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      (on(x - 3, y) && on(x + 3, y) && on(x, y - 3) && on(x, y + 3) ? fill : edge).push(y * W + x);
    }
  }
  if (!fill.length && !edge.length) fill.push((H >> 1) * W + (W >> 1));
  const spanX = Math.max(1, maxX - minX);
  const midY = H * 0.5;
  // 按笔画实际占的地方居中，大写字母没有下半截，不然会偏上
  const cy = maxY > minY ? (minY + maxY) / 2 : midY;
  const scale = 6.2 / W;
  const out = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    const isEdge = edge.length > 0 && (rnd() < 0.4 || !fill.length);
    const list = isEdge ? edge : fill;
    const k = list[Math.floor(rnd() * list.length)]!;
    const pxX = k % W;
    const pxY = Math.floor(k / W);
    const uX = Math.min(1, Math.max(0, (pxX - minX) / spanX));
    // 两行文字按行依次从左到右扫笔，边缘轮廓微微提前
    const order = lines.length > 1
      ? Math.min(1, Math.max(0, (pxY < midY ? uX * 0.52 : 0.44 + uX * 0.52) - (isEdge ? 0.03 : 0)))
      : Math.min(1, Math.max(0, uX * 0.94 - (isEdge ? 0.03 : 0)));
    out[i * 5] = (pxX + rnd() - W / 2) * scale;
    out[i * 5 + 1] = (cy - pxY - rnd()) * scale;
    out[i * 5 + 2] = gauss() * 0.03;
    out[i * 5 + 3] = isEdge ? 1 : 0;
    out[i * 5 + 4] = order;
  }
  return out;
}
