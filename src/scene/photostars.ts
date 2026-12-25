/**
 * 星河里每有一张照片就多一颗亮星：不显示照片，是旋臂上最亮的几颗暖金色恒星，带一圈光晕和四道长星芒，慢慢呼吸。
 * 位置按照片的先后固定在两条主旋臂上，和星河一起倾斜、自转。
 */
import * as THREE from 'three';
import { armAngle, galaxyTilt } from './galaxy.ts';

const vert = /* glsl */ `
uniform float uTime, uRot, uProgress, uSize, uDim, uFrame, uCount, uReflect, uHoverIdx;
attribute vec4 aStar;
varying vec3 vColor;
varying float vAlpha;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
${galaxyTilt}
void main() {
  vec3 p = galaxyTilt(position, uRot + uTime * 0.05);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float on = smoothstep(0.75, 1.0, uProgress) * step(aStar.x, uCount - 0.5) * (1.0 - uDim * 0.8) * (1.0 - smoothstep(0.0, 0.3, uFrame)) * (1.0 - uReflect);
  float hot = step(abs(aStar.x - uHoverIdx), 0.25);
  float breathe = 0.75 + 0.25 * sin(uTime * (0.9 + 0.3 * aStar.y) + aStar.x * 2.4);
  gl_PointSize = clamp(40.0 * uSize / max(0.5, -mv.z), 44.0, 150.0) * (1.0 + hot * 0.28);
  vColor = vec3(1.0, 0.86, 0.58) * (1.0 + hot * 0.35);
  vAlpha = on * (breathe + hot * 0.25);
  if (on <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const frag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float d = length(p);
  if (d > 1.0) discard;
  /* 亮星芯、暖色光晕，四道细长的星芒，斜着再两道短的 */
  float core = exp(-d * d * 500.0) * 3.0 + exp(-d * d * 60.0) * 1.1 + exp(-d * d * 9.0) * 0.35;
  float ray = (exp(-abs(p.x) * 45.0) * pow(1.0 - abs(p.y), 1.8) + exp(-abs(p.y) * 45.0) * pow(1.0 - abs(p.x), 1.8)) * 0.85;
  vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.7071;
  ray += (exp(-abs(q.x) * 70.0) * pow(max(0.0, 1.0 - abs(q.y) * 2.0), 3.0) + exp(-abs(q.y) * 70.0) * pow(max(0.0, 1.0 - abs(q.x) * 2.0), 3.0)) * 0.3;
  float a = (core + ray) * vAlpha * smoothstep(1.0, 0.85, d);
  gl_FragColor = vec4(mix(vColor, vec3(1.0, 0.98, 0.94), exp(-d * d * 120.0)) * a, a);
  #include <colorspace_fragment>
}`;

export class PhotoStars {
  readonly points: THREE.Points;
  private u: { uCount: { value: number }; uHoverIdx: { value: number } };
  private positions: Float32Array;
  private max: number;
  private lean = 0.2;
  private tmp = new THREE.Vector3();

  constructor(shared: Record<string, THREE.IUniform>, max: number) {
    this.max = max;
    this.positions = new Float32Array(max * 3);
    const star = new Float32Array(max * 4);
    for (let i = 0; i < max; i++) {
      star.set([i, (i * 0.71) % 1, i % 3 === 1 ? 1 : 0, 0], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    g.setAttribute('aStar', new THREE.BufferAttribute(star, 4));
    this.u = { uCount: { value: 0 }, uHoverIdx: { value: -1 } };
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...this.u }, vertexShader: vert, fragmentShader: frag,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.place(7.4, 0.2);
  }
  /** 照片星沿两条主旋臂排开，最外面到半径 outer；lean 是银河歪多少，见 galaxyView */
  place(outer: number, lean: number) {
    this.lean = lean;
    for (let i = 0; i < this.max; i++) {
      // 黄金比例错开，照片少时也散在两条主旋臂的不同位置
      const f = (i * 0.618034 + 0.13) % 1;
      const r = 2.8 + f * (outer - 2.8);
      const a = armAngle(i % 2 ? 2 : 0, r) + (((i * 0.37) % 1) - 0.4) * 0.5 / r;
      this.positions.set([Math.cos(a) * r, (((i * 0.53) % 1) - 0.5) * 0.12, Math.sin(a) * r], i * 3);
    }
    this.points.geometry.attributes.position!.needsUpdate = true;
  }
  set count(n: number) {
    this.u.uCount.value = n;
  }
  set hoverIndex(i: number) {
    this.u.uHoverIdx.value = i;
  }
  /** 第 i 颗亮星在世界空间的位置，算法与 galaxyTilt 着色器一致 */
  worldPos(i: number, spin: number, out: THREE.Vector3) {
    const px = this.positions[i * 3]!;
    const py = this.positions[i * 3 + 1]!;
    const pz = this.positions[i * 3 + 2]!;
    const c1 = Math.cos(spin);
    const s1 = Math.sin(spin);
    const x = c1 * px + s1 * pz;
    const z0 = -s1 * px + c1 * pz;
    const c2 = Math.cos(-0.62);
    const s2 = Math.sin(-0.62);
    const y1 = c2 * py + s2 * z0;
    const z = -s2 * py + c2 * z0;
    const c3 = Math.cos(this.lean);
    const s3 = Math.sin(this.lean);
    return out.set(c3 * x + s3 * y1, -s3 * x + c3 * y1 + 0.35, z);
  }
  /** 屏幕像素 (px, py) 处离得最近的照片亮星 */
  pick(px: number, py: number, camera: THREE.PerspectiveCamera, spin: number, count: number, slack: number): { index: number; d: number } | null {
    let best: { index: number; d: number } | null = null;
    const n = Math.min(count, this.max);
    for (let i = 0; i < n; i++) {
      this.worldPos(i, spin, this.tmp);
      const z = -this.tmp.clone().applyMatrix4(camera.matrixWorldInverse).z;
      if (z <= 0.1) continue;
      this.tmp.project(camera);
      const sx = (this.tmp.x * 0.5 + 0.5) * innerWidth;
      const sy = (0.5 - this.tmp.y * 0.5) * innerHeight;
      const d = Math.hypot(sx - px, sy - py) - 18;
      if (d < slack && (!best || d < best.d)) best = { index: i, d };
    }
    return best;
  }
}
