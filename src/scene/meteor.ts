/** 纯净流星：无尾迹文字，划过星河闪烁发光；点击或手势点中后弹出它的愿望卡片。 */
import * as THREE from 'three';

const frag = /* glsl */ `
varying vec2 vUv;
uniform float uTime, uOpacity, uLen;
uniform vec3 uTint;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  float x = vUv.x * uLen, y = (vUv.y - 0.5) * 2.0;
  float hx = uLen - 1.5;             /* 星头离右边缘留足光晕余量，不露出矩形边 */
  float back = (hx - x) / hx;        /* 0 在头部，1 在尾端 */
  vec3 c = vec3(0.0);
  float a = 0.0;
  if (back > 0.0) {
    float wid = 0.09 + 0.36 * pow(back, 0.75);
    float fade = pow(1.0 - back, 1.35);
    float glow = exp(-y * y / (wid * wid)) * fade;
    c += mix(uTint, vec3(0.68, 0.78, 1.0), back * 0.45) * glow * 0.55;
    c += vec3(1.0, 0.97, 0.9) * exp(-y * y / 0.0014) * pow(1.0 - back, 4.2) * 1.1;
    vec2 g = vec2(x * 9.0 + uTime * 13.0, y * 9.0);
    vec2 id = floor(g);
    float s = hash(id);
    vec2 q = fract(g) - 0.5;
    c += vec3(1.0, 0.88, 0.62) * step(0.9, s) * smoothstep(0.32, 0.0, length(q)) * fade * exp(-abs(y) * 2.0) * (0.55 + 0.45 * sin(uTime * 10.0 + s * 90.0));
    a = max(a, glow * 0.42);
  }
  vec2 h = vec2(x - hx, y);
  float d = length(h);
  float head = exp(-d * d * 55.0) * 1.9 + exp(-d * 4.5) * 0.65;
  c += vec3(1.0, 0.97, 0.92) * head;
  c += uTint * (exp(-abs(h.y) * 24.0) * exp(-abs(h.x) * 2.2) + exp(-abs(h.x) * 24.0) * exp(-abs(h.y) * 2.8)) * 0.75;
  a = max(a, clamp(head * 0.6, 0.0, 1.0));
  float mask = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.9, vUv.x) * smoothstep(1.0, 0.65, abs(y));
  gl_FragColor = vec4(c * mask * uOpacity, a * mask * uOpacity);
  #include <colorspace_fragment>
}`;

export class Meteor {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  lines: string[] = [];
  private bag: string[] = [];
  private lastLine = '';
  private current = '';
  private p = -1;
  private wait = 2.6;
  private pause = 0;
  private len = 7.5;
  private y = 0;
  private tilt = 0;
  private v = new THREE.Vector3();

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uLen: { value: 15 }, uTint: { value: new THREE.Color('#ffd38a') } },
        vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: frag, transparent: true, depthTest: false, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true,
      }),
    );
    this.mesh.renderOrder = 900;
    this.mesh.visible = false;
  }

  get flying() {
    return this.p >= 0;
  }

  get currentLine() {
    if (this.current) return this.current;
    const list = this.lines.filter((s) => s.trim());
    return list[Math.floor(Math.random() * list.length)] ?? '愿每一个夜晚，都有星光为你落下来。';
  }

  private drawLine(): string {
    const list = this.lines.filter((s) => s.trim());
    if (!list.length) return '';
    if (list.length === 1) return (this.lastLine = list[0]!);
    // 洗牌抽签：全部随机出现一轮再重洗，且尽量不和上一颗连着重复
    this.bag = this.bag.filter((s) => list.includes(s));
    if (!this.bag.length) {
      this.bag = [...list];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j]!, this.bag[i]!];
      }
      if (this.bag[this.bag.length - 1] === this.lastLine) {
        [this.bag[0], this.bag[this.bag.length - 1]] = [this.bag[this.bag.length - 1]!, this.bag[0]!];
      }
    }
    return (this.lastLine = this.bag.pop()!);
  }

  launch(text?: string) {
    this.current = text ?? this.drawLine();
    this.len = 7.2;
    this.mesh.material.uniforms.uLen!.value = this.len * 2;
    this.p = 0;
    this.pause = 0;
    this.y = 0.2 + Math.random() * 0.42;
    this.tilt = -(0.14 + Math.random() * 0.08);
  }

  hold() {
    this.pause = 3.2;
  }

  hit(x: number, y: number, camera: THREE.PerspectiveCamera) {
    if (!this.flying || !this.mesh.visible) return false;
    const a = this.v.set(x * 2 - 1, 1 - y * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    const ray = new THREE.Raycaster(camera.position, a.clone());
    if (ray.intersectObject(this.mesh).length > 0) return true;
    // 扩大容差：方便手指隔空或手机触屏点中移动中的流星
    const p = this.mesh.position.clone().project(camera);
    const mx = (p.x * 0.5 + 0.5) * innerWidth;
    const my = (0.5 - p.y * 0.5) * innerHeight;
    return Math.hypot(x * innerWidth - mx, y * innerHeight - my) < 95;
  }

  update(dt: number, time: number, on: boolean, camera: THREE.PerspectiveCamera) {
    const u = this.mesh.material.uniforms;
    if (!on && this.p < 0) {
      this.wait = Math.max(this.wait, 2.4);
      return;
    }
    if (this.p < 0) {
      this.wait -= dt;
      if (this.wait <= 0) this.launch();
      return;
    }
    this.pause = Math.max(0, this.pause - dt);
    const slow = this.pause > 0 ? Math.max(0, 1 - Math.min(1, (3.2 - this.pause) * 2.5)) : 1;
    this.p += (dt / 6.8) * slow;
    const p = this.p;
    if (p >= 1) {
      this.p = -1;
      this.wait = 3.6 + Math.random() * 4.2;
      this.mesh.visible = false;
      return;
    }
    const D = 7;
    const hh = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * D;
    const hw = hh * camera.aspect;
    const h = Math.min(hh * 0.22, (hw * 2 * 0.72) / this.len);
    const L = h * this.len;
    const s = p + 0.1 * Math.sin(p * Math.PI * 2);
    const x = -(hw + L / 2) + s * (2 * hw + L);
    this.mesh.position.set(x, hh * this.y + x * this.tilt, -D).applyMatrix4(camera.matrixWorld);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.rotateZ(Math.atan(this.tilt));
    this.mesh.scale.set(L, h, 1);
    u.uTime!.value = time;
    const want = on ? 1 : 0;
    u.uOpacity!.value += (want - u.uOpacity!.value) * (1 - Math.exp(-dt * 5));
    this.mesh.visible = u.uOpacity!.value > 0.01;
    if (!on && !this.mesh.visible) this.p = -1;
  }
}
