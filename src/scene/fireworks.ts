/** 烟花：每颗火星画成一串逐渐变暗的光点，轨迹用阻力加重力的解析式直接算，CPU 只在点燃时写一次数据。 */
import * as THREE from 'three';
import { pointFrag } from './shaders/points.ts';

const SLOTS = 12;
const SPARKS = 220;
const TRAIL = 44;

export type Shell = 'peony' | 'mum' | 'willow' | 'rings' | 'palm' | 'heart' | 'pearl' | 'spark';
export const SHELLS: Shell[] = ['peony', 'mum', 'willow', 'rings', 'palm', 'heart', 'pearl'];
const RISE = 0.95;

const vert = /* glsl */ `
uniform float uTime, uSize, uWater, uReflect, uBlack, uQuietOn;
uniform vec4 uQuiet[2]; /* 字占的两块地方：中心和半宽半高，屏幕坐标 -1 到 1 */
attribute float aK;
attribute vec3 iFrom, iOrigin, iVel, iCol, iCol2;
attribute vec4 iInfo; /* 点燃时刻、寿命、拖尾秒数、阻力 */
attribute vec4 iMore; /* 重力、大小、闪烁、上升火星 */
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;
float rnd(float x) { return fract(sin(x * 91.17) * 43758.5); }
void main() {
  vNeedle = 0.0; vAng = 0.0; vGlint = 0.0;
  float age = uTime - iInfo.x;
  float life = iInfo.y, k = aK;
  vec3 p; float a, s;
  float id = float(gl_InstanceID);
  float j = rnd(id * 1.7 + k * 13.0) - 0.5;
  if (iMore.w > 0.5) {
    /* 升空：一条细亮的尾巴 */
    float t = clamp((age - k * 0.34) / ${RISE.toFixed(2)}, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - t, 2.2);
    p = mix(iFrom, iOrigin, e);
    p.x += j * 0.05 * k * 3.0 + sin(t * 9.0 + id) * 0.03;
    p.y -= k * 0.1;
    a = step(0.0, age) * step(age, ${RISE.toFixed(2)}) * (1.0 - k) * 0.8 * smoothstep(0.0, 0.06, t);
    s = 0.9 * (1.0 - 0.6 * k);
    vColor = mix(vec3(1.0, 0.8, 0.5), vec3(1.0, 0.45, 0.16), k);
  } else {
    float t = age - iMore.z * 0.0 - k * iInfo.z * smoothstep(0.0, 0.5, age / life);
    float f = age / life;
    float tt = max(t, 0.0);
    float d = iInfo.w;
    float ex = (1.0 - exp(-d * tt)) / d;
    p = iOrigin + iVel * ex;
    p.y -= iMore.x * (tt / d - ex / d);
    p += vec3(j, rnd(id + k * 7.0) - 0.5, 0.0) * 0.05 * k;
    float head = 1.0 - k;
    float fade = smoothstep(0.0, 0.03, f) * pow(clamp(1.0 - f, 0.0, 1.0), 0.8);
    a = step(0.0, age) * step(f, 1.0) * fade * (0.05 + 0.6 * pow(head, 1.6)) * step(0.0, t);
    /* 尾段一闪一闪地熄灭 */
    float flick = 0.5 + 0.5 * sin(age * (26.0 + 18.0 * rnd(id)) + id * 3.0 + k * 22.0);
    a *= mix(1.0, flick * 1.5, smoothstep(0.35, 0.85, f) * (0.35 + 0.65 * iMore.z));
    s = iMore.y * (1.0 - 0.55 * k) * (1.0 - 0.3 * f);
    vec3 hot = vec3(1.0, 0.94, 0.82);
    vec3 c = mix(iCol, iCol2, smoothstep(0.12, 0.85, f + k * 0.3));
    vColor = mix(hot, c, smoothstep(0.02, 0.16, f + k * 0.35));
  }
  if (uReflect > 0.5) p.y = 2.0 * uWater - p.y;
  else a *= smoothstep(uWater, uWater + 0.4, p.y);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = s * uSize / max(0.1, -mv.z) * 2.9;
  gl_PointSize = clamp(px, 1.0, 60.0);
  vAlpha = a * min(1.0, px) * 3.0 * mix(0.2, 1.0, smoothstep(0.0, 0.35, age)) * (1.0 - uBlack * 0.4);
  /* 经过字后面时暗下去，不盖住名字 */
  if (uReflect < 0.5 && uQuietOn > 0.0) {
    vec2 q = gl_Position.xy / gl_Position.w;
    float near = 0.0;
    for (int i = 0; i < 2; i++) near = max(near, step(0.001, uQuiet[i].z) * (1.0 - smoothstep(0.0, 0.17, length(max(abs(q - uQuiet[i].xy) - uQuiet[i].zw, 0.0)))));
    vAlpha *= 1.0 - 0.84 * near * uQuietOn;
  }
  if (a <= 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const C = (s: string) => new THREE.Color(s);
const PALETTES: [THREE.Color, THREE.Color][] = [
  [C('#ffb547'), C('#ff7a1c')],
  [C('#4fa8ff'), C('#2f62ff')],
  [C('#ff4a6b'), C('#ff8a3c')],
  [C('#ff6fb0'), C('#c94bff')],
  [C('#7af0d8'), C('#2fa8c8')],
  [C('#fff0cc'), C('#ffc35a')],
];

export class Fireworks {
  readonly points: THREE.Points;
  private g = new THREE.InstancedBufferGeometry();
  private slot = 0;
  private time: { value: number };
  /** 正在亮的烟花，给湖面和雪山打光用 */
  private lights: { at: number; life: number; c: THREE.Color; power: number }[] = [];
  readonly light = new THREE.Color(0, 0, 0);

  constructor(u: Record<string, THREE.IUniform>) {
    this.time = u.uTime as { value: number };
    const n = SLOTS * SPARKS;
    const base = new Float32Array(TRAIL * 3);
    this.g.setAttribute('position', new THREE.BufferAttribute(base, 3));
    this.g.setAttribute('aK', new THREE.BufferAttribute(Float32Array.from({ length: TRAIL }, (_, i) => i / (TRAIL - 1)), 1));
    for (const [name, size] of [['iFrom', 3], ['iOrigin', 3], ['iVel', 3], ['iCol', 3], ['iCol2', 3], ['iInfo', 4], ['iMore', 4]] as const) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      this.g.setAttribute(name, a);
    }
    const info = this.g.getAttribute('iInfo') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) info.setXYZW(i, -100, 1, 0.1, 1);
    this.g.instanceCount = n;
    this.points = new THREE.Points(
      this.g,
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: vert, fragmentShader: pointFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true }),
    );
    this.points.frustumCulled = false;
  }

  /** 在 o 处绽放；rise 为真时先从水面升空 */
  launch(o: THREE.Vector3, shell: Shell, scale: number, rise: boolean, waterY: number, hue = Math.floor(Math.random() * PALETTES.length)) {
    const base = this.slot * SPARKS;
    this.slot = (this.slot + 1) % SLOTS;
    const at = (name: string) => this.g.getAttribute(name) as THREE.InstancedBufferAttribute;
    const [from, org, vel, c1, c2, info, more] = ['iFrom', 'iOrigin', 'iVel', 'iCol', 'iCol2', 'iInfo', 'iMore'].map(at) as THREE.InstancedBufferAttribute[];
    const now = this.time.value;
    const t0 = now + (rise ? RISE : 0);
    const R = Math.random;
    if (shell === 'willow' || shell === 'palm') hue = R() < 0.75 ? 0 : 5;
    if (shell === 'heart') hue = R() < 0.6 ? 2 : 3;
    if (shell === 'spark') hue = 5;
    const second = (hue + 1 + Math.floor(R() * (PALETTES.length - 1))) % PALETTES.length;
    const tiltA = (R() - 0.5) * 0.7;
    const tiltB = (R() - 0.5) * 0.5;
    const roll = (R() - 0.5) * 0.3;
    const v = new THREE.Vector3();
    const nRise = rise ? 9 : 0;
    const active = shell === 'spark' ? 46 : SPARKS;
    for (let i = 0; i < SPARKS; i++) {
      const k = base + i;
      let life = 2.2 + R() * 0.7;
      let trail = 0.95;
      let drag = 1.35;
      let grav = 0.95;
      let size = 0.8 + R() * 0.35;
      let tw = 0.4;
      let pal = hue;
      let sp = 3.1;
      // 球面上均匀铺点，比随机更圆整
      const y = 1 - (2 * (i + 0.5)) / active;
      const s = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * 2.39996;
      v.set(Math.cos(a) * s, y, Math.sin(a) * s);
      sp *= 0.95 + R() * 0.1;
      switch (shell) {
        case 'mum':
          trail = 1.7; life = 2.8 + R() * 0.5; sp *= 1.12; size *= 0.85;
          break;
        case 'willow':
          trail = 2.5; life = 3.9 + R() * 0.8; drag = 1.2; grav = 1.1; sp *= 0.98; tw = 1; size *= 0.78;
          break;
        case 'rings': {
          const outer = i < active * 0.62;
          const q = outer ? (i / (active * 0.62)) * Math.PI * 2 : ((i - active * 0.62) / (active * 0.38)) * Math.PI * 2;
          v.set(Math.cos(q), Math.sin(q), 0);
          sp = (outer ? 3.5 : 1.9) * (0.985 + R() * 0.03);
          pal = outer ? hue : second;
          trail = 0.75;
          v.applyEuler(new THREE.Euler(tiltA, tiltB, 0));
          break;
        }
        case 'palm': {
          const arm = i % 13;
          const q = (arm / 13) * Math.PI * 2;
          v.set(Math.cos(q) + (R() - 0.5) * 0.09, Math.sin(q) * 0.85 + 0.22 + (R() - 0.5) * 0.09, Math.sin(arm * 5) * 0.4);
          sp = 3.6 * (0.72 + 0.28 * R()); trail = 1.7; life = 3.0 + R() * 0.5; grav = 1.3; size *= 1.05;
          break;
        }
        case 'heart': {
          const q = (i / active) * Math.PI * 2;
          const hx = 16 * Math.sin(q) ** 3;
          const hy = 13 * Math.cos(q) - 5 * Math.cos(2 * q) - 2 * Math.cos(3 * q) - Math.cos(4 * q);
          v.set(hx / 16, hy / 16 + 0.08, 0).applyEuler(new THREE.Euler(0, tiltB * 0.6, roll * 0.5));
          sp = 3.4 * (i % 5 === 0 ? 0.9 + R() * 0.1 : 0.99 + R() * 0.02);
          trail = 0.8; life = 2.8 + R() * 0.4; grav = 0.62;
          break;
        }
        case 'pearl':
          if (i % 3 === 0) { sp *= 0.5; pal = 5; trail = 0.14; size *= 1.2; } else trail = 0.3;
          break;
        case 'spark':
          sp = 1.9 * (0.4 + R() * 0.7); life = 0.9 + R() * 0.5; trail = 0.16; size = 0.45; drag = 2.6;
          break;
        default:
          if (i % 4 === 0) { sp *= 0.55; pal = second; }
      }
      const up = i < nRise;
      from!.setXYZ(k, o.x + (R() - 0.5) * 0.06, waterY, o.z);
      org!.setXYZ(k, o.x, o.y, o.z);
      vel!.setXYZ(k, v.x * sp * scale, v.y * sp * scale, v.z * sp * scale);
      const [A, B] = PALETTES[pal]!;
      c1!.setXYZ(k, A.r, A.g, A.b);
      c2!.setXYZ(k, B.r, B.g, B.b);
      info!.setXYZW(k, up ? now : i < active ? t0 : -100, life, trail, drag);
      more!.setXYZW(k, grav * scale, size * Math.sqrt(scale), tw, up ? 1 : 0);
    }
    for (const a of [from, org, vel, c1, c2, info, more]) {
      a!.addUpdateRange(base * a!.itemSize, SPARKS * a!.itemSize);
      a!.needsUpdate = true;
    }
    if (shell !== 'spark') this.lights.push({ at: t0, life: 1.5, c: PALETTES[hue]![0], power: scale });
  }

  update() {
    const now = this.time.value;
    this.light.setRGB(0, 0, 0);
    this.lights = this.lights.filter((l) => now < l.at + l.life);
    for (const l of this.lights) {
      const f = (now - l.at) / l.life;
      if (f <= 0) continue;
      const k = Math.min(1, f * 14) * (1 - f) ** 2 * Math.min(1.3, l.power) * 0.6;
      this.light.r += l.c.r * k;
      this.light.g += l.c.g * k;
      this.light.b += l.c.b * k;
    }
  }
}
