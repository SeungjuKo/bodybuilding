import { Component, type ReactNode } from 'react';
import { logError } from '../data/errorLog';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    logError(error, 'render');
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app">
        <div className="center">
          <h2 style={{ margin: 0 }}>화면을 표시하지 못했습니다</h2>
          <p className="muted" style={{ textAlign: 'center' }}>기록은 안전하게 저장되어 있습니다. 다시 불러와 주세요.<br />{this.state.error.message}</p>
          <button className="btn primary" onClick={() => location.reload()}><span className="t-cap">다시 불러오기</span></button>
          <a className="btn ghost" href="/"><span className="t-cap">처음 화면으로</span></a>
        </div>
      </div>
    );
  }
}
