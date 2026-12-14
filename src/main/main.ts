// Substantia - Electron main process.
import { app, BrowserWindow, dialog, ipcMain, shell, Menu, screen } from 'electron';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { AutosaveInfo, MessageBoxOptions, ModelBundle } from '../shared/api';
import { initUpdater } from './updater';

const APP_NAME = 'Substantia';
const PROJECT_EXT = '.sproj';
const isDev = !!process.env.SUBSTANTIA_DEV_URL;

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.substantia.app');

let mainWindow: BrowserWindow | null = null;
let pendingOpenFile: string | null = null;
let allowClose = false;

// ---------------------------------------------------------------------------------------------
// Paths, logging
// ---------------------------------------------------------------------------------------------
const userData = () => app.getPath('userData');
const settingsFile = () => path.join(userData(), 'settings.json');
const recentFile = () => path.join(userData(), 'recent.json');
const autosaveDir = () => path.join(userData(), 'autosave');
const logsDir = () => path.join(userData(), 'logs');
const lockFile = () => path.join(userData(), 'session.lock');

let crashedLastSession = false;

function log(level: string, message: string) {
  try {
    fs.mkdirSync(logsDir(), { recursive: true });
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(path.join(logsDir(), 'substantia.log'), line);
  } catch {
    /* logging must never throw */
  }
}

process.on('uncaughtException', (err) => {
  log('fatal', `Uncaught exception: ${err.stack ?? err}`);
  try {
    dialog.showErrorBox(APP_NAME, `An unexpected error occurred in the application:\n\n${err.message}\n\nDetails were written to the log file.`);
  } catch {
    /* ignore */
  }
});
process.on('unhandledRejection', (reason) => log('error', `Unhandled rejection: ${String(reason)}`));

// ---------------------------------------------------------------------------------------------
// JSON helpers & atomic writes
// ---------------------------------------------------------------------------------------------
function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function atomicWrite(file: string, data: Uint8Array | string) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data);
  try {
    await fsp.rename(tmp, file);
  } catch {
    // Rename across a locked target on Windows can fail: fall back to copy.
    await fsp.copyFile(tmp, file);
    await fsp.unlink(tmp).catch(() => undefined);
  }
}

function getRecent(): string[] {
  return readJson<string[]>(recentFile(), []).filter((p) => typeof p === 'string');
}
async function setRecent(list: string[]) {
  await atomicWrite(recentFile(), JSON.stringify(list.slice(0, 12), null, 2));
  return list.slice(0, 12);
}

// ---------------------------------------------------------------------------------------------
// Model bundles: reads a model file plus any external resources it references (gltf buffers, images)
// ---------------------------------------------------------------------------------------------
async function readModelBundle(file: string): Promise<ModelBundle> {
  const ext = path.extname(file).toLowerCase().slice(1);
  const data = await fsp.readFile(file);
  const extras: Record<string, Uint8Array> = {};
  if (ext === 'gltf') {
    let json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
    try {
      json = JSON.parse(data.toString('utf8'));
    } catch {
      throw new Error('The .gltf file is not valid JSON.');
    }
    const uris = [...(json.buffers ?? []), ...(json.images ?? [])]
      .map((b) => b.uri)
      .filter((u): u is string => !!u && !u.startsWith('data:'));
    for (const uri of uris) {
      const rel = decodeURIComponent(uri);
      const abs = path.resolve(path.dirname(file), rel);
      try {
        extras[uri] = new Uint8Array(await fsp.readFile(abs));
      } catch {
        if ((json.buffers ?? []).some((b) => b.uri === uri)) {
          throw new Error(`Missing glTF buffer file: ${rel}`);
        }
        // Missing images are not fatal: Substantia does not use the model's own textures.
      }
    }
  }
  return { name: path.basename(file), ext, data: new Uint8Array(data), extras };
}

// ---------------------------------------------------------------------------------------------
// Autosave & crash recovery
// ---------------------------------------------------------------------------------------------
async function listAutosaves(): Promise<AutosaveInfo[]> {
  const dir = autosaveDir();
  let entries: string[] = [];
  try {
    entries = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const out: AutosaveInfo[] = [];
  for (const name of entries) {
    if (!name.endsWith(PROJECT_EXT)) continue;
    const id = name.slice(0, -PROJECT_EXT.length);
    const file = path.join(dir, name);
    const meta = readJson<{ projectName?: string; projectPath?: string | null; time?: number }>(path.join(dir, `${id}.json`), {});
    try {
      const st = await fsp.stat(file);
      out.push({
        id,
        file,
        projectName: meta.projectName ?? 'Untitled',
        projectPath: meta.projectPath ?? null,
        time: meta.time ?? st.mtimeMs,
        size: st.size,
      });
    } catch {
      /* skip */
    }
  }
  return out.sort((a, b) => b.time - a.time);
}

function checkSessionLock() {
  try {
    fs.mkdirSync(userData(), { recursive: true });
    crashedLastSession = fs.existsSync(lockFile());
    fs.writeFileSync(lockFile(), String(process.pid));
  } catch (e) {
    log('error', `lock: ${String(e)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------------------------
interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

function loadWindowState(): WindowState {
  const st = readJson<WindowState>(path.join(userData(), 'window.json'), { width: 1600, height: 960, maximized: true });
  // Make sure the window is on a visible display.
  if (st.x !== undefined && st.y !== undefined) {
    const visible = screen.getAllDisplays().some((d) => {
      const b = d.workArea;
      return st.x! >= b.x - 50 && st.y! >= b.y - 50 && st.x! < b.x + b.width - 100 && st.y! < b.y + b.height - 100;
    });
    if (!visible) {
      delete st.x;
      delete st.y;
    }
  }
  return st;
}

function saveWindowState(win: BrowserWindow) {
  try {
    const b = win.getNormalBounds();
    const st: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() };
    fs.writeFileSync(path.join(userData(), 'window.json'), JSON.stringify(st));
  } catch {
    /* ignore */
  }
}

function iconPath() {
  // In the packaged app the icon is embedded in the exe; in development use the build resource.
  const p = path.join(__dirname, '..', 'build', 'icon.ico');
  return fs.existsSync(p) ? p : undefined;
}

function createWindow() {
  const st = loadWindowState();
  const win = new BrowserWindow({
    x: st.x,
    y: st.y,
    width: st.width,
    height: st.height,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#18181a',
    title: APP_NAME,
    icon: iconPath(),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1c1c1f', symbolColor: '#c8c8cc', height: 32 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  mainWindow = win;
  if (st.maximized) win.maximize();

  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => {
    saveWindowState(win);
    if (!allowClose) {
      e.preventDefault();
      win.webContents.send('app:request-close');
    }
  });
  win.on('closed', () => {
    mainWindow = null;
  });

  win.webContents.on('render-process-gone', async (_e, details) => {
    log('fatal', `Renderer gone: ${details.reason} (${details.exitCode})`);
    if (details.reason === 'clean-exit') return;
    const r = await dialog.showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: 'The editor stopped unexpectedly.',
      detail: 'Your most recent autosave can be recovered after reloading. Reload the editor now?',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
    });
    if (r.response === 0) win.reload();
    else {
      allowClose = true;
      app.quit();
    }
  });
  win.webContents.on('unresponsive', () => log('warn', 'Renderer became unresponsive'));

  // Block navigation away from the app and new windows.
  // The app never navigates: block everything (e.g. a file dropped on the window would replace the app page).
  win.webContents.on('will-navigate', (e, url) => {
    if (!(isDev && url.startsWith(process.env.SUBSTANTIA_DEV_URL!))) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (isDev) win.loadURL(process.env.SUBSTANTIA_DEV_URL!);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'));
}

function projectFromArgv(argv: string[]): string | null {
  const f = argv.slice(1).find((a) => a.toLowerCase().endsWith(PROJECT_EXT) && fs.existsSync(a));
  return f ? path.resolve(f) : null;
}

// ---------------------------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------------------------
function registerIpc() {
  const win = () => mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:paths', () => ({ userData: userData(), documents: app.getPath('documents'), logs: logsDir() }));

  ipcMain.handle('dialog:open', async (_e, o: { title?: string; filters?: Electron.FileFilter[]; multi?: boolean; defaultPath?: string }) => {
    const r = await dialog.showOpenDialog(win()!, {
      title: o.title,
      defaultPath: o.defaultPath,
      filters: o.filters,
      properties: o.multi ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    return r.canceled ? null : r.filePaths;
  });
  ipcMain.handle('dialog:save', async (_e, o: { title?: string; filters?: Electron.FileFilter[]; defaultPath?: string }) => {
    const r = await dialog.showSaveDialog(win()!, { title: o.title, defaultPath: o.defaultPath, filters: o.filters });
    return r.canceled || !r.filePath ? null : r.filePath;
  });
  ipcMain.handle('dialog:folder', async (_e, o: { title?: string; defaultPath?: string }) => {
    const r = await dialog.showOpenDialog(win()!, { title: o.title, defaultPath: o.defaultPath, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:message', async (_e, o: MessageBoxOptions) => {
    const r = await dialog.showMessageBox(win()!, { title: APP_NAME, buttons: ['OK'], noLink: true, ...o });
    return r.response;
  });

  ipcMain.handle('fs:read', async (_e, p: string) => new Uint8Array(await fsp.readFile(p)));
  ipcMain.handle('fs:write', async (_e, p: string, data: Uint8Array | string) => atomicWrite(p, data));
  ipcMain.handle('fs:exists', async (_e, p: string) => fs.existsSync(p));
  ipcMain.handle('fs:model', async (_e, p: string) => readModelBundle(p));
  ipcMain.handle('shell:show', async (_e, p: string) => shell.showItemInFolder(p));

  ipcMain.handle('settings:get', () => readJson<Record<string, unknown>>(settingsFile(), {}));
  ipcMain.handle('settings:set', async (_e, s: Record<string, unknown>) => atomicWrite(settingsFile(), JSON.stringify(s, null, 2)));

  ipcMain.handle('recent:get', () => getRecent().filter((p) => fs.existsSync(p)));
  ipcMain.handle('recent:add', async (_e, p: string) => {
    const list = [p, ...getRecent().filter((x) => x.toLowerCase() !== p.toLowerCase())];
    if (process.platform === 'win32') app.addRecentDocument(p);
    return setRecent(list);
  });
  ipcMain.handle('recent:remove', async (_e, p: string) => setRecent(getRecent().filter((x) => x !== p)));
  ipcMain.handle('recent:clear', async () => {
    app.clearRecentDocuments();
    return setRecent([]);
  });

  ipcMain.handle('autosave:write', async (_e, id: string, data: Uint8Array, meta: { projectName: string; projectPath: string | null }) => {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '');
    await atomicWrite(path.join(autosaveDir(), `${safe}${PROJECT_EXT}`), data);
    await atomicWrite(path.join(autosaveDir(), `${safe}.json`), JSON.stringify({ ...meta, time: Date.now() }));
  });
  ipcMain.handle('autosave:list', () => listAutosaves());
  ipcMain.handle('autosave:remove', async (_e, id: string) => {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '');
    await fsp.unlink(path.join(autosaveDir(), `${safe}${PROJECT_EXT}`)).catch(() => undefined);
    await fsp.unlink(path.join(autosaveDir(), `${safe}.json`)).catch(() => undefined);
  });
  ipcMain.handle('autosave:recovery', async () => {
    if (!crashedLastSession) return [];
    crashedLastSession = false; // offer once
    return listAutosaves();
  });

  ipcMain.handle('win:title', (_e, t: string) => mainWindow?.setTitle(t));
  ipcMain.handle('win:control', (_e, action: string) => {
    const w = mainWindow;
    if (!w) return;
    switch (action) {
      case 'minimize':
        w.minimize();
        break;
      case 'maximize':
        if (w.isMaximized()) w.unmaximize();
        else w.maximize();
        break;
      case 'fullscreen':
        w.setFullScreen(!w.isFullScreen());
        break;
      case 'devtools':
        w.webContents.toggleDevTools();
        break;
      case 'reload':
        w.webContents.reloadIgnoringCache();
        break;
      case 'close':
      case 'quit':
        w.close();
        break;
    }
  });
  ipcMain.handle('win:confirm-close', () => {
    allowClose = true;
    mainWindow?.close();
  });
  ipcMain.handle('log:error', (_e, msg: string) => log('renderer', msg));
  ipcMain.handle('app:pending-open', () => {
    const p = pendingOpenFile;
    pendingOpenFile = null;
    return p;
  });
}

// ---------------------------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const p = projectFromArgv(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (p) mainWindow.webContents.send('app:open-file', p);
    }
  });

  pendingOpenFile = projectFromArgv(process.argv);

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null); // the menu bar is drawn by the renderer (custom title bar)
    checkSessionLock();
    registerIpc();
    createWindow();
    initUpdater(() => mainWindow, log, () => {
      allowClose = true;
    });
    log('info', `Started ${APP_NAME} ${app.getVersion()}`);
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    try {
      fs.unlinkSync(lockFile());
    } catch {
      /* ignore */
    }
  });
}
