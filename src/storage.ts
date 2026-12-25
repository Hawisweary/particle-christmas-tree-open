import { DEFAULT_SETTINGS, type Settings } from './state.ts';
import type { Face } from './booth/face.ts';
import type { Look } from './booth/options.ts';

/** 可无损重编辑的原始底图与参数快照（只存在本机 IndexedDB，不传到网上） */
export interface SavedShot {
  img: ArrayBuffer;
  faces: Face[];
  t: number;
  mask?: { w: number; h: number; data: Uint8Array<ArrayBuffer> } | null;
}
export interface SavedEdit {
  look: Look;
  shots: SavedShot[];
}

/** 照片存 IndexedDB，文字和主题存 localStorage，都在当前浏览器里；输过暗号的设备，照片另外存一份到网上，见 album.ts。 */
export interface PhotoRecord {
  id: string;
  blob: Blob;
  createdAt: number;
  /** 照片里人像所在的区域，做成星球时用 */
  focus?: [number, number, number, number];
  /** 随网页一起送出的照片，不进本地存储，也不能删 */
  gift?: boolean;
  /** 录的视频；blob 是它的封面 */
  video?: Blob;
  /** 录视频时是否采集了麦克风人声（点开时优先出声并压低背景音乐） */
  hasMic?: boolean;
  /** 无损重编辑数据包（仅新拍或重新保存的照片携带） */
  edit?: SavedEdit;
}

const KEY = 'xmas-tree-settings';

export function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function saveSettings(s: Settings) {
  // 只存改过的项：以后更新默认祝福语，没改过的人能看到新的
  const diff = Object.fromEntries(Object.entries(s).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULT_SETTINGS[k as keyof Settings])));
  try {
    localStorage.setItem(KEY, JSON.stringify(diff));
  } catch {
    /* 无痕模式可能禁用，不影响使用 */
  }
}

let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise((ok, no) => {
    const r = indexedDB.open('xmas-tree', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction('photos', mode);
  const req = fn(tx.objectStore('photos'));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}

// 存成 ArrayBuffer：部分 iOS 版本从 IndexedDB 取 Blob 会失效
type Row = { id: string; data: ArrayBuffer; type?: string; createdAt: number; focus?: [number, number, number, number]; edit?: SavedEdit; video?: ArrayBuffer; videoType?: string; hasMic?: boolean };

export const photoStore = {
  async all(): Promise<PhotoRecord[]> {
    const rows = await run<Row[]>('readonly', (s) => s.getAll() as IDBRequest<Row[]>);
    return rows
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => ({ id: r.id, createdAt: r.createdAt, focus: r.focus, blob: new Blob([r.data], { type: r.type ?? 'image/png' }), edit: r.edit, video: r.video && new Blob([r.video], { type: r.videoType }), hasMic: r.hasMic }));
  },
  async put(p: PhotoRecord) {
    const data = await p.blob.arrayBuffer();
    const video = await p.video?.arrayBuffer();
    await run('readwrite', (s) => s.put({ id: p.id, data, type: p.blob.type || undefined, createdAt: p.createdAt, focus: p.focus, edit: p.edit, video, videoType: p.video?.type, hasMic: p.hasMic } satisfies Row));
  },
  remove: (id: string) => run('readwrite', (s) => s.delete(id)),
  clear: () => run('readwrite', (s) => s.clear()),
};
