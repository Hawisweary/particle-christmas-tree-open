import { store, type Settings } from '../state.ts';
import { MAX_PHOTOS } from '../scene/photos.ts';
import type { JoinResult } from '../album.ts';
import { $ } from './dom.ts';

export interface PanelPhoto {
  id: string;
  blob: Blob;
  /** 录的视频；blob 是封面 */
  video?: Blob;
  gift?: boolean;
  hasEdit?: boolean;
}

interface Handlers {
  remove: (id: string) => void;
  clear: () => void;
  save: (p: PanelPhoto) => void;
  edit: (id: string) => void;
}
/** 两个人共用的树，见 album.ts */
export interface PanelAlbum {
  readonly on: boolean;
  readonly status: string;
  available: () => Promise<boolean>;
  join: (code: string) => Promise<JoinResult>;
  leave: () => void;
}
const JOIN_FAILED: Record<Exclude<JoinResult, 'ok'>, string> = {
  wrong: '暗号不对，再试一次',
  slow: '试太多次了，过十分钟再来',
  off: '网上存照片的功能还没开好',
  net: '连不上网，过一会儿再试',
};

/** 设置面板：标题、祝福语、署名，日期开关，照片管理 */
export class Panel {
  private el = $('panel');
  private list = $('panel-photos');
  private clearBtn = $<HTMLButtonElement>('panel-clear');
  private urls: string[] = [];
  private armed = 0;
  private photos: () => PanelPhoto[];
  private h: Handlers;
  private album: PanelAlbum;
  private canShare = false;
  private joinError = '';

  constructor(photos: () => PanelPhoto[], h: Handlers, album: PanelAlbum) {
    this.photos = photos;
    this.h = h;
    this.album = album;
    const code = $<HTMLInputElement>('album-code');
    const join = $<HTMLButtonElement>('album-join');
    $('album-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!code.value.trim() || join.disabled) return;
      join.disabled = true;
      const r = await album.join(code.value);
      join.disabled = false;
      this.joinError = r === 'ok' ? '' : JOIN_FAILED[r];
      if (r === 'ok') {
        code.value = '';
        code.blur();
      }
      this.renderAlbum();
    });
    const leave = $('album-leave');
    // 误点了要重新输暗号，所以点两次
    let sure = 0;
    leave.addEventListener('click', () => {
      const again = sure !== 0;
      clearTimeout(sure);
      const calm = () => {
        sure = 0;
        leave.textContent = '停止同步';
      };
      if (again) {
        calm();
        return album.leave();
      }
      leave.textContent = '确定停止？';
      sure = window.setTimeout(calm, 3000);
    });
    for (const key of ['title', 'message', 'signature'] as const) {
      const input = $<HTMLInputElement | HTMLTextAreaElement>(`f-${key}`);
      input.addEventListener('input', () => store.patch({ [key]: input.value } as Partial<Settings>));
    }
    const lines = $<HTMLTextAreaElement>('f-meteors');
    lines.addEventListener('input', () => store.patch({ meteors: lines.value.split('\n').map((l) => l.trim().slice(0, 24)).filter(Boolean) }));
    const date = $<HTMLInputElement>('f-date');
    date.addEventListener('change', () => store.patch({ showDate: date.checked }));
    $('panel-close').addEventListener('click', () => this.close());
    this.clearBtn.addEventListener('click', () => {
      if (!this.armed) {
        this.clearBtn.textContent = album.on ? '再点一次，两个人的都删' : '再点一次，全部删除';
        this.armed = window.setTimeout(() => this.disarm(), 3000);
        return;
      }
      this.disarm();
      h.clear();
    });
  }
  get isOpen() {
    return !this.el.hidden;
  }
  open() {
    const s = store.settings;
    $<HTMLInputElement>('f-title').value = s.title;
    $<HTMLTextAreaElement>('f-message').value = s.message;
    $<HTMLInputElement>('f-signature').value = s.signature;
    $<HTMLTextAreaElement>('f-meteors').value = s.meteors.join('\n');
    $<HTMLInputElement>('f-date').checked = s.showDate;
    this.el.hidden = false;
    this.joinError = '';
    this.render();
    this.renderAlbum();
    void this.album.available().then((ok) => {
      this.canShare = ok;
      this.renderAlbum();
    });
    $('panel-close').focus({ preventScroll: true });
  }
  close() {
    this.el.hidden = true;
    this.disarm();
  }
  private disarm() {
    clearTimeout(this.armed);
    this.armed = 0;
    this.clearBtn.textContent = '全部清空';
  }
  renderAlbum() {
    if (!this.isOpen) return;
    const { on, status } = this.album;
    const shown = on || this.canShare;
    $('album').hidden = !shown;
    $('album-form').hidden = on;
    $('album-leave').hidden = !on;
    $('album-status').textContent = on ? status : this.joinError || status || '输入你们的暗号，照片会存到网上，两个人的树上都能看到。每台设备只用输一次。';
    $('panel-note').textContent = on
      ? '照片存在这台设备和网上，输过暗号的设备都能看到；上面的文字只保存在这台设备里。'
      : '文字和照片只保存在这台设备的浏览器里。';
  }
  render() {
    if (!this.isOpen) return;
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    const items = this.photos();
    $('panel-count').textContent = `${items.length} / ${MAX_PHOTOS}`;
    this.clearBtn.hidden = items.every((p) => p.gift);
    $('panel-empty').hidden = items.length > 0;
    this.list.replaceChildren(
      ...items.map((p, i) => {
        const li = document.createElement('li');
        const img = document.createElement('img');
        const url = URL.createObjectURL(p.blob);
        this.urls.push(url);
        img.src = url;
        img.alt = `第 ${i + 1} 张${p.video ? '，视频' : '照片'}`;
        const save = document.createElement('button');
        save.type = 'button';
        save.textContent = '保存';
        save.addEventListener('click', () => this.h.save(p));
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '删除';
        // 删了找不回来，要点两次
        let sure = 0;
        del.addEventListener('click', () => {
          if (sure) {
            clearTimeout(sure);
            return this.h.remove(p.id);
          }
          del.textContent = this.album.on ? '两边都删？' : '确定删？';
          del.classList.add('sure');
          sure = window.setTimeout(() => {
            sure = 0;
            del.textContent = '删除';
            del.classList.remove('sure');
          }, 3000);
        });
        const row = document.createElement('div');
        const extra: HTMLButtonElement[] = [];
        if (p.hasEdit) {
          const ed = document.createElement('button');
          ed.type = 'button';
          ed.textContent = '编辑';
          ed.addEventListener('click', () => {
            this.close();
            this.h.edit(p.id);
          });
          extra.push(ed);
        }
        row.append(...extra, save, ...(p.gift ? [] : [del]));
        if (p.video) li.classList.add('video');
        li.append(img, row);
        return li;
      }),
    );
  }
}
