import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { HashRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { setContentFetcher } from '../content/loader';
import { db } from '../db/db';
import { matchesQuery } from '../domain/search';
import type { MockSession, PracticeSession } from '../domain/session';
import { StudyProvider } from '../state/study';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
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

/** name のファイルの読み込みだけを、finish を呼ぶまで待たせる */
function holdFile(name: string, contents: Record<string, unknown>) {
  let finish = () => {};
  const waiting = new Promise<void>((ok) => { finish = ok; });
  setContentFetcher(async (path) => {
    if (path === name) await waiting;
    if (!(path in contents)) throw new Error(`not found: ${path}`);
    return structuredClone(contents[path]);
  });
  return () => act(async () => finish());
}

describe('開いた解説を残して再読み込みした結果', () => {
  async function reopen(y: { now: number }) {
    await db.sessions.put(finished);
    sessionStorage.setItem('practice:s1/summary:default', JSON.stringify({ y: 900, open: [ids[1]] }));
    const finish = holdFile('lessons.json', files);
    // 解説が出るまでは画面が短く、300 までしか動かない
    let height = 300;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y.now);
    vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, to: number) => { y.now = Math.min(to, height); }) as typeof window.scrollTo);
    open('/session/s1');
    expect(await screen.findByText('0 / 2 問正解')).toBeVisible();
    expect(screen.getByRole('link', { name: '戻る' })).toBeVisible();
    expect(screen.getByText('読み込み中…')).toBeVisible();
    return { show: async () => { height = 2000; await finish(); await screen.findByText('選択肢ごとの理由'); } };
  }

  it('解説を読む間も結果を出し、解説が出てから元の位置に合わせる', async () => {
    const y = { now: 0 };
    const { show } = await reopen(y);
    expect(y.now).toBe(300);
    // 解説が伸びると、ブラウザーが見えている行に合わせて位置をずらす
    y.now = 1700;
    await show();
    expect(y.now).toBe(900);
  });

  it('待つ間に利用者が動かしていたら、位置を変えない', async () => {
    const y = { now: 0 };
    const { show } = await reopen(y);
    y.now = 50;
    window.dispatchEvent(new Event('scroll'));
    await show();
    expect(y.now).toBe(50);
  });
});

it('コースをあとから読み終えても、本文の確認問題のボタンにフォーカスを残す', async () => {
  const course = { stages: [{ id: 's', title: '段階', units: [{ id: 'u01', order: 1, title: 'アクセス管理', items: [{ kind: 'lesson', ref: lesson.id }] }] }] };
  const finish = holdFile('course.json', makeContentFiles(questions, {
    course, lessons: [lesson], [`lesson:${lesson.id}`]: { id: lesson.id, body: `- \`${ids[0]}\`` },
  }));
  open(`/lessons/${lesson.id}`);
  const button = await screen.findByRole('button', { name: new RegExp(`${ids[0]}.*解く`) });
  button.focus();
  await finish();
  expect(await screen.findByRole('link', { name: /学習コースで続ける/ })).toBeVisible();
  expect(button).toHaveFocus();
});

describe('模試の結果', () => {
  const result = (over = {}) => event('mock-result', {
    sessionId: 'm', kind: 'random', questionIds: ids, answered: 1, correct: 1, total: 2, startedAt: 1, elapsedMs: 1, timeLimitMs: 600_000, ...over,
  });

  it('答えた問題のフラグは提出したときの記録に従い、未回答だけを端末のフラグで補う', async () => {
    await db.events.bulkAdd([{ ...answer(ids[0]!, true, { sessionId: 'm', mode: 'mock' }), flagged: false }, result()]);
    const taken: MockSession = {
      id: 'm', kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: ids, index: 0, answers: {}, confidence: {},
      flags: { [ids[0]!]: true, [ids[1]!]: true }, timeSpent: {}, startedAt: 1, timeLimitMs: 600_000, createdAt: 1, updatedAt: 1, finishedAt: 2,
    };
    await db.sessions.put(taken);
    open('/mock/result/m');
    expect(await screen.findByRole('radio', { name: 'フラグ（1）' })).toBeVisible();
    expect(screen.getAllByLabelText('見直しフラグ')).toHaveLength(1);
  });

  it('前の版が控えた絞り込みも引き継ぐ', async () => {
    await db.events.bulkAdd([answer(ids[0]!, true, { sessionId: 'm', mode: 'mock' }), result()]);
    sessionStorage.setItem('mock-result:m:default', JSON.stringify({ filter: 'unanswered', open: [], y: 400 }));
    open('/mock/result/m');
    expect(await screen.findByRole('radio', { name: /未回答/ })).toBeChecked();
  });
});

it('開発時の二重のエフェクトでも、戻った解説を頭へ動かさない', async () => {
  const answered: PracticeSession = { ...session, results: { [ids[0]!]: wrong } };
  await db.sessions.put(answered);
  sessionStorage.setItem(`practice:s1/${ids[0]}:default`, JSON.stringify({ y: 700, open: [] }));
  const scroll = vi.spyOn(window, 'scrollTo');
  window.history.replaceState(null, '', '#/session/s1');
  render(<StrictMode><StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider></StrictMode>);
  await screen.findByText('選択肢ごとの理由');
  expect(scroll).toHaveBeenLastCalledWith(0, 700);
});

it('デッキを替えてすぐ開いた答えを、URL が届いたあとも開いておく', async () => {
  const card = (id: string) => ({ id, front: `表 ${id}`, back: `裏 ${id}`, services: [], status: 'verified' });
  useFakeContent(makeContentFiles([], { flashcards: [
    { deck: 'a', title: 'A', cards: [card('a1')] }, { deck: 'b', title: 'B', cards: [card('b1')] },
  ] }));
  open('/flashcards?deck=a');
  await screen.findByText('表 a1');
  await act(async () => {
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'デッキ' });
    // URL の反映（transition）を待たずに、続けて押す
    flushSync(() => { fireEvent.change(select, { target: { value: 'b' } }); });
    flushSync(() => { fireEvent.click(screen.getByRole('button', { name: /答えを見る/ })); });
  });
  await waitFor(() => expect(window.location.hash).toContain('deck=b'));
  expect(screen.getByText('裏 b1')).toBeVisible();
});
