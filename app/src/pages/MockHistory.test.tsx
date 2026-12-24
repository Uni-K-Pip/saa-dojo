import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { db } from '../db/db';
import type { MockKind } from '../domain/events';
import { event, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const result = (sessionId: string, kind: string, at: number) =>
  event(
    'mock-result',
    { sessionId, kind: kind as MockKind, questionIds: ['saa-1.1-t-001'], answered: 1, correct: 1, total: 1, startedAt: at, elapsedMs: 60_000, timeLimitMs: 120_000 },
    at,
  );

describe('この版が知らない種類の模試の結果', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-t-001' })]));
    await db.events.bulkAdd([result('s-new', 'mockC', Date.now() - 1000), result('s-old', 'random', Date.now() - 2000)]);
  });

  it('模擬試験のページは開き、ほかの行とボタンが出る', async () => {
    renderApp('/mock');
    expect(await screen.findByRole('heading', { name: 'これまでの結果' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '結果と解説' })).toHaveLength(2);
    expect(screen.getByText('ランダム')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /問で始める/ })).toBeInTheDocument();
  });

  it('結果の画面は「模試の結果」として開き、合格準備度の説明は出さない', async () => {
    renderApp('/mock/result/s-new');
    expect(await screen.findByRole('heading', { name: '模試の結果' })).toBeInTheDocument();
    expect(screen.queryByText(/合格準備度/, { selector: 'p.small' })).not.toBeInTheDocument();
  });
});
