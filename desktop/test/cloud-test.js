/* Tests the computer's Google sign-in and Drive logic against a simulated Google (no network needed). */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), http = require('http');
const { createCloud, FILE } = require('../cloud');

let n = 0, failed = 0;
const ok = (m, c) => { n++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } };
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* ---- simulated Google ---- */
const G = { files: {}, nextId: 1, codes: {}, rts: {}, ats: {}, revoked: [], offline: false, log: [] };
function resp(status, body) { return { status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body), text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }; }
async function fakeFetch(url, opts) {
  opts = opts || {};
  if (G.offline) throw new TypeError('net::ERR_INTERNET_DISCONNECTED');
  const u = new URL(url), method = opts.method || 'GET';
  G.log.push(method + ' ' + u.pathname);
  if (u.host === 'oauth2.googleapis.com' && u.pathname === '/token') {
    const p = new URLSearchParams(opts.body);
    if (p.get('client_id') !== '123-abc.apps.googleusercontent.com' || p.get('client_secret') !== 'GOCSPX-secret') return resp(401, { error: 'invalid_client' });
    if (p.get('grant_type') === 'authorization_code') {
      const c = G.codes[p.get('code')];
      if (!c) return resp(400, { error: 'invalid_grant' });
      const ch = b64url(crypto.createHash('sha256').update(p.get('code_verifier')).digest());
      if (ch !== c.challenge) return resp(400, { error: 'invalid_grant', why: 'pkce' });
      if (p.get('redirect_uri') !== c.redirect) return resp(400, { error: 'redirect_uri_mismatch' });
      const at = 'at-' + crypto.randomBytes(6).toString('hex'), rt = 'rt-' + crypto.randomBytes(6).toString('hex');
      G.ats[at] = true; G.rts[rt] = true;
      return resp(200, { access_token: at, refresh_token: rt, expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
    }
    if (p.get('grant_type') === 'refresh_token') {
      if (!G.rts[p.get('refresh_token')]) return resp(400, { error: 'invalid_grant' });
      const at = 'at-' + crypto.randomBytes(6).toString('hex'); G.ats[at] = true; G.refreshes = (G.refreshes || 0) + 1;
      return resp(200, { access_token: at, expires_in: 3600 });
    }
  }
  if (u.host === 'oauth2.googleapis.com' && u.pathname === '/revoke') { G.revoked.push(new URLSearchParams(opts.body).get('token')); return resp(200, {}); }
  const auth = (opts.headers || {}).Authorization || '';
  if (!G.ats[auth.replace('Bearer ', '')]) return resp(401, { error: 'unauthorized' });
  if (u.pathname === '/drive/v3/about') return resp(200, { user: { emailAddress: 'me@gmail.com' } });
  if (u.pathname === '/drive/v3/files' && method === 'GET') {
    const files = Object.values(G.files).filter(f => !f.trashed && f.name === 'Finance Manager sync.fmb' && f.appProperties && f.appProperties.fm === 'sync1');
    return resp(200, { files: files.map(f => ({ id: f.id, version: String(f.version) })) });
  }
  let m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
  if (m && method === 'GET') {
    const f = G.files[m[1]]; if (!f) return resp(404, { error: 'notFound' });
    if (u.searchParams.get('alt') === 'media') return resp(200, f.data.toString('utf8'));
    return resp(200, { id: f.id, version: String(f.version), trashed: !!f.trashed });
  }
  if (u.pathname === '/upload/drive/v3/files' && method === 'POST') {
    const body = Buffer.from(opts.body), ct = opts.headers['Content-Type'], bd = /boundary=(.*)$/.exec(ct)[1];
    const parts = body.toString('latin1').split('--' + bd);
    const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
    const data = Buffer.from(parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''), 'latin1');
    const id = 'f' + (G.nextId++); G.files[id] = Object.assign({ id, version: 1, data }, meta);
    return resp(200, { id, version: '1' });
  }
  m = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
  if (m && method === 'PATCH') { const f = G.files[m[1]]; if (!f) return resp(404, {}); f.data = Buffer.from(opts.body); f.version++; return resp(200, { id: f.id, version: String(f.version) }); }
  return resp(404, { error: 'unknown ' + method + ' ' + u.pathname });
}

/* the "browser": follows the sign-in link like a user clicking Allow */
let browserMode = 'allow';
async function openExternal(url) {
  const u = new URL(url);
  if (u.host !== 'accounts.google.com') { G.opened = url; return; }
  const redirect = u.searchParams.get('redirect_uri');
  const code = 'code-' + crypto.randomBytes(6).toString('hex');
  G.codes[code] = { challenge: u.searchParams.get('code_challenge'), redirect };
  G.authUrl = u;
  const q = browserMode === 'allow' ? '?code=' + code + '&state=' + u.searchParams.get('state') : browserMode === 'deny' ? '?error=access_denied&state=' + u.searchParams.get('state') : '?code=' + code + '&state=forged';
  setTimeout(() => http.get(redirect + '/' + q, r => r.resume()), 20);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-desk-'));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-folder-'));
  let now = 1_800_000_000_000;
  /* stand-in for Windows DPAPI: real encryption with a key the test keeps */
  const K = crypto.randomBytes(32);
  const protect = { available: () => true,
    encrypt: s => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K, iv); const ct = Buffer.concat([c.update(s, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); },
    decrypt: b => { const x = Buffer.from(b, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', K, x.subarray(0, 12)); d.setAuthTag(x.subarray(12, 28)); return Buffer.concat([d.update(x.subarray(28)), d.final()]).toString('utf8'); } };
  let pick = folder;
  const mk = () => createCloud({ dir, fetch: fakeFetch, openExternal, pickFolder: async () => pick, protect, now: () => now });
  const c = mk();
  const call = (m, o) => c.call(m, o).then(r => r, e => ({ __err: e }));
  const cfg = () => fs.readFileSync(path.join(dir, 'cloud.json'), 'utf8');

  console.log('Client ID and secret');
  ok('a wrong-looking Client ID is refused', (await call('setClient', { id: 'nope', secret: 'x' })).__err.code === 'BAD');
  ok('connecting before the client is set says what to do', (await call('driveConnect')).__err.code === 'NOT_SET_UP');
  await call('setClient', { id: '123-abc.apps.googleusercontent.com', secret: 'GOCSPX-secret' });
  ok('the client secret is stored encrypted, never as text', !cfg().includes('GOCSPX-secret'));
  ok('only listed methods can be called', (await call('readAnyFile', { p: '/etc/passwd' })).__err.code === 'BAD');
  ok('openUrl only opens Google’s setup pages', (await call('openUrl', { url: 'https://evil.example/' })).__err && !(await call('openUrl', { url: 'https://console.cloud.google.com/projectcreate' })).__err);

  console.log('Sign-in');
  browserMode = 'forged';
  ok('a sign-in answer with the wrong state is refused', (await call('driveConnect')).__err.code === 'ERROR');
  browserMode = 'deny';
  ok('pressing Cancel at Google is reported as cancelled', (await call('driveConnect')).__err.code === 'CANCELLED');
  browserMode = 'allow';
  const st = await call('driveConnect');
  ok('connects: ' + JSON.stringify({ connected: st.connected, email: st.email }), st.connected && st.email === 'me@gmail.com');
  ok('sign-in uses PKCE (S256), a random state, only the drive.file permission, and a 127.0.0.1 redirect',
    G.authUrl.searchParams.get('code_challenge_method') === 'S256' && G.authUrl.searchParams.get('state').length >= 30 &&
    G.authUrl.searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.file' && /^http:\/\/127\.0\.0\.1:\d+$/.test(G.authUrl.searchParams.get('redirect_uri')));
  ok('the sign-in token is stored encrypted', !/rt-[0-9a-f]{12}/.test(cfg()));

  console.log('Drive');
  let r = await call('drivePull');
  ok('no file yet → exists: false', r.exists === false);
  r = await call('drivePush', { text: '{"fmEnc":1,"n":1}' });
  const id = Object.keys(G.files)[0];
  ok('first upload creates one file, tagged for this app', id && G.files[id].appProperties.fm === 'sync1' && G.files[id].data.toString() === '{"fmEnc":1,"n":1}' && !r.pending);
  await call('drivePush', { text: '{"fmEnc":1,"n":2}' });
  ok('the next upload replaces it (version 2)', G.files[id].version === 2 && G.files[id].data.toString() === '{"fmEnc":1,"n":2}');
  /* another device uploads in between */
  G.files[id].data = Buffer.from('{"fmEnc":1,"phone":1}'); G.files[id].version++;
  r = await call('drivePush', { text: '{"fmEnc":1,"n":3}' });
  ok('if the phone changed the file meanwhile, nothing is overwritten and the app is told to merge', r.needsMerge && G.files[id].data.toString() === '{"fmEnc":1,"phone":1}');
  r = await call('drivePull');
  ok('pull returns the phone’s version', r.exists && r.text === '{"fmEnc":1,"phone":1}');
  r = await call('drivePush', { text: '{"fmEnc":1,"merged":1}' });
  ok('after merging, the upload goes through', !r.needsMerge && G.files[id].data.toString() === '{"fmEnc":1,"merged":1}');

  console.log('No internet, expiry, removal');
  G.offline = true;
  r = await call('drivePush', { text: '{"fmEnc":1,"offline":1}' });
  ok('offline: the upload waits (pending), no error shown', r.pending && !r.error);
  G.offline = false;
  await c.flush();
  ok('back online: the waiting upload goes through', G.files[id].data.toString() === '{"fmEnc":1,"offline":1}' && !c.status().pending);
  const c2 = mk();
  await c2.call('drivePush', { text: '{"fmEnc":1,"restart":1}' });
  ok('after restarting the app, it signs in again from the saved token without asking', G.files[id].data.toString() === '{"fmEnc":1,"restart":1}');
  now += 2 * 3600 * 1000; const before = G.refreshes || 0;
  await call('drivePull');
  ok('an expired access token is renewed automatically', (G.refreshes || 0) > before);
  G.rts = {}; now += 2 * 3600 * 1000;
  r = await call('drivePull');
  ok('if access was removed in the Google account, it asks you to connect again', r.__err && r.__err.code === 'CONSENT' && !c.status().connected);
  await call('driveConnect');
  delete G.files[id];
  r = await call('drivePush', { text: '{"fmEnc":1,"again":1}' });
  ok('if the file was deleted from Drive, it’s created again', Object.values(G.files).some(f => f.data.toString() === '{"fmEnc":1,"again":1}'));

  console.log('Backup file in a folder');
  r = await call('pickFolder');
  ok('choosing an empty folder', r.name === path.basename(folder) && !r.existing);
  await call('writeFile', { text: 'ENCRYPTED-1' });
  await call('writeFile', { text: 'ENCRYPTED-2' });
  ok('the file is written and replaced whole each time', fs.readFileSync(path.join(folder, FILE), 'utf8') === 'ENCRYPTED-2' && fs.readdirSync(folder).length === 1);
  r = await call('pickFolder');
  ok('choosing a folder that has a backup returns it (to restore on a new computer)', r.existing === 'ENCRYPTED-2');

  console.log('Disconnect and erase');
  const rtBefore = protect.decrypt(JSON.parse(cfg()).rt);
  await call('driveDisconnect');
  ok('disconnect asks Google to revoke the access and forgets the token', G.revoked.includes(rtBefore) && !JSON.parse(cfg()).rt);
  await call('wipe');
  ok('erase removes this computer’s settings and tokens', !fs.existsSync(path.join(dir, 'cloud.json')));

  console.log(failed ? 'FAILED: ' + failed + ' of ' + n : 'ALL ' + n + ' PASSED');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(1); });
