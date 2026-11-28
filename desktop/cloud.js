'use strict';
/*
 * The computer's side of automatic backup (same job as CloudPlugin/DriveClient on the phone):
 *  - the encrypted backup file in a folder you pick, rewritten after every change
 *  - Google Drive with the "only files this app created" permission (drive.file)
 *
 * Everything the app hands over here is already encrypted with your backup password.
 * The Google client secret and the sign-in token are encrypted with Windows' own protection
 * (DPAPI, through Electron's safeStorage), so they only work for your Windows account on this computer.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const NAME = 'Finance Manager sync.fmb';
const FILE = 'Finance Manager backup.fmb';

function coded(code, message) { const e = new Error(message); e.code = code; return e; }
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * deps: { dir, fetch, openExternal, pickFolder, protect: {encrypt(str)->b64, decrypt(b64)->str, available()}, now, endpoints? }
 */
function createCloud(deps) {
  const ep = Object.assign({
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    api: 'https://www.googleapis.com/drive/v3',
    up: 'https://www.googleapis.com/upload/drive/v3'
  }, deps.endpoints || {});
  const cfgPath = path.join(deps.dir, 'cloud.json');
  const outPath = path.join(deps.dir, 'drive-out.fmb');
  let access = null; /* {token, exp} in memory only */
  let pushing = null;

  function load() { try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (e) { return {}; } }
  function save(c) { writeAtomic(cfgPath, JSON.stringify(c)); }
  function update(f) { const c = load(); f(c); save(c); return c; }
  function writeAtomic(p, text) {
    const tmp = p + '.tmp-' + process.pid;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, p);
  }

  function status() {
    const c = load();
    return { connected: !!c.rt, email: c.email || '', pending: !!c.pending, needsMerge: !!c.needsMerge, lastPushAt: c.lastPushAt || 0, lastPullAt: c.lastPullAt || 0, error: c.lastError || '' };
  }

  /* ---------- the backup file ---------- */
  async function pickFolder() {
    const dir = await deps.pickFolder();
    if (!dir) throw coded('CANCELLED', 'cancelled');
    try { fs.accessSync(dir, fs.constants.W_OK); } catch (e) { throw coded('FOLDER', 'That folder can’t be written to. Choose another one.'); }
    update(c => { c.folder = dir; });
    const r = { name: path.basename(dir) || dir };
    try {
      const f = path.join(dir, FILE);
      if (fs.statSync(f).size < 40 * 1024 * 1024) r.existing = fs.readFileSync(f, 'utf8');
    } catch (e) { /* no backup there yet */ }
    return r;
  }
  function writeFile(text) {
    const c = load();
    if (!c.folder) throw coded('FOLDER', 'Choose a folder for the backup file.');
    if (!fs.existsSync(c.folder)) throw coded('FOLDER', 'The backup folder is gone. Choose it again.');
    writeAtomic(path.join(c.folder, FILE), String(text));
    return {};
  }

  /* ---------- Google sign-in (loopback + PKCE, the method Google recommends for desktop apps) ---------- */
  function setClient(id, secret) {
    if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) throw coded('BAD', 'That doesn’t look like a Client ID.');
    if (!deps.protect.available()) throw coded('BAD', 'Windows can’t protect the secret on this computer.');
    update(c => {
      if (c.clientId && c.clientId !== id) { delete c.rt; delete c.email; delete c.fileId; c.known = ''; }
      c.clientId = id;
      if (secret) c.secretEnc = deps.protect.encrypt(String(secret).trim());
    });
    access = null;
    return {};
  }
  function client() {
    const c = load();
    if (!c.clientId || !c.secretEnc) throw coded('NOT_SET_UP', 'Add your Google Client ID and secret first (Set up Google, step 5).');
    return { id: c.clientId, secret: deps.protect.decrypt(c.secretEnc) };
  }

  async function form(url, body) {
    let r;
    try { r = await deps.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() }); }
    catch (e) { throw coded('OFFLINE', 'No internet connection'); }
    const j = await r.json().catch(() => ({}));
    return { status: r.status, j };
  }

  /* a one-time listener on this computer only (127.0.0.1) that receives Google's answer */
  function loopback(state, timeoutMs) {
    return new Promise((ready, fail) => {
      let settle;
      const result = new Promise((res, rej) => { settle = { res, rej }; });
      result.catch(() => {});
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
        const okState = u.searchParams.get('state') === state;
        const code = u.searchParams.get('code'), err = u.searchParams.get('error');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
        res.end('<!doctype html><meta charset="utf-8"><title>Finance</title><body style="font:16px system-ui;margin:40px;color:#1d1d1f">' +
          (okState && code ? '<h2>Connected</h2><p>You can close this tab and go back to Finance.</p>' : '<h2>Not connected</h2><p>Go back to Finance and try again.</p>') + '</body>');
        clearTimeout(t); srv.close();
        if (!okState) settle.rej(coded('ERROR', 'Sign-in answer didn’t match. Try again.'));
        else if (code) settle.res(code);
        else settle.rej(coded(err === 'access_denied' ? 'CANCELLED' : 'ERROR', err === 'access_denied' ? 'cancelled' : 'Google said: ' + err));
      });
      const t = setTimeout(() => { srv.close(); settle.rej(coded('CANCELLED', 'Sign-in took too long. Try again.')); }, timeoutMs);
      srv.on('error', e => { clearTimeout(t); fail(coded('ERROR', 'Couldn’t start sign-in: ' + e.message)); });
      srv.listen(0, '127.0.0.1', () => ready({ port: srv.address().port, result }));
    });
  }

  async function connect() {
    const cl = client();
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(24));
    const lb = await loopback(state, 5 * 60000);
    const redirect = 'http://127.0.0.1:' + lb.port;
    const q = new URLSearchParams({ client_id: cl.id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent' });
    await deps.openExternal(ep.auth + '?' + q.toString());
    const code = await lb.result;
    const r = await form(ep.token, { code, client_id: cl.id, client_secret: cl.secret, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect });
    if (r.status !== 200 || !r.j.access_token) {
      if (r.j.error === 'invalid_client') throw coded('NOT_SET_UP', 'Google doesn’t recognise the Client ID or secret. Check step 5.');
      throw coded('ERROR', 'Google refused the sign-in' + (r.j.error ? ' (' + r.j.error + ')' : ''));
    }
    if (!String(r.j.scope || SCOPE).includes(SCOPE)) throw coded('CONSENT', 'Tick the Google Drive box when Google asks, then try again.');
    access = { token: r.j.access_token, exp: deps.now() + (r.j.expires_in || 3600) * 1000 - 60000 };
    const email = await aboutEmail().catch(() => '');
    update(c => {
      if (r.j.refresh_token) c.rt = deps.protect.encrypt(r.j.refresh_token);
      c.email = email; c.lastError = '';
      if (!c.rt) throw coded('ERROR', 'Google didn’t allow staying signed in. Remove the app’s access in your Google account and connect again.');
    });
    return status();
  }

  async function token() {
    if (access && access.exp > deps.now()) return access.token;
    const c = load();
    if (!c.rt) throw coded('CONSENT', 'Connect Google Drive first.');
    const cl = client();
    const r = await form(ep.token, { client_id: cl.id, client_secret: cl.secret, refresh_token: deps.protect.decrypt(c.rt), grant_type: 'refresh_token' });
    if (r.status !== 200 || !r.j.access_token) {
      if (r.j.error === 'invalid_grant') { update(x => { delete x.rt; x.lastError = 'Google access expired. Tap Connect.'; }); throw coded('CONSENT', 'Google access expired. Tap Connect.'); }
      if (r.j.error === 'invalid_client') throw coded('NOT_SET_UP', 'Google doesn’t recognise the Client ID or secret. Check step 5.');
      throw coded('ERROR', 'Couldn’t sign in to Google (' + (r.j.error || r.status) + ')');
    }
    access = { token: r.j.access_token, exp: deps.now() + (r.j.expires_in || 3600) * 1000 - 60000 };
    return access.token;
  }

  /* ---------- Drive ---------- */
  async function api(method, url, body, type) {
    const t = await token();
    let r;
    try { r = await deps.fetch(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + t }, type ? { 'Content-Type': type } : {}), body }); }
    catch (e) { throw coded('OFFLINE', 'No internet connection'); }
    if (r.status === 401) { access = null; throw coded('CONSENT', 'Google access expired. Tap Connect.'); }
    const text = await r.text();
    if (r.status === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(text)) throw coded('NOT_SET_UP', 'The Google Drive API is off in your Google Cloud project. Do step 2 of the Google setup.');
    return { status: r.status, text };
  }
  const okj = (r, what) => { if (r.status >= 400) throw coded(r.status >= 500 || r.status === 429 ? 'OFFLINE' : 'ERROR', 'Google Drive error ' + r.status + ' (' + what + ')'); return JSON.parse(r.text || '{}'); };

  async function aboutEmail() { const j = okj(await api('GET', ep.api + '/about?fields=user(emailAddress)'), 'about'); return (j.user && j.user.emailAddress) || ''; }

  async function locate() {
    const c = load();
    if (c.fileId) {
      const r = await api('GET', ep.api + '/files/' + encodeURIComponent(c.fileId) + '?fields=id,version,trashed');
      if (r.status === 200) { const j = JSON.parse(r.text); if (!j.trashed) return j; }
      else if (r.status !== 404) okj(r, 'file');
    }
    const q = "name = '" + NAME + "' and trashed = false and appProperties has { key='fm' and value='sync1' }";
    const j = okj(await api('GET', ep.api + '/files?spaces=drive&orderBy=modifiedTime%20desc&pageSize=5&fields=files(id,version)&q=' + encodeURIComponent(q)), 'search');
    const f = (j.files || [])[0] || null;
    update(x => { if (f) x.fileId = f.id; else delete x.fileId; });
    return f;
  }

  async function pull() {
    const f = await locate();
    if (!f) { update(c => { c.known = ''; c.needsMerge = false; c.lastPullAt = deps.now(); c.lastError = ''; }); return { exists: false }; }
    const r = await api('GET', ep.api + '/files/' + encodeURIComponent(f.id) + '?alt=media');
    if (r.status >= 400) okj(r, 'download');
    update(c => { c.known = String(f.version); c.needsMerge = false; c.lastPullAt = deps.now(); c.lastError = ''; });
    return { exists: true, text: r.text, version: String(f.version) };
  }

  /* upload only if Drive still has the version we last saw; otherwise wait for a merge */
  async function pushStaged() {
    if (!fs.existsSync(outPath)) { update(c => { c.pending = false; }); return; }
    const data = fs.readFileSync(outPath), mtime = fs.statSync(outPath).mtimeMs;
    const known = load().known || '';
    const cur = await locate();
    let version;
    if (!cur) {
      const boundary = 'fm' + crypto.randomBytes(12).toString('hex');
      const meta = { name: NAME, mimeType: 'application/octet-stream', description: 'Encrypted Finance Manager data. Open it with the Finance app and your backup password.', appProperties: { fm: 'sync1' } };
      const body = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n'), data, Buffer.from('\r\n--' + boundary + '--')]);
      const j = okj(await api('POST', ep.up + '/files?uploadType=multipart&fields=id,version', body, 'multipart/related; boundary=' + boundary), 'create');
      update(c => { c.fileId = j.id; });
      version = String(j.version);
    } else {
      if (String(cur.version) !== known) { update(c => { c.needsMerge = true; }); return; }
      const j = okj(await api('PATCH', ep.up + '/files/' + encodeURIComponent(cur.id) + '?uploadType=media&fields=id,version', data, 'application/octet-stream'), 'upload');
      version = String(j.version);
    }
    let newer = false;
    try { newer = fs.statSync(outPath).mtimeMs !== mtime; } catch (e) {}
    if (!newer) try { fs.unlinkSync(outPath); } catch (e) {}
    update(c => { c.known = version; c.needsMerge = false; c.pending = newer; c.lastPushAt = deps.now(); c.lastError = ''; });
  }
  async function push(text) {
    if (!load().rt) throw coded('CONSENT', 'Connect Google Drive first.');
    writeAtomic(outPath, String(text));
    update(c => { c.pending = true; });
    await flush();
    return status();
  }
  /* also called every minute while the app runs: uploads anything that waited for internet */
  async function flush() {
    if (pushing) { await pushing.catch(() => {}); }
    const c = load();
    if (!c.rt || !c.pending || c.needsMerge) return;
    pushing = pushStaged().catch(e => {
      if (e.code !== 'OFFLINE') update(x => { x.lastError = e.message; });
      if (e.code === 'CONSENT' || e.code === 'NOT_SET_UP') throw e;
    }).finally(() => { pushing = null; });
    await pushing;
  }

  async function disconnect() {
    const c = load();
    if (c.rt) {
      /* tell Google to drop the access too (best effort) */
      try { await deps.fetch(ep.revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(deps.protect.decrypt(c.rt)) }); } catch (e) {}
    }
    access = null;
    update(x => { delete x.rt; delete x.email; delete x.fileId; x.known = ''; x.pending = false; x.needsMerge = false; x.lastError = ''; });
    try { fs.unlinkSync(outPath); } catch (e) {}
    return {};
  }

  function wipe() {
    access = null;
    try { fs.unlinkSync(cfgPath); } catch (e) {}
    try { fs.unlinkSync(outPath); } catch (e) {}
    return {};
  }

  /* the only methods the app window can call */
  const methods = {
    info: () => { const c = load(); return { plat: 'desktop', folder: { set: !!c.folder, ok: !!c.folder && fs.existsSync(c.folder), name: c.folder ? path.basename(c.folder) : '' }, drive: status(), client: !!(c.clientId && c.secretEnc), clientId: c.clientId || '' }; },
    pickFolder: () => pickFolder(),
    writeFile: o => writeFile(o.text),
    forgetFolder: () => { update(c => { delete c.folder; }); return {}; },
    openUrl: async o => {
      const u = String(o.url || '');
      if (!/^https:\/\/(console\.cloud\.google\.com|myaccount\.google\.com)\//.test(u)) throw coded('BAD', 'Not allowed');
      await deps.openExternal(u); return {};
    },
    setClient: o => setClient(String(o.id || '').trim(), String(o.secret || '')),
    driveConnect: () => connect(),
    driveStatus: () => status(),
    drivePull: () => pull(),
    drivePush: o => push(o.text),
    driveDisconnect: () => disconnect(),
    wipe: () => wipe()
  };
  async function call(m, o) {
    if (!Object.prototype.hasOwnProperty.call(methods, m)) throw coded('BAD', 'Unknown');
    return methods[m](o && typeof o === 'object' ? o : {});
  }
  return { call, flush, status };
}

module.exports = { createCloud, NAME, FILE };
