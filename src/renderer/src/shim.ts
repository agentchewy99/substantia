// Development-only fallback so the renderer can be loaded in a plain browser for UI testing.
// In the desktop application `window.api` is always provided by the Electron preload script.
import type { SubstantiaAPI } from '../../shared/api';

if (!window.api) {
  const files = new Map<string, Uint8Array>();
  let settings: Record<string, unknown> = {};
  const noop = async () => undefined;
  const shim: SubstantiaAPI = {
    isElectron: false,
    platform: 'browser',
    appVersion: async () => '1.0.0-dev',
    paths: async () => ({ userData: '/mem', documents: '/mem/docs', logs: '/mem/logs' }),
    openFile: async () => null,
    saveFile: async (o) => `/mem/${o.defaultPath ?? 'file'}`,
    chooseFolder: async () => '/mem/export',
    readFile: async (p) => {
      const f = files.get(p);
      if (!f) throw new Error(`File not found: ${p}`);
      return f;
    },
    writeFile: async (p, d) => void files.set(p, typeof d === 'string' ? new TextEncoder().encode(d) : d),
    fileExists: async (p) => files.has(p),
    readModelBundle: async () => {
      throw new Error('Model import requires the desktop application.');
    },
    showItemInFolder: noop,
    getSettings: async () => settings,
    setSettings: async (s) => void (settings = s),
    getRecent: async () => [],
    addRecent: async (p) => [p],
    removeRecent: async () => [],
    clearRecent: async () => [],
    autosaveWrite: noop,
    autosaveList: async () => [],
    autosaveRemove: noop,
    recoveryCandidates: async () => [],
    setTitle: async (t) => void (document.title = t),
    messageBox: async (o) => (window.confirm(`${o.message}\n${o.detail ?? ''}`) ? 0 : (o.cancelId ?? 1)),
    logError: async (m) => console.warn('[log]', m),
    windowControl: noop,
    confirmClose: noop,
    onRequestClose: () => () => undefined,
    onOpenFile: () => () => undefined,
    pendingOpenFile: async () => null,
    updaterGet: async () => ({ status: 'disabled', currentVersion: '1.0.0-dev', message: 'Updates are available in the installed application only.' }),
    updaterCheck: async () => ({ status: 'disabled', currentVersion: '1.0.0-dev', message: 'Updates are available in the installed application only.', manual: true }),
    updaterInstall: noop,
    onUpdaterState: () => () => undefined,
  };
  (window as unknown as { api: SubstantiaAPI; __memFiles: Map<string, Uint8Array> }).api = shim;
  (window as unknown as { __memFiles: Map<string, Uint8Array> }).__memFiles = files;
}
