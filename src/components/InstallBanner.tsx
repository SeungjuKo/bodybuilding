import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// 이벤트가 화면보다 먼저 올 수 있어 모듈을 불러올 때부터 받아 둔다
let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((l) => l());
  });
}

const KEY = 'install-banner-dismissed';
const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);

/** 홈 화면에 앱으로 설치하도록 안내 (한 번 닫으면 다시 보이지 않음) */
export function InstallBanner() {
  const [, force] = useState(0);
  const [hidden, setHidden] = useState(() => localStorage.getItem(KEY) === '1' || standalone());
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (hidden) return null;
  const close = () => {
    localStorage.setItem(KEY, '1');
    setHidden(true);
  };
  if (deferred) {
    return (
      <div className="install">
        <span>홈 화면에 앱으로 설치하면 더 빨리 열 수 있어요.</span>
        <button className="btn small primary" onClick={async () => {
          await deferred!.prompt();
          await deferred!.userChoice.catch(() => null);
          deferred = null;
          close();
        }}><span className="t-cap">설치</span></button>
        <button className="icon-btn" aria-label="닫기" onClick={close}><span className="t-cap">✕</span></button>
      </div>
    );
  }
  if (isIos()) {
    return (
      <div className="install">
        <span>Safari 아래쪽 <b>공유 버튼</b> → <b>홈 화면에 추가</b>로 앱처럼 쓸 수 있어요. 알림도 이렇게 설치해야 받을 수 있습니다.</span>
        <button className="icon-btn" aria-label="닫기" onClick={close}><span className="t-cap">✕</span></button>
      </div>
    );
  }
  return null;
}
