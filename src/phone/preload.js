const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeoPhone', {
  on: fn => ipcRenderer.on('phone-state', (_e, s) => fn(s)),
  act: (what, arg) => ipcRenderer.send('phone', String(what), arg === undefined ? null : arg),
  i18n: () => ipcRenderer.sendSync('i18n-dict'),
});
