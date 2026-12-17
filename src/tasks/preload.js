const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeoTasks', {
  on: fn => ipcRenderer.on('tasks', (_e, s) => fn(s)),
  kill: (key, hard) => ipcRenderer.invoke('tasks-kill', String(key), !!hard),
  close: () => ipcRenderer.send('tasks-close'),
  i18n: () => ipcRenderer.sendSync('i18n-dict'),
});
