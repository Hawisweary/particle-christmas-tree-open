import { tokenOf } from './code.ts';
import type { PhotoRecord } from './storage.ts';

/**
 * 两个人的树：照片除了存在本机，也传一份到网上（functions/api/photos），输过同一个暗号的设备都能看到。
 * 每次同步都是对一遍清单：别处删了的摘掉，这里新拍的传上去，网上多出来的取下来。断在哪一步都不要紧，下次接着来。
 * 只有看到明确的删除记号才会摘掉本机的照片；网上暂时查不到，绝不当成删了。
 */
export interface AlbumDeps {
  /** 这台设备上挂着的照片，不含随网页送出的 */
  photos: () => PhotoRecord[];
  /** 还能不能再挂一张 */
  room: () => boolean;
  /** 挂上从网上取来的照片 */
  add: (p: PhotoRecord) => Promise<void>;
  /** 别的设备删了，这里也摘掉 */
  drop: (id: string) => void;
  /** 传之前压小一点 */
  shrink: (blob: Blob) => Promise<Blob>;
  /** 状态变了，面板要重画 */
  changed: () => void;
  /** 同步完，从网上新挂了几张 */
  arrived: (n: number) => void;
}
interface Saved {
  token: string;
  /** 已经在网上的照片编号 */
  up: string[];
  /** 在这台设备上删掉的：0 是还没告诉网上，1 是告诉过了。删过的不会再取下来 */
  gone: Record<string, 0 | 1>;
}
export type JoinResult = 'ok' | 'wrong' | 'slow' | 'off' | 'net';

const KEY = 'xmas-album';
const API = 'api/photos';
/** 手机流量下传一段视频要好一会儿，久一点再算断 */
const SLOW_MS = 180_000;
const QUICK_MS = 20_000;

class Denied extends Error {}
class Full extends Error {}

export class Album {
  /** 面板里显示的一句话 */
  status = '';
  private d: AlbumDeps;
  private base: string;
  private saved: Saved | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private store: Storage | null;

  constructor(d: AlbumDeps, base: string, storage: Storage | null) {
    this.d = d;
    this.base = base;
    this.store = storage;
    try {
      const s = JSON.parse(storage?.getItem(KEY) ?? 'null') as Saved | null;
      if (s?.token) this.saved = { token: s.token, up: s.up ?? [], gone: s.gone ?? {} };
    } catch {
      /* 存的东西坏了，当没开过 */
    }
  }
  get on() {
    return this.saved !== null;
  }
  /** 这台设备上有几张还没传上去 */
  get waiting() {
    const up = new Set(this.saved?.up);
    return this.d.photos().filter((p) => !up.has(p.id)).length;
  }

  private keep() {
    try {
      if (this.saved) this.store?.setItem(KEY, JSON.stringify(this.saved));
      else this.store?.removeItem(KEY);
    } catch {
      /* 无痕模式可能禁用，只在这次有效 */
    }
  }
  private say(text: string) {
    this.status = text;
    this.d.changed();
  }

  private async call(path: string, init: RequestInit & { ms?: number } = {}, token = this.saved?.token): Promise<Response> {
    const { ms = QUICK_MS, headers, ...rest } = init;
    return fetch(`${this.base}${API}${path}`, { ...rest, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(headers as Record<string, string>) }, signal: AbortSignal.timeout?.(ms) });
  }
  private async ask(path: string, init?: RequestInit & { ms?: number }): Promise<Response> {
    const r = await this.call(path, init);
    if (r.status === 401) throw new Denied();
    return r;
  }

  /** 网站上开没开这个功能：没带暗号去问，开着会回 401 */
  async available(): Promise<boolean> {
    try {
      return this.on || (await this.call('', {}, '')).status === 401;
    } catch {
      return false;
    }
  }

  async join(code: string): Promise<JoinResult> {
    const token = await tokenOf(code);
    try {
      const r = await this.call('', {}, token);
      if (r.status === 401) return 'wrong';
      if (r.status === 429) return 'slow';
      if (!r.ok || !r.headers.get('content-type')?.includes('json')) return 'off';
    } catch {
      return 'net';
    }
    this.saved = { token, up: [], gone: {} };
    this.keep();
    void this.sync();
    return 'ok';
  }
  /** 这台设备不再同步。本机的照片留着，网上的也不动 */
  leave() {
    this.saved = null;
    this.keep();
    this.say('已停止同步。之前传上去的还在网上，重新输入暗号就能接着用');
  }

  /** 在这台设备上删了照片。没传过的不用告诉网上 */
  removed(ids: string[]) {
    const s = this.saved;
    if (!s) return;
    const up = new Set(s.up);
    for (const id of ids) if (up.has(id)) s.gone[id] = 0;
    this.keep();
    void this.sync();
  }

  /** 对一遍清单；正在对就等这一遍完了再来一遍 */
  sync(): Promise<void> {
    if (!this.on) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again && this.on);
      this.running = null;
    })();
    return this.running;
  }

  private async pass() {
    const s = this.saved!;
    // 中途退出或换了暗号，手上这一遍就不算数了
    const live = () => this.saved === s;
    let got = 0;
    try {
      this.say('正在同步…');
      const r = await this.ask('');
      if (r.status === 507) throw new Full();
      if (!r.ok) throw new Error(`清单 ${r.status}`);
      const list = (await r.json()) as { photos: { id: string; focus?: PhotoRecord['focus']; video?: boolean }[]; gone: string[] };
      if (!live()) return;

      // 别处删了的
      const mine = new Set(this.d.photos().map((p) => p.id));
      for (const id of list.gone) {
        if (mine.has(id)) this.d.drop(id);
        s.gone[id] = 1;
      }
      // 这里删了、还没告诉网上的
      for (const [id, told] of Object.entries(s.gone)) {
        if (told) continue;
        const del = await this.ask(`/${id}`, { method: 'DELETE' });
        if (del.status === 507) throw new Full();
        if (!del.ok) throw new Error(`删除 ${del.status}`);
        s.gone[id] = 1;
        this.keep();
      }
      this.keep();

      // 这里新拍的
      const online = new Set(list.photos.map((p) => p.id));
      let refused = 0;
      const send = this.d.photos().filter((p) => !s.up.includes(p.id));
      for (const [i, p] of send.entries()) {
        if (!live()) return;
        if (!online.has(p.id)) {
          this.say(`正在存到网上 ${i + 1} / ${send.length}`);
          const ok = await this.upload(p);
          if (ok === 'no') {
            refused++;
            continue;
          }
        }
        if (!live()) return;
        s.up.push(p.id);
        // 传的时候在这里删掉了
        if (!this.d.photos().some((x) => x.id === p.id)) {
          s.gone[p.id] = 0;
          this.again = true;
        }
        this.keep();
      }

      // 网上多出来的
      const have = new Set(this.d.photos().map((p) => p.id));
      const fresh = list.photos.filter((p) => !have.has(p.id) && !(p.id in s.gone)).sort((a, b) => a.id.localeCompare(b.id));
      let left = 0;
      for (const [i, p] of fresh.entries()) {
        if (!live()) return;
        if (!this.d.room()) {
          left = fresh.length - i;
          break;
        }
        this.say(`正在取照片 ${i + 1} / ${fresh.length}`);
        const rec = await this.download(p.id, p.focus, !!p.video);
        // 取的时候刚好被删了，或者已经退出
        if (!rec || !live() || p.id in s.gone) continue;
        await this.d.add(rec);
        if (!s.up.includes(p.id)) s.up.push(p.id);
        this.keep();
        got++;
      }
      if (left) this.say(`网上还有 ${left} 张，树上挂满了。摘掉几张才能看到`);
      else if (refused) this.say(`有 ${refused} 张没存到网上，只在这台设备里`);
      else this.say('已同步');
    } catch (e) {
      if (!live()) return;
      if (e instanceof Denied) {
        // 暗号换过了：本机照片不动，重新输一次
        this.leave();
        this.say('暗号换过了，请重新输入');
      } else {
        console.warn('同步照片没成功', e);
        const n = this.waiting;
        if (e instanceof Full) this.say('网上今天的存取次数或空间用完了，会再试；照片都还在这台设备里');
        else this.say(n ? `网络不太好，还有 ${n} 张没存到网上，会再试` : '网络不太好，过一会儿再同步');
      }
    } finally {
      if (got) this.d.arrived(got);
    }
  }

  /** no：这张网上不收（太大、格式不对），别再试；网络断了会抛错 */
  private async upload(p: PhotoRecord): Promise<'ok' | 'no'> {
    const put = async (path: string, blob: Blob, headers: Record<string, string> = {}) => {
      const r = await this.ask(path, { method: 'PUT', body: blob, ms: SLOW_MS, headers: { 'content-type': blob.type.split(';')[0]!, ...headers } });
      // 410：已经在别处删了，下一遍会摘掉
      if (r.ok || r.status === 410) return true;
      if (r.status === 413 || r.status === 415 || r.status === 400) return false;
      if (r.status === 507) throw new Full();
      throw new Error(`上传 ${r.status}`);
    };
    if (p.video && !(await put(`/${p.id}/video`, p.video))) return 'no';
    const head: Record<string, string> = {};
    if (p.focus) head['x-focus'] = JSON.stringify(p.focus);
    if (p.video) head['x-video'] = '1';
    return (await put(`/${p.id}`, await this.d.shrink(p.blob), head)) ? 'ok' : 'no';
  }

  private async download(id: string, focus: PhotoRecord['focus'], video: boolean): Promise<PhotoRecord | null> {
    const get = async (path: string) => {
      const r = await this.ask(path, { ms: SLOW_MS });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`下载 ${r.status}`);
      return r.blob();
    };
    const blob = await get(`/${id}`);
    const clip = video ? await get(`/${id}/video`) : undefined;
    if (!blob || clip === null) return null;
    return { id, blob, focus, video: clip, createdAt: Number(id.slice(0, 13)) };
  }
}
