import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { appendEvent, getAllEvents, getMeta, LAST_BACKUP_KEY, mergeEvents, resetAllData, setMeta } from '../db/repo';
import { MAX_FILE_BYTES, SYNC_DESCRIPTION, parseSyncFile, planSync, toSyncFiles } from '../domain/sync';
import type { AppEvent } from '../domain/events';
import { answer } from '../test/fixtures';
import { resetDb } from '../test/render';
import { API, GistClient, type FetchLike } from './gist';
import { GIST_ID_KEY, SYNC_STATUS_KEY, getToken, setSyncFetcher, setToken, startAutoSync, syncNow, type SyncStatus } from './sync';

// 同じ保存先を開く別のタブ。
vi.resetModules();
const otherTab = await import('./sync');
const otherRepo = await import('../db/repo');
const { db: otherDb } = await import('../db/db');

describe('同期のデータ形式', () => {
  const evs = [answer('saa-1.1-t-001', true), answer('saa-1.1-t-002', false), answer('saa-1.1-t-003', true)];

  it('改行区切り JSON にして、上限を超えたらファイルを分ける', () => {
    const one = toSyncFiles(evs);
    expect(Object.keys(one)).toEqual(['events-000.ndjson']);
    expect(parseSyncFile(one['events-000.ndjson']!).events.map((e) => e.eventId)).toEqual(evs.map((e) => e.eventId));
    const lineBytes = new TextEncoder().encode(`${JSON.stringify(evs[0])}\n`).length;
    const split = toSyncFiles(evs, lineBytes * 2 + 5);
    expect(Object.keys(split)).toEqual(['events-000.ndjson', 'events-001.ndjson']);
    for (const text of Object.values(split)) expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(lineBytes * 2 + 5);
    expect(MAX_FILE_BYTES).toBe(1_000_000);
  });

  it('壊れた行は数えて捨てる', () => {
    expect(parseSyncFile(`${JSON.stringify(evs[0])}\n{broken\n{"a":1}\n`)).toMatchObject({ skipped: 2 });
  });

  it('マージはイベント ID の和集合', () => {
    const [a, b, c] = evs as [AppEvent, AppEvent, AppEvent];
    const p = planSync([a, b], [b, c], ['events-000.ndjson', 'events-001.ndjson']);
    expect(p.toLocal.map((e) => e.eventId)).toEqual([c.eventId]);
    expect(p.upload).toBe(true);
    expect(p.total).toBe(3);
    expect(p.files['events-001.ndjson']).toBeNull();
    expect(parseSyncFile(p.files['events-000.ndjson']!).events).toHaveLength(3);
    // 端末の記録がすべて Gist にあれば書き込まない
    expect(planSync([b], [b, c], ['events-000.ndjson'])).toMatchObject({ upload: false, files: {} });
  });
});

// 偽の GitHub API（Gist を1つだけ扱う）
function fakeGitHub(initial: { id: string; files: Record<string, string> } | null) {
  const state = { gist: initial, calls: [] as { method: string; url: string; auth: string | null }[] };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const view = () =>
    state.gist && {
      id: state.gist.id,
      description: SYNC_DESCRIPTION,
      public: false,
      files: Object.fromEntries(Object.entries(state.gist.files).map(([n, c]) => [n, { filename: n, content: c, truncated: false }])),
    };
  const fetcher: FetchLike = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const headers = (init.headers ?? {}) as Record<string, string>;
    state.calls.push({ method, url, auth: headers.Authorization ?? null });
    if (!url.startsWith(`${API}/`)) throw new Error(`unexpected host: ${url}`);
    const path = url.slice(API.length);
    if (method === 'GET' && path.startsWith('/gists?')) return json(state.gist ? [view()] : []);
    if (method === 'GET' && path.startsWith('/gists/')) return state.gist && path === `/gists/${state.gist.id}` ? json(view()) : json({}, 404);
    if (method === 'POST' && path === '/gists') {
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ description: SYNC_DESCRIPTION, public: false });
      state.gist = { id: 'g1', files: Object.fromEntries(Object.entries(body.files as Record<string, { content: string }>).map(([n, f]) => [n, f.content])) };
      return json(view(), 201);
    }
    if (method === 'PATCH' && state.gist) {
      const body = JSON.parse(String(init.body));
      for (const [n, f] of Object.entries(body.files as Record<string, { content: string } | null>)) {
        if (f === null) delete state.gist.files[n];
        else state.gist.files[n] = f.content;
      }
      return json(view());
    }
    return json({}, 400);
  };
  return { state, fetcher };
}

describe('Gist との同期', () => {
  beforeEach(async () => {
    await resetDb();
    await db.secrets.clear();
  });
  afterEach(() => setSyncFetcher(undefined));

  it('トークンがなければ何もしない', async () => {
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);
    expect(await syncNow()).toBeNull();
    expect(gh.state.calls).toHaveLength(0);
  });

  it('中止の確認用メソッドがなくても、通常の取得と省略されたファイルの取得ができ、中止後は送らない', async () => {
    const controller = new AbortController();
    Object.defineProperty(controller.signal, 'throwIfAborted', { value: undefined });
    const fetcher = vi.fn<FetchLike>(async () => new Response('[]'));
    const client = new GistClient('test', fetcher, controller.signal);
    const file = { filename: 'events-000.ndjson', truncated: true, raw_url: 'https://gist.githubusercontent.com/user/file' };
    expect(await client.find()).toBeNull();
    expect(await client.content(file)).toBe('[]');
    controller.abort();
    await expect(client.find()).rejects.toMatchObject({ name: 'AbortError' });
    await expect(client.content(file)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('Gist がなければシークレット Gist を作り、ある場合は両方向にマージする', async () => {
    const local = answer('saa-1.1-t-001', true);
    await db.events.add(local);
    await setToken('ghp_test');
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);

    const s1 = (await syncNow())!;
    expect(s1).toMatchObject({ lastError: null, pushed: true, total: 1 });
    expect(gh.state.gist?.files['events-000.ndjson']).toContain(local.eventId);
    expect(await getMeta(GIST_ID_KEY)).toBe('g1');
    // トークンは api.github.com にだけ送る
    expect(gh.state.calls.every((c) => c.url.startsWith('https://api.github.com/') && c.auth === 'Bearer ghp_test')).toBe(true);

    // 別の端末が記録を足した
    const other = { ...answer('saa-1.1-t-002', false), deviceId: 'dev-other' };
    gh.state.gist!.files['events-000.ndjson'] += `${JSON.stringify(other)}\n`;
    const mine = answer('saa-1.1-t-003', true);
    await db.events.add(mine);
    const s2 = (await syncNow())!;
    expect(s2).toMatchObject({ pulled: 1, pushed: true, total: 3 });
    expect(await db.events.count()).toBe(3);
    const remote = parseSyncFile(gh.state.gist!.files['events-000.ndjson']!).events.map((e) => e.eventId);
    expect(new Set(remote)).toEqual(new Set([local.eventId, other.eventId, mine.eventId]));

    // 変化がなければ書き込まない
    const s3 = (await syncNow())!;
    expect(s3).toMatchObject({ pulled: 0, pushed: false });
  });

  it('保存した Gist が消えていたら探し直し、エラーは状態に残す', async () => {
    await db.events.add(answer('saa-1.1-t-001', true));
    await setToken('ghp_test');
    await db.meta.put({ key: GIST_ID_KEY, value: 'deleted' });
    const gh = fakeGitHub({ id: 'g9', files: {} });
    setSyncFetcher(gh.fetcher);
    expect(await syncNow()).toMatchObject({ lastError: null, pushed: true });
    expect(await getMeta(GIST_ID_KEY)).toBe('g9');

    setSyncFetcher(async () => new Response('{}', { status: 401 }));
    const s = (await syncNow())!;
    expect(s.lastError).toContain('トークンが無効');
    expect(((await getMeta<SyncStatus>(SYNC_STATUS_KEY)) ?? null)?.lastSyncAt).toEqual(expect.any(Number));
  });

  it('同期先の ID だけを読めなかったときも、通信せずに失敗を状態に残し、次の同期でやり直す', async () => {
    await db.events.add(answer('saa-1.1-t-001', true));
    await setToken('ghp_test');
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);
    await syncNow();
    const calls = gh.state.calls.length;
    const get = db.meta.get.bind(db.meta);
    const spy = vi.spyOn(db.meta, 'get').mockImplementation((key) => {
      if (!Object.is(key, GIST_ID_KEY)) return get(key);
      spy.mockRestore();
      throw new Error('保存先を使えません');
    });
    expect(await syncNow()).toMatchObject({ lastError: '保存先を使えません', total: 1 });
    expect(gh.state.calls).toHaveLength(calls);
    expect(await getMeta(SYNC_STATUS_KEY)).toMatchObject({ lastError: '保存先を使えません' });
    expect(await syncNow()).toMatchObject({ lastError: null, total: 1 });
  });
});

// 中止を無視して返事が遅れて届く場合も試す。
function holdRequest(fetcher: FetchLike, match: (url: string, init: RequestInit) => boolean) {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const started = new Promise<RequestInit>((done) => {
    setSyncFetcher(async (url, init = {}) => {
      if (match(url, init)) {
        done(init);
        await held;
      }
      return fetcher(url, init);
    });
  });
  return { started, release };
}

async function syncMeta() {
  return db.meta.bulkGet([GIST_ID_KEY, SYNC_STATUS_KEY, LAST_BACKUP_KEY]);
}

describe('同じブラウザの同期', () => {
  beforeEach(async () => {
    await resetDb();
    await setToken('test');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSyncFetcher(undefined);
    otherTab.setSyncFetcher(undefined);
  });

  it('先のタブが結果を保存してから次のタブが取り直し、増えた記録を残す', async () => {
    const saved: number[] = [];
    let tail = Promise.resolve();
    const request = vi.fn((_name: string, _options: LockOptions, run: () => Promise<SyncStatus | null>) => {
      const result = tail.then(run);
      tail = result.then(async () => { saved.push((await getMeta<SyncStatus>(SYNC_STATUS_KEY))!.total); });
      return result;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    const gh = fakeGitHub({ id: 'g1', files: {} });
    const wait = holdRequest(gh.fetcher, (_, init) => init.method === 'PATCH');
    otherTab.setSyncFetcher(gh.fetcher);
    await db.events.add(answer('saa-1.1-t-001', true));
    const first = syncNow();
    await wait.started;
    await db.events.add(answer('saa-1.1-t-002', false));
    const second = otherTab.syncNow();
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      expect(request.mock.calls[1]![0]).toBe(request.mock.calls[0]![0]);
      expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    } finally {
      wait.release();
      await Promise.all([first, second]);
    }
    await tail;
    expect(saved).toEqual([1, 2]);
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PATCH', 'GET', 'PATCH']);
    expect(parseSyncFile(gh.state.gist!.files['events-000.ndjson']!).events).toHaveLength(2);
  });

  it('順番待ちの途中でも同期をやめられ、通信も失敗の保存もしない', async () => {
    const request = vi.fn((_name: string, options: LockOptions) => new Promise((_, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    }));
    vi.stubGlobal('navigator', { locks: { request } });
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);
    const waiting = syncNow();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await setToken(null);
    expect(request.mock.calls[0]![1].signal?.aborted).toBe(true);
    expect(await waiting).toBeNull();
    expect(gh.state.calls).toHaveLength(0);
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });

  it('順番待ちの間に別のタブでトークンが替わったら、自分の番で新しいトークンを読む', async () => {
    let allow = () => {};
    const turn = new Promise<void>((resolve) => { allow = resolve; });
    const request = vi.fn((_name: string, _options: LockOptions, run: () => Promise<SyncStatus | null>) => turn.then(run));
    vi.stubGlobal('navigator', { locks: { request } });
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);
    const readToken = vi.spyOn(db.secrets, 'get');
    const waiting = syncNow();
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
      expect(readToken).not.toHaveBeenCalled();
      await otherTab.setToken('new');
    } finally {
      allow();
      await waiting;
    }
    expect(await waiting).toMatchObject({ lastError: null, total: 0 });
    expect(gh.state.calls.map((c) => c.auth)).toEqual(['Bearer new']);
  });

  it('読み取り中に別のタブでトークンと同期先が替わっても、新しい同期先を読み書きしない', async () => {
    await setMeta(GIST_ID_KEY, 'old-gist');
    await otherDb.open();
    await db.events.add(answer('saa-1.1-t-001', true));
    const gh = fakeGitHub({ id: 'old-gist', files: {} });
    let switched: Promise<void> | undefined;
    const read = db.secrets.get.bind(db.secrets);
    vi.spyOn(db.secrets, 'get').mockImplementationOnce((key) => read(key).then((row) => {
      // トークンを読んだ直後に別のタブから変更を始める。
      switched = otherDb.transaction('rw', otherDb.secrets, otherDb.meta, async () => {
        await otherTab.setToken('new');
        await otherRepo.setMeta(GIST_ID_KEY, 'new-gist');
      });
      return row;
    }));
    setSyncFetcher(async (url, init) => {
      await switched;
      return gh.fetcher(url, init);
    });

    expect(await syncNow()).toBeNull();
    expect(gh.state.calls).toEqual([{ method: 'GET', url: `${API}/gists/old-gist`, auth: 'Bearer test' }]);
    expect(await getToken()).toBe('new');
    expect(await getMeta(GIST_ID_KEY)).toBe('new-gist');
  });
});

describe('同期の中止', () => {
  const local = answer('saa-1.1-t-001', true);
  const remote = answer('saa-1.1-t-002', false);
  beforeEach(async () => {
    await resetDb();
    await setToken('old');
    await db.events.add(local);
  });
  afterEach(() => setSyncFetcher(undefined));

  it.each(['一覧', '記録'])('%sの取得中にやめると、取り込みも作成・更新もせず、予約も取り消す', async (step) => {
    const gh = fakeGitHub(step === '一覧' ? null : { id: 'g1', files: toSyncFiles([remote]) });
    const wait = holdRequest(gh.fetcher, (url) => step === '一覧' || url.endsWith('/gists/g1'));
    const first = syncNow();
    const { signal } = await wait.started;
    const second = syncNow();
    await setToken(null);
    expect(signal?.aborted).toBe(true);
    wait.release();
    expect(await Promise.all([first, second])).toEqual([null, null]);
    expect(gh.state.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    expect(await getAllEvents()).toEqual([local]);
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });

  it('省略されたファイルの取得も中止し、リセット後に記録を戻さない', async () => {
    await setMeta(GIST_ID_KEY, 'g1');
    const raw = 'https://gist.githubusercontent.com/user/file';
    const files = { 'events-000.ndjson': { truncated: true, raw_url: raw } };
    const fetcher = vi.fn<FetchLike>(async (url) => new Response(JSON.stringify(url === raw ? remote : { id: 'g1', files })));
    const wait = holdRequest(fetcher, (url) => url === raw);
    const first = syncNow();
    const init = await wait.started;
    const second = syncNow();
    await resetAllData();
    expect(init.signal?.aborted).toBe(true);
    expect(init.headers).toBeUndefined();
    expect(init.credentials).toBe('omit');
    wait.release();
    expect(await Promise.all([first, second])).toEqual([null, null]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await getToken()).toBe('old');
    expect(await getAllEvents()).toEqual([]);
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });

  it('更新の返事が遅れても、やめた同期の状態を戻さず、書き出した時刻を変えない', async () => {
    const gh = fakeGitHub({ id: 'g1', files: {} });
    const wait = holdRequest(gh.fetcher, (_, init) => init.method === 'PATCH');
    await setMeta(LAST_BACKUP_KEY, 123);
    const first = syncNow();
    const { signal } = await wait.started;
    await setToken(null);
    expect(signal?.aborted).toBe(true);
    wait.release();
    expect(await first).toBeNull();
    expect(await syncMeta()).toEqual([undefined, undefined, { key: LAST_BACKUP_KEY, value: 123 }]);
  });

  it.each([200, 403])('作成の返事（%i）を待たずに別のトークンで同期し、新しい状態を守る', async (code) => {
    const old = fakeGitHub(null);
    const wait = holdRequest(async (url, init) => init?.method === 'POST' && code === 403
      ? new Response('{}', { status: code }) : old.fetcher(url, init), (_, init) => init.method === 'POST');
    const first = syncNow();
    const { signal } = await wait.started;
    const queued = syncNow();
    const gh = fakeGitHub({ id: 'new-gist', files: toSyncFiles([remote]) });
    setSyncFetcher(gh.fetcher);
    await setToken('new');
    expect(signal?.aborted).toBe(true);
    expect(await syncNow()).toMatchObject({ lastError: null, pulled: 1, total: 2 });
    expect(await getMeta(GIST_ID_KEY)).toBe('new-gist');
    const saved = await syncMeta();
    wait.release();
    expect(await Promise.all([first, queued])).toEqual([null, null]);
    expect(await syncMeta()).toEqual(saved);
    expect(gh.state.calls.map((c) => c.auth)).toEqual(Array(3).fill('Bearer new'));
  });

  it('別のタブでトークンが消えたら、取得した記録を取り込まず、更新もしない', async () => {
    const gh = fakeGitHub({ id: 'g1', files: toSyncFiles([remote]) });
    const wait = holdRequest(gh.fetcher, (url) => url.endsWith('/gists/g1'));
    const first = syncNow();
    await wait.started;
    await otherTab.setToken(null);
    wait.release();
    expect(await first).toBeNull();
    expect(await getAllEvents()).toEqual([local]);
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });

  it.each(['リセット', '停止後に同じトークンで再開'])('別のタブで%sしても、同じ同期先なら取得した記録を取り込む', async (action) => {
    const gh = fakeGitHub({ id: 'g1', files: toSyncFiles([remote]) });
    const wait = holdRequest(gh.fetcher, (url) => url.endsWith('/gists/g1'));
    const first = syncNow();
    const { signal } = await wait.started;
    const second = syncNow();
    if (action === 'リセット') await otherRepo.resetAllData();
    else {
      await otherTab.setToken(null);
      await otherTab.setToken('old');
    }
    expect(signal?.aborted).toBe(false);
    wait.release();
    const [fetched, next] = await Promise.all([first, second]);
    const reset = action === 'リセット';
    expect(fetched).toMatchObject({ pulled: 1, total: reset ? 1 : 2 });
    expect(next).toMatchObject({ pulled: 0, pushed: false });
    expect(gh.state.calls.map((c) => c.method)).toEqual(reset ? ['GET', 'GET', 'GET'] : ['GET', 'GET', 'PATCH', 'GET']);
    expect(await getAllEvents()).toEqual(reset ? [remote] : [local, remote]);
    expect(await getMeta(SYNC_STATUS_KEY)).toEqual(next);
  });

  it.each(['POST', 'PATCH'])('端末の記録を読む間に別のタブでトークンが替わったら %s しない', async (method) => {
    const gh = fakeGitHub(method === 'POST' ? null : { id: 'g1', files: {} });
    setSyncFetcher(gh.fetcher);
    const read = db.events.toArray.bind(db.events);
    vi.spyOn(db.events, 'toArray').mockImplementationOnce(() => read().then(async (events) => {
      await otherTab.setToken('new');
      return events;
    }));
    expect(await syncNow()).toBeNull();
    expect(gh.state.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });

  it.each([200, 401])('更新中に別のタブでトークンが替わったら、返事（%i）を書き戻さない', async (code) => {
    const gh = fakeGitHub({ id: 'g1', files: {} });
    const wait = holdRequest(async (url, init) => init?.method === 'PATCH'
      ? new Response('{}', { status: code }) : gh.fetcher(url, init), (_, init) => init.method === 'PATCH');
    const first = syncNow();
    await wait.started;
    await otherTab.setToken('new');
    wait.release();
    expect(await first).toBeNull();
    expect(await syncMeta()).toEqual([undefined, undefined, undefined]);
  });
});

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

const pagehide = () => window.dispatchEvent(new Event('pagehide'));
const waitForStatus = (status: Partial<SyncStatus>) =>
  vi.waitFor(async () => expect(await getMeta(SYNC_STATUS_KEY)).toMatchObject(status));

describe('自動同期', () => {
  let stop: () => void;
  beforeEach(async () => {
    await resetDb();
    await setToken('test');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setSyncFetcher(undefined);
  });

  async function startWithGist(events: AppEvent[] = []) {
    const gh = fakeGitHub({ id: 'g1', files: toSyncFiles(events) });
    setSyncFetcher(gh.fetcher);
    stop = startAutoSync();
    await waitForStatus({ total: events.length, pulled: events.length, lastError: null });
    gh.state.calls.length = 0;
    return gh;
  }

  it('保存中に隠したときも、追加が済み次第送る', async () => {
    const gh = await startWithGist();
    const adding = mergeEvents([answer('saa-1.1-t-001', true)]);
    visibility('hidden');
    pagehide();
    expect(await adding).toBe(1);
    await waitForStatus({ total: 1, pushed: true });
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
  });

  it('別のタブでのリセット後に画面を隠すと、消した学習分は送らず同期先の記録を取り込む', async () => {
    const gh = await startWithGist([answer('saa-1.1-t-001', true)]);
    await appendEvent({ type: 'lesson-read', lessonId: 'l1' });
    await otherRepo.resetAllData();
    pagehide();
    await waitForStatus({ pulled: 1, total: 1, pushed: false });
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
  });

  it.each(['トークンの取得', '前回の状態の取得', '失敗の保存'])('隠れている間に%sができなくても、戻ったとき一度だけやり直す', async (step) => {
    const gh = await startWithGist();
    await db.events.add(answer('saa-1.1-t-001', true));
    visibility('hidden');
    const error = new Error('保存先を使えません');
    if (step === 'トークンの取得') vi.spyOn(db.secrets, 'get').mockRejectedValueOnce(error);
    if (step === '前回の状態の取得') {
      const get = db.meta.get.bind(db.meta);
      const spy = vi.spyOn(db.meta, 'get').mockImplementation((key) => {
        if (!Object.is(key, SYNC_STATUS_KEY)) return get(key);
        spy.mockRestore();
        throw error;
      });
    }
    if (step === '失敗の保存') {
      setSyncFetcher(async () => new Response('{}', { status: 503 }));
      vi.spyOn(db.meta, 'put').mockRejectedValueOnce(error);
    }
    await expect(syncNow()).resolves.toBeNull();
    expect(gh.state.calls).toHaveLength(0);
    setSyncFetcher(gh.fetcher);
    visibility('visible');
    visibility('visible');
    await waitForStatus({ total: 1, lastError: null, pushed: true });
    await syncNow();
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'PATCH', 'GET']);
  });

  it.each(['hidden と pagehide', 'pagehide だけ'])('%sで待ちを切り上げ、成功したら戻っても再送しない', async (how) => {
    const gh = await startWithGist();
    await appendEvent({ type: 'lesson-read', lessonId: 'l1' });
    vi.advanceTimersByTime(1000);
    if (how !== 'pagehide だけ') visibility('hidden');
    pagehide();
    await waitForStatus({ total: 1, pushed: true, lastError: null });
    visibility('visible');
    vi.advanceTimersByTime(30_000);
    await syncNow(); // ここまでの予約が残っていれば、最後の取得以外にも通信が増える。
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'PATCH', 'GET']);
  });

  it.each(['保存中', '保存後'])('隠れている間に失敗し、失敗の%sに戻ったら一度だけ送り直す', async (when) => {
    const gh = await startWithGist();
    let attempts = 0;
    setSyncFetcher(async (url, init) => {
      if (init?.method === 'PATCH' && ++attempts === 1) return new Response('{}', { status: 503 });
      return gh.fetcher(url, init);
    });
    await appendEvent({ type: 'lesson-read', lessonId: 'l1' });
    if (when === '保存中') {
      const put = db.meta.put.bind(db.meta);
      vi.spyOn(db.meta, 'put').mockImplementationOnce((row) => {
        visibility('visible');
        return put(row);
      });
    }
    visibility('hidden');
    if (when === '保存後') {
      await waitForStatus({ lastError: expect.any(String) });
      expect(attempts).toBe(1);
      visibility('visible');
      visibility('visible');
    }
    await waitForStatus({ lastError: null, total: 1, pushed: true });
    await syncNow();
    expect(attempts).toBe(2);
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PATCH', 'GET']);
  });

  it('同期の取り込みや重複は予約せず、ファイルで増えた分だけ30秒後に一度送る', async () => {
    const remote = answer('saa-1.1-t-001', true);
    const gh = await startWithGist([remote]);
    expect(await mergeEvents([remote])).toBe(0);
    visibility('hidden');
    pagehide();
    visibility('visible');
    vi.advanceTimersByTime(30_000);
    await syncNow();
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET']);
    const file = answer('saa-1.1-t-002', true);
    const readToken = vi.spyOn(db.secrets, 'get');
    expect(await mergeEvents([file])).toBe(1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(readToken).not.toHaveBeenCalled();
    expect(gh.state.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(readToken).toHaveBeenCalledOnce();
    await waitForStatus({ total: 2, pushed: true });
    expect(gh.state.gist?.files['events-000.ndjson']).toContain(file.eventId);
    expect(gh.state.calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PATCH']);
  });

  it.each([
    ['リセット', ['GET', 'GET']],
    ['トークン変更', ['GET', 'GET', 'PATCH']],
    ['自動同期の終了', ['GET', 'PATCH']],
  ] as const)('%sで学習後の予約を消す', async (action, manual) => {
    const gh = await startWithGist();
    await appendEvent({ type: 'lesson-read', lessonId: 'l1' });
    if (action === 'リセット') await resetAllData();
    if (action === 'トークン変更') await setToken('new');
    if (action === '自動同期の終了') stop();
    pagehide();
    vi.advanceTimersByTime(30_000);
    await syncNow();
    // 手動の1回分だけ。リセットとトークン変更では同期先を探し直す。
    expect(gh.state.calls.map((c) => c.method)).toEqual(manual);
  });

  it('端末 A を閉じ、B と交互に学習しても、両方の端末と同期先に同じ記録が1件ずつ残る', async () => {
    const gh = fakeGitHub(null);
    setSyncFetcher(gh.fetcher);
    stop = startAutoSync();
    await waitForStatus({ total: 0 });
    const a1 = await appendEvent({ type: 'lesson-read', lessonId: 'l1' });
    pagehide();
    await waitForStatus({ total: 1, pushed: true });
    stop();
    // 同じデータベースに各端末の記録を入れ替え、同期先だけを共有する。
    await resetAllData();
    const b = await appendEvent({ type: 'lesson-read', lessonId: 'l2' });
    expect(await syncNow()).toMatchObject({ pulled: 1, total: 2 });
    const savedB = await getAllEvents();
    await resetAllData();
    await setMeta('deviceId', a1.deviceId);
    await db.events.add(a1);
    const a2 = await appendEvent({ type: 'lesson-read', lessonId: 'l3' });
    expect(await syncNow()).toMatchObject({ pulled: 1, total: 3 });
    const savedA = await getAllEvents();
    await resetAllData();
    await db.events.bulkAdd(savedB);
    expect(await syncNow()).toMatchObject({ pulled: 1, pushed: false });
    const remote = parseSyncFile(gh.state.gist!.files['events-000.ndjson']!).events;
    for (const records of [savedA, await getAllEvents(), remote]) {
      expect(records.map((e) => e.eventId).sort()).toEqual([a1.eventId, b.eventId, a2.eventId].sort());
    }
  });
});
