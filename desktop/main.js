'use strict';
/* Finance for Windows: the same app as on the phone (www/), in a locked-down window. */
const { app, BrowserWindow, protocol, net, ipcMain, dialog, Menu, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createCloud } = require('./cloud');

const ORIGIN = 'app://finance';
const WWW = path.join(__dirname, 'www');

/* the app is served from app://finance/ (not file://) so it gets a proper, private origin and its strict CSP applies */
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let cloud = null;

function serve() {
  protocol.handle('app', req => {
    const u = new URL(req.url);
    if (u.host !== 'finance') return new Response('Not found', { status: 404 });
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(WWW, rel));
    /* nothing outside the app's own folder */
    if (!file.startsWith(WWW + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function lockDown() {
  const ses = session.defaultSession;
  /* no camera, microphone, location, notifications…; only writing to the clipboard (Copy buttons) */
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
  ses.setPermissionCheckHandler((wc, perm) => perm === 'clipboard-sanitized-write');
  app.on('web-contents-created', (e, wc) => {
    wc.on('will-navigate', (ev, url) => { if (!url.startsWith(ORIGIN + '/')) ev.preventDefault(); });
    wc.on('will-redirect', (ev, url) => { if (!url.startsWith(ORIGIN + '/')) ev.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', ev => ev.preventDefault());
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 820, minWidth: 380, minHeight: 560,
    title: 'Finance', backgroundColor: '#f6f6f4', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      spellcheck: false, devTools: !app.isPackaged
    }
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL(ORIGIN + '/index.html');
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  serve();
  lockDown();
  /* Google Drive for desktop shows Drive as a drive letter (usually G:) with a "My Drive" folder */
  const driveDir = () => {
    if (process.platform !== 'win32') return null;
    for (const l of 'GHIJKLMNOPQRSTUVWXYZDEF') { const d = l + ':\\My Drive'; try { if (fs.existsSync(d)) return d; } catch (e) {} }
    return null;
  };
  const filters = [{ name: 'Excel', extensions: ['xlsx'] }];
  cloud = createCloud({
    dir: app.getPath('userData'),
    driveDir,
    pickSave: async start => {
      const r = await dialog.showSaveDialog(win, { title: 'Make the Finance Excel file', defaultPath: path.join(start || app.getPath('documents'), 'Finance.xlsx'), filters });
      return r.canceled ? null : r.filePath;
    },
    pickOpen: async start => {
      const r = await dialog.showOpenDialog(win, { title: 'Choose the Finance Excel file', defaultPath: start || app.getPath('documents'), filters, properties: ['openFile'] });
      return r.canceled ? null : r.filePaths[0];
    },
    onChange: () => { if (win && !win.isDestroyed()) win.webContents.send('file-changed'); }
  });
  /* the window can only call the listed Excel-file methods, and only from the app's own page */
  ipcMain.handle('cloud', async (ev, m, o) => {
    if (!ev.senderFrame || !String(ev.senderFrame.url).startsWith(ORIGIN + '/')) return { err: { code: 'BAD', message: 'Not allowed' } };
    try { return { ok: await cloud.call(String(m), o) }; }
    catch (e) { return { err: { code: e.code || 'ERROR', message: String(e.message || e) } }; }
  });
  createWindow();
});

app.on('window-all-closed', () => app.quit());
