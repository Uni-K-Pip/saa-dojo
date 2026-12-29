import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { flushSync } from 'react-dom';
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

it('問題数を変えてすぐ始めても、変えた数で出題し、戻り先も同じ条件にする', async () => {
  open('/practice');
  await screen.findByRole('button', { name: '10 問を解く' });
  await act(async () => {
    // URL の反映（transition）を待たずに、続けて押す
    flushSync(() => { fireEvent.click(screen.getByRole('radio', { name: '20 問' })); });
    flushSync(() => { fireEvent.click(screen.getByRole('button', { name: /問を解く/ })); });
  });
  await waitFor(async () => expect(await db.sessions.count()).toBe(1));
  const [session] = (await db.sessions.toArray()) as PracticeSession[];
  expect(session!.questionIds).toHaveLength(20);
  expect(session!.backTo).toBe('/practice?count=20');
});
