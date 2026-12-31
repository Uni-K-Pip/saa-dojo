// 模擬試験の出題と採点
import { HELD_OUT_POOLS, MOCK_COMPOSITION, isMockShown, planFixedMock, type FixedMockPlan, type HeldOutPool } from '../../../scripts/lib/pools.mjs';
import { QUESTION_ID } from '../../../scripts/lib/question-id.mjs';
import type { Question, QuestionMeta } from '../content/types';
import type { AppEvent, AnswerEvent, MockKind, MockResultEvent, NewEvent } from './events';
import { isCorrectSelection } from './grading';
import type { History } from './history';
import { shuffle, type Rng } from './rng';
import { pickQuestions } from './selection';
import type { MockSession } from './session';

export { largestRemainder, planFixedMock, type FixedMockPlan } from '../../../scripts/lib/pools.mjs';

/** 本番の 65 問をドメイン比重（30/26/24/20%）で割り振った数 */
export const DEFAULT_COMPOSITION: Record<number, number> = MOCK_COMPOSITION;
export const FULL_MOCK_SIZE = 65;
export const FULL_MOCK_MINUTES = 130;
export const MINUTES_PER_QUESTION = FULL_MOCK_MINUTES / FULL_MOCK_SIZE;

export const MOCK_SIZES = [65, 30, 10, 5] as const;

export function timeLimitMsFor(count: number): number {
  return Math.round(count * MINUTES_PER_QUESTION * 60_000);
}

/**
 * total 問をドメインに割り振る。65 問なら構成どおり、それ以外は構成の比率で最大剰余法により配分する。
 */
export function allocateByDomain(total: number, composition: Record<number, number> = DEFAULT_COMPOSITION): Record<number, number> {
  const domains = Object.keys(composition)
    .map(Number)
    .sort((a, b) => a - b);
  const sum = domains.reduce((s, d) => s + (composition[d] ?? 0), 0);
  const out: Record<number, number> = {};
  if (sum <= 0 || total <= 0) {
    for (const d of domains) out[d] = 0;
    return out;
  }
  const raw = domains.map((d) => ({ d, exact: (total * (composition[d] ?? 0)) / sum }));
  let assigned = 0;
  for (const r of raw) {
    out[r.d] = Math.floor(r.exact);
    assigned += out[r.d]!;
  }
  const order = [...raw].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) || a.d - b.d);
  for (let i = 0; assigned < total; i = (i + 1) % order.length) {
    out[order[i]!.d]!++;
    assigned++;
  }
  return out;
}

/**
 * ランダム模試の問題を選ぶ。演習プールだけを使い、各ドメインで未回答を優先する。
 * あるドメインの問題が足りないときは、ほかのドメインの残りで補う（全体が足りなければ出せる分だけ）。
 */
export function buildRandomMock(
  index: readonly QuestionMeta[],
  history: History,
  size: number,
  rng: Rng,
  composition: Record<number, number> = DEFAULT_COMPOSITION,
): string[] {
  const pool = index.filter((q) => q.pool === 'practice');
  const targets = allocateByDomain(size, composition);
  const chosen: string[] = [];
  const leftovers: QuestionMeta[] = [];
  for (const d of Object.keys(targets).map(Number)) {
    const inDomain = pool.filter((q) => q.domain === d);
    const ranked = pickQuestions(inDomain, history, inDomain.length, rng);
    const take = ranked.slice(0, targets[d]);
    chosen.push(...take);
    const taken = new Set(take);
    leftovers.push(...inDomain.filter((q) => !taken.has(q.id)));
  }
  // 構成にないドメインの問題も補充の候補にする
  const known = new Set(Object.keys(targets).map(Number));
  leftovers.push(...pool.filter((q) => !known.has(q.domain)));
  if (chosen.length < size && leftovers.length) {
    chosen.push(...pickQuestions(leftovers, history, size - chosen.length, rng));
  }
  return shuffle(chosen, rng);
}

/** 画面に出す保留模試。条件に数えないプールは、本番形式を組めるまで出さない */
export function shownMockPools(index: readonly QuestionMeta[]): HeldOutPool[] {
  return HELD_OUT_POOLS.filter((pool) => isMockShown(pool, index));
}

/** 準備中の理由（検証済みの問題が足りないドメイン） */
export function fixedMockShortage(plan: FixedMockPlan): string {
  const short = plan.byDomain.filter((b) => b.count < b.need).map((b) => `ドメイン ${b.domain}: ${b.count}/${b.need} 問`);
  return `検証済みの問題（${plan.verified}/${plan.total} 問）で本番形式の 65 問を組めるようになると解放できます。不足: ${short.join('、')}`;
}

/** 保留模試の問題（並びはランダム、組み合わせは毎回同じ） */
export function buildFixedMock(
  index: readonly QuestionMeta[],
  kind: HeldOutPool,
  rng: Rng,
  composition: Record<number, number> = DEFAULT_COMPOSITION,
): string[] {
  return shuffle(planFixedMock(index, kind, composition).ids, rng);
}

export function modeForKind(kind: MockKind): AnswerEvent['mode'] {
  return kind === 'random' ? 'mock' : kind;
}

/** 提出: 回答した問題の回答イベントと、模試の結果イベントを作る */
export function gradeMock(session: MockSession, questions: Map<string, Question>, now: number): NewEvent[] {
  // 締切を過ぎてから開いたときも、締切の時刻で採点する
  const at = Math.min(now, session.startedAt + session.timeLimitMs);
  const events: NewEvent[] = [];
  const questionIds: string[] = [];
  let answered = 0;
  let correct = 0;
  for (const qid of session.questionIds) {
    const q = questions.get(qid);
    if (!q) continue;
    questionIds.push(qid);
    const selected = session.answers[qid] ?? [];
    if (selected.length === 0) continue;
    answered++;
    const ok = isCorrectSelection(q, selected);
    if (ok) correct++;
    const confidence = session.confidence[qid];
    events.push({
      type: 'answer',
      questionId: qid,
      selected,
      correct: ok,
      ...(confidence ? { confidence } : {}),
      mode: modeForKind(session.mockKind),
      sessionId: session.id,
      durationMs: Math.round(session.timeSpent[qid] ?? 0),
      flagged: !!session.flags[qid],
      at,
    });
  }
  const ungraded = session.questionIds.length - questionIds.length;
  events.push({
    type: 'mock-result',
    sessionId: session.id,
    kind: session.mockKind,
    questionIds,
    ...(ungraded > 0 ? { ungraded } : {}),
    answered,
    correct,
    total: questionIds.length,
    startedAt: session.startedAt,
    elapsedMs: Math.max(0, at - session.startedAt),
    timeLimitMs: session.timeLimitMs,
    at,
  });
  return events;
}

export interface MockQuestionResult {
  questionId: string;
  answer: AnswerEvent | null;
  correct: boolean;
}

export interface MockReport {
  result: MockResultEvent;
  questions: MockQuestionResult[];
  byDomain: { domain: number; correct: number; total: number }[];
  averageMs: number;
}

/** 結果画面のための集計（イベントログから組み立てる） */
export function mockReport(events: readonly AppEvent[], sessionId: string, index: readonly QuestionMeta[]): MockReport | null {
  const result = events.find((e): e is MockResultEvent => e.type === 'mock-result' && e.sessionId === sessionId);
  if (!result) return null;
  const answers = new Map<string, AnswerEvent>();
  for (const e of events) if (e.type === 'answer' && e.sessionId === sessionId) answers.set(e.questionId, e);
  const meta = new Map(index.map((m) => [m.id, m]));
  const questions = result.questionIds.map((questionId) => {
    const answer = answers.get(questionId) ?? null;
    return { questionId, answer, correct: !!answer?.correct };
  });
  const domains = new Map<number, { correct: number; total: number }>();
  for (const q of questions) {
    const task = QUESTION_ID.exec(q.questionId)?.[1];
    const d = meta.get(q.questionId)?.domain ?? (task && task !== 'basics' ? Number(task[0]) : 0);
    const row = domains.get(d) ?? { correct: 0, total: 0 };
    row.total++;
    if (q.correct) row.correct++;
    domains.set(d, row);
  }
  return {
    result,
    questions,
    byDomain: [...domains].sort((a, b) => a[0] - b[0]).map(([domain, r]) => ({ domain, ...r })),
    // かかった時間には、途中で外れた問題に使った分も入っている
    averageMs: result.total ? result.elapsedMs / (result.total + (result.ungraded ?? 0)) : 0,
  };
}

/** 結果の記録がある模試の回。読み込んだ結果がある回は、端末に途中の回が残っていても、開くと結果へ移る。 */
export function submittedMocks(events: readonly AppEvent[]) {
  return new Set(events.flatMap((e) => e.type === 'mock-result' ? [e.sessionId] : []));
}

/** 模試の結果を新しい順に */
export function mockResults(events: readonly AppEvent[], kind?: MockKind): MockResultEvent[] {
  return events
    .filter((e): e is MockResultEvent => e.type === 'mock-result' && (!kind || e.kind === kind))
    .sort((a, b) => b.at - a.at);
}

/** 保留模試の初回の結果（本番形式の 65 問に満たない回と、1問も答えていない回は数えない） */
export function firstAttempt(events: readonly AppEvent[], kind: HeldOutPool): MockResultEvent | null {
  const list = events.filter((e): e is MockResultEvent => e.type === 'mock-result' && e.kind === kind && e.total >= FULL_MOCK_SIZE && e.answered > 0).sort((a, b) => a.at - b.at || (a.eventId < b.eventId ? -1 : 1));
  return list[0] ?? null;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
