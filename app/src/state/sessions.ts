// セッションの作成・更新（IndexedDB）
import { db } from '../db/db';
import { usableEvents } from '../domain/event-check';
import { uuid } from '../domain/events';
import { unfinishedMockIds } from '../domain/last-review';
import type { MockSession, PracticeSession, SessionRecord } from '../domain/session';

/** 更新が不要なときは fn から null を返すと、更新日時も変えない。 */
export async function updateSession<T extends SessionRecord>(id: string, fn: (s: T) => T | null): Promise<T | undefined> {
  return db.transaction('rw', db.sessions, async () => {
    const s = (await db.sessions.get(id)) as T | undefined;
    if (!s) return undefined;
    const changed = fn(s);
    if (!changed) return s;
    const next = { ...changed, updatedAt: Date.now() };
    await db.sessions.put(next);
    return next;
  });
}

/** 再開の一覧から外す。続きを解くと、また一覧に出る */
export async function dismissPracticeSession(id: string): Promise<void> {
  await updateSession(id, (s) => {
    if (s.kind !== 'practice' || s.finishedAt !== undefined) return null;
    return { ...s, finishedAt: Date.now() };
  });
}

export async function createPracticeSession(opts: {
  mode: PracticeSession['mode'];
  unitId?: string;
  title: string;
  questionIds: string[];
  concepts?: Record<string, string>;
  backTo?: string;
}): Promise<string> {
  const now = Date.now();
  const s: PracticeSession = {
    id: uuid(),
    kind: 'practice',
    mode: opts.mode,
    ...(opts.unitId ? { unitId: opts.unitId } : {}),
    title: opts.title,
    questionIds: opts.questionIds,
    index: 0,
    results: {},
    createdAt: now,
    updatedAt: now,
    ...(opts.concepts ? { concepts: opts.concepts } : {}),
    ...(opts.backTo ? { backTo: opts.backTo } : {}),
  };
  await db.sessions.put(s);
  return s.id;
}

export async function createMockSession(opts: {
  mockKind: MockSession['mockKind'];
  title: string;
  questionIds: string[];
  timeLimitMs: number;
}): Promise<string> {
  const now = Date.now();
  const s: MockSession = {
    id: uuid(),
    kind: 'mock',
    mockKind: opts.mockKind,
    title: opts.title,
    questionIds: opts.questionIds,
    index: 0,
    answers: {},
    confidence: {},
    flags: {},
    timeSpent: {},
    startedAt: now,
    timeLimitMs: opts.timeLimitMs,
    createdAt: now,
    updatedAt: now,
  };
  await db.sessions.put(s);
  return s.id;
}

/** 再開できる（終わっていない）セッションを新しい順に */
export async function activeSessions(): Promise<SessionRecord[]> {
  const all = await db.sessions.orderBy('updatedAt').reverse().toArray();
  return all.filter((s) => s.finishedAt === undefined);
}

/** まだ提出していない模試の問題。途中の回と結果の記録は、同じ時点の物を読む（片方だけ新しいと、伏せる問題が一瞬もれる）。 */
export function readUnfinishedMockIds(): Promise<Set<string>> {
  return db.transaction('r', db.sessions, db.events, async () =>
    unfinishedMockIds(await activeSessions(), usableEvents(await db.events.where('type').equals('mock-result').toArray())));
}

export function sessionPath(s: SessionRecord): string {
  return s.kind === 'mock' ? `/mock/session/${s.id}` : `/session/${s.id}`;
}
