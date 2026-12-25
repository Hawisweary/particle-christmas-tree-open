import { isMobile } from '../scene/quality.ts';
import { $ } from './dom.ts';

let n = 0;
let shownUrl = '';

/** 电脑直接下载；手机调起系统分享面板，不支持时显示图片让人长按保存。 */
export async function savePhoto(blob: Blob, ext = blob.type === 'image/jpeg' ? 'jpg' : 'png') {
  const name = `christmas-${new Date().toISOString().slice(0, 10)}-${++n}.${ext}`;
  if (!isMobile()) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return;
  }
  const file = new File([blob], name, { type: blob.type || (ext === 'jpg' ? 'image/jpeg' : 'image/png') });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return; // 用户自己取消
    }
  }
  URL.revokeObjectURL(shownUrl);
  shownUrl = URL.createObjectURL(blob);
  const img = $<HTMLImageElement>('longpress-img');
  img.src = shownUrl;
  img.hidden = false;
  $('longpress-video').hidden = true;
  $('longpress-tip').textContent = '长按图片保存到相册';
  $('longpress').hidden = false;
}

/** 视频：电脑直接下载；手机先试系统分享面板，不行就放出来，提示用浏览器打开再存 */
export async function saveVideo(blob: Blob, ext: string) {
  const name = `christmas-${new Date().toISOString().slice(0, 10)}-${++n}.${ext}`;
  const file = new File([blob], name, { type: blob.type });
  if (isMobile() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
    }
  }
  URL.revokeObjectURL(shownUrl);
  shownUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = shownUrl;
  a.download = name;
  if (!isMobile()) return a.click();
  const v = $<HTMLVideoElement>('longpress-video');
  v.src = shownUrl;
  v.hidden = false;
  $('longpress-img').hidden = true;
  $('longpress-tip').textContent = /MicroMessenger/i.test(navigator.userAgent)
    ? '微信里存不了视频：点右上角 ··· 选“在浏览器打开”，再录一次保存'
    : '点播放器右下角的 ⋯ 或长按视频保存';
  $('longpress').hidden = false;
  a.click();
}

export function closeLongpress() {
  $('longpress').hidden = true;
  $<HTMLVideoElement>('longpress-video').pause();
}

$('longpress-close').addEventListener('click', closeLongpress);
