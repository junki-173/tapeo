const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeoConsent', {
  go: () => ipcRenderer.send('consent', 'go'),
  cancel: () => ipcRenderer.send('consent', 'cancel'),
  more: () => ipcRenderer.send('consent', 'more'),
  // Hinweis „Office-Fenster schließen“ (closeinfo.js): what = 'ok' | 'more', never = Nicht wieder erinnern
  closing: (what, never) => ipcRenderer.send('closing', String(what), !!never),
  i18n: () => ipcRenderer.sendSync('i18n-dict'),
});
