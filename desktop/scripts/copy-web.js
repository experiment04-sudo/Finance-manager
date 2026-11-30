/* The computer app uses exactly the phone app's web files (mobile/www): copy them in before running or building. */
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', '..', 'mobile', 'www'), dst = path.join(__dirname, '..', 'www');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) {
  if (f === 'sw.js' || f === 'version.json') continue; /* no service worker or web updates in the installed app */
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
}
console.log('copied web app into desktop/www');
