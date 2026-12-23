import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { registerKrikbuzzServiceWorker } from './lib/pwa';

if (import.meta.env.MODE !== 'test') {
  void registerKrikbuzzServiceWorker();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
