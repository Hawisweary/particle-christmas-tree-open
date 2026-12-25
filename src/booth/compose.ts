import { THEMES, type Theme } from '../themes.ts';
import type { ThemeId } from '../state.ts';
import { BG_TINT, bgImage, paintBgMotion } from './bg.ts';
import { drawParts, type Part } from './body.ts';
import { offscreen, type CamOpts, type FaceWarp, type Mask } from './cam.ts';
import { acquireCanvas, releaseCanvas } from './canvasPool.ts';
import { drawProps, type Face } from './face.ts';
import { curtains, drawFx, frost, seeded, sparkle } from './fx.ts';
import { BADGES, cells, SIZES, type CaptionFont, type DateStyle, type Filter, type Look, type Rect } from './options.ts';
import { drawStrokes } from './pen.ts';
import { drawSticker } from './stickers.ts';

export interface Texts {
  title: string;
  message: string;
  signature: string;
  date: string;
  captionFont?: CaptionFont;
  dateStyle?: DateStyle;
}

type Ctx = CanvasRenderingContext2D;
type Img = HTMLCanvasElement;
/** 一次快门：没裁过的整幅画面（已镜像）、当时的脸、当时特效的时间，以及人像抠图、身体特效粒子和可选的实时树背景帧 */
export interface Shot {
  img: Img;
  faces: Face[];
  t: number;
  mask?: Mask | null;
  parts?: Part[];
  glow?: number;
  /** 选择“粒子圣诞树”背景时定格的背景快照 */
  treeBg?: HTMLCanvasElement | null;
  /** 动态四格花絮帧（可选，用于导出 4 格同步循环视频） */
  clip?: HTMLCanvasElement[];
}

const hexRgb = (h: string): [number, number, number] => {
  const s = h.replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** 将识别到的人脸锚点映射到当前画格 [0,1] UV 空间，供 WebGL2 实时瘦脸/大眼/小鼻液化使用 */
export function faceWarpOf(faces: readonly Face[], sw: number, sh: number, w: number, h: number): FaceWarp | null {
  const f = faces[0];
  if (!f || !sw || !sh || !w || !h) return null;
  const k = Math.max(w / sw, h / sh);
  const cw = w / k / sw;
  const ch = h / k / sh;
  const x0 = (1 - cw) / 2;
  const y0 = (1 - ch) / 2;
  const toUv = (px: number, py: number): [number, number] => [(px - x0) / cw, (py - y0) / ch];
  const lm = f.lm && f.lm.length >= 474 ? f.lm : null;
  const S = f.s;
  const aspect = sw / sh;
  const fx = S / aspect;
  const pt = (idx: number, fxOff: number, fyOff: number): [number, number] =>
    lm?.[idx] ? toUv(lm[idx]!.x, lm[idx]!.y) : toUv(f.x + fxOff * fx, f.y + fyOff * S);
  return {
    center: pt(1, (f.nx - f.x) / Math.max(1e-4, fx), (f.ny - f.y) / Math.max(1e-4, S)),
    eyeL: pt(468, -0.26, 0),
    eyeR: pt(473, 0.26, 0),
    noseL: pt(129, -0.1, 0.28),
    noseR: pt(358, 0.1, 0.28),
    jawL: pt(172, -0.42, 0.56),
    jawR: pt(397, 0.42, 0.56),
    size: S / ch,
  };
}

/** 这一格的摄像头处理参数；live 为真是实时的摄像头 */
export function camOpts(look: Look, glow: number, live: boolean, theme?: Theme, t = 0, raw = false, faceOff: [number, number] = [0, 0], warp: FaceWarp | null = null): CamOpts {
  return {
    filter: look.filter,
    bgMode: look.bg === 'none' ? 0 : look.bg === 'blur' ? 1 : 2,
    bgTint: BG_TINT[look.bg],
    bgOffset: faceOff,
    bgLive: live && look.bg === 'tree',
    beauty: look.beauty,
    beautyAmt: look.beautyAmt,
    skinTone: look.skinTone,
    slimFace: look.slimFace,
    bigEye: look.bigEye,
    slimNose: look.slimNose,
    warp,
    filterAmt: look.filterAmt,
    grainAmt: look.grainAmt,
    chromaAmt: look.chromaAmt,
    vignetteAmt: look.vignetteAmt,
    toon: look.toon,
    glow: look.move === 'glow' ? glow : 0,
    mirror: live,
    seed: live ? Math.random() * 100 : 7,
    raw,
    fxTime: t,
    fxAurora: look.fx.includes('aurora'),
    fxBokeh: look.fx.includes('bokeh'),
    fxGlow: look.fx.includes('glow'),
    fxFgBokeh: look.fx.includes('fgBokeh'),
    auroraA: theme ? hexRgb(theme.aurora[0]) : undefined,
    auroraB: theme ? hexRgb(theme.aurora[1]) : undefined,
    accent: theme ? hexRgb(theme.accent) : undefined,
  };
}

const SCRIPT = '"Pinyon Script","Kaiti SC","STKaiti","KaiTi",cursive';
const SERIF = '"Songti SC","STSong","Noto Serif SC","SimSun",serif';
const HAND = '"Kaiti SC","STKaiti","Bradley Hand","Comic Sans MS","PingFang SC",cursive';

/** 从视频或图片里按比例居中裁切；摄像头画面要镜像，和取景框里看到的一致 */
export function cropTo(src: CanvasImageSource, sw: number, sh: number, w: number, h: number, mirror: boolean): Img {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const k = Math.max(w / sw, h / sh);
  const cw = w / k;
  const ch = h / k;
  if (mirror) {
    g.translate(w, 0);
    g.scale(-1, 1);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, w, h);
  return c;
}

/** 直接改像素：Safari 的 canvas 不支持 ctx.filter */
function applyFilter(shot: Img, filter: Filter): Img {
  if (filter === 'none') return shot;
  const c = document.createElement('canvas');
  c.width = shot.width;
  c.height = shot.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(shot, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const r = seeded(7);
  const curve = (v: number, lift: number, gain: number) => {
    const t = v / 255;
    const s = t * t * (3 - 2 * t);
    return (lift + (1 - lift) * (t * 0.62 + s * 0.38)) * gain * 255;
  };
  const lut = (lift: number, gain: number) => Float32Array.from({ length: 256 }, (_, i) => curve(i, lift, gain));
  if (filter === 'film') {
    const [R, G, B] = [lut(0.05, 1.07), lut(0.035, 1.0), lut(0.07, 0.84)];
    for (let i = 0; i < d.length; i += 4) {
      const n = (r() - 0.5) * 13;
      const y = 0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!;
      d[i] = R[Math.round(d[i]! * 0.9 + y * 0.1)]! + n;
      d[i + 1] = G[Math.round(d[i + 1]! * 0.9 + y * 0.1)]! + n;
      d[i + 2] = B[Math.round(d[i + 2]! * 0.9 + y * 0.1)]! + n;
    }
  } else if (filter === 'cool') {
    const [R, G, B] = [lut(0.02, 0.95), lut(0.03, 1.0), lut(0.06, 1.07)];
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!;
      d[i] = R[Math.round(d[i]! * 0.92 + y * 0.08)]!;
      d[i + 1] = G[Math.round(d[i + 1]! * 0.92 + y * 0.08)]!;
      d[i + 2] = B[Math.round(d[i + 2]! * 0.88 + y * 0.12)]!;
    }
  } else if (filter === 'dream') {
    const [R, G, B] = [lut(0.07, 1.05), lut(0.06, 1.0), lut(0.09, 1.02)];
    for (let i = 0; i < d.length; i += 4) {
      d[i] = R[d[i]!]!;
      d[i + 1] = G[d[i + 1]!]!;
      d[i + 2] = B[d[i + 2]!]!;
    }
  } else {
    const L = lut(0.02, 1.04);
    for (let i = 0; i < d.length; i += 4) {
      const y = Math.min(255, Math.round(0.34 * d[i]! + 0.56 * d[i + 1]! + 0.1 * d[i + 2]!));
      d[i] = d[i + 1] = d[i + 2] = L[y]! + (r() - 0.5) * 11;
    }
  }
  g.putImageData(img, 0, 0);
  if (filter === 'dream') {
    // 缩小再放大就是模糊，不依赖 ctx.filter；叠上去亮部会晕开（复用画布池）
    const small = acquireCanvas(c.width / 22, c.height / 22);
    const q = small.getContext('2d')!;
    q.imageSmoothingQuality = 'high';
    q.drawImage(c, 0, 0, small.width, small.height);
    g.imageSmoothingQuality = 'high';
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = 0.42;
    g.drawImage(small, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    releaseCanvas(small);
  }
  return c;
}

function placeholder(w: number, h: number, t: Theme): Img {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, t.ribbonA);
  bg.addColorStop(1, t.glow);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,.3)';
  const r = Math.min(w, h) * 0.15;
  g.beginPath();
  g.arc(w / 2, h * 0.43, r, 0, 7);
  g.fill();
  g.beginPath();
  g.ellipse(w / 2, h * 0.43 + r * 3.1, r * 2.1, r * 1.8, 0, Math.PI, 0);
  g.fill();
  return c;
}

const filtered = new WeakMap<Img, Map<string, Img>>();
/**
 * 原始画面裁进一格，再换背景、美颜、上滤镜；同一张、同一格、同样的设置只算一次，装饰时改别的不用重算。
 * 有 WebGL2 时和取景框用同一个着色器，没有时只做滤镜。
 */
export function cellImage(shot: Shot, w: number, h: number, look: Look, theme?: Theme, raw = false): Img {
  const src = shot.img;
  const warp = !raw && (look.slimFace > 0 || look.bigEye > 0 || look.slimNose > 0) ? faceWarpOf(shot.faces, src.width, src.height, w, h) : null;
  const o = camOpts(look, shot.glow ?? 0.3, false, theme, shot.t, raw, [0, 0], warp);
  const [W, H] = [Math.round(w), Math.round(h)];
  const fx = offscreen();
  const key = fx ? `${W}x${H}:${JSON.stringify(o)}:${shot.treeBg ? 'tb' : ''}` : `${W}x${H}:${look.filter}:${raw}`;
  let m = filtered.get(src);
  if (!m) filtered.set(src, (m = new Map()));
  let c = m.get(key);
  if (!c) {
    if (m.size > 6) m.clear();
    const bgSrc = look.bg === 'tree' ? (shot.treeBg ?? null) : bgImage(look.bg, W, H);
    if (fx && fx.render(src, src.width, src.height, shot.mask ?? null, bgSrc, W, H, o)) {
      c = document.createElement('canvas');
      [c.width, c.height] = [W, H];
      const cg = c.getContext('2d')!;
      cg.drawImage(fx.canvas, 0, 0);
      if (!raw && look.bg !== 'none' && look.bg !== 'blur' && look.bg !== 'tree' && shot.mask) {
        paintBgMotion(cg, look.bg, W, H, shot.t);
      }
    } else c = raw ? cropTo(src, src.width, src.height, W, H, false) : applyFilter(cropTo(src, src.width, src.height, W, H, false), look.filter);
    m.set(key, c);
  }
  return c;
}

const isDark = (l: Look) => l.style === 'star' || l.style === 'film' || l.style === 'aurora';

/** 第一层：底色、纹理、手帐的白卡，再把 photo(i) 给的照片放进各格。坐标系是成片像素 */
export function paintUnder(g: Ctx, look: Look, theme: Theme, photo: (i: number, r: Rect) => CanvasImageSource | null) {
  const L = SIZES[look.size];
  const st = look.style;
  if (look.size === 'full') {
    g.fillStyle = '#000';
    g.fillRect(0, 0, L.w, L.h);
    const r = cells(look.size)[0]!;
    const src = photo(0, r);
    if (src) g.drawImage(src, r.x, r.y, r.w, r.h);
    return;
  }
  if (st === 'film') g.fillStyle = '#0d0b0a';
  else if (st === 'kraft') g.fillStyle = '#c9a679';
  else if (isDark(look)) {
    const bg = g.createLinearGradient(0, 0, L.w * 0.4, L.h);
    bg.addColorStop(0, theme.dark);
    bg.addColorStop(1, theme.bg);
    g.fillStyle = bg;
  } else g.fillStyle = theme.paper;
  g.fillRect(0, 0, L.w, L.h);
  if (st === 'ribbon') stripes(g, L.w, L.h, theme);
  if (st === 'aurora') nightSky(g, L.w, L.h, theme);
  if (st === 'kraft') kraftPaper(g, L.w, L.h);
  if (st === 'film') sprockets(g, L.w, L.h, theme);
  if (!isDark(look) && st !== 'kraft') paperGrain(g, L.w, L.h);
  cells(look.size).forEach((r, i) => {
    if (st === 'kraft') {
      g.save();
      g.shadowColor = 'rgba(50,30,10,.45)';
      g.shadowBlur = 22;
      g.shadowOffsetY = 8;
      g.fillStyle = '#fffdf8';
      g.fillRect(r.x - 16, r.y - 16, r.w + 32, r.h + 32);
      g.restore();
    }
    const src = photo(i, r);
    if (src) {
      g.drawImage(src, r.x, r.y, r.w, r.h);
      // 照片槽微弱内阴影，模拟实体拍立得相纸凹陷层次
      g.save();
      g.strokeStyle = 'rgba(0,0,0,0.16)';
      g.lineWidth = 4;
      g.strokeRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
      g.restore();
    }
  });
}

/** 第二层，压在一格照片上：先戴道具，再撒身体特效的粒子，最后下特效。gpuFx 为真时跳过已由着色器合成的极光/光斑/暖光 */
export function paintCell(
  g: Ctx, look: Look, theme: Theme, i: number, r: Rect, faces: readonly Face[], sw: number, sh: number, t: number,
  live = false, parts: readonly Part[] = [], gpuFx = false,
) {
  drawProps(g, look.props, faces, sw, sh, r, t, live, {
    scarf: look.scarf, makeup: look.makeup, eyeLight: look.eyeLight, autoPair: look.autoPair,
    reactions: look.reactions, faceMesh: look.faceMesh, exprSens: look.exprSens,
  });
  if (look.move !== 'none') drawParts(g, parts, sw, sh, r);
  for (const f of look.fx) {
    if (gpuFx && (f === 'aurora' || f === 'bokeh' || f === 'glow' || f === 'fgBokeh')) continue;
    drawFx(g, f, r, theme, 100 + i * 7, t, live);
  }
}

/** 第三层：格子描边、相框装饰、复古 LED 日期戳、角标印章和文字（全屏无框模式仅保留日期/角标） */
export function paintOver(g: Ctx, look: Look, texts: Texts, theme: Theme) {
  const L = SIZES[look.size];
  const rects = cells(look.size);
  const last = rects[rects.length - 1]!;
  const big = look.size === 'strip' ? 1.45 : look.size === 'grid' || look.size === 'wide' || look.size === 'hd169' ? 1.2 : 1;
  const badge = BADGES[look.badge];
  if (badge?.text) {
    g.save();
    const padX = 24 * big;
    const padY = 18 * big;
    g.font = `600 ${Math.round(24 * big)}px "Helvetica Neue", ui-sans-serif, sans-serif`;
    const tw = g.measureText(badge.text).width;
    const bx = last.x + padX;
    const by = look.size === 'full' ? last.y + padY : last.y + last.h - padY - 40 * big;
    g.fillStyle = 'rgba(10,12,18,0.46)';
    g.beginPath();
    g.roundRect(bx - 12 * big, by - 4 * big, tw + 24 * big, 38 * big, 19 * big);
    g.fill();
    g.fillStyle = 'rgba(255,248,232,0.92)';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(badge.text, bx, by + 15 * big);
    g.restore();
  }
  if ((texts.dateStyle ?? look.dateStyle) === 'led' && texts.date) drawLedDate(g, last, texts.date, big);
  if (look.size === 'full') return;
  const st = look.style;
  const dark = isDark(look);
  g.lineWidth = 3;
  g.strokeStyle = st === 'film' ? 'rgba(255,255,255,.1)' : dark ? theme.accent : 'rgba(0,0,0,.14)';
  for (const r of rects) g.strokeRect(r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3);
  if (st === 'star') rects.forEach((r, i) => stars(g, r, theme, 11 + i));
  if (st === 'snow') rects.forEach((r, i) => frost(g, r, theme, 23 + i));
  if (st === 'kraft') rects.forEach((r, i) => tape(g, r, theme, 40 + i));
  if (st === 'ribbon') bow(g, L.w / 2, last.y + last.h + 4, 0.82 * big, theme);
  const top = last.y + last.h;
  const ink = st === 'film' ? '#ffb45c' : st === 'kraft' ? '#4a2d14' : dark ? theme.accent : theme.ink;
  const shownTexts: Texts = {
    ...texts,
    date: (texts.dateStyle ?? look.dateStyle) === 'classic' ? texts.date : '',
  };
  drawTexts(g, L.w, top + (st === 'ribbon' ? (look.size === 'strip' ? 70 : 36 * big) : 0), L.h, shownTexts, ink, big, texts.captionFont ?? look.captionFont);
}

export function paintStickers(g: Ctx, look: Look) {
  const L = SIZES[look.size];
  const unit = Math.min(L.w, L.h);
  for (const s of look.stickers) {
    g.save();
    g.translate(s.x * L.w, s.y * L.h);
    g.rotate(s.r);
    drawSticker(g, s.kind, s.s * unit, s.text);
    g.restore();
  }
}

/**
 * 合成成片。shots 为空时画占位人像（相框缩略图用）。
 * gpuFx：为真时跳过已在 CamFx GPU 着色器里画过的极光/光斑/暖光。
 */
export function compose(shots: Shot[], look: Look, texts: Texts, themeId: ThemeId, withStickers = true, raw = false): HTMLCanvasElement {
  const L = SIZES[look.size];
  const theme = THEMES[themeId];
  const c = document.createElement('canvas');
  c.width = L.w;
  c.height = L.h;
  const g = c.getContext('2d')!;
  const hasGl = !raw && !!offscreen();
  const shot = (i: number) => shots[i % shots.length];
  paintUnder(g, look, theme, (i, r) => (shots.length ? cellImage(shot(i)!, r.w, r.h, look, theme, raw) : placeholder(r.w, r.h, theme)));
  if (!raw) {
    cells(look.size).forEach((r, i) => {
      const s = shot(i);
      if (s) paintCell(g, look, theme, i, r, s.faces, s.img.width, s.img.height, s.t, false, s.parts, hasGl);
      else paintCell(g, look, theme, i, r, [], 0, 0, 0, false, [], hasGl);
    });
  }
  paintOver(g, look, texts, theme);
  if (!raw) drawStrokes(g, look.strokes, L.w, L.h);
  if (withStickers && !raw) paintStickers(g, look);
  return c;
}

/** 纸质相框微纤维纹理，按尺寸缓存 */
const grainCache = new Map<string, HTMLCanvasElement>();
function paperGrain(g: Ctx, w: number, h: number) {
  const key = `${w}x${h}`;
  let tile = grainCache.get(key);
  if (!tile) {
    if (grainCache.size > 6) grainCache.clear();
    tile = document.createElement('canvas');
    tile.width = Math.min(256, w);
    tile.height = Math.min(256, h);
    const q = tile.getContext('2d')!;
    const rnd = seeded(19);
    for (let i = 0; i < 420; i++) {
      q.fillStyle = rnd() < 0.5 ? 'rgba(90,70,40,0.032)' : 'rgba(255,255,255,0.05)';
      q.fillRect(rnd() * tile.width, rnd() * tile.height, 1 + rnd() * 2, 1 + rnd() * 1.5);
    }
    grainCache.set(key, tile);
  }
  const pat = g.createPattern(tile, 'repeat');
  if (pat) {
    g.save();
    g.fillStyle = pat;
    g.fillRect(0, 0, w, h);
    g.restore();
  }
}

/** 复古胶片相机 LED 橙红日期戳（Dazz Cam / NOMO CAM 风格） */
function drawLedDate(g: Ctx, r: Rect, date: string, k: number) {
  const stamp = `'${date.replace(/\./g, ' ')}`;
  g.save();
  g.font = `600 ${Math.round(30 * k)}px "Courier New", ui-monospace, Menlo, monospace`;
  g.textAlign = 'right';
  g.textBaseline = 'bottom';
  g.shadowColor = 'rgba(255, 78, 28, 0.85)';
  g.shadowBlur = 10 * k;
  g.fillStyle = '#ff6a33';
  g.fillText(stamp, r.x + r.w - 28 * k, r.y + r.h - 22 * k);
  g.shadowBlur = 0;
  g.fillStyle = '#ffbd7a';
  g.globalAlpha = 0.65;
  g.fillText(stamp, r.x + r.w - 28 * k, r.y + r.h - 22 * k);
  g.restore();
}

/** 极光夜相框：夜空、星星、极光，底下一排雪山 */
function nightSky(g: Ctx, w: number, h: number, t: Theme) {
  const rnd = seeded(5);
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, t.sky[0]);
  bg.addColorStop(1, t.sky[1]);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.save();
  g.globalCompositeOperation = 'screen';
  curtains(g, { x: 0, y: -h * 0.12, w, h: h * 0.8 }, t, rnd, 0.9);
  curtains(g, { x: 0, y: h - Math.min(w, h) * 0.55, w, h: Math.min(w, h) * 0.5 }, t, rnd, 0.6);
  g.restore();
  g.fillStyle = '#eaf4ff';
  for (let i = 0; i < 180; i++) {
    g.globalAlpha = 0.18 + rnd() * 0.48;
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, 0.8 + Math.pow(rnd(), 6) * 2.6, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
  const m = Math.min(w, h);
  for (const [k, c, s] of [[0.16, '#20436f', 0.8], [0.1, '#0b1e3a', 1.3]] as const) {
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 6) {
      const f = (x / m) * 6 * s + k * 40;
      const ridge = 1 - Math.abs(Math.sin(f)) * 0.5 - Math.abs(Math.sin(f * 2.3 + 1)) * 0.28 - Math.abs(Math.sin(f * 5.1)) * 0.14 - Math.abs(Math.sin(f * 11.7)) * 0.07;
      g.lineTo(x, h - m * k * (0.35 + 0.75 * ridge));
    }
    g.lineTo(w, h);
    g.fill();
  }
}

function kraftPaper(g: Ctx, w: number, h: number) {
  const rnd = seeded(9);
  for (let i = 0; i < (w * h) / 900; i++) {
    g.strokeStyle = rnd() < 0.5 ? 'rgba(90,55,20,.16)' : 'rgba(255,240,210,.2)';
    g.lineWidth = 0.8 + rnd();
    const x = rnd() * w;
    const y = rnd() * h;
    const a = rnd() * 6.3;
    const l = 4 + rnd() * 16;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.55);
  v.addColorStop(0, 'rgba(80,45,10,0)');
  v.addColorStop(1, 'rgba(80,45,10,.3)');
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);
}

/** 两条和纸胶带，压在照片对角上，再配一枝冬青 */
function tape(g: Ctx, r: Rect, t: Theme, seed: number) {
  const rnd = seeded(seed);
  const u = Math.min(r.w, r.h);
  const one = (x: number, y: number, a: number, color: string) => {
    const [w, h] = [u * 0.3, u * 0.075];
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.globalAlpha = 0.88;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(-w / 2, -h / 2);
    g.lineTo(w / 2, -h / 2);
    for (let i = 1; i <= 6; i++) g.lineTo(w / 2 - (i % 2) * h * 0.12, -h / 2 + (h * i) / 6);
    g.lineTo(-w / 2, h / 2);
    for (let i = 1; i <= 6; i++) g.lineTo(-w / 2 + (i % 2) * h * 0.12, h / 2 - (h * i) / 6);
    g.fill();
    g.globalAlpha = 0.5;
    g.fillStyle = '#fff';
    for (let i = -3; i <= 3; i++) {
      g.beginPath();
      g.arc((i * w) / 7.4, (i % 2) * h * 0.16, h * 0.09, 0, 7);
      g.fill();
    }
    g.restore();
  };
  one(r.x + u * 0.06, r.y + u * 0.05, -0.75 + rnd() * 0.12, t.ribbonB);
  one(r.x + r.w - u * 0.06, r.y + r.h - u * 0.05, -0.75 + rnd() * 0.12, t.ribbonA);
  g.save();
  g.translate(r.x + r.w - u * 0.06, r.y + u * 0.04);
  g.rotate(0.5);
  drawSticker(g, 'holly', u * 0.2);
  g.restore();
}

/** 胶片两侧的齿孔和片边字 */
function sprockets(g: Ctx, w: number, h: number, t: Theme) {
  const hw = 30;
  const hh = 22;
  const step = h / Math.round(h / 62);
  for (let y = step / 2; y < h; y += step)
    for (const x of [33, w - 33]) {
      g.fillStyle = '#f6efe2';
      g.beginPath();
      g.roundRect(x - hw / 2, y - hh / 2, hw, hh, 6);
      g.fill();
    }
  g.save();
  g.fillStyle = t.accent;
  g.globalAlpha = 0.85;
  g.font = '600 13px ui-monospace,Menlo,Consolas,monospace';
  for (let i = 0; i * 520 < h; i++) {
    g.save();
    g.translate(57, i * 520 + 250);
    g.rotate(-Math.PI / 2);
    g.textBaseline = 'middle';
    g.fillText(`${24 + i}A ▸ XMAS 400`, 0, 0);
    g.restore();
  }
  g.restore();
}

function fitFont(g: Ctx, text: string, size: number, family: string, max: number) {
  let s = size;
  do {
    g.font = `${s}px ${family}`;
    if (g.measureText(text).width <= max) break;
    s -= 2;
  } while (s > 18);
  return s;
}

function drawTexts(g: Ctx, w: number, top: number, bottom: number, t: Texts, color: string, k: number, capFont: CaptionFont = 'serif') {
  const foot = [t.signature, t.date].filter(Boolean).join('  ·  ');
  const msgFont = capFont === 'script' ? SCRIPT : capFont === 'hand' ? HAND : SERIF;
  const lines = [
    { s: t.title, size: 104 * k, f: SCRIPT, lh: 1.02, a: 1 },
    { s: t.message, size: (capFont === 'script' ? 54 : 38) * k, f: msgFont, lh: 1.45, a: 0.94 },
    { s: foot, size: 28 * k, f: SERIF, lh: 1.6, a: 0.7 },
  ].filter((l) => l.s.trim());
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  const sized = lines.map((l) => ({ ...l, size: fitFont(g, l.s, l.size, l.f, w * 0.86) }));
  // 三行都有时整体收一点，保证不贴边
  const total = sized.reduce((n, l) => n + l.size * l.lh, 0);
  const room = bottom - top - 44 * k;
  const squeeze = Math.min(1, room / total);
  let y = (top + bottom) / 2 - (total * squeeze) / 2 - 4 * k;
  for (const l of sized) {
    const size = l.size * squeeze;
    const lh = size * l.lh;
    g.font = `${size}px ${l.f}`;
    g.globalAlpha = l.a;
    g.fillText(l.s, w / 2, y + lh / 2);
    y += lh;
  }
  g.globalAlpha = 1;
}

/** 沿照片外缘克制地撒一圈细星点，不压进照片主体 */
function stars(g: Ctx, r: Rect, t: Theme, seed: number) {
  const rnd = seeded(seed);
  const per = 2 * (r.w + r.h);
  const n = Math.round(per / 14);
  const colors = [t.accent, t.accent, t.particles[4], t.particles[5]];
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    let d = rnd() * per;
    const side = rnd() < 0.85 ? 1 : -1;
    const off = side * Math.pow(rnd(), 2.0) * (side > 0 ? 38 : 16);
    let x: number;
    let y: number;
    if (d < r.w) [x, y] = [r.x + d, r.y - off];
    else if ((d -= r.w) < r.h) [x, y] = [r.x + r.w + off, r.y + d];
    else if ((d -= r.h) < r.w) [x, y] = [r.x + d, r.y + r.h + off];
    else [x, y] = [r.x - off, r.y + (d - r.w)];
    const s = 0.8 + Math.pow(rnd(), 5) * 4.2;
    g.globalAlpha = 0.22 + rnd() * 0.35;
    g.fillStyle = colors[Math.floor(rnd() * 4)]!;
    g.beginPath();
    g.arc(x, y, s, 0, 7);
    g.fill();
    if (s > 4.2) sparkle(g, x, y, s * 3.8);
  }
  g.restore();
}

/** 外缘一圈斜纹丝带 */
function stripes(g: Ctx, w: number, h: number, t: Theme) {
  const b = 30;
  g.save();
  g.beginPath();
  g.rect(0, 0, w, h);
  g.rect(b, b, w - 2 * b, h - 2 * b);
  g.clip('evenodd');
  const step = 34;
  for (let i = -Math.ceil(h / step); i < (w + h) / step; i++) {
    g.fillStyle = [t.ribbonB, t.paper, t.ribbonA, t.paper][((i % 4) + 4) % 4]!;
    g.beginPath();
    g.moveTo(i * step, 0);
    g.lineTo((i + 1) * step, 0);
    g.lineTo((i + 1) * step + h, h);
    g.lineTo(i * step + h, h);
    g.fill();
  }
  g.restore();
}

/** 蝴蝶结，压在照片下沿 */
function bow(g: Ctx, x: number, y: number, k: number, t: Theme) {
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.shadowColor = 'rgba(0,0,0,.28)';
  g.shadowBlur = 14;
  g.shadowOffsetY = 5;
  const shade = (c: string, m: number) => {
    const v = [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(c.slice(i, i + 2), 16) * m))));
    return `rgb(${v.join(',')})`;
  };
  for (const s of [-1, 1]) {
    g.save();
    g.scale(s, 1);
    // 飘带
    g.fillStyle = shade(t.ribbonA, 0.92);
    g.beginPath();
    g.moveTo(4, 4);
    g.bezierCurveTo(44, 26, 70, 46, 122, 66);
    g.lineTo(106, 80);
    g.lineTo(104, 100);
    g.bezierCurveTo(58, 78, 26, 48, 0, 16);
    g.fill();
    // 环
    const grad = g.createLinearGradient(0, -40, 140, 30);
    grad.addColorStop(0, shade(t.ribbonB, 0.72));
    grad.addColorStop(0.45, shade(t.ribbonB, 1.12));
    grad.addColorStop(1, shade(t.ribbonB, 0.82));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(40, -74, 150, -78, 150, -12);
    g.bezierCurveTo(150, 44, 50, 38, 0, 6);
    g.fill();
    g.shadowColor = 'transparent';
    g.fillStyle = shade(t.ribbonB, 0.5);
    g.beginPath();
    g.moveTo(22, -4);
    g.bezierCurveTo(58, -42, 122, -44, 122, -12);
    g.bezierCurveTo(120, 14, 60, 12, 22, -4);
    g.fill();
    g.restore();
  }
  g.fillStyle = t.ribbonB;
  g.beginPath();
  g.roundRect(-20, -22, 40, 46, 12);
  g.fill();
  g.restore();
}

/** 导出社交分享版（限制最长边 1280px，JPEG 高画质，体积小适合微信/小红书） */
export async function toSocialBlob(c: HTMLCanvasElement, maxEdge = 1280): Promise<Blob> {
  const k = Math.min(1, maxEdge / Math.max(c.width, c.height));
  const target = k < 1 ? acquireCanvas(c.width * k, c.height * k) : c;
  if (k < 1) {
    const g = target.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, target.width, target.height);
  }
  try {
    return await new Promise<Blob>((ok, no) =>
      target.toBlob((b) => (b ? ok(b) : no(new Error('无法导出图片'))), 'image/jpeg', 0.9),
    );
  } finally {
    if (k < 1) releaseCanvas(target);
  }
}

/** 导出 PNG。照片条写入 600 dpi，打印出来正好 2 × 6 英寸。 */
export async function toPng(c: HTMLCanvasElement, dpi?: number): Promise<Blob> {
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('无法导出图片'))), 'image/png'));
  if (!dpi) return blob;
  const src = new Uint8Array(await blob.arrayBuffer());
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  v.setUint32(8, ppm);
  v.setUint32(12, ppm);
  chunk[16] = 1;
  let crc = ~0;
  for (let i = 4; i < 17; i++) {
    crc ^= chunk[i]!;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  v.setUint32(17, ~crc >>> 0);
  // 放在文件头和 IHDR 之后，共 33 字节
  return new Blob([src.subarray(0, 33), chunk, src.subarray(33)], { type: 'image/png' });
}
