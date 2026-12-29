import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { NumPadHost } from './components/NumPad';
import { ErrorBoundary } from './components/ErrorBoundary';
import './components/InstallBanner';
import { installGlobalErrorLogging } from './data/errorLog';
import { registerServiceWorker } from './data/push';
import { findDial, turnIntoDial } from './splashTurn';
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
        <NumPadHost />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);

const splash = document.getElementById('splash');
if (splash) {
  const check = () => {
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
        // 원판이 다 꽂힌 뒤, 홈이면 덤벨이 돌아 체중 다이얼이 되고 다른 화면이면 옅어지며 사라진다
        const minimum = reduceMotion ? 300 : findDial() ? 1290 : 1400;
        const remaining = minimum - (performance.now() - window.__splashStart);
        setTimeout(() => {
          if (!splash.isConnected) return;
          if (reduceMotion) {
            splash.remove();
            return;
          }
          const fade = () => {
            splash.addEventListener('transitionend', (event) => {
              if (event.target === splash && event.propertyName === 'opacity') splash.remove();
            });
            splash.classList.add('splash-hidden');
            setTimeout(() => splash.remove(), 300);
          };
          const dial = findDial();
          if (!dial) return fade();
          splash.dataset.turning = '1';
          turnIntoDial(splash, dial).catch(fade);
        }, Math.max(0, remaining));
      });
    });
  };
  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true });
  observer.observe(document.body, { childList: true });
  check();
}
