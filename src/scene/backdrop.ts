/**
 * 极光、雪山、月亮、湖岸村庄和湖面。
 * 雪山只在启动时算一次（真地形光线步进，存成全景图），极光每帧在小图上算，湖面按视线反射取样，
 * 所以整屏每像素只有十来次贴图采样。
 */
import * as THREE from 'three';
import { WATER_Y } from './particles.ts';

/** 全景图横向一个循环对应的弧度；竖向对应的仰角斜率 */
const PERIOD = 2.2;
const MAX_SLOPE = 0.36;
const SHORE_H = 0.085;
const SHORE_LOW = -0.004;

const quadVert = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const noise = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/* 横向周期为 per 的值噪声 */
float pn(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float x0 = mod(i.x, per), x1 = mod(i.x + 1.0, per);
  return mix(mix(hash(vec2(x0, i.y)), hash(vec2(x1, i.y)), f.x), mix(hash(vec2(x0, i.y + 1.0)), hash(vec2(x1, i.y + 1.0)), f.x), f.y);
}`;

/** 地形高度：岭状分形，左右高、中间低 */
const heightFrag = /* glsl */ `
varying vec2 vUv;
${noise}
void main() {
  float u = vUv.x, z = vUv.y * 2.0;
  vec2 p = vec2(u * 7.0, z * 2.6);
  float per = 7.0;
  vec2 w = vec2(pn(p * 2.0 + 3.1, per * 2.0), pn(p * 2.0 + vec2(0.0, 17.7), per * 2.0)) - 0.5;
  float sum = 0.0, amp = 0.55, prev = 1.0, tot = 0.0;
  vec2 q = p;
  for (int i = 0; i < 8; i++) {
    float n = 1.0 - abs(2.0 * pn(q + w * 0.55 * float(i < 3 ? 1 : 0), per) - 1.0);
    n *= n;
    sum += n * amp * prev;
    tot += amp;
    prev = clamp(n * 1.6, 0.0, 1.0);
    amp *= 0.5;
    q = q * 2.0 + vec2(0.0, 11.3);
    per *= 2.0;
  }
  float d = 0.5 - 0.5 * cos(6.28318 * u);
  float side = mix(0.5, 1.0, smoothstep(0.02, 0.5, d));
  float rise = smoothstep(0.05, 0.75, z) * (1.0 - 0.35 * smoothstep(1.3, 2.0, z));
  float m = sum / tot;
  float h = (0.1 + 0.55 * m + 1.0 * m * m) * rise * side * 0.385 + 0.012 * smoothstep(0.0, 0.2, z);
  gl_FragColor = vec4(h, 0.0, 0.0, 1.0);
}`;

const mountainFrag = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uHeight;
uniform float uPeriod, uMax;
${noise}
float H(float u, float z) { return texture2D(uHeight, vec2(u, z * 0.5)).r; }
void main() {
  float s = vUv.y * uMax, u = vUv.x;
  float z = 0.0, dz = 2.0 / 190.0, hit = -1.0;
  for (int i = 0; i < 190; i++) {
    z += dz;
    if (H(u, z) > s * (1.0 + z)) { hit = z; break; }
  }
  if (hit < 0.0) { gl_FragColor = vec4(0.0); return; }
  float a = hit - dz, b = hit;
  for (int i = 0; i < 6; i++) { float m = 0.5 * (a + b); if (H(u, m) > s * (1.0 + m)) b = m; else a = m; }
  z = b;
  float r = 1.0 + z, e = 0.0011;
  vec3 n = normalize(vec3(-(H(u + e, z) - H(u - e, z)) / (2.0 * e * uPeriod * r), 1.0, -(H(u, z + e * 2.0) - H(u, z - e * 2.0)) / (4.0 * e)));
  float e2 = 0.006;
  vec3 N = normalize(vec3(-(H(u + e2, z) - H(u - e2, z)) / (2.0 * e2 * uPeriod * r), 1.0, -(H(u, z + e2 * 2.0) - H(u, z - e2 * 2.0)) / (4.0 * e2)));
  float y = s * r;
  float grain = pn(vec2(u * 900.0, y * 420.0), 900.0);
  /* 坡缓的地方积雪，陡壁露出岩石 */
  float snow = smoothstep(0.5, 0.78, n.y * 0.55 + N.y * 0.45 + (grain - 0.5) * 0.12 + 0.2 * smoothstep(0.1, 0.34, y)) * smoothstep(0.03, 0.14, y);
  vec3 L = normalize(vec3(0.62, 0.55, -0.5));
  float lit = max(0.0, dot(n, L)) * 0.75 + max(0.0, dot(N, L)) * 0.45;
  float amb = 0.3 + 0.35 * N.y;
  vec3 rock = mix(vec3(0.012, 0.022, 0.045), vec3(0.022, 0.038, 0.066), grain);
  vec3 white = vec3(0.20, 0.31, 0.47);
  vec3 c = mix(rock, white, snow * 0.85) * (amb * 0.6 + lit * 1.25);
  /* 距离越远越融进夜色，山脚有薄雾 */
  c = mix(c, vec3(0.018, 0.045, 0.095), smoothstep(0.4, 2.0, z) * 0.62);
  c = mix(c, vec3(0.012, 0.032, 0.066), smoothstep(0.085, 0.0, s) * 0.85);
  gl_FragColor = vec4(c, 1.0);
}`;

/** 极光小图：横向方位、竖向仰角 */
const auroraFrag = /* glsl */ `
varying vec2 vUv;
uniform float uTime, uPan;
uniform vec3 uA, uB;
${noise}
float n2(vec2 p) { return pn(p, 4096.0); }
void main() {
  float x = (vUv.x - 0.5) * 3.2 + uPan * 0.45 + 40.0, y = vUv.y;
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float t = uTime * (0.016 + 0.006 * k);
    float bend = n2(vec2(x * (1.1 + 0.3 * k) + k * 7.3 + t, k * 3.1 + t * 0.7));
    float fold = n2(vec2(x * 3.6 + k * 5.0 - t * 1.7, k + t));
    float base = 0.11 + 0.075 * k + (bend - 0.5) * 0.34 + (fold - 0.5) * 0.09;
    float d = y - base;
    float xs = x + d * 0.22;
    float ray = n2(vec2(xs * 17.0 + bend * 9.0 + t * 3.0, k * 9.0 + t * 2.0)) * 0.6 + n2(vec2(xs * 52.0 + fold * 12.0 - t * 5.0, k * 4.0)) * 0.4;
    float patchy = smoothstep(0.5, 0.82, n2(vec2(x * 1.7 - t * 2.0 + k * 13.0, k * 5.0 + t)));
    float len = 7.0 - 2.4 * ray;
    float body = smoothstep(-0.035, 0.05, d) * exp(-max(d, 0.0) * len);
    float I = body * patchy * (0.22 + 1.1 * ray * ray) ;
    c += mix(uA, uB, smoothstep(0.03, 0.26, d)) * I * (1.05 - 0.17 * k);
  }
  c += uB * 0.05 * smoothstep(0.0, 0.5, y) * n2(vec2(x * 1.3, y * 2.0 + uTime * 0.01));
  gl_FragColor = vec4(c * 0.56 * smoothstep(1.0, 0.72, y), 1.0);
}`;

const moonFrag = /* glsl */ `
varying vec2 vUv;
${noise}
float fb(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * pn(p, 4096.0); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  vec3 n = vec3(p, sqrt(max(0.0, 1.0 - r * r)));
  vec2 q = p * (1.0 + 0.22 * r * r) * 2.1 + 31.0;
  float m = smoothstep(0.38, 0.66, fb(q + fb(q * 1.7) * 0.9));
  float crater = 0.0;
  for (int i = 0; i < 9; i++) {
    vec2 c = vec2(hash(vec2(float(i), 3.1)), hash(vec2(float(i), 8.7))) * 1.5 - 0.75;
    float R = 0.05 + 0.08 * hash(vec2(float(i), 1.3));
    float d = length(p - c) / R;
    crater += smoothstep(0.2, 0.0, abs(d - 1.0)) * 0.1 - smoothstep(1.0, 0.2, d) * 0.05;
  }
  float v = mix(0.94, 0.63, m) + crater + (fb(q * 5.0) - 0.5) * 0.2;
  v *= 0.66 + 0.34 * n.z;
  gl_FragColor = vec4(vec3(0.62, 0.79, 0.94) * v, smoothstep(1.0, 0.975, r));
}`;

const skyVert = /* glsl */ `
uniform mat4 uCam;
uniform vec2 uTan;
varying vec3 vDir;
varying vec2 vUv;
void main() {
  vUv = uv;
  vDir = mat3(uCam) * vec3(position.xy * uTan, -1.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const skyFrag = /* glsl */ `
varying vec3 vDir;
varying vec2 vUv;
uniform mat4 uCam;
uniform float uTime, uPan, uFlow, uMoonPan, uLift, uMoon, uBlack, uDim, uWater, uSpace, uFlash, uPeriod, uMax, uShoreH, uShoreLow;
uniform vec4 uRipples[8];
/* 小鹿蹄子点水：很小的一圈 */
uniform vec4 uHoofs[10];
/* 光泼到水面后荡开的一圈：半径、亮度；第三个数是光快落下来时先映在水上的暖光 */
uniform vec3 uRing;
uniform sampler2D uMount, uShore, uAurora, uMoonMap, uMirror;
uniform vec3 uSkyTop, uSkyLow, uFwLight;
${noise}
float n2(vec2 p) { return pn(p, 4096.0); }

vec3 sky(float az, float s, float smear) {
  vec3 c = mix(uSkyLow, uSkyTop, smoothstep(0.0, 0.55, s));
  c += texture2D(uAurora, vec2(az / 3.2 + 0.5, clamp(s, 0.0, 0.99))).rgb;
  vec2 m = (vec2(az, s) - vec2(0.36 - uMoonPan * 0.12, 0.265 + 0.02 * uMoonPan)) / 0.058;
  float md = length(m);
  if (uMoon > 0.0) {
    c += vec3(0.10, 0.20, 0.30) * uMoon * (exp(-md * 0.85) * 1.1 + exp(-md * 0.28) * 0.28);
    if (md < 1.0) { vec4 t = texture2D(uMoonMap, m * 0.5 + 0.5); c = mix(c, t.rgb, t.a * uMoon); }
  }
  vec2 u = vec2((az + uPan) / uPeriod, s / uMax);
  vec4 mt = texture2D(uMount, vec2(u.x, clamp(u.y, 0.002, 0.995)));
  mt.a *= step(u.y, 0.99);
  c = mix(c, mt.rgb + uFwLight * mt.rgb * 0.9, mt.a);
  float sy = (s - uShoreLow) / (uShoreH - uShoreLow);
  if (sy < 1.0) {
    if (smear > 0.0) {
      vec4 t = vec4(0.0);
      for (int i = 0; i < 5; i++) t += texture2D(uShore, vec2(u.x, clamp(sy - smear * float(i), 0.0, 0.99)));
      t *= 0.2;
      c = c * (1.0 - t.a) + t.rgb * 1.5;
    } else { vec4 t = texture2D(uShore, vec2(u.x, max(sy, 0.0))); c = c * (1.0 - t.a) + t.rgb; }
  }
  return c;
}

/* 偶尔划过的细流星 */
float streak(vec2 p, float seed) {
  float t = uTime * 0.16 + seed * 7.7, id = floor(t), f = fract(t);
  if (f > 0.16) return 0.0;
  f /= 0.16;
  vec2 a = vec2(hash(vec2(id, seed)) * 1.1 - 0.75, 0.28 + 0.24 * hash(vec2(seed, id + 4.0)));
  vec2 d = normalize(vec2(1.0, -0.6));
  vec2 q = p - a - d * f * 0.28;
  float along = dot(q, d), across = abs(dot(q, vec2(-d.y, d.x)));
  return smoothstep(0.0016, 0.0, across) * smoothstep(-0.11, 0.0, along) * step(along, 0.0) * sin(3.14 * f);
}

void main() {
  vec3 d = normalize(vDir);
  float flat_ = length(d.xz);
  float az = atan(d.x, -d.z);
  float s = d.y / flat_ + uLift;
  vec3 c;
  if (s >= 0.0) {
    c = sky(az, s, 0.0);
    c += vec3(0.6, 0.75, 1.0) * (streak(vec2(az, s), 1.3) + streak(vec2(az, s), 2.9));
  } else {
    float down = max(1e-4, -s);
    float dist = (uCam[3].y - uWater) / down;
    vec2 w = vec2(uCam[3].x + dist * sin(az) + uFlow * 14.0, dist * cos(az));
    float far = 1.0 / (1.0 + dist * 0.035);
    /* 波纹：横向拉得很长，远处收平 */
    float a = n2(vec2(w.x * 0.35 + uTime * 0.12, w.y * 2.6 - uTime * 0.55));
    float b = n2(vec2(w.x * 1.1 - uTime * 0.2, w.y * 6.5 + uTime * 0.8));
    float big = n2(vec2(w.x * 0.06, w.y * 0.3 - uTime * 0.06));
    float ny = ((a - 0.5) * 1.0 + (b - 0.5) * 0.7 * far);
    float nx = (n2(vec2(w.x * 0.9, w.y * 3.0 + uTime * 0.4)) - 0.5);
    /* 物理同心水波纹：礼物盒落水、姜饼人踩步、小鹿起飞真实扭曲湖面倒影 */
    vec2 wp = vec2(uCam[3].x + dist * sin(az), uCam[3].z - dist * cos(az));
    for (int i = 0; i < 8; i++) {
      vec4 rp = uRipples[i];
      if (rp.w <= 0.001) continue;
      vec2 dv = wp - rp.xy;
      float rDist = length(dv) + 0.001;
      float front = rp.z * 3.2;
      float rd = (rDist - front) / 1.1;
      float env = exp(-rd * rd) * rp.w * exp(-rp.z * 0.75);
      float wave = cos((rDist - front) * 9.0) * env * 0.9;
      nx += (dv.x / rDist) * wave;
      ny += (dv.y / rDist) * wave;
    }
    /* 蹄子点一下，漾开很细的两三圈，把倒影轻轻推弯，圈沿上反一点天光 */
    float crest = 0.0;
    for (int i = 0; i < 10; i++) {
      vec4 h = uHoofs[i];
      if (h.w <= 0.001) continue;
      vec2 dv = wp - h.xy;
      float r = length(dv) + 0.001, front = 0.08 + h.z * 1.25;
      if (r > front + 0.35) continue;
      float env = smoothstep(front + 0.3, front, r) * exp(-(front - min(r, front)) * 3.2) * h.w;
      float wave = cos((r - front) * 21.0) * env;
      nx += dv.x / r * wave * 0.8;
      ny += dv.y / r * wave * 0.8;
      crest += max(0.0, wave) * env;
    }
    float rs = down * (1.0 + ny * 0.5) + abs(ny) * 0.028;
    vec3 r = sky(az + nx * 0.012, rs, 0.1);
    float fres = mix(0.34, 0.8, pow(1.0 - clamp(down * 1.7, 0.0, 1.0), 3.0));
    c = r * fres * vec3(0.40, 0.49, 0.62) * (0.7 + 0.5 * big);
    c += vec3(0.002, 0.006, 0.016);
    c += vec3(0.02, 0.05, 0.09) * smoothstep(0.62, 0.95, a) * far * 0.5;
    vec2 muv = vUv + vec2(nx * 0.010, ny * 0.030) * (0.35 + 4.0 * down);
    /* 倒影随距离增加纵向粗糙模糊（近岸锐利、远处柔化） */
    float blur = clamp(dist * 0.0012, 0.001, 0.016);
    vec3 m = (texture2D(uMirror, muv).rgb * 0.5 + texture2D(uMirror, muv + vec2(0.0, blur)).rgb * 0.25 + texture2D(uMirror, muv - vec2(0.0, blur)).rgb * 0.25);
    float lines = 0.45 + 0.95 * smoothstep(0.3, 0.72, b * 0.45 + a * 0.6);
    c += m * 0.62 * lines;
    c += uFwLight * 0.02 * fres;
    c += vec3(0.20, 0.33, 0.44) * min(crest, 1.2) * (0.45 + 0.7 * lines);
    if (uRing.y > 0.001) {
      float rg = length(wp) - uRing.x;
      /* 前沿利落、身后拖一点柔光，里面是空的；后面再跟一圈淡的 */
      float rim = exp(-rg * rg * (rg > 0.0 ? 30.0 : 5.0)) + 0.4 * exp(-(rg + 1.7) * (rg + 1.7) * 9.0);
      c += mix(vec3(0.08, 0.50, 0.36), vec3(0.80, 0.86, 0.62), rim * rim * 0.45) * rim * uRing.y * (0.35 + 0.8 * lines);
    }
    c += vec3(0.62, 0.46, 0.27) * exp(-dot(wp, wp) * 0.085) * uRing.z * (0.3 + 0.8 * lines);
    /* 岸线上一道淡淡的雾光 */
    c += vec3(0.02, 0.045, 0.075) * exp(-down * 90.0);
  }
  /* 星河：星云与深空 */
  if (uSpace > 0.0) {
    vec2 q = vec2(az, s - uLift) * 3.0;
    q += 0.5 * vec2(n2(q * 1.7 + 2.0), n2(q * 1.7 + 12.0));
    float f1 = n2(q * 1.3 + 9.0) * 0.5 + n2(q * 2.7 + 3.0) * 0.28 + n2(q * 5.9) * 0.15 + n2(q * 13.0) * 0.07;
    float f2 = n2(q * 1.1 + 21.0 + f1) * 0.6 + n2(q * 3.1 + 5.0) * 0.3 + n2(q * 7.0) * 0.1;
    float band = exp(-pow((q.y * 0.9 + q.x * 0.35 + (f2 - 0.5) * 0.8), 2.0) * 1.4);
    /* 深空接近纯黑，只有很淡的灰蓝色星际尘埃，不抢星河 */
    vec3 sp = vec3(0.0012, 0.0016, 0.003) + vec3(0.018, 0.02, 0.03) * pow(f1, 2.4) * band * 0.7 + vec3(0.006, 0.012, 0.02) * pow(f2, 3.4) * 0.4;
    sp += vec3(0.03, 0.016, 0.02) * pow(max(0.0, f1 - 0.45), 2.0) * band * 1.2;
    c = mix(c, sp, uSpace);
  }
  c *= (1.0 - uDim * 0.72) * (1.0 - uBlack);
  c += (hash(vUv * 917.0 + fract(uTime)) - 0.5) * 0.0025 * (1.0 - uBlack);
  gl_FragColor = vec4(max(c, 0.0), 1.0);
  #include <colorspace_fragment>
}`;

/** 湖岸：一排松林剪影、几簇亮着灯的小屋和一座教堂 */
function paintShore(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  let seed = 20241224;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ground = h * 0.955;
  const u = h / 128; // 基准单位
  // 横跨接缝的东西画两遍
  const wrap = (x: number, r: number, draw: (x: number) => void) => {
    draw(x);
    if (x < r) draw(x + w);
    if (x > w - r) draw(x - w);
  };
  const pine = (x: number, y: number, s: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x, y - s);
    for (let i = 1; i <= 5; i++) {
      const yy = y - s + (s * i) / 5;
      g.lineTo(x + s * 0.055 * i, yy);
      if (i < 5) g.lineTo(x + s * 0.03 * i, yy - s * 0.02);
    }
    for (let i = 5; i >= 1; i--) {
      const yy = y - s + (s * i) / 5;
      if (i < 5) g.lineTo(x - s * 0.03 * i, yy - s * 0.02);
      g.lineTo(x - s * 0.055 * i, yy);
    }
    g.fill();
  };
  for (const [n, hh, col] of [[0.5, 58, '#071a2c'], [0.6, 44, '#05131f'], [0.7, 30, '#030c15']] as const) {
    const count = Math.round((w / u) * n * 0.55);
    for (let i = 0; i < count; i++) {
      const x = rnd() * w;
      const roll = 0.62 + 0.38 * Math.sin((x / w) * Math.PI * 2 * 5 + hh);
      const s = hh * u * roll * (0.6 + rnd() * 0.55);
      wrap(x, s, (xx) => pine(xx, ground, s, col));
    }
  }
  g.fillStyle = '#030b14';
  g.fillRect(0, ground - 5 * u, w, 5 * u);
  const glow = (x: number, y: number, r: number, a: number, col = '255,176,88') => {
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, `rgba(${col},${a})`);
    q.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = q;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const house = (x: number, y: number, s: number) => {
    g.fillStyle = '#1b1715';
    g.fillRect(x - s, y - s * 0.9, s * 2, s * 0.9);
    g.fillStyle = '#8fa9c6';
    g.beginPath();
    g.moveTo(x - s * 1.25, y - s * 0.82);
    g.lineTo(x - s * 0.5, y - s * 1.6);
    g.lineTo(x + s * 0.55, y - s * 1.6);
    g.lineTo(x + s * 1.25, y - s * 0.82);
    g.fill();
    glow(x, y - s * 0.4, s * 2.6, 0.34);
    g.fillStyle = '#ffd08a';
    for (let k = -1; k <= 1; k++) if (rnd() < 0.85) g.fillRect(x + k * s * 0.58 - s * 0.17, y - s * 0.6, s * 0.34, s * 0.36);
  };
  for (const [cx, n, spread] of [[0.075, 10, 0.034], [0.21, 24, 0.05], [0.335, 7, 0.03], [0.6, 12, 0.045], [0.72, 26, 0.055], [0.86, 9, 0.04]] as const) {
    for (let i = 0; i < n; i++) {
      const x = (cx + (rnd() + rnd() - 1) * spread) * w;
      const row = rnd();
      wrap(x, 40 * u, (xx) => house(xx, ground - 1 * u - row * 11 * u, (3 + rnd() * 2.2) * u * (1 - row * 0.3)));
    }
    glow(cx * w, ground - 6 * u, spread * w * 1.1, 0.17);
    for (let i = 0; i < n * 2; i++) {
      g.fillStyle = rnd() < 0.8 ? '#ffc36b' : '#fff0cf';
      const s = (0.55 + rnd() * 0.75) * u;
      g.fillRect((cx + (rnd() + rnd() - 1) * spread * 1.2) * w, ground - rnd() * 9 * u, s, s);
    }
  }
  for (const fx of [0.206, 0.726]) {
    const x = fx * w;
    const y = ground - 2 * u;
    glow(x, y - 12 * u, 26 * u, 0.55);
    g.fillStyle = '#5a4330';
    g.fillRect(x - 3 * u, y - 22 * u, 6 * u, 22 * u);
    g.fillStyle = '#ffcf8a';
    g.fillRect(x - 1.5 * u, y - 19 * u, 3 * u, 4 * u);
    g.fillRect(x - 1.5 * u, y - 11 * u, 3 * u, 6 * u);
    g.fillStyle = '#b9cbe0';
    g.beginPath();
    g.moveTo(x - 4 * u, y - 22 * u);
    g.lineTo(x, y - 42 * u);
    g.lineTo(x + 4 * u, y - 22 * u);
    g.fill();
    house(x + 8 * u, y, 5.5 * u);
  }
  return c;
}

export class Backdrop {
  readonly mesh: THREE.Mesh;
  readonly u;
  private auroraRT: THREE.WebGLRenderTarget;
  private aurora: THREE.ShaderMaterial;
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private cam = new THREE.OrthographicCamera();
  /** 雪山和月亮只在开始时画一次；显卡中断恢复后贴图是空的，要再画一遍 */
  readonly bake: (r: THREE.WebGLRenderer) => void;

  constructor(r: THREE.WebGLRenderer, big: boolean, mirror: THREE.Texture) {
    const W = big ? 4096 : 2048;
    const mk = (w: number, h: number, type: THREE.TextureDataType, mip = false) =>
      new THREE.WebGLRenderTarget(w, h, {
        type,
        depthBuffer: false,
        wrapS: THREE.RepeatWrapping,
        generateMipmaps: mip,
        minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    const paint = (r: THREE.WebGLRenderer, frag: string, uniforms: Record<string, THREE.IUniform>, rt: THREE.WebGLRenderTarget) => {
      const m = new THREE.ShaderMaterial({ uniforms, vertexShader: quadVert, fragmentShader: frag, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
      this.draw(r, m, rt);
      m.dispose();
    };
    const mount = mk(W, W * 0.1875, THREE.HalfFloatType, true);
    const moon = mk(512, 512, THREE.HalfFloatType, true);
    this.bake = (r) => {
      const height = mk(big ? 2048 : 1024, big ? 1024 : 512, THREE.HalfFloatType);
      paint(r, heightFrag, {}, height);
      paint(r, mountainFrag, { uHeight: { value: height.texture }, uPeriod: { value: PERIOD }, uMax: { value: MAX_SLOPE } }, mount);
      height.dispose();
      paint(r, moonFrag, {}, moon);
    };
    this.bake(r);

    const shore = new THREE.CanvasTexture(paintShore(W, big ? 180 : 90));
    shore.wrapS = THREE.RepeatWrapping;
    shore.colorSpace = THREE.SRGBColorSpace;
    shore.premultiplyAlpha = true;

    this.auroraRT = new THREE.WebGLRenderTarget(big ? 640 : 384, big ? 256 : 160, { type: THREE.HalfFloatType, depthBuffer: false });
    this.aurora = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPan: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() } },
      vertexShader: quadVert,
      fragmentShader: auroraFrag,
      depthTest: false,
      depthWrite: false,
    });

    this.u = {
      uTime: { value: 0 }, uPan: { value: 0 }, uFlow: { value: 0 }, uMoonPan: { value: 0 }, uLift: { value: 0 }, uMoon: { value: 1 }, uBlack: { value: 1 }, uDim: { value: 0 }, uFlash: { value: 0 },
      uSpace: { value: 0 }, uWater: { value: WATER_Y }, uPeriod: { value: PERIOD }, uMax: { value: MAX_SLOPE }, uShoreH: { value: SHORE_H }, uShoreLow: { value: SHORE_LOW },
      uRing: { value: new THREE.Vector3(0, 0, 0) },
      uRipples: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
      uHoofs: { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, 0, 0)) },
      uCam: { value: new THREE.Matrix4() }, uTan: { value: new THREE.Vector2() },
      uMount: { value: mount.texture }, uShore: { value: shore }, uAurora: { value: this.auroraRT.texture }, uMoonMap: { value: moon.texture }, uMirror: { value: mirror },
      uSkyTop: { value: new THREE.Color() }, uSkyLow: { value: new THREE.Color() }, uFwLight: { value: new THREE.Color(0, 0, 0) },
    };
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: skyVert, fragmentShader: skyFrag, depthTest: false, depthWrite: false }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  private draw(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, rt: THREE.WebGLRenderTarget) {
    this.quad.material = m;
    this.quad.frustumCulled = false;
    r.setRenderTarget(rt);
    r.render(this.quad, this.cam);
    r.setRenderTarget(null);
  }

  /** 极光只有 640 宽，每帧重算也很便宜；看不见时跳过 */
  render(r: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, aA: THREE.Color, aB: THREE.Color) {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    this.u.uTan.value.set(t * camera.aspect, t);
    this.u.uCam.value.copy(camera.matrixWorld);
    if (this.u.uBlack.value > 0.99) return;
    const a = this.aurora.uniforms;
    a.uTime!.value = this.u.uTime.value;
    a.uPan!.value = this.u.uPan.value;
    (a.uA!.value as THREE.Color).copy(aA);
    (a.uB!.value as THREE.Color).copy(aB);
    this.draw(r, this.aurora, this.auroraRT);
  }
}
