import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router';
import { AppRoutes } from '../App';
import { db } from '../db/db';
import { buildDrill, type DrillSource } from '../domain/drill';
import * as review from '../domain/review';
import { mulberry32 } from '../domain/rng';
import type { PracticeSession } from '../domain/session';
import { StudyProvider } from '../state/study';
import { setContentFetcher } from '../content/loader';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

let go: ReturnType<typeof useNavigate>;
function Navigator() {
  go = useNavigate();
  return null;
}
const renderWithNavigate = (path: string) =>
  render(
    <StudyProvider>
      <MemoryRouter initialEntries={[path]}>
        <Navigator />
        <AppRoutes />
      </MemoryRouter>
    </StudyProvider>,
  );

beforeEach(async () => {
  await resetDb();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('画面を移ったときの位置', () => {
  it('別の画面へ進むと頭から見せ、検索の変更と「戻る」では動かさない', async () => {
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-t-001' })]));
    renderWithNavigate('/glossary');
    await screen.findByRole('heading', { name: '用語集' });
    const scroll = vi.spyOn(window, 'scrollTo');
    await act(async () => go('/glossary?q=S3'));
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => go('/menu'));
    await screen.findByRole('heading', { name: 'メニュー' });
    expect(scroll).toHaveBeenCalledExactlyOnceWith(0, 0);
    await act(async () => go(-1));
    await screen.findByRole('heading', { name: '用語集' });
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('答えたあとの解説から別の画面へ移って戻ると、読んでいた位置に戻す', async () => {
    const q = makeQuestion({ id: 'saa-1.1-t-001' });
    useFakeContent(makeContentFiles([q]));
    const now = Date.now();
    const session: PracticeSession = {
      id: 's', kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id], index: 0, createdAt: now, updatedAt: now,
      results: { [q.id]: { selected: ['a'], confidence: 'sure', correct: true, answerEventId: 'e', durationMs: 1 } },
    };
    await db.sessions.put(session);
    renderWithNavigate('/menu');
    await screen.findByRole('heading', { name: 'メニュー' });
    await act(async () => go('/session/s'));
    await screen.findByText('選択肢ごとの理由');
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(1234);
    await act(async () => go('/glossary'));
    await screen.findByRole('heading', { name: '用語集' });
    const scroll = vi.spyOn(window, 'scrollTo');
    await act(async () => go(-1));
    await screen.findByText('選択肢ごとの理由');
    expect(scroll).toHaveBeenCalledExactlyOnceWith(0, 1234);
  });

  it('結果で開いた解説から別の画面へ移って戻ると、開いたまま元の位置に戻す', async () => {
    const user = userEvent.setup();
    const questions = [1, 2].map((n) => makeQuestion({ id: `saa-1.1-t-00${n}` }));
    useFakeContent(makeContentFiles(questions));
    const now = Date.now();
    const result = { selected: ['a'], confidence: 'sure' as const, correct: true, answerEventId: 'e', durationMs: 1 };
    const session: PracticeSession = {
      id: 's', kind: 'practice', mode: 'practice', title: '演習', questionIds: questions.map((q) => q.id), index: 2, createdAt: now, updatedAt: now, finishedAt: now,
      results: Object.fromEntries(questions.map((q) => [q.id, result])),
    };
    await db.sessions.put(session);
    renderWithNavigate('/menu');
    await screen.findByRole('heading', { name: 'メニュー' });
    await act(async () => go('/session/s'));
    await user.click(await screen.findByText(/問 2（タスク/));
    await screen.findByText('選択肢ごとの理由');
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(1234);
    await act(async () => go('/glossary'));
    await screen.findByRole('heading', { name: '用語集' });
    const scroll = vi.spyOn(window, 'scrollTo');
    await act(async () => go(-1));
    await screen.findByText('選択肢ごとの理由');
    expect([...document.querySelectorAll('details[data-question]')].map((d) => (d as HTMLDetailsElement).open)).toEqual([false, true]);
    expect(scroll).toHaveBeenLastCalledWith(0, 1234);
  });
});

it('結果を開き直してすぐ解説を開いても、読み込みの間、結果の画面を消さない', async () => {
  const user = userEvent.setup();
  const q = makeQuestion({ id: 'saa-1.1-t-001' });
  const files: Record<string, unknown> = makeContentFiles([q]);
  let finish = () => {};
  const waiting = new Promise<void>((ok) => { finish = ok; });
  setContentFetcher(async (path) => {
    if (path.includes('catalog')) await waiting;
    if (!(path in files)) throw new Error(`not found: ${path}`);
    return structuredClone(files[path]);
  });
  const now = Date.now();
  const session: PracticeSession = {
    id: 's', kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id], index: 1, createdAt: now, updatedAt: now, finishedAt: now,
    results: { [q.id]: { selected: ['a'], confidence: 'sure', correct: true, answerEventId: 'e', durationMs: 1 } },
  };
  await db.sessions.put(session);
  renderApp('/session/s');
  await user.click(await screen.findByText(/問 1（タスク/));
  expect(await screen.findByText('読み込み中…')).toBeVisible();
  expect(screen.getByRole('heading', { name: '演習の結果' })).toBeVisible();
  await act(async () => finish());
  expect(await screen.findByText('選択肢ごとの理由')).toBeInTheDocument();
});

it('復習は、ボタンに出した数と同じ組の問題を出し、同じ日のうちは時間がたっても選び直さない', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(2026, 10, 4, 12));
  const user = userEvent.setup();
  const questions = [1, 2, 3].map((n) => makeQuestion({ id: `saa-1.1-t-00${n}` }));
  useFakeContent(makeContentFiles(questions));
  await db.events.add(answer(questions[0]!.id, false, { at: Date.now() - 5 * 86_400_000 }));
  // 選ぶたびに数が変わる場合をまねる
  let calls = 0;
  vi.spyOn(review, 'pickReviewQuestions').mockImplementation(() => ({
    picks: questions.slice(0, 1 + (calls++ % 3)).map((q) => ({ questionId: q.id, conceptId: '1.1-K1' })),
    noQuestion: [],
  }));
  renderApp('/review');
  const start = await screen.findByRole('button', { name: /問を復習する/ });
  const before = start.textContent;
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(start.textContent).toBe(before);
  let shown = 0;
  start.addEventListener('click', () => { shown = Number(/\d+/.exec(start.textContent!)![0]); });
  await user.click(start);
  await screen.findByText(`1 / ${shown} 問`);
  expect((await db.sessions.toArray())[0]!.questionIds).toHaveLength(shown);
});

it('ドリルは、全角と半角だけが違う同じ設計を選択肢に並べない', () => {
  const source = (n: number, cue: string, answer: string): DrillSource => ({ cue, answer, qualifier: 'cost', questionId: `q${n}` });
  const sources = [
    source(1, '配信を分けたい', 'SNS トピック＋SQS キュー'),
    source(2, '複数に配りたい', 'SNS トピック + SQS キュー'),
    source(3, '安く保管したい', 'S3 Glacier'),
    source(4, '共有したい', 'Amazon EFS'),
    source(5, '記録したい', 'AWS CloudTrail'),
  ];
  for (let seed = 0; seed < 30; seed++) {
    for (const item of buildDrill(sources, 5, mulberry32(seed))) {
      expect(item.choices.filter((c) => c.startsWith('SNS'))).toHaveLength(item.choices.some((c) => c.startsWith('SNS')) ? 1 : 0);
    }
  }
});

it('ドリルは、サービス名の頭の「Amazon」「AWS」の有無だけが違う同じ設計を、選択肢に並べない', () => {
  const source = (n: number, cue: string, answer: string): DrillSource => ({ cue, answer, qualifier: 'cost', questionId: `q${n}` });
  const sources = [
    source(1, 'ファイル共有のまま S3 に置きたい', 'S3 File Gateway'),
    source(2, '直近のデータは手元で読みたい', 'Amazon S3 File Gateway'),
    source(3, 'サーバーを管理したくない', 'Fargate'),
    source(4, 'コンテナだけを用意したい', 'AWS Fargate'),
    source(5, '共有したい', 'Amazon EFS'),
    source(6, '記録したい', 'AWS CloudTrail'),
  ];
  for (let seed = 0; seed < 30; seed++) {
    const items = buildDrill(sources, 6, mulberry32(seed));
    expect(items).toHaveLength(6);
    for (const item of items) {
      expect(item.choices).toContain(item.answer);
      expect(item.choices.filter((c) => c.endsWith('File Gateway'))).toHaveLength(1);
      expect(item.choices.filter((c) => c.endsWith('Fargate'))).toHaveLength(1);
    }
  }
});

it('試験日から決めた今日の目標は、今日解いても下がらない', async () => {
  const questions = Array.from({ length: 40 }, (_, i) => makeQuestion({ id: `saa-1.1-t-${String(i).padStart(3, '0')}` }));
  useFakeContent(makeContentFiles(questions));
  const exam = new Date();
  exam.setDate(exam.getDate() + 5); // 学習に使う日は 2 日なので、40 問なら 1 日 20 問
  const date = [exam.getFullYear(), String(exam.getMonth() + 1).padStart(2, '0'), String(exam.getDate()).padStart(2, '0')].join('-');
  await db.events.add(event('setting', { key: 'examDate', value: date }));
  renderApp('/');
  const today = within(await screen.findByRole('region', { name: '今日の学習' }));
  expect(today.getByText('0 / 20')).toBeInTheDocument();
  await db.events.bulkAdd(questions.slice(0, 10).map((q) => answer(q.id, true, { at: Date.now() })));
  await waitFor(() => expect(today.getByText('10 / 20')).toBeInTheDocument());
});

it('途中の演習があるときは、書き出せないことを、書き出しとリセットの前に伝える', async () => {
  const user = userEvent.setup();
  useFakeContent(makeContentFiles([]));
  const session: PracticeSession = { id: 's1', kind: 'practice', mode: 'practice', title: '演習', questionIds: ['q1'], index: 0, results: {}, createdAt: 1, updatedAt: 1 };
  await db.sessions.put(session);
  renderApp('/settings');
  const backup = await screen.findByRole('region', { name: '書き出し・読み込み' });
  await waitFor(() => expect(backup).toHaveTextContent('途中の演習 1 回は、ファイルに入りません'));
  const reset = screen.getByRole('region', { name: 'リセット' });
  await user.click(within(reset).getByRole('button', { name: /すべての記録を消す/ }));
  expect(reset).toHaveTextContent('途中の演習 1 回は、ファイルに入りません');
});

it('0 時をまたいで評価したカードも、その日の新しいカードの上限に数える', async () => {
  const user = userEvent.setup();
  const cards = [1, 2, 3].map((n) => ({ id: `card-${n}`, front: `表 ${n}`, back: `裏 ${n}`, services: [], status: 'verified' }));
  useFakeContent(makeContentFiles([], { flashcards: [{ deck: 'd', title: '選び分け', cards }] }));
  await db.events.add(event('setting', { key: 'newCardsPerDay', value: 1 }));
  const midnight = new Date().setHours(24, 0, 0, 0);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 8000);
  renderApp('/flashcards');
  await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
  clock.mockReturnValue(midnight + 5000);
  await user.click(screen.getByRole('button', { name: /普通/ }));
  expect(await screen.findByText(/今日のカードは終わりました/)).toBeInTheDocument();
});
