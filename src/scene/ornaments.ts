/** 树身、挂件、树顶星和光晕。挂件是朝向镜头的小方片，立体感和花纹都在片元里画。 */
import { helixGLSL, RISE } from './shaders/points.ts';
import * as THREE from 'three';
import { STAR_Y, TREE_BOTTOM, treeRadius, treeY } from './particles.ts';

/** 能藏照片的位置数 */
export const SLOTS = 24;
const EXTRA = 66;
export const KIND = { ball: 0, bell: 1, gift: 2, heart: 3, candy: 4 } as const;
export type SlotKind = 'card' | 'bell' | 'gift' | 'heart' | 'ball';
const SLOT_KINDS: SlotKind[] = ['card', 'bell', 'gift', 'ball', 'heart', 'card', 'bell', 'ball'];
export const slotKind = (slot: number): SlotKind => SLOT_KINDS[slot % SLOT_KINDS.length]!;

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface Hook {
  a: number;
  h: number;
  r: number;
  kind: number;
  size: number;
  color: number;
}
/** 所有挂点：前 SLOTS 个给照片用，其余是普通彩球。互相保持距离 */
export const HOOKS: Hook[] = (() => {
  const rnd = seeded(1224);
  const out: Hook[] = [];
  const pos = (a: number, h: number) => {
    const r = treeRadius(h);
    return [Math.sin(a) * r, treeY(h), Math.cos(a) * r] as const;
  };
  const free = (a: number, h: number, gap: number) =>
    out.every((o) => {
      const p = pos(a, h);
      const q = pos(o.a, o.h);
      return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > gap;
    });
  for (let i = 0; i < SLOTS; i++) {
    const k = slotKind(i);
    const rank = (i * 7) % SLOTS;
    const h = 0.08 + (rank / SLOTS) * 0.62;
    const kind = k === 'card' ? KIND.ball : KIND[k];
    out.push({ a: rank * 2.39996 + 0.3, h, r: 0, kind, size: (k === 'bell' ? 0.21 : k === 'gift' ? 0.2 : 0.19) * 0.85, color: i % 4 });
  }
  let tries = 0;
  while (out.length < SLOTS + EXTRA && tries++ < 9000) {
    const h = 0.04 + Math.pow(rnd(), 1.35) * 0.86;
    const a = rnd() * Math.PI * 2;
    const size = (0.085 + rnd() * 0.1) * (1.12 - h * 0.5) * 0.8;
    if (!free(a, h, 0.36 * (1.15 - h * 0.5))) continue;
    const roll = rnd();
    out.push({ a, h, r: 0, kind: roll < 0.84 ? KIND.ball : roll < 0.93 ? KIND.candy : KIND.bell, size: roll < 0.84 ? size : size * 1.15, color: Math.floor(rnd() * 4) });
  }
  // 挂在层檐外侧
  for (const o of out) o.r = treeRadius(Math.floor(o.h * 9) / 9 + 0.03) * 0.9 + 0.1;
  return out;
})();

const ornVert = /* glsl */ `
uniform float uTime, uRot, uTree, uProgress, uFrame, uWater, uDim;
attribute vec4 iPos; /* 角度、高度、半径、大小 */
attribute vec4 iInfo; /* 种类、颜色、种子、亮度 */
varying vec2 vP;
varying vec4 vInfo;
varying float vA, vFace;
void main() {
  float a = iPos.x + uRot;
  vec3 p = vec3(sin(a) * iPos.z, iPos.y, cos(a) * iPos.z);
  float h = clamp((iPos.y - uWater) / 6.1, 0.0, 1.0);
  /* 树从上往下泼出来，挂饰跟着从上往下蹦出来 */
  float g = clamp((uTree * 1.3 - (1.0 - h) - 0.1) / 0.1, 0.0, 1.0);
  g = g < 1.0 ? g * (1.0 + 1.3 * sin(3.14159 * g)) : 1.0;
  float e = smoothstep(0.1 + 0.2 * iInfo.z, 0.5 + 0.2 * iInfo.z, uProgress);
  p *= 1.0 + e * 1.5;
  float size = iPos.w * g * (1.0 - e) * (1.0 - smoothstep(0.0, 0.4, uFrame));
  size *= 1.0 + 0.16 * min(iInfo.w, 2.0) * step(1.5, iInfo.w);
  vFace = cos(a);
  vA = smoothstep(-0.05, 0.3, vFace) * step(0.001, size);
  vInfo = iInfo;
  vP = position.xy * 2.0 * 1.45;
  float sw = sin(uTime * 1.1 + iInfo.z * 40.0) * 0.06 * (iInfo.x > 0.5 ? 1.6 : 1.0);
  float c = cos(sw), s = sin(sw);
  vec2 q = vec2(vP.x, vP.y - 1.2);
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y) + vec2(0.0, 1.2);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += q * size;
  gl_Position = projectionMatrix * mv;
  if (vA < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const ornFrag = /* glsl */ `
varying vec2 vP;
varying vec4 vInfo;
varying float vA, vFace;
uniform float uTime, uDim;
uniform vec3 uPal[8];
vec3 base(float c) {
  if (c < 0.5) return vec3(0.62, 0.035, 0.05);
  if (c < 1.5) return vec3(0.78, 0.42, 0.10);
  if (c < 2.5) return vec3(0.10, 0.32, 0.55);
  return vec3(0.72, 0.09, 0.10);
}
/* 假环境反射：上方冷月光、四周灯串、下方湖面 */
vec3 env(vec3 r) {
  vec3 c = mix(vec3(0.01, 0.035, 0.05), vec3(0.10, 0.17, 0.26), smoothstep(-0.4, 1.0, r.y));
  float bulbs = pow(max(0.0, sin(r.x * 9.0 + 1.0) * sin(r.y * 8.0 + r.x * 3.0)), 9.0);
  c += vec3(1.0, 0.62, 0.26) * bulbs * 1.5 * smoothstep(0.0, 0.5, r.z + 0.5);
  return c;
}
vec3 shade(vec3 n, vec3 col, float metal) {
  vec3 L1 = normalize(vec3(-0.45, 0.65, 0.6)), L2 = normalize(vec3(0.7, 0.1, 0.5));
  float df = max(0.0, dot(n, L1)) * 0.85 + max(0.0, dot(n, L2)) * 0.28 + 0.16;
  vec3 r = reflect(vec3(0.0, 0.0, -1.0), n);
  float fr = 0.18 + 0.82 * pow(1.0 - n.z, 2.6);
  vec3 c = col * df + env(r) * mix(vec3(1.0), col * 2.2, metal) * (0.35 + fr);
  c += vec3(1.0, 0.95, 0.85) * (pow(max(0.0, dot(r, L1)), 70.0) * 2.2 + pow(max(0.0, dot(r, L2)), 24.0) * 0.25);
  c += col * pow(1.0 - n.z, 3.0) * 0.9;
  return c;
}
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
void main() {
  vec2 p = vP;
  float px = fwidth(p.y) * 1.2;
  vec3 c = vec3(0.0); float a = 0.0;
  vec3 gold = vec3(0.95, 0.56, 0.17);
  if (vInfo.x < 0.5) {
    float r = length(p);
    if (r < 1.0) {
      vec3 n = vec3(p, sqrt(1.0 - r * r));
      vec3 col = base(vInfo.y);
      float lon = atan(n.x, n.z) + vInfo.z * 6.0, lat = n.y;
      float pat = 0.0;
      if (vInfo.z < 0.62) {
        float zig = abs(fract(lon * 1.9) - 0.5) * 0.5 - 0.12;
        pat = smoothstep(0.045, 0.02, abs(lat - zig * 0.8)) + smoothstep(0.03, 0.012, abs(abs(lat) - 0.3));
        pat += smoothstep(0.05, 0.025, length(vec2((fract(lon * 1.9 + 0.5) - 0.5) * 0.55, lat - 0.14)));
      }
      c = shade(n, mix(col, gold, clamp(pat, 0.0, 1.0) * 0.85), 0.3);
      a = smoothstep(1.0, 1.0 - px * 1.5, r);
    }
    float cap = max(box(p - vec2(0.0, 1.05), vec2(0.17, 0.12)), -1.0);
    float k = smoothstep(px, -px, cap);
    c = mix(c, gold * (0.35 + 0.8 * smoothstep(0.2, -0.2, p.x)), k); a = max(a, k);
  } else if (vInfo.x < 1.5) {
    /* 铃铛 */
    float y = p.y;
    float w = y > 0.85 ? 0.0 : mix(0.98, 0.62, smoothstep(-0.75, -0.1, y));
    w = mix(w, 0.62 * sqrt(max(0.0, 1.0 - pow(max(0.0, (y - 0.15) / 0.68), 2.0))), step(0.15, y));
    float clap = length(p - vec2(0.0, -0.86)) - 0.2;
    float k = smoothstep(px, -px, clap);
    c = gold * 0.5 * (0.5 + 0.8 * smoothstep(0.2, -0.2, p.x + p.y + 0.8)); a = k;
    float lip = box(p - vec2(0.0, -0.72), vec2(1.0, 0.07)) - 0.05;
    if (y > -0.75 && abs(p.x) < w) {
      float nx = p.x / w;
      vec3 n = normalize(vec3(nx, 0.25 + 0.5 * max(0.0, y), sqrt(max(0.02, 1.0 - nx * nx))));
      c = shade(n, vec3(0.86, 0.47, 0.11), 1.0);
      c *= 1.0 - 0.35 * smoothstep(0.04, 0.0, abs(y + 0.42));
      a = max(a, smoothstep(w, w - px * 1.5, abs(p.x)));
    }
    k = smoothstep(px, -px, lip);
    c = mix(c, shade(normalize(vec3(p.x * 0.8, 0.5, 0.7)), vec3(1.0, 0.6, 0.18), 1.0) * 1.15, k); a = max(a, k);
    /* 红蝴蝶结 */
    vec2 q = vec2(abs(p.x), p.y - 0.92);
    float bow = length((q - vec2(0.36, 0.1)) * vec2(0.85, 1.35)) - 0.29;
    bow = min(bow, length(q) - 0.15);
    bow = min(bow, box(vec2(q.x - 0.22 + q.y * 0.5, q.y + 0.24), vec2(0.09, 0.22)));
    k = smoothstep(px, -px, bow);
    c = mix(c, vec3(0.75, 0.04, 0.07) * (0.5 + 0.9 * smoothstep(0.5, 0.0, length(q - vec2(0.3, 0.2)))), k); a = max(a, k);
  } else if (vInfo.x < 2.5) {
    /* 小礼盒 */
    vec3 paper = vInfo.y < 1.5 ? vec3(0.60, 0.03, 0.07) : vec3(0.05, 0.22, 0.42);
    float body = box(p - vec2(0.0, -0.15), vec2(0.78, 0.66));
    float lid = box(p - vec2(0.0, 0.48), vec2(0.88, 0.17)) - 0.03;
    float k = smoothstep(px, -px, body);
    float l = 0.45 + 0.55 * smoothstep(0.8, -0.8, p.x - p.y * 0.4);
    float dots = smoothstep(0.1, 0.07, length(fract(p * 2.6 + vec2(0.0, floor(p.x * 2.6) * 0.5)) - 0.5));
    c = mix(paper, gold, dots * 0.55) * l * 1.1; a = k;
    k = smoothstep(px, -px, lid);
    c = mix(c, paper * 1.45 * l, k); a = max(a, k);
    k = smoothstep(px, -px, abs(p.x) - 0.14) * step(p.y, 0.66) * step(-0.8, p.y);
    c = mix(c, gold * (0.6 + 0.7 * smoothstep(0.14, -0.14, p.x)), k);
    vec2 q = vec2(abs(p.x), p.y - 0.78);
    float bow = abs(length((q - vec2(0.3, 0.12)) * vec2(0.85, 1.3)) - 0.2) - 0.07;
    bow = min(bow, length(q) - 0.13);
    k = smoothstep(px, -px, bow);
    c = mix(c, gold * (0.65 + 0.6 * smoothstep(-0.1, 0.3, q.y)), k); a = max(a, k);
  } else if (vInfo.x < 3.5) {
    /* 玻璃心 */
    vec2 q = vec2(abs(p.x), p.y + 0.05) * 1.02;
    float d = q.y + q.x > 1.0 ? length(q - vec2(0.5, 0.5)) - 0.7071 * 0.72 - 0.1 : 0.0;
    vec2 h = q * 0.78 + vec2(0.0, 0.42);
    d = h.x + h.y > 1.0 ? sqrt(dot(h - vec2(0.25, 0.75), h - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0
      : sqrt(min(dot(h - vec2(0.0, 1.0), h - vec2(0.0, 1.0)), dot(h - 0.5 * max(h.x + h.y, 0.0), h - 0.5 * max(h.x + h.y, 0.0)))) * sign(h.x - h.y);
    float k = smoothstep(px, -px, d);
    float z = clamp(-d / 0.32, 0.0, 1.0);
    vec3 n = normalize(vec3(p.x * (1.15 - z), p.y * (1.05 - z) + 0.08, 0.3 + z));
    c = shade(n, vec3(0.74, 0.03, 0.10), 0.2); a = k;
    k = smoothstep(px, -px, abs(d + 0.05) - 0.022);
    c = mix(c, gold * 1.1, k * a);
    k = smoothstep(px, -px, abs(length(p - vec2(0.0, 0.92)) - 0.12) - 0.035);
    c = mix(c, gold, k); a = max(a, k);
  } else {
    /* 拐杖糖 */
    vec2 q = p - vec2(0.12, 0.0);
    float d = q.y > 0.45 ? abs(length(q - vec2(-0.3, 0.45)) - 0.38) - 0.16 : min(box(q - vec2(0.08, -0.25), vec2(0.0, 0.72)) - 0.16, length(q - vec2(-0.68, 0.42)) - 0.16);
    float k = smoothstep(px, -px, d);
    float st = smoothstep(0.35, 0.65, abs(fract((q.x * 0.8 + q.y) * 2.1) - 0.5) * 2.0);
    c = mix(vec3(0.9, 0.86, 0.8), vec3(0.72, 0.02, 0.05), st) * (0.4 + 0.8 * smoothstep(0.0, -0.17, d)); a = k;
  }
  /* 藏着照片的挂件外面有一圈呼吸的光 */
  float g = min(vInfo.w, 2.5);
  float halo = g * exp(-max(0.0, length(p) - 0.85) * 5.5) * (1.0 - a) * (0.34 + 0.16 * sin(uTime * 2.4 + vInfo.z * 20.0)) * smoothstep(1.45, 1.0, length(p));
  c *= 0.82 + 0.28 * g * step(0.01, g);
  c *= mix(0.4, 1.0, smoothstep(0.0, 0.6, vFace)) * (1.0 - uDim * 0.7);
  vec3 o = c * a + vec3(1.0, 0.72, 0.36) * halo * (1.0 - uDim);
  gl_FragColor = vec4(o * vA, a * vA);
  #include <colorspace_fragment>
}`;

const flareVert = /* glsl */ `
uniform float uScale3;
uniform vec3 uPos;
varying vec2 vP;
void main() {
  vP = position.xy * 2.0;
  vec4 mv = viewMatrix * vec4(uPos, 1.0);
  mv.xy += position.xy * vec2(2.2, 1.0) * uScale3;
  gl_Position = projectionMatrix * mv;
}`;
const flareFrag = /* glsl */ `
uniform float uI, uRays, uTime2, uAnamorphic;
uniform vec3 uTint;
varying vec2 vP;
void main() {
  vec2 p = vP * vec2(2.2, 1.0);
  float d = length(p);
  float edge = smoothstep(1.0, 0.5, length(vP));
  float a = exp(-d * 3.4) * 0.5 + exp(-d * d * 60.0) * 0.3;
  a += exp(-abs(p.y) * 60.0) * exp(-abs(p.x) * 1.8) * 0.7;
  /* 电影感横向变形镜头光晕（Anamorphic Streak） */
  float streak = exp(-abs(p.y) * 85.0) * exp(-abs(p.x) * 0.9) * uAnamorphic;
  float s = 0.7071; vec2 q = vec2(s * (p.x + p.y), s * (p.x - p.y));
  a += uRays * (exp(-abs(p.x) * 48.0) * exp(-abs(p.y) * 5.0) + 0.45 * (exp(-abs(q.x) * 55.0) * exp(-abs(q.y) * 8.0) + exp(-abs(q.y) * 55.0) * exp(-abs(q.x) * 8.0))) * (0.8 + 0.2 * sin(uTime2 * 2.0));
  vec3 streakCol = mix(uTint, vec3(0.68, 0.85, 1.0), 0.45);
  gl_FragColor = vec4((uTint * a + streakCol * streak * 0.95) * uI * edge, 0.0);
  #include <colorspace_fragment>
}`;

const starVert = /* glsl */ `
attribute vec3 aFace;
varying vec3 vN, vV, vFace2;
void main() {
  vFace2 = aFace;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const starFrag = /* glsl */ `
uniform float uHot, uDim, uA;
uniform vec3 uGold;
varying vec3 vN, vV, vFace2;
void main() {
  vec3 n = normalize(vN), v = normalize(vV);
  if (dot(n, v) < 0.0) n = -n;
  n = normalize(vec3(n.xy * 2.1, n.z));
  vec3 r = reflect(-v, n);
  float key = max(0.0, dot(n, normalize(vec3(-0.5, 0.6, 0.65))));
  float sky = 0.5 + 0.5 * r.y;
  vec3 c = uGold * (0.1 + 0.85 * key * key) + uGold * vec3(1.0, 0.92, 0.7) * smoothstep(0.45, 1.0, sky) * 0.3;
  c += vec3(1.0, 0.93, 0.78) * pow(max(0.0, dot(r, normalize(vec3(-0.35, 0.5, 0.8)))), 18.0) * 0.9;
  /* 正中一颗透亮的小星，边框更亮 */
  c += vec3(1.0, 0.84, 0.55) * smoothstep(0.35, 0.6, vFace2.x) * 0.42;
  c = mix(c, uGold * (0.75 + 0.5 * key) + 0.06, vFace2.y);
  c *= 1.0 + uHot * 0.8;
  gl_FragColor = vec4(c * (1.0 - uDim * 0.6) * uA, uA);
  #include <colorspace_fragment>
}`;

/** 五角星或爱心：外圈亮边框，里面是切面 */
function gem(outline: [number, number][], depth: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const face: number[] = [];
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const tri = (a: number[], b: number[], c: number[], fa: number[], fb: number[], fc: number[]) => {
    A.set(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    B.set(c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!);
    A.cross(B).normalize();
    for (const [p, f] of [[a, fa], [b, fb], [c, fc]] as const) {
      pos.push(p[0]!, p[1]!, p[2]!);
      nor.push(A.x, A.y, A.z);
      face.push(f[0]!, f[1]!, 0);
    }
  };
  const n = outline.length;
  for (const s of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const p = outline[i]!;
      const q = outline[(i + 1) % n]!;
      const at = (v: [number, number], k: number, z: number) => [v[0] * k, v[1] * k, z * s];
      const [o1, o2] = [at(p, 1, 0), at(q, 1, 0)];
      const [r1, r2] = [at(p, 0.99, depth * 0.5), at(q, 0.99, depth * 0.5)];
      const [m1, m2] = [at(p, 0.86, depth * 0.42), at(q, 0.86, depth * 0.42)];
      const [i1, i2] = [at(p, 0.45, depth * 0.62), at(q, 0.45, depth * 0.62)];
      const c = [0, 0, depth];
      const E = [0, 1];
      const Z = [0, 0];
      const G = [0.5, 0];
      const H = [1, 0];
      const quad = (a: number[], b: number[], d: number[], e: number[], f1: number[], f2: number[]) => {
        if (s > 0) {
          tri(a, b, d, f1, f1, f2);
          tri(b, e, d, f1, f2, f2);
        } else {
          tri(a, d, b, f1, f2, f1);
          tri(b, d, e, f1, f2, f2);
        }
      };
      quad(o1, o2, r1, r2, E, E);
      quad(r1, r2, m1, m2, E, E);
      quad(m1, m2, i1, i2, Z, G);
      if (s > 0) tri(i1, i2, c, G, G, H);
      else tri(i1, c, i2, G, H, G);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aFace', new THREE.Float32BufferAttribute(face, 3));
  return g;
}
const starOutline = (R: number) =>
  Array.from({ length: 10 }, (_, i): [number, number] => {
    const a = Math.PI / 2 - (i * Math.PI) / 5;
    const r = i % 2 ? R * 0.44 : R;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
const heartOutline = (R: number) =>
  Array.from({ length: 40 }, (_, i): [number, number] => {
    const t = (i / 40) * Math.PI * 2;
    return [(16 * Math.sin(t) ** 3 * R) / 17, ((13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t) + 2.5) * R) / 17];
  });

const cometVert = /* glsl */ `
uniform float uTime, uSize, uRise, uTree, uWater, uReflect, uThread;
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;
${helixGLSL}
void main() {
  /* 两颗光核各领一股粒子往上盘；走过的地方留一圈金线撑住树的轮廓，等树从上往下泼满了才隐去 */
  float k = position.x;
  float line = position.y;
  float s = (uRise - ${RISE.climb.toFixed(3)}) / ${(RISE.top - RISE.climb).toFixed(3)} - k * 0.2 * (1.0 - line);
  float head = clamp(s, 0.0, 1.0);
  head = mix(head, head * head, 0.35);
  float s1 = clamp(s, 0.0, 1.0);
  vec3 p = helix(mix(mix(s1, s1 * s1, 0.35), k, line), mod(float(gl_VertexID), 2.0) * 3.14159);
  vec3 j = aRand.xyz - 0.5;
  p += j * mix(0.05 + k * 0.6, 0.07, line);
  p.y -= k * k * 0.4 * aRand.w * (1.0 - line);
  /* 树成形以后：一颗光从树脚绕着树飞到星星上，身后拉一根细线 */
  bool thread = uThread > 0.0;
  float at = line > 0.5 ? k : uThread - k * 0.1;
  if (thread) {
    float ta = 2.2 + at * 3.3 * 6.28318;
    float tr = 2.95 * pow(max(0.0, 1.0 - at), 0.9) + 0.06;
    p = vec3(sin(ta) * tr, uWater + 0.12 + min(1.0, at) * 6.0, cos(ta) * tr) + j * (line > 0.5 ? 0.02 : 0.03 + k * 0.22);
  }
  if (uReflect > 0.5) p.y = 2.0 * uWater - p.y;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float on = step(0.0, s) * (1.0 - smoothstep(0.97, 1.06, s)) * step(0.001, uRise);
  float front = mix(0.45, 1.0, smoothstep(-0.6, 0.6, p.z));
  float tw = 0.5 + 0.5 * sin(uTime * 9.0 + aRand.w * 60.0);
  vAlpha = on * front * mix(1.0, 0.2 * tw, smoothstep(0.0, 0.02, k)) * (1.0 - k);
  vColor = mix(vec3(1.0, 0.92, 0.74), vec3(1.0, 0.58, 0.2), k);
  float dot = k < 0.02 ? 5.0 : 0.6 + aRand.w * 0.9;
  if (line > 0.5) {
    float near = exp(-(head - k) * 9.0);
    /* 光核走远了金线就慢慢淡掉，开始泼的时候已经几乎看不见 */
    float gone = max(1.0 - exp(-max(0.0, head - k) * 3.2), smoothstep(-0.05, 0.12, pourAt()));
    vAlpha = step(0.001, uRise) * step(k, head) * (0.7 + 0.6 * tw * tw + 0.6 * near) * front * (1.0 - gone);
    vColor = mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.86, 0.58), max(near, aRand.y * 0.6));
    dot = 0.75 + 0.6 * aRand.w;
  }
  vGlint = k < 0.004 && line < 0.5 ? 1.0 : 0.0;
  if (thread) {
    float shade = mix(0.06, 1.0, smoothstep(-0.25, 0.35, p.z / max(0.2, length(p.xz))));
    float near = exp(-(uThread - at) * 5.0);
    vAlpha = shade * step(0.0, at) * step(at, min(uThread, 1.0)) * (1.0 - smoothstep(1.0, 1.28, uThread));
    if (line > 0.5) { vAlpha *= 0.42 + 1.5 * near; dot = 0.75 + 0.45 * aRand.w; }
    else { vAlpha *= vGlint > 0.5 ? (gl_VertexID == 0 ? 1.0 : 0.0) : 0.7 * tw * (1.0 - k); dot = vGlint > 0.5 ? 9.0 : 0.6 + 0.8 * aRand.w; }
    vColor = mix(vec3(1.0, 0.80, 0.52), vec3(1.0, 0.95, 0.84), near);
  }
  gl_PointSize = clamp(dot * uSize / -mv.z, 1.0, 70.0);
  vNeedle = vAng = 0.0;
}`;

export class Ornaments {
  /** 先于粒子画：挡住树后面的雪山 */
  readonly core: THREE.Mesh;
  readonly balls: THREE.Mesh;
  readonly star = new THREE.Group();
  readonly starFlare: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly flakeFlare: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly comet: THREE.Points;
  private info: THREE.InstancedBufferAttribute;
  private starU = { uHot: { value: 0 }, uDim: { value: 0 }, uA: { value: 1 }, uGold: { value: new THREE.Color('#ffb84d') } };
  private meshes: THREE.Mesh[];
  readonly glow = new Float32Array(HOOKS.length);

  constructor(u: Record<string, THREE.IUniform>, frag: string) {
    const pts = Array.from({ length: 73 }, (_, i) => {
      const h = i / 72;
      return new THREE.Vector2(Math.max(0.001, treeRadius(h * 0.999) * 0.86), treeY(h));
    });
    const prof = new THREE.LatheGeometry([new THREE.Vector2(0.001, TREE_BOTTOM - 0.06), new THREE.Vector2(pts[0]!.x * 0.96, TREE_BOTTOM - 0.03), ...pts], 64);
    this.core = new THREE.Mesh(
      prof,
      new THREE.ShaderMaterial({
        uniforms: u,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.FrontSide,
        vertexShader: /* glsl */ `uniform float uTree, uProgress, uFrame, uWater; varying float vA, vF; varying vec3 vP;
          void main() { vec4 mv = viewMatrix * vec4(position, 1.0); vP = position; vF = normalize(normalMatrix * normal).z;
          float h = (position.y - uWater) / 6.1;
          vA = clamp((uTree * 1.3 - (1.0 - h) - 0.03) / 0.1, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.2, uProgress)) * (1.0 - smoothstep(0.0, 0.25, uFrame));
          gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */ `uniform float uDim; uniform vec3 uPal[8]; varying float vA, vF; varying vec3 vP;
          void main() { float a = vA * smoothstep(0.0, 0.5, vF) * 0.93;
          vec3 c = mix(uPal[0], uPal[1], 0.25) * (0.06 + 0.2 * vF * vF) * (1.0 - uDim * 0.7);
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
          }`,
      }),
    );
    this.core.renderOrder = -5;

    const g = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.getAttribute('position'));
    // 由远及近的顺序不用每帧排：背面的已经淡出，正面的基本不重叠
    const pos = new Float32Array(HOOKS.length * 4);
    const info = new Float32Array(HOOKS.length * 4);
    const rnd = seeded(7);
    HOOKS.forEach((o, i) => {
      pos.set([o.a, treeY(o.h), o.r, o.size], i * 4);
      info.set([o.kind, o.color, rnd(), 0], i * 4);
    });
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
    this.info = new THREE.InstancedBufferAttribute(info, 4);
    this.info.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iInfo', this.info);
    this.balls = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: u, vertexShader: ornVert, fragmentShader: ornFrag, transparent: true, depthTest: false, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true,
      }),
    );
    this.balls.frustumCulled = false;
    this.balls.renderOrder = 2;

    this.meshes = [gem(starOutline(0.46), 0.15), gem(heartOutline(0.46), 0.17)].map((geo) => {
      const m = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({ uniforms: this.starU, vertexShader: starVert, fragmentShader: starFrag, transparent: true, depthTest: false, depthWrite: false, side: THREE.FrontSide }),
      );
      m.renderOrder = 4;
      this.star.add(m);
      return m;
    });
    this.star.position.y = STAR_Y;

    const flare = (tint: string, order: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          uniforms: { uScale3: { value: 4 }, uPos: { value: new THREE.Vector3(0, STAR_Y, 0) }, uI: { value: 0 }, uRays: { value: 1 }, uTime2: { value: 0 }, uAnamorphic: { value: 0 }, uTint: { value: new THREE.Color(tint) } },
          vertexShader: flareVert, fragmentShader: flareFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
        }),
      );
      m.frustumCulled = false;
      m.renderOrder = order;
      return m;
    };
    this.starFlare = flare('#ffc66e', 3);
    this.flakeFlare = flare('#ffd2b0', 5);
    this.flakeFlare.material.uniforms.uPos!.value.set(0, 1.05, 0);

    const N = 4200;
    const cg = new THREE.BufferGeometry();
    const cp = new Float32Array(N * 3);
    const cr = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      // 前面一小半是光核后面的尾巴，其余是留在轮廓上的金线（底下圈大，多撒一些）
      const line = i >= 1200;
      cp[i * 3] = i < 3 ? 0 : line ? 1 - Math.sqrt(Math.random()) : Math.pow(Math.random(), 1.6);
      cp[i * 3 + 1] = line ? 1 : 0;
      cr.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    }
    cg.setAttribute('position', new THREE.BufferAttribute(cp, 3));
    cg.setAttribute('aRand', new THREE.BufferAttribute(cr, 4));
    this.comet = new THREE.Points(
      cg,
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: cometVert, fragmentShader: frag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true }),
    );
    this.comet.frustumCulled = false;
    this.comet.renderOrder = 3;
  }

  /** 哪些挂件里藏了照片；2 以上表示手正指着它 */
  setGlow(i: number, v: number) {
    if (this.glow[i] === v) return;
    this.glow[i] = v;
    this.info.setW(i, v);
    this.info.needsUpdate = true;
  }

  hook(i: number, rot: number, out: THREE.Vector3) {
    const o = HOOKS[i]!;
    const a = o.a + rot;
    return out.set(Math.sin(a) * o.r, treeY(o.h), Math.cos(a) * o.r);
  }

  /** lone：树还没长出来时，树顶那颗星先小小地一个人亮着；near：看信时镜头推到星星前，它停下不转、收住光芒 */
  update(time: number, o: { shown: number; hot: number; hover: number; dim: number; heart: number; flake: number; gold: THREE.Color; near: number; lone?: number }) {
    const s = Math.max(o.shown, (o.lone ?? 0) * 0.42);
    this.star.visible = s > 0.002;
    const pop = s * (1 + 0.5 * Math.sin(Math.PI * s));
    this.star.scale.setScalar(Math.max(0.001, pop * (1 + o.hover * 0.12)));
    this.star.rotation.set(0, Math.sin(time * 0.5) * 0.55 * (1 - o.near), 0.05 * Math.sin(time * 0.7) * (1 - o.near));
    this.meshes[0]!.scale.setScalar(Math.max(0.001, 1 - o.heart));
    this.meshes[1]!.scale.setScalar(Math.max(0.001, o.heart));
    this.meshes[0]!.visible = o.heart < 0.98;
    this.meshes[1]!.visible = o.heart > 0.02;
    this.starU.uHot.value = o.hot + o.hover * 0.25;
    this.starU.uDim.value = Math.max(o.dim, o.near * 0.6);
    this.starU.uA.value = Math.min(1, s * 2);
    this.starU.uGold.value.copy(o.gold);
    const f = this.starFlare.material.uniforms;
    f.uI!.value = s * (0.26 + 0.06 * Math.sin(time * 1.7) + o.hot * 1.4 + o.hover * 0.3) * (1 - o.dim * 0.8) * (1 - o.near * 0.75);
    f.uScale3!.value = 3.4 + o.hot * 4;
    f.uAnamorphic!.value = 0.42 + o.hot * 0.85 + (o.lone ?? 0) * 0.35;
    f.uTime2!.value = time;
    this.starFlare.visible = s > 0.002;
    const k = this.flakeFlare.material.uniforms;
    // 名字后面一层淡淡的暖光，别盖住字
    k.uI!.value = o.flake * 0.22;
    k.uScale3!.value = 6 + o.flake * 3;
    this.flakeFlare.visible = o.flake > 0.004;
  }
}
