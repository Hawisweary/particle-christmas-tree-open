/**
 * 开场卡点表：gift/music 里那首歌的哪一秒，画面演到哪儿。
 * 时刻是对着 All I Want for Christmas Is You（241.6 秒版本）的频谱量出来的；换了别的歌就不卡点，按 20 秒的版本演。
 *
 * 歌从头放，开场 67 秒。前奏的段落（不显示歌词，只跟段落）：
 *   0 – 6.4 八音盒叮叮叮（约 0.42 秒一下）   6.5 人声滑进来   7.0 第一个和弦
 *   12.5 第二句   16.9 第三句   20.5 第四句   24.5 第五句   28.7 31.4 33.0 35.2 第六、七句里的和弦
 *   39.0 “让愿望成真”那句   41.8 唱完那句   44.4 空拍   45.7 歌名那句   48.8 音乐忽然停住   49.8 最后一个字的长音
 *   51.2 52.0 52.8 53.6 四下铃铛   54.0 钢琴和贝斯进来，开始 150 拍
 *
 * 礼物段一句开一个礼物：水面冒出三个小礼物盒，第一句开出孤星、第二句蹦出姜饼人、第三句开出一串彩灯绕上天；
 * 第四句大盒子散开、小鹿出来，第六句起飞连星座；两只小鹿头碰头，金尘聚成一颗心，44.4 碎成雪，后面雪花、粒子拼成的 YOU、树、烟花。
 * 54 秒以后每一拍树上的灯轻闪，每小节第一拍闪得重一点；开场后的烟花也落在拍子上。
 */
import type { DeerState } from './deer.ts';

type V3 = [number, number, number];
export type SkyKey = readonly [song: number, w: number, x: number, y: number, z: number, az: number, el: number, r: number, fit: number];

// ---------- 星座 ----------

/** 星座图案：一笔画的路线（单位大小，x 往右 y 往上），和最后才亮的几颗点缀星 */
const SHAPES = {
  // 铃铛：从右下的铃口开始，绕一圈回来；铃舌、挂环最后亮
  bell: {
    path: [[0.38, -0.3], [0.24, -0.05], [0.2, 0.2], [0.12, 0.42], [0, 0.5], [-0.12, 0.42], [-0.2, 0.2], [-0.24, -0.05], [-0.38, -0.3], [0.38, -0.3]],
    extra: [[0, -0.43], [0, 0.6]],
  },
  // 礼物盒：盒子一圈、盖子、两个蝴蝶结圈，最后一笔丝带往下
  gift: {
    path: [[-0.4, 0.2], [-0.4, -0.45], [0.4, -0.45], [0.4, 0.2], [-0.4, 0.2], [0, 0.2], [-0.22, 0.44], [-0.3, 0.3], [0, 0.2], [0.3, 0.3], [0.22, 0.44], [0, 0.2], [0, -0.45]],
    extra: [],
  },
  // 圣诞树：锯齿三层，从右下角开始一圈；树干两颗、树顶一颗最后亮
  tree: {
    path: [[0.4, -0.4], [0.12, -0.1], [0.3, -0.12], [0.08, 0.2], [0.2, 0.18], [0, 0.5], [-0.2, 0.18], [-0.08, 0.2], [-0.3, -0.12], [-0.12, -0.1], [-0.4, -0.4], [0.4, -0.4]],
    extra: [[-0.06, -0.52], [0.06, -0.52], [0, 0.6]],
  },
  // 拐杖糖：钩子绕着月亮，从钩尖画起，顺着杆子往下；杆子只到雪山前，不伸进湖里
  cane: {
    path: [[-0.21, 0.24], [-0.21, 0.36], [-0.13, 0.45], [-0.01, 0.46], [0.08, 0.37], [0.11, 0.23], [0.12, 0.06], [0.13, -0.12]],
    extra: [],
  },
  // 爱心的左半边（右半边是镜像，两只鹿一边一半）：从上面的凹口画到下面的尖
  heart: {
    path: [[0, 0.25], [-0.12, 0.42], [-0.3, 0.46], [-0.46, 0.32], [-0.48, 0.1], [-0.34, -0.14], [0, -0.5]],
    extra: [],
  },
} as const;
export type Shape = keyof typeof SHAPES;
/** 一个星座：什么图案、画的起止（歌里的秒）、中心、大小；split 是两只鹿各画一半（左右镜像）；done 是整个图案亮一下的时刻（落在和弦上，默认画完那一刻） */
export type Fig = { shape: Shape; at: readonly [number, number]; c: V3; size: number; split?: boolean; done?: number };
export type StarNode = { p: V3; t: number; fig: number; done: number; heart: boolean };
export type StarEdge = { a: V3; b: V3; ta: number; tb: number; fig: number; done: number; heart: boolean };
export type Sky = { nodes: StarNode[]; edges: StarEdge[]; paths: [Key[], Key[]] };

/** 把星座摊成星星、连线和两只鹿要经过的点（按路程平均分时间，匀速画） */
function chart(figs: readonly Fig[]): Sky {
  const nodes: StarNode[] = [];
  const edges: StarEdge[] = [];
  const paths: [Key[], Key[]] = [[], []];
  figs.forEach((f, fi) => {
    const sh = SHAPES[f.shape];
    const done = f.done ?? f.at[1];
    const heart = f.shape === 'heart';
    const put = (q: readonly (readonly [number, number])[], [t0, t1]: readonly [number, number], mirror: number, who: 0 | 1 | null) => {
      const pts = q.map(([x, y]): V3 => [f.c[0] + x * mirror * f.size, f.c[1] + y * f.size, f.c[2]]);
      const len = [0];
      for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
      const total = len[len.length - 1]!;
      const tt = len.map((l) => t0 + ((t1 - t0) * l) / total);
      pts.forEach((p, i) => {
        // 同一个位置只放一颗星（路线会经过同一点好几次），按第一次经过的时刻亮
        if (!nodes.some((n) => n.fig === fi && Math.hypot(n.p[0] - p[0], n.p[1] - p[1]) < 0.01)) nodes.push({ p, t: tt[i]!, fig: fi, done, heart });
        if (i > 0) edges.push({ a: pts[i - 1]!, b: p, ta: tt[i - 1]!, tb: tt[i]!, fig: fi, done, heart });
      });
      if (who != null) pts.forEach((p, i) => paths[who].push([tt[i]!, p[0], p[1], p[2], f.size * 0.2]));
    };
    if (f.split) {
      put(sh.path, f.at, 1, 0);
      put(sh.path, [f.at[0] + 0.15, f.at[1]], -1, 1);
    } else {
      put(sh.path, f.at, 1, 0);
    }
    for (const [x, y] of sh.extra) nodes.push({ p: [f.c[0] + x * f.size, f.c[1] + y * f.size, f.c[2]], t: done, fig: fi, done, heart });
  });
  return { nodes, edges, paths };
}
const SKIES = new Map<Cue, Sky>();
export function sky(c: Cue): Sky | null {
  const st = c.fx.stars;
  if (!st) return null;
  let k = SKIES.get(c);
  if (!k) SKIES.set(c, (k = chart(st.figs)));
  return k;
}


export type Cue = {
  id: string;
  start: number;
  /** 点“跳过”时歌跳到哪一秒：直接接上乐队进来那一下 */
  skip: number;
  /** [歌里的秒, STORY 里的秒]：歌的一列递增，STORY 的一列不减（相等就是停在那一刻） */
  map: readonly (readonly [song: number, story: number])[];
  /** [歌里的秒, 灯闪多亮, 整体闪光, 星闪多亮] */
  hits: readonly (readonly [song: number, beat: number, flash: number, star: number])[];
  /** 拍子：第一拍在哪一秒、一拍多长；开场后的烟花对着它放 */
  beat: { at: number; len: number };
  /** 序幕（小鹿碎成雪之前）的镜头：[歌里的秒, 机位比全景高多少, 离多远（全景为 1）, 看的地方比全景高多少, 左右, 左右各至少露出多宽（竖屏不够宽就退远）] */
  cam: readonly (readonly [song: number, y: number, z: number, look: number, x: number, half: number])[];
  /** 序幕镜头到哪一秒结束，之后用 STORY 自己的镜头 */
  camEnd: number;
  /**
   * 天上那段的镜头：对着一个点、从哪个方向看、离多远。和上面的 cam 按 w 混合（w=1 全用这个）。
   * [歌里的秒, w, 看的点 x y z, 方位（0 朝里、正值往右看）, 仰角（正值往上看）, 离多远, 至少要框进多宽]
   */
  sky: readonly SkyKey[];
  /** 小鹿在地上跑时背景往后退：起止（歌里的秒）和一共退多远；山一圈是 2.2，停下时要和原来一样 */
  run: { from: number; to: number; pan: number };
  /** 第五句开口那一下：身后的金尘聚成雪橇 */
  sled: number;
  /** 小鹿：跳出来、腾空、碰头、碎成雪 */
  deer: { start: number; fly: number; meet: number; end: number };
  /** 序幕里的小动画，都是歌里的秒 */
  fx: {
    /** 每一下盒子里蹦出一个光点 */
    notes: readonly number[];
    /** 光点开始绕盒子转、萤火升起；null 没有萤火 */
    orbit: number | null;
    /** 孤星从哪一秒亮起 */
    lone: number;
    /** 盒盖翻开；null 不翻 */
    lid: number | null;
    /** 盒子炸开；null 不炸 */
    burst: number | null;
    /** 水面涟漪 [秒, 大小, x, z] */
    ripples: readonly (readonly [number, number, number?, number?])[];
    /** 流星 */
    shoot: readonly number[];
    /** 极光亮度 [秒, 倍数]，序幕之后是 1 */
    aurora: readonly (readonly [number, number])[];
    /** 小鹿在天上连星座：一笔一笔画出图案，星星在小鹿经过时亮；flare 那一刻整片星座一起亮 */
    stars: { figs: readonly Fig[]; flare: number; fade: number } | null;
    /** 三个小礼物盒 [x, z]、冒出来的时刻、各自打开的时刻（第二个里蹦出姜饼人） */
    gifts: { pos: readonly (readonly [number, number])[]; rise: number; open: readonly number[] } | null;
  };
};

const BEAT = 0.4;
const DROP = 53.99;
/** YOU 炸散：最后那个字唱出来亮一下，紧接着就散，长音里盘旋上去，乐队进来那一拍正好到树顶 */
const SCATTER = 50.4;
const PLINKS = [0.02, 0.44, 0.84, 1.26, 1.71, 2.12, 2.53, 2.95, 3.38, 3.81, 4.23, 5.13];
/** 前奏里换和弦的时刻 */
const CHORDS = [7.04, 12.47, 16.86, 20.51, 24.5, 28.71, 31.36, 33.04, 35.17, 38.98, 41.82];
const WISH = 38.98;
const MEET = 41.82;
const SHATTER = 44.45;
const WATER = -3.05;
/** 月亮在天上的方向（和 backdrop.ts 里画月亮的位置一致） */
const MOON_AZ = 0.36;
const MOON_EL = Math.atan(0.265);
const STAR_Y = 3.25;
/** 从月亮的方向看过去正好挡住月亮的那个点 */
const MOON_AT: V3 = [7.48, 5.59, -5.4];
const FIG = {
  // 最后退远看满天时：铃铛在左边、圣诞树左上、礼物盒在顶上、拐杖糖在右边挨着月亮、爱心正中，互相不挡，也都在山顶以上
  bell: { shape: 'bell', c: [-9.5, 4.2, -5], size: 3.8 },
  tree: { shape: 'tree', c: [-5.5, 8.0, -8], size: 4.6 },
  gift: { shape: 'gift', c: [2.8, 13.5, -11], size: 4.2 },
  // 钩子的弯正好圈着月亮
  cane: { shape: 'cane', c: [MOON_AT[0] + 0.05 * 5.5, MOON_AT[1] - 0.3 * 5.5, MOON_AT[2]], size: 5.5 },
  // 孤星在爱心正中间
  heart: { shape: 'heart', c: [0, STAR_Y + 0.9, 0], size: 5.2, split: true },
} as const satisfies Record<string, Omit<Fig, 'at'>>;
const fig = (k: keyof typeof FIG, at: readonly [number, number], done?: number): Fig => ({ ...FIG[k], c: [...FIG[k].c], at, done });
/** 铃铛：画的时候近一点；快画完就绕着它往右转，再退远一点横移到月亮，不猛甩，也不从孤星跟前擦过 */
const bellShots = (f: Fig): SkyKey[] => [
  [f.at[0] + 0.25, 1, ...f.c, -0.3, 0.3, 10.7, 6],
  [32.2, 1, ...f.c, -0.26, 0.27, 12.8, 6],
  [33.0, 1, f.c[0] + 1.9, 4.3, -5, -0.05, 0.26, 15, 10],
  [33.65, 1, 0.6, 5, -5.2, 0.17, 0.26, 16.5, 11.5],
];
const moonShots = (f: Fig): SkyKey[] => [
  [f.at[0] + 0.4, 1, ...MOON_AT, MOON_AZ, MOON_EL, 9.6, f.size * 1.2],
  [f.at[1], 1, ...MOON_AT, MOON_AZ, MOON_EL, 10.5, f.size * 1.3],
];
/** 起飞：贴着水面往上看，倒影里也有两只鹿 */
const liftShot = (fly: number): SkyKey => [fly + 0.7, 1, -0.9, 0.3, -1.5, -0.12, 0.34, 10.4, 8.4];
/** 愿望那句：退远看满天的星座；之后慢慢回到原来的镜头，碰头 */
const wishShots: SkyKey[] = [
  [WISH, 1, 0, 4.0, -2, 0, 0.24, 17, 9],
  [WISH + 1.2, 1, 0, 3.2, -1.5, 0, 0.16, 16, 9.5],
  [MEET, 0, 0, 0, 0, 0, 0, 0, 0],
];

type Hit = [number, number, number, number];
const grid: Hit[] = [];
for (let i = 0; DROP + i * BEAT < 66.9; i++) {
  const bar = i % 4 === 0;
  grid.push([DROP + i * BEAT, i === 0 ? 1.1 : i === 8 ? 0.95 : bar ? 0.75 : 0.32, i === 0 ? 0.12 : 0, 0]);
}
/** 碎成雪以后大家一样 */
const TAIL_MAP: [number, number][] = [
  // 歌名那句粒子拼成 YOU，音乐忽然停住时拼好，“you”唱出来亮一下，随即炸散；
  // 长音里两股光沿着树的轮廓盘旋上去（四下铃铛各亮一下），乐队进来那一拍到顶、星星点亮；
  // 两个小节里光从树顶泼到水面，第三小节第一拍落地；再过三拍开始按小节绕树看挂饰，乐队前奏八个小节正好演完
  [SHATTER, 4.3], [45.74, 5.0], [48.4, 6.2], [SCATTER, 7.6], [58.15, 15.35],
  [58.39, 15.5], [60.39, 16.8], [61.99, 17.7], [63.59, 18.5], [65.19, 19.1], [66.79, 20.5], [67.0, 20.7],
];
const hits = (star: Record<number, number>, extra: Hit[] = []): Hit[] =>
  [
    ...PLINKS.map((t, i): Hit => [t, 0.55 + 0.04 * i, 0, 0]),
    [6.48, 0.5, 0, 0] as Hit,
    ...CHORDS.map((t): Hit => [t, 0.75, 0, star[t] ?? (t === WISH ? 1.2 : t === MEET ? 0.6 : 0)]),
    ...extra,
    [49.81, 0.6, 0.12, 0.4] as Hit,
    [51.21, 0.7, 0, 0] as Hit, [52.01, 0.7, 0, 0] as Hit, [52.81, 0.7, 0, 0] as Hit, [53.61, 0.8, 0, 0] as Hit,
    ...grid,
  ].sort((a, b) => a[0] - b[0]);
const plinkRipples = PLINKS.map((t): [number, number] => [t, 0.5]);
const RAIN = [WISH, 39.22, 39.5, 39.8, 40.15];
const BASE = { start: 0, skip: DROP, beat: { at: DROP, len: BEAT }, camEnd: 45.2, sky: [] as SkyKey[] };

/** 三个都在大盒子旁边露全，不躲在它后面 */
const GIFTS = [[2.6, 1.6], [-2.8, 1.0], [2.9, -0.8]] as const;
const GIFT_OPEN = [7.04, 12.47, 16.86];
/** 天上连的星座：铃铛、拐杖糖、半颗心各一 */
const B_FIGS: Fig[] = [fig('bell', [30.2, 32.8], 33.04), fig('cane', [33.95, 35.17]), fig('heart', [35.9, WISH])];
const B: Cue = {
  ...BASE,
  id: 'b',
  map: [[0, 0], [20.51, 0], [21.41, 0.9], [22.21, 1.7], ...TAIL_MAP],
  hits: hits({}, [[9.05, 0.5, 0, 0.9]]),
  cam: [
    [0, 0, 1, 0, 0, 0], [5.6, 0, 1, 0, 0, 0],
    [7.04, 0.1, 1.05, 0.4, 0.3, 3.8], [9.4, 0.5, 1.0, 1.8, 0, 3.8],
    [12.47, -0.3, 0.86, -0.3, -0.7, 3.8], [15.6, 0.3, 0.95, 1.2, -0.3, 3.8],
    [16.86, -0.3, 0.86, -0.3, 0.6, 3.8], [19.2, 0.5, 1.0, 1.9, 0.2, 3.2],
    // 小鹿跑出来：凑近、稍微俯看，看得见蹄子点水结霜；雪橇成形时慢慢拉开，露出全貌
    [20.51, -0.6, 0.62, -1.3, 0, 3.4], [21.2, 0.1, 0.8, -0.95, -0.6, 3.9], [22.3, 0.7, 0.78, -0.92, -0.2, 3.6], [23.2, 0.65, 0.78, -0.9, 0, 3.7],
    [24.7, 0.4, 0.92, -0.85, -0.5, 4.6], [27.6, -0.2, 0.87, -0.45, -0.4, 4.6],
    [28.71, -0.4, 0.87, 0.1, -0.3, 4.6], [MEET, 0.4, 0.82, 1.6, 0, 3.6], [SHATTER, 0, 1, 0, 0, 0],
  ],
  sky: [
    [28.71, 0, 0, 0, 0, 0, 0, 0, 0], liftShot(28.71),
    ...bellShots(B_FIGS[0]!),
    ...moonShots(B_FIGS[1]!),
    [B_FIGS[2]!.at[0] + 0.3, 1, ...B_FIGS[2]!.c, 0, 0.2, 12.3, 7.8], // 画完那一刻接愿望那句的镜头
    ...wishShots,
  ],
  run: { from: 21.0, to: 28.71, pan: 0.62 },
  sled: 24.5,
  deer: { start: 20.51, fly: 28.71, meet: MEET, end: SHATTER },
  fx: {
    notes: PLINKS,
    orbit: 6.48,
    lone: 8.7,
    lid: null,
    burst: 20.51,
    ripples: [
      ...plinkRipples,
      ...GIFTS.map(([x, z], i): [number, number, number, number] => [6.48 + i * 0.25, 0.45, x, z]),
      ...GIFTS.map(([x, z], i): [number, number, number, number] => [GIFT_OPEN[i]!, 0.5, x, z]),
      [20.51, 1.6], [28.71, 1.1],
      // 光从树上泼到水面，荡开两圈
      [57.19, 1.7], [57.6, 0.9],
    ],
    shoot: [11.87, 24.5, 31.36, 33.04, 35.17, ...RAIN],
    aurora: [[0, 0.45], [20.51, 0.45], [28.71, 1.6], [MEET, 1.6], [45.74, 1]],
    stars: { figs: B_FIGS, flare: WISH, fade: SHATTER - 0.6 },
    gifts: { pos: GIFTS, rise: 6.48, open: GIFT_OPEN },
  },
};

/** 开场用的卡点表 */
export const SONG_CUE = B;

/** 开场一共演多久（按歌走的真实秒数） */
export const cueLength = (c: Cue) => c.map[c.map.length - 1]![0] - c.start;

/** 开场底部章节条：每段的名称和跳转时刻 */
export interface Chapter {
  label: string;
  at: number;
  end: number;
}
export function chapters(c: Cue | null): Chapter[] {
  if (!c) {
    return [
      { label: '礼物', at: 0, end: 0.8 },
      { label: '小鹿', at: 0.8, end: 5.0 },
      { label: 'YOU', at: 5.0, end: 7.6 },
      { label: '圣诞树', at: 7.6, end: 15.5 },
      { label: '星光', at: 15.5, end: 20.7 },
    ];
  }
  const end = cueLength(c);
  return [
    { label: '礼物', at: 0, end: c.deer.start },
    { label: '小鹿', at: c.deer.start, end: c.deer.fly },
    { label: '星座', at: c.deer.fly, end: 45.74 },
    { label: 'YOU', at: 45.74, end: SCATTER },
    { label: '圣诞树', at: SCATTER, end },
  ];
}

/** 姜饼人绕大盒子跑的圈有多大 */
export const GINGER_R = 2.6;
/** 跑到这一圈的几成（u 是时间的几成）：在前面慢慢跑给人看，绕到盒子后面时一溜烟。prelude.ts 的着色器里有同一个式子 */
export const gingerLap = (u: number) => u - (0.55 / (2 * Math.PI)) * (Math.sin(2 * Math.PI * (u - 0.2)) + Math.sin(2 * Math.PI * 0.2));

/** 两颗心合成一颗：天上那颗大的在碰鼻尖时缩小、落到两只小鹿头顶，和金尘聚成的那颗叠上就淡掉 */
export function heartMerge(c: Cue) {
  const big = c.fx.stars?.figs.find((f) => f.shape === 'heart');
  if (!big) return null;
  const small = smallHeart();
  // 金尘那颗心高约 1.45、尖在中心下面 0.85；大的那颗高 0.96 × size、尖在中心下面 0.5 × size
  const k = 1.45 / (0.96 * big.size);
  return { from: c.deer.meet - 0.8, to: c.deer.meet + 0.55, at: big.c, into: [small[0], small[1] - 0.85 + 0.5 * big.size * k, small[2]] as V3, k };
}

/** 当前活跃的水面同心波纹：[x, z, ageSec, amp]，最多取最近 8 个传给湖面着色器 */
export function activeRipples(c: Cue, real: number): [number, number, number, number][] {
  const s = real + c.start;
  const list: { x: number; z: number; age: number; amp: number }[] = [];
  for (const [at, size, x = 0, z = 0] of c.fx.ripples) {
    const age = s - at;
    if (age >= 0 && age < 2.8) list.push({ x, z, age, amp: Math.min(1.8, size) * Math.exp(-age * 1.15) });
  }
  // 姜饼人绕盒奔跑期间每一步在水面踩出微涟漪
  const gOpen = c.fx.gifts?.open[1];
  const gPos = c.fx.gifts?.pos[1];
  if (gOpen != null && gPos) {
    const th0 = Math.atan2(gPos[1], gPos[0]);
    for (let k = 0; k < 6; k++) {
      const at = gOpen + 0.8 + k * 0.75;
      const age = s - at;
      if (age < 0 || age >= 2.2) continue;
      const th = th0 - 2 * Math.PI * gingerLap((at - gOpen - 0.6) / 4.8);
      list.push({ x: Math.cos(th) * GINGER_R, z: Math.sin(th) * GINGER_R, age, amp: 0.38 * Math.exp(-age * 1.5) });
    }
  }
  list.sort((a, b) => a.age - b.age);
  return list.slice(0, 8).map((r) => [r.x, r.z, r.age, r.amp]);
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => ((x = clamp01(x)), x * x * (3 - 2 * x));

/** 歌已经放到开场第几秒 → 时间线该演到第几秒；两个锚点之间线性插值 */
export function warp(c: Cue, real: number) {
  const s = real + c.start;
  const m = c.map;
  if (s <= m[0]![0]) return m[0]![1];
  for (let i = 1; i < m.length; i++) {
    const [s1, t1] = m[i]!;
    if (s <= s1) {
      const [s0, t0] = m[i - 1]!;
      return t0 + ((s - s0) / (s1 - s0)) * (t1 - t0);
    }
  }
  return m[m.length - 1]![1];
}

/** 这一刻该多亮：每个卡点亮一下再很快暗下去 */
export function pulse(c: Cue, real: number) {
  const s = real + c.start;
  let beat = 0;
  let flash = 0;
  let star = 0;
  for (const [at, b, f, st] of c.hits) {
    const d = s - at;
    if (d < 0 || d > 1.5) continue;
    beat = Math.max(beat, b * Math.exp(-d * 7));
    flash = Math.max(flash, f * Math.exp(-d * 5));
    star = Math.max(star, st * Math.exp(-d * 2.5));
  }
  return { beat, flash, star };
}

const table = (k: readonly (readonly [number, number])[], s: number) => {
  if (s <= k[0]![0]) return k[0]![1];
  for (let i = 1; i < k.length; i++) if (s <= k[i]![0]) return k[i - 1]![1] + (k[i]![1] - k[i - 1]![1]) * ease((s - k[i - 1]![0]) / (k[i]![0] - k[i - 1]![0]));
  return k[k.length - 1]![1];
};

/** 背景退了多远（0 到 1）：加速 1.2 秒、匀速、最后 1 秒减速停住 */
function runDist(c: Cue, s: number) {
  const { from, to } = c.run;
  const len = to - from;
  const a = 1.2;
  const d = 1.0;
  const v = 1 / (len - a / 2 - d / 2);
  const x = Math.min(len, Math.max(0, s - from));
  return Math.min(1, x < a ? (v * x * x) / (2 * a) : x < len - d ? v * (x - a / 2) : 1 - (v * (len - x) ** 2) / (2 * d));
}
const panAt = (c: Cue, s: number) => -0.62 + c.run.pan * runDist(c, s);

/** 序幕里的几样东西，都只由歌的秒数决定 */
export function prologue(c: Cue, real: number) {
  const s = real + c.start;
  const f = c.fx;
  // 八音盒那几秒压暗，人声进来时亮回来
  const dark = 0.68 * (1 - ease((s - 5.6) / 1.6)) * ease(s / 0.5 + 0.6);
  // 盒子跟着第一句浮起来，散开前落回一点
  const burst = f.burst ?? 99;
  const boxY = 0.45 * ease((s - 6.5) / 4) - 0.15 * ease((s - burst + 1.9) / 1.9) + 0.06 * Math.sin(s * 1.3) * ease((s - 7) / 3);
  // 树顶那颗星先一个人亮着，树长出来时交给树
  const lone = ease((s - f.lone) / 1.8);
  // 八音盒每响一下盒盖跳一下，人声和前几个和弦也跳（盒盖翻开后就不跳了）
  let lid = 0;
  const opened = f.lid != null && s > f.lid;
  for (const t of [...f.notes, f.orbit ?? 6.48, ...CHORDS.filter((t) => t < burst)]) {
    const d = s - t;
    if (!opened && d >= 0 && d < 1) lid = Math.max(lid, (t < 6.4 ? 0.14 : 0.09) * Math.sin(Math.min(1, d / 0.09) * Math.PI / 2) * Math.exp(-d * 9));
  }
  // 盒盖绕后沿翻开，翻过头一点再落回
  const o = f.lid == null ? 0 : clamp01((s - f.lid) / 0.8);
  const lidOpen = o > 0 ? 1.95 * (1 - Math.pow(1 - o, 3) * Math.cos(o * 5)) : 0;
  return { dark, boxY, lone, lid, lidOpen, aurora: table(f.aurora, s), pan: panAt(c, s) };
}

/** 序幕镜头在这一秒的位置；序幕演完返回 null */
export function prologueCam(c: Cue, real: number) {
  const s = real + c.start;
  if (s >= c.camEnd) return null;
  const k = c.cam;
  let i = 0;
  while (i < k.length - 2 && s >= k[i + 1]![0]) i++;
  const [p, q] = [k[i]!, k[i + 1]!];
  const r = clamp01((s - p[0]) / (q[0] - p[0]));
  const f = ease(r) * 0.6 + r * 0.4;
  const mix = (j: 1 | 2 | 3 | 4 | 5) => p[j] + (q[j] - p[j]) * f;
  return { y: mix(1), z: mix(2), look: mix(3), x: mix(4), half: mix(5), sky: skyAt(c, s) };
}

/** 天上那段镜头在这一秒：看的点、方向、距离、要框进多宽、混合比例、轻度侧倾 roll、呼吸 FOV */
function skyAt(c: Cue, s: number) {
  const k = c.sky;
  if (!k.length || s <= k[0]![0] || s >= k[k.length - 1]![0]) return null;
  let i = 0;
  while (s >= k[i + 1]![0]) i++;
  const [p, q] = [k[i]!, k[i + 1]!];
  const dur = Math.max(1e-3, q[0] - p[0]);
  const r = clamp01((s - p[0]) / dur);
  const f = ease(r) * 0.75 + r * 0.25;
  // 从普通镜头进来、或者回去的时候，这一头没有自己的机位，就用另一头的
  const P = p[1] > 0 ? p : q;
  const Q = q[1] > 0 ? q : p;
  const m = (j: number) => P[j]! + (Q[j]! - P[j]!) * f;
  const w = p[1] + (q[1] - p[1]) * f;
  // 切换方位角时轻轻侧倾（最多 ±3°），增加飞行电影感
  const daz = (Q[5] - P[5]) / dur;
  const roll = Math.max(-0.055, Math.min(0.055, -daz * 0.16)) * Math.sin(r * Math.PI) * w;
  // 起飞拉宽到 48°，碰鼻亲密瞬间收至 36°
  const takeoff = Math.exp(-Math.pow((s - c.deer.fly - 1.1) / 1.4, 2)) * 6;
  const intimate = Math.exp(-Math.pow((s - c.deer.meet - 0.5) / 1.9, 2)) * 6;
  const fov = 42 + takeoff - intimate;
  return { w, at: [m(2), m(3), m(4)] as V3, az: m(5), el: m(6), r: m(7), fit: m(8), roll, fov };
}

// ---------- 两只小鹿 ----------

type Key = readonly [t: number, x: number, y: number, z: number, scale: number];
/** 过一串关键点的平滑曲线（按时间间隔算切线的 Catmull-Rom） */
function track(keys: readonly Key[], s: number): [number, number, number, number] {
  const n = keys.length;
  const first = keys[0]!;
  const last = keys[n - 1]!;
  if (s <= first[0]) return [first[1], first[2], first[3], first[4]];
  if (s >= last[0]) return [last[1], last[2], last[3], last[4]];
  let i = 0;
  while (s > keys[i + 1]![0]) i++;
  const k0 = keys[Math.max(0, i - 1)]!;
  const k1 = keys[i]!;
  const k2 = keys[i + 1]!;
  const k3 = keys[Math.min(n - 1, i + 2)]!;
  const h = k2[0] - k1[0];
  const u = (s - k1[0]) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) {
    const [a, b, c, d] = [k0[j + 1]!, k1[j + 1]!, k2[j + 1]!, k3[j + 1]!];
    const m1 = ((c - a) / Math.max(1e-3, k2[0] - k0[0])) * h;
    const m2 = ((d - b) / Math.max(1e-3, k3[0] - k1[0])) * h;
    out[j] = (2 * u3 - 3 * u2 + 1) * b + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c + (u3 - u2) * m2;
  }
  return out;
}

const S1 = 2.08;
const S2 = 1.64;
/** 碰头时身子往镜头这边侧多少；平时跑动、飞行也至少侧这么多，免得两支鹿角叠成一支 */
const MEET_YAW = 0.28;
const RUN_YAW = 0.42;
/** 碰头时两只鹿的位置：鼻尖正好碰上 */
const meetAt = (fly: boolean) => {
  const y = fly ? -0.6 : WATER;
  const s1 = fly ? 1.2 : S1;
  const s2 = fly ? 0.94 : S2;
  // 大的低头、小的抬头，鼻尖到各自脚下的距离不一样；两只都侧向镜头一点，两支角分得开
  const [c, q] = [Math.cos(MEET_YAW), Math.sin(MEET_YAW)];
  return { y, s1, s2, x1: -0.03 - 1.137 * c * s1, x2: 0.03 + 1.066 * c * s2, z1: 0.6, z2: 0.6 + (1.137 * s1 - 1.066 * s2) * q };
};

/** 金尘在两只小鹿头顶聚成的心，在哪儿 */
const smallHeart = (): V3 => {
  const m = meetAt(true);
  return [0, m.y + 1.75 * m.s1 + 1.3, 0.6];
};

/** 两只鹿的路线（关键点），每张卡点表算一次 */
function routes(c: Cue): [Key[], Key[]] {
  const { start, fly, meet } = c.deer;
  const m = meetAt(true);
  const W = WATER;
  // 雪橇成形前往前让一让，连鹿带橇正好在画面中间；起飞从 x1、x2 开始
  const [x1, x2] = [0.4, 2.4];
  const r1: Key[] = [[start, -2.3, W, 0, S1], [start + 2, -0.9, W, 0.03, S1], [c.sled + 0.3, 0.5, W, 0.05, S1], [fly, x1, W, 0, S1]];
  const r2: Key[] = [[start, -0.6, W, -2.6, S2], [start + 2, 1.2, W, -2.5, S2], [c.sled + 0.3, 2.5, W, -2.5, S2], [fly, x2, W, -2.4, S2]];
  const st = sky(c);
  if (st) {
    // 天上：腾空，然后一笔一笔连星座；小的那只跟在后面半步、靠上靠后一点。画爱心时各画一半
    // 腾空：先往上，再朝第一个星座去
    const p0 = st.paths[0][0]!;
    const up = (u: number, x: number, z: number): [number, number, number] => [x + (p0[1] - x) * u, W + (p0[2] - W) * u * 0.8 + 1.2, z + (p0[3] - z) * u];
    r1.push([fly + 0.9, ...up(0.35, x1, 0), 1.3]);
    r2.push([fly + 1.0, ...up(0.3, x2, -2.4), 1.0]);
    const split = c.fx.stars!.figs.findIndex((f) => f.split);
    const heartAt = split >= 0 ? c.fx.stars!.figs[split]!.at[0] : Infinity;
    const lag = 0.5;
    for (const k of st.paths[0]) {
      r1.push([k[0], k[1], k[2], k[3], 0.94]);
      // 画爱心前提前离开，不用赶路
      if (k[0] + lag < heartAt - 0.75) r2.push([k[0] + lag, k[1], k[2] + 0.85, k[3] - 1.5, 0.84]);
    }
    for (const k of st.paths[1]) r2.push([k[0], k[1], k[2], k[3] - 0.3, 0.8]);
    const tip = r1[r1.length - 1]!;
    // 两只在心尖上鼻尖差点碰上，又分开兜一圈，回来正式碰头
    r1.push([WISH + 1.1, tip[1] - 3.0, tip[2] + 1.2, 0.2, 1.15], [meet - 0.4, m.x1 - 0.9, m.y + 0.25, 0.5, m.s1], [meet, m.x1, m.y, m.z1, m.s1]);
    r2.push([WISH + 1.1, tip[1] + 3.0, tip[2] + 1.4, -0.8, 0.95], [meet - 0.4, m.x2 + 0.9, m.y + 0.25, 0.5, m.s2], [meet, m.x2, m.y, m.z2, m.s2]);
    r1.sort((a, b) => a[0] - b[0]);
    r2.sort((a, b) => a[0] - b[0]);
    return [r1, r2];
  }
  // 没有星座：往右上冲向月亮，在高处折回左边，兜一圈从星星旁边擦过（愿望那句），再各自绕一圈回来碰头
  const L = WISH - fly;
  const at = (u: number) => fly + L * u;
  r1.push(
    [at(0.12), 2.0, W + 1.7, -1.0, 1.8], [at(0.3), 4.6, 0.6, -3.5, 1.4], [at(0.5), 1.5, 3.4, -6.0, 1.15],
    [at(0.68), -3.6, 2.6, -4.0, 1.2], [at(0.86), -4.8, 0.4, -1.0, 1.35], [WISH, -1.9, 2.0, 0.4, 1.3],
    [WISH + 0.9, 2.4, 3.9, -2.0, 1.2], [WISH + 1.9, -2.2, 2.0, -2.6, 1.2], [meet - 0.4, m.x1 - 0.9, m.y + 0.25, 0.5, m.s1], [meet, m.x1, m.y, m.z1, m.s1],
  );
  const lag = 0.45;
  for (const k of r1.slice(3, 9)) r2.push([k[0] + lag, k[1] + 0.9, k[2] + 0.8, k[3] - 1.2, k[4] * 0.78]);
  r2.push([WISH + 1.0, -2.0, 3.4, -2.4, 0.95], [WISH + 1.9, 2.6, 1.6, -2.6, 0.95], [meet - 0.4, m.x2 + 0.9, m.y + 0.25, 0.5, m.s2], [meet, m.x2, m.y, m.z2, m.s2]);
  return [r1, r2];
}
const ROUTES = new Map<Cue, [Key[], Key[]]>();

/** 水面往后流了多远；冰花、树都跟着它走 */
export const flowAt = (c: Cue, song: number) => driftAt(c, song);
/** 雪橇此刻在哪、朝哪、多大：拴在大的那只后面，起飞后跟着它走过的方向 */
export function sledAt(c: Cue, song: number) {
  const r = routesOf(c)[0];
  const p = grounded(c, r, song);
  // 起飞后比小鹿慢半拍转向、抬头，像是被缰绳拽着
  const face = faces(c)[0];
  const up = flyAt(c, song - 0.1);
  const yaw = faceAt(face.yaw, song - 0.3) * up;
  const pitch = 1.35 * faceAt(face.pitch, song - 0.2) * up;
  const dir: V3 = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)];
  const k = p[3] / S1;
  const L = 3.75 * k;
  return { at: [p[0] - dir[0] * L, p[1] - dir[1] * L, p[2] - dir[2] * L - 1.1 * k * (1 - 0.6 * flyAt(c, song))] as V3, dir, k, front: p[0] };
}

export type HerdNow = { deer: [DeerState, DeerState]; trail: [V3[], V3[]]; heart: [number, number, number, number]; center: V3 };
export const TRAIL_DT = 0.07;

const wrap = (a: number) => ((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
const flyAt = (c: Cue, s: number) => ease((s - c.deer.fly) / 1.0);
const standAt = (c: Cue, s: number) => ease((s - c.deer.meet + 0.2) / 0.8);
/** 每秒跃几下：地上 0.8 秒一跃，天上再慢一些、每一跃都舒展开；快碰头时放慢，站住就停 */
const STRIDE = [1.22, 1.32];
const PHASES = new Map<Cue, [Float64Array, Float64Array]>();
const PH_DT = 0.02;
function phases(c: Cue): [Float64Array, Float64Array] {
  let p = PHASES.get(c);
  if (p) return p;
  const n = Math.ceil(60 / PH_DT);
  p = [new Float64Array(n), new Float64Array(n)];
  for (const i of [0, 1]) {
    let acc = i * 0.37;
    for (let k = 0; k < n; k++) {
      const s = k * PH_DT;
      p[i]![k] = acc;
      const slow = 1 - 0.45 * ease((s - c.deer.meet + 1.4) / 1.2);
      // 地面奔跑阶段将步频与背景滚动速度（dPan/dt）耦合，减少蹄子相对水面打滑
      const panSpeed = Math.max(0, (panAt(c, s + 0.02) - panAt(c, Math.max(0, s - 0.02))) / 0.04);
      const groundSync = (1 - flyAt(c, s)) * Math.min(0.08, panSpeed * 0.6);
      acc += (STRIDE[i]! * (1 - 0.4 * flyAt(c, s)) + groundSync) * slow * (1 - standAt(c, s)) * PH_DT;
    }
  }
  PHASES.set(c, p);
  return p;
}
const phaseAt = (t: Float64Array, s: number) => {
  const k = Math.max(0, Math.min(t.length - 2, s / PH_DT));
  const i = Math.floor(k);
  return t[i]! + (t[i + 1]! - t[i]!) * (k - i);
};

/** 地上跑的时候水面往后退，走过的路跟着水面走（比远处的山退得快，金尘才甩得开）；飞起来以后背景不退了 */
const driftAt = (c: Cue, t: number) => panAt(c, Math.min(t, c.deer.fly)) * 14 * 2;
/** 这一刻往哪个方向走。天上转弯急（连星座），看得远一点再定 */
function moving(c: Cue, keys: Key[], t: number) {
  const back = t > c.deer.fly ? 0.12 : 0;
  const p = track(keys, t - back);
  const q = track(keys, t + 0.12 + back);
  const vx = q[0] - p[0] + (driftAt(c, t + 0.12 + back) - driftAt(c, t - back));
  const vz = q[2] - p[2];
  return { vx, vz, vy: q[1] - p[1], vh: Math.hypot(vx, vz) };
}

/**
 * 两只鹿身子朝哪边、抬头还是低头，提前算好一整条。
 * 直接用速度的方向会在折返时一帧掉头，所以：几乎直上直下时保持原来的朝向；要掉头时转过脸对着镜头那边转；
 * 再整条抹平，转身从折返之前就开始，大约半秒多转完
 */
const FACE_DT = 0.02;
const FACE_SOFT = 0.24;
type Face = { yaw: Float64Array; pitch: Float64Array };
const FACES = new Map<Cue, [Face, Face]>();
/** 正侧面时往镜头这边偏一点 */
const toward = (a: number) => Math.atan2(Math.sin(a) + Math.tan(RUN_YAW) * (1 - Math.abs(Math.sin(a))) ** 2, Math.cos(a));
function faces(c: Cue): [Face, Face] {
  let f = FACES.get(c);
  if (f) return f;
  const r = routesOf(c);
  const { start, fly, meet } = c.deer;
  const n = Math.ceil(60 / FACE_DT);
  const smooth = (raw: Float64Array, soft: number) => {
    const w = Math.ceil((soft * 3) / FACE_DT);
    const kernel = Array.from({ length: w * 2 + 1 }, (_, j) => Math.exp(-0.5 * (((j - w) * FACE_DT) / soft) ** 2));
    const sum = kernel.reduce((a, b) => a + b, 0);
    return raw.map((_, k) => kernel.reduce((a, g, j) => a + g * raw[Math.max(0, Math.min(n - 1, k + j - w))]!, 0) / sum);
  };
  const one = (i: 0 | 1): Face => {
    const raw = new Float64Array(n);
    const climb = new Float64Array(n);
    let last = 0;
    for (let k = 0; k < n; k++) {
      const s = k * FACE_DT;
      let want = last;
      if (s >= meet - 0.3) want = i === 0 ? MEET_YAW : Math.PI - MEET_YAW;
      else if (s > start) {
        const v = moving(c, r[i], s);
        if (s < fly) want = RUN_YAW;
        else if (v.vh > 0.02 && v.vh > 0.25 * Math.abs(v.vy)) want = toward(Math.atan2(v.vz, v.vx));
        const lim = 0.4 + 0.18 * flyAt(c, s);
        climb[k] = Math.max(-lim, Math.min(lim, Math.atan2(v.vy, Math.max(0.12, v.vh)) * 0.6));
      }
      let d = wrap(want - last);
      if (Math.abs(d) > 1.75) {
        const other = d - Math.sign(d) * Math.PI * 2;
        if (Math.sin(last + other / 2) > Math.sin(last + d / 2)) d = other;
      }
      raw[k] = last += d;
    }
    return { yaw: smooth(raw, FACE_SOFT), pitch: smooth(climb, 0.17) };
  };
  FACES.set(c, (f = [one(0), one(1)]));
  return f;
}
const faceAt = (t: Float64Array, s: number) => {
  const k = Math.max(0, Math.min(t.length - 1.001, s / FACE_DT));
  const i = Math.floor(k);
  return t[i]! + (t[i + 1]! - t[i]!) * (k - i);
};
const routesOf = (c: Cue) => {
  let r = ROUTES.get(c);
  if (!r) ROUTES.set(c, (r = routes(c)));
  return r;
};

/** 曲线在起飞前会先往下兜一点：地上那段踩实在水面上，不许沉下去 */
function grounded(c: Cue, keys: readonly Key[], s: number) {
  const p = track(keys, s);
  if (s < c.deer.fly) p[1] = WATER;
  return p;
}

/** 两只鹿此刻的样子，和它们走过的路（拖尾），都只由歌的秒数决定 */
export function herd(c: Cue, real: number, trailN: number): HerdNow {
  const s = real + c.start;
  const r = routesOf(c);
  const ph = phases(c);
  const face = faces(c);
  const { start, meet, end } = c.deer;
  const settle = ease((s - meet + 0.5) / 0.6);
  const stand = standAt(c, s);
  const flyK = flyAt(c, s);
  const one = (i: 0 | 1): [DeerState, V3[]] => {
    const keys = r[i];
    const [x, y, z, scale] = grounded(c, keys, s);
    const yaw = wrap(faceAt(face[i].yaw, s));
    const pitch = faceAt(face[i].pitch, s) * (1 - settle);
    // 转弯时往里侧倾（天上倾得多，地上一点点）
    const turnRate = (faceAt(face[i].yaw, s + 0.06) - faceAt(face[i].yaw, s - 0.06)) / 0.12;
    const roll = 0.5 * Math.tanh((turnRate * (0.08 + 0.1 * flyK)) / 0.5) * (1 - settle);
    // 隔一会儿转头看看对方
    const o = track(r[1 - i]!, s);
    const other = wrap(Math.atan2(o[2] - z, o[0] - x) - yaw);
    const glance = Math.pow(0.5 + 0.5 * Math.sin(s * 0.55 + i * 2.1), 3);
    const look = Math.max(-0.5, Math.min(0.5, other)) * glance * (1 - settle) * 0.9;
    const go = ease((s - start - 0.6) / 0.8) * (1 - ease((s - end + 0.1) / 0.5));
    const trail: V3[] = [];
    for (let k = 0; k < trailN; k++) {
      const t = s - k * TRAIL_DT;
      const p = grounded(c, keys, Math.max(start, t));
      trail.push([p[0] - (driftAt(c, s) - driftAt(c, t)), p[1], p[2]]);
    }
    return [{
      x, y, z, yaw, pitch, roll, scale, go,
      phase: phaseAt(ph[i], s), stand, fly: flyK, look, t: s, seed: i * 1.7,
      // 站定后大的低头、小的抬头，鼻尖碰上，轻轻蹭
      bow: stand * ((i === 0 ? 0.8 : 0) + 0.06 * Math.sin(s * 1.7 + i * 1.3)),
    }, trail];
  };
  const [d1, t1] = one(0);
  const [d2, t2] = one(1);
  return {
    deer: [d1, d2],
    trail: [t1, t2],
    heart: [...smallHeart(), ease((s - meet) / 1.2)],
    center: [(d1.x + d2.x) / 2, (d1.y + d2.y) / 2 - 0.6, (d1.z + d2.z) / 2],
  };
}
