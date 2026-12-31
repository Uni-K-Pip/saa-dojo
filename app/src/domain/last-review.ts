import { isHeldOutPool } from '../../../scripts/lib/pools.mjs';
import type { QuestionMeta } from '../content/types';
import { compareEvents, type AppEvent } from './events';
import type { History } from './history';
import { submittedMocks } from './mock';
import type { SessionRecord } from './session';

export function unfinishedMockIds(sessions: readonly SessionRecord[], events: readonly AppEvent[]) {
  const submitted = submittedMocks(events);
  return new Set(sessions.flatMap((s) => s.kind === 'mock' && s.finishedAt === undefined && !submitted.has(s.id) ? s.questionIds : []));
}

export function lastReviewItems(index: readonly QuestionMeta[], history: History, events: readonly AppEvent[], sessions: readonly SessionRecord[]) {
  const hidden = unfinishedMockIds(sessions, events);
  const submitted = new Set<string>();
  const mockFlags = new Set<string>();
  const local = new Map(sessions.filter((s) => s.kind === 'mock').map((s) => [s.id, s]));
  const answered = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.type !== 'answer') continue;
    const ids = answered.get(e.sessionId);
    if (ids) ids.add(e.questionId);
    else answered.set(e.sessionId, new Set([e.questionId]));
  }
  for (const e of [...events].sort(compareEvents)) {
    // 提出のあとでフラグを外したときは、模試に残った印を出し直さない。
    if (e.type === 'flag' && !e.flagged) mockFlags.delete(e.questionId);
    if (e.type === 'answer') {
      if (e.flagged) mockFlags.add(e.questionId);
      else mockFlags.delete(e.questionId);
    }
    if (e.type !== 'mock-result') continue;
    const mock = local.get(e.sessionId);
    const answeredIds = answered.get(e.sessionId);
    for (const id of e.questionIds) {
      submitted.add(id);
      // 未回答なら前の模試の印を消し、今回の印が端末に残っていれば付け直す。
      if (!answeredIds?.has(id)) {
        mockFlags.delete(id);
        if (mock?.flags[id]) mockFlags.add(id);
      }
    }
  }
  return index.flatMap((q) => {
    const h = history.questions.get(q.id);
    if (hidden.has(q.id) || (isHeldOutPool(q.pool) && !h && !submitted.has(q.id))) return [];
    const wrong = h?.last.correct === false;
    const flagged = history.flags.get(q.id) || mockFlags.has(q.id);
    return wrong || flagged ? [{ q, wrong, flagged }] : [];
  }).sort((a, b) => a.q.domain - b.q.domain || a.q.taskStatement.localeCompare(b.q.taskStatement));
}
