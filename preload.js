const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('browserApi', {
  onOpenTab: (callback) => ipcRenderer.on('open-tab', (_e, url) => callback(url)),
  onHotkey: (callback) => ipcRenderer.on('hotkey', (_e, action) => callback(action)),
  setTheme: (theme) => ipcRenderer.invoke('set-theme', theme),

  // Загрузки
  onDownloadUpdate: (callback) => ipcRenderer.on('download-update', (_e, data) => callback(data)),
  openDownload: (id) => ipcRenderer.invoke('download-open', id),
  showDownload: (id) => ipcRenderer.invoke('download-show', id),
  cancelDownload: (id) => ipcRenderer.invoke('download-cancel', id)
});
