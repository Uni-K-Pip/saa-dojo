import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UpdateToast } from '../components/UpdateToast';
import { createMockSession } from '../state/sessions';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';

const updateServiceWorker = vi.fn();
let notifyUpdate: () => void;
let notifyOfflineReady: () => void;
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW() {
    const needRefresh = useState(false);
    const offlineReady = useState(false);
    notifyUpdate = () => needRefresh[1](true);
    notifyOfflineReady = () => offlineReady[1](true);
    return { needRefresh, offlineReady, updateServiceWorker };
  },
}));

const question = makeQuestion({ id: 'saa-1.1-t-001' });
const updateMessage = '新しいバージョンがあります。';
const offlineMessage = 'オフラインでも使えるようになりました。';

async function openMock(timeLimitMs = 60_000) {
  const id = await createMockSession({ mockKind: 'random', title: 'ミニ模試', questionIds: [question.id], timeLimitMs });
  renderApp(`/mock/session/${id}`);
}

describe('模試の間の知らせ', () => {
  beforeEach(async () => {
    await resetDb();
    useFakeContent(makeContentFiles([question]));
    render(<UpdateToast />); // 本番と同じくルーターの外に置く
  });

  it('解答中に届いた更新は見直し・提出確認でも出さず、結果画面で操作できる', async () => {
    const user = userEvent.setup();
    await openMock();
    await screen.findByRole('timer');
    act(notifyUpdate);
    expect(screen.queryByText(updateMessage)).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /正しい選択肢/ }));
    await user.click(screen.getByRole('button', { name: '見直し・提出' }));
    expect(screen.getByRole('heading', { name: '見直し' })).toBeInTheDocument();
    expect(screen.queryByText(updateMessage)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提出する' }));
    expect(screen.queryByText(updateMessage)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提出を確定する' }));

    await screen.findByRole('heading', { name: 'ランダム模試の結果' });
    expect(screen.getByText(updateMessage)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '再読み込み' }));
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole('button', { name: 'あとで' }));
    expect(screen.queryByText(updateMessage)).not.toBeInTheDocument();
  });

  it('表示中のオフラインの知らせも模試中は隠し、演習に移ると操作の帯の上に戻す', async () => {
    const user = userEvent.setup();
    act(notifyOfflineReady);
    expect(screen.getByText(offlineMessage)).toBeInTheDocument();
    await openMock();
    await screen.findByRole('timer');
    expect(screen.queryByText(offlineMessage)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '見直しへ' }));
    expect(screen.queryByText(offlineMessage)).not.toBeInTheDocument();

    // jsdom では配置を計算しないため、演習の操作の帯と知らせが重なる位置を返す
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const bottom = window.innerHeight - 68;
      return new DOMRect(0, bottom - (this.classList.contains('sticky-actions') ? 60 : 100), 300, 60);
    });
    const nav = screen.getByRole('navigation', { name: 'メインメニュー' });
    await user.click(within(nav).getByRole('link', { name: /演習/ }));
    await screen.findByRole('heading', { name: '演習' });
    expect(screen.getByText(offlineMessage)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status').style.bottom).toBe('136px'));
    await user.click(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByText(offlineMessage)).not.toBeInTheDocument();
  });

  it('模試が見つからないときは知らせを出す', async () => {
    renderApp('/mock/session/missing');
    await screen.findByRole('heading', { name: '模擬試験が見つかりません' });
    act(notifyUpdate);
    expect(screen.getByText(updateMessage)).toBeInTheDocument();
  });

  it('時間切れで採点せずに終了したら知らせを出す', async () => {
    act(notifyOfflineReady);
    await openMock(0);
    await screen.findByText(/採点せずに終了しました/);
    expect(screen.getByText(offlineMessage)).toBeInTheDocument();
  });
});
