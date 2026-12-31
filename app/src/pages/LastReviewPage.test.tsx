import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { getAllEvents, getDeviceId, mergeEvents } from '../db/repo';
import { makeBackup, parseBackup } from '../domain/backup';
import { modeForKind } from '../domain/mock';
import { createMockSession, updateSession } from '../state/sessions';
import type { MockSession } from '../domain/session';
import { answer, event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

beforeEach(async () => {
  await resetDb();
  sessionStorage.clear();
});

const flag = (questionId: string, flagged = true) => event('flag', { questionId, flagged });
const question = (id: string, point: string) => makeQuestion({ id, keyPoints: [point] });

it('メニューの復習の隣から開き、前回まちがいとフラグを切り替える。重なりは 1 問、同じ要点は 1 回だけ', async () => {
  const user = userEvent.setup();
  const wrong = makeQuestion({ id: 'saa-1.1-t-001', keyPoints: ['共通', '誤答の要点', '共通'], lessonRefs: ['a', 'b'] });
  const flagged = makeQuestion({ id: 'saa-2.1-t-001', keyPoints: ['共通', 'フラグの要点'] });
  const both = question('saa-1.2-t-001', '両方の要点');
  const corrected = question('saa-1.1-t-002', '正解し直した');
  useFakeContent(makeContentFiles([flagged, both, wrong, corrected], {
    lessons: [{ id: 'a', title: '権限を決める' }, { id: 'b', title: 'もう一つのレッスン' }],
  }));
  await db.events.bulkAdd([
    answer(wrong.id, false), flag(flagged.id), answer(both.id, false), flag(both.id),
    answer(corrected.id, false), answer(corrected.id, true), flag(corrected.id), flag(corrected.id, false),
    answer('教材から外れた問題', false), flag('教材から外れた問題'),
  ]);
  renderApp('/menu');
  const menu = within(await screen.findByRole('main'));
  const link = await menu.findByRole('link', { name: '直前の見直し' });
  expect(link.closest('li')?.previousElementSibling).toHaveTextContent('復習');
  await user.click(link);
  await screen.findByText('見直す問題 3 問');
  expect(screen.getAllByText('前回まちがい')).toHaveLength(2);
  expect(screen.getAllByText('フラグ')).toHaveLength(2);
  expect(screen.getAllByText('共通')).toHaveLength(1);
  expect(screen.queryByText('正解し直した')).toBeNull();
  expect(screen.queryByText(/問題文/)).toBeNull();
  expect(screen.getByRole('link', { name: '権限を決める' })).toHaveAttribute('href', '/lessons/a');
  expect(screen.queryByText('もう一つのレッスン')).toBeNull();
  expect(screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent?.slice(0, 3))).toEqual(['1.1', '1.2', '2.1']);
  expect(screen.getByRole('link', { name: 'この問題を解き直す（3 問）' })).toHaveAttribute('href', '/practice?statuses=wrong%2Cflagged&from=last-review');
  const mistakes = screen.getByRole('checkbox', { name: '間違えた問題', checked: true });
  const flags = screen.getByRole('checkbox', { name: 'フラグを付けた問題', checked: true });
  mistakes.focus();
  await user.keyboard(' ');
  expect(screen.getByText('見直す問題 2 問')).toBeInTheDocument();
  expect(screen.queryByText('誤答の要点')).toBeNull();
  expect(screen.getByText('共通')).toBeInTheDocument();
  expect(screen.getByText('両方の要点')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /解き直す/ })).toHaveAttribute('href', '/practice?statuses=flagged&from=last-review');
  await user.click(flags);
  expect(screen.getByText('見直す問題 0 問')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /解き直す/ })).toBeNull();
  await user.click(mistakes);
  expect(screen.queryByText('フラグの要点')).toBeNull();
  const retry = screen.getByRole('link', { name: 'この問題を解き直す（2 問）' });
  expect(retry).toHaveAttribute('href', '/practice?statuses=wrong&from=last-review');
  await user.click(retry);
  expect(await screen.findByRole('checkbox', { name: '前回誤答' })).toBeChecked();
  expect(screen.getByRole('button', { name: '2 問を解く' })).toBeEnabled();
});

it('基礎と提出した模試の誤答・フラグを読み、提出前の保留模試と進行中のランダム模試を伏せる', async () => {
  const basics = makeQuestion({ id: 'saa-basics-t-001', pool: 'basics', domain: 0, keyPoints: ['基礎の要点'] });
  const mock = ['誤答', '正解でフラグ', '未回答でフラグ', '未提出'].map((point, i) =>
    makeQuestion({ id: `saa-1.1-t-10${i}`, pool: 'mockA', keyPoints: [point] }));
  const random = question('saa-2.1-t-001', '進行中のランダム模試');
  useFakeContent(makeContentFiles([basics, ...mock, random]));
  const ids = mock.slice(0, 3).map((q) => q.id);
  const sessionId = await createMockSession({ mockKind: 'mockA', title: '模試', questionIds: ids, timeLimitMs: 1000 });
  await updateSession<MockSession>(sessionId, (s) => ({
    ...s, finishedAt: Date.now(), answers: { [ids[0]!]: ['b'], [ids[1]!]: ['a'] },
    flags: { [ids[1]!]: true, [ids[2]!]: true },
  }));
  await createMockSession({ mockKind: 'random', title: '演習から出す模試', questionIds: [random.id], timeLimitMs: 1000 });
  await db.events.bulkAdd([
    answer(basics.id, false, { mode: 'basics' }),
    answer(ids[0]!, false, { mode: 'mockA', sessionId }),
    { ...answer(ids[1]!, true, { mode: 'mockA', sessionId }), flagged: true },
    event('mock-result', { sessionId, kind: 'mockA', questionIds: ids, answered: 2, correct: 1, total: 3, elapsedMs: 1000 }),
    flag(mock[3]!.id), flag(random.id), answer(random.id, false),
  ]);
  renderApp('/last-review');
  await screen.findByText('見直す問題 4 問');
  for (const point of ['基礎の要点', '誤答', '正解でフラグ', '未回答でフラグ']) expect(screen.getByText(point)).toBeInTheDocument();
  expect(screen.queryByText('未提出')).toBeNull();
  expect(screen.queryByText('進行中のランダム模試')).toBeNull();
  expect(screen.queryByRole('link', { name: /解き直す/ })).toBeNull();
});

it('模試の提出よりあとに外したフラグだけを消す。模試だけの印は演習の解き直しに数えない', async () => {
  const kept = question('saa-1.1-t-001', '提出時に付けた印');
  const cleared = question('saa-1.1-t-002', '提出後に外した印');
  useFakeContent(makeContentFiles([kept, cleared]));
  await db.events.bulkAdd([
    flag(kept.id, false),
    { ...answer(kept.id, true, { mode: 'mock' }), flagged: true },
    { ...answer(cleared.id, true, { mode: 'mock' }), flagged: true },
    event('mock-result', { sessionId: 's1', kind: 'random', questionIds: [kept.id, cleared.id], answered: 2, correct: 2, total: 2, elapsedMs: 1000 }),
    flag(cleared.id, false),
  ]);
  renderApp('/last-review');
  await screen.findByText('提出時に付けた印');
  expect(screen.queryByText('提出後に外した印')).toBeNull();
  expect(screen.queryByRole('link', { name: /解き直す/ })).toBeNull();
});

it.each([[true, true], [false, true], [true, false], [false, false]])(
  '後から提出した模試で外した印を消し、演習の印は残す（初回に回答 %s、次の回に回答 %s）',
  async (firstAnswered, nextAnswered) => {
    const removed = question('saa-1.1-t-001', '今回外した印');
    const kept = question('saa-1.1-t-002', '演習で付けた印');
    const other = question('saa-1.1-t-003', '両方の回で正答');
    const ids = [removed.id, kept.id, other.id];
    useFakeContent(makeContentFiles([removed, kept, other]));
    await db.events.add(flag(kept.id));
    for (const [answered, flagged] of [[firstAnswered, true], [nextAnswered, false]] as const) {
      const sessionId = await createMockSession({ mockKind: 'random', title: '模試', questionIds: ids, timeLimitMs: 1000 });
      const answeredIds = answered ? ids : [other.id];
      await updateSession<MockSession>(sessionId, (s) => ({
        ...s, finishedAt: Date.now(), flags: { [removed.id]: flagged, [kept.id]: flagged },
        answers: Object.fromEntries(answeredIds.map((id) => [id, ['a']])),
      }));
      const answers = answeredIds.map((id) => ({
        ...answer(id, true, { mode: 'mock', sessionId }), flagged: flagged && id !== other.id,
      }));
      await db.events.bulkAdd([
        ...answers,
        event('mock-result', { sessionId, kind: 'random', questionIds: ids, answered: answers.length, correct: answers.length, total: 3, elapsedMs: 1000 }),
      ]);
    }
    renderApp('/last-review');
    await screen.findByText('見直す問題 1 問');
    expect(screen.queryByText('今回外した印')).toBeNull();
    expect(screen.getByText('演習で付けた印')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'この問題を解き直す（1 問）' })).toBeInTheDocument();
  },
);

it('模試の未回答で外した印は、書き出した記録を空の端末に読み込んでも戻らない', async () => {
  const removed = question('saa-1.1-t-001', '次の模試で外した印');
  const other = question('saa-1.1-t-002', '次の模試でも答えた問題');
  const ids = [removed.id, other.id];
  useFakeContent(makeContentFiles([removed, other]));
  for (const [id, flagged] of [[removed.id, true], [other.id, false]] as const) {
    const sessionId = await createMockSession({ mockKind: 'random', title: '模試', questionIds: ids, timeLimitMs: 1000 });
    await updateSession<MockSession>(sessionId, (s) => ({
      ...s, finishedAt: Date.now(), answers: { [id]: ['a'] }, flags: { [removed.id]: flagged },
    }));
    await db.events.bulkAdd([
      { ...answer(id, true, { mode: 'mock', sessionId }), flagged },
      event('mock-result', { sessionId, kind: 'random', questionIds: ids, answered: 1, correct: 1, total: 2, elapsedMs: 1000 }),
    ]);
  }
  const original = renderApp('/last-review');
  await screen.findByText('見直す問題 0 問');
  const exported = JSON.stringify(makeBackup(await getAllEvents(), await getDeviceId(), Date.now()));
  original.unmount();
  await resetDb();
  const imported = parseBackup(exported);
  if (!imported.ok) throw new Error(imported.error);
  expect(await mergeEvents(imported.events)).toBe(4);
  expect(await db.sessions.count()).toBe(0);
  renderApp('/last-review');
  expect(await screen.findByText(/^見直す問題 \d+ 問$/)).toHaveTextContent('見直す問題 0 問');
  expect(screen.queryByText('次の模試で外した印')).toBeNull();
});

it('端末に途中の回が残っていても、同じ回の結果を読み込んだら、その回の誤答を見直しと解き直しに出す', async () => {
  const user = userEvent.setup();
  const practice = question('saa-1.1-t-001', '演習の要点');
  const mock = question('saa-1.1-t-002', '模試の要点');
  useFakeContent(makeContentFiles([practice, mock]));
  const sessionId = await createMockSession({ mockKind: 'random', title: '模試', questionIds: [mock.id], timeLimitMs: 1000 });
  await db.events.bulkAdd([
    answer(practice.id, false),
    answer(mock.id, false, { mode: modeForKind('random'), sessionId }),
    event('mock-result', { sessionId, kind: 'random', questionIds: [mock.id], answered: 1, correct: 0, total: 1, elapsedMs: 1000 }),
  ]);
  renderApp('/last-review');
  const retry = await screen.findByRole('link', { name: 'この問題を解き直す（2 問）' });
  expect(screen.getByText('模試の要点')).toBeInTheDocument();
  await act(async () => { await user.click(retry); });
  await user.click(await screen.findByRole('button', { name: '2 問を解く' }));
  await screen.findByText('1 / 2 問');
  const started = await db.sessions.where('kind').equals('practice').first();
  expect([...started!.questionIds].sort()).toEqual([practice.id, mock.id]);
});

it('提出前のランダム模試と重なる問題は解き直し先の件数にも出題にも入れない', async () => {
  const user = userEvent.setup();
  const hidden = question('saa-1.1-t-001', '模試の要点');
  const shown = question('saa-1.1-t-002', '演習の要点');
  useFakeContent(makeContentFiles([hidden, shown]));
  await db.events.bulkAdd([answer(hidden.id, false), flag(hidden.id), answer(shown.id, false)]);
  await createMockSession({ mockKind: 'random', title: '模試', questionIds: [hidden.id], timeLimitMs: 1000 });
  renderApp('/last-review');
  const retry = await screen.findByRole('link', { name: 'この問題を解き直す（1 問）' });
  await act(async () => { await user.click(retry); });
  expect(await screen.findByText(/条件に合う問題.*1 問（演習問題 全 2 問）/)).toBeInTheDocument();
  expect(screen.getByText('提出前の模試の問題を除いています')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '条件をクリア' }));
  expect(await screen.findByText(/条件に合う問題.*1 問（演習問題 全 2 問）/)).toBeInTheDocument();
  await user.click(await screen.findByRole('button', { name: '1 問を解く' }));
  await screen.findByText('1 / 1 問');
  expect(await db.sessions.where('kind').equals('practice').first()).toMatchObject({ questionIds: [shown.id] });
});

it.each([1, 2])('解き直し先へ移動した後に始めた模試の %i 問を、画面が更新される前に押しても除く', async (overlap) => {
  const user = userEvent.setup();
  const questions = [question('saa-1.1-t-001', '一つ目の要点'), question('saa-1.1-t-002', '二つ目の要点')];
  const ids = questions.map((q) => q.id);
  useFakeContent(makeContentFiles(questions));
  await db.events.bulkAdd(ids.map((id) => answer(id, false)));
  renderApp('/last-review');
  const retry = await screen.findByRole('link', { name: 'この問題を解き直す（2 問）' });
  await act(async () => { await user.click(retry); });
  const start = await screen.findByRole('button', { name: '2 問を解く' });
  expect(screen.queryByText('提出前の模試の問題を除いています')).toBeNull();
  await act(async () => {
    const mock = createMockSession({ mockKind: 'random', title: '模試', questionIds: ids.slice(0, overlap), timeLimitMs: 1000 });
    fireEvent.click(start);
    await mock;
  });
  if (overlap === 2) {
    expect(await screen.findByRole('alert')).toHaveTextContent('条件に合う問題がありません');
    expect(screen.getByRole('button', { name: '該当なし' })).toBeDisabled();
    expect(await db.sessions.where('kind').equals('practice').count()).toBe(0);
  } else {
    await screen.findByText('1 / 1 問');
    expect(await db.sessions.where('kind').equals('practice').first()).toMatchObject({ questionIds: ids.slice(overlap) });
  }
});

it('開始時に 0 問になっても、条件をクリアして問題が戻れば警告が消えて開始できる', async () => {
  const hidden = question('saa-1.1-t-001', '模試と重なる誤答');
  const shown = question('saa-1.1-t-002', '未回答の問題');
  useFakeContent(makeContentFiles([hidden, shown]));
  await db.events.add(answer(hidden.id, false));
  renderApp('/practice?statuses=wrong&from=last-review');
  const start = await screen.findByRole('button', { name: '1 問を解く' });
  await act(async () => {
    const mock = createMockSession({ mockKind: 'random', title: '模試', questionIds: [hidden.id], timeLimitMs: 1000 });
    fireEvent.click(start);
    await mock;
  });
  expect(await screen.findByRole('alert')).toHaveTextContent('条件に合う問題がありません');
  await userEvent.click(screen.getByRole('button', { name: '条件をクリア' }));
  const retry = await screen.findByRole('button', { name: '1 問を解く' });
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.click(retry);
  await screen.findByText('1 / 1 問');
  expect(await db.sessions.where('kind').equals('practice').first()).toMatchObject({ questionIds: [shown.id] });
});

it('読み直すと、見ていた位置と選んでいた絞り込みに戻る', async () => {
  const wrong = question('saa-1.1-t-001', '誤答の要点');
  const flagged = question('saa-1.1-t-002', 'フラグの要点');
  useFakeContent(makeContentFiles([wrong, flagged]));
  await db.events.bulkAdd([answer(wrong.id, false), flag(flagged.id)]);
  const scroll = vi.spyOn(window, 'scrollTo');
  const page = renderApp('/last-review');
  await userEvent.click(await screen.findByRole('checkbox', { name: '間違えた問題' }));
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(240);
  page.unmount();
  renderApp('/last-review');
  await screen.findByText('フラグの要点');
  expect(screen.queryByText('誤答の要点')).toBeNull();
  expect(scroll).toHaveBeenLastCalledWith(0, 240);
});

it('0 件のときは条件と演習へのリンクを出す', async () => {
  useFakeContent(makeContentFiles([]));
  renderApp('/last-review');
  expect(await screen.findByText(/間違えたり、フラグを付けたり/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '演習へ' })).toHaveAttribute('href', '/practice?from=last-review');
  expect(screen.queryByRole('link', { name: /解き直す/ })).toBeNull();
});

it('長い語を含む 300 問を一度に読み、絞り込める', async () => {
  const long = 'AmazonCloudWatchApplicationSignals' + 'A'.repeat(150);
  const questions = Array.from({ length: 300 }, (_, i) => question(`saa-1.1-t-${i}`, `${long} の要点 ${i}`));
  useFakeContent(makeContentFiles(questions));
  await db.events.bulkAdd([...questions.map((q) => answer(q.id, false)), flag(questions[299]!.id)]);
  renderApp('/last-review');
  await screen.findByText('見直す問題 300 問');
  expect(document.querySelectorAll('ul.list > li')).toHaveLength(300);
  expect(document.querySelector('ul.list wbr')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: '間違えた問題' }));
  expect(screen.getByText('見直す問題 1 問')).toBeInTheDocument();
  expect(document.querySelector('ul.list ul')?.textContent).toBe(`${long} の要点 299`);
});
