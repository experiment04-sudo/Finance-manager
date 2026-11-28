/* Tests the computer's Excel-file access (no Electron needed). */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { createCloud } = require('../cloud');

let n = 0, failed = 0;
const ok = (m, c) => { n++; if (c) console.log('  ✓ ' + m); else { failed++; console.log('  ✗ ' + m); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-desk-'));
  const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-mydrive-'));
  let next = null, changes = 0;
  const mk = () => createCloud({ dir, driveDir: () => drive, pickSave: async () => next, pickOpen: async () => next, onChange: () => { changes++; } });
  const c = mk();
  const call = (m, o) => c.call(m, o).then(r => r, e => ({ __err: e }));
  const bytes = s => Buffer.from(s.padEnd(200, '.')).toString('base64');

  ok('only the listed methods can be called', (await call('readAnyFile', { p: '/etc/passwd' })).__err.code === 'BAD');
  ok('reading before a file is chosen says to choose it', (await call('readFile')).__err.code === 'FILE');
  next = null;
  ok('cancelling the file screen is reported as cancelled', (await call('pickFile', { mode: 'create' })).__err.code === 'CANCELLED');
  next = path.join(drive, 'notes.txt');
  ok('only .xlsx files are accepted', (await call('pickFile', { mode: 'create' })).__err.code === 'FILE');

  const f = path.join(drive, 'Finance.xlsx');
  next = f;
  let r = await call('pickFile', { mode: 'create' });
  ok('making a new file in the Drive folder: ' + JSON.stringify(r), r.name === 'Finance.xlsx' && r.where === 'Google Drive' && !r.b64);
  ok('writing too little is refused (never blanks the file)', (await call('writeFile', { b64: Buffer.from('x').toString('base64') })).__err.code === 'WRITE');
  await call('writeFile', { b64: bytes('VERSION-1') });
  await call('writeFile', { b64: bytes('VERSION-2') });
  ok('the file is replaced whole, with no leftover temp files', fs.readFileSync(f, 'utf8').startsWith('VERSION-2') && fs.readdirSync(drive).join() === 'Finance.xlsx');
  r = await call('readFile');
  ok('reading gives back exactly what is in the file', Buffer.from(r.b64, 'base64').toString().startsWith('VERSION-2'));

  /* the phone's version arrives through Google Drive for desktop */
  changes = 0;
  await wait(5200);
  fs.writeFileSync(f, 'FROM-PHONE'.padEnd(200, '.'));
  await wait(9000);
  ok('when the file changes on disk, the app is told (' + changes + ')', changes >= 1);
  changes = 0;
  await call('writeFile', { b64: bytes('VERSION-3') });
  await wait(9000);
  ok('its own writes don’t count as a change from the other device', changes === 0);

  const c2 = mk();
  r = await c2.call('info');
  ok('after restarting, it remembers the file: ' + JSON.stringify(r.file), r.file.set && r.file.ok && r.file.where === 'Google Drive');
  c2.stop();

  next = f;
  r = await call('pickFile', { mode: 'open' });
  ok('choosing an existing file returns its contents', Buffer.from(r.b64, 'base64').toString().startsWith('VERSION-3'));
  fs.unlinkSync(f);
  ok('if the file was deleted, it says so instead of making one silently', (await call('readFile')).__err.code === 'FILE');
  await call('forgetFile');
  ok('Stop forgets the file', !(await call('info')).file.set);
  c.stop();

  console.log(failed ? 'FAILED: ' + failed + ' of ' + n : 'ALL ' + n + ' PASSED');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(1); });
