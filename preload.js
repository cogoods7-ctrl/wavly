// Wavly — safe bridge between the app UI and Windows (file dialogs, saving, speech)
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const { pathToFileURL } = require('url');

contextBridge.exposeInMainWorld('native', {
  isElectron: true,
  platform: process.platform,
  openDialog: (o) => ipcRenderer.invoke('dialog:open', o),
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  saveDialog: (o) => ipcRenderer.invoke('dialog:save', o),
  writeFile: (p, d) => ipcRenderer.invoke('fs:write', p, d),
  folderDialog: () => ipcRenderer.invoke('dialog:folder'),
  joinPath: (...parts) => ipcRenderer.invoke('path:join', ...parts),
  tts: (words) => ipcRenderer.invoke('tts', words),
  setDirty: (d) => ipcRenderer.send('set-dirty', d),
  version: () => ipcRenderer.invoke('app:version'),
  openExternal: (u) => ipcRenderer.invoke('open-external', u),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f) || ''; } catch { return ''; } },
  fileUrl: (p) => pathToFileURL(p).href,
  onOpenPath: (cb) => ipcRenderer.on('open-path', (_e, p) => cb(p))
});
