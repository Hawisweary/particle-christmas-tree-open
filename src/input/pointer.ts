import { store, type Action } from '../state.ts';

/** 鼠标与触摸：拖动旋转，点星星、挂件、亮星会打开，双击树身散开，点夜空放烟花。 */
export function bindPointer(el: HTMLElement, emit: (a: Action) => void, hover: (x: number, y: number) => void) {
  let id = -1;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let t0 = 0;
  let dragging = false;

  el.addEventListener('pointerdown', (e) => {
    // 主指针重新按下时，丢掉上一次没收到抬起事件的残留
    if ((id !== -1 && !e.isPrimary) || e.button !== 0) return;
    id = e.pointerId;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    t0 = e.timeStamp;
    dragging = false;
    try {
      el.setPointerCapture(id);
    } catch {
      /* 指针已经释放 */
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && id === -1) hover(e.clientX / innerWidth, e.clientY / innerHeight);
    if (e.pointerId !== id) return;
    if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) > 6) dragging = true;
    if (dragging) emit({ type: 'rotate', dx: (e.clientX - lastX) / Math.min(innerWidth, 900), dy: (e.clientY - lastY) / Math.min(innerWidth, 900) });
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    if (e.type === 'pointercancel' || dragging || e.timeStamp - t0 > 600) return;
    emit({ type: 'tap', x: e.clientX / innerWidth, y: e.clientY / innerHeight, hand: false });
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement || e.target instanceof HTMLTextAreaElement) return;
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (dir) {
      emit({ type: 'rotate', dx: dir * 0.08 });
      if (!e.repeat) emit({ type: 'cycle', dir });
    } else if (e.key === ' ' && !e.repeat) {
      e.preventDefault();
      emit({ type: store.screen === 'galaxy' ? 'gather' : 'burst' });
    }
  });
}
