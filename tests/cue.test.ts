import { test } from 'node:test';
import assert from 'node:assert/strict';
import { footfalls } from '../src/scene/chase.ts';
import { buildSkin, hoofsOf, noseOf, placed, TAG } from '../src/scene/deer.ts';
import { activeRipples, chapters, cueLength, gingerLap, heartMerge, herd, prologue, prologueCam, pulse, sky, SONG_CUE, warp } from '../src/scene/cue.ts';

/** 和 src/scene/world.ts 里 STORY.end 一致（那个文件依赖 three，测试里不引） */
const STORY_END = 20.7;
const near = (a: number, b: number, d = 1e-6) => Math.abs(a - b) < d;
const all = [SONG_CUE];

for (const c of all) {
  const at = (song: number) => warp(c, song - c.start);

  test(`${c.id}：卡点表递增、首尾对上开场时间线`, () => {
    for (let i = 1; i < c.map.length; i++) {
      assert.ok(c.map[i]![0] > c.map[i - 1]![0], `歌的时刻第 ${i} 个没递增`);
      assert.ok(c.map[i]![1] >= c.map[i - 1]![1], `时间线第 ${i} 个倒退了`);
    }
    for (let i = 1; i < c.cam.length; i++) assert.ok(c.cam[i]![0] > c.cam[i - 1]![0], `镜头第 ${i} 个没递增`);
    for (let i = 1; i < c.hits.length; i++) assert.ok(c.hits[i]![0] >= c.hits[i - 1]![0], `卡点第 ${i} 个没排好`);
    assert.equal(c.start, 0, '歌从头放');
    assert.equal(c.map.at(-1)![1], STORY_END);
    assert.ok(near(cueLength(c), 67));
  });

  test(`${c.id}：盒子在小鹿出来那一刻散开，碎成雪以后大家一样`, () => {
    assert.equal(at(c.deer.start - 0.5), 0, '小鹿出来前盒子还在');
    assert.ok(at(c.deer.start + 0.95) > 0.8, '盒子散开、小鹿出来');
    assert.ok(at(c.deer.start + 3) > 1.7 && at(c.deer.start + 3) < 4.3, '小鹿出来后在跑');
    assert.ok(near(at(44.45), 4.3), '唱完愿望那句碎成雪');
    // YOU 拼好以后只停两秒，“you”唱出来那一下还在，随即炸散
    for (const s of [48.5, 49.85, 50.3]) assert.ok(at(s) >= 6.2 && at(s) < 7.6, `${s} 秒字还在`);
    assert.ok(near(at(50.4), 7.6), 'YOU 炸散');
    assert.ok(near(at(53.99), 7.6 + 3.59), '乐队进来那一拍到树顶、星星点亮');
    assert.ok(near(at(57.19), 7.6 + 3.59 + 3.2), '第三小节第一拍泼到水面');
    assert.ok(at(58.39) >= 7.6 + 3.59 + 3.2 * 1.3, '绕树看挂饰前整棵树落稳');
    assert.equal(at(80), STORY_END);
    if (c.fx.burst != null) assert.ok(near(c.fx.burst, c.deer.start), '盒子炸开就是小鹿出来');
  });

  test(`${c.id}：灯和星在卡点上亮、序幕压暗、背景退完和原来一样`, () => {
    assert.ok(pulse(c, 0.44).beat > 0.5, '八音盒响一下盒子闪一下');
    assert.ok(pulse(c, 0.7).beat < 0.1);
    assert.ok(pulse(c, 51.21).beat > 0.6);
    assert.ok(pulse(c, 53.99).flash > 0.1 && pulse(c, 53.99).beat > 1, '乐队进来、光到树顶那一拍闪一下');
    assert.ok(pulse(c, 38.98).star > 1, '愿望那句星大亮');
    assert.ok(prologue(c, 2).dark > 0.4);
    assert.ok(prologue(c, 0.44 + 0.09).lid > 0.05, '八音盒响一下盒盖跳');
    assert.equal(prologue(c, c.fx.lone - 0.1).lone, 0);
    assert.equal(prologue(c, c.fx.lone + 2).lone, 1, '孤星亮起来');
    const end = prologue(c, 50).pan;
    assert.ok(near(((end % 2.2) + 2.2) % 2.2, 0, 1e-6) || near(end % 2.2, 2.2, 1e-6), '停下时山和原来一样（一圈 2.2）');
    let last = -9;
    for (let s = 0; s <= 50; s += 0.05) {
      const p = prologue(c, s).pan;
      assert.ok(p >= last - 1e-9, `${s.toFixed(2)} 秒背景倒退`);
      last = p;
    }
    assert.ok(prologue(c, 10).aurora < 1 && prologue(c, 36).aurora > 1.5 && near(prologue(c, 46).aurora, 1));
    assert.ok(prologueCam(c, 3) && prologueCam(c, 44));
    assert.equal(prologueCam(c, 46), null);
  });

  test(`${c.id}：两只小鹿一大一小，碰头时面对面、心形聚起来`, () => {
    const h0 = herd(c, c.deer.start + 4, 24);
    assert.ok(h0.deer[0].scale > h0.deer[1].scale, '一大一小');
    assert.equal(h0.trail[0].length, 24);
    assert.ok(h0.deer[0].go > 0.9 && h0.heart[3] === 0);
    const h = herd(c, c.deer.meet + 1.3, 24);
    const [a, b] = h.deer;
    assert.ok(a.x < b.x, '大的在左');
    assert.ok(Math.cos(a.yaw) > 0.94 && Math.cos(b.yaw) < -0.94, '面对面');
    assert.ok(a.stand > 0.99 && b.stand > 0.99, '站定');
    // 鼻尖几乎碰上
    const [p, q] = [noseOf(a), noseOf(b)];
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.16, `鼻尖碰上：${p.map((v) => v.toFixed(2))} / ${q.map((v) => v.toFixed(2))}`);
    assert.ok(h.heart[3] > 0.99, '心形聚好了');
    if (c.deer.fly != null) {
      const up = herd(c, (c.deer.fly + 38.98) / 2, 24);
      assert.ok(up.deer[0].y > -2 && up.deer[1].y > -2, '在天上飞');
    }
    // 转身顺着弧线转，不会一两帧掉头：每秒不超过 400 度
    for (let s = c.deer.start; s < c.deer.end; s += 0.02) {
      for (const i of [0, 1] as const) {
        const d = herd(c, s + 0.02, 1).deer[i].yaw - herd(c, s, 1).deer[i].yaw;
        const deg = (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180) / Math.PI / 0.02;
        assert.ok(deg < 400, `${s.toFixed(2)} 秒第 ${i} 只转身太急：每秒 ${deg.toFixed(0)} 度`);
      }
    }
    // 路线连续：每 0.05 秒挪动不超过 1.2 个单位
    for (let s = c.deer.start; s < c.deer.end; s += 0.05) {
      const p = herd(c, s, 1).deer[0];
      const q = herd(c, s + 0.05, 1).deer[0];
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 1.2, `${s.toFixed(2)} 秒小鹿跳了一下`);
    }
  });
}

test('三个小盒子各在一句开，第四句大盒子散开', () => {
  assert.equal(SONG_CUE.fx.gifts!.pos.length, 3);
  assert.deepEqual([...SONG_CUE.fx.gifts!.open], [7.04, 12.47, 16.86]);
  assert.equal(SONG_CUE.deer.start, 20.51);
});

test('姜饼人正好跑一圈，一直往前，绕到盒子后面时更快', () => {
  assert.ok(near(gingerLap(0), 0) && near(gingerLap(1), 1));
  const v = (u: number) => (gingerLap(u + 0.01) - gingerLap(u)) / 0.01;
  for (let u = 0; u < 0.99; u += 0.01) assert.ok(v(u) > 0.3, '不倒着跑');
  assert.ok(v(0.7) > 2 * v(0.2));
});

test('碰鼻尖时天上的大爱心缩成小鹿头顶那颗，碎成雪之前合完', () => {
  const m = heartMerge(SONG_CUE)!;
  const { meet, end } = SONG_CUE.deer;
  assert.ok(m.from > 38.98 && m.from < meet && m.to > meet && m.to < end - 1);
  assert.ok(m.k < 0.4 && m.into[1] < m.at[1]);
});

test('章节进度条与活跃波纹合法', () => {
  const ch = chapters(SONG_CUE);
  assert.equal(ch.length, 5);
  for (let i = 1; i < ch.length; i++) assert.ok(ch[i]!.at >= ch[i - 1]!.at && ch[i]!.at === ch[i - 1]!.end);
  const fb = chapters(null);
  assert.equal(fb.length, 5);
  assert.equal(fb.at(-1)!.end, STORY_END);
  const rp = activeRipples(SONG_CUE, 7.2);
  assert.ok(rp.length >= 1 && rp.length <= 8);
  for (const [, , age, amp] of rp) assert.ok(age >= 0 && amp >= 0);
  // 步速耦合后步态相位单调递增
  let prev = -1;
  for (let s = SONG_CUE.deer.start; s <= SONG_CUE.deer.fly; s += 0.2) {
    const ph = herd(SONG_CUE, s, 1).deer[0].phase;
    assert.ok(ph >= prev, `${s.toFixed(2)}s 步态相位倒退`);
    prev = ph;
  }
});

for (const c of [SONG_CUE]) {
  test(`${c.id}：小鹿在天上连星座，星星在小鹿经过时亮`, () => {
    const st = sky(c)!;
    const figs = c.fx.stars!.figs;
    assert.ok(st.nodes.length > 10 && st.edges.length > 10);
    // 图案一个接一个，不重叠；最后一个是两只鹿各画一半的爱心，在愿望那句画完
    for (let i = 1; i < figs.length; i++) assert.ok(figs[i]!.at[0] > figs[i - 1]!.at[1], `${figs[i]!.shape} 接在后面`);
    const last = figs[figs.length - 1]!;
    assert.equal(last.shape, 'heart');
    assert.ok(last.split && near(last.at[1], 38.98));
    // 每个图案画完亮一下的时刻落在和弦上
    const chords = [24.5, 28.71, 31.36, 33.04, 35.17, 38.98];
    for (const f of figs) if (f.shape !== 'cane') assert.ok(chords.some((t) => near(t, f.done ?? f.at[1], 0.01)), `${f.shape} 画完落在和弦上`);
    // 大的那只经过每颗星（爱心左半边）时，星星正好亮
    for (const n of st.nodes) {
      if (n.p[0] > 1e-3 && figs[n.fig]!.split) continue;
      const on = (q: number[]) => Math.hypot(q[0]! - n.p[0], q[1]! - n.p[1], q[2]! - n.p[2]) < 1e-6;
      if (!st.edges.some((e) => on(e.a) || on(e.b))) continue; // 最后才亮的点缀星，不在路线上
      const d = herd(c, n.t, 1).deer[0];
      assert.ok(Math.hypot(d.x - n.p[0], d.y - n.p[1], d.z - n.p[2]) < 0.05, `${n.t.toFixed(2)} 秒小鹿在星星上`);
    }
    // 图案都在天上：最低的星星也高过水面，拐杖糖的杆子不伸进湖里
    for (const n of st.nodes) assert.ok(n.p[1] > 0.8, `${figs[n.fig]!.shape} 有颗星太低：${n.p[1].toFixed(2)}`);
    // 天上的镜头时刻递增，月亮那一镜正对月亮
    for (let i = 1; i < c.sky.length; i++) assert.ok(c.sky[i]![0] > c.sky[i - 1]![0], `sky 第 ${i} 个时刻递增`);
    const cane = figs.find((f) => f.shape === 'cane')!;
    const m = prologueCam(c, (cane.at[0] + cane.at[1]) / 2)!.sky!;
    assert.ok(m.w > 0.99 && near(m.az, 0.36, 1e-6) && near(m.el, Math.atan(0.265), 1e-6), '拐杖糖那一镜对着月亮');
  });
}


test('小鹿的皮：取点够、贴着骨头，鹿角整块只跟头走', () => {
  const skin = buildSkin(4000);
  assert.ok(skin.n > 3000, `点够多：${skin.n}`);
  let antler = 0;
  const heads = new Set<number>();
  for (let i = 0; i < skin.n; i++) {
    assert.ok(Number.isFinite(skin.pos[i * 3]! + skin.normal[i * 3]!));
    if (skin.bind[i * 4 + 3] !== TAG.antler) continue;
    antler++;
    heads.add(skin.bind[i * 4]!);
    assert.equal(skin.bind[i * 4 + 2], 0, '鹿角不跟第二根骨头');
  }
  assert.ok(antler > 200);
  assert.equal(heads.size, 1, '鹿角只跟一根骨头');
});

test('小鹿跑、转身、侧倾时每根骨头只转不拉伸（鹿角不会变形）', () => {
  const base = { x: 1, y: 2, z: -1, scale: 1.7, go: 1, stand: 0, bow: 0, look: 0.3, seed: 0, t: 3 };
  for (let k = 0; k < 60; k++) {
    const d = { ...base, phase: k / 23, yaw: k * 0.37, pitch: Math.sin(k) * 0.6, roll: Math.cos(k) * 0.5, fly: (k % 3) / 2 };
    for (const m of placed(d)) {
      const col = (c: number) => [m[c]!, m[4 + c]!, m[8 + c]!];
      const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
      for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) assert.ok(Math.abs(dot(col(a), col(b))) < 1e-6);
      for (const c of [0, 1, 2]) assert.ok(Math.abs(Math.sqrt(dot(col(c), col(c))) - 1.7) < 1e-6);
    }
  }
});

test('在湖上跑的时候踩实在水面上：不沉下去，每朵霜花都开在蹄尖底下', () => {
  const c = SONG_CUE;
  const { start, fly } = c.deer;
  let low = Infinity;
  for (let s = start; s < fly; s += 0.05) for (const d of herd(c, s, 0).deer) {
    assert.ok(d.y === -3.05, `${s.toFixed(2)} 秒身子不在水面高度：${d.y}`);
    low = Math.min(low, ...hoofsOf(d).map((h) => h[1] + 3.05));
  }
  assert.ok(low > -0.08, `蹄子最多没进水里 ${low.toFixed(3)}`);
  const falls = footfalls(c);
  assert.ok(falls.length > 35 && falls.length < 90, `落蹄 ${falls.length} 次`);
  for (const f of falls) {
    const near = Math.min(...herd(c, f.at, 0).deer.flatMap((d) => hoofsOf(d).map((h) => Math.hypot(h[0] - f.x, h[1] + 3.05, h[2] - f.z))));
    assert.ok(near < 0.12, `${f.at.toFixed(2)} 秒的霜花离蹄尖 ${near.toFixed(2)}`);
  }
});
