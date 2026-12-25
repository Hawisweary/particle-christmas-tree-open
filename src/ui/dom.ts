export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let toastTimer = 0;
/** 一句话提示；ms 为 0 时一直显示到下一条 */
export function toast(text: string, ms = 4200) {
  const el = $('toast');
  clearTimeout(toastTimer);
  el.textContent = text;
  el.classList.toggle('on', text !== '');
  if (ms && text) toastTimer = window.setTimeout(() => el.classList.remove('on'), ms);
}

/** 可用区域里按比例放下一个矩形，底部或右侧留出操作区 */
export function fitRect(aspect: number, reserve: { top?: number; bottom?: number; right?: number; left?: number }): DOMRect {
  const top = Math.max(reserve.top ?? 0, Math.max(28, innerHeight * 0.05));
  const left = reserve.left ?? 0;
  const room = innerWidth - (reserve.right ?? 0) - left;
  const maxH = innerHeight - top - (reserve.bottom ?? 0);
  const maxW = room * 0.84;
  const h = Math.min(maxH, maxW / aspect);
  const w = h * aspect;
  return new DOMRect(left + (room - w) / 2, top + (maxH - h) / 2, w, h);
}

export function place(el: HTMLElement, r: DOMRect) {
  el.style.left = `${r.x}px`;
  el.style.top = `${r.y}px`;
  el.style.width = `${r.width}px`;
  el.style.height = `${r.height}px`;
}
