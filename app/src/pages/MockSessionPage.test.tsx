import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { firstAttempt } from '../domain/mock';
import type { MockSession } from '../domain/session';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const putMock = (s: MockSession) => db.sessions.put(s);

const questions = [
  ...[1, 2, 3, 4].flatMap((d) =>
    [1, 2].map((i) => makeQuestion({ id: `saa-${d}.1-t-00${i}`, domain: d, taskStatement: `${d}.1`, knowledgeRefs: [`${d}.1-K1`] })),
  ),
  makeQuestion({ id: 'saa-1.1-t-101', pool: 'mockA' }),
];

describe('ミニ模試', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles(questions));
  });

  it('5 問を解き、見直し画面から提出して結果と解説を見る', async () => {
    const user = userEvent.setup();
    renderApp('/mock');
    await user.click(await screen.findByRole('radio', { name: /ミニ 5 問/ }));
    await user.click(screen.getByRole('button', { name: '5 問で始める' }));

    // 1〜4 問目は正解を選び、2 問目にフラグを付ける。5 問目は未回答のまま
    for (let i = 1; i <= 4; i++) {
      expect(await screen.findByText(`問 ${i} / 5`)).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: /正しい選択肢/ }));
      if (i === 2) await user.click(screen.getByRole('button', { name: /見直しフラグを付ける/ }));
      await user.click(screen.getByRole('button', { name: '次へ →' }));
    }
    expect(await screen.findByText('問 5 / 5')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '見直しへ' }));

    const review = await screen.findByRole('heading', { name: '見直し' });
    const section = review.closest('section')!;
    expect(within(section).getByText(/回答済み 4 \/ 5 問 ・ 未回答 1 問 ・ フラグ 1 問/)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: '問 5' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: '⚑ 問 2' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '提出する' }));
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));

    expect(await screen.findByRole('heading', { name: 'ランダム模試の結果' })).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ドメイン別' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全問の解説' })).toBeInTheDocument();

    const events = await db.events.toArray();
    const answers = events.filter((e) => e.type === 'answer');
    expect(answers).toHaveLength(4);
    expect(answers.every((e) => e.type === 'answer' && e.mode === 'mock' && !e.questionId.endsWith('-101'))).toBe(true);
    expect(events.filter((e) => e.type === 'mock-result')).toHaveLength(1);
  });

  it('検証済みの問題で65問を組めない保留模試は準備中で、解放も開始もできない', async () => {
    renderApp('/mock');
    expect(await screen.findAllByText('準備中（問題の検証中）')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: /合格準備度の画面で解放/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '解く' })).not.toBeInTheDocument();
  });
});

// 本番形式（ドメイン別 20/17/15/13）で組める検証済みの保留模試 A
const fullMockA = [
  [1, 20],
  [2, 17],
  [3, 15],
  [4, 13],
].flatMap(([d, n]) =>
  Array.from({ length: n! }, (_, i) =>
    makeQuestion({ id: `saa-${d}.1-ma-${String(i + 1).padStart(3, '0')}`, domain: d!, taskStatement: `${d}.1`, pool: 'mockA', status: 'verified' }),
  ),
);

describe('保留模試の保護', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles([...questions, ...fullMockA]));
  });

  async function resumeMockA(id: string, questionIds: string[], answers: MockSession['answers']) {
    const now = Date.now();
    await putMock({
      id, kind: 'mock', mockKind: 'mockA', title: '保留模試 A', questionIds, index: 0,
      answers, confidence: {}, flags: {}, timeSpent: {},
      startedAt: now, timeLimitMs: 130 * 60_000, createdAt: now, updatedAt: now,
    });
    return renderApp(`/mock/session/${id}`);
  }

  async function confirmSubmission(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: '見直し・提出' }));
    await user.click(screen.getByRole('button', { name: '提出する' }));
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    expect(await screen.findByRole('heading', { name: '保留模試 Aの結果' })).toBeInTheDocument();
  }

  it('65 問から途中で外れた 1 問を採点せず、受け直した 65 問の回を初回にする', async () => {
    const user = userEvent.setup();
    const removed = 'saa-1.1-ma-099';
    const ids = fullMockA.map((q) => q.id);
    const kept = ids.slice(1);
    const view = await resumeMockA('short', [removed, ...kept], { [removed]: ['b'], [kept[0]!]: ['a'] });
    expect(await screen.findByText(/この問題は現在のコンテンツにありません/)).toHaveTextContent('採点には含めません');
    await user.click(screen.getByRole('button', { name: '見直し・提出' }));
    expect(screen.getByText('回答済み 1 / 64 問 ・ 未回答 63 問 ・ フラグ 0 問')).toBeInTheDocument();
    await user.click(screen.getByRole('listitem', { name: '問 1（採点に含めない）' }));
    await confirmSubmission(user);
    const events = await db.events.toArray();
    expect(events.filter((e) => e.type === 'answer')).toMatchObject([{ questionId: kept[0], correct: true }]);
    expect(events.filter((e) => e.type === 'mock-result')).toMatchObject([
      { questionIds: kept, total: 64, answered: 1, correct: 1, ungraded: 1 },
    ]);
    expect(firstAttempt(events, 'mockA')).toBeNull();
    const score = screen.getByText('正答率（1 / 64 問）').closest('section')!;
    expect(score).toHaveTextContent(/教材から外れた 1 問は、採点できないため点数に含めていません/);
    expect(score).toHaveTextContent(/採点できた問題が 65 問に満たないため、合格準備度の条件 1（保留模試 A・B の結果）には使いません。解いた問題の正誤と自信度は、ほかの条件に入ります/);
    expect(score).toHaveTextContent(/65 問がそろった回をもう一度受けて、1 問以上に回答すると、その回を初回として数えます/);
    expect(score).not.toHaveTextContent('2回目以降');
    expect(screen.queryByText(/現在の教材にはありません/)).not.toBeInTheDocument();
    view.unmount();

    await resumeMockA('retry', ids, { [ids[0]!]: ['a'] });
    await confirmSubmission(user);
    const first = firstAttempt(await db.events.toArray(), 'mockA');
    expect(first).toMatchObject({ sessionId: 'retry', total: 65, answered: 1 });
    expect(first).not.toHaveProperty('ungraded');
    expect(screen.getByText(/初回の結果として合格準備度に反映されます/)).toBeInTheDocument();
    expect(screen.queryByText(/採点できないため/)).not.toBeInTheDocument();
  });

  it('65 問をすべて未回答で提出したときは、初回に数えない理由を出す', async () => {
    const user = userEvent.setup();
    await resumeMockA('empty', fullMockA.map((q) => q.id), {});
    await confirmSubmission(user);
    expect(firstAttempt(await db.events.toArray(), 'mockA')).toBeNull();
    expect(screen.getByText(/1 問も回答していないため、合格準備度の条件 1（保留模試 A・B の結果）には使いません/)).toHaveTextContent('初回として数えます');
    expect(screen.queryByText(/2回目以降/)).not.toBeInTheDocument();
  });

  it('未回答のまま全問が外れたら、不正解と案内せず、結果と履歴の正答率を「—」にする', async () => {
    const user = userEvent.setup();
    await resumeMockA('none', ['saa-1.1-ma-099'], {});
    await user.click(await screen.findByRole('button', { name: '見直し・提出' }));
    await user.click(screen.getByRole('button', { name: '提出する' }));
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('不正解として採点');
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));
    expect((await screen.findByText('正答率（0 / 0 問）')).previousElementSibling).toHaveTextContent('—');
    expect(await db.events.toArray()).toMatchObject([{ type: 'mock-result', total: 0, ungraded: 1, answered: 0 }]);
    await user.click(screen.getByRole('link', { name: '模擬試験へ戻る' }));
    expect(await screen.findByRole('cell', { name: '—' })).toBeInTheDocument();
  });

  it('解放すると、開始前に確認を出してから始める', async () => {
    const user = userEvent.setup();
    renderApp('/readiness');
    await user.click(await screen.findByRole('button', { name: /保留模試 Aを解放/ }));
    await user.click(screen.getByRole('button', { name: '解放する' }));
    // B は検証済みの問題がないので準備中
    expect(screen.getByText('準備中（問題の検証中）')).toBeInTheDocument();
    await user.click(await screen.findByRole('link', { name: '解放済み・模擬試験へ' }));

    await user.click(await screen.findByRole('button', { name: '解く' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('130 分のタイマーは、画面を閉じても止まりません');
    expect(dialog).toHaveTextContent('この回が初回として記録され');
    expect(await db.sessions.count()).toBe(0);
    await user.click(within(dialog).getByRole('button', { name: '始める' }));
    expect(await screen.findByText('問 1 / 65')).toBeInTheDocument();
    const [s] = await db.sessions.toArray();
    expect(s).toMatchObject({ kind: 'mock', mockKind: 'mockA', timeLimitMs: 130 * 60_000 });
  });

  it('期限切れのとき、教材から外れた問題だけに回答していた回も、採点せずに終える', async () => {
    const start = Date.now() - 3 * 3600_000;
    const removed = 'saa-1.1-ma-099';
    await putMock({
      id: 'old-2',
      kind: 'mock' as const,
      mockKind: 'mockA' as const,
      title: '保留模試 A',
      questionIds: [removed, ...fullMockA.map((q) => q.id).slice(1)],
      index: 0,
      answers: { [removed]: ['b'] },
      confidence: {},
      flags: {},
      timeSpent: {},
      startedAt: start,
      timeLimitMs: 130 * 60_000,
      createdAt: start,
      updatedAt: start,
    });
    renderApp('/mock/session/old-2');
    expect(await screen.findByText(/採点できる回答が 1 問もなかったため/)).toBeInTheDocument();
    expect(await db.events.count()).toBe(0);
  });

  it('期限切れで未回答のセッションは採点せずに終え、その旨を表示する', async () => {
    const start = Date.now() - 3 * 3600_000;
    await putMock({
      id: 'old-1',
      kind: 'mock' as const,
      mockKind: 'mockA' as const,
      title: '保留模試 A',
      questionIds: fullMockA.map((q) => q.id),
      index: 0,
      answers: {},
      confidence: {},
      flags: {},
      timeSpent: {},
      startedAt: start,
      timeLimitMs: 130 * 60_000,
      createdAt: start,
      updatedAt: start,
    });
    renderApp('/mock/session/old-1');
    expect(await screen.findByText(/採点せずに終了しました/)).toBeInTheDocument();
    expect(await db.events.count()).toBe(0);
    expect((await db.sessions.get('old-1'))?.finishedAt).toEqual(expect.any(Number));
  });

  it('期限切れで回答のあるセッションは、締切の時刻で採点する', async () => {
    const start = Date.now() - 3 * 3600_000;
    const ids = fullMockA.slice(0, 5).map((q) => q.id);
    await putMock({
      id: 'old-2',
      kind: 'mock' as const,
      mockKind: 'random' as const,
      title: 'ミニ模試',
      questionIds: ids,
      index: 0,
      answers: { [ids[0]!]: ['a'] },
      confidence: {},
      flags: {},
      timeSpent: {},
      startedAt: start,
      timeLimitMs: 10 * 60_000,
      createdAt: start,
      updatedAt: start,
    });
    renderApp('/mock/session/old-2');
    expect(await screen.findByRole('heading', { name: /の結果/ })).toBeInTheDocument();
    const result = (await db.events.toArray()).find((e) => e.type === 'mock-result');
    expect(result?.at).toBe(start + 10 * 60_000);
  });
});
