/**
 * 两只小鹿在湖上奔跑那段：蹄子点水结出的霜花，和金尘聚成的雪橇。
 * 和序幕的小动画一样，画面只由歌的秒数决定。霜花钉在水面上，跟着水面往后流。
 *
 * 一次落蹄分三样，都很轻：水面漾开一小圈（在湖面着色器里，推弯倒影，见 backdrop.ts 的 uHoofs）；
 * 蹄尖周围长出一小片羽毛状的霜，踩下去那一刻亮一下冰蓝，一秒多就从外往里化掉；带起几粒碎冰，在低处闪几下。
 */
import * as THREE from 'three';
import { flowAt, herd, sledAt, type Cue } from './cue.ts';
import { chestOf, hoofsOf } from './deer.ts';
import { WATER_Y } from './particles.ts';
import { ginger, gingerGlsl, seeded } from './prelude.ts';

const KIND = { shard: 1, mist: 2, sled: 3, rider: 4, rein: 5, dust: 6 } as const;

const vert = /* glsl */ `
#define PI 3.14159265
uniform float uTime, uSize, uReal, uWater, uReflect, uDim, uFlow, uFly, uLit, uSledK, uFill;
uniform vec3 uSled, uSledDir, uHarness[2];
attribute vec4 aFx;
attribute vec4 aP;
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;

float outCubic(float t) { t = 1.0 - clamp(t, 0.0, 1.0); return 1.0 - t * t * t; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
${gingerGlsl}

/* 雪橇自己的坐标（x 朝前、y 朝上、z 朝镜头）放到世界里 */
vec3 onSled(vec3 p) {
  vec3 side = normalize(vec3(-uSledDir.z, 0.0, uSledDir.x));
  vec3 up = cross(side, uSledDir);
  return uSled + (uSledDir * p.x + up * p.y + side * p.z) * uSledK;
}

void main() {
  int kind = int(aFx.x + 0.5);
  vec3 pos = vec3(0.0), col = vec3(1.0);
  float bright = 0.0, size = 1.0, glint = 0.0;
  float tw = 0.5 + 0.5 * sin(uTime * (3.0 + aRand.y * 5.0) + aRand.x * 40.0);
  /* 雪橇：第五句开口前金尘聚拢，起飞以后散成星光 */
  float gather = outCubic((uReal - (uLit - 1.0) - aRand.x * 0.45) / 0.75);
  float melt = clamp((uReal - uFly - 1.0 - aRand.w * 0.7) / 1.3, 0.0, 1.0);

  if (kind == 1) {
    /* 蹄子往后带起的几粒碎冰：低低一道弧，落回水面就没了 */
    float t = uReal - aFx.y, k = t / 0.62;
    if (k > 0.0 && k < 1.0) {
      pos = vec3(aP.x - (uFlow - aP.w) + cos(aFx.z) * aFx.w * t, uWater + 0.03 + (0.7 + 0.9 * aRand.y) * t - 2.4 * t * t, aP.y + sin(aFx.z) * aFx.w * t);
      if (pos.y > uWater) bright = 1.5 * (1.0 - k) * (0.3 + 0.9 * tw * tw);
      col = mix(vec3(0.70, 0.88, 1.0), vec3(1.0, 0.92, 0.80), aRand.z * 0.6);
      size = 0.8 + 0.5 * aRand.w;
    }
  } else if (kind == 2) {
    /* 冰尘：贴着水面浮一会儿，偶尔一粒接住月光 */
    float t = uReal - aFx.y, k = t / (1.1 + 0.8 * aRand.x);
    if (k > 0.0 && k < 1.0) {
      float out_ = 1.0 - exp(-t * 3.0);
      pos = vec3(aP.x - (uFlow - aP.w) + cos(aFx.z) * aFx.w * out_, uWater + 0.03 + (0.06 + 0.42 * aRand.y * aRand.y) * out_, aP.y + sin(aFx.z) * aFx.w * out_);
      bright = 1.3 * smoothstep(0.0, 0.12, k) * (1.0 - k) * pow(tw, 4.0);
      col = mix(vec3(0.66, 0.86, 1.0), vec3(1.0, 0.95, 0.88), aRand.z);
      size = 0.7 + 0.5 * aRand.w;
    }
  } else if (kind == 3 || kind == 4) {
    vec3 target;
    if (kind == 3) {
      target = onSled(aP.xyz);
      if (aFx.y < 0.5) { col = vec3(1.0, 0.80, 0.42); bright = 1.35 * (0.75 + 0.4 * tw); size = 1.2 + 0.4 * aRand.w; }
      else if (aFx.y < 1.5) { col = vec3(0.92, 0.10, 0.09); bright = 0.62; size = 1.7; }
      else { col = vec3(1.0, 0.95, 0.82); bright = 2.0 * (0.5 + tw); size = 1.7; glint = step(0.7, aRand.z); }
    } else {
      int part = int(aFx.z + 0.5), role = int(aFx.w + 0.5);
      float wave = 0.4 * sin(uReal * 9.0), pop = clamp((uReal - uLit) / 0.45, 0.0, 1.0);
      vec2 q = gingerPose(part, aP.xy, vec4(-0.25 + 0.1 * sin(uReal * 5.0), 1.25 + wave, 0.0, 0.0));
      q = rot(0.07 * sin(uReal * 4.5)) * q;
      gingerLook(role, col, bright, size);
      /* 坐在雪橇里：腿藏在座位下面 */
      if (part >= 4) bright = 0.0;
      vec3 seat = onSled(vec3(-0.28, 0.22 + 0.25 * sin(PI * pop) * step(pop, 0.999), 0.0));
      vec3 d = cameraPosition - seat;
      float yaw = atan(d.x, d.z);
      vec3 o = vec3(q * 1.42, aP.z * 0.04) * uSledK * pop;
      o.xz = rot(yaw) * o.xz;
      target = seat + o;
      bright *= 0.85 * pop;
    }
    vec3 from = target + vec3(-2.0 - 4.5 * aRand.w, 0.2 + 2.6 * aRand.y * aRand.y, (aRand.z - 0.5) * 3.2);
    from.yz += 0.5 * vec2(sin(uReal * 5.0 + aRand.x * 6.0), cos(uReal * 5.0 + aRand.x * 6.0));
    float g = kind == 4 ? 1.0 : gather;
    pos = mix(from, target, g);
    col = mix(vec3(1.0, 0.82, 0.5), col, g);
    bright *= mix(0.5, 1.0, g) * smoothstep(uLit - 1.3, uLit - 0.7, uReal);
    bright *= 1.0 + 0.9 * exp(-max(0.0, uReal - uLit) * 3.0) * step(uLit, uReal) * float(kind == 3);
    /* 飞远变小以后点挤在一起，压暗一些 */
    bright *= min(1.0, uSledK * uSledK * 1.1);
    /* 从正前、正后方看，两侧的线叠成两条，也压暗 */
    if (kind == 3) bright *= mix(0.3, 1.0, smoothstep(0.1, 0.6, abs(dot(normalize(cameraPosition - uSled), normalize(vec3(-uSledDir.z, 0.0, uSledDir.x))))));
    /* 低档的点画得大、又没有辉光调色，不压会糊成白线 */
    bright *= mix(1.0, 0.42, smoothstep(1.4, 2.0, uFill));
    /* 散开：往身后飘、往上升，变成星光 */
    pos += (-uSledDir * 1.8 + vec3(aRand.y - 0.5, 0.5 + aRand.x, aRand.z - 0.5) * 2.4) * melt * melt;
    col = mix(col, vec3(1.0, 0.9, 0.68), melt);
    bright *= (1.0 - melt) * (1.0 + melt * 1.5 * tw);
  } else if (kind == 5) {
    /* 缰绳：从雪橇前头到小鹿胸前，微微垂着 */
    int i = int(aFx.y + 0.5);
    float u = aFx.z;
    vec3 a = onSled(vec3(0.92, 0.82, aFx.w)), b = uHarness[i];
    pos = mix(a, b, u) - vec3(0.0, 0.16 * sin(PI * u) * uSledK, 0.0);
    col = vec3(1.0, 0.8, 0.46);
    float on = smoothstep(u - 0.15, u, (uReal - uLit) / 0.5);
    bright = 0.75 * on * (0.55 + 0.6 * tw) * (1.0 - smoothstep(0.7, 1.4, uReal - uFly));
    size = 0.95;
  } else {
    /* 滑刀后面扬起的雪雾，飞起来以后是一条星尘 */
    float f = fract(uReal * (0.7 + 0.4 * aRand.x) + aRand.y);
    vec3 a = onSled(vec3(-1.0 - 0.5 * aRand.z, 0.05, (aRand.w - 0.5) * 0.9));
    pos = a - uSledDir * f * 3.4 + vec3(0.0, f * (0.25 + 0.7 * aRand.z) * 0.8, (aRand.x - 0.5) * f * 1.1);
    col = mix(vec3(1.0, 0.84, 0.55), vec3(0.8, 0.9, 1.0), aRand.z);
    bright = 0.6 * pow(1.0 - f, 1.4) * (0.4 + tw) * smoothstep(0.0, 0.5, uReal - uLit) * (1.0 - smoothstep(1.0, 2.3, uReal - uFly));
    size = 0.9 + 0.7 * aRand.w;
  }

  if (uReflect > 0.5) pos.y = 2.0 * uWater - pos.y;
  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  /* 贴着镜头掠过的先淡掉，不糊一脸 */
  bright *= smoothstep(0.8, 3.0, -mv.z);
  if (bright <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  size *= 1.0 + glint * 2.4;
  float px = size * uSize / max(0.1, -mv.z);
  gl_PointSize = clamp(px, 1.0, 90.0);
  vAlpha = bright * min(1.0, px) * (1.0 - uDim * 0.7);
  vColor = col;
  vNeedle = 0.0;
  vAng = 0.0;
  vGlint = glint;
}
`;

type P2 = [number, number];
/** 过几个点的平滑曲线，等距取点 */
function curve(pts: P2[], n: number): P2[] {
  const c = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  return Array.from({ length: n }, (_, i) => {
    const p = c.getPointAt((i + 0.5) / n);
    return [p.x, p.y];
  });
}
/** 雪橇的侧面：滑刀、车身一圈 */
const RUNNER: P2[] = [[-1.3, 0.1], [-0.9, 0.04], [0, 0.03], [0.85, 0.05], [1.3, 0.24], [1.42, 0.55], [1.24, 0.74], [1.08, 0.6]];
const RIM: P2[] = [[1.12, 0.98], [0.9, 1.0], [0.55, 0.78], [0.1, 0.7], [-0.4, 0.82], [-0.8, 1.18], [-1.12, 1.46], [-1.36, 1.38], [-1.3, 1.2]];
const HULL: P2[] = [[-1.12, 1.4], [-1.08, 0.9], [-0.86, 0.46], [-0.4, 0.36], [0.4, 0.36], [0.84, 0.46], [1.06, 0.74], [1.12, 0.98]];
const HALF = 0.46;

/** 一次落蹄：什么时候、踩在哪、那时水面流到哪了 */
export interface Footfall {
  at: number;
  x: number;
  z: number;
  flow: number;
  hind: boolean;
  size: number;
}
/** 从跑姿里量出每只蹄子哪一刻碰到水面、碰在哪，水纹和霜花都从那一点开始 */
export function footfalls(c: Cue): Footfall[] {
  const { start, fly } = c.deer;
  const out: Footfall[] = [];
  const down = [0, 1].map(() => [true, true, true, true]);
  for (let s = start + 0.7; s < fly + 0.02; s += 0.01) {
    herd(c, s - c.start, 0).deer.forEach((d, i) => hoofsOf(d).forEach((h, j) => {
      const low = h[1] - WATER_Y < 0.045 * d.scale;
      if (low && !down[i]![j]) out.push({ at: s, x: h[0], z: h[2], flow: flowAt(c, s), hind: j > 1, size: 0.27 * d.scale * (j > 1 ? 1 : 0.8) });
      down[i]![j] = low;
    }));
  }
  return out;
}

/**
 * 四片不一样的羽毛状霜花，画在一张贴图里。
 * R 是有没有冰；G 是长到这里要多久（中心 0，边缘 1）乘上 R，缩小以后还能除回来；B 是薄薄一层冰膜
 */
function frostTexture() {
  const N = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N * 2;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, N * 2, N * 2);
  g.globalCompositeOperation = 'lighten';
  g.lineCap = 'round';
  const rnd = seeded(1224);
  const R = N * 0.46;
  for (let v = 0; v < 4; v++) {
    const [ox, oy] = [((v % 2) + 0.5) * N, (Math.floor(v / 2) + 0.5) * N];
    // 冰膜：几团叠起来，边不圆
    for (let k = 0; k < 26; k++) {
      const a = rnd() * Math.PI * 2;
      const r = R * 0.5 * Math.sqrt(rnd());
      const w = R * (0.1 + 0.22 * rnd());
      const [x, y] = [ox + Math.cos(a) * r, oy + Math.sin(a) * r];
      const f = g.createRadialGradient(x, y, 0, x, y, w);
      f.addColorStop(0, `rgb(0,0,${Math.round(90 + 90 * rnd())})`);
      f.addColorStop(1, 'rgb(0,0,0)');
      g.fillStyle = f;
      g.fillRect(x - w, y - w, w * 2, w * 2);
    }
    /** 一根冰针：一小段一小段往前长，带一点弯；沿路往两边抽更短的针 */
    const needle = (x: number, y: number, a: number, len: number, wide: number, depth: number) => {
      const steps = Math.max(3, Math.round(len / 5.5));
      const bend = (rnd() - 0.5) * (depth ? 0.5 : 0.9);
      for (let k = 0; k < steps; k++) {
        const u = k / steps;
        const [nx, ny] = [x + (Math.cos(a) * len) / steps, y + (Math.sin(a) * len) / steps];
        const t = Math.min(1, Math.hypot(nx - ox, ny - oy) / R);
        const ice = 255 * (1 - 0.45 * u) * (depth ? 0.8 : 1);
        g.strokeStyle = `rgb(${Math.round(ice)},${Math.round(ice * t)},0)`;
        g.lineWidth = wide * (1 - 0.65 * u);
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(nx, ny);
        g.stroke();
        [x, y] = [nx, ny];
        a += bend / steps;
        if (depth < 2 && k > 0 && rnd() < (depth ? 0.6 : 0.97)) {
          const side = depth ? (rnd() < 0.5 ? -1 : 1) : k % 2 ? 1 : -1;
          const l = len * (depth ? 0.36 : 0.5) * (1 - u * 0.7) * (0.4 + 0.75 * rnd());
          if (l > 6) needle(x, y, a + side * (0.95 + 0.2 * (rnd() - 0.5)), l, wide * 0.62, depth + 1);
        }
      }
    };
    // 枝子有长有短、不对称，像玻璃上的冰羽，不要长成规规矩矩的星星
    const arms = 7 + (v % 3);
    const turn = rnd() * Math.PI;
    for (let k = 0; k < arms; k++) needle(ox, oy, turn + ((k + (rnd() - 0.5) * 0.8) / arms) * Math.PI * 2, R * (0.36 + 0.6 * rnd() ** 1.3), 4.2, 0);
    // 散在外围的几颗小冰晶
    for (let k = 0; k < 9; k++) {
      const a = rnd() * Math.PI * 2;
      const r = R * (0.62 + 0.33 * rnd());
      const b = rnd() * Math.PI;
      for (let i = 0; i < 6; i++) needle(ox + Math.cos(a) * r, oy + Math.sin(a) * r, b + (i * Math.PI) / 3, R * (0.02 + 0.025 * rnd()), 2.4, 2);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.anisotropy = 16;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

const frostVert = /* glsl */ `
uniform float uReal, uFlow, uWater, uFly;
attribute vec4 iAt;     /* x、z、哪一秒落蹄、那时水面流到哪 */
attribute vec4 iShape;  /* 大小、转多少、用哪一片、快慢 */
varying vec2 vUv, vAt;
varying float vAge, vSeed;
void main() {
  vAge = uReal - iAt.z;
  vSeed = iShape.w;
  if (vAge < 0.0 || vAge > 2.6) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float c = cos(iShape.y), s = sin(iShape.y);
  /* 比霜花大一圈，外圈留给落在水面上的光 */
  vec2 p = position.xy * 1.8;
  vUv = (p * 0.5 + 0.5 + vec2(mod(iShape.z, 2.0), floor(iShape.z / 2.0))) * 0.5;
  vAt = p;
  p = mat2(c, -s, s, c) * p * iShape.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(iAt.x - (uFlow - iAt.w) + p.x, uWater + 0.012, iAt.y + p.y, 1.0);
}
`;
const frostFrag = /* glsl */ `
uniform sampler2D uFrost;
uniform float uTime, uDim;
varying vec2 vUv, vAt;
varying float vAge, vSeed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 edge = step(abs(vAt), vec2(0.99));
  vec3 t = texture2D(uFrost, vUv).rgb * edge.x * edge.y;
  float far = clamp(t.g / max(t.r, 0.02), 0.0, 1.0), r = length(vAt);
  /* 长：先快后慢；化：过一会儿从外往里退 */
  float grow = 1.08 * (1.0 - exp(-vAge * 5.5));
  float melt = 1.1 - 1.2 * smoothstep(0.75 + 0.35 * vSeed, 2.1 + 0.4 * vSeed, vAge);
  float on = smoothstep(grow + 0.02, grow - 0.1, far) * smoothstep(melt + 0.04, melt - 0.22, far);
  float film = t.b * smoothstep(grow, grow - 0.35, r) * smoothstep(melt, melt - 0.5, r);
  /* 正在往外长的那一圈尖儿亮一点 */
  float tip = on * smoothstep(grow - 0.3, grow, far) * exp(-vAge * 2.5);
  /* 踩下去那一刻整片冰花亮一下冰蓝，半秒里暗回淡淡的霜色；光也铺一点在旁边的水面上 */
  float flash = smoothstep(0.0, 0.08, vAge) * exp(-max(0.0, vAge - 0.08) * 3.4);
  float halo = pow(max(0.0, 1.0 - r / 1.8), 2.6) * flash;
  vec3 ice = mix(vec3(0.62, 0.80, 1.0), vec3(0.05, 0.50, 1.0), min(1.0, flash * 1.3));
  /* 零星几粒冰晶转到角度，闪一下 */
  vec2 cell = floor(vUv * 150.0);
  float h = hash(cell + vSeed * 17.0);
  float spark = step(0.93, h) * pow(0.5 + 0.5 * sin(uTime * (2.0 + 4.0 * h) + h * 400.0), 12.0);
  float a = t.r * on * (0.46 + 0.45 * tip + 2.6 * spark + 1.5 * flash) * exp(-vAge * 0.35) + film * (0.10 + 0.6 * flash) + halo * 0.62;
  a *= 1.0 - uDim * 0.7;
  gl_FragColor = vec4(ice * a, a);
  #include <colorspace_fragment>
}
`;

export class Chase {
  readonly points: THREE.Points;
  /** 霜花：每次落蹄一片，平铺在水面上 */
  readonly frost: THREE.Mesh;
  private cue: Cue | null = null;
  private falls: Footfall[] = [];
  private warm = 0;
  private own = {
    uReal: { value: -1000 }, uFlow: { value: 0 }, uFly: { value: 0 }, uLit: { value: 0 }, 
    uSled: { value: new THREE.Vector3() }, uSledDir: { value: new THREE.Vector3(1, 0, 0) }, uSledK: { value: 1 },
    uHarness: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  };

  constructor(shared: Record<string, THREE.IUniform>, frag: string) {
    this.points = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...this.own }, vertexShader: vert, fragmentShader: frag,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
    this.points.visible = false;
    this.frost = new THREE.Mesh(
      new THREE.InstancedBufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...this.own, uFrost: { value: null } }, vertexShader: frostVert, fragmentShader: frostFrag,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true, side: THREE.DoubleSide,
      }),
    );
    this.frost.frustumCulled = false;
    this.frost.visible = false;
  }

  /** 按卡点表把落蹄、雪橇都排好；同一张表只建一次 */
  setCue(c: Cue) {
    if (this.cue === c) return;
    this.cue = c;
    this.warm = 2;
    const rnd = seeded(77);
    const fx: number[] = [];
    const pp: number[] = [];
    const rr: number[] = [];
    const add = (kind: number, a: number, b: number, d: number, p: [number, number, number, number]) => {
      fx.push(kind, a, b, d);
      pp.push(...p);
      rr.push(rnd(), rnd(), rnd(), rnd());
    };
    this.falls = footfalls(c);
    for (const f of this.falls) {
      const at: [number, number, number, number] = [f.x, f.z, 0, f.flow];
      // 碎冰往身后飞，前蹄带得少
      for (let k = 0; k < (f.hind ? 7 : 4); k++) add(KIND.shard, f.at, Math.PI + (rnd() - 0.5) * 2.2, 0.2 + 0.8 * rnd(), at);
      for (let k = 0; k < 12; k++) add(KIND.mist, f.at + 0.1 * rnd(), rnd() * Math.PI * 2, 0.1 + 0.55 * rnd(), at);
    }
    this.buildFrost(rnd);
    {
      for (const z of [-HALF, HALF]) {
        for (const [x, y] of curve(RUNNER, 170)) add(KIND.sled, 0, 0, 0, [x, y, z, 0]);
        for (const [x, y] of curve(RIM, 190)) add(KIND.sled, 0, 0, 0, [x, y, z, 0]);
        for (const [x, y] of curve(HULL, 170)) add(KIND.sled, 0, 0, 0, [x, y, z, 0]);
        for (const x of [-0.62, 0.55]) for (let k = 0; k < 22; k++) add(KIND.sled, 0, 0, 0, [x + 0.05 * Math.sin(k * 0.3), 0.05 + (0.32 * k) / 22, z, 0]);
        // 车身上一道卷花
        for (let k = 0; k < 60; k++) {
          const u = k / 60;
          add(KIND.sled, 2, 0, 0, [-0.7 + 1.45 * u, 0.58 + 0.07 * Math.sin(u * Math.PI * 5), z, 0]);
        }
        const [top, low] = [curve(RIM.slice(0, 7), 60), curve(HULL, 60)];
        for (let k = 0; k < 520; k++) {
          const p = top[Math.floor(rnd() * 60)]!;
          const q = low.reduce((m, v) => (Math.abs(v[0] - p[0]) < Math.abs(m[0] - p[0]) ? v : m));
          const u = Math.sqrt(rnd());
          add(KIND.sled, 1, 0, 0, [p[0], p[1] + (q[1] - p[1]) * u, z, 0]);
        }
      }
      // 靠背、前头、座位的横条
      for (const [x, y] of [[-1.2, 1.44], [-0.86, 0.46], [1.12, 0.98], [0.84, 0.46]] as P2[]) for (let k = 0; k < 40; k++) add(KIND.sled, 0, 0, 0, [x, y, (k / 39 - 0.5) * 2 * HALF, 0]);
      for (let k = 0; k < 260; k++) add(KIND.sled, 1, 0, 0, [-1.12 + 0.1 * rnd(), 0.6 + 0.8 * rnd(), (rnd() - 0.5) * 2 * HALF, 0]);
      ginger(0, (_, __, part, role, p = [0, 0, 0, 0]) => role !== 9 && add(KIND.rider, 0, part, role, p), rnd);
      for (const i of [0, 1]) for (const z of [-0.3, 0.3]) for (let k = 0; k < 110; k++) add(KIND.rein, i, k / 110, z, [0, 0, 0, 0]);
      for (let k = 0; k < 420; k++) add(KIND.dust, 0, 0, 0, [0, 0, 0, 0]);
    }
    const g = this.points.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((fx.length / 4) * 3), 3));
    g.setAttribute('aFx', new THREE.BufferAttribute(new Float32Array(fx), 4));
    g.setAttribute('aP', new THREE.BufferAttribute(new Float32Array(pp), 4));
    g.setAttribute('aRand', new THREE.BufferAttribute(new Float32Array(rr), 4));
    this.own.uFly.value = c.deer.fly;
    this.own.uLit.value = c.sled;
  }

  private buildFrost(rnd: () => number) {
    const g = this.frost.geometry as THREE.InstancedBufferGeometry;
    const q = new THREE.PlaneGeometry(2, 2);
    g.setIndex(q.index);
    g.setAttribute('position', q.getAttribute('position'));
    const at = new Float32Array(this.falls.flatMap((f) => [f.x, f.z, f.at, f.flow]));
    // 大小、转多少、用哪一片、快慢
    const shape = new Float32Array(this.falls.flatMap((f, i) => [f.size * (0.8 + 0.4 * rnd()), rnd() * Math.PI * 2, i % 4, rnd()]));
    g.setAttribute('iAt', new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute('iShape', new THREE.InstancedBufferAttribute(shape, 4));
    g.instanceCount = this.falls.length;
    (this.frost.material as THREE.ShaderMaterial).uniforms.uFrost!.value ??= frostTexture();
  }

  /** song：歌放到第几秒，不在序幕里就传 null；hoofs：湖面着色器里点水的那几圈 [x, z, 过了几秒, 多强] */
  update(song: number | null, hoofs: THREE.Vector4[]) {
    const c = this.cue;
    const on = c != null && song != null && song > c.deer.start && song < c.deer.fly + 3.2;
    // 刚排好时先空画两帧，让显卡把着色器和霜花贴图备好，免得小鹿出场那一下卡住
    const ready = !on && this.warm > 0 && this.warm-- > 0;
    this.points.visible = on || ready;
    this.frost.visible = on || ready;
    if (ready) this.own.uReal.value = -1000;
    for (const h of hoofs) h.w = 0;
    if (!on) return;
    const o = this.own;
    const flow = flowAt(c, song);
    o.uReal.value = song;
    o.uFlow.value = flow;
    const s = sledAt(c, song);
    o.uSled.value.set(...s.at);
    o.uSledDir.value.set(...s.dir);
    o.uSledK.value = s.k;
    herd(c, song - c.start, 0).deer.forEach((d, i) => o.uHarness.value[i]!.set(...chestOf(d)));
    const now = this.falls.filter((f) => song >= f.at && song < f.at + 1.1).slice(-hoofs.length);
    now.forEach((f, i) => {
      const age = song - f.at;
      hoofs[i]!.set(f.x - (flow - f.flow), f.z, age, (f.hind ? 1 : 0.7) * Math.min(1, age / 0.05) * Math.exp(-age * 2.2) * (1 - age / 1.1));
    });
  }
}
