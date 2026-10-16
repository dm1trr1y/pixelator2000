const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  saveFile: (defaultName, data, filters) =>
    ipcRenderer.invoke('save-file', { defaultName, data, filters }),
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
});
