/** 贺卡里的话怎么分段、一个字一个字写出来的节奏。只算数，不碰画面，方便测试。 */
export interface Letter {
  paras: string[];
  /** 空一行以后的最后几句短话，放大当结尾 */
  closing: string[];
  /** 一两句话的短贺卡：居中，不分段缩进 */
  short: boolean;
}

export function parseLetter(message: string): Letter {
  const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const blocks = message.split(/\n[^\S\n]*\n/).map(lines).filter((b) => b.length);
  const tail = blocks.length > 1 ? blocks.at(-1)! : [];
  const closing = tail.length <= 3 && tail.every((l) => l.length <= 14) ? tail : [];
  const paras = (closing.length ? blocks.slice(0, -1) : blocks).flat();
  return { paras, closing, short: !closing.length && message.length < 45 };
}

const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
/** 按人眼看到的字拆开，表情不会被拆碎 */
export const letters = (s: string) => (seg ? [...seg.segment(s)].map((x) => x.segment) : [...s]);

/** 一个字多少秒，结尾写慢一点 */
const PER = 0.1;
const PER_CLOSING = 0.19;
const PAUSE: [RegExp, number][] = [[/[。！？!?…]/, 0.42], [/[，、；：,;:]/, 0.2]];
/** 换段时顿一下 */
const PER_LINE = 0.4;

/** 每个字从开始写算起第几秒出现；lines 是一行行拆好的字，后 closing 行算结尾 */
export function schedule(lines: string[][], closing = 0): number[] {
  const out: number[] = [];
  let t = 0;
  lines.forEach((line, i) => {
    if (i) t += PER_LINE;
    const per = i >= lines.length - closing ? PER_CLOSING : PER;
    for (const c of line) {
      out.push(t);
      t += per + (PAUSE.find(([re]) => re.test(c))?.[1] ?? 0);
    }
  });
  return out;
}
