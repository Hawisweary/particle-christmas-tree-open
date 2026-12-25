import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OneEuroAngle, OneEuroFilter, OneEuroVec2 } from '../src/utils/oneEuro.ts';

test('1€ Filter：静止时显著抑制高频抖动', () => {
  const f = new OneEuroFilter({ minCutoff: 1.0, beta: 0.04 });
  const outs: number[] = [];
  for (let i = 0; i < 60; i++) {
    const noisy = Math.sin(i * 2.1) * 0.05;
    outs.push(f.filter(noisy, i / 30));
  }
  const amp = Math.max(...outs.slice(15).map(Math.abs));
  assert.ok(amp < 0.025, `抖动幅值应大幅衰减，实际 ${amp}`);
});

test('1€ Filter：快速阶跃能迅速追上目标', () => {
  const f = new OneEuroFilter({ minCutoff: 1.4, beta: 0.25 });
  for (let i = 0; i < 10; i++) f.filter(0, i / 30);
  let y = 0;
  for (let i = 10; i < 18; i++) y = f.filter(1, i / 30);
  assert.ok(y > 0.85, `阶跃后 0.26s 应接近目标值，实际 ${y}`);
});

test('OneEuroVec2 与 OneEuroAngle ±π 环绕连续', () => {
  const v = new OneEuroVec2();
  const [x, y] = v.filter(0.5, 0.25, 0);
  assert.equal(x, 0.5);
  assert.equal(y, 0.25);

  const a = new OneEuroAngle({ minCutoff: 1.5, beta: 0.1 });
  a.filter(Math.PI - 0.1, 0);
  const next = a.filter(-Math.PI + 0.1, 1 / 30);
  // 跨过 ±π 应继续正向走，而不是掉回 0 附近
  assert.ok(next > Math.PI - 0.15, `环绕角应连续，实际 ${next}`);
});
