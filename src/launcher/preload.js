const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tapeo', {
  state: () => ipcRenderer.invoke('state'),
  open: id => ipcRenderer.invoke('open', id),
  login: () => ipcRenderer.invoke('login'),
  logout: () => ipcRenderer.invoke('logout'),
  account: () => ipcRenderer.invoke('account'),
  integrate: (what, on) => ipcRenderer.invoke('integrate', what, on),
  desk: (id, on) => ipcRenderer.invoke('desk', id, on),
  msclient: id => ipcRenderer.invoke('msclient', id),
  fileIcons: list => ipcRenderer.invoke('fileicons', list),
  welcome: orig => ipcRenderer.invoke('welcome', orig),
  reicons: () => ipcRenderer.invoke('reicons'),
  updCheck: () => ipcRenderer.invoke('upd-check'),
  updInstall: id => ipcRenderer.invoke('upd-install', id),
  updRemove: id => ipcRenderer.invoke('upd-remove', id),
  updRestart: () => ipcRenderer.invoke('upd-restart'),
  onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
});
