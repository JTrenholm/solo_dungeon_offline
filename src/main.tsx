import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register offline-capable Service Worker using relative path for root & subpath hosting
// Automatically checks for updates and reloads once if an older v1 cache controller was replaced
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        reg.update().catch(() => undefined);
      })
      .catch(() => {
        // Silently ignore in environments where SW registration is restricted
      });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
