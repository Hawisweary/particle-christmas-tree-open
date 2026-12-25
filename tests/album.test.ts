import test from 'node:test';
import assert from 'node:assert/strict';
import { Album } from '../src/album.ts';
import { strongEnough, tokenOf } from '../src/code.ts';
import type { PhotoRecord } from '../src/storage.ts';
// @ts-ignore 普通 JS，没有类型
import { onRequest } from '../functions/api/photos/[[path]].js';

const CODE = '雪湖边的小鹿';

/** 假的 Cloudflare KV，只做用得到的几个动作 */
class KV {
  m = new Map<string, { value: ArrayBuffer | string; metadata?: unknown }>();
  broken = false;
  private ok() {
    if (this.broken) throw new Error('KV limit exceeded');
  }
  async list() {
    this.ok();
    return { keys: [...this.m].map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true };
  }
  async get(k: string) {
    return this.m.get(k)?.value ?? null;
  }
  async getWithMetadata(k: string) {
    const v = this.m.get(k);
    return { value: v?.value ?? null, metadata: v?.metadata ?? null };
  }
  async put(k: string, value: ArrayBuffer | string, o?: { metadata?: unknown }) {
    this.ok();
    this.m.set(k, { value, metadata: o?.metadata });
  }
  async delete(k: string) {
    this.m.delete(k);
  }
}

let ip = 0;
/** 一个网站加几台手机；net 为 false 时断网 */
function world(code: string | undefined = CODE) {
  const kv = new KV();
  const env = { PHOTOS: kv, ALBUM_CODE: code };
  const w = { kv, env, net: true, calls: [] as string[], from: `10.0.0.${++ip}` };
  const call = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cf-connecting-ip', w.from);
    const parts = path.split('/').filter(Boolean);
    return onRequest({ request: new Request(`https://x.test/api/photos${path}`, { ...init, headers }), env, params: { path: parts.length ? parts : undefined } }) as Promise<Response>;
  };
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    if (!w.net) throw new TypeError('断网');
    const path = String(url).replace('https://x.test/api/photos', '');
    w.calls.push(`${init.method ?? 'GET'} ${path}`);
    return call(path, init);
  }) as typeof fetch;
  return Object.assign(w, { call });
}

class Memory {
  m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}
let clock = 1_766_000_000_000;
const shot = (text: string, video?: string): PhotoRecord => ({
  id: `${++clock}-abc12`,
  blob: new Blob([text], { type: 'image/png' }),
  createdAt: clock,
  focus: [0.1, 0.2, 0.3, 0.4],
  video: video ? new Blob([video], { type: 'video/mp4;codecs=avc1' }) : undefined,
});

function phone(max = 24, storage = new Memory()) {
  const p = {
    photos: [] as PhotoRecord[],
    storage,
    arrived: 0,
    album: null as unknown as Album,
    ids: () => p.photos.map((x) => x.id).sort(),
    remove(id: string) {
      p.photos = p.photos.filter((x) => x.id !== id);
      p.album.removed([id]);
      return p.album.sync();
    },
    restart() {
      p.album = new Album(deps, 'https://x.test/', storage as unknown as Storage);
    },
  };
  const deps = {
    photos: () => p.photos,
    room: () => p.photos.length < max,
    add: async (x: PhotoRecord) => void p.photos.push(x),
    drop: (id: string) => void (p.photos = p.photos.filter((x) => x.id !== id)),
    shrink: async (b: Blob) => b,
    changed: () => {},
    arrived: (n: number) => void (p.arrived += n),
  };
  p.restart();
  return p;
}
const joined = async (max?: number) => {
  const p = phone(max);
  assert.equal(await p.album.join(CODE), 'ok');
  await p.album.sync();
  return p;
};

test('暗号：空格、大小写、全角都不影响；太短和纯数字不行', async () => {
  assert.equal(await tokenOf('Red Berry 2026'), await tokenOf('ｒｅｄberry2026 '));
  assert.notEqual(await tokenOf('redberry2026'), await tokenOf('redberry2027'));
  assert.ok(strongEnough('红果小鹿'));
  assert.ok(!strongEnough('红果'));
  assert.ok(!strongEnough('20261224'));
  assert.ok(!strongEnough(''));
});

test('没设暗号、暗号太弱时整个功能关着；没有暗号什么都看不到也传不了', async () => {
  assert.equal((await world('').call('')).status, 503);
  assert.equal((await world('20261224').call('')).status, 503);
  const w = world();
  assert.equal((await w.call('')).status, 401);
  assert.equal((await w.call('/1766000000001-abc12', { method: 'PUT', body: 'x', headers: { 'content-type': 'image/png' } })).status, 401);
  assert.equal((await w.call('/1766000000001-abc12', { method: 'DELETE' })).status, 401);
  assert.equal(w.kv.m.size, 0);
});

test('连着猜错会被拦一阵子，只来问功能开没开不算', async () => {
  const w = world();
  for (let i = 0; i < 30; i++) assert.equal((await w.call('')).status, 401);
  const p = phone();
  for (let i = 0; i < 12; i++) assert.equal(await p.album.join(`猜一个暗号${i}`), 'wrong');
  assert.equal(await p.album.join(CODE), 'slow');
  w.from = '10.9.9.9';
  assert.equal(await p.album.join(CODE), 'ok');
});

test('只收照片和视频，编号不对、太大的不收', async () => {
  const w = world();
  const auth = { authorization: `Bearer ${await tokenOf(CODE)}` };
  const put = (path: string, type: string, body: BodyInit = 'x') => w.call(path, { method: 'PUT', body, headers: { ...auth, 'content-type': type } }).then((r) => r.status);
  assert.equal(await put('/1766000000001-abc12', 'text/html'), 415);
  assert.equal(await put('/1766000000001-abc12/video', 'image/png'), 415);
  assert.equal(await put('/hello', 'image/png'), 404);
  assert.equal(await put('/1766000000001-abc12/other', 'image/png'), 404);
  assert.equal(await put('/1766000000001-abc12', 'image/png', new Uint8Array(25 * 1024 * 1024)), 413);
  assert.equal(w.kv.m.size, 0);
  assert.equal(await put('/1766000000001-abc12', 'image/png'), 200);
});

test('两台手机互相看得到，旧照片也补传，视频连声音一起过来', async () => {
  world();
  const a = phone();
  a.photos.push(shot('旧照片'), shot('封面', '视频内容'));
  await a.album.join(CODE);
  await a.album.sync();
  const b = await joined();
  assert.deepEqual(b.ids(), a.ids());
  assert.equal(b.arrived, 2);
  const clip = b.photos.find((p) => p.video)!;
  assert.equal(await clip.blob.text(), '封面');
  assert.equal(await clip.video!.text(), '视频内容');
  assert.equal(clip.video!.type, 'video/mp4');
  assert.deepEqual(clip.focus, [0.1, 0.2, 0.3, 0.4]);
  assert.equal(clip.createdAt, a.photos[1]!.createdAt);
  b.photos.push(shot('对方拍的'));
  await b.album.sync();
  await a.album.sync();
  assert.deepEqual(a.ids(), b.ids());
  assert.equal(a.photos.length, 3);
});

test('一边删了，两边都没，也不会再冒出来；网上的内容真的删掉', async () => {
  const w = world();
  const a = await joined();
  a.photos.push(shot('一'), shot('二', '视频'));
  await a.album.sync();
  const b = await joined();
  const gone = a.photos[1]!.id;
  await b.remove(gone);
  await a.album.sync();
  await b.album.sync();
  assert.equal(a.photos.length, 1);
  assert.deepEqual(a.ids(), b.ids());
  assert.deepEqual([...w.kv.m.keys()].sort(), [`g:${gone}`, `p:${a.photos[0]!.id}`]);
});

test('断网时拍的先留在本机，删的先记着，连上以后补上', async () => {
  const w = world();
  const a = await joined();
  const b = await joined();
  a.photos.push(shot('早先的'));
  await a.album.sync();
  await b.album.sync();
  w.net = false;
  a.photos.push(shot('断网时拍的'));
  await a.album.sync();
  assert.equal(a.photos.length, 2);
  assert.match(a.album.status, /还有 1 张没存到网上/);
  await a.remove(a.photos[0]!.id);
  a.restart(); // 关掉网页再打开
  w.net = true;
  await a.album.sync();
  await b.album.sync();
  assert.equal(a.photos.length, 1);
  assert.deepEqual(b.ids(), a.ids());
});

test('网上暂时列不出来、清单是空的，都不会把本机的照片当成删了', async () => {
  const w = world();
  const a = await joined();
  a.photos.push(shot('一'), shot('二'));
  await a.album.sync();
  w.kv.broken = true;
  await a.album.sync();
  assert.equal(a.photos.length, 2);
  assert.match(a.album.status, /用完了/);
  w.kv.broken = false;
  w.kv.m.clear();
  await a.album.sync();
  assert.equal(a.photos.length, 2);
});

test('传过的不重复传，没变化时一次同步只问一次', async () => {
  const w = world();
  const a = await joined();
  a.photos.push(shot('一'), shot('二'));
  await a.album.sync();
  a.restart();
  w.calls.length = 0;
  await a.album.sync();
  assert.deepEqual(w.calls, ['GET ']);
});

test('树挂满了就不再取，摘掉一张再接着取', async () => {
  world();
  const a = await joined();
  a.photos.push(shot('一'), shot('二'), shot('三'));
  await a.album.sync();
  const b = await joined(2);
  assert.equal(b.photos.length, 2);
  assert.match(b.album.status, /还有 1 张/);
  await b.remove(b.photos[0]!.id);
  assert.equal(b.photos.length, 2);
  assert.equal(b.album.status, '已同步');
});

test('停止同步后本机照片还在；暗号换了，提示重新输，照片也还在', async () => {
  const w = world();
  const a = await joined();
  a.photos.push(shot('一'));
  await a.album.sync();
  a.album.leave();
  assert.equal(a.photos.length, 1);
  assert.equal(w.kv.m.size, 1);
  await a.album.join(CODE);
  await a.album.sync();
  assert.equal(w.kv.m.size, 1);
  w.env.ALBUM_CODE = '换了一个新的';
  await a.album.sync();
  assert.ok(!a.album.on);
  assert.match(a.album.status, /重新输入/);
  assert.equal(a.photos.length, 1);
});
