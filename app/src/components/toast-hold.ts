import { useLayoutEffect, useSyncExternalStore } from 'react';

// ルーターの外にある UpdateToast に、知らせを控える画面が表示中かを伝える。
let holds = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changeHolds(delta: 1 | -1) {
  holds += delta;
  for (const listener of listeners) listener();
}

export function useHoldUpdateToast() {
  // すでに出ている知らせも、画面が描かれる前に隠す。
  useLayoutEffect(() => {
    changeHolds(1);
    return () => changeHolds(-1);
  }, []);
}

export function useUpdateToastHeld() {
  return useSyncExternalStore(subscribe, () => holds > 0);
}
