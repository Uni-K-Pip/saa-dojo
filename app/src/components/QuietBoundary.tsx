import { Component, type ReactNode } from 'react';
import { dropFailedContent } from '../content/cache';

/** 中の読み込みや描画の失敗を、ここだけに閉じ込める。失敗した部分は出さず、まわりの本文は残す */
export class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  // 次の画面が同じものを使うときに取り直せるよう、失敗を忘れる（ここでは描き直さないので、要求は続かない）
  override componentDidCatch() {
    dropFailedContent();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
