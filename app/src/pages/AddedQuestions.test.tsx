import { beforeEach, expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db } from '../db/db';
import { buildHistory } from '../domain/history';
import { EMPTY_FILTER, filterFromQuery, filterPractice, filterToQuery } from '../domain/selection';
import { answer, event, makeContentFiles, makeQuestion, metaOf } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const first = new Date(2026, 10, 4, 0, 1).getTime();
const longName = 'AmazonCloudWatchApplicationSignals' + 'X'.repeat(120);
const questions = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'].map((createdAt, i) =>
  makeQuestion({ id: `saa-1.1-t-00${i}`, createdAt, services: [longName] }));
const index = questions.map((q) => ({ ...metaOf(q), createdAt: q.createdAt }));
const events = [
  event('flag', { questionId: questions[0]!.id, flagged: true }, first - 86400000),
  answer('基礎の問題', true, { at: first, mode: 'basics' }),
  answer(questions[3]!.id, false, { at: first + 3 * 86400000 }),
  answer('基礎の問題', false, { at: first + 5 * 86400000, mode: 'basics' }),
];

beforeEach(async () => {
  await resetDb();
  useFakeContent(makeContentFiles(questions, { index }));
});

it('最初の回答より前と同日、解いた問題、日付のない古い索引を除き、ほかの回答状況とは和集合にする', () => {
  const history = buildHistory(events);
  const filter = filterFromQuery(new URLSearchParams('statuses=added'));
  expect(filterToQuery(filter)).toBe('statuses=added');
  expect(filterPractice([...index, metaOf(makeQuestion({ id: 'old' }))], filter, history)).toEqual([index[2]]);
  expect(filterPractice(index, { ...EMPTY_FILTER, statuses: ['added', 'flagged'] }, history)).toEqual([index[0], index[2]]);
  expect(filterPractice(index, filter, buildHistory([]))).toEqual([]);
});

it('演習だけの数を添え、選ぶとその問題だけで始まる。長いサービス名には折り返し位置を入れる', async () => {
  const user = userEvent.setup();
  await db.events.bulkAdd(events);
  renderApp('/practice');
  const added = await screen.findByRole('checkbox', { name: 'あとから足された問題（1 問）' });
  await user.click(screen.getByText('サービス', { selector: 'summary' }));
  const service = screen.getByRole('checkbox', { name: /Amazon.*Signals/ });
  expect(service.closest('label')?.querySelector('wbr')).toBeInTheDocument();
  await user.click(added);
  await user.click(await screen.findByRole('button', { name: '1 問を解く' }));
  await screen.findByText('1 / 1 問');
  expect(await db.sessions.toArray()).toMatchObject([{ questionIds: [questions[2]!.id], backTo: '/practice?statuses=added' }]);
});

it('画面の更新前に開始しても、先に保存された回答を追加問題から除く', async () => {
  await db.events.add(answer('基礎の問題', true, { at: first, mode: 'basics' }));
  renderApp('/practice?statuses=added');
  const start = await screen.findByRole('button', { name: '2 問を解く' });
  await act(async () => {
    const saved = db.transaction('rw', db.events, db.sessions, () =>
      db.events.add(answer(questions[2]!.id, true, { at: first + 86400000 })));
    fireEvent.click(start);
    await saved;
  });
  await screen.findByText(/1 \/ [12] 問/);
  expect(await db.sessions.where('kind').equals('practice').first()).toMatchObject({ questionIds: [questions[3]!.id] });
});

it('画面の更新前に開始しても、先に保存された回答で出題順を決める', async () => {
  const practiceQuestions = Array.from({ length: 11 }, (_, i) =>
    makeQuestion({ id: `saa-1.1-t-${String(i + 1).padStart(3, '0')}` }));
  const firstId = practiceQuestions[0]!.id;
  const lastId = practiceQuestions[10]!.id;
  useFakeContent(makeContentFiles(practiceQuestions));
  await db.events.bulkAdd(practiceQuestions.slice(1).map((q, i) => answer(q.id, true, { at: first + i })));
  renderApp('/practice');
  const start = await screen.findByRole('button', { name: '10 問を解く' });
  await act(async () => {
    // 回答の保存を演習開始より先に予約し、画面の更新を待たずに押す。
    const saved = db.transaction('rw', db.events, db.sessions, () => db.events.bulkAdd([
      answer(firstId, true, { at: first + 10 }),
      answer(lastId, false, { at: first + 11 }),
    ]));
    fireEvent.click(start);
    await saved;
  });
  await screen.findByText('1 / 10 問');
  const practice = await db.sessions.where('kind').equals('practice').first();
  expect(practice?.questionIds[0]).toBe(lastId);
  expect(practice?.questionIds).not.toContain(firstId);
});

it.each([false, true])('初回回答なし・追加 0 問では選択肢を隠す（回答歴あり %s）', async (answered) => {
  if (answered) await db.events.add(answer('別の問題', true, { at: first + 5 * 86400000 }));
  renderApp('/practice');
  await screen.findByRole('checkbox', { name: '未回答' });
  expect(screen.queryByRole('checkbox', { name: /あとから足された問題/ })).toBeNull();
});

it('0 問でも URL で選ばれた条件は外せる', async () => {
  renderApp('/practice?statuses=added');
  const added = await screen.findByRole('checkbox', { name: 'あとから足された問題（0 問）', checked: true });
  expect(screen.getByRole('button', { name: '該当なし' })).toBeDisabled();
  await userEvent.click(added);
  expect(await screen.findByRole('button', { name: '4 問を解く' })).toBeEnabled();
  expect(screen.queryByRole('checkbox', { name: /あとから足された問題/ })).toBeNull();
});
