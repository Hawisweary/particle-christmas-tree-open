/**
 * 轻量 GLSL 3D 噪声与无散度 Curl Noise 流场库（顶点着色器可用）。
 * 用于碎雪、名字转光涡和树↔星河过渡时的丝滑流体轨迹。
 */
export const curlGlsl = /* glsl */ `
float _nhash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float _n3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = _nhash(i + vec3(0.0, 0.0, 0.0));
  float n100 = _nhash(i + vec3(1.0, 0.0, 0.0));
  float n010 = _nhash(i + vec3(0.0, 1.0, 0.0));
  float n110 = _nhash(i + vec3(1.0, 1.0, 0.0));
  float n001 = _nhash(i + vec3(0.0, 0.0, 1.0));
  float n101 = _nhash(i + vec3(1.0, 0.0, 1.0));
  float n011 = _nhash(i + vec3(0.0, 1.0, 1.0));
  float n111 = _nhash(i + vec3(1.0, 1.0, 1.0));
  float x00 = mix(n000, n100, f.x);
  float x10 = mix(n010, n110, f.x);
  float x01 = mix(n001, n101, f.x);
  float x11 = mix(n011, n111, f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}
vec3 _nvec(vec3 p) {
  return vec3(_n3(p), _n3(p + vec3(31.416, -47.853, 12.793)), _n3(p + vec3(-26.183, 19.327, 43.112))) * 2.0 - 1.0;
}
/* 中心差分近似无散度卷曲场，单次 6 次 3D 采样 */
vec3 curl3(vec3 p) {
  const float e = 0.22;
  vec3 px0 = _nvec(p - vec3(e, 0.0, 0.0));
  vec3 px1 = _nvec(p + vec3(e, 0.0, 0.0));
  vec3 py0 = _nvec(p - vec3(0.0, e, 0.0));
  vec3 py1 = _nvec(p + vec3(0.0, e, 0.0));
  vec3 pz0 = _nvec(p - vec3(0.0, 0.0, e));
  vec3 pz1 = _nvec(p + vec3(0.0, 0.0, e));
  float x = (py1.z - py0.z) - (pz1.y - pz0.y);
  float y = (pz1.x - pz0.x) - (px1.z - px0.z);
  float z = (px1.y - px0.y) - (py1.x - py0.x);
  return vec3(x, y, z) / (2.0 * e) * 0.45;
}
`;
