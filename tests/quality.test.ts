import test from 'node:test';
import assert from 'node:assert/strict';
import { Governor, lower, pixelRatio, TIERS, type Quality, pickTier } from '../src/scene/quality.ts';

test('高清大屏不超过像素上限，手机和普通屏幕不受影响', () => {
  const px = (w: number, h: number, dpr: number, q: Quality) => w * h * pixelRatio(w, h, dpr, q) ** 2;
  const high: Quality = { tier: 'high', scale: 1 };
  assert.ok(px(1512, 860, 2, high) <= TIERS.high.maxPixels + 1);
  assert.ok(px(1920, 1080, 2, high) <= TIERS.high.maxPixels + 1);
  assert.equal(pixelRatio(1920, 1080, 1, high), 1);
  assert.equal(pixelRatio(390, 844, 3, { tier: 'mid', scale: 1 }), 1.75);
});

test('带不动时一级一级往下省，每一级都更省，最后停在低档', () => {
  let q: Quality | null = { tier: 'high', scale: 1 };
  const seen: string[] = [];
  let last = Infinity;
  while (q) {
    seen.push(`${q.tier} ${q.scale}`);
    const n = 1512 * 860 * pixelRatio(1512, 860, 2, q) ** 2;
    assert.ok(n < last);
    last = n;
    q = lower(q);
  }
  assert.deepEqual(seen, ['high 1', 'high 0.8', 'mid 0.8', 'mid 0.65', 'low 0.8', 'low 0.65']);
});

const feed = (g: Governor, fps: number, seconds: number) => {
  const out: string[] = [];
  for (let i = 0; i < fps * seconds; i++) {
    const v = g.tick(1 / fps + 1e-9, 54);
    if (v !== 'ok') out.push(v);
  }
  return out;
};

test('降了有用就留着，没用就退回；开摄像头后可以再试', () => {
  const g = new Governor();
  feed(g, 60, 6);
  assert.deepEqual(feed(g, 40, 4), ['down']);
  // 只快了一成也算有用，不退回；还不够快就接着降
  assert.equal(feed(g, 44, 5)[0], 'down');
  const h = new Governor();
  feed(h, 60, 6);
  // 省电模式锁在 30 帧：降了没变快，退回，不再折腾
  assert.deepEqual(feed(h, 30, 12), ['down', 'undo']);
  assert.deepEqual(feed(h, 30, 8), []);
  h.hold(2);
  assert.deepEqual(feed(h, 40, 6), ['down']);
});

test('iPhone 少报核心数，不能因此只给低档；安卓报的是真的', () => {
  const g = globalThis as Record<string, unknown>;
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
  const pick = (userAgent: string, hardwareConcurrency: number, deviceMemory?: number) => {
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent, hardwareConcurrency, deviceMemory, maxTouchPoints: 5, platform: '' }, configurable: true });
    return pickTier({} as WebGL2RenderingContext);
  };
  g.location = { search: '' };
  try {
    assert.equal(pick('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) CriOS/140.0 Safari/604.1', 2), 'mid');
    assert.equal(pick('Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile', 8, 8), 'mid');
    assert.equal(pick('Mozilla/5.0 (Linux; Android 11) Chrome/120.0 Mobile', 4, 2), 'low');
  } finally {
    Object.defineProperty(globalThis, 'navigator', was);
    delete g.location;
  }
});
