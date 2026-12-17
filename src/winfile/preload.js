const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeoWin', {
  on: fn => ipcRenderer.on('winfile', (_e, s) => fn(s)),
  act: what => ipcRenderer.send('winfile', String(what)),
  i18n: () => ipcRenderer.sendSync('i18n-dict'),
});
