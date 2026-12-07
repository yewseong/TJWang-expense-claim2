import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initPwaListeners } from './services/pwa';

initPwaListeners();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('[pwa] service worker registration failed:', err);
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
