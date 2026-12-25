// Cloudflare Pages 自己不支持分段取文件（Range），iPhone 放音乐要靠它。只管 /songs/ 下的歌，别的文件不经过这里。
export async function onRequestGet({ request, env }) {
  const res = await env.ASSETS.fetch(new Request(request.url));
  const type = res.headers.get('content-type') ?? '';
  // 没这首歌时 Pages 会回首页，别当成歌切
  if (res.status !== 200 || !type.startsWith('audio/')) return new Response(null, { status: 404 });
  const headers = new Headers({ 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable' });
  const etag = res.headers.get('etag');
  if (etag) headers.set('etag', etag);

  const body = await res.arrayBuffer();
  const size = body.byteLength;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!m || (!m[1] && !m[2])) return new Response(body, { headers });

  // “-500” 是最后 500 个字节，“500-” 是从 500 到结尾
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}
