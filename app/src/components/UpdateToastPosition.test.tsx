import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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

  const show = () => {
    const bar = document.createElement('div');
    bar.className = 'sticky-actions';
    document.body.append(bar);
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
});
