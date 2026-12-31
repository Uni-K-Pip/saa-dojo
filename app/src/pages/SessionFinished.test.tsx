import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import * as repo from '../db/repo';
import type { MockSession, PracticeSession } from '../domain/session';
import * as sessions from '../state/sessions';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const q = makeQuestion({ id: 'saa-1.1-t-001' });
beforeEach(async () => {
  await resetDb();
  useFakeContent(makeContentFiles([q]));
});

it.each(['見直し', '画面を離れる', '次へ', 'タブを隠す'])('別の画面で模試を終えたあとに「%s」が届いても、時間も更新日時も変えない', async (action) => {
  const now = Date.now();
  const session: MockSession = {
    id: 'm', kind: 'mock', mockKind: 'random', title: '模試', questionIds: [q.id, 'removed'], index: 0,
    answers: {}, confidence: {}, flags: {}, timeSpent: { [q.id]: 1234 },
    startedAt: now, timeLimitMs: 60_000, createdAt: now, updatedAt: now,
  };
  await db.sessions.put(session);
  const view = renderApp('/mock/session/m');
  const review = await screen.findByRole('button', { name: '見直し・提出' });
  const next = screen.getByRole('button', { name: '次へ →' });
  const finished = { ...session, finishedAt: now + 1, discarded: action === '画面を離れる' };
  const update = vi.spyOn(sessions, 'updateSession');
  vi.spyOn(Date, 'now').mockReturnValue(now + 5000);
  await act(async () => {
    const saved = db.sessions.put(finished);
    if (action === '画面を離れる') view.unmount();
    else if (action === 'タブを隠す') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    } else fireEvent.click(action === '見直し' ? review : next);
    await saved;
    await update.mock.results[0]!.value;
    expect(await db.sessions.get('m')).toEqual(finished);
  });
});

it('最後まで進んだ演習に未回答の問題があっても、古い画面からの回答を記録せず、再開の一覧にも戻さない', async () => {
  const session: PracticeSession = {
    id: 'p', kind: 'practice', mode: 'practice', title: '演習', questionIds: [q.id],
    index: 0, results: {}, createdAt: 1, updatedAt: 1,
  };
  await db.sessions.put(session);
  renderApp('/session/p');
  fireEvent.click(await screen.findByRole('radio', { name: /正しい選択肢/ }));
  fireEvent.click(screen.getByRole('radio', { name: '確信' }));
  const submit = screen.getByRole('button', { name: '回答する' });
  const record = vi.spyOn(repo, 'recordInSession');
  const finished = { ...session, index: 1, finishedAt: 2, updatedAt: 2 };
  await act(async () => {
    const saved = db.sessions.put(finished);
    fireEvent.click(submit);
    await saved;
    await record.mock.results[0]!.value;
  });
  expect(await db.events.count()).toBe(0);
  expect(await db.sessions.get('p')).toEqual(finished);
  expect(await sessions.activeSessions()).toEqual([]);
});
