import test from 'node:test';
import assert from 'node:assert/strict';
import { GIFT } from '../src/gift.ts';
import { letters, parseLetter, schedule } from '../src/ui/writing.ts';

test('空一行以后的短句当结尾，其余一行一段；一两句话算短贺卡', () => {
  assert.deepEqual(parseLetter('第一段\n第二段\n\n我爱你！\n圣诞快乐！'), { paras: ['第一段', '第二段'], closing: ['我爱你！', '圣诞快乐！'], short: false });
  assert.deepEqual(parseLetter('愿你想要的，都在来的路上'), { paras: ['愿你想要的，都在来的路上'], closing: [], short: true });
  const long = '这一段很长很长很长很长很长很长很长';
  assert.deepEqual(parseLetter(`${long}\n\n${long}`).closing, []);
  assert.deepEqual(parseLetter(''), { paras: [], closing: [], short: true });
});

test('一个字一个字出现：没有两个字同时，标点和换段会停一下', () => {
  const t = schedule([letters('你好，呀！'), letters('我在')]);
  assert.equal(t.length, 7);
  for (let i = 1; i < t.length; i++) assert.ok(t[i]! - t[i - 1]! >= 0.09);
  assert.ok(t[3]! - t[2]! > t[1]! - t[0]!);
  assert.ok(t[5]! - t[4]! > t[3]! - t[2]!);
  assert.deepEqual(letters('抱👩‍❤️‍👨抱'), ['抱', '👩‍❤️‍👨', '抱']);
});

test('送出去的这封信：二十到四十秒写完，有抬头有结尾', () => {
  const { paras, closing } = parseLetter(GIFT.message);
  const t = schedule([GIFT.dear, ...paras, ...closing].filter(Boolean).map(letters), closing.length);
  assert.ok(t.at(-1)! > 20 && t.at(-1)! < 40, `${t.at(-1)}`);
  assert.equal(closing.length, 2);
});
