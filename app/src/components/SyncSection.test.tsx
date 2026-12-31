import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getMeta, setMeta } from '../db/repo';
import { makeBackup } from '../domain/backup';
import type { FetchLike } from '../sync/gist';
import { SYNC_STATUS_KEY, getToken, setSyncFetcher, setToken, startAutoSync } from '../sync/sync';
import { answer, makeContentFiles } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';
import SyncSection from './SyncSection';

beforeEach(async () => {
  await resetDb();
  await setToken('test');
});
afterEach(() => setSyncFetcher(undefined));

it('手動で同期中も、説明を読んでキーボードで同期をやめられる', async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn<FetchLike>((_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('中止')));
  }));
  setSyncFetcher(fetcher);
  render(<SyncSection />);
  await user.click(await screen.findByRole('button', { name: '今すぐ同期' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  const stop = screen.getByRole('button', { name: /同期をやめる/ });
  expect(stop).toHaveAccessibleDescription(/この端末に学習記録は残ります。すでに同期先に届いた記録は取り消せません/);
  await user.tab();
  expect(stop).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(await screen.findByLabelText('GitHub の個人アクセストークン')).toBeInTheDocument();
  expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  expect(await getToken()).toBeNull();
  expect(await getMeta(SYNC_STATUS_KEY)).toBeUndefined();
});

it.each([0, 10_000])('端末の時計が前回の成功より進んでいなくても（%i ミリ秒前）、いまの失敗を出す', async (behind) => {
  await setMeta(SYNC_STATUS_KEY, { lastSyncAt: 20_000, lastError: '保存先を使えません', lastErrorAt: 20_000 - behind, pulled: 0, pushed: false, total: 1 });
  render(<SyncSection />);
  expect(await screen.findByRole('alert')).toHaveTextContent('保存先を使えません');
});

it('設定でファイルを読み込んですぐ閉じても、増えた記録を送る', async () => {
  const user = userEvent.setup();
  useFakeContent(makeContentFiles([]));
  const fetcher = vi.fn<FetchLike>(async (_, init) => new Response(init?.method === 'POST' ? '{"id":"g1"}' : '[]'));
  setSyncFetcher(fetcher);
  const stop = startAutoSync();
  try {
    await waitFor(async () => expect(await getMeta(SYNC_STATUS_KEY)).toMatchObject({ total: 0 }));
    renderApp('/settings');
    const incoming = answer('saa-1.1-t-001', true);
    const file = new File([JSON.stringify(makeBackup([incoming], 'other', 123))], 'backup.json', { type: 'application/json' });
    await user.upload(await screen.findByLabelText('読み込むファイル'), file);
    await screen.findByText(/1 件の記録を追加しました/);
    window.dispatchEvent(new Event('pagehide'));
    await waitFor(async () => expect(await getMeta(SYNC_STATUS_KEY)).toMatchObject({ pushed: true, total: 1 }));
    const sent = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]?.body).toContain(incoming.eventId);
  } finally {
    stop();
  }
});
