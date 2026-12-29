import { act, fireEvent, render, screen } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { db } from '../db/db';
import type { MockSession } from '../domain/session';
import * as sessions from '../state/sessions';
import { StudyProvider } from '../state/study';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { resetDb, useFakeContent } from '../test/render';

const questions = Array.from({ length: 25 }, (_, i) => makeQuestion({ id: `saa-1.1-t-${String(i + 1).padStart(3, '0')}` }));

beforeEach(async () => {
  await resetDb();
  sessionStorage.clear();
  useFakeContent(makeContentFiles(questions));
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function open(path: string) {
  window.history.replaceState(null, '', `#${path}`);
  return render(<StudyProvider><HashRouter><AppRoutes /></HashRouter></StudyProvider>);
}

it('別のタブで提出したあとに届いたフラグは、提出済みの回に保存しない', async () => {
  const now = Date.now();
  const session: MockSession = {
    id: 'm', kind: 'mock', mockKind: 'random', title: 'ミニ模試', questionIds: [questions[0]!.id], index: 0, answers: {}, confidence: {},
    flags: {}, timeSpent: {}, startedAt: now, timeLimitMs: 600_000, createdAt: now, updatedAt: now,
  };
  await db.sessions.put(session);
  open('/mock/session/m');
  const flag = await screen.findByRole('button', { name: /見直しフラグを付ける/ });
  const update = vi.spyOn(sessions, 'updateSession');
  await act(async () => {
    // 画面に届く前に、もう一方のタブの提出が先に確定する
    const submitted = db.sessions.put({ ...session, finishedAt: now + 1 } as MockSession);
    fireEvent.click(flag);
    await submitted;
    await update.mock.results[0]!.value;
  });
  const saved = (await db.sessions.get('m')) as MockSession;
  expect(saved.finishedAt).toBe(now + 1);
  expect(saved.flags).toEqual({});
});
