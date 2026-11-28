/* Runs the real computer app (Electron) and checks it works and is locked down. Linux: run under xvfb-run. */
'use strict';
const { _electron: electron } = require('playwright');
const path = require('path'), fs = require('fs'), os = require('os');
let n = 0, failed = 0;
const ok = (m, c) => { n++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } };
const PIN = '258046';

async function launch(userData) {
  const app = await electron.launch({
    env: Object.assign({}, process.env, { FM_TEST: '1' }),
    executablePath: require('electron'),
    args: [path.join(__dirname, '..'), '--user-data-dir=' + userData].concat(process.platform === 'linux' ? ['--password-store=basic'] : []).concat(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : [])
  });
  const win = await app.firstWindow();
  await win.waitForSelector('#lkpin', { timeout: 30000 });
  return { app, win };
}

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-desk-ud-'));
  let { app, win } = await launch(userData);
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  ok('the app opens at app://finance/ with the lock screen', win.url() === 'app://finance/index.html');
  const env = await win.evaluate(() => ({ node: typeof require !== 'undefined' || typeof process !== 'undefined', desk: typeof window.fmDesk, keys: Object.keys(window.fmDesk || {}) }));
  ok('the page has no access to Node or the computer, only the one backup function (' + env.keys.join(',') + ')', !env.node && env.desk === 'object' && env.keys.join() === 'call');
  const csp = await win.evaluate(() => new Promise(res => {
    let v = 'none'; document.addEventListener('securitypolicyviolation', e => { v = e.violatedDirective; }, { once: true });
    const s = document.createElement('script'); s.textContent = 'window.__inj = 1'; document.head.appendChild(s);
    setTimeout(() => res(window.__inj === 1 ? 'injected script ran' : 'blocked:' + v), 200); }));
  ok('the strict security policy applies: injected scripts don’t run (' + csp + ')', csp.startsWith('blocked:script-src'));

  await win.fill('#lkpin', PIN); await win.click('[data-lk="next"]'); await win.fill('#lkpin', PIN); await win.click('[data-lk="create"]');
  await win.waitForSelector('nav', { timeout: 30000 });
  await win.click('[data-act="newt"]'); await win.fill('#m-in', 'Laptop tracker'); await win.click('[data-act="mok"]');
  await win.waitForSelector('text=Laptop tracker');
  ok('PIN setup and a new tracker work', true);

  await win.evaluate(() => { location.hash = 'settings'; });
  await win.waitForSelector('text=Sync and backup');
  ok('settings say “Finance for Windows”', (await win.innerText('#root')).includes('Finance for Windows'));
  await win.evaluate(() => { location.hash = 'set-data'; });
  await win.waitForSelector('text=Backup file on this computer');
  await win.screenshot({ path: path.join(__dirname, 'desk-data.png') });
  ok('Sync and backup shows the backup file and Google Drive options', (await win.innerText('#root')).includes('Google Drive'));
  const info = await win.evaluate(() => window.fmDesk.call('info'));
  ok('the backup functions answer from the computer side (' + info.plat + ')', info.plat === 'desktop' && info.folder.set === false);
  const bad = await win.evaluate(() => window.fmDesk.call('nope').then(() => 'ran', e => e.code));
  ok('an unknown request from the page is refused', bad === 'BAD');
  const away = await win.evaluate(() => window.fmDesk.call('openUrl', { url: 'https://example.com/' }).then(() => 'opened', e => e.code));
  ok('the page can’t open arbitrary websites', away === 'BAD');
  await win.evaluate(() => { location.href = 'https://example.com/'; });
  await win.waitForTimeout(800);
  ok('navigating away from the app is blocked', win.url().startsWith('app://finance/'));
  const popup = await win.evaluate(() => !!window.open('https://example.com/'));
  ok('pop-up windows are blocked', !popup);

  await win.evaluate(() => { location.hash = 'set-google'; });
  await win.waitForSelector('text=Register this computer app');
  await win.screenshot({ path: path.join(__dirname, 'desk-google.png') });
  await win.fill('#gcid', '1234-abc.apps.googleusercontent.com'); await win.fill('#gcsec', 'GOCSPX-test-secret'); await win.click('[data-act="gsave"]');
  await win.waitForSelector('.toast:has-text("Now tap Connect")');
  const cfg = fs.readFileSync(path.join(userData, 'cloud.json'), 'utf8');
  ok('Client ID saved; the secret is not stored as text', cfg.includes('1234-abc') && !cfg.includes('GOCSPX-test-secret'));

  await win.waitForTimeout(500);
  await app.close();
  /* everything on disk is encrypted */
  const grep = dir => { let hit = []; for (const f of fs.readdirSync(dir, { recursive: true })) { const p = path.join(dir, f); try { if (fs.statSync(p).isFile() && fs.readFileSync(p).includes('Laptop tracker')) hit.push(f); } catch (e) {} } return hit; };
  const hits = grep(userData);
  ok('nothing readable in the app’s folder on disk' + (hits.length ? ' (found in ' + hits.join(', ') + ')' : ''), hits.length === 0);

  ({ app, win } = await launch(userData));
  await win.fill('#lkpin', PIN); await win.click('[data-lk="unlock"]');
  await win.waitForSelector('text=Laptop tracker', { timeout: 30000 });
  ok('after closing and reopening, the PIN opens the saved data', true);
  await app.close();

  errors.splice(0, errors.length, ...errors.filter(e => !/Executing inline script violates/.test(e)));
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); failed++; }
  console.log(failed ? 'FAILED: ' + failed : 'ALL ' + n + ' PASSED');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(1); });
