// Preload bridge: exposes a narrow, typed API to the renderer. No Node access leaks into the page.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { SubstantiaAPI } from '../shared/api';

const api: SubstantiaAPI = {
  isElectron: true,
  platform: process.platform,
  appVersion: () => ipcRenderer.invoke('app:version'),
  paths: () => ipcRenderer.invoke('app:paths'),

  openFile: (o) => ipcRenderer.invoke('dialog:open', o),
  saveFile: (o) => ipcRenderer.invoke('dialog:save', o),
  chooseFolder: (o) => ipcRenderer.invoke('dialog:folder', o),
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  writeFile: (p, d) => ipcRenderer.invoke('fs:write', p, d),
  fileExists: (p) => ipcRenderer.invoke('fs:exists', p),
  readModelBundle: (p) => ipcRenderer.invoke('fs:model', p),
  showItemInFolder: (p) => ipcRenderer.invoke('shell:show', p),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  getRecent: () => ipcRenderer.invoke('recent:get'),
  addRecent: (p) => ipcRenderer.invoke('recent:add', p),
  removeRecent: (p) => ipcRenderer.invoke('recent:remove', p),
  clearRecent: () => ipcRenderer.invoke('recent:clear'),

  autosaveWrite: (id, d, m) => ipcRenderer.invoke('autosave:write', id, d, m),
  autosaveList: () => ipcRenderer.invoke('autosave:list'),
  autosaveRemove: (id) => ipcRenderer.invoke('autosave:remove', id),
  recoveryCandidates: () => ipcRenderer.invoke('autosave:recovery'),

  setTitle: (t) => ipcRenderer.invoke('win:title', t),
  messageBox: (o) => ipcRenderer.invoke('dialog:message', o),
  logError: (m) => ipcRenderer.invoke('log:error', m),

  windowControl: (a) => ipcRenderer.invoke('win:control', a),
  confirmClose: () => ipcRenderer.invoke('win:confirm-close'),
  onRequestClose: (cb) => {
    const h = () => cb();
    ipcRenderer.on('app:request-close', h);
    return () => ipcRenderer.removeListener('app:request-close', h);
  },
  onOpenFile: (cb) => {
    const h = (_e: unknown, p: string) => cb(p);
    ipcRenderer.on('app:open-file', h);
    return () => ipcRenderer.removeListener('app:open-file', h);
  },
  pendingOpenFile: () => ipcRenderer.invoke('app:pending-open'),

  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  updaterGet: () => ipcRenderer.invoke('updater:get'),
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterInstall: () => ipcRenderer.invoke('updater:install'),
  onUpdaterState: (cb) => {
    const h = (_e: unknown, s: Parameters<typeof cb>[0]) => cb(s);
    ipcRenderer.on('updater:state', h);
    return () => ipcRenderer.removeListener('updater:state', h);
  },
};

contextBridge.exposeInMainWorld('api', api);
