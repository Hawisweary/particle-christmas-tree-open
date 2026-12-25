/** 树旁边两个花体大字在湖里的倒影：画进倒影图，湖面再按水波取样，所以会和树的倒影一起晃。故意做得又虚又淡，不和字抢。 */
import * as THREE from 'three';

/** 屏幕像素坐标：x 是字的左边，top 和 line 是这一行的上沿和行高 */
export interface Word {
  text: string;
  font: string;
  x: number;
  top: number;
  line: number;
}

const vert = /* glsl */ `
uniform vec2 uSpan; /* 倒影占的上下范围，屏幕比例，从上往下 */
varying vec2 vAt;
void main() {
  vAt = vec2(position.x * 0.5 + 0.5, mix(uSpan.x, uSpan.y, 0.5 - position.y * 0.5));
  gl_Position = vec4(position.x, 1.0 - vAt.y * 2.0, 0.0, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uRows; /* 贴图对应原来屏幕上的哪一段 */
uniform float uShoreY, uSquash, uAspect, uOn;
varying vec2 vAt;
void main() {
  float deep = max(0.0, vAt.y - uShoreY);
  float y = uShoreY - deep / uSquash;
  /* 离岸越远越虚，竖着比横着虚得多 */
  vec2 r = vec2(0.0019 / uAspect, 0.0042) * (0.7 + 2.6 * deep);
  float sum = 0.0, all = 0.0;
  for (int i = -2; i <= 2; i++) for (int j = -3; j <= 3; j++) {
    float w = exp(-float(i * i) * 0.35 - float(j * j) * 0.2);
    vec2 p = vec2(vAt.x, y) + vec2(float(i), float(j)) * r;
    sum += w * texture2D(uMap, vec2(p.x, 1.0 - (p.y - uRows.x) / (uRows.y - uRows.x)), 0.4).a;
    all += w;
  }
  float a = sum / all * uOn * smoothstep(0.0, 0.012, deep) * 0.38 * exp(-deep * 1.2);
  gl_FragColor = vec4(vec3(1.0, 0.62, 0.24) * a, 0.0);
}`;

export class Echo {
  readonly mesh: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private map = new THREE.CanvasTexture(this.canvas);
  private u = {
    uMap: { value: this.map }, uRows: { value: new THREE.Vector2(0, 1) }, uSpan: { value: new THREE.Vector2() },
    uShoreY: { value: 0.57 }, uSquash: { value: 1 }, uAspect: { value: 1 }, uOn: { value: 0 },
  };
  private show = 0;
  private v = new THREE.Vector3();

  constructor(layer: number) {
    this.map.generateMipmaps = true;
    this.map.minFilter = THREE.LinearMipmapLinearFilter;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: vert, fragmentShader: frag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.layers.set(layer);
  }

  /** 字变了、挪了或者字体刚加载好时重画 */
  set(words: Word[], w: number, h: number) {
    const list = words.filter((d) => d.text);
    this.canvas.width = 0;
    if (!list.length || !w || !h) return;
    const top = Math.max(0, Math.min(...list.map((d) => d.top - d.line * 0.3)));
    const bottom = Math.min(h, Math.max(...list.map((d) => d.top + d.line * 1.3)));
    const k = Math.min(1, 1024 / w);
    this.canvas.width = Math.round(w * k);
    this.canvas.height = Math.max(2, Math.round((bottom - top) * k));
    const g = this.canvas.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, -top * k);
    g.fillStyle = '#fff';
    for (const d of list) {
      g.font = d.font;
      const m = g.measureText(d.text);
      g.fillText(d.text, d.x, d.top + (d.line - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent);
    }
    this.map.dispose();
    this.map.needsUpdate = true;
    this.u.uRows.value.set(top / h, bottom / h);
    this.u.uAspect.value = w / h;
  }

  /** lift 是湖岸线比真正的地平线高多少，见 backdrop.ts */
  update(dt: number, on: boolean, camera: THREE.Camera, lift: number) {
    // 等字差不多写完再慢慢浮出来；要藏的时候快一些
    this.show = on ? Math.min(1, this.show + dt / 4.5) : Math.max(0, this.show - dt / 0.5);
    this.mesh.visible = this.show > 0 && this.canvas.width > 0;
    if (!this.mesh.visible) return;
    const t = Math.max(0, (this.show - 0.35) / 0.65);
    this.u.uOn.value = t * t * (3 - 2 * t);
    const shore = (1 - this.v.set(0, -lift, -1).multiplyScalar(1000).add(camera.position).project(camera).y) / 2;
    const { x: top, y: bottom } = this.u.uRows.value;
    // 字离岸太远时（手机上字在很高的地方），倒影压短一点，不掉到按钮下面
    const squash = Math.min(1, 0.36 / Math.max(0.01, shore - top));
    this.u.uShoreY.value = shore;
    this.u.uSquash.value = squash;
    this.u.uSpan.value.set(Math.max(shore, shore + (shore - bottom) * squash - 0.05), shore + (shore - top) * squash + 0.05);
  }
}
