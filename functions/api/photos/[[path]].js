// 两个人共用的网上相册，照片存在 Cloudflare KV（绑定名 PHOTOS）里，每个请求都要带暗号算出来的那一串。
// 暗号是密钥 ALBUM_CODE，在 Cloudflare 里设，不写进代码；没设时整个功能关着，网页和以前一样只存本机。
//
//   GET    /api/photos            有哪些照片、删过哪些
//   GET    /api/photos/编号        照片（视频的话是封面）
//   GET    /api/photos/编号/video  视频
//   PUT    同上两个地址，存；视频要先存，再存封面
//   DELETE /api/photos/编号        真删，另外留一个删除记号，让别的手机也从树上摘掉
import { strongEnough, tokenOf } from '../../../src/code.ts';

/** KV 一份最多 25 MiB，留点余地 */
const MAX_BYTES = 24 * 1024 * 1024;
/** 网页给照片起的编号：13 位毫秒数加几个随机字母，见 main.ts 的 hang */
const ID = /^\d{13}-[a-z0-9]{1,8}$/;
const TYPES = { photo: ['image/jpeg', 'image/png'], video: ['video/mp4', 'video/webm'] };
/** 删除记号留多久。比这更久没打开过的手机，自己存的那份会留在本机，但不会再传上来 */
const GONE_SECONDS = 400 * 24 * 3600;

/** 同一个地址连着猜错太多次，先不理它。每台服务器各记各的，拦不死，但能把乱猜拖得很慢 */
const TRIES = 12;
const WAIT_MS = 10 * 60_000;
const wrong = new Map();

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function everything(kv) {
  const photos = [];
  const gone = [];
  let cursor;
  do {
    const page = await kv.list({ cursor });
    for (const k of page.keys) {
      const id = k.name.slice(2);
      if (k.name.startsWith('p:')) photos.push({ id, focus: k.metadata?.focus, video: k.metadata?.video });
      else if (k.name.startsWith('g:')) gone.push(id);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  // 刚删的那一会儿，两边可能都还列得出来，以删除为准
  const dead = new Set(gone);
  return { photos: photos.filter((p) => !dead.has(p.id)), gone };
}

function focusOf(request) {
  try {
    const f = JSON.parse(request.headers.get('x-focus') ?? 'null');
    return Array.isArray(f) && f.length === 4 && f.every(Number.isFinite) ? f : undefined;
  } catch {
    return undefined;
  }
}

export async function onRequest({ request, env, params }) {
  if (!env.PHOTOS || !env.ALBUM_CODE) return json(503, { error: 'off' });
  if (!strongEnough(env.ALBUM_CODE)) return json(503, { error: 'weak' });

  const ip = request.headers.get('cf-connecting-ip') ?? '';
  const seen = wrong.get(ip);
  if (seen && seen.n >= TRIES && Date.now() - seen.at < WAIT_MS) return json(429, { error: 'slow' });
  const given = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!given || !same(given, await tokenOf(env.ALBUM_CODE))) {
    // 没带暗号只是来问功能开没开，不算猜错
    if (given) {
      if (wrong.size > 5000) wrong.clear();
      wrong.set(ip, { n: seen && Date.now() - seen.at < WAIT_MS ? seen.n + 1 : 1, at: Date.now() });
    }
    return json(401, { error: 'code' });
  }
  wrong.delete(ip);

  const [id, part, ...rest] = params.path ?? [];
  const { method } = request;
  if (!id) {
    if (method !== 'GET') return json(405, { error: 'method' });
    // 查不到就明说，不能回一份空清单
    return everything(env.PHOTOS).then((all) => json(200, all), () => json(507, { error: 'full' }));
  }
  if (!ID.test(id) || rest.length || (part && part !== 'video')) return json(404, { error: 'path' });
  const key = `${part ? 'v' : 'p'}:${id}`;

  if (method === 'GET') {
    const { value, metadata } = await env.PHOTOS.getWithMetadata(key, 'arrayBuffer');
    if (!value) return json(404, { error: 'none' });
    return new Response(value, { headers: { 'content-type': metadata?.type ?? 'application/octet-stream', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  if (method === 'PUT') {
    const type = request.headers.get('content-type') ?? '';
    if (!TYPES[part ?? 'photo'].includes(type)) return json(415, { error: 'type' });
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) return json(413, { error: 'big' });
    if ((await env.PHOTOS.get(`g:${id}`)) !== null) return json(410, { error: 'gone' });
    const body = await request.arrayBuffer();
    if (!body.byteLength) return json(400, { error: 'empty' });
    if (body.byteLength > MAX_BYTES) return json(413, { error: 'big' });
    try {
      await env.PHOTOS.put(key, body, { metadata: part ? { type } : { type, focus: focusOf(request), video: request.headers.get('x-video') === '1' || undefined } });
    } catch {
      // 今天的次数或空间用完了
      return json(507, { error: 'full' });
    }
    return json(200, { ok: true });
  }
  if (method === 'DELETE' && !part) {
    try {
      // 先留记号再删：中途断了，重试一次就能删干净
      await env.PHOTOS.put(`g:${id}`, '1', { expirationTtl: GONE_SECONDS });
      await env.PHOTOS.delete(`p:${id}`);
      await env.PHOTOS.delete(`v:${id}`);
    } catch {
      return json(507, { error: 'full' });
    }
    return json(200, { ok: true });
  }
  return json(405, { error: 'method' });
}
