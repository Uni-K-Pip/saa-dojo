// アプリの外枠: 起動の失敗、画面の読み込みの失敗、本文への移動、大量の記録
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { BackupReminder } from './components/BackupReminder';
import { db } from './db/db';
import { StudyProvider } from './state/study';
import { MemoryRouter } from 'react-router';
import { event, makeContentFiles, makeQuestion } from './test/fixtures';
import { renderApp, resetDb, useFakeContent } from './test/render';

// 画面用の JavaScript が取れなかった形
vi.mock('./pages/AboutPage', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

/** jsdom はページの再読み込みを実装しておらず、代わりに console.error に出す */
function watchReload() {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  return () => errors.mock.calls.filter((c) => /navigation/i.test(String((c[0] as Error)?.message ?? c[0]))).length;
}

describe('アプリの外枠', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles([makeQuestion({ id: 'saa-1.1-t-001' })]));
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('起動時に記録を読めなければ、空の画面でなく理由と「再試行」を出す', async () => {
    const reloads = watchReload();
    const user = userEvent.setup();
    vi.spyOn(db.events, 'orderBy').mockImplementation(() => {
      throw new Error('IndexedDB を開けません');
    });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('IndexedDB を開けません');
    await user.click(screen.getByRole('button', { name: '再試行' }));
    expect(reloads()).toBe(1);
  });

  it('データベースを開けないときも、読み込み中のまま止まらずに理由を出す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.close({ disableAutoOpen: false });
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('Internal error opening backing store', 'UnknownError');
    });
    try {
      render(<App />);
      expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('Internal error opening backing store');
    } finally {
      vi.restoreAllMocks();
      await db.open();
    }
  });

  it('画面の読み込みに失敗したら、「再試行」でページを読み込み直す', async () => {
    const reloads = watchReload();
    const user = userEvent.setup();
    renderApp('/about');
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: '再試行' }));
    expect(reloads()).toBe(1);
  });

  it('「本文へ移動」は、開いている画面のまま本文へフォーカスを移す', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/settings';
    render(<App />);
    await screen.findByRole('heading', { name: '設定' });
    await user.click(screen.getByRole('link', { name: '本文へ移動' }));
    expect(window.location.hash).toBe('#/settings');
    expect(screen.getByRole('main')).toHaveFocus();
    await waitFor(() => expect(screen.getByRole('heading', { name: '設定' })).toBeInTheDocument());
  });

  it('記録が 16 万件あっても、書き出しの案内を出せる', async () => {
    const events = Array.from({ length: 160_000 }, (_, i) => ({ ...event('lesson-read', { lessonId: 'l' }, i + 1), eventId: `ev-many-${i}` }));
    vi.spyOn(db.events, 'orderBy').mockReturnValue({ toArray: async () => events } as unknown as ReturnType<typeof db.events.orderBy>);
    render(<MemoryRouter><StudyProvider><BackupReminder /></StudyProvider></MemoryRouter>);
    expect(await screen.findByText(/学習記録はこの端末のブラウザにだけ/)).toBeInTheDocument();
  });
});
