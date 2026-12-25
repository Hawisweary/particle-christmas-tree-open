/**
 * 实时取景框：相框、滤镜、道具、特效、写的字都在拍之前就看得见。
 * 三层叠在一起：底层画布（相框、已拍的格子）→ 摄像头（WebGL 处理过的画布；不支持时是带 CSS 滤镜的 <video>）→ 上层画布（逐帧画）。
 * 坐标一律用成片像素，和合成成片的代码共用。
 */
import { isMobile } from '../scene/quality.ts';
import type { ThemeId } from '../state.ts';
import { THEMES } from '../themes.ts';
import { $, place } from '../ui/dom.ts';
import { bgImage, paintBgMotion } from './bg.ts';
import type { Part } from './body.ts';
import { CamFx, type Mask } from './cam.ts';
import { camOpts, cellImage, faceWarpOf, paintCell, paintOver, paintStickers, paintUnder, type Shot, type Texts } from './compose.ts';
import type { Face } from './face.ts';
import { cells, SIZES, type Look, type Rect, type Size, type Stroke } from './options.ts';
import { drawStroke, drawStrokes, PEN_W, type Sparks } from './pen.ts';

/**
 * 取景框露出成片的哪一块。单格的露出整张（连标题一起）；
 * 多格的只露出正在拍的那一格和一圈边，不然每格都太小。
 */
export function regionOf(size: Size, current: number): Rect {
  const L = SIZES[size];
  const all = cells(size);
  if (all.length === 1) return { x: 0, y: 0, w: L.w, h: L.h };
  const i = Math.min(current, all.length - 1);
  const r = all[i]!;
  const { cols, rows, gap } = L;
  const [col, row] = [i % cols, Math.floor(i / cols)];
  const pad = L.photo.x;
  const x0 = col === 0 ? r.x - pad : r.x - gap / 2;
  const x1 = col === cols - 1 ? r.x + r.w + pad : r.x + r.w + gap / 2;
  const y0 = row === 0 ? r.y - pad : r.y - gap / 2;
  const y1 = row === rows - 1 ? r.y + r.h + pad : r.y + r.h + gap / 2;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface Ink {
  /** 正在写的一笔 */
  stroke: Stroke | null;
  /** 笔尖，成片比例坐标；down 为真时是亮的 */
  tip: { x: number; y: number; down: boolean; color: string } | null;
  sparks: Sparks;
}

/** 实时摄像头这一格要用的：最新的抠图、身体特效粒子、发光描边亮度 */
export interface LiveCam {
  mask: Mask | null;
  parts: readonly Part[];
  glow: number;
  treeBg?: HTMLCanvasElement | null;
  includeStickers?: boolean;
}

/** 笔尖：没落笔时是一个圈，落笔时是一团光 */
export function drawTip(g: CanvasRenderingContext2D, tip: NonNullable<Ink['tip']>, W: number, H: number) {
  const u = Math.min(W, H);
  const [x, y] = [tip.x * W, tip.y * H];
  g.save();
  if (tip.down) {
    g.globalCompositeOperation = 'lighter';
    const q = g.createRadialGradient(x, y, 0, x, y, u * 0.05);
    q.addColorStop(0, '#ffffff');
    q.addColorStop(0.25, tip.color);
    q.addColorStop(1, `${tip.color}00`);
    g.fillStyle = q;
    g.fillRect(x - u * 0.05, y - u * 0.05, u * 0.1, u * 0.1);
  } else {
    g.lineWidth = u * 0.004;
    g.strokeStyle = 'rgba(0,0,0,.35)';
    g.beginPath();
    g.arc(x, y, u * 0.02 + u * 0.002, 0, 7);
    g.stroke();
    g.strokeStyle = tip.color;
    g.beginPath();
    g.arc(x, y, u * 0.02, 0, 7);
    g.stroke();
    g.fillStyle = tip.color;
    g.beginPath();
    g.arc(x, y, u * PEN_W * 0.5, 0, 7);
    g.fill();
  }
  g.restore();
}

export class Live {
  readonly el = $('viewfinder');
  private under = $<HTMLCanvasElement>('vf-under');
  private over = $<HTMLCanvasElement>('vf-over');
  private video: HTMLVideoElement;
  private camEl = $<HTMLCanvasElement>('vf-cam');
  /** 摄像头处理；为空表示设备不支持，直接显示 <video> */
  readonly fx: CamFx | null;
  private cell: Rect = { x: 0, y: 0, w: 1, h: 1 };
  /** 相框装饰和文字，不会动，画一次 */
  private top = document.createElement('canvas');
  /** 写完的字 */
  private inks = document.createElement('canvas');
  private region: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private box = new DOMRect();
  /** 画布像素 / 成片像素 */
  private k = 1;
  private size: Size = 'polaroid';
  private key = '';
  private inkKey = '';

  constructor(video: HTMLVideoElement) {
    this.video = video;
    this.fx = CamFx.make(this.camEl);
    if (this.fx) {
      this.camEl.hidden = false;
      this.el.dataset.gl = '';
    }
  }

  /** fit 按宽高比给出屏幕上能放的位置；返回取景框在屏幕上的位置 */
  layout(look: Look, current: number, fit: (aspect: number) => DOMRect): DOMRect {
    const V = regionOf(look.size, current);
    const R = fit(V.w / V.h);
    this.region = V;
    this.box = R;
    this.size = look.size;
    place(this.el, R);
    const dpr = Math.min(isMobile() ? 1.5 : 2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(R.width * dpr));
    const h = Math.max(1, Math.round(R.height * dpr));
    for (const c of [this.under, this.over, this.top, this.inks]) if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
    this.k = w / V.w;
    const r = cells(look.size)[Math.min(current, cells(look.size).length - 1)]!;
    const s = R.width / V.w;
    this.cell = r;
    const box = { left: `${(r.x - V.x) * s}px`, top: `${(r.y - V.y) * s}px`, width: `${r.w * s}px`, height: `${r.h * s}px` };
    Object.assign(this.video.style, box);
    Object.assign(this.camEl.style, box);
    this.key = this.inkKey = '';
    return R;
  }

  /** 屏幕坐标 → 成片比例坐标 */
  toFrame(x: number, y: number): [number, number] {
    const V = this.region;
    const L = SIZES[this.size];
    return [(V.x + ((x - this.box.x) / this.box.width) * V.w) / L.w, (V.y + ((y - this.box.y) / this.box.height) * V.h) / L.h];
  }

  /** 已镜像的摄像头画面比例 (0..1) → 取景框内对应的成片比例坐标（和 cover 裁切严格一致） */
  camToFrame(cx: number, cy: number): [number, number] {
    const L = SIZES[this.size];
    const r = this.cell;
    const sw = this.video.videoWidth || r.w;
    const sh = this.video.videoHeight || r.h;
    const k = Math.max(r.w / sw, r.h / sh);
    const cw = r.w / k / sw;
    const ch = r.h / k / sh;
    const uvx = (cx - (1 - cw) / 2) / cw;
    const uvy = (cy - (1 - ch) / 2) / ch;
    return [
      Math.max(0, Math.min(1, (r.x + uvx * r.w) / L.w)),
      Math.max(0, Math.min(1, (r.y + uvy * r.h) / L.h)),
    ];
  }

  private frame(g: CanvasRenderingContext2D) {
    g.setTransform(this.k, 0, 0, this.k, -this.region.x * this.k, -this.region.y * this.k);
  }

  /** 底层和上层的静态部分：尺寸、风格、滤镜、文字、主题或已拍的照片变了才重画 */
  paint(look: Look, texts: Texts, themeId: ThemeId, shots: readonly Shot[]) {
    const key = JSON.stringify([look.size, look.style, look.filter, look.bg, look.beauty, look.toon, look.move, look.badge, texts, themeId, shots.length, this.k, this.region]);
    if (key === this.key) return;
    this.key = key;
    const theme = THEMES[themeId];
    const g = this.under.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.under.width, this.under.height);
    this.frame(g);
    paintUnder(g, look, theme, (i, r) => (shots[i] ? cellImage(shots[i], r.w, r.h, look, theme) : null));
    const q = this.top.getContext('2d')!;
    q.setTransform(1, 0, 0, 1, 0, 0);
    q.clearRect(0, 0, this.top.width, this.top.height);
    this.frame(q);
    paintOver(q, look, texts, theme);
  }

  /** 逐帧画上层：每格的道具和特效、相框装饰、字、笔尖 */
  draw(look: Look, themeId: ThemeId, shots: readonly Shot[], current: number, faces: readonly Face[], t: number, ink: Ink, cam: LiveCam) {
    const g = this.over.getContext('2d')!;
    const theme = THEMES[themeId];
    const L = SIZES[look.size];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.over.width, this.over.height);
    this.frame(g);
    const v = this.video;
    if (this.fx && v.videoWidth && current < shots.length + 1) {
      const r = this.cell;
      const primary = faces[0];
      const parallax: [number, number] = primary ? [(primary.x - 0.5) * -0.025, (primary.y - 0.5) * -0.02] : [0, 0];
      const bgSrc = look.bg === 'tree' ? (cam.treeBg ?? null) : bgImage(look.bg, r.w, r.h);
      const warp = look.slimFace > 0 || look.bigEye > 0 || look.slimNose > 0 ? faceWarpOf(faces, v.videoWidth, v.videoHeight, r.w, r.h) : null;
      this.fx.render(v, v.videoWidth, v.videoHeight, cam.mask, bgSrc, r.w * this.k, r.h * this.k, camOpts(look, cam.glow, true, theme, t, false, parallax, warp), true);
    }
    const gpuFx = !!this.fx;
    cells(look.size).forEach((r, i) => {
      if (!overlaps(r, this.region)) return;
      const s = shots[i];
      if (s) paintCell(g, look, theme, i, r, s.faces, s.img.width, s.img.height, s.t, true, s.parts, gpuFx);
      else if (i === current) {
        if (cam.mask && look.bg !== 'none' && look.bg !== 'blur' && look.bg !== 'tree') paintBgMotion(g, look.bg, r.w, r.h, t);
        paintCell(g, look, theme, i, r, faces, v.videoWidth, v.videoHeight, t, true, cam.parts, gpuFx);
      }
    });
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.top, 0, 0);
    const inkKey = `${look.size}:${look.strokes.length}:${look.strokes.reduce((n, s) => n + s.p.length, 0)}:${this.k}`;
    if (inkKey !== this.inkKey) {
      this.inkKey = inkKey;
      const q = this.inks.getContext('2d')!;
      q.setTransform(1, 0, 0, 1, 0, 0);
      q.clearRect(0, 0, this.inks.width, this.inks.height);
      this.frame(q);
      drawStrokes(q, look.strokes, L.w, L.h);
    }
    if (look.strokes.length) g.drawImage(this.inks, 0, 0);
    this.frame(g);
    if (cam.includeStickers && look.stickers.length) paintStickers(g, look);
    if (ink.stroke) drawStroke(g, ink.stroke, L.w, L.h, look.strokes.length + 1);
    ink.sparks.draw(g, Math.min(L.w, L.h));
    if (ink.tip) drawTip(g, ink.tip, L.w, L.h);
  }

  /** 录视频：把三层叠成一张画到 out 上（out 的宽高比和取景框一样） */
  composite(out: HTMLCanvasElement, filter: string) {
    const g = out.getContext('2d')!;
    const s = out.width / this.under.width;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.under, 0, 0, out.width, out.height);
    const r = this.cell;
    const [x, y, w, h] = [(r.x - this.region.x) * this.k * s, (r.y - this.region.y) * this.k * s, r.w * this.k * s, r.h * this.k * s];
    if (this.fx) g.drawImage(this.fx.canvas, x, y, w, h);
    else {
      const v = this.video;
      const k = Math.max(w / v.videoWidth, h / v.videoHeight);
      const [cw, ch] = [w / k, h / k];
      g.save();
      g.beginPath();
      g.rect(x, y, w, h);
      g.clip();
      g.translate(x + w, y);
      g.scale(-1, 1);
      g.filter = filter || 'none';
      g.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, w, h);
      g.restore();
    }
    g.drawImage(this.over, 0, 0, out.width, out.height);
  }

  /** 取景框画布的宽高（像素） */
  get pixels(): [number, number] {
    return [this.under.width, this.under.height];
  }

  set writing(on: boolean) {
    this.over.style.pointerEvents = on ? 'auto' : 'none';
    this.over.style.cursor = on ? 'crosshair' : '';
  }
}
