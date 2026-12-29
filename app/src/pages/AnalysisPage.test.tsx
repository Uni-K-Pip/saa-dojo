import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { db } from '../db/db';
import { answer, makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

it('弱点分析は今の教材の問題だけを解き直しも含めて集計し、対象を明記する', async () => {
  await resetDb();
  const question = makeQuestion({ id: 'saa-1.1-t-001' });
  useFakeContent(makeContentFiles([question]));
  await db.events.bulkAdd([answer(question.id, false), answer(question.id, true), answer('saa-1.1-t-002', true)]);

  renderApp('/analysis');
  expect(await screen.findByText(/全体の正答率は/)).toHaveTextContent(
    'すべての回答（解き直しを含む）から集計しています。教材から外れた問題は数えません。全体の正答率は 50%（1/2）です。',
  );
});
