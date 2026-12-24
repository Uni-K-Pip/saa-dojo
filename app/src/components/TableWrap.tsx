// 表を横に動かせる枠。中身がはみ出しているときだけ、キーボードで選べるようにする
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function TableWrap({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const wrap = ref.current;
    if (!wrap) return;
    const check = () => setOverflows(wrap.scrollWidth - wrap.clientWidth > 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    // 画面の幅が変わると枠の大きさが、文字の大きさや中身が変わると表の大きさが変わる
    const observer = new ResizeObserver(check);
    observer.observe(wrap);
    if (wrap.firstElementChild) observer.observe(wrap.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // Safari は横に動かせる枠を自分では選べないので、tabIndex を付ける。はみ出さない枠には、Tab の止まる所を増やさない
  const focusable = overflows ? ({ tabIndex: 0, role: 'group', 'aria-label': '横にスクロールできる表' } as const) : {};
  return (
    <div ref={ref} className="table-wrap" {...focusable}>
      {children}
    </div>
  );
}
