import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureInterpreter, poseOf, TUNING, type HandFrame } from '../src/input/interpreter.ts';
import type { Action, Screen } from '../src/state.ts';

const STEP = 1000 / 15;

/** 造一只手：x/y 是手掌位置，size 是掌长（画面高度比例），pinch 是两指距离比 */
function hand(gesture: string, o: { x?: number; y?: number; size?: number; pinch?: number; score?: number; curled?: boolean } = {}): HandFrame {
  const { x = 0.5, y = 0.6, size = 0.2, pinch = 1, score = 0.9, curled = false } = o;
  const lm = Array.from({ length: 21 }, () => ({ x, y: y - size / 2 }));
  lm[0] = { x, y };
  lm[9] = { x, y: y - size };
  lm[8] = { x, y: y - size * (curled ? 0.7 : 1.7) };
  lm[4] = { x: lm[8].x, y: lm[8].y + size * pinch };
  // 除了指着和握拳，其余手指也伸着（不然会被当成只伸食指）
  if (!curled && gesture !== 'Pointing_Up') for (const i of [12, 16, 20]) lm[i] = { x, y: y - size * 1.6 };
  return { landmarks: lm, gesture, score };
}

function rig(screen: Screen) {
  const log: Action[] = [];
  const s = { screen, now: 1000, log };
  const it = new GestureInterpreter((a) => {
    log.push(a);
    if (a.type === 'burst') s.screen = 'galaxy';
    if (a.type === 'gather') s.screen = 'tree';
  });
  const run = (ms: number, make: (t: number) => HandFrame[]) => {
    let fb;
    for (let t = 0; t < ms; t += STEP) {
      s.now += STEP;
      fb = it.update(make(t), 1, s.now, s.screen);
    }
    return fb!;
  };
  const types = () => log.map((a) => a.type);
  return { s, run, log, types };
}

test('张掌 250 毫秒后炸开，且只触发一次', () => {
  const r = rig('tree');
  r.run(200, () => [hand('Open_Palm')]);
  assert.deepEqual(r.types(), []);
  r.run(2000, () => [hand('Open_Palm')]);
  assert.deepEqual(r.types(), ['burst']);
});

test('握拳聚拢，来回切换都能识别', () => {
  const r = rig('tree');
  for (let i = 0; i < 5; i++) {
    r.run(900, () => [hand('Open_Palm')]);
    r.run(900, () => [hand('Closed_Fist', { curled: true, pinch: 0.1 })]);
  }
  assert.deepEqual(r.types(), Array(5).fill(['burst', 'gather']).flat());
});

test('低置信度丢弃', () => {
  const r = rig('tree');
  r.run(2000, () => [hand('Open_Palm', { score: 0.55 })]);
  assert.deepEqual(r.types(), []);
});

test('识别丢一两帧不打断，中断久了重新计时', () => {
  const r = rig('tree');
  let n = 0;
  r.run(1300, () => [hand(n++ % 4 === 2 ? 'None' : 'Victory')]);
  assert.deepEqual(r.types(), ['booth']);
  const q = rig('tree');
  q.run(700, () => [hand('Victory')]);
  q.run(400, () => [hand('None')]);
  q.run(700, () => [hand('Victory')]);
  assert.deepEqual(q.types(), []);
});

test('胜利手势要保持 1 秒，期间有进度', () => {
  const r = rig('galaxy');
  const fb = r.run(600, () => [hand('Victory')]);
  assert.ok(fb.hold && fb.hold.progress > 0.4 && fb.hold.progress < 0.8);
  assert.deepEqual(r.types(), []);
  r.run(600, () => [hand('Victory')]);
  assert.deepEqual(r.types(), ['booth']);
});

test('挥手 1 分钟不会炸开', () => {
  const r = rig('tree');
  r.run(60_000, (t) => [hand('Open_Palm', { x: 0.5 + 0.2 * Math.sin(t / 130) })]);
  assert.equal(r.types().filter((x) => x === 'burst').length, 0);
});

test('倒计时期间忽略所有手势', () => {
  const r = rig('countdown');
  r.run(4000, () => [hand('Victory')]);
  r.run(2000, () => [hand('Thumb_Up')]);
  r.run(2000, (t) => [hand('Open_Palm', { x: 0.2 + t / 4000 })]);
  assert.deepEqual(r.log, []);
});

test('捏合有滞回：0.25 捏住，0.4 才松开，远近无关，一次捏合只点一下', () => {
  for (const size of [0.08, 0.35]) {
    const r = rig('galaxy');
    r.run(300, () => [hand('None', { size, pinch: 0.2 })]);
    assert.deepEqual(r.types(), ['tap']);
    assert.equal(r.run(500, () => [hand('None', { size, pinch: 0.36 })]).cursor?.down, true);
    assert.deepEqual(r.types(), ['tap']);
    assert.equal(r.run(200, () => [hand('None', { size, pinch: 0.5 })]).cursor?.down, false);
    r.run(300, () => [hand('None', { size, pinch: 0.2 })]);
    assert.deepEqual(r.types(), ['tap', 'tap']);
  }
});

test('捏合的位置已镜像，不会顺带炸开', () => {
  const r = rig('tree');
  r.run(1500, () => [hand('Open_Palm', { x: 0.3, pinch: 0.15 })]);
  assert.deepEqual(r.types(), ['tap']);
  const a = r.log[0] as Extract<Action, { type: 'tap' }>;
  assert.ok(a.hand && Math.abs(a.x - (0.5 + 0.2 * TUNING.reach)) < 1e-9);
});

test('两指靠近瞄准时树不跟着转，光标跟手走', () => {
  const r = rig('tree');
  const fb = r.run(1000, (t) => [hand('None', { x: 0.7 - 0.3 * (t / 1000), pinch: 0.5 })]);
  assert.deepEqual(r.types(), []);
  assert.ok(fb.cursor && fb.cursor.x > 0.6);
});

test('张开手掌、比耶、竖拇指时没有光标', () => {
  assert.equal(rig('tree').run(300, () => [hand('Open_Palm')]).cursor, null);
  assert.equal(rig('tree').run(300, () => [hand('Victory', { pinch: 0.6 })]).cursor, null);
  assert.equal(rig('preview').run(300, () => [hand('Thumb_Up', { pinch: 0.6 })]).cursor, null);
});

test('预览里捏合只移动光标，交给贴纸编辑处理', () => {
  const r = rig('preview');
  const fb = r.run(500, () => [hand('None', { pinch: 0.15 })]);
  assert.deepEqual(r.types(), []);
  assert.equal(fb.cursor?.down, true);
});

test('开场动画期间忽略手势', () => {
  const r = rig('story');
  r.run(2000, () => [hand('Open_Palm')]);
  assert.deepEqual(r.types(), []);
});

test('握拳时拇指贴着食指，不算捏合', () => {
  const r = rig('galaxy');
  r.run(140, () => [hand('None', { curled: true, pinch: 0.1 })]);
  r.run(600, () => [hand('Closed_Fist', { curled: true, pinch: 0.1 })]);
  assert.deepEqual(r.types(), ['gather']);
});

test('移动手掌旋转，手往右画面就往右', () => {
  const r = rig('galaxy');
  r.run(1000, (t) => [hand('None', { x: 0.7 - 0.3 * (t / 1000) })]);
  const sum = r.log.reduce((n, a) => n + (a.type === 'rotate' ? a.dx : 0), 0);
  assert.ok(sum > 0.2 && sum < 0.32, String(sum));
});

test('手离开画面保持状态，重新进入不会突然转动', () => {
  const r = rig('galaxy');
  r.run(300, () => [hand('None', { x: 0.2 })]);
  r.run(1000, () => []);
  r.run(300, () => [hand('None', { x: 0.8 })]);
  assert.deepEqual(r.types(), []);
});

test('只跟踪最大的一只手', () => {
  const r = rig('tree');
  r.run(1500, () => [hand('Victory', { size: 0.1, x: 0.2 }), hand('None', { size: 0.25, x: 0.7 })]);
  assert.deepEqual(r.types(), []);
});

test('选相框：左右划切换，预览用拇指确认或重拍', () => {
  const r = rig('setup');
  r.run(500, (t) => [hand('Open_Palm', { x: 0.7 - 0.5 * (t / 500) })]);
  assert.deepEqual(r.types(), ['cycle']);
  assert.equal((r.log[0] as { dir: number }).dir, 1);
  const p = rig('preview');
  p.run(1200, () => [hand('Thumb_Down')]);
  assert.deepEqual(p.types(), ['retake']);
});

/** 伸出食指写字的手：食指伸直，中指、无名指收起，拇指离得远 */
function pointing(x = 0.5, y = 0.6, size = 0.2, open = false): HandFrame {
  const lm = Array.from({ length: 21 }, () => ({ x, y: y - size / 2 }));
  lm[0] = { x, y };
  lm[9] = { x, y: y - size };
  for (const i of [6, 10, 14, 18]) lm[i] = { x, y: y - size * 0.95 };
  lm[8] = { x, y: y - size * 1.7 };
  for (const i of [12, 16, 20]) lm[i] = { x, y: y - size * (open ? 1.6 : 0.6) };
  lm[4] = { x: x + size * 0.6, y: y - size * 0.5 };
  return { landmarks: lm, gesture: open ? 'Open_Palm' : 'Pointing_Up', score: 0.9 };
}

test('写字：伸食指落笔，坐标是食指尖；没开写字时不算', () => {
  const r = rig('setup');
  let fb = r.run(300, () => [pointing(0.4, 0.7)]);
  assert.equal(fb.pen, null);
  const it = new GestureInterpreter(() => {});
  it.drawing = true;
  let now = 1000;
  fb = it.update([pointing(0.4, 0.7)], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false, '第一帧先不落笔，防误触');
  fb = it.update([pointing(0.4, 0.7)], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, true);
  assert.equal(fb.cursor, null, '写字时不出捏合光标');
  assert.ok(Math.abs(fb.pen!.x - 0.6) < 1e-6, '已镜像且不放大，贴合取景框里的手指');
  // 五指张开就停笔
  for (let i = 0; i < 5; i++) fb = it.update([pointing(0.4, 0.7, 0.2, true)], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false);
});

test('写字时挥手不换道具', () => {
  const it = new GestureInterpreter((a) => log.push(a.type));
  const log: string[] = [];
  it.drawing = true;
  let now = 1000;
  for (let i = 0; i < 30; i++) it.update([pointing(0.2 + i * 0.02, 0.6)], 1, (now += STEP), 'setup');
  assert.deepEqual(log, []);
});

test('选相框时比 👍 一秒开始拍', () => {
  const r = rig('setup');
  r.run(600, () => [hand('Thumb_Up')]);
  assert.deepEqual(r.types(), []);
  r.run(800, () => [hand('Thumb_Up')]);
  assert.deepEqual(r.types(), ['shoot']);
});

test('写字：写起来以后中指松开一点、偶尔丢一帧都不断笔', () => {
  const it = new GestureInterpreter(() => {});
  it.drawing = true;
  let now = 1000;
  let fb;
  for (let i = 0; i < 3; i++) fb = it.update([pointing()], 1, (now += STEP), 'setup');
  assert.equal(fb!.pen?.down, true);
  // 中指半伸
  const loose = pointing();
  loose.landmarks[12] = { x: 0.5, y: 0.6 - 0.2 * 1.02 };
  for (let i = 0; i < 6; i++) fb = it.update([loose], 1, (now += STEP), 'setup');
  assert.equal(fb!.pen?.down, true);
  // 丢一帧
  it.update([], 1, (now += STEP), 'setup');
  fb = it.update([pointing()], 1, (now += STEP), 'setup');
  assert.equal(fb!.pen?.down, true);
  // 食指弯回去才抬笔
  const curled = pointing();
  curled.landmarks[8] = { x: 0.5, y: 0.6 - 0.2 * 0.7 };
  curled.gesture = 'Closed_Fist';
  for (let i = 0; i < 8; i++) fb = it.update([curled], 1, (now += STEP), 'setup');
  assert.equal(fb!.pen?.down, false);
});

test('伸出食指：光标在食指尖、标成指着，不转树也不点', () => {
  const r = rig('tree');
  const fb = r.run(1500, (t) => [hand('Pointing_Up', { x: 0.5 + t / 30000 })]);
  assert.ok(fb.cursor?.point);
  assert.equal(fb.cursor!.down, false);
  const expectedY = Math.min(1, Math.max(0, (0.6 - 0.2 * 1.7 - TUNING.reachY0) / (TUNING.reachY1 - TUNING.reachY0)));
  assert.ok(Math.abs(fb.cursor!.y - expectedY) < 1e-6);
  assert.deepEqual(r.types(), []);
});

test('张开手掌不会被当成指着', () => {
  const r = rig('tree');
  const fb = r.run(100, () => [hand('Open_Palm')]);
  assert.ok(!fb.cursor?.point);
});

test('食指写：开始弯食指时先挂起不记点，确认后才抬笔', () => {
  const it = new GestureInterpreter(() => {});
  it.drawing = true;
  let now = 1000;
  let fb;
  for (let i = 0; i < 3; i++) fb = it.update([pointing()], 1, (now += STEP), 'setup');
  assert.equal(fb!.pen?.down, true);
  assert.ok(!fb!.pen?.pending);
  const curled = pointing();
  curled.landmarks[8] = { x: 0.5, y: 0.6 - 0.2 * 0.7 };
  curled.gesture = 'Closed_Fist';
  fb = it.update([curled], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, true, '缓冲期内笔还没抬');
  assert.equal(fb.pen?.pending, true, '缓冲期内标成挂起，不记点');
  for (let i = 0; i < 3; i++) fb = it.update([curled], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false, `超过 ${TUNING.penGapMs} 毫秒后抬笔`);
});

test('捏合写：捏住落笔、松开立刻抬笔，笔尖在两指中间，不出光标也不触发手势', () => {
  const log: string[] = [];
  const it = new GestureInterpreter((a) => log.push(a.type));
  it.drawing = true;
  it.penMode = 'pinch';
  let now = 1000;
  // 两指靠近但没捏紧（0.26 > 0.20）：不落笔，防误触
  let fb = it.update([hand('None', { pinch: 0.26 })], 1, (now += STEP), 'setup');
  fb = it.update([hand('None', { pinch: 0.26 })], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false);
  assert.equal(fb.cursor, null, '捏合写时不出光标，免得误点按钮');
  // 捏紧两帧落笔
  fb = it.update([hand('None', { pinch: 0.1 })], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false, '第一帧先不落笔');
  fb = it.update([hand('None', { pinch: 0.1 })], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, true);
  const lm = hand('None', { pinch: 0.1 }).landmarks;
  assert.ok(Math.abs(fb.pen!.y - (lm[4]!.y + lm[8]!.y) / 2) < 1e-6, '笔尖在拇指和食指中间');
  // 介于 on (0.2) 和 off (0.31) 之间：保持落笔
  fb = it.update([hand('None', { pinch: 0.27 })], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, true);
  // 稍松开（0.38 > 0.31）：立刻抬笔，不等超时
  fb = it.update([hand('None', { pinch: 0.38 })], 1, (now += STEP), 'setup');
  assert.equal(fb.pen?.down, false);
  assert.deepEqual(log, []);
});

/** 关节齐全的手：up 是食指到小指伸没伸直，gap 是食指中指分开多少 */
function jointed(up: [boolean, boolean, boolean, boolean], gesture: string, score: number, o: { wide?: number; gap?: number } = {}): HandFrame {
  const { wide = 0.95, gap = 0.5 } = o;
  const size = 0.2;
  const x0 = 0.5;
  const y0 = 0.7;
  const lm = Array.from({ length: 21 }, () => ({ x: x0, y: y0 }));
  [5, 9, 13, 17].forEach((base, i) => {
    const x = x0 + size * wide * ((i - 1) / 3);
    lm[base] = { x, y: y0 - size };
    lm[base + 1] = { x, y: y0 - size * 1.4 };
    lm[base + 3] = { x: i === 0 ? x - size * (gap - wide / 3) : x, y: y0 - size * (up[i] ? 2 : 0.85) };
  });
  lm[4] = { x: x0 - size * 0.9, y: y0 - size * 0.8 };
  return { landmarks: lm, gesture, score };
}

test('模型拿不准时用手指关节补判', () => {
  const all: [boolean, boolean, boolean, boolean] = [true, true, true, true];
  const vee: [boolean, boolean, boolean, boolean] = [true, true, false, false];
  const none: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  assert.equal(poseOf(jointed(all, 'Open_Palm', 0.53), 1), 'Open_Palm');
  assert.equal(poseOf(jointed(all, 'None', 0.52), 1), 'Open_Palm');
  assert.equal(poseOf(jointed(vee, 'None', 0.55), 1), 'Victory');
  assert.equal(poseOf(jointed(none, 'Closed_Fist', 0.45), 1), 'Closed_Fist');
  assert.equal(poseOf(jointed(none, 'Thumb_Up', 0.55), 1), 'Thumb_Up');
  // 模型有把握就听模型的
  assert.equal(poseOf(jointed(all, 'None', 0.9), 1), '');
  assert.equal(poseOf(jointed(vee, 'Pointing_Up', 0.8), 1), 'Pointing_Up');
  // 两指并拢不是 ✌️；手侧过去、拳头冲着镜头看不准；四指弯起但模型说不出是什么
  assert.equal(poseOf(jointed(vee, 'None', 0.55, { gap: 0.15 }), 1), '');
  assert.equal(poseOf(jointed(all, 'None', 0.55, { wide: 0.3 }), 1), '');
  assert.equal(poseOf(jointed(none, 'Thumb_Down', 0.55, { wide: 2.5 }), 1), '');
  assert.equal(poseOf(jointed(none, 'None', 0.55), 1), '');
});

test('识别很慢时，一直举着的手势照样能触发', () => {
  for (const step of [66, 150, 220, 260]) {
    const log: Action[] = [];
    const it = new GestureInterpreter((a) => log.push(a));
    let now = 1000;
    for (; now < 1000 + 5 * step; now += step) it.update([], 1, now, 'tree');
    const from = now;
    while (!log.length && now - from < 3000) it.update([hand('Victory')], 1, (now += step), 'tree');
    assert.deepEqual(log.map((a) => a.type), ['booth'], `每 ${step} 毫秒识别一次`);
    assert.ok(now - from <= TUNING.holdMs + 2 * step + 1, `${step}: ${now - from}`);
  }
});

test('偶尔漏认不打断，真的放下手就重新计时', () => {
  const r = rig('tree');
  r.run(600, () => [hand('Victory')]);
  r.run(1500, () => []);
  r.run(700, () => [hand('Victory')]);
  assert.deepEqual(r.types(), []);
});
