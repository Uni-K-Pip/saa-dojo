// 押すと記録を保存する操作。続けて押しても 1 回だけ実行し、保存に失敗したら理由を出して、また押せるように戻す
import { useCallback, useRef, useState } from 'react';

/** 成功したあとは busy のまま（次の画面や次のカードに替わるまで、同じ操作を重ねさせない） */
export function useSaveAction(failure: string) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        await action();
        setError('');
      } catch (e) {
        console.error(e);
        setError(failure);
        running.current = false;
        setBusy(false);
      }
    },
    [failure],
  );
  return { busy, error, run };
}
