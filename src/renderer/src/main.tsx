import './shim';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './styles.css';

if (import.meta.env.DEV) {
  // Development-only handle for automated testing in the browser.
  void Promise.all([
    import('./engine/Engine'),
    import('./state/store'),
    import('./state/actions'),
    import('./engine/History'),
    import('./engine/runtime'),
    import('./project/ProjectIO'),
  ]).then(([e, s, a, h, r, p]) => {
    (window as unknown as Record<string, unknown>).__tf = { engine: e.engine, store: s, actions: a, history: h.history, runtime: r.runtime, io: p };
  });
}

createRoot(document.getElementById('root')!).render(<App />);
