'use strict';
/*
 * The computer's side of the Excel file: the one .xlsx you pick (normally on the G: drive that
 * Google Drive for desktop provides). The app page reads and writes it through the few methods
 * below; it can't reach any other file. When your phone updates the file (Drive brings the new
 * version down), the page is told so it can merge right away.
 */
const fs = require('fs');
const path = require('path');

const MAX = 30 * 1024 * 1024;
function coded(code, message) { const e = new Error(message); e.code = code; return e; }

/** deps: { dir, pickSave(defaultDir) -> path|null, pickOpen(defaultDir) -> path|null, driveDir() -> path|null, onChange(), openExternal } */
function createCloud(deps) {
  const cfgPath = path.join(deps.dir, 'cloud.json');
  let watched = null, lastOwnWrite = 0;

  function load() { try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (e) { return {}; } }
  function save(c) { const t = cfgPath + '.tmp'; fs.writeFileSync(t, JSON.stringify(c), { mode: 0o600 }); fs.renameSync(t, cfgPath); }
  function where(p) { const d = deps.driveDir && deps.driveDir(); return d && p.toLowerCase().startsWith(d.toLowerCase()) ? 'Google Drive' : 'this computer'; }

  function watch() {
    if (watched) { fs.unwatchFile(watched); watched = null; }
    const c = load();
    if (!c.file) return;
    watched = c.file;
    fs.watchFile(watched, { interval: 4000 }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs && Date.now() - lastOwnWrite > 5000) deps.onChange();
    });
  }

  function readBytes(p) {
    const st = fs.statSync(p);
    if (st.size > MAX) throw coded('READ', 'The Excel file is too big');
    return fs.readFileSync(p);
  }

  async function pickFile(mode) {
    const start = (deps.driveDir && deps.driveDir()) || null;
    const p = mode === 'create' ? await deps.pickSave(start) : await deps.pickOpen(start);
    if (!p) throw coded('CANCELLED', 'cancelled');
    if (!/\.xlsx$/i.test(p)) throw coded('FILE', 'Pick an Excel file (.xlsx).');
    const r = { name: path.basename(p), where: where(p) };
    if (mode !== 'create' || fs.existsSync(p)) {
      try { if (fs.existsSync(p)) { const b = readBytes(p); if (b.length) r.b64 = b.toString('base64'); } }
      catch (e) { if (e.code === 'EBUSY' || e.code === 'EPERM') throw coded('FILE', 'The file is open in Excel. Close it and try again.'); throw e; }
    }
    /* like Android's "create": an empty file now, filled by the first update */
    if (mode === 'create' && !fs.existsSync(p)) fs.writeFileSync(p, '');
    const c = load(); c.file = p; save(c); watch();
    return r;
  }

  function current() {
    const c = load();
    if (!c.file) throw coded('FILE', 'Choose the Excel file again.');
    return c.file;
  }

  function readFile() {
    const p = current();
    if (!fs.existsSync(p)) throw coded('FILE', 'The Excel file is gone (deleted or moved). Choose it again or make a new one.');
    try { return { b64: readBytes(p).toString('base64') }; }
    catch (e) { if (e.code === 'EBUSY' || e.code === 'EPERM') throw coded('BUSY', 'The Excel file is open in Excel. Close it; the app tries again in a minute.'); throw e; }
  }

  /* written in full beside the file, then swapped in, so a crash never leaves half a file */
  function writeFile(b64) {
    const p = current(), data = Buffer.from(String(b64 || ''), 'base64');
    if (data.length < 100) throw coded('WRITE', 'Nothing to write');
    if (!fs.existsSync(path.dirname(p))) throw coded('FILE', 'The folder of the Excel file is gone. Choose the file again.');
    const tmp = path.join(path.dirname(p), '.~' + path.basename(p) + '.' + process.pid + '.tmp');
    try {
      fs.writeFileSync(tmp, data);
      lastOwnWrite = Date.now();
      fs.renameSync(tmp, p);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (x) {}
      if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') throw coded('BUSY', 'The Excel file is open in Excel. Close it; the app tries again in a minute.');
      throw coded('WRITE', 'Couldn’t write the Excel file: ' + e.message);
    }
    return {};
  }

  const methods = {
    info: () => { const c = load(); return { plat: 'desktop', file: { set: !!c.file, ok: !!c.file && fs.existsSync(c.file), name: c.file ? path.basename(c.file) : '', where: c.file ? where(c.file) : '' }, driveDir: (deps.driveDir && deps.driveDir()) || '' }; },
    pickFile: o => pickFile(o.mode === 'create' ? 'create' : 'open'),
    readFile: () => readFile(),
    writeFile: o => writeFile(o.b64),
    forgetFile: () => { if (watched) { fs.unwatchFile(watched); watched = null; } const c = load(); delete c.file; save(c); return {}; }
  };
  async function call(m, o) {
    if (!Object.prototype.hasOwnProperty.call(methods, m)) throw coded('BAD', 'Unknown');
    return methods[m](o && typeof o === 'object' ? o : {});
  }
  watch();
  return { call, stop: () => { if (watched) fs.unwatchFile(watched); } };
}

module.exports = { createCloud };
