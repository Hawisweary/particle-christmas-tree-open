import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyLook, newLook, PRESETS, SIZES, type Look } from '../src/booth/options.ts';
import { say } from '../src/booth/say.ts';

test('旧版 Look 字段合并后向后兼容', () => {
  const legacy = {
    size: 'grid',
    style: 'film',
    filter: 'film',
    fx: ['snow'],
    props: 'santa',
    scarf: true,
    bg: 'town',
    beauty: true,
    makeup: false,
    toon: false,
    move: 'none',
    stickers: [],
    strokes: [{ c: '#ffffff', p: [0.1, 0.2, 0.3, 0.4] }],
  };
  const merged: Look = { ...newLook(), ...legacy } as Look;
  assert.equal(merged.brush, 'sparkler');
  assert.equal(merged.dateStyle, 'classic');
  assert.equal(merged.captionFont, 'serif');
  assert.equal(merged.filterAmt, 0.85);
  assert.equal(merged.beautyAmt, 0.72);
  assert.equal(merged.grainAmt, 0.22);
  assert.equal(merged.vignetteAmt, 0.18);
  assert.equal(merged.caption, '');
  assert.equal(merged.skinTone, 0);
  assert.equal(merged.eyeLight, false);
  assert.equal(merged.autoPair, false);
  assert.equal(merged.badge, 'none');
  assert.equal(merged.reactions, true);
  assert.equal(merged.faceMesh, false);
  assert.equal(merged.exprSens, 1.0);
  assert.equal(merged.slimFace, 0);
  assert.equal(merged.bigEye, 0);
  assert.equal(merged.slimNose, 0);
  assert.equal(merged.chromaAmt, 0);
  assert.equal(merged.strokes[0]?.b, undefined);
});

test('新尺寸（16:9 / 21:9 / 4:5 / 全屏）与一键配方合法', () => {
  assert.equal(SIZES.hd169.w / SIZES.hd169.h, 16 / 9);
  assert.equal(SIZES.cinema.w / SIZES.cinema.h, 21 / 9);
  assert.equal(SIZES.p45.w / SIZES.p45.h, 4 / 5);
  assert.equal(SIZES.full.photo.x, 0);
  assert.equal(SIZES.full.photo.w, SIZES.full.w);
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    const applied = { ...newLook(), ...p.patch };
    assert.ok(applied.filter in { none: 1, film: 1, cool: 1, dream: 1, mono: 1, portra: 1, cinestill: 1, fuji: 1, hp5: 1 });
  }
});

test('copyLook 深拷贝笔画坐标与时间戳', () => {
  const a = newLook();
  a.strokes.push({ c: '#ffd27a', b: 'neon', p: [0.1, 0.2, 0.3, 0.4], t: [1.0, 1.05] });
  const b = copyLook(a);
  b.strokes[0]!.p[0] = 0.99;
  b.strokes[0]!.t![0] = 9.99;
  assert.equal(a.strokes[0]!.p[0], 0.1);
  assert.equal(a.strokes[0]!.t![0], 1.0);
  assert.equal(b.strokes[0]!.b, 'neon');
});

test('say 解析新胶片滤镜与粒子圣诞树背景', () => {
  const base = newLook();
  assert.equal(say('换成Portra胶片', base).look.filter, 'portra');
  assert.equal(say('来个800T霓虹滤镜', base).look.filter, 'cinestill');
  assert.equal(say('富士色调', base).look.filter, 'fuji');
  assert.equal(say('HP5银盐黑白', base).look.filter, 'hp5');
  assert.equal(say('粒子圣诞树背景', base).look.bg, 'tree');
});
