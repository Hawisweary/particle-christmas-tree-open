import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLut3D, LUT_SIZE, parseCubeLut, type LutName } from '../src/booth/luts.ts';

const NAMES: LutName[] = ['portra', 'cinestill', 'fuji', 'hp5'];

test('3D LUT：尺寸、范围与灰阶单调性', () => {
  const N = LUT_SIZE;
  const expected = N * N * N * 4;
  for (const name of NAMES) {
    const lut = buildLut3D(name);
    assert.equal(lut.length, expected, `${name} LUT 字节长度应为 ${expected}`);
    assert.equal(lut, buildLut3D(name), `${name} 应复用缓存`);

    for (let i = 0; i < lut.length; i += 4) {
      assert.ok(Number.isFinite(lut[i]!) && lut[i]! >= 0 && lut[i]! <= 255);
      assert.ok(Number.isFinite(lut[i + 1]!) && lut[i + 1]! >= 0 && lut[i + 1]! <= 255);
      assert.ok(Number.isFinite(lut[i + 2]!) && lut[i + 2]! >= 0 && lut[i + 2]! <= 255);
      assert.equal(lut[i + 3], 255);
    }

    let prevLum = -1;
    for (let k = 0; k < N; k++) {
      const idx = ((k * N + k) * N + k) * 4;
      const r = lut[idx]!;
      const g = lut[idx + 1]!;
      const b = lut[idx + 2]!;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok(lum >= prevLum - 0.5, `${name} 灰阶亮度在 k=${k} 处应保持单调非递减（${prevLum} -> ${lum}）`);
      if (name === 'hp5') {
        assert.equal(r, g, 'HP5 灰阶红绿通道应相等');
        assert.equal(g, b, 'HP5 灰阶绿蓝通道应相等');
      }
      prevLum = lum;
    }
  }
});

test('parseCubeLut：解析标准 .cube 文件与 DOMAIN 映射', () => {
  const sample = [
    '# minimal 2x2x2 cube',
    'LUT_3D_SIZE 2',
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '0 0 0',
    '1 0 0',
    '0 1 0',
    '1 1 0',
    '0 0 1',
    '1 0 1',
    '0 1 1',
    '1 1 1',
  ].join('\n');
  const parsed = parseCubeLut(sample);
  assert.equal(parsed.size, 2);
  assert.equal(parsed.data.length, 2 * 2 * 2 * 4);
  assert.deepEqual([...parsed.data.subarray(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...parsed.data.subarray(4, 8)], [255, 0, 0, 255]);
  assert.deepEqual([...parsed.data.subarray(28, 32)], [255, 255, 255, 255]);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0\n'));
});
