import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.jsx';

/**
 * Application entry point.
 *
 * WHY StrictMode
 * --------------
 * In development React deliberately double-invokes render, effects, and state
 * updaters. That is not a bug to work around -- it surfaces impure renders and
 * effects missing a cleanup function, both of which cause real leaks and
 * duplicate subscriptions in production.
 *
 * It matters especially for Module 6: a Socket.IO connection opened in an effect
 * without a matching disconnect leaves a dangling socket. StrictMode makes that
 * fail loudly and immediately instead of being discovered as a slow leak in
 * production. It is stripped entirely from production builds.
 */
const container = document.getElementById('root');

if (!container) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
