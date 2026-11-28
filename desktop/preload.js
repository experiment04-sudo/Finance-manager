'use strict';
/* The only thing the app page gets from the computer: one function for backup and Google Drive. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fmDesk', {
  call: (m, o) => ipcRenderer.invoke('cloud', String(m), o && typeof o === 'object' ? JSON.parse(JSON.stringify(o)) : {})
    .then(r => (r && r.err ? Promise.reject(r.err) : r && r.ok))
});
