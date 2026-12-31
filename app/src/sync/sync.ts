// 端末の学習記録とシークレット Gist の同期（起動時・学習後・ボタンで実行）
import { db } from '../db/db';
import { getAllEvents, getMeta, LAST_BACKUP_KEY, mergeEvents, onDataReset, onEventsAppended, setMeta } from '../db/repo';
import { isSyncFile, MAX_FILE_BYTES, parseSyncFile, planSync } from '../domain/sync';
import type { AppEvent } from '../domain/events';
import { GistClient, GistError, type FetchLike } from './gist';

export const TOKEN_KEY = 'githubToken';
export const GIST_ID_KEY = 'syncGistId';
export const SYNC_STATUS_KEY = 'syncStatus';

export interface SyncStatus {
  /** 最後に成功した同期で、端末の記録を読んだ時刻（これより後の記録は、まだ送っていないことがある） */
  lastSyncAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  /** 最後の同期で取り込んだ・書き込んだ件数 */
  pulled: number;
  pushed: boolean;
  total: number;
}

export const EMPTY_STATUS: SyncStatus = { lastSyncAt: null, lastError: null, lastErrorAt: null, pulled: 0, pushed: false, total: 0 };

export async function getToken(): Promise<string | null> {
  return (await db.secrets.get(TOKEN_KEY))?.value ?? null;
}

export async function setToken(token: string | null): Promise<void> {
  const next = token?.trim() || null;
  if (!next) cancelSync();
  await db.transaction('rw', db.secrets, db.meta, async () => {
    if (next) {
      if (next === (await getToken())) return;
      cancelSync();
      await db.secrets.put({ key: TOKEN_KEY, value: next });
    } else {
      await db.secrets.delete(TOKEN_KEY);
    }
    await db.meta.bulkDelete([GIST_ID_KEY, SYNC_STATUS_KEY]);
  });
}

let controller = new AbortController();
let running: Promise<SyncStatus | null> | null = null;
let queued: Promise<SyncStatus | null> | null = null;
let fetcher: FetchLike | undefined;
let timer: ReturnType<typeof setTimeout> | null = null;
let hidden = false;
let retryOnVisible = false;

function clearTimer(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function cancelSync(): void {
  clearTimer();
  retryOnVisible = false;
  controller.abort();
  controller = new AbortController();
  running = queued = null;
}

onDataReset(cancelSync);

/** テスト用: GitHub API の呼び出しを差し替える */
export function setSyncFetcher(f: FetchLike | undefined): void {
  fetcher = f;
}

/**
 * 同期する。トークンがなければ何もしない。同時に複数回は走らせない。
 * 同期の途中で呼ばれたら、終わってからもう 1 回だけ走らせる（途中の同期は、そのあとに増えた記録を含まないことがある）
 */
export function syncNow(): Promise<SyncStatus | null> {
  clearTimer();
  retryOnVisible = false;
  if (queued) return queued;
  if (!running) return start();
  const { signal } = controller;
  const again = () => {
    if (signal.aborted) return null;
    queued = null;
    return start();
  };
  queued = running.then(again, again);
  return queued;
}

function start(): Promise<SyncStatus | null> {
  const { signal } = controller;
  const failed = () => {
    if (hidden && !signal.aborted && !queued) retryOnVisible = true;
    return null;
  };
  const p = (async () => {
    const run = async () => {
      let seen: { token: string; prev: SyncStatus } | null = null;
      const initial = await db.transaction('r', db.secrets, db.meta, async () => {
        const token = await getToken();
        if (!token || signal.aborted) return null;
        seen = { token, prev: (await getMeta<SyncStatus>(SYNC_STATUS_KEY)) ?? EMPTY_STATUS };
        return { ...seen, gistId: await getMeta<string>(GIST_ID_KEY) };
      }).catch((error: unknown) => {
        if (!seen) throw error;
        return { ...seen, error }; // 同期先の ID だけを読めなかったときも、失敗を画面に出す
      });
      return initial && !signal.aborted ? runSync(initial, signal, failed) : null;
    };
    return navigator.locks ? navigator.locks.request('saa-dojo:sync', { signal }, run) : run();
  })().catch(failed).finally(() => {
    if (!signal.aborted) running = null;
  });
  running = p;
  return p;
}

async function runSync(
  { token, prev, gistId, error }: { token: string; prev: SyncStatus; gistId?: string; error?: unknown },
  signal: AbortSignal,
  failed: () => void,
): Promise<SyncStatus | null> {
  const client = new GistClient(token, fetcher, signal);
  const current = async () => (await getToken()) === token && !signal.aborted;
  // トークンの照合と保存の間に、別のタブからトークンが変わらないようにする。
  function save(status: SyncStatus, gistId?: string) {
    return db.transaction('rw', db.secrets, db.meta, async () => {
      if (!(await current())) return null;
      if (gistId) await setMeta(GIST_ID_KEY, gistId);
      await setMeta(SYNC_STATUS_KEY, status);
      if (status.lastErrorAt === null) await setMeta(LAST_BACKUP_KEY, status.lastSyncAt);
      return status;
    });
  }

  try {
    if (error) throw error;
    let gist = null;
    if (gistId) {
      try {
        gist = await client.get(gistId);
      } catch (e) {
        if (!(e instanceof GistError && e.status === 404)) throw e;
      }
    }
    if (!gist) {
      const found = await client.find();
      gist = found ? await client.get(found.id) : null;
    }

    const remote: AppEvent[] = [];
    const names: string[] = [];
    const unreadable: string[] = [];
    if (gist) {
      for (const [name, file] of Object.entries(gist.files)) {
        if (!file || !isSyncFile(name)) continue;
        names.push(name);
        const parsed = parseSyncFile(await client.content(file));
        for (const e of parsed.events) remote.push(e);
        for (const line of parsed.unreadable ?? []) unreadable.push(line);
      }
    }
    const pulled = await db.transaction('rw', db.secrets, db.events, async () => {
      if (!(await current())) return null;
      return mergeEvents(remote, 'sync');
    });
    if (pulled === null) return null;
    const readAt = Date.now();
    const local = await getAllEvents();
    const plan = planSync(local, remote, names, MAX_FILE_BYTES, unreadable);
    if (plan.upload) {
      if (!(await current())) return null;
      if (gist) {
        await client.update(gist.id, plan.files);
      } else {
        // 記録がまだなければ Gist は作らない（空のファイルは作れないため）
        const files = Object.fromEntries(Object.entries(plan.files).filter((x): x is [string, string] => x[1] !== null));
        if (Object.keys(files).length) gist = await client.create(files);
      }
    }
    const status: SyncStatus = { lastSyncAt: readAt, lastError: null, lastErrorAt: null, pulled, pushed: plan.upload, total: plan.total };
    return await save(status, gist?.id);
  } catch (e) {
    if (signal.aborted) return null;
    failed(); // 失敗を書き込む間に画面が戻っても、やり直しはこの同期のあとに回す。
    const status: SyncStatus = { ...prev, lastError: e instanceof Error ? e.message : String(e), lastErrorAt: Date.now() };
    return save(status);
  }
}

const AFTER_STUDY_DELAY_MS = 30_000;

/** 起動時と、学習記録が増えたあと（少し待ってまとめて）に同期する。止める関数を返す */
export function startAutoSync(): () => void {
  hidden = document.visibilityState === 'hidden';
  void syncNow();
  const off = onEventsAppended(() => {
    if (hidden) return void syncNow();
    clearTimer();
    timer = setTimeout(() => void syncNow(), AFTER_STUDY_DELAY_MS);
  });
  const onHide = () => {
    hidden = true;
    if (timer !== null) void syncNow();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') return onHide();
    hidden = false;
    if (retryOnVisible) void syncNow();
  };
  const onOnline = () => void syncNow();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onHide);
  window.addEventListener('online', onOnline);
  return () => {
    off();
    clearTimer();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onHide);
    window.removeEventListener('online', onOnline);
  };
}
