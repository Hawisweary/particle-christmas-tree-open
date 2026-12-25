/**
 * 星河里没分辨开的星光和尘埃，形状和星点一样按 galaxy.ts 算。
 * 图案本身不动，只跟着盘面转：手机上先画好存成一张图（GalaxyMap），省得每帧每个像素重算几十次噪声。
 * 气体层是加上去的光：核球、棒、旋臂的薄光和粉色星云；尘埃层画在星点后面，把旋臂内侧和盘面上的暗带压暗。
 */
import * as THREE from 'three';
import { GAL, galaxyArms, galaxyTilt } from './galaxy.ts';

const SPAN = GAL.r * 2 + 2;
const vert = /* glsl */ `
uniform float uTime, uRot;
varying vec2 vP;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
${galaxyTilt}
void main() {
  vP = position.xy * ${SPAN.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * vec4(galaxyTilt(vec3(vP.x, 0.0, vP.y), uRot + uTime * 0.05), 1.0);
}`;

const common = /* glsl */ `
varying vec2 vP;
uniform float uProgress, uDim, uFrame, uFar;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fb(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * ns(p); p = p * 2.07 + 5.3; a *= 0.5; } return s; }
${galaxyArms}
float on() { return smoothstep(0.45, 1.0, uProgress) * (1.0 - uDim * 0.75) * (1.0 - smoothstep(0.0, 0.3, uFrame)); }
/* 旋臂：内侧收得快、外侧散得慢；w 随半径变宽 */
float armGlow(float d, float w) { return exp(-pow(d / (d < 0.0 ? w * 0.7 : w), 2.0)); }
`;

const gasAt = /* glsl */ `
vec3 gasAt() {
  float r = length(vP);
  if (r > G_R + 0.8) return vec3(0.0);
  float w = fb(vP * 0.45 + 20.0) - 0.5;
  vec2 ad = galaxyArmDist(vP + w * 0.6);
  float wd = 0.6 + 0.07 * r;
  float arm = armGlow(ad.x, wd) + 0.45 * armGlow(ad.y, wd * 1.25);
  arm *= smoothstep(G_BAR * 0.7, G_BAR * 1.3, r);
  float d = fb(vP * 1.1 + w * 1.5);
  float fine = fb(vP * 3.2);
  float edge = smoothstep(G_R + 0.5, G_R * 0.55, r);
  /* 旋臂：高饱和宇宙色阶 —— 宝石蓝、冰青、紫罗兰随角度/半径交织流动 */
  float swirl = 0.5 + 0.5 * sin(atan(vP.y, vP.x) * 2.0 + r * 0.48 + w * 2.6);
  float cyanBand = 0.5 + 0.5 * cos(r * 0.72 - atan(vP.y, vP.x) * 3.0 + fb(vP * 0.9) * 3.2);
  vec3 armBlue = mix(vec3(0.18, 0.52, 1.0), vec3(0.12, 0.88, 0.92), cyanBand * 0.65);
  vec3 armViolet = mix(armBlue, vec3(0.62, 0.24, 1.0), swirl * 0.68);
  vec3 c = armViolet * arm * (0.38 + 1.35 * d * d) * (0.6 + 0.6 * fine) * exp(-r / 8.2) * edge * 0.95;
  /* 盘面：暖珊瑚金过渡到琥珀橙 */
  vec3 diskCol = mix(vec3(1.0, 0.58, 0.26), vec3(1.0, 0.4, 0.62), smoothstep(2.4, 8.5, r) * 0.55);
  /* 竖屏退得远，盘面整个露出来，外圈再铺这么厚就成了一片褐色，收快一点 */
  c += diskCol * exp(-r / DISK) * (0.45 + 0.55 * d) * 0.42 * edge;
  /* 电离氢云：旋臂上饱满的玫红、洋红与暖橙星云团 */
  float knots = pow(max(0.0, ns(vP * 2.2 + 7.0) * fb(vP * 4.6) * armGlow(ad.x, wd * 0.75) - 0.16), 1.25);
  float knotMix = 0.5 + 0.5 * sin(vP.x * 0.9 + vP.y * 0.7);
  vec3 hII = mix(vec3(1.0, 0.18, 0.56), vec3(1.0, 0.46, 0.22), knotMix * 0.42);
  c += hII * knots * 4.0 * exp(-r / 10.5);
  /* 棒和核球：炽热琥珀金到暖香槟核 */
  vec2 q = mat2(cos(G_BARA), -sin(G_BARA), sin(G_BARA), cos(G_BARA)) * vP;
  float barG = exp(-pow(q.x / G_BAR, 2.0) * 1.5 - pow(q.y / (G_BAR * 0.3), 2.0));
  c += vec3(1.0, 0.66, 0.24) * barG * 0.72;
  c += vec3(1.0, 0.56, 0.22) * exp(-r * 1.05) * 0.95 + vec3(1.0, 0.88, 0.66) * exp(-r * r * 2.8) * 1.05;
  return c;
}`;

/* 尘埃有多厚 */
const dustAt = /* glsl */ `
float dustAt() {
  float r = length(vP);
  if (r > G_R + 0.8) return 0.0;
  float w = fb(vP * 0.45 + 20.0) - 0.5;
  vec2 ad = galaxyArmDist(vP + w * 0.6);
  float wd = 0.6 + 0.07 * r;
  float m = fb(vP * 1.8 + 3.0);
  /* 主臂、次臂内侧的暗带，断断续续 */
  float lane = exp(-pow((ad.x + wd * 0.6) / (wd * 0.22), 2.0)) + 0.5 * exp(-pow((ad.y + wd * 0.7) / (wd * 0.3), 2.0));
  lane *= smoothstep(0.3, 0.75, m) * 0.8 * smoothstep(G_BAR * 0.8, G_BAR * 1.6, r);
  /* 棒前缘的两条暗带：从核球里慢慢浮出来，断断续续，不能有硬边 */
  vec2 q = mat2(cos(G_BARA), -sin(G_BARA), sin(G_BARA), cos(G_BARA)) * vP;
  float barLane = exp(-pow((abs(q.y) - G_BAR * 0.2 - 0.25 * w) / 0.15, 2.0)) * exp(-pow(q.x / (G_BAR * 0.95), 2.0)) * smoothstep(0.25, 1.5, q.x * sign(q.y)) * smoothstep(0.25, 0.7, m) * 0.6;
  /* 盘面上细碎的尘埃丝 */
  float wisps = smoothstep(0.55, 0.8, fb(vP * 3.5 + w * 2.0)) * 0.5;
  return (lane + barLane + wisps * smoothstep(1.0, 3.0, r)) * exp(-r / 9.0) * smoothstep(G_R + 0.5, G_R * 0.6, r);
}`;

const baked = /* glsl */ `
uniform sampler2D tGalaxy;
vec4 galaxyMap() { return texture2D(tGalaxy, vP / ${SPAN.toFixed(1)} + 0.5); }`;
const frag = (map: boolean) => /* glsl */ `
${common}
#define DISK mix(4.2, 3.1, smoothstep(1.0, 1.4, uFar))
${map ? baked : gasAt}
void main() {
  gl_FragColor = vec4(${map ? 'galaxyMap().rgb' : 'gasAt()'} * on() * 0.68, 0.0);
  #include <colorspace_fragment>
}`;
/* 尘埃：输出的是乘到画面上的系数，1 不变、越小越暗 */
const dustFrag = (map: boolean) => /* glsl */ `
${common}
${map ? baked : dustAt}
void main() {
  gl_FragColor = vec4(vec3(1.0 - clamp(${map ? 'galaxyMap().a' : 'dustAt()'} * 0.85 * on(), 0.0, 0.85)), 1.0);
}`;

/** 先画好的银河图案：颜色是气体，透明度那一路存尘埃 */
export class GalaxyMap {
  private rt = new THREE.WebGLRenderTarget(2048, 2048, { type: THREE.HalfFloatType, depthBuffer: false });
  readonly tex = this.rt.texture;
  bake(renderer: THREE.WebGLRenderer) {
    const m = new THREE.ShaderMaterial({
      uniforms: { uProgress: { value: 1 }, uDim: { value: 0 }, uFrame: { value: 0 }, uFar: { value: 2 } },
      vertexShader: `varying vec2 vP; void main() { vP = position.xy * ${(SPAN / 2).toFixed(1)}; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `${common}\n#define DISK 3.1\n${gasAt}\n${dustAt}\nvoid main() { gl_FragColor = vec4(gasAt(), dustAt()); }`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
    quad.frustumCulled = false;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(quad, new THREE.Camera());
    renderer.setRenderTarget(was);
    quad.geometry.dispose();
    m.dispose();
  }
}

/** map 是先画好的图案，不给就每帧现算 */
export function galaxyGas(uniforms: Record<string, THREE.IUniform>, map?: THREE.Texture) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({ uniforms: { ...uniforms, tGalaxy: { value: map ?? null } }, vertexShader: vert, fragmentShader: frag(!!map), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, premultipliedAlpha: true }),
  );
  m.frustumCulled = false;
  m.renderOrder = -2;
  return m;
}

/** 尘埃层：乘到星点上，画在星点之后 */
export function galaxyDust(uniforms: Record<string, THREE.IUniform>, map?: THREE.Texture) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, tGalaxy: { value: map ?? null } }, vertexShader: vert, fragmentShader: dustFrag(!!map), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 1;
  return m;
}
