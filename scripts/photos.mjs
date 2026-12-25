// 把 gift/photos 里的照片整理成网页用的：HEIC 转 JPG、最长边缩到 1600、去掉拍摄地点等信息，放进 gift/photos-web。
// 原图不动。npm run dev 和 npm run build 会自动跑；单独跑用 npm run photos。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = new URL('../gift/', import.meta.url);
export const PHOTOS_IN = fileURLToPath(new URL('photos/', ROOT));
const OUT = fileURLToPath(new URL('photos-web/', ROOT));
const MAX_EDGE = 1600;
const QUALITY = 82;
const MAX_PHOTOS = 24;
/** 改了处理方式就加一，旧的结果会重做 */
const VERSION = 1;

/** JPEG 里记的朝向，1 到 8；没有就是 1 */
export function orientation(jpg) {
  for (const s of segments(jpg)) {
    if (s.marker !== 0xe1 || jpg.toString('latin1', s.start + 4, s.start + 10) !== 'Exif\0\0') continue;
    const t = jpg.subarray(s.start + 10, s.end);
    const le = t.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
    const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
    const ifd = u32(4);
    for (let i = 0; i < u16(ifd); i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) return u16(e + 8);
    }
  }
  return 1;
}

/** 图像数据之前的各段 */
function segments(jpg) {
  const out = [];
  let i = 2;
  while (i + 4 <= jpg.length && jpg[i] === 0xff && jpg[i + 1] !== 0xda) {
    const end = i + 2 + jpg.readUInt16BE(i + 2);
    out.push({ marker: jpg[i + 1], start: i, end });
    i = end;
  }
  out.rest = i;
  return out;
}

/** 去掉地点、时间、机型等附带信息，只留色彩描述和朝向 */
export function clean(jpg) {
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) throw new Error('不是 JPEG');
  const turn = orientation(jpg);
  const segs = segments(jpg);
  const keep = segs.filter((s) => {
    const app = s.marker >= 0xe0 && s.marker <= 0xef;
    if (s.marker === 0xfe) return false;
    if (!app || s.marker === 0xe0 || s.marker === 0xee) return true;
    return s.marker === 0xe2 && jpg.toString('latin1', s.start + 4, s.start + 15) === 'ICC_PROFILE';
  });
  const exif = Buffer.from([
    0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8,
    0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0,
  ]);
  return Buffer.concat([jpg.subarray(0, 2), ...(turn > 1 ? [exif] : []), ...keep.map((s) => jpg.subarray(s.start, s.end)), jpg.subarray(segs.rest)]);
}

let running = null;
/** 同时只跑一份 */
export const preparePhotos = () => (running ??= prepare().finally(() => (running = null)));

async function prepare() {
  const all = (await readdir(PHOTOS_IN).catch(() => []))
    .filter((f) => !f.startsWith('.') && /\.(jpe?g|png|webp|hei[cf])$/i.test(f))
    .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  if (all.length > MAX_PHOTOS) console.warn(`照片有 ${all.length} 张，树上最多挂 ${MAX_PHOTOS} 张，后面的没有用上：${all.slice(MAX_PHOTOS).join('、')}`);
  const names = all.slice(0, MAX_PHOTOS);
  await mkdir(OUT, { recursive: true });
  const had = new Set(await readdir(OUT));
  const tmp = await mkdtemp(join(tmpdir(), 'tree-photos-'));
  const want = new Set();
  let made = 0;
  let bytes = 0;
  try {
    const jobs = names.map((name, i) => async () => {
      const src = join(PHOTOS_IN, name);
      const raw = await readFile(src);
      const hash = createHash('sha256').update(`${VERSION}:`).update(raw).digest('hex').slice(0, 10);
      const to = `${String(i + 1).padStart(2, '0')}-${hash}.jpg`;
      if (!had.has(to)) {
        try {
          const mid = join(tmp, `${i}.jpg`);
          // sips 是 macOS 自带的；先读原尺寸，小图不放大
          const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', src]);
          const edge = Math.max(...[...stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((m) => +m[1]));
          await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(QUALITY), ...(edge > MAX_EDGE ? ['-Z', String(MAX_EDGE)] : []), src, '--out', mid]);
          await writeFile(join(OUT, to), clean(await readFile(mid)));
        } catch (e) {
          if (e.code === 'ENOENT' && /\.jpe?g$/i.test(name)) {
            await writeFile(join(OUT, to), clean(raw));
            console.warn(`${name}：这台电脑没有 sips，只去掉了附带信息，没有缩小`);
          } else {
            console.warn(`⚠️ ${name} 没有处理成功，不会挂到树上：${e.code === 'ENOENT' ? '没有 sips，请先转成 JPG' : (e.stderr || e.message).trim()}`);
            return;
          }
        }
        made++;
      }
      want.add(to);
      bytes += (await readFile(join(OUT, to))).length;
    });
    await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift()); ) await j(); }));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  // 只清理自己生成的旧文件
  for (const f of had) if (!want.has(f) && /^\d\d-[0-9a-f]{10}\.jpg$/.test(f)) await rm(join(OUT, f));
  if (names.length) console.log(`照片 ${want.size} / ${names.length} 张，共 ${(bytes / 1048576).toFixed(1)} MB${made ? `（新处理 ${made} 张）` : ''}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await preparePhotos();
