// minja-cloud/frontend/src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Daftarkan PWA Service Worker agar instalasi (beforeinstallprompt) & offline app-shell aktif
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isSecureContextForSw =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if (isSecureContextForSw) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Abaikan bila browser memblokir Service Worker (mis. mode privat ketat)
      });
    });
  }
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
