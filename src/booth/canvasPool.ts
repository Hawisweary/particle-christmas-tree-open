/**
 * 离屏画布池：复用临时 Canvas，避免拍照、滤镜、模糊和合成时频繁分配与 GC 抖动（iOS Safari 尤其敏感）。
 */
const MAX_POOL = 8;
const pool: HTMLCanvasElement[] = [];

export function acquireCanvas(w: number, h: number): HTMLCanvasElement {
  const W = Math.max(1, Math.round(w));
  const H = Math.max(1, Math.round(h));
  const exact = pool.findIndex((c) => c.width === W && c.height === H);
  const c = exact >= 0 ? pool.splice(exact, 1)[0]! : pool.pop() ?? document.createElement('canvas');
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  } else {
    const g = c.getContext('2d');
    if (g) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, W, H);
    }
  }
  return c;
}

export function releaseCanvas(c: HTMLCanvasElement) {
  if (pool.length >= MAX_POOL) {
    c.width = c.height = 0;
    return;
  }
  pool.push(c);
}

export function clearCanvasPool() {
  for (const c of pool) c.width = c.height = 0;
  pool.length = 0;
}
