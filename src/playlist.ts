/** 背景音乐歌单的顺序，单独放这里好测试 */
/**
 * 接下来一轮歌的顺序（n 首，下标；last 是刚放完的那首）。
 * 刚放完开场那首（0）：其余的歌各放一遍；之后每一轮所有歌都放，第一首不和刚放完的相同
 */
export function order(n: number, last: number, shuffle: boolean, rnd = Math.random): number[] {
  const all = [...Array(n).keys()].filter((i) => last !== 0 || i !== 0);
  if (!shuffle) {
    // 按顺序：从上一首的下一首接着往后
    const k = all.findIndex((i) => i > last);
    return k < 0 ? all : [...all.slice(k), ...all.slice(0, k)];
  }
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  if (all.length > 1 && all[0] === last) [all[0], all[1]] = [all[1]!, all[0]!];
  return all;
}

/**
 * 接下来放哪首：跳过打不开的（bad）。别的都打不开就回到开场那首；连它也打不开时返回 null，过一会儿再试。
 * 会改 queue。
 */
export function nextTrack(n: number, last: number, queue: number[], bad: Set<number>, shuffle: boolean): number | null {
  const take = () => {
    while (queue.length) {
      const i = queue.shift()!;
      if (!bad.has(i)) return i;
    }
    return null;
  };
  const got = take();
  if (got !== null) return got;
  queue.push(...order(n, last, shuffle));
  return take() ?? (bad.has(0) ? null : 0);
}
