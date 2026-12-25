/**
 * 星河（棒旋星系）的形状，星点、气体、尘埃和照片星都按这一份算：
 * 中间一根棒，两条主旋臂从棒的两头长出来，中间夹两条淡一点的次旋臂，对数螺线，往外越来越松。
 * 坐标是星系盘面上的 (x, z)，倾斜和自转在着色器里做。
 */
export const GAL = {
  /** 棒的半长、朝向 */
  bar: 2.2,
  barA: 0.45,
  /** 每往外 e 倍，旋臂转多少弧度（螺距约 18°） */
  wind: 3.1,
  /** 盘面半径 */
  r: 13,
};

/** 第 arm 条旋臂（0、2 主臂，1、3 次臂）在半径 r 处的角度 */
export const armAngle = (arm: number, r: number) => GAL.barA + (arm * Math.PI) / 2 + Math.log(Math.max(r, GAL.bar) / GAL.bar) * GAL.wind;

/**
 * 银河在画面里怎么摆。横屏略微歪一点；竖屏斜过来，长的一头顺着屏幕的长边，再退远，两条主旋臂都露全。
 * lean 是歪多少弧度，dist 是镜头离多远，stars 是照片星最外面排到哪，far 是退远后星点放大几倍，免得细得看不见。
 */
export function galaxyView(aspect: number, tan: number) {
  const x = Math.min(1, Math.max(0, (1.15 - aspect) / 0.45));
  const k = x * x * (3 - 2 * x);
  const near = 11.8;
  // 前一个管左右，后一个管上下（平板竖屏没那么窄，先顶到的是上下）
  const dist = near + (Math.max(5 / (tan * aspect), 7.9 / tan) - near) * k;
  return { lean: 0.2 + 0.95 * k, dist, stars: 7.4 - 1.5 * k, far: Math.sqrt(dist / near) };
}

/** 盘面倾斜和自转，和星点的着色器一致；uLean 见 galaxyView */
export const galaxyTilt = /* glsl */ `
uniform float uLean;
vec3 galaxyTilt(vec3 g, float spin) {
  g.xz = rot(spin) * g.xz;
  g.yz = rot(-0.62) * g.yz;
  g.xy = rot(uLean) * g.xy;
  return g + vec3(0.0, 0.35, 0.0);
}`;

/** 着色器里用的旋臂距离：返回到最近主臂、次臂的横向距离（盘面单位），负数在旋臂内侧 */
export const galaxyArms = /* glsl */ `
const float G_BAR = ${GAL.bar.toFixed(3)};
const float G_BARA = ${GAL.barA.toFixed(3)};
const float G_WIND = ${GAL.wind.toFixed(3)};
const float G_R = ${GAL.r.toFixed(1)};
vec2 galaxyArmDist(vec2 p) {
  float r = max(length(p), 0.001);
  float ph = atan(p.y, p.x) - G_BARA - log(max(r, G_BAR) / G_BAR) * G_WIND;
  float m = mod(ph + 1.5708, 3.14159) - 1.5708;
  float s = mod(ph, 3.14159) - 1.5708;
  return vec2(m, s) * r;
}`;
