// Service Worker の登録と、更新・オフライン準備完了のトースト
import { useCallback, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useUpdateToastHeld } from './toast-hold';

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

// 画面の下の操作の帯（.sticky-actions）に重なるときは、知らせを帯のすぐ上へ上げる。
// 帯は sticky で、画面を送る位置・文字の大きさ・幅で場所と高さが変わるので、その都度測る。
// 画面が低くて帯の上に収まらないときは、帯やヘッダーに重なっても、知らせの全体が画面に入る位置で止める
function useAboveActions() {
  const cleanup = useRef<() => void>(() => undefined);
  return useCallback((toast: HTMLDivElement | null) => {
    cleanup.current();
    cleanup.current = () => undefined;
    if (!toast) return;
    let frame = 0;
    let sizes: ResizeObserver | null = null;
    let watched: Element | null = null; // 大きさを見張っている帯
    const place = () => {
      frame = 0;
      toast.style.bottom = ''; // まず、いつもの位置（CSS の指定）で測る
      const actions = document.querySelector('.sticky-actions');
      // 中身が画面より短いと、帯の高さが変わっても body の大きさは変わらないので、帯も見張る（替わったときだけ付け替える）
      if (actions !== watched) {
        if (watched) sizes?.unobserve(watched);
        if (actions) sizes?.observe(actions);
        watched = actions;
      }
      const bar = actions?.getBoundingClientRect();
      const box = toast.getBoundingClientRect();
      const lifted = bar && bar.top < box.bottom && bar.bottom > box.top ? window.innerHeight - bar.top + 8 : null;
      // bottom をこれより大きくすると、知らせの上が画面の上端から 8px より上に出る
      const highest = Math.max(0, window.innerHeight - (box.bottom - box.top) - 8);
      if ((lifted ?? window.innerHeight - box.bottom) > highest) toast.style.bottom = `${highest}px`;
      else if (lifted !== null) toast.style.bottom = `${lifted}px`;
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(place);
    };
    if (typeof ResizeObserver !== 'undefined') sizes = new ResizeObserver(schedule);
    place();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // 画面の切り替えや回答で帯が現れる・動くのは中身の変化、文字の大きさの設定は大きさの変化として届く
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });
    sizes?.observe(document.body);
    sizes?.observe(toast);
    cleanup.current = () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      mutations.disconnect();
      sizes?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
}

export function UpdateToast() {
  const toastRef = useAboveActions();
  const held = useUpdateToastHeld();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // 開いたままでも定期的に更新を確かめる
      if (reg) setInterval(() => void reg.update().catch(() => undefined), CHECK_INTERVAL_MS);
    },
  });
  // 登録と更新確認は続け、届いた知らせは保留が解けてから表示する。
  if (held) return null;
  if (needRefresh) {
    return (
      <div ref={toastRef} className="toast" role="status">
        <span>新しいバージョンがあります。</span>
        {/* 2 つのボタンは同じ段に並べ、収まらないときだけ折り返す */}
        <div className="toast-actions">
          <button type="button" className="btn small primary" onClick={() => void updateServiceWorker(true)}>
            再読み込み
          </button>
          <button type="button" className="btn small" onClick={() => setNeedRefresh(false)}>
            あとで
          </button>
        </div>
      </div>
    );
  }
  if (offlineReady) {
    return (
      <div ref={toastRef} className="toast" role="status">
        <span>オフラインでも使えるようになりました。</span>
        <button type="button" className="btn small" onClick={() => setOfflineReady(false)}>
          閉じる
        </button>
      </div>
    );
  }
  return null;
}
