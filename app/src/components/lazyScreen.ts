// 画面用の JavaScript の遅延読み込み
import { lazy, type ComponentType } from 'react';

/** 画面用の JavaScript を取れなかった。React.lazy は失敗を覚え続けるので、描き直しでは戻らず、ページの再読み込みが要る */
export class ScreenLoadError extends Error {
  constructor(cause: unknown) {
    super('画面の読み込みに失敗しました。通信を確かめてから「再試行」を押すと、ページを読み込み直します。', { cause });
    this.name = 'ScreenLoadError';
  }
}

export function lazyScreen<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((cause: unknown) => {
      throw new ScreenLoadError(cause);
    }),
  );
}
