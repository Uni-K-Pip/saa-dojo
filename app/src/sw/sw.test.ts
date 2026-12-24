// @vitest-environment node
// Service Worker の本体を、ブラウザーの代わりの部品の上で読み込み、4 つの受け口（install・activate・message・fetch）を確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryCache } from './test-support';

const BASE = 'https://example.test/saa-dojo/';
const at = (path: string) => new URL(path, BASE).href;
const lessons = Array.from({ length: 12 }, (_, i) => `data/lessons/l${i}.json`);
const PACK = 'data/packs/lessons.abc.json';
const listed = ['index.html', 'assets/a.js', ...lessons];
const keyOf = (path: string) => (path.startsWith('assets/') ? at(path) : `${at(path)}?__WB_REVISION__=r1`);

class ExtendableEvent extends Event {
  waiting: Promise<unknown>[] = [];
  waitUntil(p: Promise<unknown>) { this.waiting.push(p); }
}
class MessageLikeEvent extends ExtendableEvent {
  constructor(public data: unknown) { super('message'); }
}
class FetchEvent extends ExtendableEvent {
  response: Promise<Response> | undefined;
  constructor(public request: Request) { super('fetch'); }
  respondWith(r: Promise<Response>) { this.response = Promise.resolve(r); }
}

let listeners: Map<string, ((event: Event) => void)[]>;
let stores: Map<string, ReturnType<typeof memoryCache>>;
let server: Map<string, string>;
let skipWaiting: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  listeners = new Map();
  stores = new Map();
  skipWaiting = vi.fn(async () => undefined);
  server = new Map(listed.map((p) => [at(p), `中身 ${p}`]));
  server.set(at(PACK), JSON.stringify(Object.fromEntries(lessons.map((p) => [p.slice('data/'.length), `中身 ${p}`]))));
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('__WB_DISABLE_DEV_LOGS', true);
  vi.stubGlobal('__WB_MANIFEST', [
    ...listed.map((url) => ({ url, revision: url.startsWith('assets/') ? null : 'r1' })), { url: PACK, revision: 'r1' },
  ]);
  vi.stubGlobal('location', new URL(at('sw.js')));
  vi.stubGlobal('registration', { scope: BASE });
  // Service Worker の中では、相対 URL は sw.js の場所から解かれる
  const NodeRequest = Request;
  vi.stubGlobal('Request', class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === 'string' ? at(input) : input, init);
    }
  });
  vi.stubGlobal('ExtendableEvent', ExtendableEvent);
  vi.stubGlobal('FetchEvent', FetchEvent);
  vi.stubGlobal('skipWaiting', skipWaiting);
  vi.stubGlobal('addEventListener', (type: string, listener: (event: Event) => void) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  });
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, memoryCache());
    return stores.get(name)!;
  };
  vi.stubGlobal('caches', {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: Request, { cacheName }: { cacheName: string }) => (await open(cacheName)).match(key),
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const body = server.get(input instanceof Request ? input.url : String(input));
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  });
  vi.resetModules();
  // 型は tsconfig.sw.json で見るので、画面側の型検査に巻き込まないよう、名前を変数で渡す
  const target = './sw.ts';
  await import(/* @vite-ignore */ target);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function fire<T extends ExtendableEvent>(event: T): Promise<T> {
  for (const listener of listeners.get(event.type) ?? []) listener(event);
  for (let i = 0; i < event.waiting.length; i++) await event.waiting[i];
  return event;
}
const cached = () => [...stores.values()].flatMap((c) => [...c.store.keys()]).sort();
const navigation = (path: string) => Object.defineProperty(new Request(at(path)), 'mode', { value: 'navigate' });

describe('Service Worker', () => {
  it('install: 一覧の全部を控えに入れ、まとめたファイルは控えに残さない', async () => {
    await fire(new ExtendableEvent('install'));
    expect(cached()).toEqual(listed.map(keyOf).sort());
    expect(skipWaiting).not.toHaveBeenCalled();
  });

  it('install: 1 個でも取れなければ失敗し、新しい版は使われない', async () => {
    server.delete(at('assets/a.js'));
    await expect(fire(new ExtendableEvent('install'))).rejects.toMatchObject({ name: 'bad-precaching-response' });
  });

  it('activate: 一覧にない前の版の控えを消す', async () => {
    await fire(new ExtendableEvent('install'));
    const old = at('data/lessons/old.json');
    await [...stores.values()][0]!.put(old, new Response('前の版'));
    expect(cached()).toContain(old);
    await fire(new ExtendableEvent('activate'));
    expect(cached()).toEqual(listed.map(keyOf).sort());
  });

  it('message: SKIP_WAITING のときだけ、新しい版に切り替える', async () => {
    await fire(new MessageLikeEvent({ type: 'ほかの知らせ' }));
    await fire(new MessageLikeEvent(null));
    expect(skipWaiting).not.toHaveBeenCalled();
    await fire(new MessageLikeEvent({ type: 'SKIP_WAITING' }));
    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('fetch: 通信が切れていても、控えの教材と画面を返す。一覧にない物には手を出さない', async () => {
    await fire(new ExtendableEvent('install'));
    vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
    const lesson = await fire(new FetchEvent(new Request(at(lessons[0]!))));
    expect(await (await lesson.response)?.text()).toBe(`中身 ${lessons[0]}`);
    const page = await fire(new FetchEvent(navigation('?from=home')));
    expect(await (await page.response)?.text()).toBe('中身 index.html');
    const other = await fire(new FetchEvent(new Request('https://api.github.com/gists')));
    expect(other.response).toBeUndefined();
  });
});
