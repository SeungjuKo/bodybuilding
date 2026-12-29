import { Component, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { logError } from '../data/errorLog';

interface Props {
  children: ReactNode;
  offlineMessage: string;
  errorMessage: string;
  onRetry: () => void;
}

/** 지연 청크(석상 등)를 못 받았을 때 앱 전체가 멈추지 않고 재시도·홈 이동을 안내한다 */
export class ChunkErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    logError(error, 'render');
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    return (
      <div className="center" role="alert">
        <p className="err" style={{ textAlign: 'center', margin: 0 }}>
          {isOffline ? this.props.offlineMessage : this.props.errorMessage}
        </p>
        <p className="muted" style={{ textAlign: 'center', margin: '6px 0 14px', fontSize: 13 }}>
          인터넷에 연결된 뒤 다시 시도해 주세요.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRetry();
            }}
          >
            <span className="t-cap">다시 시도</span>
          </button>
          <Link className="btn ghost" to="/"><span className="t-cap">홈으로</span></Link>
        </div>
      </div>
    );
  }
}
