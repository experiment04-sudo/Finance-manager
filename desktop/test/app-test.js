/* Runs the real computer app (Electron) and checks it works and is locked down. Linux: run under xvfb-run. */
'use strict';
const { _electron: electron } = require('playwright');
const path = require('path'), fs = require('fs'), os = require('os');
let n = 0, failed = 0;
const ok = (m, c) => { n++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } };
const PIN = '258046';

async function launch(userData) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, '..'), '--user-data-dir=' + userData].concat(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : [])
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
  ok('the page has no access to Node or the computer, only the file functions (' + env.keys.join(',') + ')', !env.node && env.desk === 'object' && env.keys.join() === 'call,onFileChange');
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
  await win.waitForSelector('text=Excel file in Google Drive');
  await win.screenshot({ path: path.join(__dirname, 'desk-data.png') });
  ok('Sync and backup offers the Excel file in Google Drive', (await win.innerText('#root')).includes('Make a new file'));
  const info = await win.evaluate(() => window.fmDesk.call('info'));
  ok('the file functions answer from the computer side (' + info.plat + ')', info.plat === 'desktop' && info.file.set === false);
  const bad = await win.evaluate(() => window.fmDesk.call('nope').then(() => 'ran', e => e.code));
  ok('an unknown request from the page is refused', bad === 'BAD');

  /* make the Excel file through the app's own dialog (answered by the test) */
  const xl = path.join(userData, 'MyDrive', 'Finance.xlsx'); fs.mkdirSync(path.dirname(xl));
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, xl);
  await win.evaluate(() => { location.hash = 'set-data'; }); await win.waitForSelector('[data-act="xlnew"]');
  await win.click('[data-act="xlnew"]');
  await win.waitForSelector('.toast:has-text("Made Finance.xlsx")', { timeout: 20000 });
  const XLSX = require(path.join(__dirname, '..', 'www', 'xlsx.full.min.js'));
  let wb = XLSX.read(fs.readFileSync(xl));
  ok('“Make a new file” writes a real Excel file with readable sheets', wb.SheetNames.includes('Expenses') && XLSX.utils.sheet_to_json(wb.Sheets.Trackers, { header: 1 })[1][0] === 'Laptop tracker');
  await win.screenshot({ path: path.join(__dirname, 'desk-data.png') });
  /* the phone adds income; Google Drive for desktop brings the new file down */
  const sy = XLSX.utils.sheet_to_json(wb.Sheets._sync, { header: 1, defval: '' });
  sy.push(['i_phone1', Date.now(), JSON.stringify({ amount: 4500000, desc: 'Salary (added on phone)', cat: 'salary', date: new Date().toISOString().slice(0, 10), ts: Date.now() })]);
  wb.Sheets._sync = XLSX.utils.aoa_to_sheet(sy);
  await win.waitForTimeout(5500);
  fs.writeFileSync(xl, XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }));
  await win.waitForSelector('.toast:has-text("Updated from your Excel file")', { timeout: 20000 });
  await win.evaluate(() => { location.hash = 'income'; }); await win.waitForSelector('text=Salary (added on phone)');
  ok('when the phone’s version of the file arrives, the computer app picks it up by itself', true);
  await win.waitForTimeout(2500);
  wb = XLSX.read(fs.readFileSync(xl));
  ok('the file still has the phone’s income (nothing overwritten)', XLSX.utils.sheet_to_json(wb.Sheets._sync, { header: 1 }).some(r => r[0] === 'i_phone1'));
  /* a change on the computer then rewrites the readable sheets too */
  await win.evaluate(() => { location.hash = 'inc-new'; }); await win.waitForSelector('[data-i="amount"]'); await win.fill('[data-i="amount"]', '100'); await win.fill('[data-i="desc"]', 'Laptop income'); await win.click('[data-act="incsave"]');
  await win.waitForTimeout(3000); wb = XLSX.read(fs.readFileSync(xl));
  const incRows = XLSX.utils.sheet_to_json(wb.Sheets.Income, { header: 1 });
  ok('after a change on the computer, the Income sheet shows both incomes', incRows.some(r => r[1] === 'Salary (added on phone)') && incRows.some(r => r[1] === 'Laptop income'));

  const popup = await win.evaluate(() => !!window.open('https://example.com/'));
  ok('pop-up windows are blocked', !popup);
  await win.evaluate(() => { setTimeout(() => { location.href = 'https://example.com/'; }, 10); });
  await new Promise(r => setTimeout(r, 1500));
  ok('navigating away from the app is blocked', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())).startsWith('app://finance/'));
  await app.close();
  /* everything on disk is encrypted */
  const grep = dir => { let hit = []; for (const f of fs.readdirSync(dir, { recursive: true })) { if (f.startsWith('MyDrive')) continue; const p = path.join(dir, f); try { if (fs.statSync(p).isFile() && fs.readFileSync(p).includes('Laptop tracker')) hit.push(f); } catch (e) {} } return hit; };
  const hits = grep(userData);
  ok('nothing readable in the app’s own storage on disk (the Excel file is readable by design)' + (hits.length ? ' (found in ' + hits.join(', ') + ')' : ''), hits.length === 0);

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
