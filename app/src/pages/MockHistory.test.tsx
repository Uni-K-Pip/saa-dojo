import { beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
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
    await db.events.bulkAdd([result('s-new', 'mockZ', Date.now() - 1000), result('s-old', 'random', Date.now() - 2000)]);
  });

  it('模擬試験のページは開き、ほかの行とボタンが出る', async () => {
    renderApp('/mock');
    expect(await screen.findByRole('heading', { name: 'これまでの結果' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '結果と解説' })).toHaveLength(2);
    expect(screen.getByText('ランダム')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /問で始める/ })).toBeInTheDocument();
  });

  it('履歴の表は見出しの行を DOM に残し、表・行・セルの役割を書いて持つ', async () => {
    renderApp('/mock');
    const table = await screen.findByRole('table');
    // 狭い画面では CSS で段に並べて display を変えるので、役割は属性で持つ
    expect(table).toHaveAttribute('role', 'table');
    expect(within(table).getAllByRole('rowgroup').map((g) => g.getAttribute('role'))).toEqual(['rowgroup', 'rowgroup']);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toHaveAttribute('role', 'row');
    const headers = within(rows[0]!).getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['日時', '種類', '正答率', '時間', '']);
    for (const h of headers) expect(h).toHaveAttribute('role', 'columnheader');
    for (const row of rows.slice(1)) {
      const cells = within(row).getAllByRole('cell');
      expect(cells).toHaveLength(5);
      for (const cell of cells) expect(cell).toHaveAttribute('role', 'cell');
    }
  });

  it('1 時間に満たない所要時間のセルにだけ、段で「時間」と添えるための印が付く', async () => {
    const long = result('s-long', 'random', Date.now());
    await db.events.add({ ...long, elapsedMs: 3_600_000 } as typeof long);
    renderApp('/mock');
    expect(await screen.findByRole('cell', { name: '1:00:00' })).not.toHaveAttribute('data-under-hour');
    const short = screen.getAllByRole('cell', { name: '01:00' });
    expect(short).toHaveLength(2);
    for (const cell of short) expect(cell).toHaveAttribute('data-under-hour');
  });

  it('結果の画面は「模試の結果」として開き、合格準備度の説明は出さない', async () => {
    renderApp('/mock/result/s-new');
    expect(await screen.findByRole('heading', { name: '模試の結果' })).toBeInTheDocument();
    expect(screen.queryByText(/合格準備度/, { selector: 'p.small' })).not.toBeInTheDocument();
  });
});
