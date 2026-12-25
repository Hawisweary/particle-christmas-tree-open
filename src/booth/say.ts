/**
 * "一句话"装饰：把中文短句变成一串修改。
 * 纯本地的关键词规则，不联网，也不是大模型，所以只认识 options.ts 里有的东西。
 */
import {
  BGS, copyLook, FACEFX, FILTERS, FXS, inPhoto, MOVES, PROPS, resize, SIZES, STICKERS, STYLES,
  type Bg, type FaceFx, type Filter, type Fx, type Look, type Move, type Prop, type Size, type Sticker, type StickerKind, type Style,
} from './options.ts';
import type { ThemeId } from '../state.ts';

export interface Said {
  look: Look;
  theme?: ThemeId;
  undo?: boolean;
  /** 做了什么，或者没听懂时的提示 */
  reply: string;
  ok: boolean;
}

type Hit =
  | { t: 'size'; v: Size }
  | { t: 'style'; v: Style }
  | { t: 'filter'; v: Filter }
  | { t: 'fx'; v: Fx }
  | { t: 'sticker'; v: Exclude<StickerKind, 'text'> }
  | { t: 'prop'; v: Prop }
  | { t: 'bg'; v: Bg | 'ask' }
  | { t: 'face'; v: FaceFx }
  | { t: 'move'; v: Move }
  | { t: 'scarf' }
  | { t: 'theme'; v: ThemeId };

// 长词在前：先匹配到的文字会被划掉，"飘雪花"不会再被当成"雪花"贴纸
const WORDS: [RegExp, Hit][] = [
  // 背景、美颜、身体特效放最前：里面的"雪""星空""发光"不能先被别的词吃掉
  [/(粒子)?圣诞树背景|背景(换成|换|是|用)?(圣诞树|粒子树)/, { t: 'bg', v: 'tree' }],
  [/(雪夜)?小镇|雪地背景|雪景背景|背景(换成|换|是|用)?(雪景|雪地|雪夜)/, { t: 'bg', v: 'town' }],
  [/(圣诞)?小屋|壁炉|木屋/, { t: 'bg', v: 'cabin' }],
  [/星空背景|背景(换成|换|是|用)?(星空|银河)|银河|宇宙/, { t: 'bg', v: 'galaxy' }],
  [/背景虚化|虚化背景|背景(弄|变|搞)?(得)?(模糊|虚)/, { t: 'bg', v: 'blur' }],
  [/原背景|背景(换回|还原|恢复)/, { t: 'bg', v: 'none' }],
  [/(换(个|一个)?)?背景/, { t: 'bg', v: 'ask' }],
  [/(扭|动|跳|摇)(一扭|一动|一跳|一摇|一下)?(就)?(下|飘|落)雪/, { t: 'move', v: 'snow' }],
  [/彩带|礼花|撒花|彩纸/, { t: 'move', v: 'confetti' }],
  [/星尘|拖尾|仙女粉/, { t: 'move', v: 'stardust' }],
  [/描边|(发光|发亮)(的)?(轮廓|边)|轮廓光|全身发光|身上发光/, { t: 'move', v: 'glow' }],
  [/美颜|磨皮|美白|滤镜美一点/, { t: 'face', v: 'beauty' }],
  [/圣诞妆|腮红|化(个)?妆|妆容|(画|上)(个)?妆|亮片/, { t: 'face', v: 'makeup' }],
  [/卡通|漫画|动漫|二次元|手绘风/, { t: 'face', v: 'toon' }],
  [/围巾|围脖/, { t: 'scarf' }],
  [/四宫格|田字格|2\s*[x×*]\s*2/, { t: 'size', v: 'grid' }],
  [/四格(长条|照片条)?|四连拍|大头贴|长条|照片条/, { t: 'size', v: 'strip' }],
  [/拍立得|宝丽来|3\s*[:：比]\s*4/, { t: 'size', v: 'polaroid' }],
  [/正方形|方形|方图|1\s*[:：比]\s*1/, { t: 'size', v: 'square' }],
  [/手机竖屏|手机壁纸|壁纸|竖屏|竖版|竖图|9\s*[:：比]\s*16/, { t: 'size', v: 'story' }],
  [/21\s*[:：比]\s*9|电影宽屏|宽银幕/, { t: 'size', v: 'cinema' }],
  [/16\s*[:：比]\s*9|宽屏|高清横屏/, { t: 'size', v: 'hd169' }],
  [/4\s*[:：比]\s*5|ins|社媒竖屏/i, { t: 'size', v: 'p45' }],
  [/全屏|无边框|满屏/, { t: 'size', v: 'full' }],
  [/明信片|横屏|横版|横图|3\s*[:：比]\s*2/, { t: 'size', v: 'wide' }],

  [/(电影)?(胶片|底片)(的)?(边框|相框|框)|电影胶片|底片/, { t: 'style', v: 'film' }],
  [/极光(夜|边框|相框|风格?|的?(边框|相框|风格))|夜空(边框|相框|风格?)/, { t: 'style', v: 'aurora' }],
  [/手帐|手账|牛皮纸|日记本|拼贴/, { t: 'style', v: 'kraft' }],
  [/窗花|冰花|冰晶(边框|相框|风格?)|(雪花|冰雪|下雪)(的)?(边框|相框|风格?)/, { t: 'style', v: 'snow' }],
  [/丝带(边框|相框|风格?)?|缎带|条纹/, { t: 'style', v: 'ribbon' }],
  [/星点|(星星|星光|星空)(的)?(边框|相框|风格?)/, { t: 'style', v: 'star' }],

  [/(portra(\s*400)?|柯达)(\s*(胶片|滤镜|色调?))?/i, { t: 'filter', v: 'portra' }],
  [/(cinestill(\s*800t)?|800t|霓虹滤镜)(\s*(胶片|滤镜|色调?))?/i, { t: 'filter', v: 'cinestill' }],
  [/(fuji(\s*400h)?|富士)(\s*(胶片|滤镜|色调?))?/i, { t: 'filter', v: 'fuji' }],
  [/(hp5|银盐)(\s*(银盐|黑白|胶片|滤镜|色调?))*/i, { t: 'filter', v: 'hp5' }],
  [/黑白|灰度/, { t: 'filter', v: 'mono' }],
  [/原图|原色|不要滤镜|去掉滤镜|取消滤镜/, { t: 'filter', v: 'none' }],
  [/柔光|梦幻|朦胧|柔和|柔焦/, { t: 'filter', v: 'dream' }],
  [/冷调|冷色调?|清冷|偏蓝|冷一点/, { t: 'filter', v: 'cool' }],
  [/暖调|暖色调?|复古|怀旧|胶片感?|老照片|暖一点|偏暖/, { t: 'filter', v: 'film' }],

  [/粉紫?色?(主题|配色|系)|换成粉(紫)?色|粉粉的/, { t: 'theme', v: 'pink' }],
  [/(冰雪|冰蓝|蓝色)(主题|配色|系)/, { t: 'theme', v: 'ice' }],

  [/(下|飘|落)(着|点|些|起|一点)?(大|小)?雪花?|雪景|大雪|小雪|漫天雪花?/, { t: 'fx', v: 'snow' }],
  [/(飘|满屏|满天|漂浮)(着|点|些|的)?(爱心|红心|小心心|心)|爱心雨/, { t: 'fx', v: 'hearts' }],
  [/流星雨?/, { t: 'fx', v: 'meteor' }],
  [/光斑|虚化(的)?光|散景/, { t: 'fx', v: 'bokeh' }],
  [/暖光|漏光|光晕|发光/, { t: 'fx', v: 'glow' }],
  [/结霜|霜|结冰/, { t: 'fx', v: 'frost' }],
  [/极光/, { t: 'fx', v: 'aurora' }],
  [/星光|闪闪发?亮?|闪光|闪粉|亮晶晶|bling/i, { t: 'fx', v: 'sparkle' }],

  [/驯鹿装|红鼻子|鹿角(和|加|配)?红鼻子?/, { t: 'prop', v: 'deer' }],
  [/(天使)?光环|天使圈|天使/, { t: 'prop', v: 'halo' }],
  [/星星发箍|发箍|头箍|弹簧/, { t: 'prop', v: 'stars' }],
  [/雪花王冠|王冠|皇冠|冰雪公主/, { t: 'prop', v: 'crown' }],
  [/冬青花环|花环|花冠/, { t: 'prop', v: 'wreath' }],
  [/道具/, { t: 'prop', v: 'none' }],

  [/圣诞帽子?|帽子?/, { t: 'sticker', v: 'hat' }],
  [/鹿角|麋鹿|小鹿|驯鹿/, { t: 'sticker', v: 'antlers' }],
  [/蝴蝶结/, { t: 'sticker', v: 'bow' }],
  [/雪人/, { t: 'sticker', v: 'snowman' }],
  [/雪花/, { t: 'sticker', v: 'flake' }],
  [/圣诞树|小树|松树/, { t: 'sticker', v: 'tree' }],
  [/姜饼人?|饼干人?/, { t: 'sticker', v: 'ginger' }],
  [/拐杖糖?|糖果|棒棒糖/, { t: 'sticker', v: 'candy' }],
  [/礼物盒?|礼盒/, { t: 'sticker', v: 'gift' }],
  [/铃铛/, { t: 'sticker', v: 'bell' }],
  [/爱心|红心|桃心|小心心|心形/, { t: 'sticker', v: 'heart' }],
  [/冬青|果子/, { t: 'sticker', v: 'holly' }],
  [/月亮|弯月/, { t: 'sticker', v: 'moon' }],
  [/星星|五角星/, { t: 'sticker', v: 'star' }],
  [/雪/, { t: 'fx', v: 'snow' }],
];

const NUM: Record<string, number> = { 一: 1, 二: 2, 两: 2, 俩: 2, 三: 3, 仨: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 几: 3, 些: 4, 多: 6 };
const REMOVE = /去掉|去除|删掉|删除|删了|删|不要|不想要|取消|移除|移走|拿掉|拿走|关掉|关闭|没有|(?<!特)别/;
const DEF_SIZE: Partial<Record<StickerKind, number>> = { hat: 0.34, antlers: 0.4, tree: 0.24, snowman: 0.24, bow: 0.26, text: 0.6, holly: 0.2 };
export const defaultSize = (k: StickerKind) => DEF_SIZE[k] ?? 0.16;

const PLACES: [RegExp, [number, number]][] = [
  [/左上/, [0.18, 0.14]], [/右上/, [0.82, 0.14]], [/左下/, [0.16, 0.84]], [/右下/, [0.84, 0.84]],
  [/头上|头顶|戴/, [0.5, 0.2]], [/正中|中间|中央|居中/, [0.5, 0.5]],
  [/左边|左侧|左面/, [0.14, 0.5]], [/右边|右侧|右面/, [0.86, 0.5]], [/上面|上方|顶部|最上/, [0.5, 0.1]], [/下面|下方|底部|最下/, [0.5, 0.9]],
];
/** 没说放哪儿时，依次落在边角，不挡脸 */
const AUTO: [number, number][] = [[0.87, 0.11], [0.13, 0.12], [0.88, 0.86], [0.12, 0.87], [0.93, 0.48], [0.07, 0.5], [0.68, 0.07], [0.32, 0.07], [0.69, 0.93], [0.31, 0.93]];

let nextId = 1;
export const makeSticker = (kind: StickerKind, x: number, y: number, s = defaultSize(kind), r = 0, text?: string): Sticker => ({ id: nextId++, kind, x, y, s, r, text });

const UNIT: Partial<Record<StickerKind, string>> = { hat: '顶', antlers: '对', flake: '片', star: '颗', heart: '颗', tree: '棵', candy: '根', moon: '弯' };

/** faces 为真时照片里有脸：帽子和鹿角就戴成跟着脸走的道具 */
export function say(input: string, from: Look, ctx: { faces?: boolean } = {}): Said {
  const look: Look = copyLook(from);
  const done: string[] = [];
  let theme: ThemeId | undefined;
  let text = input.trim();
  if (!text) return { look, ok: false, reply: '写一句想要的样子，比如：戴顶圣诞帽，下点雪' };
  if (/^(撤销|撤回|上一步|退回|还原上一步)/.test(text)) return { look, ok: true, undo: true, reply: '退回了上一步' };

  // 引号里的字原样写到照片上
  const quotes: string[] = [];
  text = text.replace(/[“"「『《']([^”"」』》']{1,40})[”"」』》']/g, (_, q: string) => (quotes.push(q.trim()), '〔字〕'));
  const bare = /(?:写上|写着|写|加上?文字|加字|加一?句)[：:\s]*([^，。,；;〔〕]{1,30})/.exec(text);
  if (!quotes.length && bare) {
    quotes.push(bare[1]!.trim().replace(/^(几个字|一句话?|一句|文字|字)[：:\s]*/, ''));
    text = text.replace(bare[0], '〔字〕');
  }

  let auto = look.stickers.length;
  let last: Sticker[] = look.stickers.slice(-1);
  const place = (clause: string) => PLACES.find(([re]) => re.test(clause))?.[1];

  for (const clause of text.split(/[，,。；;！!？?\n]|然后|并且|同时|接着|还有|再(?=[加放来贴换给把])/).map((c) => c.trim()).filter(Boolean)) {
    const remove = REMOVE.test(clause);
    if (remove && /(所有|全部|全都?|一切)(的)?(装饰|贴纸|东西)?|(装饰|贴纸)(都|全)/.test(clause) && !WORDS.some(([re]) => re.test(clause))) {
      const onlyFx = /特效/.test(clause);
      if (!onlyFx) look.stickers = [];
      look.fx = /贴纸/.test(clause) ? look.fx : [];
      last = [];
      done.push('清空了装饰');
      continue;
    }
    if (remove && /特效/.test(clause) && look.fx.length) {
      look.fx = [];
      done.push('关掉了特效');
      continue;
    }

    let rest = clause;
    const here: Sticker[] = [];
    for (const [re, hit] of WORDS) {
      const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
      let m: RegExpExecArray | null;
      while ((m = g.exec(rest))) {
        const before = rest.slice(Math.max(0, m.index - 8), m.index);
        rest = rest.slice(0, m.index) + '＿'.repeat(m[0].length) + rest.slice(m.index + m[0].length);
        switch (hit.t) {
          case 'size':
            resize(look, hit.v);
            done.push(`换成${SIZES[hit.v].name}`);
            break;
          case 'style':
            look.style = remove ? 'star' : hit.v;
            done.push(`边框用${STYLES[look.style]}`);
            break;
          case 'filter':
            look.filter = remove ? 'none' : hit.v;
            done.push(look.filter === 'none' ? '恢复原色' : `调成${FILTERS[look.filter]}`);
            break;
          case 'theme':
            theme = remove ? 'classic' : hit.v;
            done.push('换了配色');
            break;
          case 'prop':
            if (hit.v === 'none' && !remove) {
              done.push('道具可以说：圣诞帽、驯鹿、星星发箍、天使光环、雪花王冠、冬青花环');
            } else if (remove || hit.v === 'none') {
              look.props = 'none';
              done.push('摘掉了道具');
            } else {
              look.props = hit.v;
              done.push(ctx.faces ? `戴上了${PROPS[hit.v]}` : `换成${PROPS[hit.v]}（照片里找到脸才戴得上）`);
            }
            break;
          case 'bg':
            if (hit.v === 'ask' && !remove) done.push('背景可以说：粒子圣诞树、雪夜小镇、圣诞小屋、星空、背景虚化');
            else {
              look.bg = remove || hit.v === 'ask' ? 'none' : hit.v;
              done.push(look.bg === 'none' ? '换回原背景' : `背景换成${BGS[look.bg]}`);
            }
            break;
          case 'face':
            look[hit.v] = !remove;
            done.push(remove ? `关掉${FACEFX[hit.v]}` : `加了${FACEFX[hit.v]}`);
            break;
          case 'move':
            look.move = remove ? 'none' : hit.v;
            done.push(remove ? '关掉了跟着身体动的特效' : `加了${MOVES[hit.v]}（拍的时候动一动）`);
            break;
          case 'scarf':
            look.scarf = !remove;
            done.push(remove ? '摘掉了围巾' : ctx.faces ? '围上了围巾' : '围上围巾（照片里找到脸才围得上）');
            break;
          case 'fx':
            look.fx = look.fx.filter((f) => f !== hit.v);
            if (!remove) look.fx.push(hit.v);
            done.push(remove ? `关掉${FXS[hit.v]}` : `加了${FXS[hit.v]}`);
            break;
          case 'sticker': {
            const mine = look.stickers.filter((s) => s.kind === hit.v);
            // 有脸、没说放哪儿、只要一个：帽子和鹿角直接戴到头上
            const plain = !/\d|[两俩三仨四五六七八九十几些多]|角|圈|周围|四周|左|右|上面|下面|中间|贴/.test(clause.replace(/(戴|加|来)(一|个|顶|对)+/, ''));
            if (ctx.faces && (hit.v === 'hat' || hit.v === 'antlers') && plain && !mine.length) {
              const v: Prop = hit.v === 'hat' ? 'santa' : 'deer';
              look.props = remove ? (look.props === v ? 'none' : look.props) : v;
              done.push(remove ? `摘掉了${PROPS[v]}` : `戴上了${PROPS[v]}`);
              break;
            }
            if (remove) {
              look.stickers = look.stickers.filter((s) => s.kind !== hit.v);
              done.push(mine.length ? `拿掉了${STICKERS[hit.v]}` : `照片上没有${STICKERS[hit.v]}`);
              break;
            }
            // "把帽子放大一点"是改已有的，不是再加一个
            if (mine.length && /把|让|将|(大|小|左|右|上|下|高|低)(一?点|些)|移|挪|转|歪|斜/.test(clause) && !/(再|多)?(加|放|贴|来)(上|个|一|两|几|\d)/.test(clause)) {
              here.push(...mine);
              break;
            }
            const q = /(\d+|[一二两俩三仨四五六七八九十几些多])\s*[个颗顶只片朵条棵对枚根串弯]?\s*(?:大|小)?(?:大的|小的|红色?的|金色?的|可爱的|的)?$/.exec(before);
            const n = Math.min(12, q ? (NUM[q[1]!] ?? Number(q[1])) : 1);
            const spot = place(clause);
            const big = /大(大)?的?$|巨大|大号/.test(before) ? 1.5 : /小(小)?的?$|迷你|小号/.test(before) ? 0.65 : 1;
            // 帽子和鹿角戴在人头上；多格照片戴在第一格
            const head = hit.v === 'hat' || hit.v === 'antlers';
            const corners = /四(个)?角/.test(clause);
            const round = /一圈|周围|四周/.test(clause);
            const count = corners ? Math.max(4, n) : round ? Math.max(8, n) : n;
            for (let i = 0; i < count; i++) {
              let p: [number, number];
              if (corners) p = AUTO[[1, 0, 3, 2][i % 4]!]!;
              else if (round) {
                const a = (i / count) * Math.PI * 2 - Math.PI / 2;
                p = [0.5 + 0.44 * Math.cos(a), 0.5 + 0.42 * Math.sin(a)];
              } else if (head) p = [(spot ? spot[0] : 0.5) + (i - (count - 1) / 2) * 0.38, spot?.[1] ?? 0.2];
              else if (spot) p = [spot[0] + (i - (count - 1) / 2) * 0.2 * big, spot[1] + (i % 2) * 0.03];
              else p = AUTO[auto++ % AUTO.length]!;
              here.push(makeSticker(hit.v, ...inPhoto(look.size, Math.min(0.96, Math.max(0.04, p[0])), p[1], head && !corners && !round), defaultSize(hit.v) * big, ((i * 37) % 11) * 0.03 - 0.15));
            }
            look.stickers.push(...here.slice(-count));
            done.push(`加了 ${count} ${UNIT[hit.v] ?? '个'}${STICKERS[hit.v]}`);
            break;
          }
        }
      }
    }

    while (/〔字〕/.test(rest) && quotes.length) {
      rest = rest.replace('〔字〕', '');
      const q = quotes.shift()!;
      const spot = place(clause) ?? [0.5, 0.91];
      // 下面两角有东西时字小一点，不压上去
      const crowded = look.stickers.some((s) => s.y > 0.5 && Math.abs(s.x - 0.5) > 0.2);
      const s = makeSticker('text', ...inPhoto(look.size, ...spot), Math.min(crowded ? 0.42 : 0.8, 0.12 + [...q].length * 0.07), 0, q);
      look.stickers.push(s);
      here.push(s);
      done.push(`写上了“${q}”`);
    }

    // 大小、位置、角度：改这一句里提到的，没提到就改上一句的
    const targets = here.length ? here : last;
    const known = new Set(here.filter((s) => !from.stickers.some((o) => o.id === s.id)).map((s) => s.id));
    const old = targets.filter((s) => !known.has(s.id) && look.stickers.includes(s));
    if (old.length) {
      const much = /很多|多一点|许多/.test(clause) ? 1.6 : 1;
      let did = '';
      const each = (f: (s: Sticker) => void, what: string) => {
        old.forEach(f);
        did = what;
      };
      if (/放?大(一?点|些|一些)|变大|放大|更大/.test(rest)) each((s) => (s.s = Math.min(1, s.s * 1.35 * much)), '放大了');
      if (/缩?小(一?点|些|一些)|变小|缩小|更小/.test(rest)) each((s) => (s.s = Math.max(0.05, s.s / (1.35 * much))), '缩小了');
      if (/(往|向|靠)左|左(移|挪)|左(一?点|些)/.test(rest)) each((s) => (s.x = Math.max(0.04, s.x - 0.1 * much)), '往左挪了');
      if (/(往|向|靠)右|右(移|挪)|右(一?点|些)/.test(rest)) each((s) => (s.x = Math.min(0.96, s.x + 0.1 * much)), '往右挪了');
      if (/(往|向|靠)上|上(移|挪)|上(一?点|些)|高(一?点|些)/.test(rest)) each((s) => (s.y = Math.max(0.03, s.y - 0.07 * much)), '往上挪了');
      if (/(往|向|靠)下|下(移|挪)|下(一?点|些)|低(一?点|些)/.test(rest)) each((s) => (s.y = Math.min(0.97, s.y + 0.07 * much)), '往下挪了');
      if (/转|歪|斜/.test(rest)) each((s) => (s.r += /左|逆/.test(rest) ? -0.3 : 0.3), '转了一下');
      const spot = !did && /放到|放在|移到|挪到|换到/.test(rest) ? place(rest) : undefined;
      if (spot) each((s, i = old.indexOf(s)) => ([s.x, s.y] = inPhoto(look.size, spot[0] + i * 0.12, spot[1])), '换了位置');
      if (did) done.push(did);
    }
    if (here.length) last = here;
  }

  if (!done.length) return { look: from, ok: false, reply: '没听懂这句。可以说：戴两顶圣诞帽、四角放雪花、下点雪、换成四宫格、黑白、写上“第一个圣诞”' };
  return { look, theme, ok: true, reply: [...new Set(done)].join('，') };
}
