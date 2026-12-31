import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CourseStage } from '../content/course-types';
import { db } from '../db/db';
import { pickStagePractice } from '../domain/course';
import { buildHistory } from '../domain/history';
import { mulberry32 } from '../domain/rng';
import { answer, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const questions = Array.from({ length: 24 }, (_, i) => makeQuestion({ id: `saa-1.1-t-${i}` }));
const ids = questions.map((q) => q.id);
function stage(id: number, ...units: string[][]): CourseStage {
  return {
    id, title: '基礎', goal: '仕組みを学びます。',
    units: units.map((practiceIds, i) => ({ id: `u${id}${i}`, title: '仕組み', stage: id, items: [{ kind: 'practice' }], practiceIds })),
  };
}

it('3 ユニットを順に一巡ずつして 4・3・3 問を選び、出す順を混ぜる', () => {
  const groups = [ids.slice(0, 8), ids.slice(8, 16), ids.slice(16)];
  const picked = pickStagePractice(stage(1, ...groups), questions, buildHistory([]), mulberry32(1));
  const order = picked.map((id) => groups.findIndex((group) => group.includes(id)));
  expect(groups.map((_, i) => order.filter((v) => v === i).length)).toEqual([4, 3, 3]);
  expect(order).not.toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2, 0]);
  expect(new Set(picked).size).toBe(10);
});

it('候補の重複を飛ばし、未回答・誤答・古い正解の順で選ぶ。足りない分は別のユニットで補う', () => {
  const history = buildHistory(ids.slice(1).map((id, i) => answer(id, i !== 20, { at: i + 1 })));
  const picked = pickStagePractice(stage(1, ids.slice(0, 2), ids, ids.slice(0, 2)), questions, history, mulberry32(2));
  expect(new Set(picked)).toEqual(new Set([...ids.slice(0, 9), ids[21]]));
  expect(picked).toHaveLength(10);
});

it('4 問では隠し、5〜9 問は実数で出す。解き終わるとコースに戻れる', async () => {
  await resetDb();
  const user = userEvent.setup();
  const mock = makeQuestion({ id: 'saa-1.1-t-100', pool: 'mockB' });
  const course = { stages: [
    stage(0, [...ids.slice(0, 4), mock.id, 'missing'], ids.slice(0, 2)),
    stage(1, ids.slice(0, 3), ids.slice(1, 5)), stage(2, ids.slice(0, 9)), stage(3, ids),
  ] };
  useFakeContent(makeContentFiles([...questions, mock], { course }));
  renderApp('/course');
  const start = await screen.findByRole('button', { name: 'ステージ 1 の確認テスト（5 問）' });
  expect(screen.queryByRole('button', { name: /ステージ 0 の確認テスト/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'ステージ 2 の確認テスト（9 問）' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'ステージ 3 の確認テスト（10 問）' })).toBeEnabled();
  expect(screen.getByText(/混ぜて 5 問/)).toBeInTheDocument();
  await user.click(start);
  await screen.findByRole('heading', { name: 'ステージ 1 の確認テスト' });
  const [session] = await db.sessions.toArray();
  expect(session).toMatchObject({ mode: 'unit', backTo: '/course' });
  expect(new Set(session?.questionIds)).toEqual(new Set(ids.slice(0, 5)));
  for (let n = 1; n <= 5; n++) {
    await screen.findByText(`${n} / 5 問`);
    await user.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
    await user.click(screen.getByRole('radio', { name: '確信' }));
    await user.click(screen.getByRole('button', { name: '回答する' }));
    await user.click(await screen.findByRole('button', { name: n === 5 ? '結果を見る' : '次の問題へ' }));
  }
  const back = await screen.findByRole('link', { name: '戻る' });
  expect(back).toHaveAttribute('href', '/course');
  await user.click(back);
  expect(await screen.findByRole('heading', { name: '学習コース' })).toBeInTheDocument();
  expect(await db.events.where('type').equals('answer').count()).toBe(5);
});
