import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushSync } from 'react-dom';
import { HashRouter } from 'react-router';
import { AppRoutes } from '../App';
import type { FlashcardDeck, ServiceEntry } from '../content/types';
import { db } from '../db/db';
import type { MockSession, PracticeSession } from '../domain/session';
import { dismissPracticeSession } from '../state/sessions';
import { StudyProvider } from '../state/study';
import { answer, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

beforeEach(resetDb);
afterEach(() => {
  vi.restoreAllMocks();
});

it('未達の条件はホームでも詳細でも 99% までで、達成して初めて 100% になる', async () => {
  const user = userEvent.setup();
  // ドメイン 1 は 16/23 正解で 70% 未満。他の 3 つは達成し、平均の達成度は丸めると 100%。
  const first = Array.from({ length: 24 }, (_, i) => makeQuestion({ id: `saa-1.1-t-${i}` }));
  const others = [2, 3, 4].map((d) => makeQuestion({ id: `saa-${d}.1-t-001` }));
  useFakeContent(makeContentFiles([...first, ...others]));
  await db.events.bulkAdd([
    ...first.slice(0, 23).map((q, i) => answer(q.id, i < 16)),
    ...others.map((q) => answer(q.id, true)),
  ]);
  renderApp('/');
  const home = await screen.findByRole('region', { name: '合格準備度' });
  const label = /すべてのドメインで、難易度/;
  expect(within(home).getByText(label).closest('li')).toHaveTextContent(/未達.*99%/);
  await user.click(within(home).getByRole('link', { name: '詳しく見る' }));
  const bar = await screen.findByRole('progressbar', { name: label });
  expect(bar.closest('li')).toHaveTextContent(/未達.*99%/);
  expect(bar).toHaveAttribute('aria-valuenow', '99');
  expect(bar.firstElementChild).toHaveStyle({ width: '99%' });
  await db.events.add(answer(first[23]!.id, true));
  await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '100'));
  expect(bar.closest('li')).toHaveTextContent(/達成.*100%/);
  expect(bar.firstElementChild).toHaveStyle({ width: '100%' });
});

it('弱点分析は演習に出せる行だけに演習リンクを出し、図鑑は残す', async () => {
  const service: ServiceEntry = { id: 'iam', name: 'AWS IAM', aliases: [], category: 'セキュリティ', source: 'inScope' };
  const mock = makeQuestion({ id: 'saa-1.1-t-001', pool: 'mockA', qualifier: 'security', services: [service.name] });
  const shared = makeQuestion({ id: 'saa-2.1-t-001', pool: 'mockB' });
  const practice = makeQuestion({ id: 'saa-2.1-t-002' });
  const basics = makeQuestion({ id: 'saa-basics-t-001', domain: 0, pool: 'basics', services: ['Amazon EC2'], qualifier: 'performance' });
  useFakeContent(makeContentFiles([mock, shared, practice, basics], { services: [service] }));
  await db.events.bulkAdd([answer(mock.id, false), answer(shared.id, true), answer(basics.id, false)]);
  renderApp('/analysis');
  await screen.findByRole('heading', { name: '判断軸別' });
  const row = (name: string | RegExp) => within(screen.getByRole('row', { name }));
  expect(row(/AWS IAM/).getByRole('link', { name: 'AWS IAM の図鑑' })).toHaveAttribute('href', '/services/iam');
  for (const name of [/AWS IAM/, /Amazon EC2/, /セキュリティ/, /性能/, /1\.1 タスク/, /基礎講座/]) {
    expect(row(name).queryByRole('link', { name: '演習' })).not.toBeInTheDocument();
  }
  expect(row(/Amazon S3/).getByRole('link', { name: '演習' })).toHaveAttribute('href', '/practice?services=Amazon+S3');
  expect(row(/コスト/).getByRole('link', { name: '演習' })).toHaveAttribute('href', '/practice?qualifiers=cost');
  expect(row(/2\.1 タスク/).getByRole('link', { name: '演習' })).toHaveAttribute('href', '/practice?tasks=2.1');
});

describe('続きから再開', () => {
  const q = makeQuestion({ id: 'saa-1.1-t-001' });
  const start = new Date(2026, 11, 30, 14, 5).getTime();
  const practice = (id: string, minutes: number): PracticeSession => ({
    id, kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id], index: 0, results: {},
    createdAt: start + minutes * 60_000, updatedAt: start + (minutes + 10) * 60_000,
  });
  const mockSession: MockSession = {
    id: 'm', kind: 'mock', mockKind: 'random', title: '模試', questionIds: [q.id], index: 0,
    answers: {}, confidence: {}, flags: {}, timeSpent: {}, startedAt: start, timeLimitMs: 600_000,
    createdAt: start + 60_000, updatedAt: start + 11 * 60_000,
  };
  beforeEach(() => useFakeContent(makeContentFiles([q])));

  it('別の画面で終了済みの演習や模試には書き込まない', async () => {
    const finished = { ...practice('done', -1), finishedAt: start };
    await db.sessions.bulkPut([finished, mockSession]);
    const put = vi.spyOn(db.sessions, 'put');
    await dismissPracticeSession(finished.id);
    await dismissPracticeSession(mockSession.id);
    expect(put).not.toHaveBeenCalled();
    expect(await db.sessions.get(finished.id)).toEqual(finished);
    expect(await db.sessions.get(mockSession.id)).toEqual(mockSession);
  });

  it('日時で同名の演習を見分け、選んだ回だけを外して次の行を表示する。回答と模試は残す', async () => {
    const user = userEvent.setup();
    const saved = answer(q.id, true, { sessionId: 'p1' });
    const session = practice('p1', 0);
    session.results[q.id] = { selected: ['a'], correct: true, confidence: 'maybe', durationMs: 1000, answerEventId: saved.eventId };
    await db.events.add(saved);
    await db.sessions.bulkPut([session, practice('p2', -1), practice('p3', -2), mockSession]);
    renderApp('/');
    const resume = within(await screen.findByRole('region', { name: '続きから再開' }));
    expect(resume.getAllByRole('listitem')).toHaveLength(3);
    expect(resume.getByText('ほか 1 件')).toBeVisible();
    expect(resume.queryByText('12/30 14:03 に開始')).not.toBeInTheDocument();
    const mock = within(resume.getByText('12/30 14:06 に開始').closest('li')!);
    expect(mock.queryByRole('button')).not.toBeInTheDocument();
    expect(mock.getByRole('link', { name: '再開' })).toHaveAttribute('href', '/mock/session/m');
    const selected = resume.getByText('12/30 14:05 に開始');
    expect(selected).toHaveClass('small', 'muted');
    const remove = within(selected.closest('li')!).getByRole('button', { name: '演習（12/30 14:05 に開始）を一覧から外す' });
    const before = Date.now();
    await user.click(remove);
    expect(await resume.findByText('12/30 14:03 に開始')).toBeVisible();
    expect(selected).not.toBeInTheDocument();
    expect(resume.queryByText(/ほか/)).not.toBeInTheDocument();
    await waitFor(() => expect(resume.getByRole('heading')).toHaveFocus());
    const finished = await db.sessions.get('p1');
    expect(finished).toMatchObject({ results: session.results });
    expect(finished!.finishedAt).toBeGreaterThanOrEqual(before);
    expect(finished!.finishedAt).toBeLessThanOrEqual(Date.now());
    expect(await db.events.toArray()).toEqual([saved]);
  });

  it('保存失敗を知らせ、再試行で最後の行を外すとホームの見出しに戻る', async () => {
    const user = userEvent.setup();
    await db.sessions.put(practice('last', 0));
    renderApp('/');
    const resume = await screen.findByRole('region', { name: '続きから再開' });
    const remove = within(resume).getByRole('button', { name: /^演習（.+ に開始）を一覧から外す$/ });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new Error('保存失敗'));
    await user.click(remove);
    expect(await within(resume).findByRole('alert')).toHaveTextContent('一覧から外せませんでした。もう一度お試しください。');
    expect((await db.sessions.get('last'))?.finishedAt).toBeUndefined();
    expect(remove).toBeEnabled();
    await user.click(remove);
    await waitFor(() => expect(resume).not.toBeInTheDocument());
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveFocus();
  });
});

it('ドリルは開始・次問・結果で先頭へ移動し、選択だけでは動かない', async () => {
  const user = userEvent.setup();
  useFakeContent(makeContentFiles([1, 2, 3, 4].map((i) => makeQuestion({ id: `saa-1.1-t-${i}`, keyPoints: [`条件 ${i} → 設計 ${i}`] }))));
  renderApp('/drill');
  const start = await screen.findByRole('button', { name: '4 問で始める' });
  const scroll = vi.spyOn(window, 'scrollTo');
  await user.click(start);
  for (let i = 1; i <= 4; i++) {
    expect(screen.getByText(`${i} / 4 問`)).toBeVisible();
    expect(scroll).toHaveBeenCalledWith(0, 0);
    expect(within(screen.getByRole('group', { name: '選択肢' })).getAllByRole('button')[0]).toHaveFocus();
    scroll.mockClear();
    await user.keyboard('1');
    const next = screen.getByRole('button', { name: i === 4 ? '結果を見る' : '次へ' });
    expect(next).toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
    await user.click(next);
  }
  expect(screen.getByRole('heading', { name: '判断軸ドリルの結果' })).toBeVisible();
  expect(scroll).toHaveBeenCalledWith(0, 0);
  await waitFor(async () => expect(await db.events.count()).toBe(1));
});

describe('フラッシュカードのデッキ', () => {
  const flashcards: FlashcardDeck[] = ['network', 'storage'].map((deck, i) => ({
    deck, title: i ? 'ストレージ' : 'ネットワーク', createdBy: 't',
    cards: [{ id: `fc-${deck}`, front: i ? '保管先は？' : '経路は？', back: '答え', services: [], tags: [], taskStatements: [], status: 'verified' }],
  }));
  beforeEach(() => useFakeContent(makeContentFiles([], { flashcards })));
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  const go = (delta: number) => act(async () => {
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    window.history.go(delta);
    await popped;
  });

  it('デッキをすぐに切り替え、履歴を増やさず URL を更新する。メニュー・戻る・進むでも表示を合わせる', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '#/flashcards');
    render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
    const select = await screen.findByRole('combobox', { name: 'デッキ' });
    const length = window.history.length;
    // ルーターの更新が届く前の、同期的な描画で確認する。
    act(() => {
      flushSync(() => fireEvent.change(select, { target: { value: 'storage' } }));
      expect(select).toHaveValue('storage');
      expect(screen.getByText('保管先は？')).toBeVisible();
    });
    expect(window.location.hash).toBe('#/flashcards?deck=storage');
    expect(window.history.length).toBe(length);
    await user.click(screen.getByRole('link', { name: 'フラッシュカード' }));
    expect(select).toHaveValue('');
    expect(screen.getByText('経路は？')).toBeVisible();
    await go(-1);
    expect(select).toHaveValue('storage');
    expect(screen.getByText('保管先は？')).toBeVisible();
    await go(1);
    expect(select).toHaveValue('');
    expect(screen.getByText('経路は？')).toBeVisible();
    await user.selectOptions(select, 'storage');
    await user.selectOptions(select, '');
    expect(window.location.hash).toBe('#/flashcards');
    expect(window.history.length).toBe(length + 1);
  });

  it.each([['storage', 'storage', '保管先は？'], ['unknown', '', '経路は？']])('URL の deck=%s で開く', async (param, value, front) => {
    renderApp(`/flashcards?deck=${param}`);
    expect(await screen.findByRole('combobox', { name: 'デッキ' })).toHaveValue(value);
    expect(screen.getByText(front)).toBeVisible();
  });

  it('デッキを替えてすぐメニューから開き直しても、最後の移動先に合わせる', async () => {
    renderApp('/flashcards');
    const select = await screen.findByRole('combobox', { name: 'デッキ' });
    const menu = screen.getByRole('link', { name: 'フラッシュカード' });
    act(() => {
      flushSync(() => fireEvent.change(select, { target: { value: 'storage' } }));
      expect(screen.getByText('保管先は？')).toBeVisible();
      fireEvent.click(menu);
    });
    expect(select).toHaveValue('');
    expect(screen.getByText('経路は？')).toBeVisible();
  });
});
