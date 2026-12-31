import { StrictMode } from 'react';
import Dexie from 'dexie';
import { MemoryRouter } from 'react-router';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { db } from '../db/db';
import * as repo from '../db/repo';
import type { MockSession } from '../domain/session';
import * as sessions from '../state/sessions';
import { StudyProvider } from '../state/study';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const questions = [1, 2].map((i) => makeQuestion({ id: `saa-1.1-t-00${i}` }));
const [first, second] = questions.map((q) => q.id);
const elsewhere = 'この模試は、別の画面で開いています';
const lost = '別の画面で続けています';
const resume = { name: 'この画面で続ける' };
const correct = { name: /正しい選択肢/ };
const path = '/mock/session/m';

function mock(id = 'm'): MockSession {
  const now = Date.now();
  return {
    id, kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: [first, second], index: 0,
    answers: {}, confidence: {}, flags: {}, timeSpent: {},
    startedAt: now, timeLimitMs: 600_000, createdAt: now, updatedAt: now,
  };
}

// 引き継ぎは前の request を拒否する。保持中のコールバックは自動では終わらない。
function fakeLocks(notify = (revoke: () => void) => revoke(), beforeGrant?: () => Promise<void>) {
  const held = new Map<string, () => void>();
  const request = vi.fn(async (name: string, options: LockOptions, grant: LockGrantedCallback<Promise<void>>) => {
    const previous = held.get(name);
    if (previous && options.ifAvailable) return grant(null);
    if (previous) {
      if (!options.steal) throw new Error('引き継ぎの指定がありません');
      notify(previous);
    }
    let revoke!: () => void;
    const stolen = new Promise<never>((_, reject) => {
      revoke = () => reject(new DOMException('引き継ぎ', 'AbortError'));
    });
    held.set(name, revoke);
    try {
      if (beforeGrant) await beforeGrant();
      await Promise.race([stolen, grant({ name, mode: 'exclusive' })]);
    } finally {
      if (held.get(name) === revoke) held.delete(name);
    }
  });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  return { request, held };
}

beforeEach(async () => {
  await resetDb();
  useFakeContent(makeContentFiles(questions));
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks');
  vi.useRealTimers();
});

async function openBoth() {
  // jsdom の 2 画面は同じ文書を使う。もう一方の問題に移る前の焦点を画面ごとに控える。
  const focused = new Set<EventTarget | null>();
  const open = () => {
    const { container } = renderApp(path);
    container.addEventListener('focusin', (event) => focused.add(event.target));
    return within(container);
  };
  const a = open();
  await a.findByText('問 1 / 2');
  const b = open();
  await b.findByText(elsewhere);
  return { a, b, focused };
}

it('後の画面には案内だけを出し、引き継ぐたびに直前の答え・位置・印・自信度を読み直す', async () => {
  const user = userEvent.setup();
  fakeLocks();
  await db.sessions.put(mock());
  const { a, b, focused } = await openBoth();
  expect(b.getByText(elsewhere)).toHaveAttribute('role', 'status');
  expect(b.getByText(elsewhere)).toHaveFocus();
  expect(b.queryByRole('radio')).toBeNull();
  expect(b.queryByRole('timer')).toBeNull();
  await user.tab();
  expect(b.getByRole('button', resume)).toHaveFocus();
  await user.click(a.getByRole('button', { name: /次へ/ }));
  await a.findByText('問 2 / 2');
  await user.click(a.getByRole('radio', { name: '確信' }));
  await user.click(a.getByRole('button', { name: /フラグを付ける/ }));
  // 最後に押した答えが画面に反映されるのを待たずに引き継ぐ。
  act(() => {
    fireEvent.click(a.getByRole('radio', correct));
    fireEvent.click(b.getByRole('button', resume));
  });
  await b.findByText('問 2 / 2');
  expect(b.getByRole('radio', correct)).toBeChecked();
  expect(b.getByRole('radio', { name: '確信' })).toBeChecked();
  expect(b.getByRole('button', { name: /フラグを外す/ })).toHaveAttribute('aria-pressed', 'true');
  const notice = await a.findByText(lost);
  expect(notice).toHaveAttribute('role', 'status');
  expect(focused.has(notice)).toBe(true);
  expect(a.queryByRole('radio')).toBeNull();
  await user.click(b.getByRole('radio', { name: /誤りの選択肢1/ }));
  await user.click(a.getByRole('button', resume));
  expect(await a.findByRole('radio', { name: /誤りの選択肢1/ })).toBeChecked();
  expect(focused.has(await b.findByText(lost))).toBe(true);
});

it('別の回は同時に解ける', async () => {
  fakeLocks();
  await db.sessions.bulkPut([mock(), mock('other')]);
  const a = within(renderApp(path).container);
  const b = within(renderApp('/mock/session/other').container);
  fireEvent.click(await a.findByRole('button', { name: /次へ/ }));
  await a.findByText('問 2 / 2');
  expect(await b.findByText('問 1 / 2')).toBeVisible();
  expect(b.getByRole('radio', correct)).toBeEnabled();
});

it('取得の知らせが引き継ぎより遅れても、新しい画面がそのまま答えを保存できる', async () => {
  let grant!: () => void;
  let revoke!: () => void;
  const delay = new Promise<void>((resolve) => { grant = resolve; });
  const { request, held } = fakeLocks((notify) => { revoke = notify; }, vi.fn(async () => {}).mockReturnValueOnce(delay));
  await db.sessions.put(mock());
  const a = within(renderApp(path).container);
  await waitFor(() => expect(held.size).toBe(1));
  const b = within(renderApp(path).container);
  fireEvent.click(await b.findByRole('button', resume));
  await b.findByText('問 1 / 2');
  const owner = await db.sessions.get('m');
  await act(async () => grant());
  await a.findByText(/別の画面|問 1 \/ 2/);
  expect(await db.sessions.get('m')).toEqual(owner);
  expect(a.getByText(elsewhere)).toBeVisible();
  expect(request).toHaveBeenCalledTimes(3);
  await act(async () => revoke());
  fireEvent.click(b.getByRole('radio', correct));
  await waitFor(async () => expect(await db.sessions.get('m')).toMatchObject({ answers: { [first]: ['a'] } }));
});

it('引き継ぎの知らせが遅れても古い画面は書き込めず、問題ごとの時間は重ならない', async () => {
  let notify!: () => void;
  fakeLocks((revoke) => { notify = revoke; });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  await db.sessions.put(mock());
  const { a, b } = await openBoth();
  const update = vi.spyOn(sessions, 'updateSession');
  const saved = () => Promise.all(update.mock.results.map((r) => r.value));
  clock.mockReturnValue(start + 3000);
  act(() => { vi.advanceTimersByTime(3000); });
  await saved();
  expect(await db.sessions.get('m')).toMatchObject({ timeSpent: { [first]: 3000 } });
  clock.mockReturnValue(start + 4000);
  fireEvent.click(b.getByRole('button', resume));
  await b.findByText('問 1 / 2');
  const before = await db.sessions.get('m');
  clock.mockReturnValue(start + 5000);
  fireEvent.click(a.getByRole('radio', correct));
  fireEvent.click(a.getByRole('radio', { name: '確信' }));
  fireEvent.click(a.getByRole('button', { name: /フラグを付ける/ }));
  fireEvent.click(a.getByRole('button', { name: /次へ/ }));
  await saved();
  expect(await db.sessions.get('m')).toEqual(before);
  await act(async () => notify());
  expect(await a.findByText(lost)).toHaveFocus();
  clock.mockReturnValue(start + 6500);
  fireEvent.click(b.getByRole('button', { name: /次へ/ }));
  await b.findByText('問 2 / 2');
  clock.mockReturnValue(start + 8500);
  fireEvent.click(b.getByRole('button', { name: '見直しへ' }));
  await saved();
  expect(await db.sessions.get('m')).toMatchObject({ timeSpent: { [first]: 5500, [second]: 2000 } });
});

it('StrictMode、再読み込み、履歴からの復元で自分を別の画面とみなさない', async () => {
  const { request, held } = fakeLocks();
  await db.sessions.put(mock());
  const open = () => render(
    <StrictMode><StudyProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></StudyProvider></StrictMode>,
  );
  const original = open();
  await original.findByText('問 1 / 2');
  expect(request).toHaveBeenCalledTimes(1);
  original.unmount();
  const reopened = open();
  await reopened.findByText('問 1 / 2');
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
  await waitFor(() => expect(held.size).toBe(0));
  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  await reopened.findByText('問 1 / 2');
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls.every(([, options]) => options.ifAvailable && !options.steal)).toBe(true);
});

it('時間切れの提出は引き継いだ画面からの一度だけ', async () => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const session = mock();
  await db.sessions.put({ ...session, answers: { [first]: ['a'] } } as MockSession);
  const { a, b } = await openBoth();
  const record = vi.spyOn(repo, 'recordInSession');
  fireEvent.click(b.getByRole('button', resume));
  await a.findByText(lost);
  await b.findByText('問 1 / 2');
  vi.spyOn(Date, 'now').mockReturnValue(session.startedAt + session.timeLimitMs);
  act(() => { vi.advanceTimersByTime(1000); });
  await b.findByRole('heading', { name: /の結果/ });
  await a.findByRole('heading', { name: /の結果/ });
  expect(record).toHaveBeenCalledTimes(1);
  expect((await db.events.toArray()).filter((event) => event.type === 'mock-result')).toHaveLength(1);
});

it('時間切れの提出が保存待ちでも、定期保存や移動で最後の解答時間を失わない', async () => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const session: MockSession = { ...mock(), timeLimitMs: 2000, answers: { [first]: ['a'] } };
  await db.sessions.put(session);
  const page = within(renderApp(path).container);
  await page.findByText('問 1 / 2');
  const update = vi.spyOn(sessions, 'updateSession');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const save = repo.recordInSession;
  const record = vi.spyOn(repo, 'recordInSession').mockImplementationOnce(async (id, decide) => {
    await pending;
    await save(id, decide);
  });
  clock.mockReturnValue(start + 2000);
  act(() => { vi.advanceTimersByTime(2000); });
  expect(record).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(start + 3000);
  act(() => { vi.advanceTimersByTime(1000); });
  fireEvent.click(page.getByRole('button', { name: '見直し・提出' }));
  const saves = update.mock.calls.length;
  release();
  await page.findByRole('heading', { name: /の結果/ });
  expect(saves).toBe(0);
  expect(await db.events.where('type').equals('answer').first()).toMatchObject({ durationMs: 2000 });
});

it('定期保存が続けて失敗しても、次の保存と提出で不足した時間だけを補う', async () => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const session: MockSession = { ...mock(), answers: { [first]: ['a'] } };
  await db.sessions.put(session);
  const page = within(renderApp(path).container);
  await page.findByText('問 1 / 2');
  const update = vi.spyOn(sessions, 'updateSession');
  const full = new DOMException('容量不足', 'QuotaExceededError');
  const put = vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(full).mockRejectedValueOnce(full);
  const tick = async (elapsed: number) => {
    clock.mockReturnValue(start + elapsed);
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.allSettled(update.mock.results.map((r) => r.value));
    });
  };
  await tick(3000);
  await tick(6000);
  expect(page.getByRole('alert')).toHaveTextContent('保存できませんでした');
  expect((await db.sessions.get('m') as MockSession).timeSpent).toEqual({});
  await tick(9000);
  expect(page.queryByRole('alert')).toBeNull();
  expect(await db.sessions.get('m')).toMatchObject({ timeSpent: { [first]: 9000 } });
  put.mockRejectedValueOnce(full);
  clock.mockReturnValue(start + 10000);
  fireEvent.click(page.getByRole('button', { name: '見直し・提出' }));
  await page.findByRole('alert');
  clock.mockReturnValue(start + 12000);
  fireEvent.click(page.getByRole('button', { name: '提出する' }));
  fireEvent.click(page.getByRole('button', { name: '提出を確定する' }));
  await page.findByRole('heading', { name: /の結果/ });
  expect(await db.events.where('type').equals('answer').first()).toMatchObject({ durationMs: 10000 });
});

it('移動の保存に失敗したら、引き続き表示している問題の時間として残す', async () => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  await db.sessions.put(mock());
  const page = within(renderApp(path).container);
  const next = await page.findByRole('button', { name: /次へ/ });
  vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new DOMException('容量不足', 'QuotaExceededError'));
  clock.mockReturnValue(start + 1000);
  fireEvent.click(next);
  await page.findByRole('alert');
  expect(page.getByText('問 1 / 2')).toBeVisible();
  clock.mockReturnValue(start + 2500);
  fireEvent.click(next);
  await page.findByText('問 2 / 2');
  expect((await db.sessions.get('m') as MockSession).timeSpent).toEqual({ [first]: 2500 });
});

it('移動を保存したあと、画面が追いつく前に続けて失敗しても、次に出る問題の時間として残す', async () => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  await db.sessions.put({ ...mock(), answers: { [first]: ['a'], [second]: ['a'] } } as MockSession);
  const page = within(renderApp(path).container);
  const next = await page.findByRole('button', { name: /次へ/ });
  // 画面の読み直しだけを待たせる。保存の中の読み取りは待たせない。
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const get = db.sessions.get.bind(db.sessions);
  vi.spyOn(db.sessions, 'get').mockImplementation((async (id: string) => {
    if (!Dexie.currentTransaction) await pending;
    return get(id);
  }) as unknown as typeof db.sessions.get);
  const update = vi.spyOn(sessions, 'updateSession');
  const press = async (elapsed: number) => {
    clock.mockReturnValue(start + elapsed);
    fireEvent.click(next);
    await act(async () => { await Promise.allSettled(update.mock.results.map((r) => r.value)); });
  };
  await press(1000);
  const full = new DOMException('容量不足', 'QuotaExceededError');
  vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(full).mockRejectedValueOnce(full);
  await press(1100);
  await press(1200);
  expect(page.getByText('問 1 / 2')).toBeVisible();
  release();
  await page.findByText('問 2 / 2');
  clock.mockReturnValue(start + 6000);
  fireEvent.click(page.getByRole('button', { name: '見直し・提出' }));
  fireEvent.click(page.getByRole('button', { name: '提出する' }));
  fireEvent.click(page.getByRole('button', { name: '提出を確定する' }));
  await page.findByRole('heading', { name: /の結果/ });
  const answers = (await db.events.toArray()).filter((e) => e.type === 'answer');
  expect(Object.fromEntries(answers.map((e) => [e.questionId, e.durationMs]))).toEqual({ [first]: 1000, [second]: 5000 });
});

it.each([
  { hide: false, success: false, firstMs: 8000, secondMs: 0 },
  { hide: true, success: true, firstMs: 2990, secondMs: 4010 },
  { hide: true, success: false, firstMs: 7000, secondMs: 0 },
])('移動の保存待ちで定期保存の時刻を過ぎても解答時間がずれない（タブを隠す: $hide、移動成功: $success）', async ({ hide, success, firstMs, secondMs }) => {
  fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  await db.sessions.put({ ...mock(), answers: { [first]: ['a'], [second]: ['a'] } } as MockSession);
  const page = within(renderApp(path).container);
  const next = await page.findByRole('button', { name: /次へ/ });
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const save = sessions.updateSession;
  const update = vi.spyOn(sessions, 'updateSession').mockImplementationOnce(async (id, change) => {
    await pending;
    if (!success) throw new DOMException('容量不足', 'QuotaExceededError');
    return save(id, change);
  });

  clock.mockReturnValue(start + 2990);
  fireEvent.click(next);
  clock.mockReturnValue(start + 3000);
  act(() => { vi.advanceTimersByTime(3000); });
  if (hide) {
    clock.mockReturnValue(start + 4000);
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    clock.mockReturnValue(start + 5000);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
  }
  clock.mockReturnValue(start + 5500);
  await act(async () => {
    release();
    await Promise.allSettled(update.mock.results.map((r) => r.value));
  });
  expect(await page.findByText(`問 ${success ? 2 : 1} / 2`)).toBeVisible();

  clock.mockReturnValue(start + 6000);
  await act(async () => {
    vi.advanceTimersByTime(3000);
    await Promise.all(update.mock.results.slice(1).map((r) => r.value));
  });
  clock.mockReturnValue(start + 8000);
  fireEvent.click(page.getByRole('button', { name: '見直し・提出' }));
  fireEvent.click(page.getByRole('button', { name: '提出する' }));
  fireEvent.click(page.getByRole('button', { name: '提出を確定する' }));
  await page.findByRole('heading', { name: /の結果/ });
  const answers = (await db.events.toArray()).filter((e) => e.type === 'answer');
  expect(answers).toHaveLength(2);
  expect(Object.fromEntries(answers.map((e) => [e.questionId, e.durationMs]))).toEqual({ [first]: firstMs, [second]: secondMs });
});

it('受け持つ画面を閉じたあとに時間が切れても、案内中の画面は提出せず、次に開いたときに終了する', async () => {
  const { request, held } = fakeLocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const session = mock();
  await db.sessions.put(session);
  const original = renderApp(path);
  await original.findByText('問 1 / 2');
  const other = within(renderApp(path).container);
  await other.findByText(elsewhere);
  original.unmount();
  await request.mock.results[0]!.value;
  await waitFor(() => expect(held.size).toBe(0));
  const record = vi.spyOn(repo, 'recordInSession');
  vi.spyOn(Date, 'now').mockReturnValue(session.startedAt + session.timeLimitMs + 1000);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(other.getByText(elsewhere)).toBeVisible();
  expect((await db.sessions.get('m'))?.finishedAt).toBeUndefined();
  expect(record).not.toHaveBeenCalled();
  const next = within(renderApp(path).container);
  expect(await next.findByText(/採点せずに終了しました/)).toBeVisible();
  expect(await other.findByText(/採点せずに終了しました/)).toBeVisible();
  expect(record).toHaveBeenCalledTimes(1);
  expect(await db.events.count()).toBe(0);
});
