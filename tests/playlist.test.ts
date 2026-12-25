import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTrack, order } from '../src/playlist.ts';

test('按顺序：开场那首放完接 1 2 3 4，一轮完了从 0 再来', () => {
  assert.deepEqual(order(5, 0, false), [1, 2, 3, 4]);
  assert.deepEqual(order(5, 4, false), [0, 1, 2, 3, 4]);
  assert.deepEqual(order(5, 2, false), [3, 4, 0, 1, 2]);
});

test('随机：开场那首之后不会马上又是它，每首各一遍；之后同一首不连着放', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 200; k++) {
    const a = order(5, 0, true, rnd);
    assert.deepEqual([...a].sort(), [1, 2, 3, 4]);
    const last = a[a.length - 1]!;
    const b = order(5, last, true, rnd);
    assert.deepEqual([...b].sort(), [0, 1, 2, 3, 4]);
    assert.notEqual(b[0], last);
  }
});

test('只有两首：来回放', () => {
  assert.deepEqual(order(2, 0, true), [1]);
  assert.deepEqual(order(2, 1, true), [0, 1]);
});

test('打不开的歌跳过去，别的都不行就回到开场那首', () => {
  const queue: number[] = [];
  assert.equal(nextTrack(5, 0, queue, new Set([1, 2]), false), 3);
  assert.equal(nextTrack(5, 3, queue, new Set([1, 2, 4]), false), 0);
  assert.equal(nextTrack(5, 0, [], new Set([1, 2, 3, 4]), true), 0, '其他全坏，重放开场那首');
  assert.equal(nextTrack(5, 0, [], new Set([0, 1, 2, 3, 4]), true), null, '全坏就先停一停');
});
