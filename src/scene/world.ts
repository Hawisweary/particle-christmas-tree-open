import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { THEMES } from '../themes.ts';
import type { ThemeId, Topper } from '../state.ts';
import { Backdrop } from './backdrop.ts';
import { Herd, TRAIL, type DeerState } from './deer.ts';
import { Echo } from './echo.ts';
import { Fireworks, SHELLS, type Shell } from './fireworks.ts';
import { galaxyView } from './galaxy.ts';
import { galaxyDust, galaxyGas, GalaxyMap } from './gas.ts';
import { GodRays } from './godrays.ts';
import { PhotoStars } from './photostars.ts';
import { Meteor } from './meteor.ts';
import { Ornaments, SLOTS } from './ornaments.ts';
import { Chase } from './chase.ts';
import { activeRipples, cueLength, herd, prologue, prologueCam, pulse, TRAIL_DT, warp, type Cue } from './cue.ts';
import { buildSnow, buildTree, digitPoints, wordPoints, STAR_Y, WATER_Y } from './particles.ts';
import { ConstellationRibbons } from './ribbons.ts';
import { digitVert, pointFrag, RISE, snowFrag, snowVert, treeVert } from './shaders/points.ts';
import { PhotoWall } from './photos.ts';
import { Prelude } from './prelude.ts';
import { Governor, isMobile, lower, MIN_FRAME_MS, pickTier, pixelRatio, type Quality, type Tier, TIERS } from './quality.ts';

const BURST_S = 1.3;
const GATHER_S = 2.2;
const FRAME_Z = -6;
const DIGIT_N = 2600;
const MIRROR = 1; // 倒影用的图层

/** 开场各段的时刻，秒。改这里就能调节奏 */
export const STORY = {
  box: [0, 1.3],
  run: [0.5, 4.3],
  shatter: [4.3, 5.4],
  flake: [5.0, 6.2],
  /** 炸散、盘旋上升、泼成树，细分见 shaders/points.ts 的 RISE */
  rise: 7.6,
  /** 第一批粒子到顶、星星亮，然后往下泼 */
  star: 7.6 + RISE.top,
  tree: [7.6 + RISE.top, 7.6 + RISE.end],
  /** 光落稳以后，一颗光绕着树飞上去，正好和镜头一起到星星 */
  thread: [14.5, 18.5],
  tour: [15.5, 20.5],
  end: 20.7,
} as const;

export type Hit = { type: 'star' } | { type: 'photo'; id: string } | { type: 'charm'; slot: number } | { type: 'meteor' } | { type: 'tree' } | null;

const approach = (from: number, to: number, step: number) => (from < to ? Math.min(to, from + step) : Math.max(to, from - step));
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => ((x = clamp01(x)), x * x * (3 - 2 * x));
const seg = (t: number, [a, b]: readonly [number, number]) => clamp01((t - a) / (b - a));

const splitToneShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 s = texture2D(tDiffuse, vUv);
      vec3 c = s.rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      /* 轻度电影分离色调：冷青蓝暗部 + 暖琥珀高光 + 极淡暗角 */
      vec3 shadowTint = vec3(0.94, 0.98, 1.06);
      vec3 highTint = vec3(1.04, 1.0, 0.95);
      c *= mix(shadowTint, highTint, smoothstep(0.08, 0.65, l));
      float d = length(vUv - 0.5);
      c *= 1.0 - smoothstep(0.45, 0.92, d) * 0.14;
      gl_FragColor = vec4(c, s.a);
    }
  `,
};

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 160);
  readonly photos: PhotoWall;
  readonly meteor = new Meteor();
  readonly governor = new Governor();
  tier: Tier;
  onStarLit: (() => void) | null = null;
  /** 显卡中断（手机切后台、显存不够）和恢复时通知外面 */
  onLost: ((lost: boolean) => void) | null = null;
  /** 开场演到某一段时通知外面配声音和字幕 */
  onBeat: ((beat: 'deer' | 'shatter' | 'flake' | 'tree' | 'end') => void) | null = null;

  /** 烟花点燃时通知外面放声音：几秒后绽放、多大 */
  onFirework: ((delay: number, size: number) => void) | null = null;
  /** 有歌时开场跟着歌走：卡点表，和歌现在放到第几秒（没在放就是 null） */
  cue: Cue | null = null;
  clock: (() => number | null) | null = null;

  private scene = new THREE.Scene();
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private gradePass: ShaderPass;
  private mirror: THREE.WebGLRenderTarget;
  private backdrop: Backdrop;
  private works: Fireworks;
  /** 树旁边那两个大字在湖里的倒影 */
  readonly echo = new Echo(MIRROR);
  /** 字现在有没有露出来 */
  wordsOn = false;
  private orn: Ornaments;
  private fx: Prelude;
  private chase: Chase;
  private ribbons: ConstellationRibbons;
  private godRays: GodRays;
  private herd = new Herd();
  private auroraA = new THREE.Color();
  private auroraB = new THREE.Color();
  private tree: THREE.Points;
  /** 小鹿专用的一层粒子，只在小鹿出场时画，补密度 */
  private deerMore: THREE.Points;
  private moreTotal: number;
  private galaxyMap: GalaxyMap | null;
  private gas: THREE.Mesh;
  private dust: THREE.Mesh;
  private photoStars: PhotoStars;
  private snow: THREE.Points;
  private digits: THREE.Points;
  private total: number;
  private snowTotal: number;

  /** 粒子、烟花、挂件共用这一组 uniform */
  private u = {
    uTime: { value: 0 },
    uBox: { value: 1 }, uShatter: { value: 0 }, uFlake: { value: 0 }, uRise: { value: 0 }, uThread: { value: 0 }, uTree: { value: 0 }, uSpin: { value: 0 },
    uDeerPos: { value: new THREE.Vector3(-2.6, WATER_Y, 0) }, uHerd: { value: null as THREE.Texture | null }, uHeart: { value: new THREE.Vector4() }, uDense: { value: 1 }, uFill: { value: 1 }, uTrail: { value: 1 },
    uProgress: { value: 0 }, uDir: { value: 1 }, uFrame: { value: 0 }, uRot: { value: 0 }, uSize: { value: 1 }, uSoft: { value: 0 },
    uFlash: { value: 0 }, uDim: { value: 0 }, uReflect: { value: 0 }, uWater: { value: WATER_Y }, uBlack: { value: 0 }, uFrameZ: { value: FRAME_Z }, uQuietOn: { value: 0 }, uQuiet: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uRect: { value: new THREE.Vector2(1, 1) }, uRectC: { value: new THREE.Vector2() },
    uPal: { value: Array.from({ length: 8 }, () => new THREE.Color()) },
    uMix: { value: 1 }, uShow: { value: 0 }, uScale: { value: 2 }, uBeat: { value: 0 }, uBoxY: { value: 0 }, uLid: { value: 0 }, uLidOpen: { value: 0 }, uOnly: { value: 0 },
    uCurl: { value: 1 }, uNameScale: { value: 1 }, uFocusDist: { value: 14 }, uDof: { value: 1 }, uCamVel: { value: new THREE.Vector2() }, uLean: { value: 0.2 }, uFar: { value: 1 },
    uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uAudioTreble: { value: 0 },
  };

  private target = { progress: 0, frame: 0, show: 0, heart: 0 };
  private heart = 0;
  private starHot = 0;
  private starHover = 0;
  private want = { pal: Array.from({ length: 8 }, () => new THREE.Color()), aA: new THREE.Color(), aB: new THREE.Color(), top: new THREE.Color(), low: new THREE.Color(), star: new THREE.Color() };
  private now = { aA: new THREE.Color(), aB: new THREE.Color(), star: new THREE.Color() };
  private starPending = false;

  private story = -1;
  /** 开场已经演了几秒（真实时间）；有卡点表时 story 由它换算出来 */
  private real = 0;
  private waited = 0;
  private beat = 0;
  /** 烟花编排：到点就放 */
  private queue: { at: number; x: number; y: number; shell: Shell; hue?: number; scale: number }[] = [];
  private ambient = 8;

  private letter = 0;
  private letterOn = false;
  hover: Hit = null;

  private pendingRot = 0;
  private vel = 0;
  private lastInput = -1;
  private digitSets: Record<string, Float32Array>;
  private last = 0;
  private raf = 0;
  private v = new THREE.Vector3();

  /** 拍照亭开启时节流渲染并按需关闭背景 Bloom，保护 iOS Safari 显存与帧率 */
  boothActive = false;
  boothTreeBg = false;
  readonly treeBgCanvas = document.createElement('canvas');
  private boothAcc = 0;
  private audioLevel = { bass: 0, mid: 0, treble: 0 };

  constructor(canvas: HTMLCanvasElement, theme: ThemeId, topper: Topper) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.autoClear = false;
    this.tier = pickTier(this.renderer.getContext());
    const big = this.tier === 'high';

    this.total = TIERS[this.tier].particles;
    this.snowTotal = TIERS[this.tier].snow;

    this.mirror = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.backdrop = new Backdrop(this.renderer, big, this.mirror.texture);

    const d = buildTree(this.total);
    const g = new THREE.BufferGeometry();
    const attr = (name: string, arr: Float32Array, n: number) => g.setAttribute(name, new THREE.BufferAttribute(arr, n));
    attr('position', d.tree, 3);
    attr('aFlake', d.flake, 3);
    attr('aGalaxy', d.galaxy, 3);
    attr('aBox', d.box, 3);
    attr('aFrame', d.frame, 3);
    attr('aSkinP', d.skinP, 4);
    attr('aSkinN', d.skinN, 3);
    attr('aSkinB', d.skinB, 4);
    attr('aColor', d.color, 3);
    attr('aRand', d.rand, 4);
    attr('aMeta', d.meta, 3);
    attr('aExtra', d.extra, 3);
    this.tree = this.points(g, treeVert);
    this.tree.renderOrder = 0;

    this.moreTotal = Math.round(this.total * DEER_MORE);
    const dm = buildTree(this.moreTotal);
    const mg = new THREE.BufferGeometry();
    for (const [name, arr, n] of [['position', dm.tree, 3], ['aFlake', dm.flake, 3], ['aGalaxy', dm.galaxy, 3], ['aBox', dm.box, 3], ['aFrame', dm.frame, 3], ['aSkinP', dm.skinP, 4], ['aSkinN', dm.skinN, 3], ['aSkinB', dm.skinB, 4], ['aColor', dm.color, 3], ['aRand', dm.rand, 4], ['aMeta', dm.meta, 3], ['aExtra', dm.extra, 3]] as const) {
      mg.setAttribute(name, new THREE.BufferAttribute(arr, n));
    }
    this.deerMore = this.points(mg, treeVert, pointFrag, { uOnly: { value: 1 } });
    this.deerMore.renderOrder = 0;
    this.deerMore.visible = false;

    const s = buildSnow(this.snowTotal);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(s.pos, 3));
    sg.setAttribute('aMeta', new THREE.BufferAttribute(s.meta, 4));
    this.snow = this.points(sg, snowVert, snowFrag);
    this.snow.renderOrder = 6;

    this.digitSets = { '3': digitPoints('3', DIGIT_N), '2': digitPoints('2', DIGIT_N), '1': digitPoints('1', DIGIT_N) };
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DIGIT_N * 3), 3));
    dg.setAttribute('aTo', new THREE.BufferAttribute(new Float32Array(DIGIT_N * 3), 3));
    dg.setAttribute('aRand', new THREE.BufferAttribute(Float32Array.from({ length: DIGIT_N * 4 }, Math.random), 4));
    this.digits = this.points(dg, digitVert);
    this.digits.renderOrder = 8;

    this.works = new Fireworks(this.u);
    this.works.points.renderOrder = -7;
    this.orn = new Ornaments(this.u, pointFrag);
    this.fx = new Prelude(this.u, pointFrag);
    this.chase = new Chase(this.u, pointFrag);
    this.ribbons = new ConstellationRibbons(this.u);
    this.godRays = new GodRays();

    // 手机显卡弱，银河的图案先画好；电脑上现算，近看更细
    this.galaxyMap = isMobile() ? new GalaxyMap() : null;
    this.galaxyMap?.bake(this.renderer);
    this.gas = galaxyGas(this.u, this.galaxyMap?.tex);
    this.dust = galaxyDust(this.u, this.galaxyMap?.tex);
    this.photoStars = new PhotoStars(this.u, SLOTS);
    this.scene.add(this.dust, this.photoStars.points);
    this.scene.add(this.gas, this.backdrop.mesh, this.echo.mesh, this.works.points, this.orn.core, this.godRays.boxMesh, this.godRays.starMesh, this.tree, this.deerMore, this.orn.balls, this.orn.comet, this.fx.points, this.chase.frost, this.chase.points, this.ribbons.mesh, this.orn.star, this.orn.starFlare, this.orn.flakeFlare, this.snow, this.digits);
    for (const o of [this.tree, this.deerMore, this.works.points, this.orn.comet, this.fx.points, this.chase.points, this.ribbons.mesh]) o.layers.enable(MIRROR);

    this.photos = new PhotoWall(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()), big ? 1080 : 800);
    this.photos.scene.add(this.meteor.mesh);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.62, 0.78);
    this.composer.addPass(this.bloom);
    this.gradePass = new ShaderPass(splitToneShader);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());

    this.setTheme(theme, true);
    this.setTopper(topper, true);
    this.u.uHerd.value = this.herd.tex;
    this.placeHerd(0);
    this.applyTier();
    addEventListener('resize', () => this.resize());
    canvas.addEventListener('webglcontextlost', () => this.onLost?.(true));
    // three 自己的恢复先跑完，再把只画过一次的背景补上
    canvas.addEventListener('webglcontextrestored', () => {
      this.governor.hold(5);
      this.backdrop.bake(this.renderer);
      this.galaxyMap?.bake(this.renderer);
      this.resize();
      this.onLost?.(false);
    });
  }

  private points(g: THREE.BufferGeometry, vertexShader: string, fragmentShader = pointFrag, own: Record<string, THREE.IUniform> = {}) {
    const p = new THREE.Points(
      g,
      new THREE.ShaderMaterial({ uniforms: { ...this.u, ...own }, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true }),
    );
    p.frustumCulled = false;
    return p;
  }

  // ---------- 对外动作 ----------

  /** 打开礼物：小鹿、雪花、圣诞树依次登场 */
  openGift() {
    this.governor.hold(5);
    this.story = 0;
    this.real = 0;
    this.waited = 0;
    this.beat = 0;
  }
  get telling() {
    return this.story >= 0;
  }
  skipStory() {
    if (this.story < 0) return;
    this.story = STORY.end;
    this.real = this.length;
    this.u.uFlash.value = 0.35;
  }
  /** 背景音乐放不出来时退回不卡点的 20 秒开场 */
  dropCue() {
    if (!this.cue) return;
    this.cue = null;
    this.pro = null;
    this.u.uBoxY.value = 0;
    this.u.uLid.value = 0;
    this.u.uLidOpen.value = 0;
    this.u.uBeat.value = 0;
    if (this.story >= 0) this.story = Math.min(this.real, STORY.end);
  }
  /** 回到礼物盒，再看一遍 */
  replay() {
    this.photos.zoom(null);
    this.openLetter(false);
    this.queue = [];
    this.u.uProgress.value = this.target.progress = 0;
    this.u.uRot.value %= Math.PI * 2;
    this.openGift();
  }

  burst() {
    this.setProgressTarget(1);
  }
  gather() {
    this.setProgressTarget(0);
    if (this.u.uProgress.value > 0) this.starPending = true;
  }
  private setProgressTarget(t: 0 | 1) {
    this.target.progress = t;
    // 在两端切换节奏曲线不会有任何位移，可以立即生效
    const p = this.u.uProgress.value;
    if (p === 0 || p === 1) this.u.uDir.value = t === 1 ? 0 : 1;
  }
  get settled() {
    return this.u.uProgress.value === this.target.progress;
  }

  rotate(angle: number) {
    this.pendingRot += angle;
    this.lastInput = this.u.uTime.value;
  }

  setTheme(id: ThemeId, now = false) {
    const t = THEMES[id];
    const w = this.want;
    t.particles.forEach((c, i) => w.pal[i]!.set(c));
    w.aA.set(t.aurora[0]);
    w.aB.set(t.aurora[1]);
    w.top.set(t.sky[0]);
    w.low.set(t.sky[1]);
    w.star.set(t.star);
    if (now) this.blendTheme(1);
  }
  private blendTheme(k: number) {
    const w = this.want;
    this.u.uPal.value.forEach((c, i) => c.lerp(w.pal[i]!, k));
    this.now.aA.lerp(w.aA, k);
    this.now.aB.lerp(w.aB, k);
    this.now.star.lerp(w.star, k);
    this.backdrop.u.uSkyTop.value.lerp(w.top, k);
    this.backdrop.u.uSkyLow.value.lerp(w.low, k);
  }

  setTopper(t: Topper, now = false) {
    this.target.heart = t === 'heart' ? 1 : 0;
    if (now) this.heart = this.target.heart;
  }

  /** 镜头推到树顶星前，信封从星星里飞出来（见 ui/envelope.ts） */
  openLetter(on: boolean) {
    this.letterOn = on;
    if (on) this.starHot = 0.8;
  }
  get letterOpen() {
    return this.letterOn;
  }

  /** 取景框：传入屏幕像素矩形，粒子会围上去 */
  setFrame(rect: DOMRect | null) {
    this.target.frame = rect ? 1 : 0;
    if (!rect) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const px = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * -FRAME_Z) / size.y;
    this.u.uRect.value.set((rect.width / 2) * px, (rect.height / 2) * px);
    this.u.uRectC.value.set((rect.x + rect.width / 2 - size.x / 2) * px, (size.y / 2 - rect.y - rect.height / 2) * px);
    this.u.uScale.value = Math.min(rect.width, rect.height) * px * 0.8;
  }

  digit(text: '3' | '2' | '1' | null) {
    if (!text) {
      this.target.show = 0;
      return;
    }
    const g = this.digits.geometry;
    const from = g.getAttribute('position') as THREE.BufferAttribute;
    const to = g.getAttribute('aTo') as THREE.BufferAttribute;
    if (this.u.uShow.value < 0.05) {
      // 第一个数字从四周聚过来
      for (let i = 0; i < DIGIT_N; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.7 + Math.random() * 0.5;
        from.setXYZ(i, Math.cos(a) * r, Math.sin(a) * r, 0);
      }
    } else from.copyArray(to.array as Float32Array);
    to.copyArray(this.digitSets[text]!);
    from.needsUpdate = to.needsUpdate = true;
    this.u.uMix.value = 0;
    this.target.show = 1;
  }

  /** 跳过并跳到指定开场时刻（章节进度条用） */
  seekStory(toReal: number) {
    if (this.story < 0) return;
    const clamped = Math.max(0, Math.min(this.length, toReal));
    this.real = clamped;
    this.waited = 0;
    const s = this.cue ? warp(this.cue, clamped) : clamped;
    this.story = s;
    const beats = [['deer', 0.7], ['shatter', STORY.shatter[0]], ['flake', STORY.flake[0] + 0.5], ['tree', STORY.rise], ['end', STORY.end]] as const;
    this.beat = 0;
    while (this.beat < beats.length - 1 && s >= beats[this.beat]![1]) this.beat++;
    this.queue = [];
    this.u.uFlash.value = 0.2;
  }
  get storyState(): { active: boolean; real: number; length: number; cue: Cue | null } {
    return { active: this.story >= 0, real: this.real, length: this.length, cue: this.cue };
  }
  /** 注入音频实时三频段能量（0..1），用于非首曲和日常看树时的微律动 */
  setAudioLevels(bass: number, mid: number, treble: number) {
    this.audioLevel.bass = bass;
    this.audioLevel.mid = mid;
    this.audioLevel.treble = treble;
  }
  /** 歌名那句粒子拼成的字（gift.ts 的 word） */
  setWord(text: string) {
    const pts = wordPoints(text, this.total);
    const g = this.tree.geometry;
    const at = g.getAttribute('aFlake') as THREE.BufferAttribute;
    const ex = g.getAttribute('aExtra') as THREE.BufferAttribute;
    for (let i = 0; i < this.total; i++) {
      at.setXYZ(i, pts[i * 5]!, pts[i * 5 + 1]!, pts[i * 5 + 2]!);
      ex.setX(i, pts[i * 5 + 3]!);
      ex.setZ(i, pts[i * 5 + 4]!);
    }
    at.needsUpdate = ex.needsUpdate = true;
  }

  flash() {
    this.u.uFlash.value = 1;
  }

  private ray(x: number, y: number, dist: number, out: THREE.Vector3) {
    out.set(x * 2 - 1, 1 - y * 2, 0.5).unproject(this.camera).sub(this.camera.position);
    const along = -out.clone().applyQuaternion(this.camera.quaternion.clone().invert()).z;
    return out.multiplyScalar(dist / along).add(this.camera.position);
  }

  /** 树旁边的字占的地方（屏幕比例坐标），烟花经过那里会暗下去 */
  quiet(rects: { x: number; y: number; w: number; h: number }[]) {
    (this.u.uQuiet.value as THREE.Vector4[]).forEach((v, i) => {
      const r = rects[i];
      if (r) v.set((r.x + r.w / 2) * 2 - 1, 1 - (r.y + r.h / 2) * 2, r.w, r.h);
      else v.set(0, 0, 0, 0);
    });
  }
  /** x、y 为屏幕比例坐标，0 到 1，左上角为原点 */
  firework(x: number, y: number, shell: Shell = SHELLS[Math.floor(Math.random() * SHELLS.length)]!, scale = 1, hue?: number, rise = y < 0.62) {
    // 放在树后的远处，和雪山同一层次
    const o = this.ray(x, Math.min(y, 0.6), this.camera.position.length() + 7, this.v.clone());
    const up = rise && this.u.uProgress.value < 0.5;
    this.works.launch(o, shell, scale * 1.45, up, WATER_Y, hue);
    this.onFirework?.(up ? 0.95 : 0, scale);
  }
  sparkle(at: THREE.Vector3) {
    this.works.launch(at.clone(), 'spark', 0.8, false, WATER_Y);
  }
  sparkleSlot(slot: number) {
    this.sparkle(this.orn.hook(slot, this.u.uRot.value, this.v));
  }
  sparkleAt(x: number, y: number) {
    this.sparkle(this.ray(x, y, this.camera.position.z - 1.5, this.v.clone()));
  }

  /** 按参考里的节奏放一场：左右交替，有心形收尾 */
  show() {
    const t = this.u.uTime.value;
    const list: [number, number, number, Shell, number, number][] = [
      [0.0, 0.2, 0.27, 'willow', 0, 1.05], [0.8, 0.86, 0.22, 'peony', 1, 0.75], [1.6, 0.83, 0.3, 'rings', 1, 1.05], [2.3, 0.14, 0.2, 'peony', 3, 0.8],
      [3.1, 0.25, 0.3, 'rings', 1, 0.95], [3.6, 0.84, 0.24, 'mum', 2, 1.1], [4.9, 0.12, 0.3, 'palm', 0, 1.05], [5.6, 0.9, 0.34, 'pearl', 4, 0.8],
      [6.3, 0.18, 0.24, 'heart', 2, 1.0], [6.9, 0.78, 0.26, 'mum', 0, 0.85], [7.6, 0.9, 0.2, 'willow', 5, 0.9],
    ];
    // 放着那首歌时，每一发都在拍子上炸开（升空约 0.95 秒），从下一小节第一拍起
    const now = this.cue && this.clock?.();
    let shift = (at: number) => at;
    if (this.cue && now != null) {
      const { at: b0, len } = this.cue.beat;
      const bar = b0 + Math.ceil((now + 1.1 - b0) / (len * 4)) * len * 4;
      shift = (at) => bar + Math.round(at / len) * len - 0.95 - now;
    }
    this.queue.push(...list.map(([at, x, y, shell, hue, scale]) => ({ at: t + shift(at), x, y, shell, hue, scale })));
  }

  // ---------- 点选 ----------

  /** 屏幕比例坐标处有什么；slack 是额外容差（像素），手势给大一点 */
  pick(x: number, y: number, slack: number): Hit {
    const px = x * innerWidth;
    const py = y * innerHeight;
    const e = this.u.uProgress.value;
    if (this.target.frame || this.telling) return null;
    if (e > 0.5) {
      const spin = this.u.uRot.value + this.u.uTime.value * 0.05;
      const star = this.photoStars.pick(px, py, this.camera, spin, this.photos.count, slack);
      if (star) {
        const id = this.photos.idAt(star.index);
        if (id) return { type: 'photo', id };
      }
      return this.meteor.hit(x, y, this.camera) ? { type: 'meteor' } : null;
    }
    const f = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    const at = (w: THREE.Vector3, r: number) => {
      const z = this.v.copy(w).applyMatrix4(this.camera.matrixWorldInverse).z;
      this.v.copy(w).project(this.camera);
      return Math.hypot((this.v.x * 0.5 + 0.5) * innerWidth - px, (0.5 - this.v.y * 0.5) * innerHeight - py) - (r * f) / -z;
    };
    const star = at(new THREE.Vector3(0, STAR_Y, 0), 0.46);
    if (star < slack * 1.2) return { type: 'star' };
    const owner = this.photos.slots();
    let best: Hit = null;
    let bestD = slack;
    const w = new THREE.Vector3();
    for (let i = 0; i < SLOTS; i++) {
      this.orn.hook(i, this.u.uRot.value, w);
      if (w.z < 0.15) continue;
      // 有照片的优先，空挂件只在正中时算
      const d = at(w, owner[i] ? 0.26 : 0.2) + (owner[i] ? 0 : slack * 0.6);
      if (d < bestD) {
        bestD = d;
        best = owner[i] ? { type: 'photo', id: owner[i]! } : { type: 'charm', slot: i };
      }
    }
    if (best) return best;
    // 树的轮廓
    this.v.set(0, TREE_Y0, 0).project(this.camera);
    const yb = (0.5 - this.v.y * 0.5) * innerHeight;
    this.v.set(0, STAR_Y, 0).project(this.camera);
    const yt = (0.5 - this.v.y * 0.5) * innerHeight;
    const h = (yb - py) / (yb - yt);
    const half = ((2.4 * (1 - h) + 0.1) * f) / this.camera.position.z;
    return h > -0.03 && h < 1 && Math.abs(px - innerWidth / 2) < half ? { type: 'tree' } : null;
  }

  // ---------- 帧循环 ----------

  /** 拆礼物之前就把小鹿那段要用的东西备好 */
  prepare(c: Cue) {
    this.chase.setCue(c);
  }

  start() {
    const loop = (ms: number) => {
      this.raf = requestAnimationFrame(loop);
      if (this.calm && this.last && ms >= this.last && ms - this.last < MIN_FRAME_MS) return;
      const raw = this.last ? (ms - this.last) / 1000 : 1 / 60;
      this.last = ms;
      // 显卡中断时先停着，歌还在走，恢复后会自己追上
      if (this.renderer.getContext().isContextLost()) return;
      const bgFps = this.boothActive ? TIERS[this.tier].boothBgFps : 0;
      if (bgFps > 0) {
        this.boothAcc += raw;
        if (this.boothAcc < 1 / bgFps) return;
        const dt = Math.min(this.boothAcc, 0.08);
        this.boothAcc = 0;
        this.step(dt);
        return;
      }
      this.boothAcc = 0;
      const verdict = this.governor.tick(raw, TIERS[this.tier].minFps);
      if (verdict !== 'ok') this.shiftQuality(verdict === 'down');
      this.step(Math.min(raw, 0.05));
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(loop);
  }

  /** 开场时间线：只由时刻 t 决定画面，所以可以跳过、重播、逐帧截图 */
  private tell(t: number) {
    const u = this.u;
    const S = STORY;
    u.uBox.value = 1 - ease(seg(t, S.box));
    u.uShatter.value = seg(t, S.shatter);
    u.uFlake.value = seg(t, S.flake);
    u.uRise.value = Math.min(RISE.end, Math.max(0, t - S.rise));
    u.uTree.value = seg(t, S.tree);
    u.uThread.value = Math.min(1.3, Math.max(0, (t - S.thread[0]) / (S.thread[1] - S.thread[0])));
    // 光往上盘的时候背景慢慢暗下去，好让泼下来的光亮得起来；落到水面那一下再亮回来
    this.hush = 0.55 * ease((t - S.rise - 0.6) / 2.6) * (1 - ease((t - S.star - RISE.pour + 0.1) / 0.8));
    // 字从侧面转过来、正对着停住
    u.uSpin.value = -0.6 * (1 - ease(seg(t, [S.flake[0], 6.3])));
    this.pan = storyPan(t);
    this.backdrop.u.uMoon.value = 1 - ease(seg(t, [5.2, 7]));
    const beats = [['deer', 0.7], ['shatter', S.shatter[0]], ['flake', S.flake[0] + 0.5], ['tree', S.rise], ['end', S.end]] as const;
    while (this.beat < beats.length && t >= beats[this.beat]![1]) this.onBeat?.(beats[this.beat++]![0]);
  }
  private pan = -0.62;
  private hush = 0;

  /** 两只小鹿摆好姿势写进贴图；有歌时按歌的秒数，没有就按 STORY 的秒数 */
  private placeHerd(t: number) {
    const u = this.u;
    if (this.cue && this.story >= 0) {
      u.uTrail.value = 0.32;
      const h = herd(this.cue, this.real, TRAIL);
      h.deer.forEach((d, i) => this.herd.set(i, d, h.trail[i]!));
      u.uHeart.value.set(...h.heart);
      u.uDeerPos.value.set(...h.center);
      return;
    }
    // 没有歌：20 秒的版本，两只并排在地上跑
    u.uTrail.value = 1;
    const go = ease(seg(t, [0.9, 1.7])) * (1 - ease(seg(t, [4.2, 4.8])));
    const x = (q: number) => -3.1 + 2.9 * ease(seg(q, STORY.run));
    const drift = (q: number) => storyPan(q) * 14 * 0.9;
    const deer = (i: number, q: number): DeerState => ({
      x: x(q) + i * 2.6, y: WATER_Y, z: i ? -2.6 : 0, yaw: 0, pitch: 0, scale: i ? 1.72 : 2.2,
      phase: q * (i ? 1.45 : 1.32) + i * 0.37, stand: 0, bow: 0, go, roll: 0, fly: 0, look: 0, t: q, seed: i * 1.7,
    });
    for (const i of [0, 1]) {
      const trail = Array.from({ length: TRAIL }, (_, k): [number, number, number] => {
        const d = deer(i, Math.max(0, t - k * TRAIL_DT));
        return [d.x - (drift(t) - drift(t - k * TRAIL_DT)), d.y, d.z];
      });
      this.herd.set(i, deer(i, t), trail);
    }
    u.uHeart.value.set(0, 0, 0, 0);
    u.uDeerPos.value.set(x(t) + 1.3, WATER_Y, -1.3);
  }
  /** 有歌时序幕的几样东西（压暗、盒子浮起、孤星、背景退），见 cue.ts */
  private pro: ReturnType<typeof prologue> | null = null;

  private get length() {
    return this.cue ? cueLength(this.cue) : STORY.end;
  }
  /** 跟着歌的进度走，帧率抖动时平滑地追；歌卡住就等，等太久就不等了 */
  private follow(dt: number) {
    const c = this.cue && this.clock?.();
    const at = c == null || !this.cue ? null : c - this.cue.start;
    // 歌没在放，或者没跳到开场那一段：开头等一会儿，再不来就按自己的钟演
    if (at == null || at < -0.5) {
      if (this.cue && this.real < 0.05 && (this.waited += dt) < 2.5) return this.real;
      return this.real + dt;
    }
    this.waited = 0;
    const next = this.real + dt;
    const err = at - next;
    return Math.abs(err) > 0.25 ? Math.max(this.real, at) : next + err * 0.15;
  }

  step(dt: number) {
    const u = this.u;
    const b = this.backdrop.u;
    const t = this.target;
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    u.uTime.value = b.uTime.value = u.uTime.value + dt;
    const time = u.uTime.value;

    if (this.story >= 0) {
      const was = this.story;
      this.real = this.follow(dt);
      this.story = this.cue ? Math.max(was, warp(this.cue, this.real)) : this.real;
      if (this.real >= this.length) this.story = STORY.end;
      const s = Math.min(this.story, STORY.end);
      const hit = this.cue ? pulse(this.cue, this.real) : null;
      u.uBeat.value = hit?.beat ?? 0;
      if (hit && hit.flash > u.uFlash.value) u.uFlash.value = hit.flash;
      if (hit && hit.star > this.starHot) this.starHot = hit.star;
      this.pro = this.cue ? prologue(this.cue, this.real) : null;
      if (this.cue) {
        this.fx.setCue(this.cue);
        this.chase.setCue(this.cue);
      }
      this.tell(s);
      if (this.pro) this.pan = this.pro.pan;
      u.uBoxY.value = this.pro?.boxY ?? 0;
      u.uLid.value = this.pro?.lid ?? 0;
      u.uLidOpen.value = this.pro?.lidOpen ?? 0;
      // 有歌时小鹿按真实时间迈腿，跑得再久步子也不会变慢
      if (u.uTree.value < 1 || u.uShatter.value < 1) this.placeHerd(s);
      if (was < STORY.star && s >= STORY.star) {
        this.starHot = 1;
        this.onStarLit?.();
      }
      if (was < STORY.thread[1] && s >= STORY.thread[1] && s < STORY.end) this.starHot = Math.max(this.starHot, 0.3);
      if (this.story >= STORY.end) {
        this.story = -1;
        this.pro = null;
        u.uBeat.value = 0;
        u.uLid.value = 0;
        u.uLidOpen.value = 0;
        this.show();
        this.ambient = 13;
      }
    }

    const before = u.uProgress.value;
    const burst = t.progress === 1;
    const frameTarget = this.boothTreeBg ? 0 : t.frame;
    u.uProgress.value = approach(before, t.progress, dt / (burst ? BURST_S : GATHER_S));
    u.uDir.value = approach(u.uDir.value, burst ? 0 : 1, dt / 0.4);
    u.uFrame.value = approach(u.uFrame.value, frameTarget, dt / (frameTarget ? 0.55 : 0.8));
    u.uShow.value = approach(u.uShow.value, t.show, dt / 0.25);
    u.uMix.value = approach(u.uMix.value, 1, dt / 0.55);
    this.heart += (t.heart - this.heart) * k(5);
    b.uBlack.value += (frameTarget - b.uBlack.value) * k(frameTarget ? 5 : 1.8);
    u.uBlack.value = b.uBlack.value;
    if (this.pro) b.uBlack.value = Math.max(b.uBlack.value, this.pro.dark);
    if (this.story < 0) this.hush = 0;
    b.uBlack.value = Math.max(b.uBlack.value, this.hush);
    u.uFlash.value *= Math.exp(-dt * 5);
    this.starHot *= Math.exp(-dt * (this.hush > 0.3 ? 3.4 : 1.6));
    const liveAudio = this.story < 0 || !this.cue ? 1 : 0.15;
    u.uAudioBass.value += (this.audioLevel.bass * liveAudio - u.uAudioBass.value) * k(10);
    u.uAudioMid.value += (this.audioLevel.mid * liveAudio - u.uAudioMid.value) * k(6);
    u.uAudioTreble.value += (this.audioLevel.treble * liveAudio - u.uAudioTreble.value) * k(12);
    const open = this.photos.zoomed ? 1 : 0;
    u.uDim.value += (open - u.uDim.value) * k(6);
    b.uDim.value = Math.max(u.uDim.value, this.letter * 0.55);
    this.letter = approach(this.letter, this.letterOn ? 1 : 0, dt / 1.5);
    this.blendTheme(k(3));
    if (this.story < 0) b.uMoon.value += ((this.u.uTree.value > 0 ? 0 : 1) - b.uMoon.value) * k(1);

    const e = u.uProgress.value;
    if (this.starPending && e === 0 && t.frame === 0 && u.uFrame.value < 0.1) {
      this.starPending = false;
      this.starHot = 1;
      this.onStarLit?.();
    }

    // 烟花
    u.uQuietOn.value = approach(u.uQuietOn.value, this.story < 0 && u.uTree.value === 1 && !t.frame && e < 0.1 ? 1 : 0, dt / 1.2);
    while (this.queue.length && this.queue[0]!.at <= time) {
      const q = this.queue.shift()!;
      if (!t.frame && !this.letterOn && e < 0.5) this.firework(q.x, q.y, q.shell, q.scale, q.hue);
    }
    if (u.uTree.value === 1 && this.story < 0 && !this.queue.length && !t.frame && !open && !this.letterOn && e < 0.1 && (this.ambient -= dt) < 0) {
      this.ambient = 5 + Math.random() * 6;
      const left = Math.random() < 0.5;
      this.firework((left ? 0.08 : 0.74) + Math.random() * 0.18, 0.18 + Math.random() * 0.18, undefined, 0.7 + Math.random() * 0.35);
    }
    this.works.update();
    b.uFwLight.value.copy(this.works.light);

    // 旋转：输入先平滑吃掉，松手后带惯性，另外始终缓慢自转
    const take = this.pendingRot * k(14);
    this.pendingRot -= take;
    if (time - this.lastInput < 0.12) this.vel += (THREE.MathUtils.clamp(take / Math.max(dt, 1e-3), -2.6, 2.6) - this.vel) * k(12);
    else {
      u.uRot.value += this.vel * dt;
      this.vel *= Math.exp(-dt * 1.7);
    }
    const aiming = this.hover && this.hover.type !== 'tree';
    u.uRot.value += take + (open || aiming || this.letterOn ? 0 : 0.1) * dt;

    const free = Math.max(0, 1 - u.uFrame.value * 2.5);
    const shown = free * ease((u.uTree.value - 0.75) * 4) * (1 - this.letter * 0.8);
    this.placeCamera(dt);

    // 挂件里有照片的带呼吸光，手指着的更亮
    const owner = this.photos.slots();
    const hv = this.hover;
    for (let i = 0; i < SLOTS; i++) {
      const on = (hv?.type === 'photo' && owner[i] === hv.id) || (hv?.type === 'charm' && hv.slot === i);
      this.orn.setGlow(i, (owner[i] ? 1 : 0) + (on ? 1.5 : 0));
    }
    this.starHover += ((hv?.type === 'star' ? 1 : 0) - this.starHover) * k(9);
    const flake = Math.exp(-(((this.story - 5.75) / 0.35) ** 2)) * 0.5 + Math.exp(-(((this.story - STORY.rise - 0.05) / 0.16) ** 2)) * 1.1 + (this.story > 5.8 && this.story < STORY.rise ? 0.12 : 0);
    this.orn.update(time, {
      shown: ease(u.uTree.value * 12) * free * (1 - ease(e * 5)),
      hot: this.starHot, hover: this.starHover, dim: u.uDim.value, heart: this.heart,
      flake: this.story >= 0 ? flake : 0, gold: this.now.star, near: ease(this.letter * 1.6 - 0.6),
      lone: this.pro?.lone ?? 0,
    });
    const spin = u.uRot.value + time * 0.05;
    this.photoStars.hoverIndex = e > 0.5 && hv?.type === 'photo' ? this.photos.indexOf(hv.id) : -1;
    this.photos.update({
      dt,
      time,
      rot: u.uRot.value,
      e,
      shown,
      camera: this.camera,
      hover: hv?.type === 'photo' ? hv.id : null,
      starPos: (i, out) => this.photoStars.worldPos(i, spin, out),
    });
    this.meteor.update(dt, time, e > 0.95 && t.progress === 1 && !open && !t.frame, this.camera);

    const tier = TIERS[this.tier];
    this.setDraw();
    const useBloom = tier.bloom > 0 && !(this.boothActive && this.tier !== 'high');
    this.bloom.enabled = useBloom;
    this.gradePass.enabled = useBloom;
    this.u.uSoft.value = useBloom ? 0 : 1;
    this.u.uCurl.value = tier.curl ? 1 : 0;
    this.u.uDof.value = tier.dof ? 1 : 0;
    this.bloom.strength = tier.bloom * (1 - 0.65 * u.uFrame.value);

    // 光泼到水面以后，贴着湖面往外荡开一圈柔光
    const wash = this.story >= 0 && this.story < STORY.end ? this.story - STORY.star - RISE.pour : -1;
    (b.uRing.value as THREE.Vector3).set(
      0.8 + 9.5 * (1 - Math.exp(-Math.max(0, wash + 0.2) * 0.85)),
      wash > -0.2 ? 0.34 * ease((wash + 0.2) / 0.3) * Math.exp(-Math.max(0, wash) * 1.25) : 0,
      this.story >= 0 ? 0.2 * ease((wash + 1.5) / 1.4) * (1 - ease(wash / 0.9)) : 0,
    );
    // 物理水波纹传递给湖面着色器（最多 8 个活跃波源）
    const rpUniform = b.uRipples.value as THREE.Vector4[];
    const ripples = this.cue && this.story >= 0 ? activeRipples(this.cue, this.real) : [];
    for (let i = 0; i < 8; i++) {
      const rp = ripples[i];
      if (rp) rpUniform[i]!.set(rp[0], rp[1], rp[2], rp[3]);
      else rpUniform[i]!.set(0, 0, 0, 0);
    }

    b.uPan.value = this.pan;
    // 湖水就在脚下，流得比远处的山快，和小鹿的步子、脚印一个速度（见 cue.ts 的 driftAt、placeHerd 的 drift）
    b.uFlow.value = this.pan * (this.cue ? 2 : 0.9);
    // 月亮很远：小鹿跑多久它都只挪原来那一点，不会跑到画面中间挡住雪花
    b.uMoonPan.value = Math.min(0, this.pan);
    const up = ease(e);
    this.gas.visible = e > 0.4;
    this.dust.visible = e > 0.4;
    this.photoStars.count = this.photos.count;
    b.uLift.value = up * 0.95;
    b.uSpace.value = up * 0.9;
    const songAt = this.pro && this.cue ? this.real + this.cue.start : null;
    this.fx.update(songAt, tier.ribbons);
    this.chase.update(songAt, b.uHoofs.value as THREE.Vector4[]);
    if (this.cue) this.ribbons.setCue(this.cue);
    this.ribbons.update(songAt, tier.ribbons && this.cue != null);
    // 体积光束：主盒掀盖/炸开瞬间与树顶星点亮
    const burstAmt = this.cue && songAt != null && this.cue.fx.burst != null
      ? Math.max(0, 1 - Math.abs(songAt - this.cue.fx.burst - 0.35) / 1.8) * 0.65
      : u.uBox.value * (1 - u.uBox.value) * 1.4;
    const boxRay = (u.uLidOpen.value * 0.3 + burstAmt + u.uLid.value * 0.6) * (1 - u.uTree.value);
    const starRay = (this.starHot * 0.65 + (this.pro?.lone ?? 0) * 0.14) * (1 - e) * (1 - this.letter * 0.85);
    this.godRays.update(time, u.uBoxY.value, boxRay, starRay, this.camera, this.now.star);

    const r = this.renderer;
    // 序幕里极光先暗着，小鹿跑起来后慢慢亮过平时；平时随中频音乐轻呼吸
    const ag = (this.pro?.aurora ?? 1) * (1 + u.uAudioMid.value * 0.28) * (1 - this.hush * 0.7) * (1 + (wash > 0 ? 0.45 * ease(wash / 0.5) * Math.exp(-wash * 1.2) : 0));
    this.backdrop.render(r, this.camera, this.auroraA.copy(this.now.aA).multiplyScalar(ag), this.auroraB.copy(this.now.aB).multiplyScalar(ag));
    this.echo.update(dt, this.wordsOn && this.story < 0, this.camera, this.backdrop.u.uLift.value);
    this.renderMirror(e);
    r.setRenderTarget(null);
    if (this.bloom.enabled) this.composer.render(dt);
    else {
      r.clear();
      r.render(this.scene, this.camera);
    }
    r.render(this.photos.scene, this.camera);
    if (this.boothTreeBg && this.boothActive) this.snapshotTreeBg();
  }
  private snapshotTreeBg() {
    const src = this.renderer.domElement;
    if (!src.width || !src.height) return;
    const w = Math.min(480, src.width);
    const h = Math.max(1, Math.round((src.height * w) / src.width));
    if (this.treeBgCanvas.width !== w || this.treeBgCanvas.height !== h) {
      this.treeBgCanvas.width = w;
      this.treeBgCanvas.height = h;
    }
    this.treeBgCanvas.getContext('2d')?.drawImage(src, 0, 0, w, h);
  }

  /** 倒影：把发光的东西上下翻过来画到小图上，湖面再按波纹取样 */
  private renderMirror(e: number) {
    const r = this.renderer;
    r.setRenderTarget(this.mirror);
    r.setClearColor(0, 0);
    r.clear();
    if (e > 0.6 || this.u.uFrame.value > 0.6) return;
    const u = this.u;
    const size = u.uSize.value;
    u.uReflect.value = 1;
    u.uSize.value = size * this.mirrorScale;
    this.camera.layers.set(MIRROR);
    const g = this.tree.geometry;
    g.setDrawRange(0, Math.round(Math.min(this.total, TIERS[this.tier].particles) * 0.4));
    this.deerMore.geometry.setDrawRange(0, Math.round(Math.min(this.moreTotal, TIERS[this.tier].particles * DEER_MORE) * 0.4));
    r.render(this.scene, this.camera);
    this.camera.layers.set(0);
    u.uReflect.value = 0;
    u.uSize.value = size;
    this.setDraw();
  }
  private mirrorScale = 0.5;
  /** 散成银河时镜头离多远，见 galaxyView */
  private galaxyDist = 11.8;
  /** 银河立起来多少，0 是平的，1 是竖直的 */
  get galaxyLean() {
    return Math.sin(this.u.uLean.value);
  }

  private pose = { y: 0, z: 0, look: 0, x: 0, ax: 0, az: 0, fov: 42, roll: 0 };
  private poseVel = { y: 0, z: 0, look: 0, x: 0, ax: 0, az: 0, fov: 0, roll: 0 };
  private springTo(key: keyof typeof this.pose, goal: number, omega: number, dt: number) {
    const x = this.pose[key];
    const v = this.poseVel[key];
    const f = 1 + 2 * dt * omega;
    const oo = omega * omega;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const det = f + hhoo;
    this.pose[key] = (f * x + dt * v + hhoo * goal) / det;
    this.poseVel[key] = (v + hoo * (goal - x)) / det;
  }
  private placeCamera(dt: number) {
    const tan = Math.tan(THREE.MathUtils.degToRad(42 / 2));
    const a = this.camera.aspect;
    const time = this.u.uTime.value;
    const pc = this.story >= 0 && this.cue ? prologueCam(this.cue, this.real + 0.25) : null;
    // 竖屏不够宽时整个退远，礼物、姜饼人和两只小鹿都露全
    const fit = pc && pc.half > 0 ? pc.half / (tan * a) + 1 : 0;
    const D = Math.max(13.9, 3.1 / (tan * a), fit);
    const eye = WATER_Y + 0.115 * D;
    // 地平线落在画面六成高处
    const wide = { y: eye, z: D, look: eye + 0.061 * D };
    const near = Math.max(1, 0.62 / a);
    let want = wide;
    let side = 0;
    let aimX = 0;
    let aimZ = 0;
    let wantFov = 42;
    let wantRoll = 0;
    if (pc) {
      // 竖屏本来就窄，推近和左右移都收着点，免得小鹿出画
      const narrow = Math.min(1, a);
      want = { y: wide.y + pc.y, z: Math.max(fit, wide.z * (pc.z < 1 ? 1 - (1 - pc.z) * narrow : pc.z)), look: wide.look + pc.look };
      side = pc.x * narrow;
      aimX = side * 0.7;
      const k = pc.sky;
      if (k && k.w > 0) {
        // 天上：对着一个点，从给定的方向看；竖屏退远一点，好把整个星座框进来
        const r = Math.max(k.r, k.fit / (2 * tan * a));
        const ce = Math.cos(k.el);
        // 竖屏退得远，仰拍的机位会钻到水面下，湖面就画花了：最低贴着水面
        const eye = [k.at[0] - Math.sin(k.az) * ce * r, Math.max(WATER_Y + 0.45, k.at[1] - Math.sin(k.el) * r), k.at[2] + Math.cos(k.az) * ce * r];
        const w = k.w;
        want = { y: want.y + (eye[1]! - want.y) * w, z: want.z + (eye[2]! - want.z) * w, look: want.look + (k.at[1] - want.look) * w };
        side += (eye[0]! - side) * w;
        aimX += (k.at[0] - aimX) * w;
        aimZ = k.at[2] * w;
        wantFov = 42 + (k.fov - 42) * w;
        wantRoll = k.roll;
      }
    } else if (this.story >= STORY.rise && this.story < STORY.tour[0]) {
      // 跟着光核升到树顶近处，再跟着裙摆往下走，落水时拉远，露出整棵树
      const q = this.story + 0.2 - STORY.rise;
      const F = Math.min(1, Math.max(0, (q - RISE.top) / RISE.pour));
      const inK = ease((q - 0.9) / (RISE.top - 0.9)) * (1 - ease((q - RISE.top - RISE.pour * 0.93) / 1.15));
      // 裙摆多宽就至少退多远，竖屏不会把它切掉
      const z = Math.max(wide.z * (0.62 + 0.2 * F), (2.5 * Math.pow(F, 0.86) + 0.55) / (tan * a) + 1.2);
      const look = 1.75 - 2.35 * F;
      want = { y: wide.y + (0.5 - 1.5 * F - wide.y) * inK, z: wide.z + (Math.min(wide.z, z) - wide.z) * inK, look: wide.look + (look - wide.look) * inK };
    } else if (this.story >= STORY.tour[0] && this.story < STORY.end) {
      // 推近看挂饰，升到星星前，再退回全景
      const keys: [number, number, number, number][] = [
        [0, wide.y, wide.z, wide.look], [1.3, -0.6, 7.4 * near, -0.5], [2.2, 1.3, 5.2 * near, 1.5], [3.0, 3.5, 3.1 * near, 3.08], [3.6, 3.45, 3.0 * near, 3.12], [5.0, wide.y, wide.z, wide.look],
      ];
      const t = Math.min(this.story + 0.25 - STORY.tour[0], 4.99);
      const i = keys.findIndex((q, j) => j < keys.length - 1 && t >= q[0] && t < keys[j + 1]![0]);
      const [p, q] = [keys[Math.max(0, i)]!, keys[Math.max(0, i) + 1]!];
      const f = ease((t - p[0]) / (q[0] - p[0])) * 0.6 + ((t - p[0]) / (q[0] - p[0])) * 0.4;
      want = { y: p[1] + (q[1] - p[1]) * f, z: p[2] + (q[2] - p[2]) * f, look: p[3] + (q[3] - p[3]) * f };
    }
    const px0 = this.pose.x;
    const py0 = this.pose.y;
    if (!this.pose.z) {
      this.pose = { y: want.y, z: want.z, look: want.look, x: side, ax: aimX, az: aimZ, fov: wantFov, roll: wantRoll };
      this.poseVel = { y: 0, z: 0, look: 0, x: 0, ax: 0, az: 0, fov: 0, roll: 0 };
    } else {
      // 机位与注视点分别用临界阻尼二阶弹簧平滑（注视点响应略快，带来跟拍提前量）
      this.springTo('x', side, 4.8, dt);
      this.springTo('y', want.y, 4.8, dt);
      this.springTo('z', want.z, 4.8, dt);
      this.springTo('look', want.look, 6.0, dt);
      this.springTo('ax', aimX, 6.0, dt);
      this.springTo('az', aimZ, 6.0, dt);
      this.springTo('fov', wantFov, 4.2, dt);
      this.springTo('roll', wantRoll, 5.2, dt);
    }
    const invDt = 1 / Math.max(1e-3, dt);
    this.u.uCamVel.value.set((this.pose.x - px0) * invDt * 0.16, (this.pose.y - py0) * invDt * 0.16);

    let { y, z, look } = this.pose;
    const e = ease(this.u.uProgress.value);
    y += (0.9 - y) * e;
    z += (this.galaxyDist - z) * e;
    look += (0.2 - look) * e;
    const l = ease(this.letter);
    const L = 0.46 / (0.81 * tan * Math.min(1, a));
    y += (STAR_Y - 0.02 - y) * l;
    z += (L - z) * l;
    look += (STAR_Y - 0.02 - look) * l;
    y += Math.sin(time * 0.22) * 0.08 * (1 - l);
    const targetFov = this.pose.fov * (1 - l) + 42 * l;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    this.u.uFocusDist.value = Math.max(2, Math.hypot(this.pose.x - this.pose.ax, y - look, z - this.pose.az));
    const roll = this.pose.roll * (1 - l) * (1 - e);
    this.camera.up.set(-Math.sin(roll), Math.cos(roll), 0);
    this.camera.position.set(Math.sin(time * 0.13) * 0.12 * (1 - l) + this.pose.x, y, z);
    this.camera.lookAt(this.pose.ax * (1 - l), look, this.pose.az * (1 - l));
    this.camera.updateMatrixWorld();
  }

  /** 拍照时粒子数大幅收敛，保持取景框干净不刺眼（选“粒子圣诞树”背景时保持完整树与雪） */
  private setDraw() {
    const q = TIERS[this.tier];
    const framing = !!(this.target.frame && !this.boothTreeBg);
    const half = framing ? 0.08 : 1;
    const drawn = Math.min(this.total, Math.round(q.particles * half));
    this.tree.geometry.setDrawRange(0, drawn);
    const more = Math.min(this.moreTotal, Math.round(q.particles * DEER_MORE * half));
    this.deerMore.geometry.setDrawRange(0, more);
    this.deerMore.visible = this.story >= 0 && this.u.uBox.value < 1 && (this.u.uShatter.value < 1 || (this.u.uTree.value > 0 && this.u.uTree.value < 1));
    // 粒子少的档位要补多少亮度：点已经画大了（uFill），面积补掉的那部分先扣除，不然会糊成一团白
    const lack = this.deerMore.visible ? (TIERS.high.particles * (1 + DEER_MORE)) / Math.max(1, drawn + more) : TIERS.high.particles / Math.max(1, drawn);
    this.u.uDense.value = Math.max(1, lack / FILL[this.tier] ** 2);
    this.snow.geometry.setDrawRange(0, framing ? 0 : Math.min(this.snowTotal, Math.round(q.snow * half)));
  }

  /** 高刷新率屏幕上只画一半的帧：开着摄像头时把显卡让给手势识别，手机上省电 */
  calm = isMobile();
  /** 清晰度打几折；只有带不动时才会小于 1 */
  scale = 1;
  private prevQuality: Quality | null = null;
  private shiftQuality(down: boolean) {
    const now: Quality = { tier: this.tier, scale: this.scale };
    const next = down ? lower(now) : this.prevQuality;
    this.prevQuality = down && next ? now : null;
    if (!next) return;
    this.tier = next.tier;
    this.scale = next.scale;
    this.applyTier();
  }

  private applyTier() {
    const q = TIERS[this.tier];
    this.bloom.enabled = q.bloom > 0;
    this.gradePass.enabled = q.bloom > 0;
    this.u.uSoft.value = q.bloom > 0 ? 0 : 1;
    this.u.uCurl.value = q.curl ? 1 : 0;
    this.u.uDof.value = q.dof ? 1 : 0;
    this.resize();
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    const pr = pixelRatio(w, h, devicePixelRatio || 1, { tier: this.tier, scale: this.scale });
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    // 柔光本来就是糊的，用一半大小算，看不出差别
    this.bloom.setSize((w * pr) / 2, (h * pr) / 2);
    this.mirrorScale = this.tier === 'high' ? 0.5 : 0.35;
    this.mirror.setSize(Math.max(2, Math.round(w * pr * this.mirrorScale)), Math.max(2, Math.round(h * pr * this.mirrorScale)));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pose.z = 0;
    const g = galaxyView(this.camera.aspect, Math.tan(THREE.MathUtils.degToRad(42 / 2)));
    this.galaxyDist = g.dist;
    this.u.uLean.value = g.lean;
    this.u.uFar.value = g.far;
    this.photoStars.place(g.stars, g.lean);
    // 粒子拼的字：横屏放大撑住画面，竖屏收窄不贴边
    this.u.uNameScale.value = Math.min(1.4, 0.72 + this.camera.aspect * 0.43);
    // 点的大小按画布高度换算；粒子少的档位画大一点来补密度
    const fill = FILL[this.tier];
    this.u.uFill.value = fill;
    const f = (h * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.u.uSize.value = f * 0.024 * fill;
  }
}
const TREE_Y0 = -2.8;
/** 粒子少的档位，点画大几倍 */
const FILL: Record<Tier, number> = { high: 1, mid: 1.3, low: 2 };
/** 小鹿专用粒子是树粒子的几成 */
const DEER_MORE = 0.8;
/** 没有歌时背景向后退：先加速，化雪时慢慢停住 */
function storyPan(t: number) {
  const go = (x: number) => (x < 1 ? (x * x) / 2 : x - 0.5);
  const drive = go(clamp01((t - 0.6) / 0.8) + Math.max(0, t - 1.4) / 0.8);
  const total = go(1 + (4.4 - 1.4) / 0.8);
  return -0.62 + 0.62 * Math.min(1, drive / total);
}
