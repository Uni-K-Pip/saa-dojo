// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAhead } from './fetch-ahead';
import { memoryCache } from './test-support';

const BASE = 'https://example.test/saa-dojo/sw.js';
const at = (path: string) => new URL(path, BASE).href;

const lessons = Array.from({ length: 12 }, (_, i) => `data/lessons/l${i}.json`);
const others = ['index.html', 'assets/a.js', 'data/index.json'];
const PACK = 'data/packs/lessons.abc.json';
const bodyOf = (path: string) => JSON.stringify({ path, 文: '教材' });
const revisionOf = (path: string) => (path.startsWith('assets/') ? null : 'r1');
const manifest = [...others, ...lessons].map((url) => ({ url, revision: revisionOf(url) }));
const files = new Map(manifest.map(({ url, revision }) =>
  [at(url), revision ? `${at(url)}?__WB_REVISION__=${revision}` : at(url)]));

let server: Map<string, () => Response>;
let requested: string[];
let modes: Map<string, RequestCache | undefined>;
let active: number;
let peak: number;

beforeEach(() => {
  server = new Map([...others, ...lessons].map((p) => [at(p), () => new Response(bodyOf(p))]));
  server.set(at(PACK), () => new Response(JSON.stringify(Object.fromEntries(lessons.map((p) => [p.slice('data/'.length), bodyOf(p)])))));
  requested = [];
  modes = new Map();
  active = 0;
  peak = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requested.push(url);
    modes.set(url, input instanceof Request ? input.cache : init?.cache);
    peak = Math.max(peak, ++active);
    await new Promise((done) => setTimeout(done, 1));
    active--;
    return server.get(url)?.() ?? new Response('', { status: 404 });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const run = (cache: ReturnType<typeof memoryCache>, over: Partial<Parameters<typeof fetchAhead>[0]> = {}) =>
  fetchAhead({ files, packs: [PACK], base: BASE, cache: cache as unknown as Cache, ...over });

describe('fetchAhead', () => {
  it('まとめたファイルを 1 回だけ取り、控えには 1 件ずつ、元と同じ中身で入れる', async () => {
    const cache = memoryCache();
    expect(await run(cache)).toBe(true);
    expect(requested.sort()).toEqual([...others.map(at), at(PACK)].sort());
    expect([...cache.store.keys()].sort()).toEqual([...files.values()].sort());
    for (const p of lessons) {
      const hit = cache.store.get(files.get(at(p))!)!;
      expect(await hit.clone().text()).toBe(bodyOf(p));
      expect(hit.headers.get('content-type')).toBe('application/json');
    }
    expect(modes.get(at('index.html'))).toBe('reload');
    expect(modes.get(at('assets/a.js'))).toBe('default');
  });

  it('まとめたファイルは、ほかを取り始めたあとに取る', async () => {
    expect(await run(memoryCache())).toBe(true);
    expect(requested.at(-1)).toBe(at(PACK));
  });

  it('入れ子のフォルダーの教材は、親のまとめたファイルに頼らずに取る', async () => {
    const nested = 'data/lessons/sub/n.json';
    server.set(at(nested), () => new Response(bodyOf(nested)));
    const cache = memoryCache();
    expect(await run(cache, { files: new Map([...files, [at(nested), at(nested)]]) })).toBe(true);
    expect(requested).toContain(at(nested));
    expect(await cache.store.get(at(nested))!.clone().text()).toBe(bodyOf(nested));
  });

  it('転送された返事は控えに入れず、false を返す', async () => {
    const target = at('data/index.json');
    server.set(target, () => Object.defineProperty(new Response('{}'), 'redirected', { value: true }));
    const cache = memoryCache();
    expect(await run(cache)).toBe(false);
    expect(cache.store.has(files.get(target)!)).toBe(false);
  });

  it('足りない教材が少しなら、まとめたファイルを使わずに足りない分だけを取る', async () => {
    const cache = memoryCache();
    await run(cache);
    cache.store.delete(files.get(at(lessons[3]!))!);
    requested = [];
    expect(await run(cache)).toBe(true);
    expect(requested).toEqual([at(lessons[3]!)]);
    requested = [];
    expect(await run(cache)).toBe(true);
    expect(requested).toEqual([]);
  });

  it('同時に取る数に上限があり、並べて取る', async () => {
    expect(await run(memoryCache(), { packs: [] })).toBe(true);
    expect(peak).toBe(8);
  });

  it.each([
    ['404', () => new Response('', { status: 404 })],
    ['500', () => new Response('', { status: 500 })],
    ['通信の失敗', () => { throw new TypeError('Failed to fetch'); }],
    ['壊れた中身', () => new Response('{"lessons/l0')],
    ['中身の不足', () => new Response('{}')],
  ])('まとめたファイルが取れない（%s）ときは、例外を投げずに false を返す', async (_name, response) => {
    server.set(at(PACK), response);
    expect(await run(memoryCache())).toBe(false);
  });

  it.each([['無い', undefined], ['null', null], ['オブジェクト', { id: 'l11' }]])(
    'まとめたファイルの 1 件が文字列でない（%s）ときは、どの教材も控えに入れない', async (_name, value) => {
      const texts = Object.fromEntries(lessons.map((p) => [p.slice('data/'.length), bodyOf(p) as unknown]));
      texts[lessons.at(-1)!.slice('data/'.length)] = value;
      server.set(at(PACK), () => new Response(JSON.stringify(texts)));
      const cache = memoryCache();
      expect(await run(cache)).toBe(false);
      expect([...cache.store.keys()].sort()).toEqual(others.map((p) => files.get(at(p))!).sort());
    });

  it('1 個失敗したら、残りを取りに行かない', async () => {
    vi.stubGlobal('fetch', async (url: string) => { requested.push(url); throw new TypeError('offline'); });
    expect(await run(memoryCache(), { packs: [] })).toBe(false);
    expect(requested.length).toBeLessThanOrEqual(8);
  });
});

// Workbox の約束（控えの名前と鍵、控えにある物は取り直さないこと、足りなければ失敗すること）に頼っている。
// Workbox を上げたときに約束が変わったら、ここが失敗する（確かめた版: 7.4.1）
describe('Workbox の取り込みと合わせた動き', () => {
  async function install(cache: ReturnType<typeof memoryCache>) {
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('__WB_DISABLE_DEV_LOGS', true);
    vi.stubGlobal('location', new URL(BASE));
    vi.stubGlobal('registration', { scope: at('./') });
    vi.stubGlobal('caches', { open: async () => cache, match: cache.match });
    class ExtendableEvent extends Event { waitUntil() { /* テストでは待たせる相手がいない */ } }
    vi.stubGlobal('ExtendableEvent', ExtendableEvent);
    vi.stubGlobal('FetchEvent', class extends ExtendableEvent {});
    const { PrecacheController } = await import('workbox-precaching');
    const controller = new PrecacheController();
    controller.addToCacheList(manifest);
    // 控えの鍵の形が、このファイルで決め打ちした形と同じか
    expect(controller.getURLsToCacheKeys()).toEqual(files);
    const complete = await fetchAhead({
      files: controller.getURLsToCacheKeys(), packs: [PACK], base: BASE, cache: cache as unknown as Cache,
    });
    const before = requested.length;
    const result = controller.install(new ExtendableEvent('install') as Parameters<typeof controller.install>[0]);
    return { complete, result, again: () => requested.slice(before) };
  }

  it('先に全部そろえば、Workbox は 1 個も取り直さない', async () => {
    const { complete, result, again } = await install(memoryCache());
    expect(complete).toBe(true);
    expect((await result).updatedURLs).toEqual([]);
    expect(again()).toEqual([]);
  });

  it('まとめたファイルだけが取れなければ、Workbox が 1 件ずつ取ってそろえる', async () => {
    server.delete(at(PACK));
    const cache = memoryCache();
    const { complete, result } = await install(cache);
    expect(complete).toBe(false);
    await result;
    expect([...cache.store.keys()].sort()).toEqual([...files.values()].sort());
  });

  it('1 個でも取れないままなら、install が失敗する（前の版が残る）', async () => {
    server.delete(at('data/index.json'));
    const { complete, result } = await install(memoryCache());
    expect(complete).toBe(false);
    await expect(result).rejects.toMatchObject({ name: 'bad-precaching-response' });
  });
});
