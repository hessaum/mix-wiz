// Entry (SPEC §4.1, WP0a): global CSS, base URL for data, freeze clock, root classes before first paint, the shell,
// and the service worker (absolute `/sw.js`, gotcha 5).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ds/tokens.css';
import './ds/reset.css';
import { setBaseUrl } from './data/loaders.ts';
import { AppShell } from './app/AppShell.tsx';
import { bootFrozen, installFrozenClock } from './app/env.ts';
import { applyRootClasses } from './app/rootClasses.ts';
import { loadPrefs } from './app/store/prefs.ts';
import { safeStorage } from './app/store/store.ts';

setBaseUrl(import.meta.env.BASE_URL);
const frozen = bootFrozen();
if (frozen) installFrozenClock();
applyRootClasses(loadPrefs(safeStorage()), frozen);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
);

// PWA: register the service worker for offline support + installability.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
