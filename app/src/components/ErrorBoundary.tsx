import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearContentCache, dropFailedContent } from '../content/cache';
import { ScreenLoadError } from './lazyScreen';

interface Props {
  children: ReactNode;
  resetKey?: string;
  /** アプリの全体を包むとき。データベースを開けなかった失敗は描き直しでは戻らないので、再試行でページを読み込み直す */
  outermost?: boolean;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidUpdate(prev: Props): void {
    if (prev.resetKey === this.props.resetKey) return;
    dropFailedContent();
    if (this.state.error) this.setState({ error: null });
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  retry = () => {
    if (this.props.outermost || this.state.error instanceof ScreenLoadError) {
      window.location.reload();
      return;
    }
    clearContentCache();
    this.setState({ error: null });
  };

  override render() {
    if (this.state.error) {
      return (
        <div className="notice error" role="alert">
          <p>
            <strong>表示中に問題が起きました。</strong>
          </p>
          <p className="small">{this.state.error.message}</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={this.retry}>
              再試行
            </button>
            {!this.props.outermost && (
              <a className="btn" href="#/">
                ホームへ
              </a>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
