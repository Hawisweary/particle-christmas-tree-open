/**
 * 星座发光丝带：用 InstancedBufferGeometry 在每条星座边上画朝向镜头的细长发光带，
 * 核心亮白、边缘柔和辉光，跟着小鹿经过匀速生长，画完和“愿望”那句跑一道亮脉冲。
 */
import * as THREE from 'three';
import { heartMerge, sky, type Cue } from './cue.ts';

const vert = /* glsl */ `
uniform float uReal, uFlare, uFade, uHeartAt, uDim, uReflect, uWater;
uniform vec2 uMerge;
uniform vec3 uHeartC;
uniform vec4 uHeartTo;
attribute vec3 aEndA, aEndB;
attribute vec4 aMeta; /* ta, tb, done, isHeart */
varying vec2 vUv;
varying float vAlpha, vPulse, vHeart, vTip;

void main() {
  float ta = aMeta.x;
  float tb = aMeta.y;
  float done = aMeta.z;
  float isHeart = aMeta.w;
  float prog = clamp((uReal - ta) / max(0.001, tb - ta), 0.0, 1.0);
  if (prog <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }
  vec3 A = aEndA;
  vec3 B = mix(aEndA, aEndB, prog);
  /* 碰鼻尖时大爱心缩小，落到小鹿头顶那颗上 */
  float mg = isHeart * smoothstep(uMerge.x, uMerge.y, uReal);
  A = mix(A, uHeartTo.xyz + (A - uHeartC) * uHeartTo.w, mg);
  B = mix(B, uHeartTo.xyz + (B - uHeartC) * uHeartTo.w, mg);
  if (uReflect > 0.5) {
    A.y = 2.0 * uWater - A.y;
    B.y = 2.0 * uWater - B.y;
  }
  vec3 mid = (A + B) * 0.5;
  vec3 dir = B - A;
  float len = max(1e-4, length(dir));
  dir /= len;
  vec3 toCam = normalize(cameraPosition - mid);
  vec3 side = normalize(cross(dir, toCam) + vec3(0.0, 1e-4, 0.0));
  /* position.x: 0..1 沿线；position.y: -1..1 横向 */
  float u = position.x;
  float v = position.y;
  float halfW = (0.085 + 0.055 * isHeart) * (1.0 + 0.25 * step(0.95, prog) * exp(-max(0.0, uReal - done) * 3.0)) * (1.0 - 0.6 * mg);
  vec3 wp = mix(A, B, u) + side * (v * halfW);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);

  float wish = uReal - uFlare;
  float wf = wish > 0.0 ? exp(-wish * 0.9) : 0.0;
  float dGlow = uReal > done ? exp(-(uReal - done) * 2.4) : 0.0;
  float fade = 1.0 - smoothstep(0.0, 1.0, uReal - uFade);
  fade *= 1.0 - isHeart * smoothstep(uMerge.y - 0.15, uMerge.y + 0.45, uReal);
  float back = (1.0 - isHeart) * smoothstep(0.0, 1.2, uReal - uHeartAt) * (1.0 - wf);
  fade *= (1.0 - 0.55 * back) * (1.0 + 0.3 * isHeart);
  float pulsePos = fract((uReal - done) * 0.85);
  float pd = (u - pulsePos) * 5.0;
  float pulse = uReal > done ? exp(-pd * pd) * (dGlow + wf * 0.8) : 0.0;

  vUv = vec2(u, v);
  vHeart = isHeart;
  float td = (1.0 - u) * 7.0;
  vTip = exp(-td * td) * step(prog, 0.999);
  vPulse = pulse + dGlow * 0.45 + wf * 0.55;
  vAlpha = fade * (1.0 - uDim * 0.7) * (uReflect > 0.5 ? 0.45 : 1.0);
}
`;

const frag = /* glsl */ `
varying vec2 vUv;
varying float vAlpha, vPulse, vHeart, vTip;

void main() {
  float d = abs(vUv.y);
  float endCap = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  float core = exp(-d * d * 24.0) * 1.1;
  float halo = exp(-d * 3.8) * 0.5;
  vec3 base = mix(vec3(0.58, 0.80, 1.0), vec3(1.0, 0.52, 0.72), vHeart);
  vec3 col = mix(base, vec3(1.0, 0.95, 0.84), clamp(core * 0.65 + vPulse * 0.7 + vTip, 0.0, 1.0));
  float a = (core + halo + vPulse * 0.85 + vTip * 1.2) * endCap * vAlpha;
  gl_FragColor = vec4(col * a * 0.85, a);
  #include <colorspace_fragment>
}
`;

export class ConstellationRibbons {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private cue: Cue | null = null;
  private own = {
    uReal: { value: -1000 },
    uFlare: { value: 1000 },
    uFade: { value: 1000 },
    uHeartAt: { value: 1000 },
    uMerge: { value: new THREE.Vector2(1000, 1001) },
    uHeartC: { value: new THREE.Vector3() },
    uHeartTo: { value: new THREE.Vector4(0, 0, 0, 1) },
  };
  private end = 0;

  constructor(shared: Record<string, THREE.IUniform>) {
    const g = new THREE.InstancedBufferGeometry();
    // 单条单位条带：x ∈ [0, 1], y ∈ [-1, 1]
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...this.own },
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        premultipliedAlpha: true,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  setCue(c: Cue) {
    if (this.cue === c) return;
    this.cue = c;
    const st = sky(c);
    const f = c.fx.stars;
    if (!st || !f) {
      this.mesh.geometry.instanceCount = 0;
      this.end = 0;
      return;
    }
    const n = st.edges.length;
    const endA = new Float32Array(n * 3);
    const endB = new Float32Array(n * 3);
    const meta = new Float32Array(n * 4);
    st.edges.forEach((e, i) => {
      endA.set(e.a, i * 3);
      endB.set(e.b, i * 3);
      meta.set([e.ta, e.tb, e.done, e.heart ? 1 : 0], i * 4);
    });
    const g = this.mesh.geometry;
    g.setAttribute('aEndA', new THREE.InstancedBufferAttribute(endA, 3));
    g.setAttribute('aEndB', new THREE.InstancedBufferAttribute(endB, 3));
    g.setAttribute('aMeta', new THREE.InstancedBufferAttribute(meta, 4));
    g.instanceCount = n;
    this.own.uFlare.value = f.flare;
    this.own.uFade.value = f.fade;
    this.own.uHeartAt.value = f.figs.find((q) => q.shape === 'heart')?.at[0] ?? 1000;
    const mg = heartMerge(c);
    if (mg) {
      this.own.uMerge.value.set(mg.from, mg.to);
      this.own.uHeartC.value.set(...mg.at);
      this.own.uHeartTo.value.set(...mg.into, mg.k);
    }
    this.end = f.fade + 1.2;
  }

  update(song: number | null, enabled: boolean) {
    const on = enabled && song != null && this.cue != null && song < this.end && this.mesh.geometry.instanceCount > 0;
    this.mesh.visible = on;
    this.own.uReal.value = on ? song : -1000;
  }
}
