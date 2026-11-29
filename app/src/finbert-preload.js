'use strict';
// bridge for the hidden FinBERT window
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fb', {
  onJob: f => ipcRenderer.on('fb:job', (_e, j) => f(j)),
  reply: m => ipcRenderer.send('fb:msg', m)
});
