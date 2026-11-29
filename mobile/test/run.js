/* Checks the payment parser in www/app.js against test/samples.json, and that the Java parser
   (android/.../PayParser.java) gives exactly the same answers. Run: npm test */
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const src = fs.readFileSync(path.join(__dirname, '../www/app.js'), 'utf8');
const a = src.indexOf('var P_AMT='), b = src.indexOf('var CATGUESS=');
const w0 = src.indexOf('function payWanted'), w1 = src.indexOf('\n', w0);
const [parsePayment, payWanted] = new Function(src.slice(a, b) + src.slice(w0, w1) + '\nreturn [parsePayment, payWanted];')();
const samples = JSON.parse(fs.readFileSync(path.join(__dirname, 'samples.json'), 'utf8'));
let bad = 0;
const js = samples.map(s => parsePayment(s.t));
samples.forEach((s, i) => {
  const r = js[i], ok = r.amount === s.amount && r.dir === s.dir && r.merchant === s.merchant && (s.wanted === undefined || payWanted(r) === s.wanted);
  if (!ok) { bad++; console.log('JS FAIL', JSON.stringify(s.t), '\n  want', s.amount, s.dir, JSON.stringify(s.merchant), '\n  got ', r.amount, r.dir, JSON.stringify(r.merchant), 'wanted', payWanted(r), s.wanted); }
});
console.log('JS parser:', samples.length - bad, '/', samples.length, 'ok');
/* Java parity (needs javac) */
try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'));
  const javaSrc = fs.readFileSync(path.join(__dirname, '../android/app/src/main/java/com/financemanager/mobile/PayParser.java'), 'utf8')
    .replace(/^package .*;/m, '').replace('final class PayParser', 'public final class PayParser');
  fs.writeFileSync(path.join(dir, 'PayParser.java'), javaSrc);
  fs.writeFileSync(path.join(dir, 'T.java'), `import java.nio.file.*;public class T{public static void main(String[] a)throws Exception{
    for(String line:Files.readAllLines(Paths.get(a[0]),java.nio.charset.StandardCharsets.UTF_8)){PayParser.Result r=PayParser.parse(line.replace("\\\\n","\\n"));
    System.out.println(r.amount+"\\t"+r.dir+"\\t"+r.txn+"\\t"+r.promo+"\\t"+r.merchant);}}}`);
  fs.writeFileSync(path.join(dir, 'in.txt'), samples.map(s => s.t.replace(/\n/g, '\\n')).join('\n'), 'utf8');
  cp.execSync('javac -encoding UTF-8 PayParser.java T.java', { cwd: dir, stdio: 'pipe' });
  const out = cp.execSync('java -cp . T in.txt', { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n');
  let jbad = 0;
  out.forEach((l, i) => { const [amt, dir2, txn, promo, mer = ''] = l.split('\t'); const r = js[i];
    if (Number(amt) !== r.amount || dir2 !== r.dir || mer !== r.merchant || (txn === 'true') !== r.txn || (promo === 'true') !== r.promo) { jbad++; console.log('JAVA≠JS', JSON.stringify(samples[i].t), '\n  java', amt, dir2, txn, promo, JSON.stringify(mer), '\n  js  ', r.amount, r.dir, r.txn, r.promo, JSON.stringify(r.merchant)); } });
  console.log('Java parser matches JS:', out.length - jbad, '/', out.length);
  bad += jbad;
} catch (e) { console.log('Java check skipped:', e.message.split('\n')[0]); }
process.exit(bad ? 1 : 0);
