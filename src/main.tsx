import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './components/InstallBanner';
import { installGlobalErrorLogging } from './data/errorLog';
import { registerServiceWorker } from './data/push';
import '@fontsource/fraunces/latin-600.css';
import './styles.css';

installGlobalErrorLogging();
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
