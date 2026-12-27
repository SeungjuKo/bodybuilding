import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './components/InstallBanner';
import { installGlobalErrorLogging } from './data/errorLog';
import { registerServiceWorker } from './data/push';
import { installTactile } from './tactile';
import '@fontsource/fraunces/latin-600.css';
import './styles.css';

declare global {
  interface Window {
    __splashStart: number;
  }
}

installGlobalErrorLogging();
registerServiceWorker();
installTactile();

const root = document.getElementById('root')!;
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);

const splash = document.getElementById('splash');
if (splash) {
  const observer = new MutationObserver(() => {
    if (!splash.isConnected) {
      observer.disconnect();
      return;
    }
    // 세션 확인이나 기록 로딩 화면이 바뀐 뒤 첫 화면을 보여 준다.
    const pending = root.querySelector(':scope > .center.muted, main.app > .center.muted:only-child');
    if (!root.firstElementChild || pending) return;
    observer.disconnect();

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const minimum = reduceMotion ? 300 : 1100;
        const remaining = minimum - (performance.now() - window.__splashStart);
        setTimeout(() => {
          if (!splash.isConnected) return;
          if (reduceMotion) {
            splash.remove();
            return;
          }
          splash.addEventListener('transitionend', (event) => {
            if (event.target === splash && event.propertyName === 'opacity') splash.remove();
          });
          splash.classList.add('splash-hidden');
          setTimeout(() => splash.remove(), 300);
        }, Math.max(0, remaining));
      });
    });
  });
  observer.observe(root, { childList: true, subtree: true });
  observer.observe(document.body, { childList: true });
}
