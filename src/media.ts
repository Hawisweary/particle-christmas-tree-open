/** gift 文件夹里随网页一起送出的照片和音乐，构建时自动收进来。 */
const byName = (m: Record<string, string>) =>
  Object.entries(m)
    .sort(([a], [b]) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    .map(([, url]) => url);

/** gift/photos 里的原图经 scripts/photos.mjs 转格式、缩小、去掉拍摄地点后的版本 */
export const GIFT_PHOTOS = byName(
  import.meta.glob<string>('../gift/photos-web/*.jpg', { eager: true, query: '?url', import: 'default' }),
);
/** 按文件名排；第一首是开场卡点的那首 */
export const GIFT_SONGS = byName(
  import.meta.glob<string>('../gift/music/*.{mp3,m4a,aac,ogg,wav,MP3,M4A,WAV}', { eager: true, query: '?url', import: 'default' }),
);
