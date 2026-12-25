import test from 'node:test';
import assert from 'node:assert/strict';
import { say } from '../src/booth/say.ts';
import { newLook, resize, type Look } from '../src/booth/options.ts';

const run = (...lines: string[]) => {
  let look: Look = newLook();
  let last;
  for (const l of lines) {
    last = say(l, look);
    look = last.look;
  }
  return { look, last: last! };
};
const kinds = (l: Look) => l.stickers.map((s) => s.kind);

test('一句话里有贴纸、特效、尺寸、滤镜', () => {
  const { look } = run('加两顶圣诞帽，背景下点雪，换成四宫格，再来个黑白');
  assert.deepEqual(kinds(look), ['hat', 'hat']);
  assert.deepEqual(look.fx, ['snow']);
  assert.equal(look.size, 'grid');
  assert.equal(look.filter, 'mono');
});

test('飘雪是特效，雪花是贴纸，雪花边框是风格', () => {
  assert.deepEqual(run('飘雪花').look.fx, ['snow']);
  assert.deepEqual(kinds(run('飘雪花').look), []);
  assert.deepEqual(kinds(run('三片雪花').look), ['flake', 'flake', 'flake']);
  const r = run('雪花边框').look;
  assert.equal(r.style, 'snow');
  assert.deepEqual(kinds(r), []);
});

test('胶片边框和胶片感不混', () => {
  assert.equal(run('换成胶片边框').look.style, 'film');
  assert.equal(run('换成胶片边框').look.filter, 'none');
  assert.equal(run('来点胶片感').look.filter, 'film');
});

test('位置', () => {
  const s = run('左上角放一颗大星星').look.stickers[0]!;
  assert.ok(s.x < 0.3 && s.y < 0.3 && s.s > 0.2);
  assert.equal(run('四个角都放雪花').look.stickers.length, 4);
  assert.ok(run('右下角放个礼物').look.stickers[0]!.x > 0.7);
});

test('引号里的字原样写上，不会被当成贴纸', () => {
  const { look } = run('写上“我们的第一个圣诞树”');
  assert.deepEqual(kinds(look), ['text']);
  assert.equal(look.stickers[0]!.text, '我们的第一个圣诞树');
  assert.equal(run('写上圣诞快乐').look.stickers[0]!.text, '圣诞快乐');
});

test('接着调整已有的贴纸，不会多加一个', () => {
  const a = run('戴一顶圣诞帽').look.stickers[0]!;
  const b = run('戴一顶圣诞帽', '把帽子放大一点').look;
  assert.equal(b.stickers.length, 1);
  assert.ok(b.stickers[0]!.s > a.s * 1.2);
  const c = run('戴一顶圣诞帽', '往左一点').look;
  assert.ok(c.stickers[0]!.x < a.x);
  assert.equal(run('戴一顶圣诞帽', '再加一顶帽子').look.stickers.length, 2);
});

test('去掉', () => {
  assert.deepEqual(kinds(run('加个铃铛和礼物', '不要铃铛').look), ['gift']);
  assert.deepEqual(run('下雪', '把雪关掉，别下雪').look.fx, []);
  const r = run('加个铃铛，下雪', '去掉所有装饰').look;
  assert.deepEqual([r.stickers.length, r.fx.length], [0, 0]);
});

test('听不懂时不改照片，并说明能怎么说', () => {
  const { look, last } = run('帮我订张机票');
  assert.deepEqual(look, newLook());
  assert.equal(last.ok, false);
  assert.equal(run('').last.ok, false);
});

test('撤销', () => assert.equal(run('撤销').last.undo, true));

test('道具：光环、驯鹿装；有脸时帽子戴成道具', () => {
  assert.equal(say('戴上天使光环', newLook()).look.props, 'halo');
  assert.equal(say('换成驯鹿装', newLook()).look.props, 'deer');
  assert.equal(say('雪花王冠', newLook()).look.props, 'crown');
  assert.deepEqual(say('雪花王冠', newLook()).look.stickers, []);
  const hat = say('戴顶圣诞帽', newLook(), { faces: true }).look;
  assert.equal(hat.props, 'santa');
  assert.deepEqual(hat.stickers, []);
  // 说了个数或位置，还是贴纸
  assert.equal(say('戴两顶圣诞帽', newLook(), { faces: true }).look.stickers.length, 2);
  assert.equal(say('左上角放一顶帽子', newLook(), { faces: true }).look.stickers.length, 1);
  // 没有脸时照旧是贴纸
  assert.equal(say('戴顶圣诞帽', newLook()).look.stickers.length, 1);
  const off = say('不要道具', { ...newLook(), props: 'halo' }).look;
  assert.equal(off.props, 'none');
});

test('换尺寸时写的字不变形', () => {
  const l = { ...newLook(), strokes: [{ c: '#fff', p: [0.4, 0.4, 0.6, 0.4, 0.6, 0.6] }] };
  const before = [(0.6 - 0.4) * 1080, (0.6 - 0.4) * 1440];
  resize(l, 'strip');
  const p = l.strokes[0]!.p;
  const after = [(p[2]! - p[0]!) * 1200, (p[5]! - p[3]!) * 3600];
  assert.ok(Math.abs(after[0]! / after[1]! - before[0]! / before[1]!) < 1e-6);
});

test('背景、美颜、身体特效、围巾', () => {
  assert.equal(say('换成雪夜小镇', newLook()).look.bg, 'town');
  assert.equal(say('背景换成星空', newLook()).look.bg, 'galaxy');
  assert.deepEqual(say('背景换成星空', newLook()).look.fx, []);
  assert.equal(say('背景虚化', newLook()).look.bg, 'blur');
  assert.deepEqual(say('背景虚化', newLook()).look.fx, []);
  assert.equal(say('去掉背景', { ...newLook(), bg: 'cabin' }).look.bg, 'none');
  const b = say('美颜，再画个圣诞妆', newLook()).look;
  assert.ok(b.beauty && b.makeup && !b.toon);
  assert.equal(say('变成卡通', newLook()).look.toon, true);
  assert.equal(say('扭一扭就下雪', newLook()).look.move, 'snow');
  assert.deepEqual(say('扭一扭就下雪', newLook()).look.fx, []);
  assert.equal(say('撒点彩带', newLook()).look.move, 'confetti');
  assert.equal(say('全身发光', newLook()).look.move, 'glow');
  assert.deepEqual(say('全身发光', newLook()).look.fx, []);
  assert.equal(say('围条围巾', newLook()).look.scarf, true);
  // 原来的说法不受影响
  assert.deepEqual(say('下点雪', newLook()).look.fx, ['snow']);
  assert.deepEqual(say('加点光斑', newLook()).look.fx, ['bokeh']);
  assert.equal(say('星空边框', newLook()).look.style, 'star');
});
