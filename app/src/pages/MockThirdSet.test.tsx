// 3 本目の保留模試（mockC）は、本番形式の 65 問が検証済みでそろうまで画面に出さない
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import type { Question } from '../content/types';
import { buildRandomMock, planFixedMock } from '../domain/mock';
import { computeReadiness } from '../domain/readiness';
import { buildHistory } from '../domain/history';
import { buildConceptSchedule, dueConcepts, pickReviewQuestions } from '../domain/review';
import { practicePool } from '../domain/selection';
import { mulberry32 } from '../domain/rng';
import type { MockSession } from '../domain/session';
import { isMockShown } from '../../../scripts/lib/pools.mjs';
import { deriveSettings } from '../domain/settings';
import { answer, event, makeContentFiles, makeQuestion, metaOf } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

/** 検証済みの保留模試。perDomain はドメイン 1〜4 の問題数 */
const mockSet = (pool: 'mockA' | 'mockC', perDomain: number[]): Question[] =>
  perDomain.flatMap((n, k) =>
    Array.from({ length: n }, (_, i) =>
      makeQuestion({
        id: `saa-${k + 1}.1-${pool.toLowerCase()}-${String(i + 1).padStart(3, '0')}`,
        domain: k + 1,
        taskStatement: `${k + 1}.1`,
        pool,
        status: 'verified',
      }),
    ),
  );
const practice = [makeQuestion({ id: 'saa-1.1-t-001' })];
const SIZES: [number, number[], boolean][] = [
  [0, [0, 0, 0, 0], false],
  [64, [20, 17, 15, 12], false],
  [65, [20, 17, 15, 13], true],
  [66, [21, 17, 15, 13], true],
];

describe.each(SIZES)('mockC が %i 問', (_count, perDomain, shown) => {
  const questions = [...practice, ...mockSet('mockC', perDomain)];
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles(questions));
  });

  it('模擬試験の画面に出るのは、65 問を組めるときだけ', async () => {
    renderApp('/mock');
    const heading = await screen.findByRole('heading', { name: shown ? '保留模試 A・B・C' : '保留模試 A・B' });
    const section = heading.closest('section')!;
    expect(within(section).queryAllByText(/模試 C/)).toHaveLength(shown ? 1 : 0);
    expect(within(section).queryAllByText(/C の結果は条件 1 には使いません。C で解いた問題の正誤と自信度は、ほかの条件に入ります/)).toHaveLength(shown ? 1 : 0);
  });

  it('合格準備度の画面の解放の欄も同じで、条件 1 は A・B だけのまま', async () => {
    renderApp('/readiness');
    await screen.findByRole('heading', { name: '合格準備度' });
    expect(screen.queryAllByRole('button', { name: /保留模試 Cを解放/ })).toHaveLength(shown ? 1 : 0);
    expect(screen.getAllByText('準備中（問題の検証中）')).toHaveLength(2);
    expect(screen.getByText('模試 A: 未受験・模試 B: 未受験')).toBeInTheDocument();
  });

  it('演習・ランダム模試・復習には出さない', () => {
    const index = questions.map(metaOf);
    const history = buildHistory([]);
    expect(practicePool(index).map((q) => q.id)).toEqual(['saa-1.1-t-001']);
    expect(buildRandomMock(index, history, 65, mulberry32(1))).toEqual(['saa-1.1-t-001']);
    const missed = questions.slice(1, 2).map((q) => answer(q.id, false, { mode: 'mockC', at: 1 }));
    const due = dueConcepts(buildConceptSchedule(missed, index), Number.MAX_SAFE_INTEGER);
    const { picks } = pickReviewQuestions(due, index, history, 10, mulberry32(1));
    expect(picks.map((p) => p.questionId)).toEqual(missed.length ? ['saa-1.1-t-001'] : []);
  });

  it('画面に出すかの判定は、始められるかの判定と一致する', () => {
    const index = questions.map(metaOf);
    expect(isMockShown('mockC', index)).toBe(shown);
    expect(planFixedMock(index, 'mockC').ready).toBe(shown);
  });
});

it('配分が違う 65 問は、どちらの判定でも出さない', () => {
  const index = mockSet('mockC', [21, 17, 15, 12]).map(metaOf);
  expect(isMockShown('mockC', index)).toBe(false);
  expect(planFixedMock(index, 'mockC').ready).toBe(false);
});

describe('mockC の結果と合格準備度', () => {
  const all = [...practice, ...mockSet('mockA', [20, 17, 15, 13]), ...mockSet('mockC', [20, 17, 15, 13])];
  const result = (sessionId: string, kind: string, correct: number) =>
    event('mock-result', { sessionId, kind, questionIds: [], answered: 65, correct, total: 65, startedAt: 0, elapsedMs: 0, timeLimitMs: 0 });

  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles(all));
  });

  it('条件 1 には数えない', () => {
    const index = all.map(metaOf);
    const mocks = (events: ReturnType<typeof result>[]) =>
      computeReadiness(events, index, buildHistory(events), null).conditions.find((c) => c.id === 'mocks')!;
    expect(mocks([result('c', 'mockC', 65)])).toMatchObject({ achieved: false, progress: 0, detail: '模試 A: 未受験・模試 B: 未受験' });
    expect(mocks([result('a', 'mockA', 65), result('b', 'mockB', 65), result('c', 'mockC', 0)])).toMatchObject({ achieved: true });
  });

  it('解放して始められ、判定に使わないことを伝える', async () => {
    const user = userEvent.setup();
    renderApp('/readiness');
    await user.click(await screen.findByRole('button', { name: /保留模試 Cを解放/ }));
    await user.click(screen.getByRole('button', { name: '解放する' }));
    const link = await screen.findByRole('link', { name: '解放済み・模擬試験へ' });
    expect(deriveSettings(await db.events.toArray())).toMatchObject({ unlockMockC: true, unlockMockA: false });
    await user.click(link);
    await user.click(await screen.findByRole('button', { name: '解く' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('条件 1（保留模試 A・B の結果）には使われません。解いた問題の正誤と自信度は、演習と同じくほかの条件に入ります');
    await user.click(within(dialog).getByRole('button', { name: '始める' }));
    expect(await screen.findByText('問 1 / 65')).toBeInTheDocument();
    expect((await db.sessions.toArray())[0]).toMatchObject({ mockKind: 'mockC', title: '保留模試 C' });
  });

  it('結果の画面でも、判定に使わないことを伝える', async () => {
    await db.events.add(result('s-c', 'mockC', 60));
    renderApp('/mock/result/s-c');
    expect(await screen.findByRole('heading', { name: '保留模試 Cの結果' })).toBeInTheDocument();
    expect(screen.getByText('保留模試 Cの結果は、合格準備度の条件 1（保留模試 A・B の結果）には使いません。解いた問題の正誤と自信度は、ほかの条件に入ります。')).toBeInTheDocument();
  });
});

describe('前の版の記録', () => {
  const all = [...practice, ...mockSet('mockA', [20, 17, 15, 13])];
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles(all));
    const at = Date.now() - 60_000;
    await db.events.bulkAdd([
      event('setting', { key: 'unlockMockA', value: true }, at),
      event('mock-result', { sessionId: 'old', kind: 'mockA', questionIds: ['saa-1.1-mocka-001'], answered: 65, correct: 60, total: 65, startedAt: at, elapsedMs: 60_000, timeLimitMs: 7_800_000 }, at),
    ]);
    const running: MockSession = {
      id: 'running', kind: 'mock', mockKind: 'mockA', title: '保留模試 A', questionIds: all.slice(1).map((q) => q.id), index: 0,
      answers: {}, confidence: {}, flags: {}, timeSpent: {}, startedAt: Date.now(), timeLimitMs: 7_800_000, createdAt: Date.now(), updatedAt: Date.now(),
    };
    await db.sessions.put(running);
  });

  it('解放の設定、履歴、途中の模試がそのまま読める', async () => {
    expect(deriveSettings(await db.events.toArray())).toMatchObject({ unlockMockA: true, unlockMockB: false, unlockMockC: false });
    renderApp('/mock');
    expect(await screen.findByRole('link', { name: '再開' })).toHaveAttribute('href', '/mock/session/running');
    expect(screen.getByRole('table')).toHaveTextContent('模試 A');
    expect(screen.getByText('初回 92%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'もう一度解く' })).toBeInTheDocument();
  });
});
