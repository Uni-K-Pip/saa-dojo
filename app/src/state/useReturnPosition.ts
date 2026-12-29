// 「戻る」「進む」で帰ったときと、再読み込みのあとに、読んでいた位置と開いていた解説に戻す
import { useEffectEvent, useLayoutEffect, useState, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

interface ReturnPosition {
  y: number;
  /** 開いていた解説（details の data-question） */
  open: string[];
  /** 位置と一緒に控えるもの（一覧の絞り込みなど） */
  view: unknown;
}

/** この履歴で前に見ていた位置。新しく開いたときは null */
export function useSavedPosition(name: string): { key: string; entry: string; saved: ReturnPosition | null } {
  const entry = useLocation().key;
  const navigation = useNavigationType();
  const key = `${name}:${entry}`;
  const [saved] = useState<ReturnPosition | null>(() => {
    if (navigation !== 'POP') return null;
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (Number.isFinite(value?.y) && Array.isArray(value.open)) return value;
    } catch { /* 読めない端末や壊れた控えでも、ふつうに開く */ }
    return null;
  });
  return { key, entry, saved };
}

/**
 * 端末の記録を読み終えるまで画面が短く、ブラウザーは位置を戻せないので、履歴の 1 件ごとに控えて戻す。
 * root の中身がそろってから使い、別の回や問題に替わるときは部品ごと作り直す。
 */
export function useReturnPosition(
  { key, entry, saved }: ReturnType<typeof useSavedPosition>,
  root: RefObject<HTMLElement | null>,
  view?: unknown,
): void {
  const save = useEffectEvent((el: HTMLElement) => {
    const open = Array.from(el.querySelectorAll<HTMLElement>('details[open][data-question]'), (d) => d.dataset.question);
    try {
      sessionStorage.setItem(key, JSON.stringify({ y: window.scrollY, open, view }));
    } catch { /* 空き容量がないときも移動を妨げない */ }
  });

  // 離れるときは画面が消える前に控える。
  // 「戻る」「進む」では、画面が替わる前にブラウザーが縦の位置を動かすので、その前（popstate）に控える。
  // 次の画面を読み込んでいるあいだに同じ履歴へ戻ったら、この画面に残るので、次に離れるときにまた控える。
  // 再読み込みでは後始末が走らないので、pagehide でも控える。
  useLayoutEffect(() => {
    const el = root.current!;
    if (saved) {
      for (const detail of el.querySelectorAll<HTMLDetailsElement>('details[data-question]')) {
        detail.open = saved.open.includes(detail.dataset.question!);
      }
    }
    window.scrollTo(0, saved?.y ?? 0);
    let left = false;
    const hide = () => {
      if (!left) save(el);
    };
    const leave = () => {
      hide();
      left = true;
    };
    const move = () => {
      if ((window.history.state?.key ?? 'default') === entry) left = false;
      else leave();
    };
    window.addEventListener('popstate', move);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('popstate', move);
      window.removeEventListener('pagehide', hide);
      leave();
    };
  }, [root, saved, entry]);
}
