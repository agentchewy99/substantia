// Auto-update via GitHub Releases (electron-updater). Updates are downloaded in the background and
// installed when the user chooses "Restart & Update" (or automatically the next time the app quits).
import { app, ipcMain, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateState } from '../shared/api';

let state: UpdateState = app.isPackaged
  ? { status: 'idle', currentVersion: app.getVersion() }
  : { status: 'disabled', currentVersion: app.getVersion(), message: 'Updates are available in the installed application only.' };
let manualCheck = false;

export function initUpdater(getWindow: () => BrowserWindow | null, log: (level: string, msg: string) => void, prepareQuit: () => void) {
  const set = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch, currentVersion: app.getVersion(), manual: manualCheck };
    getWindow()?.webContents.send('updater:state', state);
  };

  ipcMain.handle('updater:get', () => state);
  ipcMain.handle('updater:check', async () => {
    if (!app.isPackaged) return state;
    manualCheck = true;
    if (state.status === 'downloading' || state.status === 'downloaded') {
      set({});
      return state;
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      set({ status: 'error', message: (e as Error).message });
    }
    return state;
  });
  ipcMain.handle('updater:install', () => {
    if (state.status !== 'downloaded') return;
    log('info', `Installing update ${state.version}`);
    prepareQuit();
    // Silent install of the downloaded installer, then relaunch the updated app.
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  });

  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m: unknown) => log('info', `[updater] ${String(m)}`),
    warn: (m: unknown) => log('warn', `[updater] ${String(m)}`),
    error: (m: unknown) => log('error', `[updater] ${String(m)}`),
    debug: () => undefined,
  };

  autoUpdater.on('checking-for-update', () => set({ status: 'checking', message: undefined }));
  autoUpdater.on('update-available', (info) =>
    set({ status: 'downloading', version: info.version, percent: 0, notes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined }),
  );
  autoUpdater.on('update-not-available', () => set({ status: 'not-available', version: undefined }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: p.percent }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'downloaded', version: info.version, percent: 100 }));
  autoUpdater.on('error', (e) => set({ status: 'error', message: e?.message ?? String(e) }));

  const backgroundCheck = () => {
    manualCheck = false;
    autoUpdater.checkForUpdates().catch((e) => log('warn', `[updater] background check failed: ${(e as Error).message}`));
  };
  setTimeout(backgroundCheck, 10_000);
  setInterval(backgroundCheck, 4 * 60 * 60 * 1000);
}
