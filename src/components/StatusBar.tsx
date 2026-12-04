import { useEffect } from 'react';
import { useStore } from '../data/store';

export function StatusBar() {
  const { status, dismissStatus } = useStore();
  useEffect(() => {
    if (status.kind !== 'undo') return;
    const t = window.setTimeout(dismissStatus, 6000);
    return () => window.clearTimeout(t);
  }, [status, dismissStatus]);

  switch (status.kind) {
    case 'idle':
      return null;
    case 'saving':
      return <div className="status" role="status">저장 중…</div>;
    case 'saved':
      return <div className="status" role="status">✓ 저장됨</div>;
    case 'error':
      return (
        <div className="status error" role="alert">
          <span>{status.message}</span>
          {status.retry && <button className="btn primary" onClick={status.retry}>재시도</button>}
          <button className="btn ghost" onClick={dismissStatus}>닫기</button>
        </div>
      );
    case 'conflict':
      return (
        <div className="status conflict" role="alert">
          <span>{status.message}</span>
          <button className="btn primary" onClick={status.reapply}>내 입력 다시 적용</button>
          <button className="btn ghost" onClick={dismissStatus}>최신값 유지</button>
        </div>
      );
    case 'undo':
      return (
        <div className="status" role="status">
          <span>{status.message}</span>
          <button className="btn primary" onClick={() => { status.undo(); }}>실행 취소</button>
        </div>
      );
  }
}
