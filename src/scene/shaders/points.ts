import { BONE_COUNT, TRAIL } from '../deer.ts';
import { galaxyTilt } from '../galaxy.ts';
import { curlGlsl } from './noise.ts';

/**
 * YOU 变树的节拍，单位是秒，从字炸散那一下算起：
 * climb 光核从水面起步；top 到树顶、星星亮；之后 pour 秒里一圈流苏似的光从树顶沿着树身泼到水面，扫过的地方树才亮起来；
 * end 光圈贴着水面荡开、整棵树落稳
 */
export const RISE = { climb: 0.75, late: 1.6, top: 3.59, pour: 3.2, band: 0.2, end: 3.59 + 3.2 * 1.3 } as const;
const n1 = (x: number) => x.toFixed(3);
/** 树形螺旋：s 从 0（水面）到 1（树顶那颗星） */
export const helixGLSL = /* glsl */ `
vec3 helix(float s, float a0) {
  float a = a0 + s * 4.0 * 6.28318;
  float r = 2.5 * pow(max(0.0, 1.0 - s), 0.88) + 0.02;
  return vec3(sin(a) * r, uWater + 0.25 + s * 6.05, cos(a) * r);
}
/* 泼到多深了：0 树顶，1 水面，再往后贴着水面往外荡 */
float pourAt() { return (uRise - ${n1(RISE.top)}) / ${n1(RISE.pour)}; }
/* 裙摆上深度 u 的一点：贴着树身，只在最顶上微微鼓一下；a 是绕树的角度，w 是离树身多远（1 就在枝梢） */
vec3 skirt(float u, float a, float w) {
  float d = clamp(u, 0.0, 1.0);
  float r = (2.3 * pow(d, 0.86) * 1.03 + 0.62 * (1.0 - exp(-d * 20.0)) * exp(-d * 6.0) + 0.05) * w;
  return vec3(sin(a) * r, mix(3.1, uWater + 0.05, d), cos(a) * r);
}`;

export const treeVert = /* glsl */ `
#define PI 3.14159265
#define BONES ${BONE_COUNT}
#define TRAIL ${TRAIL}
uniform float uFar, uTime, uBox, uShatter, uFlake, uRise, uTree, uProgress, uDir, uFrame, uRot, uSpin, uSize, uFlash, uDim, uFrameZ, uWater, uReflect, uDense, uFill, uBeat, uBoxY, uLid, uLidOpen, uOnly, uTrail, uCurl, uNameScale, uAudioBass, uAudioTreble;
uniform vec2 uRect, uRectC;
uniform vec3 uPal[8];
uniform vec3 uDeerPos;
uniform vec4 uHeart;
uniform sampler2D uHerd;
attribute vec3 aFlake, aGalaxy, aBox, aFrame, aMeta, aColor, aExtra;
attribute vec4 aRand, aSkinP, aSkinB;
attribute vec3 aSkinN;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
${galaxyTilt}
${curlGlsl}
${helixGLSL}
float outCubic(float t) { t = 1.0 - t; return 1.0 - t * t * t; }
float inOut(float t) { return t * t * (3.0 - 2.0 * t); }
float stag(float u, float r, float w) { return inOut(clamp(u * (1.0 + w) - r * w, 0.0, 1.0)); }

vec2 onRect(float s, vec2 h) {
  float d = fract(s) * 4.0 * (h.x + h.y);
  if (d < 2.0 * h.x) return vec2(-h.x + d, h.y);
  d -= 2.0 * h.x;
  if (d < 2.0 * h.y) return vec2(h.x, h.y - d);
  d -= 2.0 * h.y;
  if (d < 2.0 * h.x) return vec2(h.x - d, -h.y);
  d -= 2.0 * h.x;
  return vec2(-h.x, -h.y + d);
}

/* 礼物盒、小鹿、光点云、雪花、光涡：树成形之前的形态都在这里 */
vec3 story(out vec3 col, out float bright, out float size, out float glint) {
  vec3 gold = mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.82, 0.52), aRand.y);
  float node = step(0.972, aRand.z);
  col = gold;
  bright = 0.36; size = 0.66 + 0.4 * aRand.w; glint = node;

  /* 小鹿：两只，各占贴图一行。粒子贴在皮上，按两根骨头的矩阵摆到位；鹿角只跟头走，整块不变形 */
  float tw = 0.5 + 0.5 * sin(uTime * (0.8 + aRand.y * 2.4) + aRand.x * 40.0);
  int row = int(aSkinP.w + 0.5);
  vec4 root = texelFetch(uHerd, ivec2(BONES * 3, row), 0);
  vec4 side = texelFetch(uHerd, ivec2(BONES * 3 + 1, row), 0);
  float star = step(9.5, aSkinB.w);
  float tag = aSkinB.w - star * 10.0;
  vec4 q0 = vec4(aSkinP.xyz, 1.0);
  int b0 = int(aSkinB.x + 0.5) * 3, b1 = int(aSkinB.y + 0.5) * 3;
  vec4 r0 = mix(texelFetch(uHerd, ivec2(b0, row), 0), texelFetch(uHerd, ivec2(b1, row), 0), aSkinB.z);
  vec4 r1 = mix(texelFetch(uHerd, ivec2(b0 + 1, row), 0), texelFetch(uHerd, ivec2(b1 + 1, row), 0), aSkinB.z);
  vec4 r2 = mix(texelFetch(uHerd, ivec2(b0 + 2, row), 0), texelFetch(uHerd, ivec2(b1 + 2, row), 0), aSkinB.z);
  vec3 deer = vec3(dot(r0, q0), dot(r1, q0), dot(r2, q0));
  vec3 skinN = normalize(vec3(dot(r0.xyz, aSkinN), dot(r1.xyz, aSkinN), dot(r2.xyz, aSkinN)) + 1e-6);
  float facing = dot(skinN, normalize(cameraPosition - deer));

  /* 皮面闪粉：轮廓亮、正面透，远的那一侧淡；从哪个角度看都一样勾得出身形 */
  float rim = pow(1.0 - abs(facing), 1.6);
  float fine = step(0.86, aRand.z);
  vec3 cream = mix(vec3(1.0, 0.62, 0.27), vec3(1.0, 0.80, 0.50), aRand.y);
  vec3 dcol = mix(cream, vec3(1.0, 0.58, 0.55), row == 1 ? 0.4 : 0.0);
  dcol = mix(dcol, vec3(1.0, 0.88, 0.66), rim * 0.3);
  float dense = pow(uDense, 0.6);
  float deerB = (0.17 + 0.62 * rim) * mix(0.5, 1.0, smoothstep(-0.25, 0.2, facing)) * dense;
  deerB *= 1.0 + fine * 1.6 * tw * tw;
  float dsize = 0.5 + 0.3 * aRand.w + 0.35 * fine;
  float dglint = 0.0;
  if (tag > 0.5 && tag < 1.5) {
    /* 鹿角：亮度不看角度，转到哪边都一样 */
    dcol = mix(dcol, vec3(1.0, 0.86, 0.62), 0.4);
    deerB = 0.34 * dense * (0.75 + 0.5 * tw);
    dsize = 0.55 + 0.25 * aRand.w;
  } else if (tag > 1.5 && tag < 2.5) {
    dcol = mix(dcol, vec3(1.0, 0.72, 0.42), 0.4);
    deerB *= 1.5;
  } else if (tag > 2.5 && tag < 3.5) {
    dcol = vec3(1.0, 0.97, 0.9);
    deerB = 0.8;
  } else if (tag > 3.5 && tag < 4.5) {
    /* 鼻尖一团暖光，跟着和弦亮一下 */
    dcol = vec3(1.0, 0.78, 0.48);
    deerB = 0.42 + 0.7 * uBeat;
  } else if (tag > 4.5 && tag < 6.5) {
    deerB = deerB * 1.15 + 0.06;
  }
  /* 身上二十来颗十字星光 */
  deerB = mix(deerB, 0.7 + 0.5 * tw + 0.8 * uBeat, star);
  dcol = mix(dcol, vec3(1.0, 0.82, 0.56), star);
  dsize = mix(dsize, 1.35, star);
  dglint = star;

  /* 鹿缩小时粒子挤在一起会亮成一团白：按大小压暗、粒子也小一点 */
  float dens = clamp(pow(side.w / 2.0, 1.3), 0.32, 1.0);
  deerB *= dens;
  dsize *= 0.76 + 0.24 * dens;

  /* 一部分粒子是蹄下扬起的金尘，跟着走过的路拖成一道；最后聚成一颗心 */
  float dust = step(aRand.w, 0.17) * (1.0 - uOnly);
  float age = fract(uTime * (0.35 + 0.3 * aRand.y) + aRand.x);
  float hk = age * float(TRAIL - 1);
  int k0 = int(floor(hk));
  vec3 h0 = texelFetch(uHerd, ivec2(BONES * 3 + 2 + k0, row), 0).xyz;
  vec3 h1 = texelFetch(uHerd, ivec2(BONES * 3 + 2 + min(k0 + 1, TRAIL - 1), row), 0).xyz;
  float sc = side.w;
  vec3 trail = mix(h0, h1, fract(hk));
  trail += vec3(0.0, 0.03 * sc + pow(aRand.y, 2.0) * 0.6 * sc * sin(PI * min(1.0, age * 1.25)), 0.0);
  trail += side.xyz * (aRand.z - 0.5) * 0.55 * sc + (vec3(aRand.y, aRand.z, aRand.x) - 0.5) * age * 0.5 * sc;
  float dustB = 0.75 * (1.0 - age) * smoothstep(0.0, 0.1, age) * root.w;
  /* 在水面上跑的时候收淡，让位给蹄下的霜；飞起来再亮 */
  dustB *= mix(uTrail, 1.0, smoothstep(0.3, 1.4, root.y - uWater));
  float ht = aRand.x * 2.0 * PI;
  vec2 hh = vec2(16.0 * pow(sin(ht), 3.0), 13.0 * cos(ht) - 5.0 * cos(2.0 * ht) - 2.0 * cos(3.0 * ht) - cos(4.0 * ht)) / 17.0;
  float hm = stag(uHeart.w, aRand.z, 0.5);
  vec3 heart = uHeart.xyz + vec3(hh * 0.85 * (0.96 + 0.08 * aRand.y) * (1.0 + 0.06 * uBeat), (aRand.y - 0.5) * 0.12);
  trail = mix(trail, heart, hm);
  dustB = mix(dustB, (0.75 + 0.35 * tw) * smoothstep(0.0, 0.3, uHeart.w), hm);
  deer = mix(deer, trail, dust);
  deerB = mix(deerB, dustB, dust);
  dcol = mix(dcol, mix(gold, vec3(1.0, 0.55, 0.62), hm * 0.6), dust);
  dsize = mix(dsize, 0.7 + 0.5 * aRand.w + hm * 0.4, dust);
  dglint *= 1.0 - dust;
  col = dcol;
  bright = deerB;
  size = dsize;
  glint = dglint;

  /* 碎成一团上升的光点 */
  float th = aRand.x * 2.0 * PI, cz = aRand.y * 2.0 - 1.0, sz = sqrt(1.0 - cz * cz);
  vec3 cloud = uDeerPos + vec3(0.2, 2.3, 0.0) * 1.0 + vec3(cos(th) * sz, cz * 0.85, sin(th) * sz) * (0.5 + 2.8 * fract(aRand.z * 35.7));
  cloud.y += uShatter * 0.8 * aRand.w;
  cloud.xz = mix(cloud.xz, cloud.xz + vec2(sin(uTime + th), cos(uTime * 0.8 + th)) * 0.25, uShatter);
  float a = stag(uShatter, aRand.w, 0.5);
  vec3 curlS = uCurl > 0.5 ? curl3(cloud * 0.45 + vec3(0.0, uTime * 0.35, 0.0)) * sin(PI * a) * 1.35 : vec3(0.0);
  vec3 pos = mix(deer, cloud, a) + curlS;
  bright = mix(bright, 0.3 + node * 0.8, a);
  col = mix(col, gold, a);
  size = mix(size, 0.66 + 0.4 * aRand.w, a);
  glint = mix(glint, node, a);

  /* 歌名那句：按扫笔顺序从左到右显现，带笔尖领航光核 */
  float ord = aExtra.z;
  float fl = inOut(clamp(uFlake * 1.44 - ord * 0.44, 0.0, 1.0));
  float nd = (uFlake - ord * 0.72) * 15.0;
  float nib = exp(-nd * nd) * step(0.01, uFlake) * step(uFlake, 0.96);
  vec3 F = aFlake * vec3(uNameScale, uNameScale, 1.0);
  F.xy = rot(0.025 * sin(uTime * 0.5)) * F.xy;
  F.xz = rot(uSpin) * F.xz;
  F = F + vec3(0.0, 1.0 + 0.32 * uNameScale, 0.0);
  pos = mix(pos, F, fl);
  pos.xy += (1.0 - abs(2.0 * fl - 1.0)) * 0.42 * vec2(sin(th * 3.0), cos(th * 2.0));
  /* 金色里夹着玫瑰色，边上的粒子亮一点 */
  vec3 warmN = mix(vec3(1.0, 0.74, 0.42), vec3(1.0, 0.56, 0.7), aRand.y * aRand.y);
  vec3 flakeCol = mix(warmN, vec3(1.0, 0.96, 0.88), clamp(aExtra.x * 0.6 + nib * 0.8, 0.0, 1.0));
  col = mix(col, flakeCol, fl);
  /* 扫笔前沿加亮形成写字笔尖；整体亮度在 ACESFilmic 下适度提升不发灰 */
  bright = mix(bright, (0.068 + 0.028 * sin(uTime * 3.0 + aRand.w * 40.0)) * (1.0 + 1.55 * aExtra.x + 2.6 * nib) * (1.0 + node) * sqrt(uDense) * (1.0 + 0.85 * uBeat), fl);
  // 手机上粒子少，每颗大一点、亮一点，笔画才连得起来
  size = mix(size, (0.72 + 0.5 * aRand.z + nib * 1.1) * min(1.8, sqrt(uDense)), fl);

  /* 开场的礼物盒 */
  if (uBox > 0.0) {
    float k = 1.0 - stag(1.0 - uBox, aRand.x, 0.5);
    vec3 box = aBox;
    /* 盒盖绕后沿翻开 */
    float isLid = step(1.5, aBox.y - uWater - 0.5);
    vec2 hz = vec2(box.y - uWater - 2.1, box.z + 1.05);
    hz = rot(uLidOpen * isLid) * hz;
    box.yz = vec2(hz.x + uWater + 2.1, hz.y - 1.05);
    box.xz = rot(uTime * 0.25) * box.xz;
    box.y += uBoxY;
    /* 盒盖（顶面和蝴蝶结）跟着八音盒一下下跳 */
    box.y += step(1.5, aBox.y - uWater - 0.5) * uLid;
    float up = sin(PI * k);
    pos = mix(pos, box, k);
    pos.y += up * (0.6 + aRand.z * 2.2);
    pos.x += up * (aRand.y - 0.5) * 2.0;
    /* 开场卡点：八音盒每响一下，盒子上闪一片光 */
    bright = mix(bright, 0.3 * (1.0 + uBeat * (0.6 + 3.0 * node)), k);
    col = mix(col, gold, k);
  }
  return pos;
}

void main() {
  float kind = aMeta.x;
  float isNeedle = 1.0 - step(0.5, kind);
  float isBulb = step(2.5, kind) * (1.0 - step(3.5, kind));
  float isStrand = step(1.5, kind) * (1.0 - step(2.5, kind));
  float isSwirl = step(3.5, kind);

  /* 炸开：每颗粒子起步时间错开；聚拢：从树底到树顶依次成形 */
  float p = uProgress;
  float h01 = clamp((position.y - uWater) / 6.1, 0.0, 1.0);
  float eBurst = outCubic(clamp((p - 0.12 - aRand.x * 0.33) / 0.55, 0.0, 1.0));
  float eGather = 1.0 - inOut(clamp((1.0 - p - h01 * 0.6 - aRand.x * 0.08) / 0.32, 0.0, 1.0));
  /* 两种节奏在 0 和 1 处完全一致，中途换向用 uDir 平滑过渡，所以不会跳帧 */
  float e = mix(eBurst, eGather, uDir);
  float arc = sin(PI * e);

  /* ---- 树 ---- */
  vec3 tree = position;
  tree.xz = rot(uRot + isSwirl * uTime * (0.22 - 0.2 * aRand.w)) * tree.xz;
  float squeeze = sin(PI * clamp(p / 0.24, 0.0, 1.0)) * (1.0 - uDir) * 0.16;
  tree = mix(tree, vec3(0.0, 0.0, 0.0), squeeze);

  vec3 col = mix(uPal[int(aColor.x + 0.5)], uPal[int(aColor.y + 0.5)], aColor.z);
  float tw = 0.5 + 0.5 * sin(uTime * (0.8 + aRand.y * 2.4) + aRand.x * 40.0);
  float bright = isNeedle * aMeta.z * 1.15 + step(0.5, kind) * 0.7 + isStrand * 1.3;
  bright *= mix(1.0, 0.35 + 1.1 * tw * tw, (1.0 - isNeedle) * (1.0 - isStrand));
  bright = mix(bright, 0.95 + 0.75 * sin(uTime * 2.2 - aRand.w * 60.0), isBulb);
  /* 光带上一段段亮光顺着螺旋往上跑 */
  bright *= mix(1.0, 0.5 + 1.7 * pow(0.5 + 0.5 * sin(aRand.w * 60.0 - uTime * 2.4), 6.0), isStrand);
  /* 银白闪粉：一部分一闪一闪，极少数闪成十字星 */
  bright *= mix(1.0, 0.55 + 0.9 * tw * tw, isNeedle * step(0.55, aRand.z));
  bright *= mix(1.0, 0.42, isSwirl);
  /* 背面的闪粉被树身挡住大半 */
  float face = tree.z / max(0.05, length(tree.xz));
  bright *= mix(mix(0.2, 1.0, smoothstep(-0.1, 0.6, face)), 1.0, isSwirl);
  float size = aMeta.y * mix(1.0, 1.35, isNeedle);
  float spark = isNeedle * step(0.988, aRand.z) * pow(tw, 8.0) * smoothstep(0.0, 0.5, face);
  float glint = isBulb * step(4.0, aMeta.y) + (1.0 - isNeedle) * step(1.75, aMeta.y) * (1.0 - isBulb) + spark;
  vec3 pos = tree;
  float g = 1.0;

  vec3 fall = vec3(0.0);
  float streak = 0.0;

  if (uTree < 1.0 && uOnly > 0.5 && uRise > 0.0) {
    /* 泼下来的光丝：另一层粒子专门画，又细又短又密，在裙摆里一直往下流，流到前沿就回到上沿 */
    float F = pourAt();
    float n = aRand.x + uRise * 0.9;
    float x = fract(n), turn = floor(n);
    float a = fract(aRand.y + turn * 0.618) * 2.0 * PI;
    float w = fract(aRand.w * 7.3 + turn * 0.37), lot = fract(aRand.z * 13.7), r1 = fract(aRand.w * 17.9), r2 = fract(aRand.w * 31.1);
    streak = 1.0;
    glint = 0.0;
    col = mix(vec3(1.0, 0.74, 0.46), vec3(1.0, 0.90, 0.72), r2);
    float splash = (F - 1.0) * ${n1(RISE.pour)} - 0.24 * r1;
    if (lot < 0.34 && splash > 0.0) {
      /* 落水：一圈小水珠弹起来再落回去，另一些贴着水面往外滑 */
      float hop = step(lot, 0.2);
      float up = 0.9 + 2.5 * r2 * r2, off = 0.4 + 2.0 * w;
      float r = 2.45 + 0.35 * r1 + hop * off * splash + (1.0 - hop) * 3.4 * (1.0 - exp(-splash * 1.5));
      float y = hop * (up * splash - 3.6 * splash * splash);
      pos = vec3(sin(a) * r, uWater + 0.04 + max(0.0, y), cos(a) * r);
      fall = vec3(sin(a) * off, hop * (up - 7.2 * splash), cos(a) * off);
      bright = mix(exp(-splash * 3.2) * 0.16, step(0.0, y) * 0.55 * exp(-splash * 1.2), hop) * (1.0 - smoothstep(1.2, 1.29, F));
      size = mix(3.4, 2.0 + 1.8 * r1, hop);
    } else {
      float u = F - ${n1(RISE.band)} * (1.0 - x) + 0.03 * (r2 - 0.5);
      /* 上沿贴着树淡进去，下沿的流苏尖往外撇一点，极少数甩出去 */
      float far = 0.86 + 0.17 * x * x + 0.22 * (w - 0.35) * (0.4 + 0.6 * x) + 0.2 * pow(w, 9.0) * x;
      pos = skirt(u, a, far);
      fall = skirt(u + 0.012, a, far + 0.004) - pos;
      fall += vec3(cos(a), 0.0, -sin(a)) * (r1 - 0.5) * 0.4 * length(fall);
      float ring = 2.3 * pow(clamp(u, 0.0, 1.0), 0.86) + 0.45;
      bright = step(0.001, u) * step(fract(aRand.z * 5.3), clamp(ring / 2.5, 0.1, 1.0));
      bright *= smoothstep(0.0, 0.6, x) * (1.0 - smoothstep(0.95, 1.0, x)) * (1.0 - smoothstep(0.96, 1.02, u));
      bright *= (0.2 + 0.8 * r1 * r1) * (0.7 + 0.5 * sin(uTime * 14.0 + aRand.w * 90.0));
      size = 3.0 + 2.6 * w;
      bright *= 0.30 * mix(1.0 / uFill, 1.0, smoothstep(0.0, 0.3, F));
    }
    /* 低档没有辉光和调色，亮的地方直接顶到纯白，压暗才看得见一根根的丝和暖色 */
    bright *= mix(1.0, 0.36, smoothstep(1.4, 2.0, uFill));
    /* 正面淡、两侧亮，看得出是绕着树的一圈；背面被树挡住 */
    bright *= mix(0.62, 0.72, abs(cos(a))) * mix(0.1, 1.0, smoothstep(-0.35, 0.05, cos(a))) * sqrt(uDense);
    size /= sqrt(uFill);
  } else if (uTree < 1.0) {
    vec3 sc; float sb, ss, sg;
    pos = story(sc, sb, ss, sg);
    g = 0.0;
    if (uRise > 0.0) {
      float F = pourAt();
      float fine = step(0.9, aRand.z);
      float thin = sqrt(uDense);
      /* 这颗在树上有多深：0 树顶，1 树脚 */
      float d = clamp((3.1 - tree.y) / (3.04 - uWater), 0.0, 1.0);
      /* 一、炸散：以字的中心往四面八方散开，慢慢飘落 */
      float ta = fract(aRand.y * 37.1 + aRand.w * 11.3) * 2.0 * PI, cz = fract(aRand.z * 53.9 + aRand.x * 7.7) * 2.0 - 1.0;
      vec3 away = vec3(pos.x * 0.3, (pos.y - 1.2) * 0.3, 0.0) + vec3(cos(ta) * sqrt(1.0 - cz * cz), cz * 0.9, sin(ta) * sqrt(1.0 - cz * cz)) * (0.4 + 1.9 * fract(aRand.w * 71.3 + aRand.z * 19.1));
      pos += away * (1.0 - exp(-uRise * 5.0)) * 1.35;
      pos.y -= 0.3 * uRise * uRise;
      vec3 hot = mix(vec3(1.0, 0.60, 0.26), vec3(1.0, 0.88, 0.62), aRand.w);
      sc = mix(sc, hot, min(1.0, uRise * 2.0));

      if (isNeedle * step(fract(aRand.z * 61.7), 0.34) > 0.5) {
        /* 三成粒子直接飘回自己的位置，跟在光核后面从下往上长出一棵很暗的树影，等裙摆扫过才亮 */
        g = smoothstep(0.03, 0.13, F - d);
        float home = max(g, inOut(clamp((uRise - 1.0 - h01 * 1.5 - aRand.x * 0.4) / 1.1, 0.0, 1.0)));
        pos = mix(pos, tree, home);
        sc = mix(sc, vec3(0.30, 0.42, 0.80), home);
        sb = mix(sb, bright * 0.24, home);
        ss = mix(ss, size, home);
        sg *= 1.0 - home;
      } else {
        /* 二、两股光沿着树的轮廓盘旋上升。q：在裙摆里排第几，排前面的先上去 */
        float q = pow(fract(aRand.x * 43.7 + aRand.y * 5.1), 1.4);
        float lag = ${n1(RISE.band)} * q;
        float t0 = ${n1(RISE.climb)} + ${n1(RISE.late)} * q;
        float s = clamp((uRise - t0) / (${n1(RISE.top)} + lag * ${n1(RISE.pour)} - t0), 0.0, 1.0);
        s = mix(s, s * s, 0.35);
        float join = inOut(clamp((uRise - 0.4 - q * 0.9) / 0.95, 0.0, 1.0));
        vec3 jit = (vec3(aRand.w, fract(aRand.x * 17.3), fract(aRand.z * 23.7)) - 0.5) * mix(0.16, 1.1, step(0.82, fract(aRand.w * 31.7)));
        pos = mix(pos, helix(s, floor(fract(aRand.y * 13.1) * 2.0) * PI) + jit * (1.0 - 0.9 * s), join);
        sb = mix(sb, (0.1 + 0.8 * fine * tw) * (1.0 + 0.6 * uBeat) * mix(1.0, 0.2 / (uFill * uFill), smoothstep(0.5, 1.0, s)) * thin, join);
        ss = mix(ss, 0.62 + 0.4 * aRand.w + 0.5 * fine, join);
        sg = mix(sg, step(0.992, aRand.z), join);
        /* 三、跟着裙摆往下滑，滑到自己那一层就落到树上，落下时暖暖地亮一下 */
        float u = F - lag;
        if (u > 0.0) {
          float land = clamp((u - d) / 0.07, 0.0, 1.0);
          float ra = atan(tree.x, tree.z), rw = 0.84 + 0.17 * (1.0 - q) + 0.2 * (aRand.w - 0.35);
          vec3 ride = skirt(min(u, d), ra, rw);
          fall = skirt(min(u, d) + 0.012, ra, rw) - ride;
          fall += vec3(cos(ra), 0.0, -sin(ra)) * (aRand.y - 0.5) * 0.4 * length(fall);
          pos = mix(ride, tree, outCubic(land));
          sc = mix(vec3(1.0, 0.74, 0.46), vec3(1.0, 0.90, 0.72), aRand.w);
          sb = mix(0.13, 0.05, smoothstep(1.4, 2.0, uFill)) * (0.25 + fine) * thin * (1.0 - 0.75 * q) * mix(0.1, 1.0, smoothstep(-0.35, 0.05, cos(ra)));
          ss = (2.6 + 2.0 * aRand.w) / sqrt(uFill);
          sg = 0.0;
          g = land * land;
          streak = 1.0 - g;
          float warm = exp(-max(0.0, u - d - 0.07) * 13.0) * (1.0 - smoothstep(1.05, 1.28, F));
          bright *= 1.0 + 0.45 * warm;
          col = mix(col, vec3(1.0, 0.74, 0.42), 0.55 * warm);
        }
      }
    }
    pos = mix(pos, tree, step(1.0, g));
    col = mix(sc, col, g);
    bright = mix(sb, bright, g);
    size = mix(ss * (1.0 + 2.6 * sg), size, g);
    glint = mix(sg, glint, g);
  }
  /* 小鹿专用的那层粒子：盒子散开时出现，碎成雪时淡掉；泼下来时再出来当光丝 */
  if (uRise <= 0.0) bright *= mix(1.0, (1.0 - uBox) * (1.0 - uShatter), uOnly);

  /* ---- 星河 ---- */
  if (e > 0.0) {
    vec3 gal = galaxyTilt(aGalaxy, uRot + uTime * 0.05);
    pos = mix(tree, gal, e);
    pos.xz = rot(arc * (aRand.y - 0.5) * 1.7) * pos.xz;
    vec3 curlG = uCurl > 0.5 ? curl3(pos * 0.25 + vec3(0.0, uTime * 0.2, 0.0)) * arc * 1.55 : vec3(0.0);
    pos += normalize(pos + vec3(0.001)) * arc * aRand.z * 1.35 * (1.0 - 0.6 * uDir) + curlG;
    /* 高饱和多彩光谱：珊瑚橙、琥珀金、玫瑰粉、紫罗兰、宝石蓝与冰青色按旋臂交织 */
    float t = aExtra.y;
    float angG = atan(aGalaxy.z, aGalaxy.x);
    vec3 gc = t < 0.25 ? mix(vec3(1.0, 0.36, 0.24), vec3(1.0, 0.68, 0.22), t / 0.25)
      : t < 0.5 ? mix(vec3(1.0, 0.68, 0.22), vec3(1.0, 0.86, 0.58), (t - 0.25) / 0.25)
      : t < 0.7 ? mix(vec3(0.16, 0.88, 0.92), vec3(0.28, 0.64, 1.0), (t - 0.5) / 0.2)
      : t < 0.86 ? mix(vec3(0.28, 0.64, 1.0), vec3(0.68, 0.34, 1.0), (t - 0.7) / 0.16)
      : mix(vec3(0.68, 0.34, 1.0), vec3(0.22, 0.5, 1.0), clamp((t - 0.86) / 0.14, 0.0, 1.0));
    if (t > 1.2) gc = mix(vec3(1.0, 0.18, 0.58), vec3(1.0, 0.44, 0.22), 0.5 + 0.5 * sin(angG * 3.0));
    /* 亮度按幂律：暗星铺出彩雾层次，少数亮星清澈闪烁 */
    float lum = pow(aRand.w, 16.0);
    float star = step(0.9965, aRand.w);
    float gb = (0.28 + 2.6 * lum) * (t > 1.2 ? 0.95 : 1.0) * (0.9 + 0.2 * tw * star);
    col = mix(col, gc, e);
    bright = mix(bright, gb, e);
    size = mix(size, (0.4 + 0.25 * aRand.z + 0.7 * lum + star * 0.4 + (t > 1.2 ? 0.45 : 0.0)) * uFar, e);
    glint = mix(glint, star * 0.55, e);
  }

  if (uReflect > 0.5) { pos.y = 2.0 * uWater - pos.y; fall.y = -fall.y; }
  vec4 mv = viewMatrix * vec4(pos, 1.0);

  /* ---- Photobooth：克制柔和的细边光晕，不遮挡人像、不高频闪烁 ---- */
  float f = inOut(clamp(uFrame * 1.35 - aRand.x * 0.35, 0.0, 1.0));
  if (f > 0.0) {
    float drift = step(0.5, aFrame.z);
    vec2 q = onRect(aFrame.x + uTime * 0.0018 * (aRand.y > 0.5 ? 1.0 : -0.6), uRect);
    float ang = aRand.w * 6.28318;
    vec2 v = aFrame.y * 0.22 * (1.0 + 0.06 * sin(uTime * 0.45 + ang)) * vec2(cos(ang), sin(ang));
    /* 全部翻到相框外侧，避免粒子落进照片脸上 */
    vec2 inside = step(abs(q + v), uRect);
    q += inside.x * inside.y > 0.5 ? -v : v;
    mv.xyz = mix(mv.xyz, vec3(q + uRectC, uFrameZ), f);
    mv.xy += sin(PI * f) * (aRand.yz - 0.5) * 1.1;
    col = mix(col, mix(uPal[2], uPal[5], aRand.w), f);
    float calm = 0.16 * (0.85 + 0.15 * sin(uTime * 0.55 + aRand.x * 40.0));
    bright = mix(bright, calm * (1.0 - drift), f);
    size = mix(size, 0.35 + 0.4 * aRand.z, f);
    glint *= 1.0 - f;
  }
  gl_Position = projectionMatrix * mv;

  /* 树身是圆的闪粉点，不再画针叶 */
  float onTree = g * (1.0 - e) * (1.0 - f);
  /* 泼下来的光丝顺着下落的方向拉长，头粗尾细 */
  vec3 dir = mat3(viewMatrix) * fall;
  vNeedle = streak;
  vAng = streak > 0.01 ? atan(-dir.y, -dir.x) : 0.0;
  vGlint = glint;
  /* 开场卡点与日常音乐律动：树上的灯跟着鼓点/高频轻闪 */
  float hit = (uBeat + uAudioBass * 0.55) * onTree;
  float sparkHit = uAudioTreble * onTree * glint;
  size *= 1.0 + glint * (2.4 + 1.4 * hit + 0.9 * sparkHit) + uFlash * 1.2;
  /* 十字星光本来就大，低档不用再跟着放大那么多 */
  size /= mix(1.0, uFill, 0.6 * clamp(glint, 0.0, 1.0));
  bright *= 1.0 + hit * (0.22 + 1.8 * glint) + sparkHit * 0.9;

  bright *= (1.0 - uDim * 0.7) * (1.0 + uFlash * 4.0);
  float px = size * uSize / max(0.1, -mv.z);
  gl_PointSize = clamp(px, 1.0, 110.0);
  /* 小于一个像素时靠变暗来表现，避免闪烁 */
  vAlpha = bright * min(1.0, px);
  vColor = col;
}
`;

export const pointFrag = /* glsl */ `
uniform float uSoft;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float d = length(p);
  if (d > 1.0) discard;
  float a = mix(pow(1.0 - d, 1.6), pow(1.0 - d, 3.0) * 0.55 + smoothstep(0.34, 0.0, d), uSoft);
  if (vNeedle > 0.01) {
    float c = cos(vAng), s = sin(vAng);
    vec2 q = vec2(c * p.x - s * p.y, -(s * p.x + c * p.y));
    q.y += 0.12 * q.x * q.x;
    float w = 0.075 * (1.1 - q.x);
    float n = smoothstep(w + 0.05, w * 0.3, abs(q.y)) * smoothstep(0.95, 0.5, abs(q.x));
    a = mix(a, n, vNeedle);
  }
  if (vGlint > 0.01) {
    float core = exp(-d * d * 60.0) * 1.6 + exp(-d * 7.0) * 0.5;
    float ray = exp(-abs(p.x) * 46.0) * pow(max(0.0, 1.0 - abs(p.y)), 3.0) + exp(-abs(p.y) * 46.0) * pow(max(0.0, 1.0 - abs(p.x)), 3.0);
    a = mix(a, core + ray * 0.75, vGlint);
  }
  a *= vAlpha;
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}
`;

export const snowVert = /* glsl */ `
uniform float uTime, uSize, uDim, uFlash, uFrame, uProgress, uWater, uFocusDist, uDof;
uniform vec2 uCamVel;
attribute vec4 aMeta;
varying vec3 vColor;
varying float vAlpha, vKind, vAng, vBlur;
varying vec2 vStretch;
void main() {
  vec3 p = position;
  vKind = aMeta.x;
  vAng = uTime * (aMeta.z - 0.5) * 0.8 + aMeta.w * 6.28;
  float space = smoothstep(0.0, 0.8, uProgress);
  float tw = 0.5 + 0.5 * sin(uTime * (0.5 + aMeta.z * 1.6) + aMeta.w * 6.28);
  float a;
  vColor = vec3(0.86, 0.93, 1.0);
  if (aMeta.x < 2.5) {
    p.y = mod(p.y - uTime * (0.2 + 0.28 * aMeta.z), 11.0) - 5.0;
    p.x += sin(uTime * 0.35 + aMeta.w * 6.28) * 0.5;
    a = (aMeta.x < 0.5 ? 0.4 : aMeta.x < 1.5 ? 0.6 : 0.04) * smoothstep(-5.0, -3.6, p.y) * smoothstep(6.0, 5.0, p.y);
    a *= 1.0 - 0.75 * space;
  } else {
    /* 星空随镜头抬起露出更多 */
    a = (0.1 + 0.75 * tw) * mix(smoothstep(0.2, 0.5, normalize(p).y), 1.0, space);
    vColor = mix(vColor, vec3(1.0, 0.85, 0.7), step(0.8, aMeta.w));
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(0.5, -mv.z);
  /* 景深 CoC：前景靠近镜头的雪花按偏离焦距放大成柔边光斑 */
  float coc = uDof > 0.5 && aMeta.x < 2.5 ? clamp(abs(dist - uFocusDist) / 10.0, 0.0, 1.0) : 0.0;
  vBlur = coc * smoothstep(6.0, 1.5, dist);
  float speed = length(uCamVel) * (aMeta.x < 2.5 ? 1.0 : 0.35);
  float stretch = min(0.6, speed * 0.12);
  vStretch = speed > 0.05 ? normalize(uCamVel) * stretch : vec2(0.0);
  float px = aMeta.y * uSize * (1.0 + uFlash + vBlur * 1.6 + stretch) / dist;
  gl_PointSize = clamp(px, 1.0, 96.0);
  vAlpha = a * min(1.0, px) * (1.0 - 0.45 * vBlur) * (1.0 - uDim * 0.6) * (1.0 - 0.45 * uFrame) * (1.0 + 3.0 * uFlash);
}
`;

export const snowFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha, vKind, vAng, vBlur;
varying vec2 vStretch;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  if (dot(vStretch, vStretch) > 0.0004) {
    vec2 dir = normalize(vStretch);
    vec2 perp = vec2(-dir.y, dir.x);
    float along = dot(p, dir) / (1.0 + length(vStretch) * 1.4);
    float across = dot(p, perp);
    p = dir * along + perp * across;
  }
  float d = length(p);
  if (d > 1.0) discard;
  float a;
  if (vKind > 0.5 && vKind < 1.5) {
    float an = mod(atan(p.y, p.x) + vAng + 0.5236, 1.0472) - 0.5236;
    vec2 q = d * vec2(cos(an), abs(sin(an)));
    float l = smoothstep(0.075, 0.02, q.y) * step(q.x, 0.9);
    for (int i = 0; i < 2; i++) {
      vec2 r = q - vec2(0.36 + 0.26 * float(i), 0.0);
      float al = dot(r, vec2(0.5, 0.866));
      l = max(l, smoothstep(0.065, 0.015, abs(dot(r, vec2(-0.866, 0.5)))) * step(0.0, al) * step(al, 0.3 - 0.07 * float(i)));
    }
    a = mix(l + 0.12 * (1.0 - d), smoothstep(1.0, 0.5, d) * (0.65 + 0.35 * d), vBlur);
  } else if (vKind > 1.5 && vKind < 2.5) a = smoothstep(1.0, 0.9, d) * (0.7 + 0.5 * d);
  else a = mix(pow(1.0 - d, 1.8), smoothstep(1.0, 0.45, d) * (0.72 + 0.28 * d), vBlur);
  a *= vAlpha;
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}
`;

export const digitVert = /* glsl */ `
uniform float uTime, uSize, uMix, uShow, uFrameZ, uScale;
uniform vec2 uRectC;
uniform vec3 uPal[8];
attribute vec3 aTo;
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha, vNeedle, vGlint, vAng;
void main() {
  float t = clamp(uMix * 1.4 - aRand.x * 0.4, 0.0, 1.0);
  t = 1.0 - pow(1.0 - t, 3.0);
  vec3 p = mix(position, aTo, t);
  p.xy += sin(3.14159 * t) * (aRand.yz - 0.5) * 0.7;
  p.xy += 0.006 * vec2(sin(uTime * 3.0 + aRand.w * 40.0), cos(uTime * 2.6 + aRand.z * 40.0));
  p.xy *= 1.0 + (1.0 - uShow) * (1.0 + aRand.y * 2.0);
  vec4 mv = vec4(p * uScale + vec3(uRectC, uFrameZ + 0.05), 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((0.8 + aRand.w) * uSize / -mv.z, 1.0, 20.0);
  vColor = mix(uPal[2], uPal[5], aRand.y);
  vAlpha = uShow * 0.42;
  vNeedle = vGlint = vAng = 0.0;
}
`;
