'use strict';
/* The only things the app page gets from the computer: reading/writing its one Excel file, and a nudge when that file changed. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fmDesk', {
  call: (m, o) => ipcRenderer.invoke('cloud', String(m), o && typeof o === 'object' ? JSON.parse(JSON.stringify(o)) : {})
    .then(r => (r && r.err ? Promise.reject(r.err) : r && r.ok)),
  onFileChange: cb => { if (typeof cb === 'function') ipcRenderer.on('file-changed', () => cb()); }
});
