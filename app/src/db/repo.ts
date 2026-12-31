// イベントログ・メタ情報・進行中のセッションの読み書き
import { db } from './db';
import { isEventLike, sortEvents, uuid, type AppEvent, type NewEvent } from '../domain/events';
import type { SessionRecord } from '../domain/session';

/** 最後に書き出し・同期した時刻（meta のキー） */
export const LAST_BACKUP_KEY = 'lastBackupAt';

let deviceIdPromise: Promise<string> | null = null;

export function getDeviceId(): Promise<string> {
  deviceIdPromise ??= db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get('deviceId');
    if (row && typeof row.value === 'string') return row.value;
    const id = uuid();
    await db.meta.put({ key: 'deviceId', value: id });
    return id;
  }).catch((e: unknown) => {
    // 失敗を覚えたままにしない（空き容量が戻っても、記録できないままになる）
    deviceIdPromise = null;
    throw e;
  });
  return deviceIdPromise;
}

/** テスト・リセット用 */
export function forgetDeviceId(): void {
  deviceIdPromise = null;
}

type Listener = (events: AppEvent[]) => void;
const appendListeners = new Set<Listener>();

/** 学習記録が追加されたときに呼ぶ（同期の予約などに使う） */
export function onEventsAppended(fn: Listener): () => void {
  appendListeners.add(fn);
  return () => appendListeners.delete(fn);
}

const resetListeners = new Set<() => void>();

export function onDataReset(fn: () => void): () => void {
  resetListeners.add(fn);
  return () => resetListeners.delete(fn);
}

function makeEvents(items: readonly NewEvent[], deviceId: string): AppEvent[] {
  const now = Date.now();
  return items.map((e) => ({ ...e, eventId: uuid(), deviceId, at: e.at ?? now }) as AppEvent);
}

function notifyAppended(events: AppEvent[]): void {
  if (events.length) for (const fn of appendListeners) fn(events);
}

export async function appendEvents(items: NewEvent[]): Promise<AppEvent[]> {
  if (items.length === 0) return [];
  const events = makeEvents(items, await getDeviceId());
  await db.events.bulkAdd(events);
  notifyAppended(events);
  return events;
}

/**
 * セッションの更新と学習記録の追加を、まとめて成功させるか、まとめてやめる。
 * decide には保存されている最新のセッションを渡す。同じセッションを開いた別の画面が先に済ませていたら null を返してやめる
 * （読み取りから保存までの間に、ほかの画面の保存は割り込まない）。decide の中で await しない。
 */
export async function recordInSession<T extends SessionRecord>(
  id: string,
  decide: (saved: T, make: (items: readonly NewEvent[]) => AppEvent[]) => { session: T; events: AppEvent[] } | null,
): Promise<void> {
  const deviceId = await getDeviceId();
  const events = await db.transaction('rw', db.sessions, db.events, async () => {
    const saved = (await db.sessions.get(id)) as T | undefined;
    const next = saved && decide(saved, (items) => makeEvents(items, deviceId));
    if (!next) return [];
    await db.events.bulkAdd(next.events);
    await db.sessions.put({ ...next.session, updatedAt: Date.now() });
    return next.events;
  });
  notifyAppended(events);
}

export async function appendEvent(item: NewEvent): Promise<AppEvent> {
  const [e] = await appendEvents([item]);
  return e!;
}

export async function getAllEvents(): Promise<AppEvent[]> {
  return sortEvents(await db.events.toArray());
}

/** 外部（読み込み・同期）のイベントを eventId の和集合で取り込む。追加した件数を返す */
export async function mergeEvents(incoming: unknown[], source: 'file' | 'sync' = 'file'): Promise<number> {
  const valid = incoming.filter(isEventLike) as unknown as AppEvent[];
  if (valid.length === 0) return 0;
  const added = await db.transaction('rw', db.events, async () => {
    const existing = new Set((await db.events.toCollection().primaryKeys()) as string[]);
    const seen = new Set<string>();
    const fresh: AppEvent[] = [];
    for (const e of valid) {
      if (existing.has(e.eventId) || seen.has(e.eventId)) continue;
      seen.add(e.eventId);
      fresh.push(e);
    }
    if (fresh.length) await db.events.bulkAdd(fresh);
    return fresh;
  });
  // 同期で受け取った分は送り返さない。
  if (source === 'file') notifyAppended(added);
  return added.length;
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function saveSession(s: SessionRecord): Promise<void> {
  await db.sessions.put({ ...s, updatedAt: Date.now() });
}

export async function getSession(id: string): Promise<SessionRecord | undefined> {
  return db.sessions.get(id);
}

export async function deleteSession(id: string): Promise<void> {
  await db.sessions.delete(id);
}

/** 終わってから日が経ったセッションを片付ける */
export async function pruneSessions(maxAgeMs = 7 * 24 * 3600 * 1000): Promise<void> {
  const limit = Date.now() - maxAgeMs;
  const old = await db.sessions.filter((s) => s.updatedAt < limit && (s.finishedAt !== undefined || s.kind !== 'mock')).primaryKeys();
  if (old.length) await db.sessions.bulkDelete(old);
}

/** 学習記録・進行中のセッション・メタ情報を消す（同期のトークンは残す） */
export async function resetAllData(canReset?: () => Promise<boolean>): Promise<boolean> {
  const cleared = await db.transaction('rw', db.events, db.sessions, db.meta, async () => {
    if (canReset && !(await canReset())) return false;
    for (const fn of resetListeners) fn();
    await db.events.clear();
    await db.sessions.clear();
    await db.meta.clear();
    return true;
  });
  if (!cleared) return false;
  forgetDeviceId();
  try {
    // 回答の下書き、カードの表示、戻る位置の控え（このタブの分）
    for (const key of Object.keys(sessionStorage)) if (/^(practice-draft|practice|flashcards|mock-result):/.test(key)) sessionStorage.removeItem(key);
  } catch { /* 使えない端末には控えもない */ }
  return true;
}
