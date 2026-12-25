/** Photobooth 能选的东西，名字都集中在这里；界面、合成和"一句话"解析共用。 */
export type Size = 'polaroid' | 'square' | 'story' | 'wide' | 'hd169' | 'cinema' | 'p45' | 'full' | 'grid' | 'strip';
export type Style = 'star' | 'snow' | 'ribbon' | 'film' | 'aurora' | 'kraft';
export type Filter = 'none' | 'film' | 'cool' | 'dream' | 'mono' | 'portra' | 'cinestill' | 'fuji' | 'hp5' | 'custom';
export type Fx = 'snow' | 'sparkle' | 'bokeh' | 'glow' | 'hearts' | 'aurora' | 'meteor' | 'frost' | 'fgBokeh';
/** 跟着脸走的道具，一次戴一套 */
export type Prop = 'none' | 'santa' | 'deer' | 'stars' | 'halo' | 'crown' | 'wreath' | 'beard' | 'elf' | 'ice' | 'gems';
/** 角标印章 */
export type BadgeKind = 'none' | 'winter' | 'merry' | 'cozy' | 'xmas';
/** 换背景：原背景、虚化、画好的场景，或者直接使用背后真实的粒子圣诞树 */
export type Bg = 'none' | 'blur' | 'town' | 'cabin' | 'galaxy' | 'tree';
/** 跟着身体动的特效：动得越厉害越多 */
export type Move = 'none' | 'snow' | 'confetti' | 'stardust' | 'glow';
export type DateStyle = 'classic' | 'led' | 'off';
export type CaptionFont = 'script' | 'serif' | 'hand';
export type BrushKind = 'sparkler' | 'neon' | 'chalk' | 'flakes' | 'hearts' | 'eraser';
export type StickerKind =
  | 'hat' | 'antlers' | 'bow' | 'star' | 'heart' | 'flake' | 'bell' | 'gift' | 'candy' | 'tree' | 'ginger' | 'snowman' | 'moon' | 'holly' | 'text';

export interface Rect { x: number; y: number; w: number; h: number }
interface SizeDef { name: string; note: string; w: number; h: number; cols: number; rows: number; gap: number; photo: Rect }

export const SIZES: Record<Size, SizeDef> = {
  polaroid: { name: '拍立得', note: '3:4', w: 1080, h: 1440, cols: 1, rows: 1, gap: 0, photo: { x: 66, y: 66, w: 948, h: 1090 } },
  square: { name: '方形', note: '1:1', w: 1440, h: 1440, cols: 1, rows: 1, gap: 0, photo: { x: 76, y: 76, w: 1288, h: 1060 } },
  p45: { name: '社媒竖屏', note: '4:5', w: 1080, h: 1350, cols: 1, rows: 1, gap: 0, photo: { x: 52, y: 52, w: 976, h: 1068 } },
  story: { name: '手机竖屏', note: '9:16', w: 1080, h: 1920, cols: 1, rows: 1, gap: 0, photo: { x: 64, y: 64, w: 952, h: 1480 } },
  wide: { name: '明信片', note: '3:2', w: 1800, h: 1200, cols: 1, rows: 1, gap: 0, photo: { x: 70, y: 70, w: 1660, h: 860 } },
  hd169: { name: '16:9 横屏', note: '16:9', w: 1920, h: 1080, cols: 1, rows: 1, gap: 0, photo: { x: 48, y: 40, w: 1824, h: 892 } },
  cinema: { name: '21:9 电影', note: '21:9', w: 2100, h: 900, cols: 1, rows: 1, gap: 0, photo: { x: 36, y: 30, w: 2028, h: 740 } },
  full: { name: '全屏无框', note: '16:9', w: 1920, h: 1080, cols: 1, rows: 1, gap: 0, photo: { x: 0, y: 0, w: 1920, h: 1080 } },
  grid: { name: '四宫格', note: '2×2', w: 1600, h: 1900, cols: 2, rows: 2, gap: 32, photo: { x: 68, y: 68, w: 716, h: 716 } },
  strip: { name: '四格长条', note: '2×6 寸', w: 1200, h: 3600, cols: 1, rows: 4, gap: 40, photo: { x: 84, y: 84, w: 1032, h: 736 } },
};
export const STYLES: Record<Style, string> = { star: '星点', snow: '窗花', ribbon: '丝带', film: '电影胶片', aurora: '极光夜', kraft: '手帐' };
export const FILTERS: Record<Filter, string> = {
  none: '原图', film: '暖调', cool: '冷调', dream: '柔光', mono: '黑白',
  portra: 'Portra 400', cinestill: '800T 霓虹', fuji: 'Fuji 400H', hp5: 'HP5 银盐', custom: '导入 .cube',
};
export const FXS: Record<Fx, string> = { snow: '飘雪', sparkle: '星光', bokeh: '光斑', glow: '暖光', hearts: '飘爱心', aurora: '极光', meteor: '流星', frost: '结霜', fgBokeh: '前景彩灯' };
export const PROPS: Record<Prop, string> = {
  none: '不戴', santa: '圣诞帽', deer: '驯鹿', stars: '星星发箍', halo: '天使光环', crown: '雪花王冠', wreath: '冬青花环',
  beard: '胡子眼镜', elf: '精灵耳', ice: '冰晶面具', gems: '碎钻泪痣',
};
export const BADGES: Record<BadgeKind, { name: string; text: string }> = {
  none: { name: '无角标', text: '' },
  winter: { name: 'Winter', text: '2026 Winter · Eve' },
  merry: { name: 'Merry', text: 'Merry & Bright' },
  cozy: { name: 'Cozy', text: 'Cozy Night' },
  xmas: { name: 'No.25', text: 'No.25 XMAS' },
};
export const BGS: Record<Bg, string> = { none: '原背景', blur: '背景虚化', town: '雪夜小镇', cabin: '圣诞小屋', galaxy: '星空', tree: '粒子圣诞树' };
export const BRUSHES: Record<BrushKind, string> = { sparkler: '仙女棒', neon: '霓虹', chalk: '粉笔', flakes: '雪花', hearts: '爱心', eraser: '橡皮' };
export const DATE_STYLES: Record<DateStyle, string> = { classic: '经典', led: '复古 LED', off: '隐藏' };
export const CAPTION_FONTS: Record<CaptionFont, string> = { script: '花体', serif: '衬线', hand: '手写' };
export const MOVES: Record<Move, string> = { none: '不加', snow: '扭一扭下雪', confetti: '彩带礼花', stardust: '星尘拖尾', glow: '发光描边' };
/** 美颜一栏的三个开关 */
export const FACEFX = { beauty: '磨皮美白', makeup: '圣诞妆', toon: '卡通画风' } as const;
export type FaceFx = keyof typeof FACEFX;
/** 写字的颜色：金、白、红、冰蓝 */
export const PENS = ['#ffd27a', '#ffffff', '#ff5f7e', '#8fe3ff'] as const;
export const STICKERS: Record<Exclude<StickerKind, 'text'>, string> = {
  hat: '圣诞帽', antlers: '鹿角', bow: '蝴蝶结', star: '星星', heart: '爱心', flake: '雪花', bell: '铃铛', gift: '礼物', candy: '拐杖糖', tree: '圣诞树', ginger: '姜饼人', snowman: '雪人', moon: '月亮', holly: '冬青',
};

/** x、y 是贴纸中心占成片宽、高的比例；s 是宽度占成片短边的比例；r 是弧度 */
export interface Sticker { id: number; kind: StickerKind; x: number; y: number; s: number; r: number; text?: string }

/** 一笔字：p 是成片宽、高比例坐标，依次 x、y；b 是笔刷种类；t 是各点秒数（算速度压感用） */
export interface Stroke { c: string; p: number[]; b?: BrushKind; t?: number[] }

export interface Look {
  size: Size;
  style: Style;
  filter: Filter;
  fx: Fx[];
  props: Prop;
  /** 脖子上围一条围巾，和头上的道具一起戴 */
  scarf: boolean;
  bg: Bg;
  beauty: boolean;
  makeup: boolean;
  toon: boolean;
  move: Move;
  beautyAmt: number;
  filterAmt: number;
  grainAmt: number;
  vignetteAmt: number;
  /** 美颜细调：肤色冷暖 (-1..1)、眼神光与牙白提亮 */
  skinTone: number;
  eyeLight: boolean;
  /** 多人合照自动分工（一人圣诞帽、一人驯鹿等） */
  autoPair: boolean;
  /** 3D 专业模式子选项：表情动效开关、灵敏度 (0.5..1.5)、AR 面部网格线与姿态读数 */
  reactions: boolean;
  faceMesh: boolean;
  exprSens: number;
  /** WebGL 网格液化美型：瘦脸、大眼、小鼻 (0..1) */
  slimFace: number;
  bigEye: number;
  slimNose: number;
  /** 胶片边缘色散强度 (0..1) */
  chromaAmt: number;
  /** 角落时间/祝福角标 */
  badge: BadgeKind;
  caption: string;
  captionFont: CaptionFont;
  dateStyle: DateStyle;
  brush: BrushKind;
  stickers: Sticker[];
  strokes: Stroke[];
}

export interface PresetDef {
  id: string;
  name: string;
  patch: Partial<Look>;
}
export const PRESETS: PresetDef[] = [
  { id: 'snow-kr', name: '初雪韩系', patch: { style: 'snow', filter: 'fuji', filterAmt: 0.9, fx: ['snow', 'frost', 'sparkle'], beauty: true, beautyAmt: 0.8, skinTone: -0.22, makeup: true, eyeLight: true, grainAmt: 0.14, vignetteAmt: 0.1, dateStyle: 'classic', badge: 'winter' } },
  { id: 'ccd', name: '复古 CCD', patch: { style: 'film', filter: 'film', filterAmt: 0.88, fx: [], grainAmt: 0.45, vignetteAmt: 0.36, dateStyle: 'led', captionFont: 'hand', badge: 'xmas' } },
  { id: 'neon-800t', name: '霓虹 800T', patch: { style: 'aurora', filter: 'cinestill', filterAmt: 0.92, fx: ['bokeh', 'fgBokeh'], grainAmt: 0.36, vignetteAmt: 0.32, dateStyle: 'led', badge: 'merry' } },
  { id: 'cozy', name: '壁炉暖橘', patch: { style: 'kraft', filter: 'portra', filterAmt: 0.9, fx: ['glow', 'fgBokeh'], beauty: true, beautyAmt: 0.72, skinTone: 0.32, makeup: true, eyeLight: true, grainAmt: 0.24, vignetteAmt: 0.22, dateStyle: 'classic', badge: 'cozy' } },
  { id: 'silver', name: '清冷银盐', patch: { style: 'film', filter: 'hp5', filterAmt: 1.0, fx: [], grainAmt: 0.42, vignetteAmt: 0.38, dateStyle: 'led', badge: 'winter' } },
];

export const newLook = (): Look => ({
  size: 'polaroid', style: 'star', filter: 'none', fx: [], props: 'none', scarf: false,
  bg: 'none', beauty: false, makeup: false, toon: false, move: 'none',
  beautyAmt: 0.72, filterAmt: 0.85, grainAmt: 0.22, vignetteAmt: 0.18,
  skinTone: 0, eyeLight: false, autoPair: false, badge: 'none',
  slimFace: 0, bigEye: 0, slimNose: 0, chromaAmt: 0,
  reactions: true, faceMesh: false, exprSens: 1.0,
  caption: '', captionFont: 'serif', dateStyle: 'classic', brush: 'sparkler',
  stickers: [], strokes: [],
});
export const copyLook = (l: Look): Look => ({
  ...l,
  fx: [...l.fx],
  stickers: l.stickers.map((s) => ({ ...s })),
  strokes: l.strokes.map((s) => ({ ...s, p: [...s.p], ...(s.t ? { t: [...s.t] } : {}) })),
});

export const shotCount = (s: Size) => SIZES[s].cols * SIZES[s].rows;
export const cells = (s: Size): Rect[] => {
  const { photo: p, cols, rows, gap } = SIZES[s];
  return Array.from({ length: cols * rows }, (_, i) => ({ x: p.x + (i % cols) * (p.w + gap), y: p.y + Math.floor(i / cols) * (p.h + gap), w: p.w, h: p.h }));
};

/** 照片区域（所有格子合起来）占成片的比例 */
const area = (size: Size): Rect => {
  const L = SIZES[size];
  const c = cells(size);
  const z = c[c.length - 1]!;
  return { x: L.photo.x / L.w, y: L.photo.y / L.h, w: (z.x + z.w - L.photo.x) / L.w, h: (z.y + z.h - L.photo.y) / L.h };
};
/** 照片区域里的位置 → 成片里的位置 */
export const inPhoto = (size: Size, x: number, y: number, firstCell = false): [number, number] => {
  const L = SIZES[size];
  if (firstCell) return [(L.photo.x + x * L.photo.w) / L.w, (L.photo.y + y * L.photo.h) / L.h];
  const a = area(size);
  return [a.x + x * a.w, a.y + y * a.h];
};
/** 换尺寸时贴纸和字跟着照片走，不会压到下面的标题 */
export function resize(look: Look, size: Size) {
  const [a, b] = [area(look.size), area(size)];
  const X = (x: number) => b.x + ((x - a.x) / a.w) * b.w;
  const Y = (y: number) => b.y + ((y - a.y) / a.h) * b.h;
  for (const s of look.stickers) [s.x, s.y] = [X(s.x), Y(s.y)];
  // 字按笔画中心挪过去，形状只等比缩放，不会被拉长
  const [A, B] = [SIZES[look.size], SIZES[size]];
  const k = Math.min((b.w * B.w) / (a.w * A.w), (b.h * B.h) / (a.h * A.h));
  for (const s of look.strokes) {
    const n = s.p.length / 2;
    let [cx, cy] = [0, 0];
    for (let i = 0; i < s.p.length; i += 2) [cx, cy] = [cx + s.p[i]! / n, cy + s.p[i + 1]! / n];
    const [nx, ny] = [X(cx), Y(cy)];
    for (let i = 0; i < s.p.length; i += 2) {
      s.p[i] = nx + ((s.p[i]! - cx) * A.w * k) / B.w;
      s.p[i + 1] = ny + ((s.p[i + 1]! - cy) * A.h * k) / B.h;
    }
  }
  look.size = size;
}
