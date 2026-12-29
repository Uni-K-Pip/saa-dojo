import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { setContentFetcher } from '../content/loader';
import { db } from '../db/db';
import { matchesQuery } from '../domain/search';
import type { PracticeSession } from '../domain/session';
import { StudyProvider } from '../state/study';
import { event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { resetDb, useFakeContent } from '../test/render';

const questions = [1, 2].map((n) => makeQuestion({ id: `saa-1.1-t-00${n}` }));
const ids = questions.map((q) => q.id);
const lesson = {
  id: 'lesson-1.1-iam', title: '権限の基本', domain: 1, taskStatement: '1.1', order: 1,
  knowledgeRefs: ['1.1-K1'], services: [], estimatedMinutes: 5, questionIds: ids, checkIds: [], status: 'verified',
};
const files = makeContentFiles(questions, { lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: '権限の説明です。' } });
const wrong = { selected: ['b'], confidence: 'sure' as const, correct: false, answerEventId: 'e', durationMs: 1 };
const session: PracticeSession = {
  id: 's1', kind: 'practice', mode: 'practice', title: '演習', questionIds: ids, index: 0, results: {}, createdAt: 1, updatedAt: 1,
};
const finished: PracticeSession = { ...session, index: 2, finishedAt: 2, results: Object.fromEntries(ids.map((id) => [id, wrong])) };

beforeEach(async () => {
  sessionStorage.clear();
  await resetDb();
  useFakeContent(files);
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function open(path: string) {
  window.history.replaceState(null, '', `#${path}`);
  return render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
}
const go = (delta: number) => act(async () => {
  const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
  window.history.go(delta);
  await popped;
});
const toSettings = () => press(within(screen.getByRole('banner')).getByRole('link', { name: '設定' }));
// 押した先で読み込みを待つので、待てる act の中で押す
const press = (el: HTMLElement) => act(async () => el.click());
const toHome = () => press(screen.getAllByRole('link', { name: 'ホーム' })[0]!);
async function answerOne(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('radio', { name: /誤りの選択肢1/ }));
  await user.click(screen.getByRole('radio', { name: 'たぶん' }));
  await user.click(screen.getByRole('button', { name: '回答する' }));
}
const opened = () => [...document.querySelectorAll<HTMLDetailsElement>('details[data-question]')].map((d) => d.open);

it('解説の材料を読めなくても、答えた記録と「次の問題へ」を残し、再試行で解説を出す', async () => {
  const user = userEvent.setup();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  setContentFetcher(async (path) => {
    if (broken && path === 'lessons.json') throw new Error('通信できません');
    if (!(path in files)) throw new Error(`not found: ${path}`);
    return structuredClone((files as Record<string, unknown>)[path]);
  });
  await db.sessions.put(session);
  open('/session/s1');
  await answerOne(user);
  expect(await screen.findByRole('alert')).toHaveTextContent('不正解（回答は記録しました）。解説を読み込めませんでした。');
  expect(screen.getByRole('heading', { name: '演習' })).toBeVisible();
  expect(await db.events.toArray()).toMatchObject([{ type: 'answer', questionId: ids[0] }]);
  broken = false;
  await press(screen.getByRole('button', { name: '再試行' }));
  expect(await screen.findByText('選択肢ごとの理由')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '次の問題へ' }));
  expect(await screen.findByText('2 / 2 問')).toBeVisible();
});

it('途中でやめてホームから再開しても、結果と解き直しの結果から元のレッスンに戻れる', async () => {
  const user = userEvent.setup();
  open(`/lessons/${lesson.id}`);
  await user.click(await screen.findByRole('button', { name: '確認問題を解く（2 問）' }));
  await screen.findByText('1 / 2 問');
  await toHome();
  await user.click(await screen.findByRole('link', { name: '再開' }));
  await answerOne(user);
  await user.click(await screen.findByRole('button', { name: '次の問題へ' }));
  await screen.findByText('2 / 2 問');
  await answerOne(user);
  await user.click(await screen.findByRole('button', { name: '結果を見る' }));
  expect(await screen.findByRole('link', { name: 'レッスンに戻る' })).toHaveAttribute('href', `#/lessons/${lesson.id}`);
  await user.click(screen.getByRole('button', { name: /解き直す/ }));
  await screen.findByRole('heading', { name: /解き直し/ });
  expect(await db.sessions.toArray()).toMatchObject([{ backTo: `/lessons/${lesson.id}` }, { backTo: `/lessons/${lesson.id}` }]);
});

it('「一覧から外す」を押したあとに続きを解くと、また再開の一覧に出る', async () => {
  const user = userEvent.setup();
  await db.sessions.put(session);
  open('/session/s1');
  await screen.findByText('1 / 2 問');
  await toHome();
  await user.click(await screen.findByRole('button', { name: /一覧から外す$/ }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: '続きから再開' })).toBeNull());
  await go(-1);
  await answerOne(user);
  await screen.findByText('選択肢ごとの理由');
  await toHome();
  expect(await screen.findByRole('heading', { name: '続きから再開' })).toBeVisible();
  await user.click(screen.getByRole('link', { name: '再開' }));
  await user.click(await screen.findByRole('button', { name: '次の問題へ' }));
  await screen.findByText('2 / 2 問');
  expect((await db.sessions.get('s1'))!.finishedAt).toBeUndefined();
});

describe('結果の位置と開いた解説', () => {
  it('解き直しの結果からブラウザーで戻ると、前の結果で開いていた解説だけが開いている', async () => {
    const user = userEvent.setup();
    await db.sessions.bulkPut([finished, { ...finished, id: 's2' }]);
    open('/session/s1');
    await user.click(await screen.findByText(/問 1（タスク/));
    await screen.findByText('選択肢ごとの理由');
    const first = window.history.state?.key ?? 'default';
    await act(async () => { window.location.hash = '#/session/s2'; });
    await waitFor(() => expect(opened()).toEqual([false, false]));
    await user.click(screen.getByText(/問 2（タスク/));
    await waitFor(() => expect(opened()).toEqual([false, true]));
    await go(-1);
    await waitFor(() => expect(opened()).toEqual([true, false]));
    expect(JSON.parse(sessionStorage.getItem(`practice:s1/summary:${first}`)!)).toMatchObject({ open: [ids[0]] });
  });

  it('「戻る」で離れるときは、ブラウザーが位置を動かす前の位置を控える', async () => {
    await db.sessions.put(finished);
    open('/session/s1');
    await screen.findByText(/問 1（タスク/);
    await toSettings();
    await screen.findByRole('heading', { name: '設定', level: 1 });
    await go(-1);
    await screen.findByText(/問 1（タスク/);
    let y = 1234;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    // 画面が替わる前に、ブラウザーが移った先の位置へ動かす
    window.addEventListener('popstate', () => { y = 7; }, { once: true });
    await go(1);
    await screen.findByRole('heading', { name: '設定', level: 1 });
    const scroll = vi.spyOn(window, 'scrollTo');
    await go(-1);
    await screen.findByText(/問 1（タスク/);
    expect(scroll).toHaveBeenLastCalledWith(0, 1234);
  });

  it('再読み込みのあとは、前に離れたときではなく、直前の位置と解説に戻す', async () => {
    const user = userEvent.setup();
    await db.sessions.put(finished);
    const first = open('/session/s1');
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    await screen.findByText(/問 1（タスク/);
    await toSettings();
    await screen.findByRole('heading', { name: '設定', level: 1 });
    await go(-1);
    await user.click(await screen.findByText(/問 2（タスク/));
    await screen.findByText('選択肢ごとの理由');
    y = 900;
    window.dispatchEvent(new Event('pagehide'));
    // 再読み込みでは後始末が走らないので、控えを残したまま開き直す
    const kept = { ...sessionStorage };
    first.unmount();
    sessionStorage.clear();
    for (const [k, v] of Object.entries(kept)) sessionStorage.setItem(k, v);
    const scroll = vi.spyOn(window, 'scrollTo');
    render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
    await screen.findByText('選択肢ごとの理由');
    expect(opened()).toEqual([false, true]);
    expect(scroll).toHaveBeenLastCalledWith(0, 900);
  });
});

it('1 日の上限まで始めたあとは、「戻る」で前の新しいカードを出さない', async () => {
  const user = userEvent.setup();
  const card = (id: string) => ({ id, front: `表 ${id}`, back: `裏 ${id}`, services: [], status: 'verified' });
  useFakeContent(makeContentFiles([], { flashcards: [
    { deck: 'a', title: 'A', cards: [card('a1')] }, { deck: 'b', title: 'B', cards: [card('b1')] },
  ] }));
  await db.events.add(event('setting', { key: 'newCardsPerDay', value: 1 }));
  open('/flashcards?deck=a');
  await screen.findByText('表 a1');
  await toSettings();
  await screen.findByRole('heading', { name: '設定', level: 1 });
  await act(async () => { window.location.hash = '#/flashcards?deck=b'; });
  await user.click(await screen.findByRole('button', { name: /答えを見る/ }));
  await user.click(screen.getByRole('button', { name: /普通/ }));
  await screen.findByText(/今日のカードは終わりました/);
  await go(-2);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'デッキ' })).toHaveValue('a'));
  expect(screen.getByText(/今日のカードは終わりました/)).toBeVisible();
  expect(screen.queryByText('表 a1')).toBeNull();
});

it('語の末尾の長音は、残りが 3 文字以上のときだけ落として探す', () => {
  expect(matchesQuery('クエリの結果', 'クエリー')).toBe(true);
  expect(matchesQuery('メモリを増やす', 'メモリー')).toBe(true);
  expect(matchesQuery('暗号化するときの設定', 'キー')).toBe(false);
  expect(matchesQuery('コピペ', 'コピー')).toBe(false);
});
