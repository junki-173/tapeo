const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeoConsent', {
  go: () => ipcRenderer.send('consent', 'go'),
  cancel: () => ipcRenderer.send('consent', 'cancel'),
  more: () => ipcRenderer.send('consent', 'more'),
});
