/**
 * 序幕的小动画：八音盒里蹦出的光点、水面涟漪、萤火、盒子炸开的火花、流星；
 * 三个小礼物盒、飞向星星的光球、姜饼人、彩灯串；小鹿在天上连的星座。
 * 每颗粒子的种类和时刻在建的时候就写进属性，画面只由歌的秒数 uReal 决定，所以跳过、重播、截图都对得上。时刻见 cue.ts 的 fx。
 */
import * as THREE from 'three';
import { GINGER_R, heartMerge, sky, type Cue } from './cue.ts';
import { boxPoint, STAR_Y, WATER_Y } from './particles.ts';

const KIND = { ripple: 0, note: 1, fly: 2, burst: 4, shoot: 5, gift: 6, orb: 7, garland: 9, star: 10, ginger: 13 } as const;

/** 姜饼人的姿势（四肢各转多少：左手、右手、左脚、右脚）和颜色；坐雪橇时也用 */
export const gingerGlsl = /* glsl */ `
vec2 gingerPose(int part, vec2 p, vec4 turn) {
  if (part < 2) return p;
  vec2 piv; float A;
  if (part == 2) { piv = vec2(-0.17, 0.72); A = PI + 0.35 + turn.x; }
  else if (part == 3) { piv = vec2(0.17, 0.72); A = -0.35 + turn.y; }
  else if (part == 4) { piv = vec2(-0.1, 0.38); A = -PI / 2.0 - 0.25 + turn.z; }
  else { piv = vec2(0.1, 0.38); A = -PI / 2.0 + 0.25 + turn.w; }
  vec2 d = vec2(cos(A), sin(A));
  return piv + d * p.x + vec2(-d.y, d.x) * p.y;
}
/* 比大盒子的金线更红、更亮，身子填实，才看得出是块饼干 */
void gingerLook(int role, out vec3 col, out float bright, out float size) {
  if (role == 0) { col = vec3(1.0, 0.4, 0.1); bright = 2.3; size = 1.25; }
  else if (role == 1) { col = vec3(0.85, 0.3, 0.07); bright = 1.0; size = 1.5; }
  else if (role == 2) { col = vec3(1.0, 0.97, 0.92); bright = 2.4; size = 1.15; }
  else if (role == 3) { col = vec3(1.0, 0.16, 0.16); bright = 2.8; size = 1.8; }
  else if (role == 4) { col = vec3(0.3, 1.0, 0.42); bright = 2.8; size = 1.8; }
  else { col = vec3(1.0); bright = 3.0; size = 1.6; }
}
`;

const vert = /* glsl */ `
#define PI 3.14159265
uniform float uTime, uSize, uReal, uBoxY, uWater, uReflect, uDim, uOrbit, uBurst, uStarY, uFlare, uFade, uHeartAt, uHasRibbons, uGingerR;
uniform vec2 uGifts[3], uMerge;
uniform vec3 uHeartC;
uniform vec4 uHeartTo;
attribute vec4 aFx;   /* 种类、时刻、参数、参数 */
attribute vec4 aP;    /* 光点的停留处，或流星的起点和方向 */
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;

float inOut(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float outCubic(float t) { t = 1.0 - clamp(t, 0.0, 1.0); return 1.0 - t * t * t; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

${gingerGlsl}
float outBack(float t) { t = clamp(t, 0.0, 1.0) - 1.0; return 1.0 + t * t * (2.7 * t + 1.7); }

/* B：第三个盒子里的彩灯串，从盒子绕着大盒子螺旋上到星星 */
vec3 garland(float u) {
  vec2 g = uGifts[2];
  float a = atan(g.y, g.x) + u * 2.5 * 2.0 * PI;
  float r = mix(length(g), 0.35, pow(u, 0.8));
  return vec3(cos(a) * r, mix(uWater + 0.75, uStarY - 0.25, u), sin(a) * r);
}

/* 和 cue.ts 的 gingerLap 一样：在前面慢慢跑，绕到盒子后面时一溜烟 */
float lap(float u) { return u - 0.55 / (2.0 * PI) * (sin(2.0 * PI * (u - 0.2)) + sin(2.0 * PI * 0.2)); }

float faceYaw(vec3 c) { vec3 d = cameraPosition - c; return atan(d.x, d.z); }
/* 局部坐标（+z 朝前）转到朝着 yaw 的方向 */
vec3 yawv(vec3 p, float a) { p.xz = rot(a) * p.xz; return p; }

void main() {
  float kind = aFx.x;
  float t = uReal - aFx.y;
  vec3 pos = vec3(0.0);
  vec3 col = vec3(1.0, 0.78, 0.45);
  float bright = 0.0, size = 1.0, glint = 0.0;
  float tw = 0.5 + 0.5 * sin(uTime * (3.0 + aRand.y * 5.0) + aRand.x * 40.0);
  vec3 top = vec3(0.0, uWater + 2.12 + uBoxY, 0.0);
  float mid = uWater + 1.3 + uBoxY;
  bool view = false;

  if (kind < 0.5) {
    /* 涟漪：两圈，外圈先走 */
    float age = t / 2.6;
    if (age > 0.0 && age < 1.0 && uReflect < 0.5) {
      float lag = aRand.x < 0.4 ? 0.62 : 1.0;
      float r = aFx.z * (0.6 + 2.8 * outCubic(age)) * lag + 0.04 * (aRand.y - 0.5);
      float a = aFx.w * 2.0 * PI;
      pos = vec3(aP.x + sin(a) * r, uWater + 0.03, aP.y + cos(a) * r);
      bright = 0.42 * pow(1.0 - age, 1.6) * smoothstep(0.0, 0.06, age) * (aFx.z > 1.0 ? 1.3 : 1.0);
      col = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.8, 0.5), aRand.z);
      size = 1.1 + 0.7 * aRand.w;
    }
  } else if (kind < 1.5) {
    /* 八音盒的光点：蹦出来、停在半空绕着转、最后聚成星 */
    if (t > 0.0) {
      float ang = aP.x + max(0.0, uReal - uOrbit) * 0.35;
      vec3 hover = vec3(sin(ang) * aP.y, aP.z + 0.12 * sin(uTime * 1.3 + aP.w), cos(ang) * aP.y);
      float rise = outCubic(t / 1.1);
      vec3 p = mix(top, hover, rise) + vec3(0.0, sin(PI * rise) * 0.7, 0.0);
      /* 光点一直绕着，盒子炸开时散掉 */
      float away = max(0.0, uReal - uBurst);
      p += normalize(p - vec3(0.0, mid, 0.0) + 0.001) * away * (3.0 + aRand.w);
      float alive = 1.0 - smoothstep(0.0, 1.2, away);
      float role = aFx.z;
      if (role < 0.5) {
        pos = p; size = 4.6; glint = 1.0; bright = (1.1 + 0.4 * tw) * alive; col = vec3(1.0, 0.86, 0.6);
      } else if (role < 1.5) {
        vec3 o = (aRand.xyz - 0.5) * 0.5;
        o.xz = rot(uTime * (1.0 + aRand.w)) * o.xz;
        pos = p + o * (0.6 + 0.4 * sin(uTime * 2.0 + aRand.w * 9.0));
        size = 0.9 + 0.7 * aRand.w;
        bright = 0.7 * tw * alive * smoothstep(0.0, 0.3, t);
        col = mix(vec3(1.0, 0.7, 0.35), vec3(1.0, 0.92, 0.8), aRand.z);
      } else {
        float k = t / 0.9;
        if (k < 1.0) {
          vec3 d = normalize(aRand.xyz - 0.5 + vec3(0.0, 0.7, 0.0));
          pos = top + d * 1.6 * outCubic(k) * (0.5 + aRand.w) - vec3(0.0, k * k * 0.6, 0.0);
          size = 1.0 + 0.8 * aRand.w;
          bright = 1.1 * pow(1.0 - k, 1.6);
          col = vec3(1.0, 0.8, 0.5);
        }
      }
    }
  } else if (kind < 2.5) {
    /* 萤火：从水面升起绕着盒子飘，盒子炸开时散掉 */
    float on = smoothstep(0.0, 2.0, uReal - uOrbit - aRand.w * 1.5);
    float away = max(0.0, uReal - uBurst);
    float r = 1.5 + 2.4 * aRand.x + away * (2.0 + 3.0 * aRand.w);
    float a = aRand.z * 2.0 * PI + uTime * (0.1 + 0.15 * aRand.y) * (aRand.x < 0.5 ? 1.0 : -0.7);
    float y = uWater + 0.15 + 3.4 * pow(aRand.y, 1.4) + 0.15 * sin(uTime * (0.6 + aRand.w) + aRand.x * 30.0);
    y = mix(uWater + 0.05, y, on) + away * 1.2 * aRand.z;
    pos = vec3(sin(a) * r, y, cos(a) * r);
    bright = 0.95 * on * (0.25 + 0.75 * tw * tw) * (1.0 - smoothstep(0.0, 1.6, away)) * step(0.0, uReal - uOrbit);
    size = 1.3 + 1.0 * aRand.w;
    col = mix(vec3(1.0, 0.75, 0.35), vec3(0.85, 1.0, 0.7), step(0.8, aRand.z));
  } else if (kind < 4.5) {
    /* 盒子炸开的火花 */
    float k = t / 2.0;
    if (k > 0.0 && k < 1.0) {
      vec3 d = normalize(aRand.xyz - 0.5 + vec3(0.0, 0.35, 0.0));
      float v = 2.0 + 4.5 * aRand.w * aRand.w;
      pos = vec3(0.0, mid, 0.0) + d * v * (1.0 - exp(-t * 2.5)) / 2.5 * 2.2 - vec3(0.0, t * t * 0.5, 0.0);
      bright = 0.85 * pow(1.0 - k, 1.5) * (0.6 + 0.4 * tw);
      size = 0.8 + 0.8 * aRand.z;
      glint = step(0.94, aRand.z);
      col = mix(vec3(1.0, 0.72, 0.35), vec3(1.0, 0.95, 0.85), aRand.y);
    }
  } else if (kind < 5.5) {
    /* 流星：按屏幕位置放在镜头前远处，镜头怎么动都在天上 */
    float s = t / 1.1;
    if (s > 0.0 && s < 1.0 && uReflect < 0.5) {
      view = true;
      float k = aFx.z;
      vec2 d = aP.zw;
      vec2 hp = aP.xy + d * 0.9 * outCubic(s);
      vec2 p = hp - d * k * 0.55 * min(1.0, s * 2.5) + vec2(-d.y, d.x) * (aRand.x - 0.5) * 0.014 * k;
      p.y -= k * k * 0.025 * aRand.y;
      float fade = 1.0 - smoothstep(0.65, 1.0, s);
      pos = vec3(p.x * 30.0 / projectionMatrix[0][0], p.y * 30.0 / projectionMatrix[1][1], -30.0);
      bool head = k < 0.01;
      bright = fade * (head ? 1.3 : pow(1.0 - k, 1.8) * (0.5 + 0.5 * tw));
      size = head ? 8.0 : 2.2 + 2.0 * (1.0 - k);
      glint = head ? 1.0 : 0.0;
      col = mix(vec3(1.0, 0.95, 0.85), vec3(0.75, 0.85, 1.0), k);
    }
  } else if (kind < 6.5) {
    /* B：水面冒出来的小礼物盒：弹上来、转着，打开时盖子飞走，盒身化成光点飘散 */
    float rise = t;
    int gi = int(aFx.z + 0.5);
    float open = uReal - aFx.w;
    if (rise > 0.0 && open < 3.2) {
      vec2 c = uGifts[gi];
      vec3 p = aP.xyz;
      p.xz = rot(uTime * 0.45 + float(gi) * 2.0) * p.xz;
      float lid = aP.w;
      float fade = 1.0;
      if (open > 0.0) {
        if (lid > 0.5) {
          float k = open / 1.3;
          p.xy = rot(open * 2.6) * (p.xy - vec2(0.0, 1.1)) + vec2(0.0, 1.1);
          p += vec3((aRand.x - 0.5) * k * 1.5, 2.2 * outCubic(k), (aRand.y - 0.5) * k * 1.5);
          fade = 1.0 - smoothstep(0.4, 1.0, k);
        } else {
          float k = clamp((open - 0.5 - aRand.x * 1.2) / 1.3, 0.0, 1.0);
          p += vec3((aRand.y - 0.5) * 1.2, 1.6 + aRand.z, (aRand.w - 0.5) * 1.2) * outCubic(k);
          fade = 1.0 - k;
        }
      }
      pos = vec3(c.x, uWater + mix(-1.1, 0.02, outBack(rise / 0.9)), c.y) + p;
      vec3 hueA = gi == 0 ? vec3(1.0, 0.72, 0.35) : gi == 1 ? vec3(0.95, 0.6, 1.0) : vec3(0.55, 0.9, 1.0);
      vec3 hueB = gi == 0 ? vec3(1.0, 0.3, 0.22) : gi == 1 ? vec3(1.0, 0.75, 0.85) : vec3(0.75, 1.0, 0.8);
      col = mix(hueA, hueB, step(0.62, aRand.z));
      float flashO = open > 0.0 ? exp(-open * 4.0) * 2.0 : 0.0;
      bright = (1.0 + 0.6 * tw + flashO) * fade * smoothstep(-0.15, 0.1, pos.y - uWater);
      size = 1.0 + 0.6 * aRand.w;
      glint = step(0.96, aRand.z);
    }
  } else if (kind < 7.5) {
    /* B：第一个盒子里飞出的光球，划一道弧飞到树顶的位置，变成那颗孤星 */
    vec2 c = uGifts[0];
    vec3 a = vec3(c.x, uWater + 1.3, c.y);
    vec3 b = vec3(0.0, uStarY, 0.0);
    float T = 2.0;
    float role = aFx.z;
    if (role < 1.5) {
      float k = (t - role * aRand.x * 0.25) / T;
      if (k > 0.0 && k < 1.0) {
        float e = inOut(k);
        pos = mix(a, b, e) + vec3(0.0, sin(PI * e) * 1.6, sin(PI * e) * 1.2);
        if (role < 0.5) { size = 8.0; glint = 1.0; bright = 1.8; col = vec3(1.0, 0.93, 0.78); }
        else {
          pos += (aRand.yzw - 0.5) * 0.5 * aRand.x;
          size = 1.1 + 0.9 * aRand.w; bright = 1.4 * (1.0 - aRand.x) * (0.5 + tw); col = vec3(1.0, 0.8, 0.5);
        }
      }
    } else {
      float k = (t - T) / 1.4;
      if (k > 0.0 && k < 1.0) {
        vec3 d = normalize(aRand.xyz - 0.5);
        pos = b + d * 1.4 * outCubic(k) * (0.4 + aRand.w);
        bright = 1.1 * pow(1.0 - k, 1.5); size = 1.0 + 0.6 * aRand.w; col = vec3(1.0, 0.86, 0.6);
      }
    }
  } else if (kind < 9.5) {
    /* B：彩灯串：一颗颗亮起来往上绕，大盒子炸开时一起甩出去 */
    float h = inOut(t / 3.4);
    float u = aFx.z;
    if (t > 0.0 && u <= h) {
      vec3 p = garland(u);
      float away = max(0.0, uReal - uBurst);
      p += normalize(vec3(p.x, 0.25, p.z) + 0.001) * away * (2.6 + 2.0 * aRand.w);
      float fade = 1.0 - smoothstep(0.0, 1.4, away);
      float fresh = exp(-(h - u) * 30.0);
      if (aFx.w < 0.5) {
        int ci = int(mod(aP.x, 5.0));
        vec3 bulb = ci == 0 ? vec3(1.0, 0.2, 0.18) : ci == 1 ? vec3(0.3, 1.0, 0.45) : ci == 2 ? vec3(1.0, 0.78, 0.3) : ci == 3 ? vec3(0.35, 0.6, 1.0) : vec3(1.0, 0.45, 0.8);
        pos = p;
        col = bulb;
        bright = (1.7 + 0.7 * sin(uTime * 3.0 + aP.x * 1.7) + fresh * 2.5) * fade;
        size = 3.0;
        glint = step(0.5, fract(aP.x * 0.5));
      } else {
        pos = p + (aRand.xyz - 0.5) * 0.05;
        col = vec3(1.0, 0.78, 0.45);
        bright = (0.55 + 0.9 * fresh) * fade * (0.6 + 0.6 * tw);
        size = 0.8 + 0.4 * aRand.w;
      }
    }
  } else if (kind < 10.5) {
    /* 星座：小鹿经过时星星“叮”一下亮起、迸出几点火花；连线跟着小鹿一点点画出来；
       一个图案画完（落在和弦上）整个图案亮一下；愿望那句满天星座一起亮，碎成雪前淡掉 */
    float role = aFx.z;
    float done = uReal - aFx.w;
    float glow = done > 0.0 ? exp(-done * 2.2) : 0.0;
    float wish = uReal - uFlare;
    float wf = wish > 0.0 ? exp(-wish * 0.9) : 0.0;
    float fade = 1.0 - smoothstep(0.0, 1.0, uReal - uFade);
    vec3 starCol = mix(vec3(1.0, 0.86, 0.6), vec3(0.78, 0.88, 1.0), aRand.x);
    /* 爱心是玫瑰色、亮一点；画心的时候别的图案退暗，愿望那句再一起亮 */
    float isHeart = aP.w;
    starCol = mix(starCol, mix(vec3(1.0, 0.5, 0.66), vec3(1.0, 0.75, 0.8), aRand.x), isHeart);
    float back = (1.0 - isHeart) * smoothstep(0.0, 1.2, uReal - uHeartAt) * (1.0 - wf);
    fade *= (1.0 - 0.55 * back) * (1.0 + 0.35 * isHeart);
    /* 碰鼻尖时大爱心缩小，落到小鹿头顶那颗上 */
    float mg = isHeart * inOut((uReal - uMerge.x) / (uMerge.y - uMerge.x));
    fade *= 1.0 - isHeart * smoothstep(uMerge.y - 0.15, uMerge.y + 0.45, uReal);
    if (t > 0.0) {
      pos = mix(aP.xyz, uHeartTo.xyz + (aP.xyz - uHeartC) * uHeartTo.w, mg);
      if (role < 0.5) {
        float pop = exp(-t * 3.5);
        col = mix(starCol, vec3(1.0), pop * 0.6);
        bright = (1.4 + 0.5 * tw + 4.0 * pop + 1.6 * glow + 2.4 * wf) * fade;
        size = (4.2 + 5.0 * pop + 1.5 * glow + 2.5 * wf) * (1.0 - 0.6 * mg);
        glint = 1.0;
      } else if (role < 1.5) {
        /* 启用丝带管时压低散点边密度，仅保留少量星尘围绕丝带 */
        float keep = mix(1.0, step(0.68, aRand.w), uHasRibbons);
        float fresh = exp(-t * 2.5);
        pos += (aRand.xyz - 0.5) * mix(0.03, 0.14, uHasRibbons) * (1.0 - 0.6 * mg);
        col = mix(mix(vec3(0.62, 0.78, 1.0), vec3(1.0, 0.55, 0.72), isHeart), vec3(1.0, 0.85, 0.6), fresh);
        bright = (0.4 + 0.8 * fresh + 0.5 * glow + 0.6 * wf) * fade * (0.8 + 0.35 * tw) * keep;
        size = 1.0 + 0.35 * aRand.w;
      } else if (t < 1.6) {
        vec3 d = normalize(aRand.xyz - 0.5 + 0.001);
        pos += d * (1.0 - exp(-t * 3.0)) * (0.5 + 0.5 * aRand.w);
        pos.y -= t * t * 0.15;
        col = starCol;
        bright = exp(-t * 2.4) * 1.3 * fade;
        size = 1.2;
      }
    }
  } else if (kind < 13.5) {
    /* 姜饼人：从第二个盒子里蹦出来，绕着大盒子跑一圈，跳上盒顶张开手“当当！”，盒子炸开时被弹飞、碎成金粉 */
    if (t > 0.0 && t < 10.0) {
      vec2 g = uGifts[1];
      int part = int(aFx.z + 0.5);
      int role = int(aFx.w + 0.5);
      float th0 = atan(g.y, g.x);
      float R = uGingerR;
      vec3 ring0 = vec3(cos(th0) * R, uWater, sin(th0) * R);
      vec3 topP = vec3(0.0, uWater + 2.12 + uBoxY, 0.35);
      float runE = lap(clamp((t - 0.6) / 4.8, 0.0, 1.0));
      vec3 feet;
      float running = 0.0;
      if (t < 0.6) {
        float k = t / 0.6;
        feet = mix(vec3(g.x, uWater + 1.0, g.y), ring0, k) + vec3(0.0, sin(PI * k) * 0.8, 0.0);
      } else if (t < 5.4) {
        float th = th0 - 2.0 * PI * runE;
        feet = vec3(cos(th) * R, uWater, sin(th) * R);
        running = 1.0;
      } else if (t < 6.1) {
        float k = (t - 5.4) / 0.7;
        feet = mix(ring0, topP, k) + vec3(0.0, sin(PI * k) * 1.4, 0.0);
      } else feet = topP;
      if (role == 9) {
        float tb = 0.6 + aP.x * 4.8;
        float age = t - tb;
        float th = th0 - 2.0 * PI * lap(aP.x);
        if (age > 0.0 && age < 1.6) {
          pos = vec3(cos(th) * R, uWater + 0.03, sin(th) * R) + vec3(aP.y - 0.5, 0.0, aP.z - 0.5) * 0.25 + vec3(0.0, age * 0.25, 0.0);
          col = vec3(1.0, 0.75, 0.4);
          bright = 1.4 * pow(1.0 - age / 1.6, 1.5) * (0.5 + tw);
          size = 0.9 + 0.5 * aRand.w;
        }
      } else {
        float ph = t * 13.0;
        float tada = smoothstep(6.2, 6.5, t);
        float wv = smoothstep(6.9, 7.1, t) * sin((t - 6.9) * 10.0);
        float sw = 0.6 * sin(ph) * running;
        vec2 q = gingerPose(part, aP.xy, vec4(sw - tada * 1.05, -sw + tada * (1.05 + 0.35 * wv), sw - 0.15 * tada, -sw + 0.15 * tada));
        float crouch = smoothstep(5.15, 5.34, t) * (1.0 - smoothstep(5.34, 5.45, t));
        float land = t - 6.1;
        float sq = (land > 0.0 ? 0.25 * exp(-land * 6.0) * cos(land * 16.0) : 0.0) + crouch * 0.24;
        q.y *= 1.0 - sq;
        q.x *= 1.0 + 0.45 * sq;
        q.y += 0.06 * abs(cos(ph)) * running + 0.08 * sin(PI * clamp((t - 6.2) / 0.35, 0.0, 1.0));
        q = rot(0.1 * sin(ph) * running) * q;
        float H = 1.7;
        vec3 o = vec3(q * H, aP.z * 0.04);
        float yaw = faceYaw(feet + vec3(0.0, 0.6, 0.0));
        pos = feet + yawv(o, yaw);
        gingerLook(role, col, bright, size);
        bright *= 0.8 + 0.3 * tw;
        size *= 0.9 + 0.4 * aRand.w;
        float boom = max(0.0, uReal - uBurst);
        if (uReal > uBurst) {
          float k = clamp(boom / 1.8, 0.0, 1.0);
          pos += vec3((aRand.x - 0.5) * 3.0, 2.2 + 2.0 * aRand.y, (aRand.z - 0.5) * 3.0) * outCubic(k) - vec3(0.0, 1.2 * k * k, 0.0);
          col = mix(col, vec3(1.0, 0.8, 0.45), k);
          bright *= 1.0 - k;
        }
      }
    }
  }

  if (uReflect > 0.5) pos.y = 2.0 * uWater - pos.y;
  vec4 mv = view ? vec4(pos, 1.0) : viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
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

export type Add = (kind: number, at: number, a: number, b: number, p?: [number, number, number, number]) => void;
/**
 * 第二个盒子里的姜饼人：头、身子、两手两脚的轮廓和里面，糖霜、扣子、眼睛，加上跑过水面留下的金色脚印。
 * aFx.z 是身体哪一块，aFx.w 是颜色；动作全在着色器里按时间算，at 是盒子打开的时刻
 */
export function ginger(at: number, add: Add, rnd: () => number) {
  const K = KIND.ginger;
  type Part = { kind: 'circle' | 'ellipse'; c: [number, number]; rx: number; ry: number } | { kind: 'limb'; piv: [number, number]; A: number; len: number; r: number };
  const parts: Part[] = [
    { kind: 'circle', c: [0, 0.93], rx: 0.2, ry: 0.2 },
    { kind: 'ellipse', c: [0, 0.56], rx: 0.2, ry: 0.25 },
    { kind: 'limb', piv: [-0.17, 0.72], A: Math.PI + 0.35, len: 0.28, r: 0.075 },
    { kind: 'limb', piv: [0.17, 0.72], A: -0.35, len: 0.28, r: 0.075 },
    { kind: 'limb', piv: [-0.1, 0.38], A: -Math.PI / 2 - 0.25, len: 0.3, r: 0.085 },
    { kind: 'limb', piv: [0.1, 0.38], A: -Math.PI / 2 + 0.25, len: 0.3, r: 0.085 },
  ];
  // 肢体的（沿着、横着）换成静止时的平面坐标
  const rest = (p: Part, a: number, b: number): [number, number] => {
    if (p.kind !== 'limb') return [a, b];
    const d = [Math.cos(p.A), Math.sin(p.A)];
    return [p.piv[0] + d[0]! * a - d[1]! * b, p.piv[1] + d[1]! * a + d[0]! * b];
  };
  const inside = (p: Part, x: number, y: number, m: number) => {
    if (p.kind !== 'limb') return ((x - p.c[0]) / (p.rx - m)) ** 2 + ((y - p.c[1]) / (p.ry - m)) ** 2 < 1;
    const d = [Math.cos(p.A), Math.sin(p.A)];
    const qx = x - p.piv[0];
    const qy = y - p.piv[1];
    const a = Math.min(p.len, Math.max(0, qx * d[0]! + qy * d[1]!));
    return Math.hypot(qx - d[0]! * a, qy - d[1]! * a) < p.r - m;
  };
  const covered = (i: number, x: number, y: number) => parts.some((q, j) => j !== i && inside(q, x, y, 0.012));
  parts.forEach((p, i) => {
    const per = p.kind === 'limb' ? 170 : i === 0 ? 260 : 300;
    for (let k = 0; k < per; k++) {
      let a: number;
      let b: number;
      if (p.kind === 'limb') {
        const u = rnd() * (2 * p.len + Math.PI * p.r);
        if (u < 2 * p.len) [a, b] = [u % p.len, u < p.len ? p.r : -p.r];
        else {
          const t = (u - 2 * p.len) / p.r - Math.PI / 2;
          [a, b] = [p.len + Math.cos(t) * p.r, Math.sin(t) * p.r];
        }
      } else {
        const t = rnd() * Math.PI * 2;
        [a, b] = [p.c[0] + Math.cos(t) * p.rx, p.c[1] + Math.sin(t) * p.ry];
      }
      const [x, y] = rest(p, a, b);
      if (!covered(i, x, y)) add(K, at, i, 0, [a, b, rnd() - 0.5, 0]);
    }
    for (let k = 0; k < (p.kind === 'limb' ? 110 : 260); k++) {
      let a: number;
      let b: number;
      if (p.kind === 'limb') [a, b] = [rnd() * p.len, (rnd() * 2 - 1) * p.r * 0.85];
      else {
        const t = rnd() * Math.PI * 2;
        const rr = Math.sqrt(rnd()) * 0.9;
        [a, b] = [p.c[0] + Math.cos(t) * p.rx * rr, p.c[1] + Math.sin(t) * p.ry * rr];
      }
      add(K, at, i, 1, [a, b, rnd() - 0.5, 0]);
    }
    // 手脚末端的一道波浪糖霜
    if (p.kind === 'limb') for (let k = 0; k < 34; k++) {
      const b = (k / 33 - 0.5) * 2 * p.r * 0.9;
      add(K, at, i, 2, [p.len * 0.72 + 0.022 * Math.sin(b * 70), b, 0.5, 0]);
    }
  });
  for (const e of [-1, 1]) for (let k = 0; k < 8; k++) add(K, at, 0, 5, [e * 0.07 + (rnd() - 0.5) * 0.02, 0.97 + (rnd() - 0.5) * 0.02, 0.5, 0]);
  for (let k = 0; k < 30; k++) {
    const t = -2.5 + (k / 29) * 1.86;
    add(K, at, 0, 2, [Math.cos(t) * 0.095, 0.93 + Math.sin(t) * 0.07 + 0.02, 0.5, 0]);
  }
  [0.66, 0.56, 0.46].forEach((y, i) => {
    for (let k = 0; k < 14; k++) {
      const t = rnd() * Math.PI * 2;
      const rr = Math.sqrt(rnd()) * 0.032;
      add(K, at, 1, i === 1 ? 4 : 3, [Math.cos(t) * rr, y + Math.sin(t) * rr, 0.5, 0]);
    }
  });
  for (let k = 0; k < 260; k++) add(K, at, 0, 9, [Math.min(1, (k + rnd()) / 260), rnd(), rnd(), 0]);
}

export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export class Prelude {
  readonly points: THREE.Points;
  private cue: Cue | null = null;
  private own = {
    uReal: { value: -1000 }, uOrbit: { value: 0 }, uBurst: { value: 0 }, uStarY: { value: STAR_Y },
    uGifts: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
    uFlare: { value: 1000 }, uFade: { value: 1000 }, uHeartAt: { value: 1000 }, uHasRibbons: { value: 0 },
    uGingerR: { value: GINGER_R }, uMerge: { value: new THREE.Vector2(1000, 1001) }, uHeartC: { value: new THREE.Vector3() }, uHeartTo: { value: new THREE.Vector4(0, 0, 0, 1) },
  };
  private end = 0;

  constructor(shared: Record<string, THREE.IUniform>, frag: string) {
    this.points = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...this.own }, vertexShader: vert, fragmentShader: frag,
        transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.visible = false;
  }

  /** 按卡点表把每颗粒子的种类和时刻写好；同一张表只建一次 */
  setCue(c: Cue) {
    if (this.cue === c) return;
    this.cue = c;
    const f = c.fx;
    const rnd = seeded(2412);
    const fx: number[] = [];
    const pp: number[] = [];
    const rr: number[] = [];
    const add = (kind: number, at: number, a: number, b: number, p: [number, number, number, number] = [0, 0, 0, 0]) => {
      fx.push(kind, at, a, b);
      pp.push(...p);
      rr.push(rnd(), rnd(), rnd(), rnd());
    };
    for (const [at, size, x = 0, z = 0] of f.ripples) {
      // 点要密到连成一线，不然近看是一串珠子
      const n = Math.round(110 * size + 40) * 4;
      for (let i = 0; i < n; i++) add(KIND.ripple, at, size, i / n, [x, z, 0, 0]);
    }
    f.notes.forEach((at, i) => {
      const hover: [number, number, number, number] = [i * 2.39996 + 0.7, 1.55 + 0.9 * ((i * 0.618) % 1), WATER_Y + 1.2 + 2.6 * ((i * 0.377 + 0.1) % 1), i];
      add(KIND.note, at, 0, 0, hover);
      for (let k = 0; k < 26; k++) add(KIND.note, at, 1, 0, hover);
      for (let k = 0; k < 40; k++) add(KIND.note, at, 2, 0, hover);
    });
    if (f.orbit != null) for (let i = 0; i < 360; i++) add(KIND.fly, 0, 0, 0);
    if (f.burst != null) for (let i = 0; i < 700; i++) add(KIND.burst, f.burst, 0, 0);
    f.shoot.forEach((at, i) => {
      const side = i % 2 ? -1 : 1;
      const sx = side * (0.35 + 0.3 * rnd());
      const sy = 0.5 + 0.35 * rnd();
      const dx = -side;
      const dy = -(0.35 + 0.35 * rnd());
      const l = Math.hypot(dx, dy);
      const p: [number, number, number, number] = [sx, sy, dx / l, dy / l];
      add(KIND.shoot, at, 0, 0, p);
      for (let k = 1; k < 150; k++) add(KIND.shoot, at, Math.pow(k / 150, 0.8), 0, p);
    });
    const ends = [...f.shoot.map((t) => t + 1.2), ...f.ripples.map(([t]) => t + 2.7)];
    if (f.burst != null) ends.push(f.burst + 2.2);
    if (f.gifts) {
      const { pos, rise, open } = f.gifts;
      // 小礼物盒：棱、丝带、蝴蝶结，盖子（顶面和蝴蝶结）单独标出来
      pos.forEach((_, gi) => {
        for (let k = 0; k < 1500; k++) {
          const [x, y, z] = boxPoint(1.3, 1.05);
          add(KIND.gift, rise + gi * 0.25, gi, open[gi]!, [x, y, z, y > 1.01 ? 1 : 0]);
        }
      });
      add(KIND.orb, open[0]!, 0, 0);
      for (let k = 0; k < 320; k++) add(KIND.orb, open[0]!, 1, 0);
      for (let k = 0; k < 220; k++) add(KIND.orb, open[0]!, 2, 0);
      // 第二个盒子里蹦出来的姜饼人
      ginger(open[1]!, add, rnd);
      // 彩灯串：灯泡等距排开，中间是细细的金线
      const bulbs = 84;
      for (let k = 0; k < bulbs; k++) add(KIND.garland, open[2]!, (k + 0.5) / bulbs, 0, [k, 0, 0, 0]);
      for (let k = 0; k < 900; k++) add(KIND.garland, open[2]!, rnd(), 1);
      ends.push(open[1]! + 17, (f.burst ?? 0) + 2);
    }
    const st = sky(c);
    if (st && f.stars) {
      // 星星和火花
      for (const n of st.nodes) {
        add(KIND.star, n.t, 0, n.done, [...n.p, n.heart ? 1 : 0]);
        for (let k = 0; k < 18; k++) add(KIND.star, n.t, 2, n.done, [...n.p, n.heart ? 1 : 0]);
      }
      // 连线：每段按长度撒粒子，各自在小鹿经过那一刻亮
      for (const e of st.edges) {
        const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]);
        const n = Math.max(4, Math.round(len * 60));
        for (let k = 0; k < n; k++) {
          const u = (k + rnd()) / n;
          add(KIND.star, e.ta + (e.tb - e.ta) * u, 1, e.done, [e.a[0] + (e.b[0] - e.a[0]) * u, e.a[1] + (e.b[1] - e.a[1]) * u, e.a[2] + (e.b[2] - e.a[2]) * u, e.heart ? 1 : 0]);
        }
      }
      ends.push(f.stars.fade + 1.2);
    }
    const g = this.points.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fx.length / 4 * 3), 3));
    g.setAttribute('aFx', new THREE.BufferAttribute(new Float32Array(fx), 4));
    g.setAttribute('aP', new THREE.BufferAttribute(new Float32Array(pp), 4));
    g.setAttribute('aRand', new THREE.BufferAttribute(new Float32Array(rr), 4));
    const o = this.own;
    o.uOrbit.value = f.orbit ?? 1000;
    o.uBurst.value = f.burst ?? 1000;
    o.uFlare.value = f.stars?.flare ?? 1000;
    o.uFade.value = f.stars?.fade ?? 1000;
    o.uHeartAt.value = f.stars?.figs.find((q) => q.shape === 'heart')?.at[0] ?? 1000;
    const mg = heartMerge(c);
    if (mg) {
      o.uMerge.value.set(mg.from, mg.to);
      o.uHeartC.value.set(...mg.at);
      o.uHeartTo.value.set(...mg.into, mg.k);
    }
    (f.gifts?.pos ?? []).forEach(([x, z], i) => o.uGifts.value[i]!.set(x, z));
    this.end = Math.max(...ends);
  }

  /** song：歌放到第几秒；不在序幕里就传 null */
  update(song: number | null, hasRibbons = false) {
    const on = song != null && this.cue != null && song < this.end;
    this.points.visible = on;
    this.own.uReal.value = on ? song : -1000;
    this.own.uHasRibbons.value = hasRibbons ? 1 : 0;
  }
}
