import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { UpdateToast } from './UpdateToast';

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [true, () => undefined], offlineReady: [false, () => undefined], updateServiceWorker: async () => undefined }),
}));

// jsdom は配置を計算しないので、知らせと帯の位置を差し替える
function layout(bar: { top: number; bottom: number }) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const r = this.classList.contains('sticky-actions') ? bar : { top: window.innerHeight - 180, bottom: window.innerHeight - 76 };
    return r as DOMRect;
  });
}

describe('更新の通知の位置', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelector('.sticky-actions')?.remove();
  });

  const addBar = () => {
    const bar = document.createElement('div');
    bar.className = 'sticky-actions';
    document.body.append(bar);
  };
  const show = () => {
    addBar();
    render(<UpdateToast />);
    return screen.getByRole('status');
  };

  it('操作の帯に重なるときは、帯のすぐ上に出す', () => {
    layout({ top: window.innerHeight - 128, bottom: window.innerHeight - 68 });
    expect(show().style.bottom).toBe('136px');
  });

  it('操作の帯に重ならないときは、いつもの位置のままにする', () => {
    layout({ top: 100, bottom: 160 });
    expect(show().style.bottom).toBe('');
  });

  it('帯の上に収まらないときは、知らせの上端が画面の中に残る位置で止める', () => {
    // 帯の上端が画面の上から 50px。知らせの高さは 104px
    layout({ top: 50, bottom: window.innerHeight - 68 });
    expect(show().style.bottom).toBe(`${window.innerHeight - 104 - 8}px`);
  });

  it('帯があとから現れたときも、帯の上へ上げる', async () => {
    layout({ top: window.innerHeight - 128, bottom: window.innerHeight - 68 });
    render(<UpdateToast />);
    const toast = screen.getByRole('status');
    expect(toast.style.bottom).toBe('');
    addBar();
    await waitFor(() => expect(toast.style.bottom).toBe('136px'));
  });

  it('知らせが消えたあとは、位置を追わない', async () => {
    layout({ top: window.innerHeight - 128, bottom: window.innerHeight - 68 });
    const { unmount } = render(<UpdateToast />);
    const toast = screen.getByRole('status');
    unmount();
    addBar();
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(toast.style.bottom).toBe('');
  });
});
