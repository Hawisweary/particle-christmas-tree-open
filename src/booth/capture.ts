import type { World } from '../scene/world.ts';
import type { Camera } from '../input/camera.ts';
import type { Audio } from '../audio.ts';
import type { Focus } from '../scene/photos.ts';
import type { Cursor, Feedback, PenMode } from '../input/interpreter.ts';
import { store } from '../state.ts';
import { OneEuroVec2 } from '../utils/oneEuro.ts';
import { $, fitRect, place, toast, wait } from '../ui/dom.ts';
import { HINTS } from '../ui/hud.ts';
import { savePhoto, saveVideo } from '../ui/save.ts';
import { bgImage } from './bg.ts';
import { Body } from './body.ts';
import { mirrorMask, type Mask } from './cam.ts';
import { getCustomLut, parseCubeLut, setCustomLut } from './luts.ts';
import type { SavedEdit } from '../storage.ts';
import { canRecord, encodeFrames, Recorder, startFramePump } from './record.ts';
import { compose, cropTo, toPng, toSocialBlob, type Shot, type Texts } from './compose.ts';
import { Editor } from './editor.ts';
import { FaceTracker, paintProp, type Face } from './face.ts';
import { drawTip, Live, type Ink } from './live.ts';
import {
  BADGES, BGS, BRUSHES, CAPTION_FONTS, cells, copyLook, DATE_STYLES, FACEFX, FILTERS, FXS, MOVES, newLook, PENS, PRESETS, PROPS, resize, shotCount, SIZES, STICKERS, STYLES,
  type BadgeKind, type Bg, type BrushKind, type CaptionFont, type DateStyle, type FaceFx, type Filter, type Fx, type Look, type Move, type Prop, type Size, type StickerKind, type Style,
} from './options.ts';
import { drawStroke, hitStroke, Sparks } from './pen.ts';
import { say } from './say.ts';
import { drawSticker, RATIO } from './stickers.ts';

/** 原始画面最长边，够四格长条打印用 */
const RAW_MAX = 2000;

export const currentTexts = (look?: Look): Texts => {
  const s = store.settings;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    title: s.title,
    message: look?.caption ?? '',
    signature: s.signature,
    date: s.showDate ? `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}` : '',
    captionFont: look?.captionFont,
    dateStyle: look?.dateStyle,
  };
};

const POSE_PROMPTS = ['比个耶 ✌️', '歪头笑一下 😊', '轻轻托脸', '眨个眼 😉'];

const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as T[];
const narrow = () => innerWidth <= 820;
const CSS_FILTER: Record<Filter, string> = {
  none: '',
  film: 'sepia(.28) saturate(1.15) contrast(1.05)',
  cool: 'saturate(.9) hue-rotate(8deg) brightness(1.03)',
  dream: 'brightness(1.1) saturate(1.05) contrast(.94)',
  mono: 'grayscale(1) contrast(1.1)',
  portra: 'contrast(1.04) saturate(1.08) sepia(.12) brightness(1.04)',
  cinestill: 'contrast(1.12) saturate(1.18) hue-rotate(-6deg)',
  fuji: 'contrast(1.02) saturate(1.05) brightness(1.05) hue-rotate(4deg)',
  hp5: 'grayscale(1) contrast(1.18) brightness(.98)',
  custom: '',
};

export interface BoothDeps {
  world: World;
  camera: Camera;
  audio: Audio;
  /** video：录的视频，这时 blob 是它的封面 */
  onHang: (blob: Blob, focus: Focus, edit?: SavedEdit, video?: Blob, hasMic?: boolean) => Promise<boolean>;
  /** 在上传的照片里找脸、抠人像 */
  analyze: (img: HTMLCanvasElement) => Promise<{ faces: Face[]; mask: Mask | null }>;
  /** 写字模式开关，告诉手势识别把食指当笔 */
  onWriting: (on: boolean) => void;
  /** 落笔方式：伸食指写 / 捏合写 */
  onPenMode: (m: PenMode) => void;
  /** 人脸和抠图模型是否已加载 */
  modelsReady: () => boolean;
  /** 按需加载/开关 478 点 FaceLandmarker（3D 专业模式） */
  loadFace3d: () => Promise<boolean>;
  face3dReady: () => boolean;
  face3dEnabled: () => boolean;
  setFace3d: (on: boolean) => void;
  /** 自适应录屏码率（bps） */
  videoBitrate: () => number;
}

/**
 * Photobooth：取景框里实时看到道具、特效、相框和写的字；倒计时、连拍，再装饰。
 * 成片交给 onHang 挂到树上。
 */
export class Booth {
  private look: Look = newLook();
  private history: Look[] = [];
  private shots: Shot[] = [];
  private fromUpload = false;
  /** 每次进出都加一，旧流程里的 await 回来后发现不一致就自行停止 */
  private session = 0;
  private thumbKey = '';
  private queued = 0;
  private editor: Editor;
  private live: Live;
  private faces = new FaceTracker();
  private t0 = performance.now();
  private sawFace: boolean | null = null;
  private setupSince = 0;

  // ---- 抠图、身体特效、录视频 ----
  private body = new Body();
  /** 最新的实时抠图（摄像头原方向，没镜像） */
  private mask: Mask | null = null;
  private maskAt = 0;
  private mode: 'photo' | 'video' = 'photo';
  private vidDur: 3 | 5 | 10 = 5;
  private boomerang = false;
  private ringLight = false;
  private pickSix = true;
  private pickPool: Shot[] = [];
  private pickOrder: number[] = [];
  private pickUrls: string[] = [];
  private comparing = false;
  private drawerOpen = false;
  private activePreset = '';
  private selectedSlot: number | null = null;
  private face3dLoading = false;
  private stopPump: (() => void) | null = null;
  private clipBuf: HTMLCanvasElement[] = [];
  private clipTimer = 0;
  private rec = new Recorder();
  private recording = false;
  private saving = false;
  private video: { blob: Blob; url: string; ext: string; hasMic: boolean } | null = null;
  private micOn: boolean = (() => {
    try {
      return localStorage.getItem('booth.micOn') !== '0';
    } catch {
      return true;
    }
  })();
  private closeRecAudio: (() => void) | null = null;

  // ---- 写字 ----
  private writing = false;
  private pen: string = PENS[0];
  private penSmooth = new OneEuroVec2({ minCutoff: 2.6, beta: 0.018 });
  private penPendingAt: number | null = null;
  private penMode: PenMode = (() => {
    try {
      return localStorage.getItem('booth.penMode') === 'point' ? 'point' : 'pinch';
    } catch {
      return 'pinch';
    }
  })();
  private ink: Ink = { stroke: null, tip: null, sparks: new Sparks() };
  private stroking: 'hand' | 'pointer' | null = null;
  /** 手势给的笔尖目标（屏幕比例），逐帧追过去 */
  private handPen: Feedback['pen'] = null;
  private handPenAt = 0;

  private d: BoothDeps;

  constructor(deps: BoothDeps) {
    this.d = deps;
    this.d.onPenMode(this.penMode);
    this.editor = new Editor(() => this.remember());
    this.live = new Live(deps.camera.video);

    for (const host of document.querySelectorAll<HTMLElement>('[data-group]')) this.build(host);
    $('setup-go').addEventListener('click', () => void this.shoot());
    document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => this.setMode(b.dataset.mode as 'photo' | 'video')),
    );
    $('setup-exit').addEventListener('click', () => this.exit());
    $('preview-ok').addEventListener('click', () => void this.confirm());
    $('preview-retake').addEventListener('click', () => this.retake());
    $('preview-save').addEventListener('click', () => {
      if (this.saving) return;
      const btn = $<HTMLButtonElement>('preview-save');
      const label = $('preview-save-label');
      this.saving = true;
      btn.disabled = true;
      label.textContent = this.video ? '正在保存…' : '正在生成…';
      const job = this.video ? saveVideo(this.video.blob, this.video.ext) : this.export().then((b) => savePhoto(b, 'png'));
      void job
        .catch((e) => {
          console.error(e);
          toast('保存失败，请再试一次');
        })
        .finally(() => {
          this.saving = false;
          btn.disabled = false;
          label.textContent = this.video ? '保存视频' : '保存';
        });
    });
    $('preview-share').addEventListener('click', () => {
      if (this.saving || this.video) return;
      const btn = $<HTMLButtonElement>('preview-share');
      this.saving = true;
      btn.disabled = true;
      btn.textContent = '生成中…';
      void toSocialBlob(compose(this.shots, this.snapshot(), currentTexts(this.look), store.settings.theme))
        .then((b) => savePhoto(b, 'jpg'))
        .catch((e) => {
          console.error(e);
          toast('生成社交版失败，请再试一次');
        })
        .finally(() => {
          this.saving = false;
          btn.disabled = false;
          btn.textContent = '社交版';
        });
    });
    $('preview-4cut').addEventListener('click', () => void this.exportDynamic4Cut());
    $('preview-live').addEventListener('click', () => void this.exportLiveLoop());
    // 全屏可收起工具栏与底栏快捷操作
    $('drawer-toggle').addEventListener('click', () => this.setDrawer(!this.drawerOpen));
    $('qb-drawer').addEventListener('click', () => this.setDrawer(!this.drawerOpen));
    $('qb-exit').addEventListener('click', () => this.exit());
    $('qb-mode').addEventListener('click', () => this.setMode(this.mode === 'video' ? 'photo' : 'video'));
    $('qb-shoot').addEventListener('click', () => void this.shoot());
    $('qb-retake').addEventListener('click', () => this.retake());
    $('qb-save').addEventListener('click', () => $('preview-save').click());
    $('qb-ok').addEventListener('click', () => void this.confirm());
    // 按住对比原图
    const cmp = $('preview-compare');
    const setCmp = (on: boolean) => {
      if (this.comparing === on) return;
      this.comparing = on;
      this.paint();
    };
    cmp.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      setCmp(true);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) cmp.addEventListener(ev, () => setCmp(false));
    // 视频预览静音试听开关（开启时压低网页背景音乐，避免叠音）
    const unmute = $('preview-unmute');
    unmute.addEventListener('click', () => {
      const pv = $<HTMLVideoElement>('preview-video');
      pv.muted = !pv.muted;
      unmute.setAttribute('aria-pressed', String(!pv.muted));
      unmute.textContent = pv.muted ? '🔇 试听' : '🔊 静音';
      this.d.audio.setDuck(!pv.muted);
      void pv.play().catch(() => {});
    });
    // 录视频麦克风开关
    document.querySelectorAll<HTMLElement>('[data-mic-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        this.micOn = !this.micOn;
        try {
          localStorage.setItem('booth.micOn', this.micOn ? '1' : '0');
        } catch {
          /* 无痕模式可能禁用 */
        }
        this.refresh();
      }),
    );
    // 屏幕补光开关 & 连拍 6 选 4 开关
    document.querySelectorAll<HTMLElement>('[data-ringlight-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        this.ringLight = !this.ringLight;
        this.refresh();
      }),
    );
    document.querySelectorAll<HTMLElement>('[data-pick6-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        this.pickSix = !this.pickSix;
        this.refresh();
      }),
    );
    // 导入本地 .cube 胶片 LUT
    const cubeInput = $<HTMLInputElement>('cube-file');
    document.querySelectorAll<HTMLElement>('[data-cube-import]').forEach((b) =>
      b.addEventListener('click', () => cubeInput.click()),
    );
    cubeInput.addEventListener('change', async () => {
      const f = cubeInput.files?.[0];
      cubeInput.value = '';
      if (!f) return;
      try {
        const parsed = parseCubeLut(await f.text());
        const name = f.name.replace(/\.cube$/i, '').slice(0, 18);
        setCustomLut(name, parsed.size, parsed.data);
        this.change((l) => (l.filter = 'custom'));
        toast(`已导入 LUT「${name}」（${parsed.size}³）`, 3200);
      } catch (e) {
        console.warn(e);
        toast(`.cube 解析失败：${e instanceof Error ? e.message : '格式不支持'}`, 4500);
      }
    });
    // 连拍 6 选 4 按钮
    $('picker-retake').addEventListener('click', () => {
      this.closePicker();
      this.enter(true);
    });
    $('picker-ok').addEventListener('click', () => {
      if (this.pickOrder.length !== 4) return;
      this.shots = this.pickOrder.map((idx) => this.pickPool[idx]!);
      this.closePicker();
      this.preview();
    });
    // 可自由开/关的 3D 专业模式（FaceLandmarker：478 点拓扑网格、3D 姿态轴、表情互动）
    document.querySelectorAll<HTMLButtonElement>('[data-face3d-toggle]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (this.face3dLoading) return;
        if (this.d.face3dReady()) {
          const next = !this.d.face3dEnabled();
          this.d.setFace3d(next);
          toast(next ? '已开启 3D 专业模式（可开网格线/调灵敏度）' : '已关闭 3D 专业模式，切回轻量追踪', 2800);
          this.refresh();
          return;
        }
        if (!this.d.modelsReady()) return toast('请先开启摄像头加载基础识别模型');
        this.face3dLoading = true;
        this.refresh();
        const ok = await this.d.loadFace3d();
        this.face3dLoading = false;
        toast(ok ? '已开启 3D 专业模式（可再点一次随时关闭）' : '3D 人脸模型暂未就绪（请先运行 npm run models）', 4500);
        this.refresh();
      }),
    );
    // 强度滑杆（磨皮 / 冷暖肤色 / 瘦脸 / 大眼 / 小鼻 / 滤镜 / 颗粒 / 色散 / 暗角 / 音乐音量 / 表情灵敏度）
    document.querySelectorAll<HTMLInputElement>('input[data-range]').forEach((input) => {
      const key = input.dataset.range as 'beautyAmt' | 'filterAmt' | 'grainAmt' | 'vignetteAmt' | 'skinTone' | 'slimFace' | 'bigEye' | 'slimNose' | 'chromaAmt' | 'musicVol' | 'exprSens';
      input.addEventListener('input', () => {
        const val = Number(input.value);
        if (key === 'musicVol') {
          this.d.audio.setMixVolume(val / 100);
        } else if (key === 'skinTone') {
          this.look.skinTone = (val - 50) / 50;
        } else if (key === 'exprSens') {
          this.look.exprSens = val / 100;
        } else {
          this.look[key] = val / 100;
          if (key === 'beautyAmt' && this.look.beautyAmt > 0 && !this.look.beauty) this.look.beauty = true;
        }
        document.querySelectorAll<HTMLInputElement>(`input[data-range="${key}"]`).forEach((el) => {
          if (el !== input) el.value = input.value;
        });
        this.refresh();
        if (store.screen === 'preview') this.render();
      });
    });
    // 底栏自定义短句
    const capIn = $<HTMLInputElement>('caption-input');
    capIn.addEventListener('input', () => {
      this.look.caption = capIn.value;
      if (store.screen === 'preview') this.render();
    });
    // 单格重拍
    $('preview-retake-slot').addEventListener('click', () => {
      if (this.selectedSlot != null) void this.retakeSlot(this.selectedSlot);
    });
    this.editor.onEmpty = (cx, cy) => {
      if (store.screen !== 'preview' || this.video || this.writing || shotCount(this.look.size) <= 1) return;
      const r = this.editor.box;
      const L = SIZES[this.look.size];
      const fx = ((cx - r.x) / r.width) * L.w;
      const fy = ((cy - r.y) / r.height) * L.h;
      const idx = cells(this.look.size).findIndex((c) => fx >= c.x && fx <= c.x + c.w && fy >= c.y && fy <= c.y + c.h);
      this.selectedSlot = idx >= 0 ? idx : null;
      this.editor.touch();
      this.refreshSlotBtn();
    };
    $('preview-exit').addEventListener('click', () => this.exit());
    $('preview-undo').addEventListener('click', () => this.undo());
    $<HTMLFormElement>('say').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('say-text');
      if (this.say(input.value)) input.value = '';
    });
    document.querySelectorAll<HTMLElement>('#say-examples button').forEach((b) => b.addEventListener('click', () => this.say(b.textContent!)));
    for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) {
      sheet.querySelectorAll<HTMLElement>('.tabs button[data-tab]').forEach((b) => b.addEventListener('click', () => this.tab(sheet, b.dataset.tab!)));
      this.tab(sheet, sheet.dataset.tab!);
    }
    document.querySelectorAll('[data-more-toggle]').forEach((b) => b.addEventListener('click', () => this.setMore(!this.more)));
    document.querySelectorAll('[data-pen-toggle]').forEach((b) => b.addEventListener('click', () => this.setWriting(!this.writing)));
    document.querySelectorAll('[data-pen-undo]').forEach((b) => b.addEventListener('click', () => this.inkEdit((l) => l.strokes.pop())));
    document.querySelectorAll('[data-pen-clear]').forEach((b) => b.addEventListener('click', () => this.inkEdit((l) => (l.strokes = []))));

    // 写字：鼠标或手指直接在取景框、预览图上写
    const vf = $('vf-over');
    let vfId: number | null = null;
    vf.addEventListener('pointerdown', (e) => {
      if (!this.writing || store.screen !== 'setup' || vfId !== null) return;
      vfId = e.pointerId;
      vf.setPointerCapture(e.pointerId);
      this.pointerPen('down', e.clientX, e.clientY);
    });
    vf.addEventListener('pointermove', (e) => e.pointerId === vfId && this.pointerPen('move', e.clientX, e.clientY));
    const up = (e: PointerEvent) => {
      if (e.pointerId !== vfId) return;
      vfId = null;
      this.pointerPen('up', e.clientX, e.clientY);
    };
    vf.addEventListener('pointerup', up);
    vf.addEventListener('pointercancel', up);
    this.editor.overlay = (g, r) => {
      const L = SIZES[this.look.size];
      g.scale(r.width / L.w, r.height / L.h);
      if (this.selectedSlot != null && store.screen === 'preview' && !this.video && shotCount(this.look.size) > 1) {
        const c = cells(this.look.size)[this.selectedSlot];
        if (c) {
          g.save();
          g.strokeStyle = '#ffd27a';
          g.lineWidth = 8;
          g.strokeRect(c.x + 4, c.y + 4, c.w - 8, c.h - 8);
          g.restore();
        }
      }
      if (this.ink.stroke) drawStroke(g, this.ink.stroke, L.w, L.h, this.look.strokes.length + 1);
      this.ink.sparks.draw(g, Math.min(L.w, L.h));
      if (this.ink.tip) drawTip(g, this.ink.tip, L.w, L.h);
    };

    addEventListener('resize', () => this.layout());
    addEventListener('keydown', (e) => {
      if (store.screen !== 'preview' || e.target instanceof HTMLInputElement) return;
      const s = this.editor.selected;
      if (s && (e.key === 'Delete' || e.key === 'Backspace')) this.editor.remove(s.id);
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') this.undo();
    });
  }

  get active() {
    return store.screen === 'setup' || store.screen === 'countdown' || store.screen === 'preview';
  }
  /** 取景框里要不要找脸 */
  get wantsFaces() {
    return store.screen === 'setup' || store.screen === 'countdown';
  }
  /** 要不要抠人像：换背景、美颜、身体特效开着时 */
  get wantsMask() {
    const l = this.look;
    return this.wantsFaces && !!this.live.fx && (l.bg !== 'none' || l.move !== 'none' || l.beauty);
  }
  private get clock() {
    return (performance.now() - this.t0) / 1000;
  }

  // ---------- 选项按钮 ----------

  private build(host: HTMLElement) {
    const button = (label: string, group: string, value: string, on: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset[group] = value;
      b.append(Object.assign(document.createElement('span'), { textContent: label }));
      b.addEventListener('click', on);
      host.append(b);
      return b;
    };
    const icon = (b: HTMLElement, draw: (g: CanvasRenderingContext2D) => void, size = 88) => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d')!;
      g.translate(size / 2, size / 2);
      draw(g);
      b.prepend(c);
    };
    switch (host.dataset.group) {
      case 'size':
        for (const v of keys(SIZES)) {
          const d = SIZES[v];
          const b = button(d.name, 'size', v, () => this.change((l) => resize(l, v)));
          const i = document.createElement('i');
          const k = 26 / Math.max(d.w, d.h);
          i.style.cssText = `width:${d.w * k}px;height:${d.h * k}px;grid-template:repeat(${d.rows},1fr)/repeat(${d.cols},1fr)`;
          for (let n = 0; n < d.rows * d.cols; n++) i.append(document.createElement('em'));
          b.prepend(i);
          b.title = d.note;
        }
        break;
      case 'style':
        for (const v of keys(STYLES)) button(STYLES[v], 'style', v, () => this.change((l) => (l.style = v)));
        break;
      case 'filter':
        for (const v of keys(FILTERS)) {
          const b = button(FILTERS[v], 'filter', v, () => this.change((l) => (l.filter = v)));
          if (v === 'custom') b.dataset.pro = '';
        }
        break;
      case 'wear':
        button('🧣 围巾', 'wear', 'scarf', () => this.change((l) => (l.scarf = !l.scarf)));
        button('👥 多人分工', 'autopair', '1', () => this.change((l) => (l.autoPair = !l.autoPair))).dataset.pro = '';
        break;
      case 'eyeLight':
        button('✨ 眼神光与提亮', 'eyelight', '1', () => this.change((l) => (l.eyeLight = !l.eyeLight)));
        break;
      case 'face3dOpts':
        button('😊 表情互动', 'reactions', '1', () => this.change((l) => (l.reactions = !l.reactions)));
        button('🕸 网格线与姿态', 'facemesh', '1', () => this.change((l) => (l.faceMesh = !l.faceMesh)));
        break;
      case 'badge':
        for (const v of keys(BADGES)) button(BADGES[v].name, 'badge', v, () => this.change((l) => (l.badge = v as BadgeKind)));
        break;
      case 'preset':
        for (const p of PRESETS) {
          button(p.name, 'preset', p.id, () => {
            this.activePreset = p.id;
            this.change((l) => Object.assign(l, p.patch, { fx: [...(p.patch.fx ?? l.fx)] }));
            toast(`已套用「${p.name}」配方`, 1500);
          });
        }
        break;
      case 'face':
        for (const v of keys(FACEFX)) {
          const b = button(FACEFX[v], 'face', v, () => this.change((l) => (l[v] = !l[v])));
          if (v !== 'makeup' && !this.live.fx) b.disabled = true;
        }
        break;
      case 'bg':
        for (const v of keys(BGS)) {
          const b = button(BGS[v], 'bg', v, () => this.change((l) => (l.bg = v)));
          b.prepend(bgIcon(v));
          if (v !== 'none' && !this.live.fx) b.disabled = true;
        }
        break;
      case 'move':
        for (const v of keys(MOVES)) {
          const b = button(MOVES[v], 'move', v, () => this.change((l) => (l.move = v)));
          if (v !== 'none' && !this.live.fx) b.disabled = true;
        }
        break;
      case 'fx':
        for (const v of keys(FXS)) button(FXS[v], 'fx', v, () => this.change((l) => (l.fx = l.fx.includes(v) ? l.fx.filter((f) => f !== v) : [...l.fx, v])));
        break;
      case 'props':
        for (const v of keys(PROPS)) {
          const b = button(PROPS[v], 'props', v, () => this.change((l) => (l.props = v)));
          icon(b, (g) => propIcon(g, v));
        }
        break;
      case 'pen':
        for (const c of PENS) {
          const b = button('', 'pen', c, () => {
            this.pen = c;
            this.setWriting(true);
          });
          b.style.setProperty('--ink', c);
          b.setAttribute('aria-label', '笔的颜色');
        }
        break;
      case 'penMode':
        for (const [v, label] of [['pinch', '🤏 捏合写'], ['point', '☝️ 伸食指写']] as const) {
          button(label, 'penMode', v, () => this.setPenMode(v));
        }
        break;
      case 'brush':
        for (const v of keys(BRUSHES)) {
          button(BRUSHES[v], 'brush', v, () => {
            this.look.brush = v as BrushKind;
            this.setWriting(true);
            this.refresh();
          });
        }
        break;
      case 'dateStyle':
        for (const v of keys(DATE_STYLES)) button(DATE_STYLES[v], 'dateStyle', v, () => this.change((l) => (l.dateStyle = v as DateStyle)));
        break;
      case 'captionFont':
        for (const v of keys(CAPTION_FONTS)) button(CAPTION_FONTS[v], 'captionFont', v, () => this.change((l) => (l.captionFont = v as CaptionFont)));
        break;
      case 'vidDur':
        for (const sec of [3, 5, 10] as const) {
          button(`${sec}s`, 'viddur', String(sec), () => {
            this.vidDur = sec;
            this.refresh();
          });
        }
        button('往返', 'boomerang', '1', () => {
          this.boomerang = !this.boomerang;
          this.refresh();
        });
        break;
      case 'sticker':
        for (const v of keys(STICKERS)) {
          const b = button(STICKERS[v], 'sticker', v, () => void this.editor.add(v));
          b.replaceChildren();
          icon(b, (g) => drawSticker(g, v, 72 / Math.max(1, RATIO[v])));
          b.title = STICKERS[v];
          b.setAttribute('aria-label', `贴${STICKERS[v]}`);
        }
    }
  }

  /** 手机上一次只露出一类；切到"写字"就直接能写 */
  private tab(sheet: HTMLElement, name: string) {
    sheet.dataset.tab = name;
    sheet.querySelectorAll<HTMLElement>('.tabs button[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === name)));
    // 只有眼前这张面板的标签决定写不写字
    const mine = (sheet.id === 'setup') === (store.screen !== 'preview');
    if (narrow() && this.active && mine) this.setWriting(name === 'draw');
    if (this.active) this.layout();
  }

  /** 平时只露出道具、背景、滤镜、贴纸；其余（index.html 里带 data-pro 的）点“更多”才出来 */
  private more = false;
  private setMore(on: boolean) {
    this.more = on;
    $('app').toggleAttribute('data-more', on);
    document.querySelectorAll('[data-more-toggle]').forEach((b) => {
      b.textContent = on ? '收起' : '更多';
      b.setAttribute('aria-pressed', String(on));
    });
    if (!on) {
      this.setWriting(false);
      for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) {
        if (sheet.querySelector(`.tabs [data-tab="${sheet.dataset.tab}"][data-pro]`)) this.tab(sheet, sheet.querySelector<HTMLElement>('.tabs button:not([data-pro])')!.dataset.tab!);
      }
    }
    this.layout();
  }

  private snapshot = (): Look => copyLook({ ...this.look, stickers: this.editor.stickers });
  private remember() {
    if (store.screen !== 'preview') return;
    this.history.push(this.snapshot());
    if (this.history.length > 40) this.history.shift();
    $<HTMLButtonElement>('preview-undo').disabled = false;
  }
  private undo() {
    const last = this.history.pop();
    if (!last) return;
    this.apply(last);
    $<HTMLButtonElement>('preview-undo').disabled = this.history.length === 0;
  }
  private apply(l: Look) {
    this.look = l;
    this.editor.set(l.stickers);
    this.refresh();
    this.render();
    this.layout();
  }
  private change(f: (l: Look) => void) {
    this.remember();
    f(this.look);
    this.refresh();
    if (store.screen === 'preview') this.render();
    this.layout();
  }

  /** 一句话修改；听懂了返回 true */
  say(text: string): boolean {
    const r = say(text, this.snapshot(), { faces: this.shots.some((s) => s.faces.length > 0) });
    $('say-reply').textContent = r.reply;
    $('say-reply').dataset.ok = String(r.ok);
    if (!r.ok) return false;
    if (r.undo) {
      this.undo();
      return true;
    }
    this.remember();
    if (r.theme) store.patch({ theme: r.theme });
    this.apply(r.look);
    return true;
  }

  // ---------- 拍照片还是录视频 ----------

  private setMode(m: 'photo' | 'video') {
    if (store.screen !== 'setup') return;
    if (m === 'video' && !canRecord()) {
      toast('这个浏览器录不了视频，换 Chrome 或 Safari 试试');
      return;
    }
    this.mode = m;
    if (m === 'video' && shotCount(this.look.size) > 1) {
      resize(this.look, 'polaroid');
      toast('录视频用单张的相框');
    }
    this.refresh();
    this.layout();
  }

  // ---------- 写字 ----------

  private setPenMode(m: PenMode) {
    this.penMode = m;
    try {
      localStorage.setItem('booth.penMode', m);
    } catch {
      /* 无痕模式存不了也没关系 */
    }
    this.d.onPenMode(m);
    if (this.stroking === 'hand') this.endStroke();
    this.penPendingAt = null;
    this.setWriting(true);
    $('hud-hint').textContent = this.penHint();
    toast(m === 'pinch' ? '🤏 捏合写：拇指和食指捏住就写，松开就停' : '☝️ 伸食指写：伸出食指就写，收起食指或张开手掌就停', 2600);
  }

  private penHint() {
    return this.penMode === 'pinch' ? '🤏 捏住就写\n松开就停笔' : '☝️ 伸出食指写字\n收起食指就停笔';
  }

  private setWriting(on: boolean) {
    if (on === this.writing) return this.refresh();
    this.writing = on;
    if (!on) this.endStroke();
    this.ink.tip = null;
    this.handPen = null;
    this.penPendingAt = null;
    this.live.writing = on;
    this.editor.writing = on;
    this.editor.pen = on ? (type, x, y) => this.pointerPen(type, x, y) : null;
    this.d.onWriting(on);
    $('hud-hint').textContent = on ? this.penHint() : HINTS[store.screen];
    this.refresh();
    this.editor.touch();
  }

  /** 屏幕坐标 → 成片比例坐标 */
  private toFrame(x: number, y: number): [number, number] {
    if (store.screen === 'preview') {
      const r = this.editor.box;
      return [(x - r.x) / r.width, (y - r.y) / r.height];
    }
    return this.live.toFrame(x, y);
  }

  private pointerPen(type: 'down' | 'move' | 'up', x: number, y: number) {
    if (type === 'up') {
      this.ink.tip = null;
      return this.endStroke();
    }
    const [fx, fy] = this.toFrame(x, y);
    this.ink.tip = { x: fx, y: fy, down: true, color: this.look.brush === 'eraser' ? '#ffffff' : this.pen };
    this.stroking = 'pointer';
    this.addPoint(fx, fy);
  }

  /** 手势识别每次出结果时调用 */
  handFeedback(p: Feedback['pen']) {
    this.handPen = this.writing && (store.screen === 'setup' || store.screen === 'preview') ? p : null;
    if (this.handPen) this.handPenAt = performance.now();
  }

  private addPoint(x: number, y: number) {
    const L = SIZES[this.look.size];
    const u = Math.min(L.w, L.h);
    if (this.look.brush === 'eraser') {
      const r = u * 0.032;
      const idx = this.look.strokes.findIndex((st) => hitStroke(st, x * L.w, y * L.h, L.w, L.h, r));
      if (idx >= 0) this.inkEdit((l) => l.strokes.splice(idx, 1));
      return;
    }
    const nowSec = performance.now() / 1000;
    const s = this.ink.stroke;
    if (!s) this.ink.stroke = { c: this.pen, p: [x, y], b: this.look.brush, t: [nowSec] };
    else {
      const [lx, ly] = [s.p[s.p.length - 2]!, s.p[s.p.length - 1]!];
      const d = Math.hypot((x - lx) * L.w, (y - ly) * L.h);
      if (d < u * 0.004) return;
      s.p.push(x, y);
      if (s.t) s.t.push(nowSec);
      if (s.p.length > 4000) this.endStroke();
    }
    if (this.look.brush === 'sparkler' || this.look.brush === 'neon') {
      this.ink.sparks.emit(x * L.w, y * L.h, this.pen, u, 2 + Math.round(Math.random() * 2));
    }
  }

  private endStroke() {
    const s = this.ink.stroke;
    this.ink.stroke = null;
    this.stroking = null;
    if (!s) return;
    // 只点了一下，也留一个点
    if (s.p.length === 2) {
      s.p.push(s.p[0]! + 0.0005, s.p[1]!);
      if (s.t) s.t.push((s.t[0] ?? 0) + 0.02);
    }
    this.inkEdit((l) => l.strokes.push(s));
  }

  private inkEdit(f: (l: Look) => void) {
    this.remember();
    f(this.look);
    if (store.screen === 'preview') this.render();
    this.editor.touch();
  }

  /** 抬笔前把 cut 秒之后记下的点去掉（收笔时手指弯回/张开带出的小尾巴），至少留一个点 */
  private trimStroke(cut: number) {
    const s = this.ink.stroke;
    if (!s?.t || s.t.length !== s.p.length / 2) return;
    let n = s.t.length;
    while (n > 1 && s.t[n - 1]! > cut) n--;
    s.t.length = n;
    s.p.length = n * 2;
  }

  /** 每帧：手势笔尖用 1€ Filter 追过去，落笔时一路记下点 */
  private penTick(_dt: number) {
    const p = this.handPen;
    if (!this.writing || store.screen === 'countdown') {
      if (this.stroking === 'hand') this.endStroke();
      this.penSmooth.reset();
      this.penPendingAt = null;
      return;
    }
    if (!p) {
      // 识别偶尔漏一两帧，笔不抬起来，接着写
      if (this.stroking === 'hand' && performance.now() - this.handPenAt < 200) return;
      if (this.stroking === 'hand') this.endStroke();
      if (this.stroking !== 'pointer') this.ink.tip = null;
      this.penSmooth.reset();
      this.penPendingAt = null;
      return;
    }
    if (this.stroking === 'pointer') return;
    const nowSec = performance.now() / 1000;
    const [rawX, rawY] = store.screen === 'setup' ? this.live.camToFrame(p.x, p.y) : [Math.max(0, Math.min(1, p.x)), Math.max(0, Math.min(1, p.y))];
    const [sx, sy] = this.penSmooth.filter(rawX * 1000, rawY * 1000, nowSec);
    const [x, y] = [sx / 1000, sy / 1000];
    this.ink.tip = { x, y, down: p.down && !p.pending, color: this.look.brush === 'eraser' ? '#ffffff' : this.pen };
    if (p.down && p.pending) {
      // 疑似要抬笔：先停住不记点，确认抬笔就不会多出一截
      if (this.penPendingAt === null) this.penPendingAt = nowSec;
      return;
    }
    if (p.down) {
      this.penPendingAt = null;
      this.stroking = 'hand';
      this.addPoint(x, y);
    } else if (this.stroking === 'hand') {
      // 食指写：去掉开始弯手指前那一小段；捏合写：去掉松开瞬间的最后一点
      const cut = this.penPendingAt !== null ? this.penPendingAt - 0.08 : nowSec - 0.05;
      this.trimStroke(cut);
      this.penPendingAt = null;
      this.endStroke();
    }
  }

  // ---------- 进出 ----------

  enter(keepInk = false) {
    this.session++;
    this.stopClip();
    this.stopPump?.();
    this.stopPump = null;
    this.fromUpload = false;
    this.selectedSlot = null;
    this.comparing = false;
    delete $('app').dataset.ringlight;
    delete $('app').dataset.drawer;
    $('pose-prompt').textContent = '';
    this.shots = [];
    this.penSmooth.reset();
    this.dropVideo();
    this.body.clear();
    this.reset(keepInk);
    this.faces.clear();
    this.sawFace = null;
    this.setupSince = performance.now();
    this.setDrawer(false);
    store.setScreen('setup');
    for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) this.tab(sheet, sheet.dataset.tab!);
    this.refresh();
    this.layout();
  }
  /** 新的一张从干净的画面开始；尺寸、风格、滤镜、道具和特效沿用上次的 */
  private reset(keepInk = false) {
    this.look = { ...this.look, stickers: [], strokes: keepInk ? this.look.strokes : [] };
    this.history = [];
    this.editor.set([]);
    this.ink.stroke = null;
    $<HTMLButtonElement>('preview-undo').disabled = true;
    $('say-reply').textContent = '';
  }

  /** 上传的照片走同一套装饰 */
  async upload(files: File[]) {
    const imgs: HTMLCanvasElement[] = [];
    for (const f of files) {
      try {
        const bmp = await createImageBitmap(f);
        const k = Math.min(1, RAW_MAX / Math.max(bmp.width, bmp.height));
        imgs.push(cropTo(bmp, bmp.width, bmp.height, Math.round(bmp.width * k), Math.round(bmp.height * k), false));
        bmp.close();
      } catch {
        toast(`“${f.name}”打不开，换成 JPG 或 PNG 试试`);
      }
    }
    if (!imgs.length) return;
    const shots: Shot[] = [];
    const models = this.d.modelsReady();
    if (models) toast('正在识别照片里的人像…', 0);
    for (const img of imgs) {
      const r = await this.d.analyze(img).catch(() => ({ faces: [], mask: null }));
      shots.push({ img, faces: r.faces, mask: r.mask, t: this.clock });
    }
    this.dropVideo();
    this.reset();
    if (shotCount(this.look.size) > 1 && imgs.length !== 4) this.look.size = 'polaroid';
    if (imgs.length === 1 || (imgs.length === 4 && shotCount(this.look.size) === 4)) {
      if (models) toast('');
      this.session++;
      this.fromUpload = true;
      this.shots = shots;
      this.preview();
      return;
    }
    // 多选时直接套当前相框挂上去
    let hung = 0;
    for (let i = 0; i < shots.length; i++) {
      toast(`正在挂第 ${i + 1} / ${shots.length} 张…`, 0);
      const blob = await toPng(compose([shots[i]!], this.look, currentTexts(this.look), store.settings.theme));
      if (!(await this.d.onHang(blob, this.focus()))) break;
      hung++;
      await wait(260);
    }
    if (hung > 0) toast(hung === shots.length ? `挂好了 ${hung} 张照片` : `已挂上 ${hung} 张，树上已经挂满`);
  }

  /** 挥手换一套道具 */
  cycle(dir: 1 | -1) {
    const all = keys(PROPS);
    this.change((l) => (l.props = all[(all.indexOf(l.props) + dir + all.length) % all.length]!));
    toast(`道具：${PROPS[this.look.props]}`, 1400);
  }

  private refresh() {
    const theme = store.settings.theme;
    const texts = currentTexts(this.look);
    const l = this.look;
    if (this.active) this.d.world.boothTreeBg = l.bg === 'tree';
    const key = JSON.stringify([theme, texts.title, texts.signature, texts.date, l.size]);
    if (key !== this.thumbKey) {
      this.thumbKey = key;
      for (const v of keys(STYLES)) {
        const full = compose([], { ...newLook(), size: l.size, style: v }, texts, theme);
        for (const b of document.querySelectorAll<HTMLElement>(`button[data-style="${v}"]`)) {
          const t = document.createElement('canvas');
          t.height = 148;
          t.width = Math.round((148 * full.width) / full.height);
          const g = t.getContext('2d')!;
          g.imageSmoothingQuality = 'high';
          g.drawImage(full, 0, 0, t.width, t.height);
          b.querySelector('canvas')?.remove();
          b.prepend(t);
        }
      }
    }
    const mark = (sel: string, on: (v: string) => boolean, attr: string) =>
      document.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(on(b.dataset[attr]!))));
    mark('button[data-size]', (v) => v === (l.size as Size), 'size');
    mark('button[data-style]', (v) => v === (l.style as Style), 'style');
    mark('button[data-filter]', (v) => v === (l.filter as Filter), 'filter');
    mark('button[data-fx]', (v) => l.fx.includes(v as Fx), 'fx');
    mark('button[data-props]', (v) => v === (l.props as Prop), 'props');
    mark('button[data-wear]', () => l.scarf, 'wear');
    mark('button[data-autopair]', () => l.autoPair, 'autopair');
    mark('button[data-eyelight]', () => l.eyeLight, 'eyelight');
    mark('button[data-reactions]', () => l.reactions, 'reactions');
    mark('button[data-facemesh]', () => l.faceMesh, 'facemesh');
    mark('button[data-badge]', (v) => v === l.badge, 'badge');
    mark('button[data-preset]', (v) => v === this.activePreset, 'preset');
    mark('button[data-face]', (v) => l[v as FaceFx], 'face');
    mark('button[data-bg]', (v) => v === (l.bg as Bg), 'bg');
    mark('button[data-move]', (v) => v === (l.move as Move), 'move');
    mark('button[data-mode]', (v) => v === this.mode, 'mode');
    mark('button[data-brush]', (v) => v === l.brush, 'brush');
    mark('button[data-pen-mode]', (v) => v === this.penMode, 'penMode');
    document.querySelectorAll<HTMLElement>('[data-pen-note]').forEach((n) => {
      n.textContent = this.penMode === 'pinch'
        ? '拇指和食指指尖捏紧落笔、稍稍松开立即抬笔；悬空移动时两指自然分开'
        : '伸出食指就落笔，弯回食指或张开手掌就抬笔；写得越快笔锋越细';
    });
    mark('button[data-date-style]', (v) => v === l.dateStyle, 'dateStyle');
    mark('button[data-caption-font]', (v) => v === l.captionFont, 'captionFont');
    mark('button[data-viddur]', (v) => v === String(this.vidDur), 'viddur');
    mark('button[data-boomerang]', () => this.boomerang, 'boomerang');
    document.querySelectorAll<HTMLInputElement>('input[data-range]').forEach((el) => {
      const k = el.dataset.range as 'beautyAmt' | 'filterAmt' | 'grainAmt' | 'vignetteAmt' | 'skinTone' | 'slimFace' | 'bigEye' | 'slimNose' | 'chromaAmt' | 'musicVol' | 'exprSens';
      if (k === 'musicVol') el.value = String(Math.round(this.d.audio.mixVolume * 100));
      else if (k === 'skinTone') el.value = String(Math.round((l.skinTone + 1) * 50));
      else if (k === 'exprSens') el.value = String(Math.round(l.exprSens * 100));
      else el.value = String(Math.round(l[k] * 100));
    });
    const cust = getCustomLut();
    document.querySelectorAll<HTMLElement>('button[data-filter="custom"] span').forEach((sp) => {
      sp.textContent = cust ? cust.name : '自定义 LUT';
    });
    document.querySelectorAll<HTMLButtonElement>('button[data-filter="custom"]').forEach((b) => {
      b.disabled = !cust;
      b.title = cust ? cust.name : '先点下方“导入 .cube 胶片 LUT”';
    });
    document.querySelectorAll<HTMLElement>('[data-pick6-toggle]').forEach((b) => {
      b.setAttribute('aria-pressed', String(this.pickSix));
      b.hidden = shotCount(l.size) !== 4;
    });
    const capIn = $<HTMLInputElement>('caption-input');
    if (document.activeElement !== capIn && capIn.value !== l.caption) capIn.value = l.caption;
    document.querySelectorAll<HTMLElement>('[data-ringlight-toggle]').forEach((b) => b.setAttribute('aria-pressed', String(this.ringLight)));
    document.querySelectorAll<HTMLElement>('[data-mic-toggle]').forEach((b) => {
      b.setAttribute('aria-pressed', String(this.micOn));
      b.textContent = this.micOn ? '🎙️ 录音' : '🎙️ 关麦';
    });
    const face3dOn = this.d.face3dReady() && this.d.face3dEnabled();
    document.querySelectorAll<HTMLButtonElement>('[data-face3d-toggle]').forEach((b) => {
      b.disabled = this.face3dLoading;
      b.setAttribute('aria-pressed', String(face3dOn));
      b.textContent = this.face3dLoading
        ? '正在加载 3D 人脸模型…'
        : face3dOn
          ? '✓ 3D 专业模式已开启（点此关闭）'
          : this.d.face3dReady()
            ? '开启 3D 专业模式'
            : '启用 3D 专业模式';
    });
    document.querySelectorAll<HTMLElement>('[data-face3d-panel]').forEach((el) => (el.hidden = !face3dOn));
    const video = this.mode === 'video';
    document.querySelectorAll<HTMLElement>('.vid-opts').forEach((el) => (el.hidden = !video));
    document.querySelectorAll<HTMLElement>('.photo-opts').forEach((el) => (el.hidden = video));
    $('preview-unmute').hidden = !this.video;
    $('preview-compare').hidden = !!this.video;
    $('preview-4cut').hidden = !!this.video || !this.shots.some((s) => s.clip?.length);
    document.querySelectorAll<HTMLButtonElement>('#setup button[data-size]').forEach((b) => (b.disabled = video && shotCount(b.dataset.size as Size) > 1));
    $('setup-go-label').textContent = video ? '开始录' : '开始拍';
    $('qb-shoot').textContent = video ? '● 录视频' : '● 拍照';
    $('qb-mode').textContent = video ? '📷 拍照片' : '🎬 录视频';
    $('drawer-toggle').textContent = this.drawerOpen ? '收起工具栏' : store.screen === 'preview' ? '✨ 装饰 / 配方' : '✨ 道具 / 背景';
    $('drawer-toggle').setAttribute('aria-pressed', String(this.drawerOpen));
    const preview = store.screen === 'preview';
    const noModels = preview && !this.d.modelsReady();
    const masked = preview ? this.shots.some((s) => s.mask) : !!this.mask;
    document.querySelectorAll<HTMLElement>('[data-cam-note]').forEach((n) => {
      n.textContent = !this.live.fx
        ? '这台设备不支持换背景、磨皮和卡通，圣诞妆可以用'
        : noModels ? '开启摄像头加载模型后，上传照片才能自动抠图换背景'
        : preview && !masked ? '这张照片没抠出人像，换背景用不了'
        : !preview && (l.bg !== 'none' || l.beauty) && !masked ? '还没看到人：站进画面里，背景才会换'
        : '人站进画面，背景跟着换；拍好后还能再换';
    });
    document.querySelectorAll<HTMLElement>('[data-move-note]').forEach((n) => {
      n.textContent = preview ? '粒子定格在拍下的那一刻；想要别的效果就重拍' : '动得越厉害越多：扭一扭、甩甩头、挥挥手';
    });
    mark('button[data-pen]', (v) => this.writing && v === this.pen, 'pen');
    document.querySelectorAll('[data-pen-toggle]').forEach((b) => {
      b.setAttribute('aria-pressed', String(this.writing));
      b.textContent = this.writing ? '写好了' : '✍️ 开始写';
    });
    $('setup-name').textContent = `${SIZES[l.size].name} · ${STYLES[l.style]}${shotCount(l.size) > 1 ? ` · 连拍 ${shotCount(l.size)} 张` : ''}`;
    const faceless = store.screen === 'preview' ? !this.shots.some((s) => s.faces.length) : this.sawFace === false;
    document.querySelectorAll<HTMLElement>('[data-props-note]').forEach((n) => {
      n.textContent = !faceless
        ? store.screen === 'preview' ? '换一套，已经拍好的照片也会重新戴上' : '跟着脸走；挥一下手也能换'
        : noModels ? '开启摄像头加载模型后，上传照片才能自动识别人脸戴道具'
        : store.screen === 'preview' ? '这张照片里没找到脸，道具戴不上，可以用贴纸' : '还没看到脸：正对镜头，光线亮一点';
    });
    this.d.camera.video.style.filter = this.live.fx ? '' : CSS_FILTER[l.filter];
    this.refreshSlotBtn();
  }

  private refreshSlotBtn() {
    const btn = $('preview-retake-slot');
    const show =
      store.screen === 'preview' &&
      !this.video &&
      !this.writing &&
      shotCount(this.look.size) > 1 &&
      this.selectedSlot !== null &&
      this.selectedSlot < this.shots.length;
    btn.hidden = !show;
    if (!show) return;
    const c = cells(this.look.size)[this.selectedSlot!];
    const r = this.editor.box;
    const L = SIZES[this.look.size];
    if (!c || !r.width) return;
    btn.style.left = `${r.x + ((c.x + c.w / 2) / L.w) * r.width}px`;
    btn.style.top = `${r.y + ((c.y + c.h) / L.h) * r.height - 44}px`;
    btn.style.transform = 'translateX(-50%)';
  }

  private setDrawer(open: boolean) {
    this.drawerOpen = open;
    $('app').dataset.drawer = open ? 'open' : 'closed';
    this.refresh();
    this.layout();
  }

  private syncFullSize() {
    if (this.look.size !== 'full') return;
    const aspect = innerWidth / Math.max(1, innerHeight);
    const w = aspect >= 1 ? 1920 : Math.max(720, Math.round(1920 * aspect));
    const h = aspect >= 1 ? Math.max(720, Math.round(1920 / aspect)) : 1920;
    SIZES.full.w = w;
    SIZES.full.h = h;
    SIZES.full.photo = { x: 0, y: 0, w, h };
    SIZES.full.note = aspect >= 1 ? '全屏横版' : '全屏竖版';
  }

  private layout() {
    this.syncFullSize();
    const L = SIZES[this.look.size];
    const open = this.drawerOpen;
    if (store.screen === 'setup' || store.screen === 'countdown') {
      const sheet = $('setup');
      const r = this.live.layout(this.look, this.shots.length, (aspect) => {
        if (!open && this.look.size === 'full') return new DOMRect(0, 0, innerWidth, innerHeight);
        if (!open) return fitRect(aspect, narrow() ? { top: this.d.camera.live ? 104 : 16, bottom: 84 } : { top: 18, left: this.d.camera.live ? 200 : 12, right: 12, bottom: 84 });
        return fitRect(
          aspect,
          narrow()
            ? { top: this.d.camera.live ? 104 : 16, bottom: sheet.offsetHeight + 20 }
            : { left: this.d.camera.live ? 200 : 0, right: sheet.offsetWidth + 24, bottom: 34 },
        );
      });
      this.d.world.setFrame(r);
    } else if (store.screen === 'preview') {
      const e = $('editor');
      const r =
        !open && this.look.size === 'full'
          ? new DOMRect(0, 0, innerWidth, innerHeight)
          : !open
            ? fitRect(L.w / L.h, narrow() ? { top: this.d.camera.live ? 104 : 16, bottom: 84 } : { top: 18, left: 16, right: 16, bottom: 84 })
            : fitRect(
                L.w / L.h,
                narrow()
                  ? { top: this.d.camera.live ? 104 : 16, bottom: e.offsetHeight + 24 }
                  : { left: this.d.camera.live ? 200 : 0, right: e.offsetWidth + 24, bottom: 34 },
              );
      place($('preview-img'), r);
      place($('preview-video'), r);
      const cmp = $('preview-compare');
      cmp.style.top = `${r.y + 10}px`;
      cmp.style.right = `${Math.max(8, innerWidth - (r.x + r.width) + 10)}px`;
      const unmute = $('preview-unmute');
      unmute.style.bottom = `${Math.max(8, innerHeight - (r.y + r.height) + 10)}px`;
      unmute.style.right = `${Math.max(8, innerWidth - (r.x + r.width) + 10)}px`;
      this.editor.place(r);
      this.d.world.setFrame(r);
      this.refreshSlotBtn();
    }
  }

  private stopClip() {
    if (this.clipTimer) {
      clearInterval(this.clipTimer);
      this.clipTimer = 0;
    }
  }

  private startClip() {
    this.stopClip();
    this.clipBuf = [];
    this.clipTimer = window.setInterval(() => {
      const v = this.d.camera.video;
      if (!this.d.camera.live || !v.videoWidth) return;
      const c = cells(this.look.size)[0]!;
      const cw = Math.min(480, Math.round(c.w));
      const ch = Math.max(1, Math.round((cw * c.h) / c.w));
      this.clipBuf.push(cropTo(v, v.videoWidth, v.videoHeight, cw, ch, true));
      if (this.clipBuf.length > 16) this.clipBuf.shift();
    }, 120);
  }

  /** 快门这一刻：整幅原始画面、脸、抠图、粒子和实时树背景都定格 */
  private capture(): Shot | null {
    const v = this.d.camera.video;
    if (!this.d.camera.live || !v.videoWidth) return null;
    const faces = this.faces.faces.filter((f) => f.a > 0.4).map((f) => ({ ...f, a: 1 }));
    // 抠图太旧（人早走了）就不用
    const m = this.mask && performance.now() - this.maskAt < 800 ? mirrorMask(this.mask) : null;
    let treeBg: HTMLCanvasElement | null = null;
    if (this.look.bg === 'tree' && this.d.world.treeBgCanvas.width > 0) {
      treeBg = document.createElement('canvas');
      treeBg.width = this.d.world.treeBgCanvas.width;
      treeBg.height = this.d.world.treeBgCanvas.height;
      treeBg.getContext('2d')?.drawImage(this.d.world.treeBgCanvas, 0, 0);
    }
    return {
      img: cropTo(v, v.videoWidth, v.videoHeight, v.videoWidth, v.videoHeight, true),
      faces,
      t: this.clock,
      mask: m,
      parts: this.body.snapshot(),
      glow: this.body.glow,
      treeBg,
    };
  }

  async shoot() {
    if (store.screen !== 'setup') return;
    if (this.mode === 'video') return this.shootVideo();
    const s = ++this.session;
    const alive = () => s === this.session;
    this.endStroke();
    store.setScreen('countdown');
    const need = shotCount(this.look.size);
    const total = need === 4 && this.pickSix ? 6 : need;
    const counter = $('shot-count');
    const prompt = $('pose-prompt');
    let lastPose = -1;
    const pickPose = () => {
      let idx = Math.floor(Math.random() * POSE_PROMPTS.length);
      if (idx === lastPose) idx = (idx + 1) % POSE_PROMPTS.length;
      lastPose = idx;
      prompt.textContent = POSE_PROMPTS[idx]!;
    };
    this.shots = [];
    this.layout();
    for (let i = 0; i < total; i++) {
      counter.textContent = total > 1 ? `${i + 1} / ${total}` : '';
      pickPose();
      if (total > 1) this.startClip();
      if (i === 0) {
        for (const d of ['3', '2', '1'] as const) {
          if (this.ringLight && d === '2') $('app').dataset.ringlight = 'on';
          this.d.audio.countdownTick(d);
          this.d.world.digit(d);
          await wait(d === '1' ? 760 : 1000);
          if (!alive()) return void this.stopClip();
        }
      } else {
        // 连拍每张间隔 2 秒
        await wait(380);
        if (!alive()) return void this.stopClip();
        if (this.ringLight) $('app').dataset.ringlight = 'on';
        this.d.audio.countdownTick('2');
        this.d.world.digit('2');
        await wait(760);
        if (!alive()) return void this.stopClip();
        this.d.audio.countdownTick('1');
        this.d.world.digit('1');
        await wait(620);
        if (!alive()) return void this.stopClip();
      }
      this.d.world.digit(null);
      await wait(240);
      if (!alive()) return void this.stopClip();
      this.stopClip();
      // 留整幅原始画面，之后换尺寸时重新裁切；脸和特效定格在这一刻
      const shot = this.capture();
      delete $('app').dataset.ringlight;
      if (!shot) {
        toast('摄像头断开了，照片没有拍成');
        this.exit();
        return;
      }
      if (total > 1 && this.clipBuf.length) shot.clip = this.clipBuf.slice();
      this.shots.push(shot);
      this.flash();
      // 下一格挪到取景框里，短暂停顿回看
      if (i < total - 1) {
        if (i + 1 < need) this.layout();
        await wait(800);
        if (!alive()) return;
      }
    }
    prompt.textContent = '';
    // 合成放在闪白之后，快门那一下不卡
    await wait(520);
    if (!alive()) return;
    if (total === 6 && this.shots.length === 6) this.openPicker(this.shots.slice());
    else this.preview();
  }

  private closePicker() {
    $('picker').hidden = true;
    this.pickUrls.forEach((u) => URL.revokeObjectURL(u));
    this.pickUrls = [];
    this.pickPool = [];
    this.pickOrder = [];
  }

  private openPicker(pool: Shot[]) {
    this.closePicker();
    this.pickPool = pool;
    this.pickOrder = [];
    const grid = $('picker-grid');
    const status = $('picker-status');
    const okBtn = $<HTMLButtonElement>('picker-ok');
    const sync = () => {
      status.textContent = this.pickOrder.length === 4 ? '已选满 4 张，可点击确认' : `已选 ${this.pickOrder.length} / 4`;
      okBtn.disabled = this.pickOrder.length !== 4;
      grid.querySelectorAll<HTMLButtonElement>('button').forEach((b, i) => {
        const pos = this.pickOrder.indexOf(i);
        b.setAttribute('aria-pressed', String(pos >= 0));
        const badge = b.querySelector('em')!;
        badge.textContent = pos >= 0 ? String(pos + 1) : '';
        badge.hidden = pos < 0;
      });
    };
    grid.replaceChildren(
      ...pool.map((sh, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const img = document.createElement('img');
        img.src = sh.img.toDataURL('image/jpeg', 0.72);
        img.alt = `第 ${i + 1} 张抓拍`;
        const em = document.createElement('em');
        em.hidden = true;
        btn.append(img, em);
        btn.addEventListener('click', () => {
          const at = this.pickOrder.indexOf(i);
          if (at >= 0) this.pickOrder.splice(at, 1);
          else if (this.pickOrder.length < 4) this.pickOrder.push(i);
          sync();
        });
        return btn;
      }),
    );
    sync();
    $('picker').hidden = false;
  }

  /** 连拍预览里重拍单独一格 */
  private async retakeSlot(idx: number) {
    if (store.screen !== 'preview' || this.video || idx < 0 || idx >= this.shots.length) return;
    if (!this.d.camera.live) {
      toast('摄像头未开启，无法重拍这一格');
      return;
    }
    const s = ++this.session;
    const alive = () => s === this.session;
    this.endStroke();
    this.selectedSlot = null;
    this.refreshSlotBtn();
    store.setScreen('countdown');
    const counter = $('shot-count');
    const prompt = $('pose-prompt');
    counter.textContent = `重拍第 ${idx + 1} 格`;
    prompt.textContent = POSE_PROMPTS[Math.floor(Math.random() * POSE_PROMPTS.length)]!;
    this.startClip();
    for (const d of ['3', '2', '1'] as const) {
      if (this.ringLight && d === '2') $('app').dataset.ringlight = 'on';
      this.d.audio.countdownTick(d);
      this.d.world.digit(d);
      await wait(d === '1' ? 760 : 1000);
      if (!alive()) return void this.stopClip();
    }
    this.d.world.digit(null);
    await wait(240);
    if (!alive()) return void this.stopClip();
    this.stopClip();
    const shot = this.capture();
    delete $('app').dataset.ringlight;
    prompt.textContent = '';
    counter.textContent = '';
    if (!shot) {
      toast('摄像头断开了，这一格没有重拍成');
      this.preview();
      return;
    }
    if (this.clipBuf.length) shot.clip = this.clipBuf.slice();
    this.shots[idx] = shot;
    this.flash();
    await wait(420);
    if (alive()) this.preview();
  }

  /** 录 3/5/10 秒（或往返 Boomerang）：requestVideoFrameCallback 稳帧合成 */
  private async requestMic(): Promise<MediaStream | null> {
    if (!this.micOn || !navigator.mediaDevices?.getUserMedia) return null;
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch {
      toast('未获得麦克风权限，本次仅录背景音乐', 3600);
      return null;
    }
  }

  private releaseRecAudio() {
    this.closeRecAudio?.();
    this.closeRecAudio = null;
  }

  private async shootVideo() {
    const s = ++this.session;
    const alive = () => s === this.session;
    this.endStroke();
    this.releaseRecAudio();
    // 倒数前先申请麦克风，免得权限弹窗打断 3-2-1 倒数或吞掉前几秒
    const micStream = await this.requestMic();
    if (!alive()) {
      micStream?.getTracks().forEach((t) => t.stop());
      return;
    }
    const recAudio = this.d.audio.tapWithMic(micStream);
    this.closeRecAudio = recAudio.close;
    const hasMic = !!micStream;
    store.setScreen('countdown');
    this.shots = [];
    this.layout();
    const counter = $('shot-count');
    counter.textContent = '';
    for (const d of ['3', '2', '1'] as const) {
      if (this.ringLight && d === '2') $('app').dataset.ringlight = 'on';
      this.d.audio.countdownTick(d);
      this.d.world.digit(d);
      await wait(d === '1' ? 760 : 1000);
      if (!alive()) {
        this.releaseRecAudio();
        return;
      }
    }
    this.d.world.digit(null);
    if (!this.d.camera.live) {
      this.releaseRecAudio();
      delete $('app').dataset.ringlight;
      toast('摄像头断开了，没有录成');
      this.exit();
      return;
    }
    const [w, h] = this.live.pixels;
    const k = Math.min(1, 1080 / Math.max(w, h));
    const ew = Math.round((w * k) / 2) * 2;
    const eh = Math.round((h * k) / 2) * 2;
    const bitrate = this.d.videoBitrate();
    const boomFrames: HTMLCanvasElement[] = [];
    const dur = this.boomerang ? Math.min(5, this.vidDur) : this.vidDur;
    let lastCap = 0;

    if (!this.boomerang) {
      try {
        this.rec.start(ew, eh, recAudio.stream, bitrate);
      } catch (e) {
        console.warn(e);
        this.releaseRecAudio();
        delete $('app').dataset.ringlight;
        toast('这个浏览器录不了视频，先拍照片吧');
        this.mode = 'photo';
        this.enter(true);
        return;
      }
    }
    this.recording = true;
    this.d.audio.shutter();
    this.stopPump?.();
    this.stopPump = startFramePump(this.d.camera.video, () => {
      if (!this.recording) return;
      if (this.boomerang) {
        const now = performance.now();
        if (now - lastCap < 50 || boomFrames.length >= 60) return;
        lastCap = now;
        const c = document.createElement('canvas');
        c.width = ew;
        c.height = eh;
        this.live.composite(c, CSS_FILTER[this.look.filter]);
        boomFrames.push(c);
      } else {
        this.live.composite(this.rec.canvas, CSS_FILTER[this.look.filter]);
      }
    });

    const mid = Math.max(1, Math.ceil(dur / 2));
    for (let i = dur; i > 0; i--) {
      counter.innerHTML = `<span id="rec-dot">●</span> ${this.boomerang ? '往返录制' : '录制中'} ${i}`;
      await wait(i === mid ? 500 : 1000);
      if (!alive()) {
        this.stopPump?.();
        this.stopPump = null;
        this.recording = false;
        this.releaseRecAudio();
        delete $('app').dataset.ringlight;
        if (!this.boomerang) this.rec.cancel();
        return;
      }
      if (i === mid) {
        const poster = this.capture();
        if (poster) this.shots = [poster];
        await wait(500);
        if (!alive()) {
          this.stopPump?.();
          this.stopPump = null;
          this.recording = false;
          this.releaseRecAudio();
          delete $('app').dataset.ringlight;
          if (!this.boomerang) this.rec.cancel();
          return;
        }
      }
    }
    this.stopPump?.();
    this.stopPump = null;
    this.recording = false;
    delete $('app').dataset.ringlight;
    counter.textContent = '';

    let blob: Blob;
    let ext = this.rec.ext;
    try {
      if (this.boomerang) {
        if (!boomFrames.length) throw new Error('没有采集到画面帧');
        toast('正在合成往返视频…', 0);
        const enc = await encodeFrames(boomFrames, ew, eh, 20, recAudio.stream, true, 2, bitrate);
        blob = enc.blob;
        ext = enc.ext;
        toast('');
      } else {
        blob = await this.rec.stop();
      }
    } catch (e) {
      console.warn(e);
      toast('');
      if (alive()) {
        toast('没有录成，再试一次');
        this.enter(true);
      }
      return;
    } finally {
      this.releaseRecAudio();
    }
    if (!alive()) return;
    if (!this.shots.length) {
      const poster = this.capture();
      if (poster) this.shots = [poster];
    }
    this.video = { blob, url: URL.createObjectURL(blob), ext, hasMic };
    this.preview();
  }

  /** 将当前单张/多格照片导出为带飘雪/星光/极光/光斑动效的 3 秒循环动态图 */
  private async exportLiveLoop() {
    if (this.saving || this.video || !this.shots.length) return;
    if (!canRecord()) {
      toast('这个浏览器暂不支持导出动态视频');
      return;
    }
    this.saving = true;
    const btn = $<HTMLButtonElement>('preview-live');
    btn.disabled = true;
    btn.textContent = '生成中…';
    toast('正在合成 3 秒动态氛围图…', 0);
    try {
      const look = this.snapshot();
      const texts = currentTexts(look);
      const theme = store.settings.theme;
      const L = SIZES[look.size];
      const scale = Math.min(1, 960 / Math.max(L.w, L.h));
      const fw = Math.round((L.w * scale) / 2) * 2;
      const fh = Math.round((L.h * scale) / 2) * 2;
      const frames: HTMLCanvasElement[] = [];
      const count = 24;
      for (let i = 0; i < count; i++) {
        const dt = i / 8;
        const animShots = this.shots.map((s) => ({ ...s, t: s.t + dt }));
        const full = compose(animShots, look, texts, theme);
        const c = document.createElement('canvas');
        c.width = fw;
        c.height = fh;
        c.getContext('2d')!.drawImage(full, 0, 0, fw, fh);
        frames.push(c);
        await wait(0);
      }
      const { blob, ext } = await encodeFrames(frames, fw, fh, 8, this.d.audio.tap(), false, 1, this.d.videoBitrate());
      toast('');
      await saveVideo(blob, ext);
    } catch (e) {
      console.error(e);
      toast('动态图合成失败，请再试一次');
    } finally {
      this.saving = false;
      btn.disabled = false;
      btn.textContent = '动态图';
    }
  }

  /** 将多格连拍的快门前花絮合成动态四格循环视频 */
  private async exportDynamic4Cut() {
    if (this.saving || this.video || !this.shots.some((s) => s.clip?.length)) return;
    this.saving = true;
    const btn = $<HTMLButtonElement>('preview-4cut');
    btn.disabled = true;
    btn.textContent = '合成中…';
    toast('正在合成动态四格…', 0);
    try {
      const look = this.snapshot();
      const texts = currentTexts(look);
      const theme = store.settings.theme;
      const L = SIZES[look.size];
      const scale = Math.min(1, 960 / Math.max(L.w, L.h));
      const fw = Math.round((L.w * scale) / 2) * 2;
      const fh = Math.round((L.h * scale) / 2) * 2;
      const maxLen = Math.min(16, Math.max(...this.shots.map((s) => s.clip?.length ?? 1)));
      const frames: HTMLCanvasElement[] = [];
      for (let i = 0; i < maxLen; i++) {
        const frameShots = this.shots.map((s) => ({
          ...s,
          img: s.clip?.length ? s.clip[i % s.clip.length]! : s.img,
        }));
        const full = compose(frameShots, look, texts, theme);
        const c = document.createElement('canvas');
        c.width = fw;
        c.height = fh;
        c.getContext('2d')!.drawImage(full, 0, 0, fw, fh);
        frames.push(c);
        await wait(0);
      }
      const { blob, ext } = await encodeFrames(frames, fw, fh, 10, this.d.audio.tap(), true, 2, this.d.videoBitrate());
      toast('');
      await saveVideo(blob, ext);
    } catch (e) {
      console.error(e);
      toast('动态四格合成失败，请再试一次');
    } finally {
      this.saving = false;
      btn.disabled = false;
      btn.textContent = '动态四格';
    }
  }

  private dropVideo() {
    if (this.video) URL.revokeObjectURL(this.video.url);
    this.video = null;
    this.d.audio.setDuck(false);
    const v = $<HTMLVideoElement>('preview-video');
    v.pause();
    v.removeAttribute('src');
    v.muted = true;
    v.hidden = true;
    const unmute = $('preview-unmute');
    unmute.setAttribute('aria-pressed', 'false');
    unmute.textContent = '🔇 试听';
    $('editor').dataset.mode = 'photo';
  }

  private flash() {
    this.d.audio.shutter();
    this.d.world.flash();
    const f = $('flash');
    f.classList.remove('go');
    void f.offsetWidth;
    f.classList.add('go');
  }

  private preview() {
    $('preview-retake-label').textContent = this.fromUpload ? '不要了' : '重拍';
    $('preview-save-label').textContent = this.video ? '保存视频' : '保存';
    $('editor').dataset.mode = this.video ? 'video' : 'photo';
    const pv = $<HTMLVideoElement>('preview-video');
    if (this.video) {
      pv.src = this.video.url;
      pv.hidden = false;
      void pv.play().catch(() => {});
    }
    store.setScreen('preview');
    this.penSmooth.reset();
    // 新拍照片触发宝丽来显影渐变动画（1.25s）
    const pImg = $('preview-img');
    pImg.classList.remove('develop');
    if (!this.video && !this.fromUpload) {
      void pImg.offsetWidth;
      pImg.classList.add('develop');
    }
    for (const sheet of document.querySelectorAll<HTMLElement>('.sheet')) this.tab(sheet, sheet.dataset.tab!);
    this.refresh();
    this.paint();
    this.layout();
  }

  /** 一帧里改了几样也只合成一次 */
  private render() {
    cancelAnimationFrame(this.queued);
    this.queued = requestAnimationFrame(() => this.paint());
  }
  private paint() {
    if (store.screen !== 'preview') return;
    const full = compose(this.shots, this.look, currentTexts(this.look), store.settings.theme, false, this.comparing);
    const c = $<HTMLCanvasElement>('preview-img');
    c.width = full.width;
    c.height = full.height;
    c.getContext('2d')!.drawImage(full, 0, 0);
  }

  private focus(): Focus {
    const L = SIZES[this.look.size];
    const r = cells(this.look.size)[0]!;
    const s = Math.min(r.w, r.h) * 0.94;
    return [(r.x + (r.w - s) / 2) / L.w, (r.y + (r.h - s) * 0.42) / L.h, s / L.w, s / L.h];
  }
  private export() {
    const look = this.snapshot();
    return toPng(compose(this.shots, look, currentTexts(look), store.settings.theme), look.size === 'strip' ? 600 : undefined);
  }

  private async serializeEdit(): Promise<SavedEdit | undefined> {
    if (!this.shots.length || this.video) return undefined;
    try {
      const look = this.snapshot();
      const shots = await Promise.all(
        this.shots.map(async (sh) => {
          const k = Math.min(1, 1280 / Math.max(sh.img.width, sh.img.height));
          const c = cropTo(sh.img, sh.img.width, sh.img.height, Math.round(sh.img.width * k), Math.round(sh.img.height * k), false);
          const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('encode'))), 'image/jpeg', 0.86));
          return { img: await blob.arrayBuffer(), faces: sh.faces, t: sh.t, mask: sh.mask ?? null };
        }),
      );
      return { look, shots };
    } catch {
      return undefined;
    }
  }

  /** 从 IndexedDB 无损恢复底图与全部编辑参数，重新进入装饰预览 */
  async reedit(edit: SavedEdit) {
    const restored: Shot[] = [];
    for (const s of edit.shots) {
      const bmp = await createImageBitmap(new Blob([s.img], { type: 'image/jpeg' }));
      const c = cropTo(bmp, bmp.width, bmp.height, bmp.width, bmp.height, false);
      bmp.close();
      restored.push({ img: c, faces: s.faces, t: s.t, mask: s.mask ?? null });
    }
    this.session++;
    this.dropVideo();
    this.closePicker();
    this.fromUpload = true;
    this.shots = restored;
    this.look = copyLook({ ...newLook(), ...edit.look });
    this.editor.set(this.look.stickers);
    this.setDrawer(true);
    this.preview();
  }

  private hanging = false;
  async confirm() {
    if (store.screen !== 'preview' || this.hanging) return;
    this.hanging = true;
    const s = this.session;
    try {
      this.endStroke();
      const video = this.video?.blob;
      const hasMic = this.video?.hasMic ?? false;
      const edit = await this.serializeEdit();
      const ok = await this.d.onHang(await this.export(), this.focus(), edit, video, hasMic);
      if (ok && s === this.session) this.exit();
    } finally {
      this.hanging = false;
    }
  }

  retake() {
    if (store.screen !== 'preview') return;
    if (this.fromUpload) this.exit();
    // 拍之前写的字留着，再拍一次不用重写
    else this.enter(true);
  }

  exit() {
    this.session++;
    this.closePicker();
    this.stopClip();
    this.stopPump?.();
    this.stopPump = null;
    delete $('app').dataset.ringlight;
    delete $('app').dataset.drawer;
    $('pose-prompt').textContent = '';
    this.selectedSlot = null;
    this.comparing = false;
    if (this.recording) {
      this.recording = false;
      this.rec.cancel();
    }
    this.releaseRecAudio();
    this.dropVideo();
    this.body.clear();
    this.mask = null;
    this.endStroke();
    this.setWriting(false);
    this.d.world.boothTreeBg = false;
    this.d.world.digit(null);
    this.d.world.setFrame(null);
    this.d.world.gather();
    this.shots = [];
    this.editor.set([]);
    this.faces.clear();
    this.d.world.photos.zoom(null);
    store.setScreen('tree');
  }

  // ---------- 每帧 ----------

  /** 人像抠图结果（摄像头原方向） */
  seeMask(m: Mask) {
    if (!this.wantsMask) return;
    // 画面里没有人（或者只认出一小块）时不换背景，免得整幅都被换掉、人也跟着没了
    let n = 0;
    for (let i = 0; i < m.data.length; i += 7) n += m.data[i]! > 127 ? 1 : 0;
    if ((n * 7) / m.data.length < 0.03) {
      if (this.mask) this.refresh();
      this.mask = null;
      return;
    }
    const first = !this.mask;
    this.mask = m;
    this.maskAt = performance.now();
    if (this.look.move !== 'none') this.body.update(m);
    if (first) this.refresh();
  }

  /** 人脸识别结果，已镜像成和取景框一致 */
  seeFaces(list: Face[], aspect: number) {
    this.faces.update(list, aspect, performance.now());
  }

  private target(x: number, y: number): HTMLElement | null {
    const el = document.elementFromPoint(x, y);
    return el instanceof Element ? el.closest<HTMLElement>('button') : null;
  }

  /**
   * 每帧调用：画取景框、追笔尖，再处理捏合光标。
   * x、y 是平滑过的光标屏幕坐标；返回光标是否指着能点的东西。
   */
  /** 食指指着按钮停够久：点一下它 */
  press(x: number, y: number) {
    if (store.screen === 'setup' || store.screen === 'preview') this.target(x, y)?.click();
  }

  tick(c: Cursor | null, x: number, y: number, was: boolean, dt: number): boolean {
    const now = performance.now();
    this.faces.tick(dt, now);
    const L = SIZES[this.look.size];
    this.ink.sparks.tick(dt, Math.min(L.w, L.h));
    this.penTick(dt);
    if (store.screen === 'setup' || store.screen === 'countdown') {
      const theme = store.settings.theme;
      // 动作强度慢慢回落，一直站着不动时粒子停下
      if (now - this.maskAt > 300) this.body.energy *= Math.exp(-dt * 3);
      this.body.tick(dt, this.look.move);
      const current = this.video || this.recording ? 0 : this.shots.length;
      const shots = this.recording ? [] : this.shots;
      this.live.paint(this.look, currentTexts(this.look), theme, shots);
      this.live.draw(this.look, theme, shots, current, this.faces.faces, this.clock, this.ink, {
        mask: this.mask && now - this.maskAt < 800 ? this.mask : null,
        parts: this.body.parts,
        glow: this.body.glow,
        treeBg: this.look.bg === 'tree' ? this.d.world.treeBgCanvas : null,
        includeStickers: this.recording,
      });
      const saw = this.faces.seeing;
      // 有脸、没脸切换时才改提示，不用每帧动 DOM；刚打开时先等一会儿再说没看到脸
      if (store.screen === 'setup' && saw !== this.sawFace && (saw || now - this.setupSince > 1800)) {
        this.sawFace = saw;
        this.refresh();
      }
    } else if (store.screen === 'preview') {
      if (this.writing && (this.ink.tip || this.ink.stroke || this.ink.sparks.busy)) this.editor.touch();
      this.editor.draw();
    }

    if (!c) {
      if (this.editor.holding) this.editor.handUp();
      return false;
    }
    if (store.screen !== 'setup' && store.screen !== 'preview') return false;
    if (c.down && !was) {
      const b = this.target(x, y);
      const kind = b?.dataset.sticker as StickerKind | undefined;
      // 在贴纸盘上捏住，直接拎一张出来
      if (kind) this.editor.handDown(x, y, c.size, c.roll, this.editor.add(kind, x, y));
      else if (b) b.click();
      else if (store.screen === 'preview' && !this.writing) this.editor.handDown(x, y, c.size, c.roll);
    } else if (c.down) this.editor.handMove(x, y, c.size, c.roll);
    else if (this.editor.holding) this.editor.handUp();
    return this.editor.holding || this.target(x, y) !== null || (store.screen === 'preview' && !this.writing && this.editor.hovering(x, y));
  }
}

/** 道具按钮上的小图：一张简笔脸戴着这套道具 */
function propIcon(g: CanvasRenderingContext2D, p: Prop) {
  const W = 30;
  g.translate(0, 16);
  g.fillStyle = 'rgba(255,255,255,.14)';
  g.beginPath();
  g.ellipse(0, W * 0.12, W * 0.5, W * 0.62, 0, 0, 7);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,.55)';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(s * W * 0.2, 0, 2.2, 0, 7);
    g.fill();
  }
  if (p === 'none') {
    g.strokeStyle = 'rgba(255,255,255,.45)';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(-14, -40);
    g.lineTo(14, -12);
    g.stroke();
  } else paintProp(g, p, W);
}

/** 背景按钮上的小图 */
function bgIcon(v: Bg): HTMLCanvasElement {
  const c = document.createElement('canvas');
  [c.width, c.height] = [44, 56];
  const g = c.getContext('2d')!;
  const img = bgImage(v, 60, 76);
  if (img) g.drawImage(img, 0, 0, 44, 56);
  else {
    const q = g.createLinearGradient(0, 0, 44, 56);
    q.addColorStop(0, v === 'blur' ? '#6a7fa8' : v === 'tree' ? '#1c2b4a' : '#3a4560');
    q.addColorStop(1, v === 'blur' ? '#c7a98a' : v === 'tree' ? '#070a14' : '#1c2234');
    g.fillStyle = q;
    g.fillRect(0, 0, 44, 56);
    if (v === 'blur') {
      g.globalCompositeOperation = 'lighter';
      for (const [x, y, r] of [[12, 14, 8], [32, 20, 10], [20, 40, 7]] as const) {
        g.fillStyle = 'rgba(255,230,180,.35)';
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    } else if (v === 'tree') {
      g.fillStyle = 'rgba(255, 214, 130, 0.85)';
      g.beginPath();
      g.arc(22, 8, 2.5, 0, 7);
      g.fill();
      g.fillStyle = 'rgba(120, 215, 165, 0.55)';
      for (const [py, hw] of [[14, 7], [22, 11], [30, 14]] as const) {
        g.beginPath();
        g.moveTo(22, py - 6);
        g.lineTo(22 - hw, py + 4);
        g.lineTo(22 + hw, py + 4);
        g.closePath();
        g.fill();
      }
    }
  }
  // 中间站一个人影
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.beginPath();
  g.arc(22, 26, 7, 0, 7);
  g.fill();
  g.beginPath();
  g.ellipse(22, 56, 15, 18, 0, Math.PI, 0);
  g.fill();
  return c;
}
