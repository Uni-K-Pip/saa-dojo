// 「戻る」「進む」で帰ったときと、再読み込みのあとに、読んでいた位置と開いていた解説に戻す
import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

interface ReturnPosition {
  y: number;
  /** 開いていた解説（details の data-question） */
  open: string[];
  /** 位置と一緒に控えるもの（一覧の絞り込みなど） */
  view: unknown;
  /** 前の版が控えた、模擬試験の結果の絞り込み */
  filter?: unknown;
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
 * 別の回や問題に替わるときは部品ごと作り直す。
 * 返す関数は、開いていた解説をあとから出したときに呼ぶ。利用者がまだ動かしていなければ、伸びた画面で元の位置に合わせ直す。
 */
export function useReturnPosition(
  { key, entry, saved }: ReturnType<typeof useSavedPosition>,
  root: RefObject<HTMLElement | null>,
  view?: unknown,
): () => void {
  // 合わせたかった位置と、実際に合った位置（画面が短いと届かない）
  const placed = useRef<{ y: number; at: number } | null>(null);
  const moved = useRef(false);
  const place = useCallback((y: number) => {
    window.scrollTo(0, y);
    placed.current = { y, at: window.scrollY };
  }, []);
  const save = useEffectEvent((el: HTMLElement) => {
    const open = Array.from(el.querySelectorAll<HTMLElement>('details[open][data-question]'), (d) => d.dataset.question);
    const y = !moved.current && placed.current?.at === window.scrollY ? placed.current.y : window.scrollY;
    try {
      sessionStorage.setItem(key, JSON.stringify({ y, open, view }));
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
    place(saved?.y ?? 0);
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
    // 利用者が動かしたかは scroll で見る。解説が伸びた直後は、ブラウザーが見えている行に合わせて位置をずらすので、
    // 位置を比べるだけでは見分けられない（そのときの scroll は、合わせ直したあとに届く）
    const scrolled = () => {
      if (window.scrollY !== placed.current?.at) moved.current = true;
    };
    window.addEventListener('scroll', scrolled);
    window.addEventListener('popstate', move);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('scroll', scrolled);
      window.removeEventListener('popstate', move);
      window.removeEventListener('pagehide', hide);
      leave();
    };
  }, [root, saved, entry, place]);

  return useCallback(() => {
    if (saved && placed.current && !moved.current) place(saved.y);
  }, [saved, place]);
}
