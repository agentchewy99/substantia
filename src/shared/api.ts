// Types shared between the Electron main process, the preload bridge and the renderer.

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface ModelBundle {
  name: string;
  ext: string;
  data: Uint8Array;
  /** Additional files referenced by the model (e.g. .bin buffers of a .gltf), keyed by relative URI. */
  extras: Record<string, Uint8Array>;
}

export interface AutosaveInfo {
  id: string;
  file: string;
  projectName: string;
  projectPath: string | null;
  time: number;
  size: number;
}

export interface MessageBoxOptions {
  type?: 'none' | 'info' | 'error' | 'question' | 'warning';
  title?: string;
  message: string;
  detail?: string;
  buttons?: string[];
  defaultId?: number;
  cancelId?: number;
}

export interface UpdateState {
  status: 'idle' | 'disabled' | 'checking' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  version?: string;
  percent?: number;
  message?: string;
  notes?: string;
  /** True when the state results from a check the user started. */
  manual?: boolean;
}

export interface AppPaths {
  userData: string;
  documents: string;
  logs: string;
}

export interface SubstantiaAPI {
  isElectron: boolean;
  platform: string;
  appVersion: () => Promise<string>;
  paths: () => Promise<AppPaths>;

  openFile: (opts: { title?: string; filters?: FileFilter[]; multi?: boolean; defaultPath?: string }) => Promise<string[] | null>;
  saveFile: (opts: { title?: string; filters?: FileFilter[]; defaultPath?: string }) => Promise<string | null>;
  chooseFolder: (opts: { title?: string; defaultPath?: string }) => Promise<string | null>;
  readFile: (path: string) => Promise<Uint8Array>;
  writeFile: (path: string, data: Uint8Array | string) => Promise<void>;
  fileExists: (path: string) => Promise<boolean>;
  readModelBundle: (path: string) => Promise<ModelBundle>;
  showItemInFolder: (path: string) => Promise<void>;

  getSettings: () => Promise<Record<string, unknown>>;
  setSettings: (settings: Record<string, unknown>) => Promise<void>;
  getRecent: () => Promise<string[]>;
  addRecent: (path: string) => Promise<string[]>;
  removeRecent: (path: string) => Promise<string[]>;
  clearRecent: () => Promise<string[]>;

  autosaveWrite: (id: string, data: Uint8Array, meta: { projectName: string; projectPath: string | null }) => Promise<void>;
  autosaveList: () => Promise<AutosaveInfo[]>;
  autosaveRemove: (id: string) => Promise<void>;
  recoveryCandidates: () => Promise<AutosaveInfo[]>;

  setTitle: (title: string) => Promise<void>;
  messageBox: (opts: MessageBoxOptions) => Promise<number>;
  logError: (message: string) => Promise<void>;

  windowControl: (action: 'minimize' | 'maximize' | 'close' | 'fullscreen' | 'devtools' | 'reload' | 'quit') => Promise<void>;
  confirmClose: () => Promise<void>;
  onRequestClose: (cb: () => void) => () => void;
  onOpenFile: (cb: (path: string) => void) => () => void;
  pendingOpenFile: () => Promise<string | null>;

  /** Absolute path of a dropped file ('' when unavailable). */
  pathForFile?: (file: File) => string;

  updaterGet: () => Promise<UpdateState>;
  updaterCheck: () => Promise<UpdateState>;
  updaterInstall: () => Promise<void>;
  onUpdaterState: (cb: (s: UpdateState) => void) => () => void;
}

declare global {
  interface Window {
    api: SubstantiaAPI;
  }
}
