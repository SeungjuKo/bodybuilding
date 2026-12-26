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
          {status.retry && <button className="btn primary" onClick={status.retry}><span className="t-cap">재시도</span></button>}
          <button className="btn ghost" onClick={dismissStatus}><span className="t-cap">닫기</span></button>
        </div>
      );
    case 'conflict':
      return (
        <div className="status conflict" role="alert">
          <span>{status.message}</span>
          <button className="btn primary" onClick={status.reapply}><span className="t-cap">내 입력 다시 적용</span></button>
          <button className="btn ghost" onClick={dismissStatus}><span className="t-cap">최신값 유지</span></button>
        </div>
      );
    case 'undo':
      return (
        <div className="status" role="status">
          <span>{status.message}</span>
          <button className="btn primary" onClick={() => { status.undo(); }}><span className="t-cap">실행 취소</span></button>
        </div>
      );
  }
}
