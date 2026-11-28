'use strict';
/* Finance for Windows: the same app as on the phone (www/), in a locked-down window. */
const { app, BrowserWindow, protocol, net, ipcMain, shell, safeStorage, dialog, Menu, session } = require('electron');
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
  /* test runs on Linux machines without a keyring only; never in the installed app */
  if (!app.isPackaged && process.env.FM_TEST === '1' && process.platform === 'linux' && safeStorage.setUsePlainTextEncryption) safeStorage.setUsePlainTextEncryption(true);
  serve();
  lockDown();
  const enc = {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: s => safeStorage.encryptString(String(s)).toString('base64'),
    decrypt: b => safeStorage.decryptString(Buffer.from(String(b), 'base64'))
  };
  cloud = createCloud({
    dir: app.getPath('userData'),
    fetch: (url, opts) => net.fetch(url, opts),
    openExternal: url => shell.openExternal(url),
    pickFolder: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Folder for the backup file', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    },
    protect: enc,
    now: () => Date.now()
  });
  /* the window can only call the listed backup/Drive methods, and only from the app's own page */
  ipcMain.handle('cloud', async (ev, m, o) => {
    if (!ev.senderFrame || !String(ev.senderFrame.url).startsWith(ORIGIN + '/')) return { err: { code: 'BAD', message: 'Not allowed' } };
    try { return { ok: await cloud.call(String(m), o) }; }
    catch (e) { return { err: { code: e.code || 'ERROR', message: String(e.message || e) } }; }
  });
  /* uploads that waited for the internet */
  setInterval(() => cloud.flush().catch(() => {}), 60000);
  setTimeout(() => cloud.flush().catch(() => {}), 5000);
  createWindow();
});

app.on('window-all-closed', () => app.quit());
