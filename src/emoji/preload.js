const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('emoji', {
  data: () => ipcRenderer.invoke('emoji-data'),
  pick: ch => ipcRenderer.invoke('emoji-pick', ch),
  close: () => ipcRenderer.invoke('emoji-close'),
  ready: () => ipcRenderer.send('emoji-ready'),
  deco: () => ipcRenderer.invoke('emoji-deco'),
  win: what => ipcRenderer.invoke('emoji-win', what),
  onState: fn => ipcRenderer.on('emoji-state', (_e, st) => fn(st)),
  onShow: fn => ipcRenderer.on('emoji-show', (_e, recent) => fn(recent)),
});
