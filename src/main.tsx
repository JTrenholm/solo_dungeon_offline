import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register offline-capable Service Worker ONLY on top-level GitHub Pages production hosting
if (
  'serviceWorker' in navigator &&
  window.location.hostname.endsWith('github.io') &&
  window.self === window.top
) {
  window.addEventListener('load', () => {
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
