/**
 * 两只小鹿：一张连续的皮，粒子均匀撒在表面上，再蒙到一副骨架上动。
 * 皮的形状是一组粗细渐变的圆柱融在一起（站姿），启动时在上面取一批点，记下法线和跟着哪两根骨头动；
 * 粒子只记自己是哪个点，着色器按骨头的矩阵把它摆到位，再按法线让轮廓亮起来——所以转到哪个角度都还是同一只鹿。
 * 鹿角整块长在头上，只跟着头动，自己不变形。
 * 骨架在 JS 里摆好姿势、放到世界里，写进一张小浮点贴图；两只鹿各占一行，后面跟着位置和走过的路（拖尾用）。
 */
import * as THREE from 'three';

type P = [number, number, number];
export const TAG = { body: 0, antler: 1, hoof: 2, eye: 3, nose: 4, leg: 5, head: 6, tail: 7 } as const;

// ---------- 骨架 ----------

/** 骨头：转动的支点（站姿下的位置）和父骨。腿的四节左右各一套 */
const JOINTS: [name: string, parent: number, x: number, y: number, z: number][] = [
  ['chest', -1, 0.1, 0.98, 0],
  ['loin', 0, -0.2, 1.0, 0],
  ['neck', 0, 0.36, 1.06, 0],
  ['throat', 2, 0.54, 1.31, 0],
  ['head', 3, 0.67, 1.5, 0],
  ['tail', 1, -0.68, 1.09, 0],
  ['earL', 4, 0.69, 1.61, 0.05],
  ['earR', 4, 0.69, 1.61, -0.05],
];
const SPINE_N = JOINTS.length;
const FRONT: P[] = [[0.31, 0.98, 0.1], [0.25, 0.7, 0.115], [0.285, 0.41, 0.105], [0.275, 0.13, 0.105], [0.325, 0.02, 0.105]];
const HIND: P[] = [[-0.5, 1.0, 0.1], [-0.37, 0.73, 0.125], [-0.62, 0.46, 0.11], [-0.6, 0.13, 0.11], [-0.55, 0.02, 0.11]];
for (const [name, chain, parent] of [['f', FRONT, 0], ['h', HIND, 1]] as const)
  for (const s of [1, -1])
    for (let i = 0; i < 4; i++) JOINTS.push([name + (s > 0 ? 'L' : 'R') + i, i ? JOINTS.length - 1 : parent, chain[i]![0], chain[i]![1], chain[i]![2] * s]);
export const BONE_COUNT = JOINTS.length;
const HEAD = 4;
const limbBone = (hind: boolean, s: number, i: number) => SPINE_N + (hind ? 8 : 0) + (s > 0 ? 0 : 4) + i;

// ---------- 皮 ----------

/** 一段粗细渐变的圆柱：两端、两端半径、标签、跟哪根骨头、和旁边融合的软硬、横向压扁多少 */
type Prim = { a: P; b: P; ra: number; rb: number; tag: number; bone: number; k: number; flat: number; w: number };
const PRIMS: Prim[] = [];
const prim = (a: P, b: P, ra: number, rb: number, bone: number, tag: number = TAG.body, k = 0.07, flat = 1, w = 1) => PRIMS.push({ a, b, ra, rb, tag, bone, k, flat, w });

// 躯干：胸深、腰收、臀圆；横向压扁一点，正面看也修长
prim([0.22, 0.925, 0], [0.0, 0.945, 0], 0.24, 0.215, 0, TAG.body, 0.1, 1.32);
prim([0.0, 0.95, 0], [-0.34, 0.995, 0], 0.212, 0.158, 1, TAG.body, 0.1, 1.22);
prim([-0.36, 0.995, 0], [-0.55, 0.985, 0], 0.165, 0.15, 1, TAG.body, 0.1, 1.12);
prim([0.14, 1.09, 0], [0.33, 1.11, 0], 0.095, 0.1, 0, TAG.body, 0.1, 1.3);
prim([0.31, 0.9, 0], [0.41, 1.01, 0], 0.175, 0.145, 0, TAG.body, 0.1, 1.28);
// 脖子：下粗上细，往前上方挺着
prim([0.35, 1.06, 0], [0.51, 1.27, 0], 0.17, 0.112, 2, TAG.body, 0.1, 1.35);
prim([0.51, 1.27, 0], [0.665, 1.49, 0], 0.112, 0.084, 3, TAG.body, 0.08, 1.25);
// 头：脑壳、口鼻、下颌、鼻尖
prim([0.68, 1.545, 0], [0.79, 1.53, 0], 0.09, 0.08, HEAD, TAG.head, 0.05, 1.12, 1.4);
prim([0.79, 1.52, 0], [0.99, 1.45, 0], 0.07, 0.045, HEAD, TAG.head, 0.045, 1.1, 1.5);
prim([0.73, 1.485, 0], [0.94, 1.425, 0], 0.062, 0.034, HEAD, TAG.head, 0.045, 1.1, 1.4);
prim([1.022, 1.449, 0], [1.032, 1.446, 0], 0.036, 0.034, HEAD, TAG.nose, 0.012, 1, 5);
// 尾巴：短短一撮，往上翘
prim([-0.68, 1.09, 0], [-0.83, 1.17, 0], 0.056, 0.012, 5, TAG.tail, 0.03, 1, 1.4);
for (const s of [1, -1]) {
  const z = (p: P): P => [p[0], p[1], p[2] * s];
  // 耳朵：叶子形，往后上方支着
  const ear = s > 0 ? 6 : 7;
  prim(z([0.69, 1.6, 0.055]), z([0.6, 1.65, 0.15]), 0.018, 0.036, ear, TAG.head, 0.012, 1, 1.5);
  prim(z([0.6, 1.65, 0.15]), z([0.49, 1.68, 0.24]), 0.036, 0.005, ear, TAG.head, 0.012, 1, 1.5);
  prim(z([0.815, 1.545, 0.063]), z([0.825, 1.545, 0.064]), 0.015, 0.015, HEAD, TAG.eye, 0.002, 1, 9);
  // 前腿：肩、上臂、前臂、管骨、蹄
  prim(z([0.27, 1.02, 0.085]), z([0.27, 0.72, 0.105]), 0.13, 0.072, limbBone(false, s, 0), TAG.body, 0.06, 1);
  prim(z(FRONT[1]!), z(FRONT[2]!), 0.068, 0.034, limbBone(false, s, 1), TAG.leg, 0.035, 1, 1.35);
  prim(z(FRONT[2]!), z(FRONT[3]!), 0.034, 0.023, limbBone(false, s, 2), TAG.leg, 0.02, 1, 1.7);
  prim(z(FRONT[3]!), z(FRONT[4]!), 0.027, 0.034, limbBone(false, s, 3), TAG.hoof, 0.015, 1, 2);
  // 后腿：大腿、小腿、飞节往下、蹄
  prim(z([-0.5, 0.95, 0.07]), z([-0.38, 0.76, 0.115]), 0.145, 0.098, limbBone(true, s, 0), TAG.body, 0.06, 1);
  prim(z(HIND[1]!), z(HIND[2]!), 0.092, 0.036, limbBone(true, s, 1), TAG.leg, 0.04, 1, 1.3);
  prim(z(HIND[2]!), z(HIND[3]!), 0.036, 0.024, limbBone(true, s, 2), TAG.leg, 0.02, 1, 1.7);
  prim(z(HIND[3]!), z(HIND[4]!), 0.028, 0.034, limbBone(true, s, 3), TAG.hoof, 0.015, 1, 2);
  // 鹿角：主干先往后往外、再往上弯成一张弓，分叉从弓背上朝上长、朝里朝外错开，从侧面、正面、斜面看都是一副张开的角
  const beam: P[] = [[0.7, 1.615, 0.04], [0.625, 1.69, 0.13], [0.5, 1.745, 0.25], [0.365, 1.815, 0.365], [0.255, 1.935, 0.445], [0.2, 2.09, 0.475], [0.205, 2.25, 0.445]];
  const R = [0.028, 0.0255, 0.023, 0.0205, 0.0175, 0.0135, 0.006];
  const tine = (from: P, mid: P, tip: P, r: number) => {
    prim(z(from), z(mid), r, r * 0.8, HEAD, TAG.antler, 0.012, 1, 3.2);
    prim(z(mid), z(tip), r * 0.8, r * 0.3, HEAD, TAG.antler, 0.008, 1, 3.6);
  };
  for (let i = 0; i < beam.length - 1; i++) prim(z(beam[i]!), z(beam[i + 1]!), R[i]!, R[i + 1]!, HEAD, TAG.antler, 0.014, 1, 2.8);
  // 长短、朝向都不一样，免得像梳子
  tine(beam[0]!, [0.8, 1.69, 0.09], [0.86, 1.8, 0.1], 0.018); // 眉叉，朝前
  tine(beam[1]!, [0.68, 1.775, 0.13], [0.705, 1.865, 0.115], 0.016);
  tine(beam[2]!, [0.545, 1.885, 0.25], [0.62, 2.03, 0.215], 0.0185);
  tine(beam[3]!, [0.4, 1.97, 0.4], [0.475, 2.13, 0.385], 0.0175);
  tine(beam[4]!, [0.14, 1.965, 0.52], [0.05, 2.045, 0.56], 0.0145);
  tine(beam[5]!, [0.285, 2.2, 0.525], [0.35, 2.32, 0.535], 0.0135);
}

/** 点到一段粗细渐变圆柱表面的距离（里面为负） */
function dist(q: Prim, x: number, y: number, z: number) {
  const [ax, ay, az] = q.a;
  const bx = q.b[0] - ax;
  const by = q.b[1] - ay;
  const bz = (q.b[2] - az) * q.flat;
  const px = x - ax;
  const py = y - ay;
  const pz = (z - az) * q.flat;
  const u = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / Math.max(1e-9, bx * bx + by * by + bz * bz)));
  const dx = px - bx * u;
  const dy = py - by * u;
  const dz = pz - bz * u;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (q.ra + (q.rb - q.ra) * u);
}

export interface Skin {
  n: number;
  /** 站姿下的位置 */
  pos: Float32Array;
  normal: Float32Array;
  /** 主要跟哪根骨头、另外跟哪根、另外那根占多少、标签 */
  bind: Float32Array;
}

/** 固定的随机数，每次打开都是同一只鹿 */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 在融好的皮上均匀取 n 个点。只和挨着的几段比距离，几十毫秒算完 */
export function buildSkin(n: number): Skin {
  const rnd = seeded(20261224);
  const near = PRIMS.map((p) => {
    const box = (q: Prim) => [0, 1, 2].map((i) => [Math.min(q.a[i]!, q.b[i]!) - Math.max(q.ra, q.rb) - 0.1, Math.max(q.a[i]!, q.b[i]!) + Math.max(q.ra, q.rb) + 0.1]);
    const A = box(p);
    return PRIMS.filter((q) => box(q).every(([lo, hi], i) => lo! < A[i]![1]! && hi! > A[i]![0]!));
  });
  const area = PRIMS.map((p) => (Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]) + p.ra + p.rb) * (p.ra + p.rb) * p.w);
  const cum: number[] = [];
  area.reduce((s, v) => (cum.push(s + v), s + v), 0);
  const total = cum[cum.length - 1]!;
  const field = (list: Prim[], x: number, y: number, z: number) => {
    let d = 1e9;
    for (const q of list) {
      const e = dist(q, x, y, z);
      const g = q.k - Math.abs(d - e);
      d = e < d ? e : d;
      if (g > 0) d -= (g * g * 0.25) / q.k;
    }
    return d;
  };
  const N = Math.round(n * 1.9);
  const pos = new Float32Array(N * 3);
  const normal = new Float32Array(N * 3);
  const bind = new Float32Array(N * 4);
  const want = new Float32Array(N);
  const E = 0.004;
  let i = 0;
  for (let tries = 0; i < N && tries < N * 12; tries++) {
    const pick = rnd() * total;
    const pi = cum.findIndex((v) => v >= pick);
    const p = PRIMS[pi]!;
    const list = near[pi]!;
    // 在这一段的表面上随便挑一点：两端按半球、中间按圆柱
    const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]);
    const along = rnd() * (len + p.ra + p.rb) - p.ra;
    const u = Math.max(0, Math.min(1, along / Math.max(1e-6, len)));
    const c = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - c * c);
    let d: P = [Math.cos(a) * s, c, Math.sin(a) * s];
    const ax: P = [(p.b[0] - p.a[0]) / Math.max(len, 1e-6), (p.b[1] - p.a[1]) / Math.max(len, 1e-6), (p.b[2] - p.a[2]) / Math.max(len, 1e-6)];
    if (along > 0 && along < len) {
      const k = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
      d = [d[0] - ax[0] * k, d[1] - ax[1] * k, d[2] - ax[2] * k];
      const l = Math.hypot(...d) || 1;
      d = [d[0] / l, d[1] / l, d[2] / l];
    }
    const r = p.ra + (p.rb - p.ra) * u;
    let x = p.a[0] + (p.b[0] - p.a[0]) * u + d[0] * r;
    let y = p.a[1] + (p.b[1] - p.a[1]) * u + d[1] * r;
    let z = p.a[2] + (p.b[2] - p.a[2]) * u + (d[2] * r) / p.flat;
    let f = field(list, x, y, z);
    // 埋在别的部位里面太深的不要
    if (f < -Math.min(0.075, r * 0.75)) continue;
    let nx = 0;
    let ny = 0;
    let nz = 1;
    for (let it = 0; it < (Math.abs(f) > 0.012 ? 2 : 1); it++) {
      nx = field(list, x + E, y, z) - f;
      ny = field(list, x, y + E, z) - f;
      nz = field(list, x, y, z + E) - f;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      x -= nx * f;
      y -= ny * f;
      z -= nz * f;
      f = field(list, x, y, z);
    }
    // 跟哪两根骨头：离得最近的两根，按远近分；越靠近接缝越对半，皮就不会折
    let b0 = p.bone;
    let d0 = 1e9;
    let b1 = p.bone;
    let d1 = 1e9;
    if (p.tag !== TAG.antler && p.tag !== TAG.eye && p.tag !== TAG.nose) {
      for (const q of list) {
        if (q.tag === TAG.antler || q.tag === TAG.eye) continue;
        // 左腿的皮不跟右腿走
        if (q.a[2] * z < 0 && Math.abs(q.a[2]) > 0.02) continue;
        const e = Math.max(0, dist(q, x, y, z));
        if (q.bone === b0 ? e < d0 : e < d0) {
          if (q.bone !== b0) [b1, d1] = [b0, d0];
          [b0, d0] = [q.bone, e];
        } else if (q.bone !== b0 && e < d1) [b1, d1] = [q.bone, e];
      }
    }
    const soft = p.tag === TAG.body ? 0.09 : p.tag === TAG.leg || p.tag === TAG.hoof ? 0.03 : 0.04;
    const w = d1 > 1e8 ? 0 : 0.5 * Math.max(0, 1 - (d1 - d0) / soft);
    if (Math.abs(f) > 0.01) continue;
    pos.set([x, y, z], i * 3);
    normal.set([nx, ny, nz], i * 3);
    bind.set([b0, b1, w, p.tag], i * 4);
    want[i] = p.w;
    i++;
  }
  // 接缝处两段的点会叠在一起：数数每颗附近有多少颗，挤的地方按比例去掉，整张皮就匀了
  const got = i;
  const CELL = 0.036;
  const key = (x: number, y: number, z: number) => (Math.floor(x / CELL) + 64) * 16384 + (Math.floor(y / CELL) + 8) * 128 + (Math.floor(z / CELL) + 64);
  const grid = new Map<number, number[]>();
  for (let j = 0; j < got; j++) {
    const k = key(pos[j * 3]!, pos[j * 3 + 1]!, pos[j * 3 + 2]!);
    const c = grid.get(k);
    if (c) c.push(j);
    else grid.set(k, [j]);
  }
  const keep = new Float32Array(got);
  for (let j = 0; j < got; j++) {
    const [x, y, z] = [pos[j * 3]!, pos[j * 3 + 1]!, pos[j * 3 + 2]!];
    let c = 0;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++)
      for (const q of grid.get(key(x + a * CELL, y + b * CELL, z + d * CELL)) ?? []) {
        const r2 = (pos[q * 3]! - x) ** 2 + (pos[q * 3 + 1]! - y) ** 2 + (pos[q * 3 + 2]! - z) ** 2;
        // 对面那层皮、旁边别的部位不算
        if (r2 < CELL * CELL && normal[q * 3]! * normal[j * 3]! + normal[q * 3 + 1]! * normal[j * 3 + 1]! + normal[q * 3 + 2]! * normal[j * 3 + 2]! > 0) c += 1 / want[q]!;
      }
    // 细的地方（腿、角）一圈本来就短，不算挤
    keep[j] = bind[j * 4 + 3] === TAG.body || bind[j * 4 + 3] === TAG.leg ? 1 / Math.max(1, c) : 0;
  }
  const ranked = Array.from(keep).filter((v) => v > 0).sort((a, b) => a - b);
  const mid = ranked[Math.floor(ranked.length * 0.7)] ?? 1;
  const chosen: number[] = [];
  for (let j = 0; j < got; j++) if (keep[j] === 0 || rnd() < keep[j]! / mid) chosen.push(j);
  // 打乱，只用前面几颗也是均匀的
  for (let j = chosen.length - 1; j > 0; j--) {
    const q = Math.floor(rnd() * (j + 1));
    [chosen[j], chosen[q]] = [chosen[q]!, chosen[j]!];
  }
  const m = Math.min(n, chosen.length);
  const skin: Skin = { n: m, pos: new Float32Array(m * 3), normal: new Float32Array(m * 3), bind: new Float32Array(m * 4) };
  for (let j = 0; j < m; j++) {
    const q = chosen[j]!;
    skin.pos.set(pos.subarray(q * 3, q * 3 + 3), j * 3);
    skin.normal.set(normal.subarray(q * 3, q * 3 + 3), j * 3);
    skin.bind.set(bind.subarray(q * 4, q * 4 + 4), j * 4);
  }
  return skin;
}

// ---------- 姿势 ----------

/**
 * 一跃八拍（0 是腾空舒展，约 0.4 落前蹄，0.5 收拢，0.75 后腿蹬地、前腿收起），循环。
 * 角度是度，0 垂直向下，正值朝前。每对腿一前一后，领先的一条和跟着的一条各一组。
 */
const G = {
  f0: [[32, 30, 20, 8, -6, 8, 26, 33], [26, 20, 10, -2, -10, -4, 14, 26]],
  f1: [[50, 48, 44, 36, 20, 60, 75, 66], [42, 34, 28, 16, 2, 22, 52, 54]],
  f2: [[50, 46, 27, -8, -46, -84, -66, 24], [42, 32, -4, -36, -74, -82, -76, -20]],
  h0: [[-24, -18, -8, 12, 28, 22, 6, -14], [-20, -10, 4, 24, 34, 26, 10, -8]],
  h1: [[-84, -92, -90, -72, -50, -62, -72, -76], [-78, -84, -72, -52, -46, -56, -64, -68]],
  h2: [[-46, -44, -18, 10, 26, 14, -8, -34], [-42, -26, 4, 20, 28, 18, -2, -24]],
  /** 身子俯仰 */
  pitch: [5, 1, -3, 1, 9, 15, 19, 13],
  /** 背脊弓起（正）、舒展（负） */
  arch: [-7, -5, 0, 7, 11, 8, 1, -5],
};
const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** 循环的平滑曲线（周期 Catmull-Rom） */
function cyc(keys: readonly number[], phase: number) {
  const n = keys.length;
  const t = (((phase % 1) + 1) % 1) * n;
  const i = Math.floor(t);
  const f = t - i;
  const k = (j: number) => keys[(i + j + n) % n]!;
  const [a, b, c, d] = [k(-1), k(0), k(1), k(2)];
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

/** 一个姿势：步态相位、站定、低头、在天上、转头看对方、时间（耳朵尾巴呼吸用） */
export interface Pose {
  phase: number;
  /** 0 奔跑，1 站定 */
  stand: number;
  /** 低头碰鼻尖 */
  bow: number;
  /** 0 地上跑，1 在天上飞 */
  fly: number;
  /** 头往哪边转（弧度，正值朝鹿的左边 +z） */
  look: number;
  /** 秒，给耳朵、尾巴、呼吸这些不跟步子走的小动作 */
  t: number;
  /** 两只错开一点，免得动作一模一样 */
  seed: number;
}

/** 3×4 矩阵，按行存 */
type M = Float64Array;
const mul = (a: M, b: M): M => {
  const o = new Float64Array(12);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++) o[r * 4 + c] = a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0);
  return o;
};
/** 绕支点先转头（yaw）再俯仰（pitch） */
const about = (p: readonly number[], pitch: number, yaw = 0, tx = 0, ty = 0, tz = 0): M => {
  const [c, s, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)];
  const R = [c * cy, -s, -c * sy, s * cy, c, -s * sy, sy, 0, cy];
  const o = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    o.set([R[r * 3]!, R[r * 3 + 1]!, R[r * 3 + 2]!], r * 4);
    o[r * 4 + 3] = p[r]! + [tx, ty, tz][r]! - (R[r * 3]! * p[0]! + R[r * 3 + 1]! * p[1]! + R[r * 3 + 2]! * p[2]!);
  }
  return o;
};
const apply = (m: M, p: readonly number[]): P => [0, 1, 2].map((r) => m[r * 4]! * p[0]! + m[r * 4 + 1]! * p[1]! + m[r * 4 + 2]! * p[2]! + m[r * 4 + 3]!) as P;
const joint = (b: number): P => [JOINTS[b]![2], JOINTS[b]![3], JOINTS[b]![4]];
const restAngle = (a: P, b: P) => Math.atan2(b[0] - a[0], a[1] - b[1]);
const REST_F = [0, 1, 2, 3].map((i) => restAngle(FRONT[i]!, FRONT[i + 1]!));
const REST_H = [0, 1, 2, 3].map((i) => restAngle(HIND[i]!, HIND[i + 1]!));

/** 腾空舒展那一下多停一会儿，落地收腿快一点：轻就轻在这里 */
export const float = (phase: number, k: number) => phase - (k / TAU) * Math.sin(phase * TAU);

/** 摆好一副骨架（鹿自己的坐标，站着时脚底在 y=0） */
function rig(o: Pose, lift = 0): M[] {
  const { stand, bow, fly, look, t, seed } = o;
  const run = 1 - stand;
  const ph = float(o.phase, 0.3 + 0.22 * fly);
  // 天上每一跃更舒展，收腿收得浅一点
  const amp = 1 - 0.18 * fly;
  const breathe = Math.sin(t * 2.1 + seed);
  const pitch = cyc(G.pitch, ph) * RAD * run * (1 - 0.25 * fly);
  const arch = cyc(G.arch, ph) * RAD * run + 0.012 * breathe * stand;
  const m: M[] = [];
  m[0] = about([-0.1, 0.98, 0], pitch, 0, 0, lift + 0.006 * breathe * stand, 0);
  // 腰往下收（弓背）或放平（舒展）
  m[1] = mul(m[0], about(joint(1), arch * 1.5));
  // 脖子抵消身体的俯仰，头基本是平的，只轻轻点一点
  const nod = 0.045 * Math.sin(ph * TAU - 0.9) * run;
  const down = -bow;
  m[2] = mul(m[0], about(joint(2), -pitch * 0.45 + nod + down * 0.42, look * 0.3));
  m[3] = mul(m[2], about(joint(3), -pitch * 0.2 + nod * 0.6 + down * 0.12, look * 0.3));
  m[4] = mul(m[3], about(joint(4), -pitch * 0.2 - nod * 0.8 + down * 0.05, look * 0.4));
  m[5] = mul(m[1], about(joint(5), 0.35 * Math.sin(ph * TAU + 0.6) * run - 0.15 * fly, 0.5 * Math.sin(t * 6.5 + seed) * (0.15 + 0.5 * stand)));
  for (const s of [1, -1]) {
    const flick = Math.pow(Math.max(0, Math.sin(t * 0.9 + s * 1.3 + seed * 2)), 14);
    m[s > 0 ? 6 : 7] = mul(m[4], about(joint(s > 0 ? 6 : 7), 0.16 * Math.sin(ph * TAU + 0.4) * run + 0.12 * run + 0.25 * flick * Math.sin(t * 38), 0));
  }
  // 腿：每节的角度是相对地面的，不跟着身子俯仰，所以每次都从支点重新摆
  const limb = (hind: boolean, s: number, rest: number[], angles: number[]) => {
    const chain = hind ? HIND : FRONT;
    const base = m[hind ? 1 : 0]!;
    let at = apply(base, [chain[0]![0], chain[0]![1], chain[0]![2] * s]);
    for (let i = 0; i < 4; i++) {
      const p: P = [chain[i]![0], chain[i]![1], chain[i]![2] * s];
      const mat = about(p, angles[i]! - rest[i]!, 0, at[0] - p[0], at[1] - p[1], at[2] - p[2]);
      m[limbBone(hind, s, i)] = mat;
      const q = chain[i + 1]!;
      at = apply(mat, [q[0], q[1], q[2] * s]);
    }
  };
  const mixA = (g: number, rest: number) => rest + (g * RAD - rest) * run * amp;
  for (const s of [1, -1]) {
    const L = s > 0 ? 0 : 1;
    const f = [0, 1, 2].map((i) => mixA(cyc(([G.f0, G.f1, G.f2] as const)[i]![L]!, ph), REST_F[i]! + (i === 0 ? 0.03 * s * stand : 0)));
    // 蹄子跟着管骨，离地时往后勾
    limb(false, s, REST_F, [...f, f[2]! + (REST_F[3]! - REST_F[2]!) * (0.35 + 0.65 * stand) - 0.25 * run * Math.max(0, -Math.sin(f[2]!))]);
    const h = [0, 1, 2].map((i) => mixA(cyc(([G.h0, G.h1, G.h2] as const)[i]![L]!, ph), REST_H[i]! + (i === 0 ? -0.03 * s * stand : 0)));
    limb(true, s, REST_H, [...h, h[2]! + (REST_H[3]! - REST_H[2]!) * (0.3 + 0.7 * stand)]);
  }
  return m;
}

const REST: Pose = { phase: 0, stand: 0, bow: 0, fly: 0, look: 0, t: 0, seed: 0 };
/** 蹄子最低点有多低 */
const lowest = (m: M[]) => {
  let low = Infinity;
  for (const hind of [false, true]) for (const s of [1, -1]) {
    const q = (hind ? HIND : FRONT)[4]!;
    low = Math.min(low, apply(m[limbBone(hind, s, 3)]!, [q[0], q[1], q[2] * s])[1] - 0.03);
  }
  return low;
};
/** 地上每一拍身子抬多高：蹄子着地时正好踩在水面上，腾空那段走一道抛物线 */
const LIFT_N = 96;
const LIFT = (() => {
  const raw = Array.from({ length: LIFT_N }, (_, i) => {
    const p = i / LIFT_N;
    const u = (((p - 0.77) % 1) + 1) % 1 / 0.42; // 0.77 离地，1.19 落地
    return -lowest(rig({ ...REST, phase: p })) + (u < 1 ? 0.17 * Math.sin(Math.PI * u) : 0);
  });
  return raw.map((_, i) => [-3, -2, -1, 0, 1, 2, 3].reduce((a, d) => a + raw[(i + d + LIFT_N) % LIFT_N]!, 0) / 7);
})();

/** 拖尾记多少个过去的位置 */
export const TRAIL = 24;
/** 贴图一行：每根骨头三格（矩阵三行），然后位置、侧向，再是走过的路 */
export const HERD_W = BONE_COUNT * 3 + 2 + TRAIL;

/** 一只鹿此刻在哪、朝哪、多大 */
export interface DeerState extends Pose {
  x: number;
  y: number;
  z: number;
  /** 朝向：0 朝 +x（画面右），π/2 朝镜头 */
  yaw: number;
  /** 抬头（爬升）为正 */
  pitch: number;
  scale: number;
  /** 转弯时往里侧倾 */
  roll: number;
  /** 显不显：0 到 1 */
  go: number;
}

/** 四只蹄子尖：左前、右前、左后、右后 */
const tips = (m: M[]): P[] => [false, true].flatMap((hind) => [1, -1].map((s) => {
  const q = (hind ? HIND : FRONT)[4]!;
  return apply(m[limbBone(hind, s, 3)]!, [q[0], q[1], q[2] * s]);
}));
/** 摆好姿势、放进世界里的一副骨架 */
export function placed(d: DeerState): M[] {
  const run = 1 - d.stand;
  const ground = cyc(LIFT, d.phase) * run;
  const air = 0.04 + 0.05 * Math.cos(d.phase * TAU);
  const local = rig(d, ground * (1 - d.fly) + air * d.fly * run);
  // 站定时脚底正好在 y=0
  const [cy, sy] = [Math.cos(d.yaw), Math.sin(d.yaw)];
  const pitch = about([-0.05, 0.95, 0], d.pitch);
  const [cr, sr] = [Math.cos(d.roll), Math.sin(d.roll)];
  const roll = Float64Array.from([1, 0, 0, 0, 0, cr, -sr, 0.95 - 0.95 * cr, 0, sr, cr, -0.95 * sr]);
  const k = d.scale;
  const lean = mul(roll, pitch);
  // 起跳前抬头，身子绕着腰转会把后蹄压进水里：往上托一点，后蹄撑在水面上蹬出去
  const sink = d.pitch > 0.005 && d.fly < 1 ? Math.max(0, -Math.min(...tips(local).map((p) => apply(lean, p)[1]))) * run * (1 - d.fly) : 0;
  const world = Float64Array.from([cy * k, 0, -sy * k, d.x, 0, k, 0, d.y + sink * k, sy * k, 0, cy * k, d.z]);
  const root = mul(world, lean);
  return local.map((m) => mul(root, m));
}
/** 鼻尖在世界里的位置（测试碰没碰上用） */
export const noseOf = (d: DeerState) => apply(placed(d)[HEAD]!, [1.066, 1.446, 0]);

/** 四只蹄子尖此刻在哪（冰花用） */
export const hoofsOf = (d: DeerState): P[] => tips(placed(d));
/** 胸前拴缰绳的地方 */
export const chestOf = (d: DeerState) => apply(placed(d)[0]!, [0.42, 0.98, 0]);

export class Herd {
  readonly tex: THREE.DataTexture;
  private data = new Float32Array(HERD_W * 2 * 4);

  constructor() {
    this.tex = new THREE.DataTexture(this.data, HERD_W, 2, THREE.RGBAFormat, THREE.FloatType);
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter;
    this.tex.needsUpdate = true;
  }

  /** trail：这只鹿过去的位置，从新到旧，TRAIL 个 */
  set(row: number, d: DeerState, trail: readonly P[]) {
    const o = row * HERD_W * 4;
    placed(d).forEach((m, i) => this.data.set(m, o + i * 12));
    const b = BONE_COUNT * 3;
    this.data.set([d.x, d.y, d.z, d.go], o + b * 4);
    this.data.set([-Math.sin(d.yaw), 0, Math.cos(d.yaw), d.scale], o + (b + 1) * 4);
    for (let k = 0; k < TRAIL; k++) {
      const p = trail[k] ?? [d.x, d.y, d.z];
      this.data.set([p[0], p[1], p[2], 0], o + (b + 2 + k) * 4);
    }
    this.tex.needsUpdate = true;
  }
}
