import { defineConfig, type Plugin } from 'vite';
// @ts-expect-error 普通 JS 脚本，没有类型
import { PHOTOS_IN, preparePhotos } from './scripts/photos.mjs';

/** 开发和打包前先整理 gift/photos；开发时往里加照片也会马上处理 */
const giftPhotos = (): Plugin => ({
  name: 'gift-photos',
  buildStart: () => preparePhotos(),
  configureServer(server) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (file: string) => {
      if (!file.startsWith(PHOTOS_IN)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void preparePhotos(), 400);
    };
    server.watcher.add(PHOTOS_IN);
    for (const ev of ['add', 'change', 'unlink'] as const) server.watcher.on(ev, again);
  },
});

// 相对路径，部署到任意子目录都能打开
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    // 歌单独放一个文件夹：上线后由 functions/songs 负责分段取
    rolldownOptions: { output: { assetFileNames: (f) => (/\.(m4a|mp3|aac|ogg|wav)$/i.test(f.names[0] ?? '') ? 'songs/[name]-[hash][extname]' : 'assets/[name]-[hash][extname]') } },
  },
  plugins: [giftPhotos()],
});
