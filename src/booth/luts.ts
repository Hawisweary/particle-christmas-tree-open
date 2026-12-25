/**
 * 程序化 32×32×32 3D LUT 胶片调色表（纯数学计算，零外链、零额外大文件，WebGL2 sampler3D 直读）。
 * 包含：Kodak Portra 400、Cinestill 800T、Fuji Pro 400H、Ilford HP5 银盐黑白。
 */
export type LutName = 'portra' | 'cinestill' | 'fuji' | 'hp5';
export const LUT_SIZE = 32;

export interface CustomLut {
  name: string;
  size: number;
  data: Uint8Array;
  version: number;
}

let customLut: CustomLut | null = null;
let customVer = 0;

export const getCustomLut = () => customLut;
export function setCustomLut(name: string, size: number, data: Uint8Array): CustomLut {
  customLut = { name, size, data, version: ++customVer };
  return customLut;
}

/** 解析标准 Adobe / DaVinci Resolve .cube 3D LUT 文件（纯本地、支持任意 LUT_3D_SIZE 与 DOMAIN_MIN/MAX） */
export function parseCubeLut(text: string): { size: number; data: Uint8Array } {
  let size = 0;
  let dMin: [number, number, number] = [0, 0, 0];
  let dMax: [number, number, number] = [1, 1, 1];
  const vals: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    if (/^LUT_3D_SIZE\s+/i.test(line)) {
      size = Math.round(Number(line.split(/\s+/)[1]));
      continue;
    }
    if (/^DOMAIN_MIN\s+/i.test(line)) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every(Number.isFinite)) dMin = [p[0]!, p[1]!, p[2]!];
      continue;
    }
    if (/^DOMAIN_MAX\s+/i.test(line)) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every(Number.isFinite)) dMax = [p[0]!, p[1]!, p[2]!];
      continue;
    }
    if (/^[A-Z_]+/i.test(line)) continue;
    const nums = line.split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.slice(0, 3).every(Number.isFinite)) {
      vals.push(nums[0]!, nums[1]!, nums[2]!);
    }
  }
  if (!size || size < 2 || size > 65) throw new Error('无效的 LUT_3D_SIZE');
  const expected = size * size * size;
  if (vals.length < expected * 3) throw new Error(`.cube 数据行数不足：需要 ${expected}，实际 ${Math.floor(vals.length / 3)}`);
  const data = new Uint8Array(expected * 4);
  const sR = Math.max(1e-5, dMax[0] - dMin[0]);
  const sG = Math.max(1e-5, dMax[1] - dMin[1]);
  const sB = Math.max(1e-5, dMax[2] - dMin[2]);
  for (let i = 0; i < expected; i++) {
    data[i * 4] = Math.round(clamp01((vals[i * 3]! - dMin[0]) / sR) * 255);
    data[i * 4 + 1] = Math.round(clamp01((vals[i * 3 + 1]! - dMin[1]) / sG) * 255);
    data[i * 4 + 2] = Math.round(clamp01((vals[i * 3 + 2]! - dMin[2]) / sB) * 255);
    data[i * 4 + 3] = 255;
  }
  return { size, data };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sCurve = (x: number, k: number) => {
  const t = clamp01(x);
  const s = t * t * (3 - 2 * t);
  return t + (s - t) * k;
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function transform(name: LutName, r: number, g: number, b: number): [number, number, number] {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const hi = Math.max(0, Math.min(1, (lum - 0.55) / 0.45));
  const lo = Math.max(0, Math.min(1, 1 - lum / 0.45));

  if (name === 'portra') {
    // 暖肤色、柔青阴影、柔和 S 曲线与克制高光
    let rr = sCurve(r, 0.32) * 1.03 + 0.02;
    let gg = sCurve(g, 0.28) * 1.0 + 0.015;
    let bb = sCurve(b, 0.25) * 0.94 + 0.025;
    rr = mix(rr, rr - 0.02, lo * 0.5) + hi * 0.025;
    gg = mix(gg, gg + 0.012, lo * 0.35);
    bb = mix(bb, bb + 0.032, lo * 0.5) - hi * 0.03;
    const l2 = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    return [mix(l2, rr, 0.92), mix(l2, gg, 0.93), mix(l2, bb, 0.88)];
  }
  if (name === 'cinestill') {
    // 钨丝灯电影卷：冷青蓝暗部 + 暖金琥珀高光（高光红晕 Halation 由着色器另行叠加）
    let rr = sCurve(r, 0.48) * 1.02 + hi * 0.055 - lo * 0.04;
    let gg = sCurve(g, 0.44) * 1.0 + hi * 0.015 + lo * 0.012;
    let bb = sCurve(b, 0.42) * 0.98 + lo * 0.075 - hi * 0.055;
    const l2 = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    return [mix(l2, rr, 1.08), mix(l2, gg, 1.04), mix(l2, bb, 1.05)];
  }
  if (name === 'fuji') {
    // 通透清甜日系胶片：微偏青绿中间调、亮部柔粉白、低暗部反差
    let rr = sCurve(r, 0.24) * 1.01 + 0.028 + hi * 0.02;
    let gg = sCurve(g, 0.26) * 1.025 + 0.022 + lo * 0.018;
    let bb = sCurve(b, 0.24) * 1.015 + 0.032 + lo * 0.028;
    const l2 = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    return [mix(l2, rr, 0.95), mix(l2, gg, 1.02), mix(l2, bb, 0.98)];
  }
  // hp5: 经典银盐黑白，保暗部细节、高反差中高调
  const m = 0.29 * r + 0.59 * g + 0.12 * b;
  const v = sCurve(m, 0.58) * 0.98 + 0.022;
  return [v, v, v];
}

const cache = new Map<LutName, Uint8Array>();

export function buildLut3D(name: LutName): Uint8Array {
  let out = cache.get(name);
  if (out) return out;
  const N = LUT_SIZE;
  out = new Uint8Array(N * N * N * 4);
  let i = 0;
  for (let bz = 0; bz < N; bz++) {
    const b = bz / (N - 1);
    for (let gy = 0; gy < N; gy++) {
      const g = gy / (N - 1);
      for (let rx = 0; rx < N; rx++) {
        const r = rx / (N - 1);
        const [or, og, ob] = transform(name, r, g, b);
        out[i++] = Math.round(clamp01(or) * 255);
        out[i++] = Math.round(clamp01(og) * 255);
        out[i++] = Math.round(clamp01(ob) * 255);
        out[i++] = 255;
      }
    }
  }
  cache.set(name, out);
  return out;
}
