// 同期で学習記録を失わないこと（読めない行の保存、送信中に増えた記録）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { appendEvent, getMeta, LAST_BACKUP_KEY } from '../db/repo';
import type { AppEvent } from '../domain/events';
import { SYNC_DESCRIPTION } from '../domain/sync';
import { answer } from '../test/fixtures';
import { resetDb } from '../test/render';
import { API, type FetchLike } from './gist';
import { setSyncFetcher, setToken, syncNow } from './sync';

/** Gist を 1 つだけ持つ偽の GitHub API。beforePatch で書き込みを止めておける */
function fakeGist(files: Record<string, string>) {
  const gist = { files, patches: 0, beforePatch: async () => {} };
  const fetcher: FetchLike = async (url, init = {}) => {
    const path = url.slice(API.length);
    if (init.method === 'PATCH') {
      gist.patches++;
      await gist.beforePatch();
      const body = JSON.parse(String(init.body)) as { files: Record<string, { content: string } | null> };
      for (const [name, file] of Object.entries(body.files)) {
        if (file) gist.files[name] = file.content;
        else delete gist.files[name];
      }
    }
    const view = {
      id: 'g1', description: SYNC_DESCRIPTION, public: false,
      files: Object.fromEntries(Object.entries(gist.files).map(([n, content]) => [n, { filename: n, content }])),
    };
    return new Response(JSON.stringify(path.startsWith('/gists?') ? [view] : view));
  };
  setSyncFetcher(fetcher);
  return gist;
}

const allLines = (files: Record<string, string>) => Object.values(files).flatMap((text) => text.split('\n')).filter(Boolean);

describe('同期で記録を失わない', () => {
  beforeEach(async () => {
    await resetDb();
    await db.secrets.clear();
    await setToken('ghp_test');
  });
  afterEach(() => {
    setSyncFetcher(undefined);
    vi.useRealTimers();
  });

  it('書き戻しても、同期先の読めない行を原文のまま残す', async () => {
    const remote = answer('saa-1.1-t-001', true);
    const cut = JSON.stringify(answer('saa-1.1-t-002', false)).slice(0, 60);
    const noId = '{ "type":"answer",  "questionId":"saa-1.1-t-003" }';
    const gist = fakeGist({ 'events-000.ndjson': `${JSON.stringify(remote)}\n${cut}\n`, 'events-001.ndjson': `${noId}\n` });
    const local = answer('saa-1.1-t-004', true);
    await db.events.add(local);

    expect(await syncNow()).toMatchObject({ lastError: null, pushed: true, pulled: 1 });
    const lines = allLines(gist.files);
    expect(lines).toHaveLength(4);
    expect(lines).toEqual(expect.arrayContaining([cut, noId, JSON.stringify(local), JSON.stringify(remote)]));

    // もう一度書き戻しても増えず、変化がなければ書かない
    await db.events.add(answer('saa-1.1-t-005', true));
    await syncNow();
    expect(allLines(gist.files).filter((l) => l === cut || l === noId)).toEqual([cut, noId]);
    expect(await syncNow()).toMatchObject({ pushed: false });
  });

  it('端末に項目の欠けた記録があっても、同期先にある同じ ID の正しい記録を上書きしない', async () => {
    const good = answer('saa-1.1-t-001', true);
    const { selected: _, ...cut } = good;
    const gist = fakeGist({ 'events-000.ndjson': `${JSON.stringify(good)}\n` });
    await db.events.bulkAdd([cut as AppEvent, answer('saa-1.1-t-002', true)]);
    expect(await syncNow()).toMatchObject({ lastError: null, pushed: true, total: 2 });
    expect(allLines(gist.files)).toContain(JSON.stringify(good));
    expect(allLines(gist.files)).toHaveLength(2);
  });

  it('送信中に増えた記録も、頼まれた同期で送る', async () => {
    const gist = fakeGist({ 'events-000.ndjson': '' });
    let release = () => {};
    const held = new Promise<void>((done) => { release = done; });
    gist.beforePatch = () => held;
    await db.events.add(answer('saa-1.1-t-001', true));
    const first = syncNow();
    await vi.waitFor(() => expect(gist.patches).toBe(1));

    const added = answer('saa-1.1-t-002', true);
    await db.events.add(added);
    const second = syncNow();
    const third = syncNow();
    release();
    await first;
    expect(await second).toMatchObject({ lastError: null, pushed: true, total: 2 });
    await third;
    expect(allLines(gist.files)).toContain(JSON.stringify(added));
    // 待っているあいだに何度頼まれても、やり直しは 1 回だけ
    expect(gist.patches).toBe(2);
  });

  it('最終同期の時刻は、送った記録を読んだ時点にする（送信中の記録まで済んだことにしない）', async () => {
    const gist = fakeGist({ 'events-000.ndjson': '' });
    let addedAt = 0;
    gist.beforePatch = async () => {
      await new Promise((done) => setTimeout(done, 20));
      addedAt = (await appendEvent({ type: 'lesson-read', lessonId: 'l-1' })).at;
      await new Promise((done) => setTimeout(done, 20));
    };
    await db.events.add(answer('saa-1.1-t-001', true));
    const status = await syncNow();
    expect(status!.lastSyncAt).toBeLessThan(addedAt);
    expect(await getMeta(LAST_BACKUP_KEY)).toBe(status!.lastSyncAt);
  });
});
