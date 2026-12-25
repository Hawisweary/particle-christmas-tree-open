/**
 * 摄像头画面处理（WebGL2 单 Pass）：
 * - 掩膜时域 EMA 平滑 + Joint Bilateral 边缘精修
 * - 无溢色 16-tap 金角圆盘分层虚化（bgMode = 1）
 * - 环境光溢色 Light Wrap 与色温匹配（bgMode = 2）+ 视差偏移
 * - 高低频磨皮（Frequency Separation）+ 暗光救场
 * - 32³ sampler3D 胶片 LUT（Portra / Cinestill + Halation / Fuji / HP5）+ 强度/颗粒/暗角滑杆
 * - 极光 / 光斑 / 暖光 GPU Shader 叠加（零额外 WebGL 上下文，消除每帧数百次 CanvasGradient）
 */
import type { Mask } from '../input/recognizer.ts';
import { buildLut3D, getCustomLut, LUT_SIZE, type LutName } from './luts.ts';
import type { Filter } from './options.ts';

export type { Mask };

/** 供 WebGL2 实时面部液化使用的归一化 UV 锚点（已映射到当前画格 0..1 空间） */
export interface FaceWarp {
  center: [number, number];
  eyeL: [number, number];
  eyeR: [number, number];
  noseL: [number, number];
  noseR: [number, number];
  jawL: [number, number];
  jawR: [number, number];
  size: number;
}

export interface CamOpts {
  filter: Filter;
  /** 0 原背景，1 虚化，2 换成 bg 图 */
  bgMode: 0 | 1 | 2;
  /** 背景主环境色（RGB 0..1），用于 Light Wrap 和肤色环境融合 */
  bgTint?: [number, number, number];
  /** 背景视差偏移（UV 比例） */
  bgOffset?: [number, number];
  /** 背景图是否每帧更新（如实时粒子圣诞树背景） */
  bgLive?: boolean;
  beauty: boolean;
  beautyAmt?: number;
  skinTone?: number;
  slimFace?: number;
  bigEye?: number;
  slimNose?: number;
  warp?: FaceWarp | null;
  filterAmt?: number;
  grainAmt?: number;
  chromaAmt?: number;
  vignetteAmt?: number;
  toon: boolean;
  /** 发光描边的亮度，0 就是不描 */
  glow: number;
  /** 画面和抠图都要左右翻转（实时的摄像头） */
  mirror: boolean;
  /** 胶片颗粒的种子；成片用固定值，实时的每帧变 */
  seed: number;
  /** 对比原图：跳过美颜、背景、卡通、滤镜、颗粒和 FX */
  raw?: boolean;
  /** 内置 GPU 特效叠加（极光/光斑/暖光） */
  fxTime?: number;
  fxAurora?: boolean;
  fxBokeh?: boolean;
  fxGlow?: boolean;
  fxFgBokeh?: boolean;
  auroraA?: [number, number, number];
  auroraB?: [number, number, number];
  accent?: [number, number, number];
}

const VERT = `#version 300 es
in vec2 p;
out vec2 vUv;
void main() {
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 o;
uniform sampler2D uCam;
uniform sampler2D uMask;
uniform sampler2D uBg;
uniform sampler3D uLut;
uniform vec2 uUv0;
uniform vec2 uUvS;
uniform vec2 uBgOff;
uniform vec3 uBgTint;
uniform float uMirror;
uniform float uIA;
uniform int uBgMode;
uniform float uHasMask;
uniform float uBeauty;
uniform float uBeautyAmt;
uniform float uSkinTone;
uniform float uSlimFace;
uniform float uBigEye;
uniform float uSlimNose;
uniform float uWarpOn;
uniform vec2 uFaceC;
uniform vec2 uEyeL;
uniform vec2 uEyeR;
uniform vec2 uNoseL;
uniform vec2 uNoseR;
uniform vec2 uJawL;
uniform vec2 uJawR;
uniform float uFaceS;
uniform float uLutSize;
uniform float uChromaAmt;
uniform float uToon;
uniform float uGlow;
uniform int uFilter;
uniform float uFilterAmt;
uniform float uGrainAmt;
uniform float uVignetteAmt;
uniform float uSeed;
uniform float uFxTime;
uniform float uFxAurora;
uniform float uFxBokeh;
uniform float uFxGlow;
uniform float uFxFgBokeh;
uniform vec3 uAuroraA;
uniform vec3 uAuroraB;
uniform vec3 uAccent;

const vec3 LUM = vec3(0.299, 0.587, 0.114);

vec2 src(vec2 uv) {
  vec2 s = uUv0 + uv * uUvS;
  if (uMirror > 0.5) s.x = 1.0 - s.x;
  return s;
}
vec2 off(vec2 d, float r) { return vec2(d.x * uIA, d.y) * r; }

// 保边模糊：用于高低频分离磨皮的低频层与卡通平涂
vec3 bilateral(vec2 s, vec3 c0, float R, float sharp) {
  vec3 acc = c0;
  float sum = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236 + 0.26;
    vec2 d = vec2(cos(a), sin(a));
    for (int j = 1; j <= 2; j++) {
      vec3 c = textureLod(uCam, clamp(s + off(d, R * float(j) * 0.5), 0.0, 1.0), 0.6).rgb;
      vec3 e = c - c0;
      float w = exp(-dot(e, e) * sharp);
      acc += c * w;
      sum += w;
    }
  }
  return acc / sum;
}

// 宽容度肤色检测（适配不同肤色与室内暖黄灯光）
float skin(vec3 c) {
  float y = dot(c, LUM);
  float cb = -0.1687 * c.r - 0.3313 * c.g + 0.5 * c.b + 0.5;
  float cr = 0.5 * c.r - 0.4187 * c.g - 0.0813 * c.b + 0.5;
  float dc = (cb - 0.41) / 0.13;
  float dr = (cr - 0.59) / 0.12;
  float ellipse = 1.0 - smoothstep(0.65, 1.35, dc * dc + dr * dr);
  return ellipse * smoothstep(0.06, 0.22, y);
}

vec3 curve(vec3 v, vec3 lift, vec3 gain) {
  v = clamp(v, 0.0, 1.0);
  vec3 s = v * v * (3.0 - 2.0 * v);
  return (lift + (1.0 - lift) * (v * 0.62 + s * 0.38)) * gain;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

float rawMask(vec2 s, float lod) {
  return uHasMask > 0.5 ? textureLod(uMask, clamp(s, 0.0, 1.0), lod).r : 1.0;
}

// Joint Bilateral 掩膜精修：让抠图边缘吸附到原图真实亮度轮廓（稳住发丝与肩膀）
float refinedAlpha(vec2 s, vec3 c0) {
  if (uHasMask < 0.5) return 1.0;
  float l0 = dot(c0, LUM);
  float acc = rawMask(s, 0.0);
  float sum = 1.0;
  float r = 0.0045 * uUvS.y;
  for (int i = 0; i < 8; i++) {
    float ang = float(i) * 0.7854;
    vec2 sp = clamp(s + off(vec2(cos(ang), sin(ang)), r), 0.0, 1.0);
    float lc = dot(textureLod(uCam, sp, 0.0).rgb, LUM);
    float dl = lc - l0;
    float w = exp(-dl * dl * 85.0);
    acc += rawMask(sp, 0.0) * w;
    sum += w;
  }
  return smoothstep(0.32, 0.72, acc / sum);
}

// 无溢色分层圆盘虚化（16-tap Golden-Angle Bokeh，排除前景人像像素）
vec3 maskedBokeh(vec2 s) {
  vec3 acc = vec3(0.0);
  float sum = 0.0;
  float R = 0.042 * uUvS.y;
  for (int i = 0; i < 16; i++) {
    float fi = float(i) + 0.5;
    float rad = sqrt(fi / 16.0) * R;
    float ang = fi * 2.39996;
    vec2 sp = clamp(s + off(vec2(cos(ang), sin(ang)), rad), 0.0, 1.0);
    float bgW = uHasMask > 0.5 ? (1.0 - smoothstep(0.28, 0.72, rawMask(sp, 0.5))) : 1.0;
    float w = 0.06 + bgW * 0.94;
    acc += textureLod(uCam, sp, 2.2).rgb * w;
    sum += w;
  }
  return acc / max(0.001, sum) * 0.94;
}

vec3 background(vec2 s, float lod) {
  if (uBgMode == 2) {
    vec2 buv = clamp((vUv - 0.5) * 0.95 + 0.5 + uBgOff, 0.0, 1.0);
    return textureLod(uBg, buv, lod).rgb;
  }
  return maskedBokeh(s);
}

// GPU 极光帘幕叠加（零 CanvasGradient 分配）
vec3 fxAurora(vec2 uv, float t) {
  vec3 col = vec3(0.0);
  float y = uv.y;
  for (int b = 0; b < 3; b++) {
    float fb = float(b);
    float drift = t * (0.09 + fb * 0.03);
    float base = 0.34 + 0.08 * fb + 0.1 * sin(uv.x * 5.0 + fb * 2.1 + drift) + 0.04 * sin(uv.x * 13.0 - drift * 1.6);
    float d = base - y;
    float ray = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uv.x * 42.0 + fb * 3.7 + 2.8 * sin(uv.x * 16.0 + drift) + t * 0.45), 1.4);
    float env = smoothstep(-0.04, 0.05, d) * exp(-max(d, 0.0) * (5.2 - ray * 1.5)) * sin(uv.x * 3.14159);
    col += mix(uAuroraA, uAuroraB, clamp(d * 2.8, 0.0, 1.0)) * env * ray * (0.36 - 0.07 * fb);
  }
  return col;
}

// GPU 光斑叠加
vec3 fxBokeh(vec2 uv, float t) {
  vec3 col = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float side = h21(vec2(fi, 1.3));
    vec2 center = side < 0.5
      ? vec2(h21(vec2(fi, 2.7)), pow(h21(vec2(fi, 4.1)), 1.3) * 0.22)
      : vec2(side < 0.75 ? h21(vec2(fi, 5.9)) * 0.2 : 1.0 - h21(vec2(fi, 5.9)) * 0.2, h21(vec2(fi, 7.3)));
    center += vec2(sin(t * 0.25 + fi * 1.7) * 0.02, cos(t * 0.2 + fi * 2.3) * 0.015);
    float r = 0.022 + h21(vec2(fi, 9.1)) * 0.048;
    vec2 dv = vec2((uv.x - center.x) / max(0.3, uIA), uv.y - center.y);
    float d = length(dv) / r;
    float disc = smoothstep(1.0, 0.85, d) * (0.35 + 0.65 * smoothstep(0.65, 0.92, d));
    vec3 tint = mod(fi, 3.0) < 1.0 ? uAccent : mod(fi, 3.0) < 2.0 ? vec3(1.0, 0.7, 0.35) : vec3(1.0, 0.94, 0.8);
    col += tint * disc * (0.12 + 0.14 * h21(vec2(fi, 11.7))) * (0.78 + 0.22 * sin(t * 0.7 + fi));
  }
  return col;
}

// 轻量连续 UV 面部液化：瘦脸（向面心内收）、大眼（瞳孔径向柔和放大）、小鼻（鼻翼内聚）
vec2 pinchWarp(vec2 uv, vec2 from, vec2 to, float radius, float amt) {
  vec2 d = (uv - from) * vec2(1.0, uIA);
  float dist = length(d);
  if (dist >= radius || amt <= 0.0001) return vec2(0.0);
  float w = 1.0 - dist / radius;
  w = w * w * (3.0 - 2.0 * w);
  return (from - to) * (w * amt);
}

vec2 zoomWarp(vec2 uv, vec2 c, float radius, float amt) {
  vec2 d = (uv - c) * vec2(1.0, uIA);
  float dist = length(d);
  if (dist >= radius || amt <= 0.0001) return vec2(0.0);
  float k = 1.0 - dist / radius;
  float s = k * k * amt;
  return (uv - c) * (-s);
}

vec2 warpUv(vec2 uv) {
  if (uWarpOn < 0.5 || uFaceS < 0.04) return uv;
  vec2 o = vec2(0.0);
  if (uSlimFace > 0.001) {
    float jr = uFaceS * 0.42;
    o += pinchWarp(uv, uJawL, uFaceC, jr, uSlimFace * 0.22);
    o += pinchWarp(uv, uJawR, uFaceC, jr, uSlimFace * 0.22);
  }
  if (uBigEye > 0.001) {
    float er = uFaceS * 0.2;
    o += zoomWarp(uv, uEyeL, er, uBigEye * 0.34);
    o += zoomWarp(uv, uEyeR, er, uBigEye * 0.34);
  }
  if (uSlimNose > 0.001) {
    float nr = uFaceS * 0.16;
    o += pinchWarp(uv, uNoseL, uFaceC, nr, uSlimNose * 0.26);
    o += pinchWarp(uv, uNoseR, uFaceC, nr, uSlimNose * 0.26);
  }
  return clamp(uv + o, 0.0, 1.0);
}

void main() {
  vec2 wUv = warpUv(vUv);
  vec2 s = src(wUv);
  vec3 c;
  if (uChromaAmt > 0.001) {
    vec2 dir = (wUv - 0.5) * (uChromaAmt * 0.009);
    float rr = textureLod(uCam, clamp(src(wUv + dir), 0.0, 1.0), 0.0).r;
    float gg = textureLod(uCam, s, 0.0).g;
    float bb = textureLod(uCam, clamp(src(wUv - dir), 0.0, 1.0), 0.0).b;
    c = vec3(rr, gg, bb);
  } else {
    c = textureLod(uCam, s, 0.0).rgb;
  }
  float a = refinedAlpha(s, c);

  // 圣诞暗光救场：对偏暗室内画面轻微抬升阴影
  if (uBeauty > 0.5) {
    float avgL = dot(textureLod(uCam, vec2(0.5), 6.0).rgb, LUM);
    float rescue = smoothstep(0.42, 0.16, avgL) * uBeautyAmt * 0.45 * a;
    c = mix(c, pow(max(c, vec3(0.0001)), vec3(0.8)), rescue);
    // 高低频分离磨皮：保留皮肤纹理、眉毛和眼睛清晰度
    vec3 low = bilateral(s, c, 0.0075 * uUvS.y, 48.0);
    vec3 high = c - low;
    float sm = skin(c) * a * uBeautyAmt;
    vec3 sep = low + high * (1.0 - 0.82 * sm);
    c = mix(c, sep, sm);
    // 轻柔通透提亮，微带红润
    c = mix(c, 1.0 - pow(1.0 - clamp(c, 0.0, 1.0), vec3(1.0 + 0.2 * uBeautyAmt)), 0.75 * a * uBeautyAmt);
    c *= mix(vec3(1.0), vec3(1.0 + 0.024 * uBeautyAmt, 1.0, 1.0 + 0.008 * uBeautyAmt), a);
  }
  // 肤色冷暖细调（-1 偏冷白奶油，+1 偏暖蜜桃）
  if (abs(uSkinTone) > 0.01) {
    float sk = skin(c) * a;
    vec3 coolShift = vec3(0.95, 0.99, 1.06);
    vec3 warmShift = vec3(1.07, 1.01, 0.93);
    vec3 tint = uSkinTone > 0.0 ? mix(vec3(1.0), warmShift, uSkinTone) : mix(vec3(1.0), coolShift, -uSkinTone);
    c = mix(c, c * tint, sk * 0.75);
  }
  if (uToon > 0.5) {
    vec3 sm = bilateral(s, c, 0.009 * uUvS.y, 26.0);
    float L = dot(sm, LUM);
    float f = L * 5.0;
    float q = (floor(f) + smoothstep(0.3, 0.7, fract(f))) / 5.0;
    c = sm * (q + 0.04) / max(L, 0.03);
    c = mix(vec3(dot(c, LUM)), c, 1.35);
    float r = 0.0022 * uUvS.y;
    float tl = dot(textureLod(uCam, s + off(vec2(-1, -1), r), 1.2).rgb, LUM);
    float t0 = dot(textureLod(uCam, s + off(vec2(0, -1), r), 1.2).rgb, LUM);
    float tr = dot(textureLod(uCam, s + off(vec2(1, -1), r), 1.2).rgb, LUM);
    float ml = dot(textureLod(uCam, s + off(vec2(-1, 0), r), 1.2).rgb, LUM);
    float mr = dot(textureLod(uCam, s + off(vec2(1, 0), r), 1.2).rgb, LUM);
    float bl = dot(textureLod(uCam, s + off(vec2(-1, 1), r), 1.2).rgb, LUM);
    float b0 = dot(textureLod(uCam, s + off(vec2(0, 1), r), 1.2).rgb, LUM);
    float br = dot(textureLod(uCam, s + off(vec2(1, 1), r), 1.2).rgb, LUM);
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (bl + 2.0 * b0 + br) - (tl + 2.0 * t0 + tr);
    float line = smoothstep(0.16, 0.38, length(vec2(gx, gy)));
    c *= 1.0 - line * 0.82;
  }
  if (uBgMode > 0) {
    vec3 bg = background(s, 0.0);
    if (uBgMode == 2 && uHasMask > 0.5) {
      // 环境色温融合 + 边缘光溢色（Light Wrap）消除贴纸感
      float midW = 1.0 - abs(dot(c, LUM) * 2.0 - 1.0);
      c = mix(c, c * (0.86 + 0.28 * uBgTint), 0.14 * midW * a);
      float wide = textureLod(uMask, s, 2.8).r;
      float wrap = clamp((1.0 - wide) * 1.9, 0.0, 1.0) * a * 0.34;
      vec3 wrapCol = mix(uBgTint, bg, 0.55);
      c = 1.0 - (1.0 - c) * (1.0 - wrapCol * wrap);
    }
    c = mix(bg, c, a);
  }
  if (uGlow > 0.0 && uHasMask > 0.5) {
    float wide = textureLod(uMask, s, 3.5).r;
    float near = textureLod(uMask, s, 2.0).r;
    float halo = (clamp(wide * 1.8, 0.0, 1.0) * 0.55 + clamp(near * 1.6, 0.0, 1.0) * 0.6) * (1.0 - a);
    c = 1.0 - (1.0 - c) * (1.0 - vec3(1.0, 0.78, 0.42) * clamp(halo * uGlow, 0.0, 0.95));
  }

  // 色彩滤镜与 3D LUT（支持强度混合 uFilterAmt）
  vec3 graded = c;
  float y = dot(c, vec3(0.3, 0.59, 0.11));
  if (uFilter == 1) {
    graded = curve(c * 0.9 + y * 0.1, vec3(0.05, 0.035, 0.07), vec3(1.07, 1.0, 0.84));
  } else if (uFilter == 2) {
    graded = curve(vec3(c.r * 0.92 + y * 0.08, c.g * 0.92 + y * 0.08, c.b * 0.88 + y * 0.12), vec3(0.02, 0.03, 0.06), vec3(0.95, 1.0, 1.07));
  } else if (uFilter == 3) {
    graded = curve(c, vec3(0.07, 0.06, 0.09), vec3(1.05, 1.0, 1.02));
    vec3 cb = textureLod(uCam, s, 4.5).rgb;
    if (uBgMode > 0) cb = mix(background(s, 4.0), cb, uHasMask > 0.5 ? smoothstep(0.35, 0.75, rawMask(s, 4.0)) : 1.0);
    vec3 bloom = curve(cb, vec3(0.07, 0.06, 0.09), vec3(1.05, 1.0, 1.02));
    graded = 1.0 - (1.0 - graded) * (1.0 - bloom * 0.42);
  } else if (uFilter == 4) {
    float m = dot(c, vec3(0.34, 0.56, 0.1));
    graded = vec3(curve(vec3(m), vec3(0.02), vec3(1.04)).r);
  } else if (uFilter >= 5) {
    float N = max(2.0, uLutSize);
    vec3 lutUv = clamp(c, 0.0, 1.0) * ((N - 1.0) / N) + (0.5 / N);
    graded = texture(uLut, lutUv).rgb;
    if (uFilter == 6) {
      // Cinestill 800T 经典高光红晕（Halation）
      vec3 cb = textureLod(uCam, s, 4.0).rgb;
      float hot = smoothstep(0.68, 0.98, dot(cb, LUM));
      graded = 1.0 - (1.0 - graded) * (1.0 - vec3(1.0, 0.22, 0.14) * hot * 0.45);
    }
  }
  c = mix(c, graded, uFilter == 0 ? 0.0 : uFilterAmt);

  // GPU FX 叠加（极光 / 光斑 / 暖光漏光）
  if (uFxAurora > 0.5) {
    vec3 au = fxAurora(vUv, uFxTime);
    c = 1.0 - (1.0 - c) * (1.0 - au);
  }
  if (uFxBokeh > 0.5) {
    vec3 bk = fxBokeh(vUv, uFxTime);
    c = 1.0 - (1.0 - c) * (1.0 - bk);
  }
  if (uFxGlow > 0.5) {
    float b0 = 0.85 + 0.15 * sin(uFxTime * 0.8);
    float b2 = 0.85 + 0.15 * sin(uFxTime * 0.8 + 2.0);
    vec2 g1 = (vUv - vec2(0.98, 0.04)) * vec2(1.0, uIA);
    vec2 g2 = (vUv - vec2(0.02, 0.98)) * vec2(1.0, uIA);
    vec3 leak = vec3(1.0, 0.6, 0.24) * exp(-dot(g1, g1) * 4.5) * 0.42 * b0 + vec3(1.0, 0.31, 0.37) * exp(-dot(g2, g2) * 5.2) * 0.28 * b2;
    c = 1.0 - (1.0 - c) * (1.0 - leak);
  }
  // 前景大光斑彩灯（电影感边缘虚化遮挡）
  if (uFxFgBokeh > 0.5) {
    vec2 p0 = vec2(0.04 + sin(uFxTime * 0.25) * 0.015, 0.14 + cos(uFxTime * 0.2) * 0.015);
    vec2 p1 = vec2(0.95 + cos(uFxTime * 0.22) * 0.015, 0.82 + sin(uFxTime * 0.18) * 0.015);
    vec2 p2 = vec2(0.11 + sin(uFxTime * 0.19 + 1.5) * 0.012, 0.93);
    vec2 d0 = (vUv - p0) * vec2(1.0, uIA);
    vec2 d1 = (vUv - p1) * vec2(1.0, uIA);
    vec2 d2 = (vUv - p2) * vec2(1.0, uIA);
    vec3 fg = vec3(1.0, 0.72, 0.3) * smoothstep(0.24, 0.0, length(d0)) * 0.42
      + vec3(1.0, 0.45, 0.28) * smoothstep(0.28, 0.0, length(d1)) * 0.38
      + vec3(1.0, 0.86, 0.55) * smoothstep(0.19, 0.0, length(d2)) * 0.34;
    c = 1.0 - (1.0 - c) * (1.0 - fg);
  }

  // 胶片颗粒（按亮度加权：暗部/中间调细腻饱满，高光干净）与暗角
  if (uGrainAmt > 0.001) {
    float lum = dot(c, LUM);
    float midMask = 1.0 - smoothstep(0.55, 1.0, lum) * 0.65;
    float n1 = hash(gl_FragCoord.xy) - 0.5;
    float n2 = hash(floor(gl_FragCoord.xy * 0.5) + 17.3) - 0.5;
    c += (n1 * 0.6 + n2 * 0.4) * (uGrainAmt * 0.125) * midMask;
  }
  if (uVignetteAmt > 0.001) {
    float d = length((vUv - 0.5) * vec2(1.0, 0.95));
    c *= 1.0 - smoothstep(0.32, 0.85, d) * uVignetteAmt * 0.65;
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const FILTER_ID: Record<Filter, number> = {
  none: 0, film: 1, cool: 2, dream: 3, mono: 4,
  portra: 5, cinestill: 6, fuji: 7, hp5: 8, custom: 9,
};
const LUT_KEY: Partial<Record<Filter, LutName>> = {
  portra: 'portra', cinestill: 'cinestill', fuji: 'fuji', hp5: 'hp5',
};

type Src = TexImageSource & object;

export class CamFx {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private tex: WebGLTexture[] = [];
  private lutTex!: WebGLTexture;
  private lastLut = '';
  private lastLutSize = LUT_SIZE;
  private last: (object | null)[] = [null, null, null];
  private ema: Float32Array | null = null;
  private emaOut: Uint8Array | null = null;

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    this.setup();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    // 恢复后着色器和贴图都没了，要整个重建
    canvas.addEventListener('webglcontextrestored', () => {
      this.last = [null, null, null];
      this.lastLut = '';
      this.ema = null;
      try {
        this.setup();
      } catch (e) {
        console.warn('摄像头特效没恢复成功：', e);
      }
    });
  }

  private setup() {
    const gl = this.gl;
    const sh = (type: number, code: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const n of [
      'uCam', 'uMask', 'uBg', 'uLut', 'uUv0', 'uUvS', 'uBgOff', 'uBgTint', 'uMirror', 'uIA', 'uBgMode',
      'uHasMask', 'uBeauty', 'uBeautyAmt', 'uSkinTone', 'uSlimFace', 'uBigEye', 'uSlimNose',
      'uWarpOn', 'uFaceC', 'uEyeL', 'uEyeR', 'uNoseL', 'uNoseR', 'uJawL', 'uJawR', 'uFaceS',
      'uToon', 'uGlow', 'uFilter', 'uLutSize', 'uFilterAmt', 'uGrainAmt', 'uChromaAmt',
      'uVignetteAmt', 'uSeed', 'uFxTime', 'uFxAurora', 'uFxBokeh', 'uFxGlow', 'uFxFgBokeh', 'uAuroraA', 'uAuroraB', 'uAccent',
    ]) this.u[n] = gl.getUniformLocation(prog, n);
    this.tex = [0, 1, 2].map((i) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      return t;
    });
    // 3D LUT 纹理单元 3
    this.lutTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

    gl.uniform1i(this.u.uCam!, 0);
    gl.uniform1i(this.u.uMask!, 1);
    gl.uniform1i(this.u.uBg!, 2);
    gl.uniform1i(this.u.uLut!, 3);
  }

  static make(canvas = document.createElement('canvas')): CamFx | null {
    try {
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
      return gl ? new CamFx(canvas, gl) : null;
    } catch (e) {
      console.warn('摄像头特效用不了：', e);
      return null;
    }
  }

  private ensureLut(name: LutName | 'custom') {
    if (name === 'custom') {
      const cust = getCustomLut();
      if (!cust) return;
      const key = `custom:${cust.version}`;
      if (this.lastLut === key) return;
      this.lastLut = key;
      this.lastLutSize = cust.size;
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, cust.size, cust.size, cust.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, cust.data);
      return;
    }
    if (this.lastLut === name) return;
    this.lastLut = name;
    this.lastLutSize = LUT_SIZE;
    const gl = this.gl;
    const data = buildLut3D(name);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, LUT_SIZE, LUT_SIZE, LUT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /** 对实时人像掩膜做自适应时域 EMA 平滑，静止处发丝极稳、挥手迅速跟上 */
  private smoothMask(m: Mask): Mask {
    const n = m.data.length;
    if (!this.ema || this.ema.length !== n || !this.emaOut) {
      this.ema = Float32Array.from(m.data);
      this.emaOut = new Uint8Array(m.data);
      return m;
    }
    const ema = this.ema;
    const out = this.emaOut;
    const src = m.data;
    for (let i = 0; i < n; i++) {
      const cur = src[i]!;
      const prev = ema[i]!;
      const diff = Math.abs(cur - prev) / 255;
      const a = 0.32 + Math.min(0.55, diff * 1.1);
      const v = prev + (cur - prev) * a;
      ema[i] = v;
      out[i] = v;
    }
    return { w: m.w, h: m.h, data: out as Uint8Array<ArrayBuffer> };
  }

  private upload(i: number, img: Src | Mask, live: boolean) {
    const gl = this.gl;
    if (!live && this.last[i] === img) return;
    this.last[i] = live ? null : img;
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, this.tex[i]!);
    if ('data' in img && 'w' in img) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, img.w, img.h, 0, gl.RED, gl.UNSIGNED_BYTE, img.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  render(src: Src, sw: number, sh: number, mask: Mask | null, bg: Src | null, w: number, h: number, o: CamOpts, live = false) {
    const gl = this.gl;
    if (gl.isContextLost()) return false;
    const [W, H] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
    if (this.canvas.width !== W || this.canvas.height !== H) [this.canvas.width, this.canvas.height] = [W, H];
    gl.viewport(0, 0, W, H);
    this.upload(0, src, live);
    if (mask) this.upload(1, live ? this.smoothMask(mask) : mask, live);
    else if (live) this.ema = null;
    const raw = !!o.raw;
    const lutName = !raw ? (o.filter === 'custom' ? 'custom' : LUT_KEY[o.filter]) : undefined;
    if (lutName) this.ensureLut(lutName);
    if (!raw && bg && o.bgMode === 2) this.upload(2, bg, !!o.bgLive);
    const k = Math.max(W / sw, H / sh);
    const [cw, ch] = [W / k / sw, H / k / sh];
    const u = this.u;
    gl.uniform2f(u.uUv0!, (1 - cw) / 2, (1 - ch) / 2);
    gl.uniform2f(u.uUvS!, cw, ch);
    gl.uniform2f(u.uBgOff!, o.bgOffset?.[0] ?? 0, o.bgOffset?.[1] ?? 0);
    gl.uniform3f(u.uBgTint!, o.bgTint?.[0] ?? 1, o.bgTint?.[1] ?? 1, o.bgTint?.[2] ?? 1);
    gl.uniform1f(u.uMirror!, o.mirror ? 1 : 0);
    gl.uniform1f(u.uIA!, sh / sw);
    gl.uniform1i(u.uBgMode!, !raw && mask ? (o.bgMode === 2 && !bg ? 0 : o.bgMode) : 0);
    gl.uniform1f(u.uHasMask!, mask ? 1 : 0);
    gl.uniform1f(u.uBeauty!, !raw && o.beauty ? 1 : 0);
    const wp = !raw && o.warp ? o.warp : null;
    gl.uniform1f(u.uBeautyAmt!, o.beautyAmt ?? 0.72);
    gl.uniform1f(u.uSkinTone!, raw ? 0 : (o.skinTone ?? 0));
    gl.uniform1f(u.uSlimFace!, wp ? (o.slimFace ?? 0) : 0);
    gl.uniform1f(u.uBigEye!, wp ? (o.bigEye ?? 0) : 0);
    gl.uniform1f(u.uSlimNose!, wp ? (o.slimNose ?? 0) : 0);
    gl.uniform1f(u.uWarpOn!, wp ? 1 : 0);
    gl.uniform2f(u.uFaceC!, wp?.center[0] ?? 0.5, wp?.center[1] ?? 0.5);
    gl.uniform2f(u.uEyeL!, wp?.eyeL[0] ?? 0.4, wp?.eyeL[1] ?? 0.45);
    gl.uniform2f(u.uEyeR!, wp?.eyeR[0] ?? 0.6, wp?.eyeR[1] ?? 0.45);
    gl.uniform2f(u.uNoseL!, wp?.noseL[0] ?? 0.47, wp?.noseL[1] ?? 0.55);
    gl.uniform2f(u.uNoseR!, wp?.noseR[0] ?? 0.53, wp?.noseR[1] ?? 0.55);
    gl.uniform2f(u.uJawL!, wp?.jawL[0] ?? 0.35, wp?.jawL[1] ?? 0.65);
    gl.uniform2f(u.uJawR!, wp?.jawR[0] ?? 0.65, wp?.jawR[1] ?? 0.65);
    gl.uniform1f(u.uFaceS!, wp?.size ?? 0);
    gl.uniform1f(u.uLutSize!, this.lastLutSize);
    gl.uniform1f(u.uChromaAmt!, raw ? 0 : (o.chromaAmt ?? 0));
    gl.uniform1f(u.uToon!, !raw && o.toon ? 1 : 0);
    gl.uniform1f(u.uGlow!, !raw && mask ? o.glow : 0);
    gl.uniform1i(u.uFilter!, raw ? 0 : FILTER_ID[o.filter]);
    gl.uniform1f(u.uFilterAmt!, o.filterAmt ?? 0.85);
    gl.uniform1f(u.uGrainAmt!, raw ? 0 : (o.grainAmt ?? 0));
    gl.uniform1f(u.uVignetteAmt!, raw ? 0 : (o.vignetteAmt ?? 0));
    gl.uniform1f(u.uSeed!, o.seed);
    gl.uniform1f(u.uFxTime!, o.fxTime ?? 0);
    gl.uniform1f(u.uFxAurora!, !raw && o.fxAurora ? 1 : 0);
    gl.uniform1f(u.uFxBokeh!, !raw && o.fxBokeh ? 1 : 0);
    gl.uniform1f(u.uFxGlow!, !raw && o.fxGlow ? 1 : 0);
    gl.uniform1f(u.uFxFgBokeh!, !raw && o.fxFgBokeh ? 1 : 0);
    gl.uniform3f(u.uAuroraA!, ...(o.auroraA ?? [0.16, 0.92, 0.62]));
    gl.uniform3f(u.uAuroraB!, ...(o.auroraB ?? [0.22, 0.45, 0.95]));
    gl.uniform3f(u.uAccent!, ...(o.accent ?? [1.0, 0.79, 0.48]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
}

/** 摄像头画面是镜像存的，抠图也跟着翻过来 */
export function mirrorMask(m: Mask): Mask {
  const data = new Uint8Array(m.data.length);
  for (let y = 0; y < m.h; y++) {
    const row = y * m.w;
    for (let x = 0; x < m.w; x++) data[row + x] = m.data[row + m.w - 1 - x]!;
  }
  return { w: m.w, h: m.h, data };
}

let shared: CamFx | null | undefined;
/** 合成成片用的那一个（不显示在页面上） */
export const offscreen = () => (shared === undefined ? (shared = CamFx.make()) : shared);
