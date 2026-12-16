import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register offline-first Service Worker using relative path for root & subpath hosting
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Silently ignore in environments where SW registration is restricted
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
