import { render, screen } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { db } from '../db/db';
import type { PracticeSession } from '../domain/session';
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

it('届かなかった位置から動かして戻ったあとは、いまの位置を控える', async () => {
  const wrong = { selected: ['b'], confidence: 'sure' as const, correct: false, answerEventId: 'e', durationMs: 1 };
  const session: PracticeSession = {
    id: 's', kind: 'practice', mode: 'practice', title: '演習', questionIds: [questions[0]!.id], index: 1,
    results: { [questions[0]!.id]: wrong }, createdAt: 1, updatedAt: 1, finishedAt: 2,
  };
  await db.sessions.put(session);
  const key = 'practice:s/summary:default';
  sessionStorage.setItem(key, JSON.stringify({ y: 900, open: [] }));
  let y = 0;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
  vi.spyOn(window, 'scrollTo').mockImplementation(((_x: number, to: number) => { y = Math.min(to, 300); }) as typeof window.scrollTo);
  open('/session/s');
  await screen.findByText('0 / 1 問正解');
  const saved = () => {
    window.dispatchEvent(new Event('pagehide'));
    return JSON.parse(sessionStorage.getItem(key)!).y;
  };
  expect(saved()).toBe(900);
  for (y of [100, 300]) window.dispatchEvent(new Event('scroll'));
  expect(saved()).toBe(300);
});
