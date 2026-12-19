const { contextBridge, ipcRenderer, webUtils } = require('electron');

// OS theke file drag kore window te felle dile khule jabe
const isFiles = e => e.dataTransfer?.types?.includes('Files');
document.addEventListener('dragover', e => { if (isFiles(e)) e.preventDefault(); }, true);
document.addEventListener('drop', e => {
  if (!isFiles(e)) return;
  e.preventDefault(); e.stopPropagation();
  ipcRenderer.send('openPaths', [...e.dataTransfer.files].map(f => webUtils.getPathForFile(f)));
}, true);

contextBridge.exposeInMainWorld('api', {
  open: () => ipcRenderer.invoke('open'),
  save: (file, text, name, enc) => ipcRenderer.invoke('save', file, text, name, enc),
  reread: (file, enc, isDirty) => ipcRenderer.invoke('reread', file, enc, isDirty),
  confirmClose: name => ipcRenderer.invoke('confirmClose', name),
  rename: (file, newName) => ipcRenderer.invoke('rename', file, newName),
  tabMenu: (file, isSplit, pinned) => ipcRenderer.invoke('tabMenu', file, isSplit, pinned),
  exportText: (text, name) => ipcRenderer.invoke('exportText', text, name),
  importSession: () => ipcRenderer.invoke('importSession'),
  pendingFiles: () => ipcRenderer.invoke('pendingFiles'),
  onOpenFiles: fn => ipcRenderer.on('openFiles', (_e, files) => fn(files)),
  loadSession: () => ipcRenderer.sendSync('loadSession'),
  saveSession: data => ipcRenderer.sendSync('saveSession', data),
  onCmd: fn => ipcRenderer.on('cmd', (_e, c) => fn(c))
});
