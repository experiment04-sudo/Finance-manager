(function(){
"use strict";
/* =====================================================================================
   Finance Manager (mobile). Everything is encrypted on this device with AES-256-GCM.
   - A random data key encrypts your data. That key is itself locked by your PIN/passphrase
     (PBKDF2-SHA256, 600,000 rounds) and, on Android, optionally by fingerprint through a key
     kept in the phone's secure hardware.
   - Each save is encrypted, written, read back and checked; the last few saves are kept as
     encrypted backups. A damaged or altered save fails the encryption check and is never used.
   - Nothing is ever sent online: there is no server and no account.
   ===================================================================================== */
/* never run inside another site's frame (clickjacking) */
if(window.top!==window.self){document.documentElement.innerHTML='';return;}
var NATIVE=!!(window.Capacitor&&typeof window.Capacitor.isNativePlatform==='function'&&window.Capacitor.isNativePlatform()&&window.Capacitor.nativePromise);
function nat(p,m,o){return NATIVE?window.Capacitor.nativePromise(p,m,o||{}):Promise.reject(new Error('Only in the Android app'));}
var IOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);

/* ---------- line icons (stroke = current text colour) ---------- */
function svg(p,w){return '<svg viewBox="0 0 24 24" width="'+(w||22)+'" height="'+(w||22)+'" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';}
var IC={
  trackers:svg('<path d="M4 6h16M4 12h16M4 18h10"/>'),
  money:svg('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14.5h2"/>'),
  inbox:svg('<path d="M3 13l2.6-7h12.8L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>'),
  people:svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5M16 5.2a3 3 0 0 1 0 5.6M18 14.2c1.6.7 2.6 2.3 3 4.8"/>'),
  settings:svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  lock:svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',20),
  sun:svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',20),
  moon:svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',20),
  chev:svg('<path d="M9 6l6 6-6 6"/>',18),
  check:svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>',16)};

/* ---------- storage helpers ---------- */
var K={vault:'fmm-vault',data:'fmm-data',bk:'fmm-bk-',slot:'fmm-bkslot',prefs:'fmm-prefs',fails:'fmm-fails',theme:'fmm-theme'};
var NBK=5;
function raw(k){try{return localStorage.getItem(k);}catch(e){return null;}}
function jget(k){try{return JSON.parse(localStorage.getItem(k)||'null');}catch(e){return null;}}
function jset(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){return false;}}
/* write and read back: throws if the phone didn't store exactly what we wrote */
function putStrict(k,s){localStorage.setItem(k,s);if(localStorage.getItem(k)!==s)throw new Error('Storage check failed');}
function prefs(){var p=jget(K.prefs)||{};if(!(p.lockAfter>=0))p.lockAfter=60;return p;}
function setPref(k,v){var p=prefs();p[k]=v;jset(K.prefs,p);}
try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();}catch(e){}

/* ---------- crypto ---------- */
var subtle=window.crypto&&window.crypto.subtle,TE=new TextEncoder(),TD=new TextDecoder();
var ITER=600000,DEK_AAD='fmm-dek-v1',DATA_AAD='fmm-data-v1';
function b64(u8){var s='';for(var i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s);}
function unb64(s){var b=atob(String(s||'')),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
function rnd(n){return window.crypto.getRandomValues(new Uint8Array(n));}
function kdf(pass,salt,iter){return subtle.importKey('raw',TE.encode(pass),'PBKDF2',false,['deriveKey']).then(function(k){
  return subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:salt,iterations:iter},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);});}
function seal(key,bytes,aad){var iv=rnd(12);return subtle.encrypt({name:'AES-GCM',iv:iv,additionalData:TE.encode(aad)},key,bytes).then(function(ct){return{iv:b64(iv),ct:b64(new Uint8Array(ct))};});}
function unseal(key,rec,aad){return subtle.decrypt({name:'AES-GCM',iv:unb64(rec.iv),additionalData:TE.encode(aad)},key,unb64(rec.ct)).then(function(p){return new Uint8Array(p);});}
function importDek(rawKey){return subtle.importKey('raw',rawKey,{name:'AES-GCM'},false,['encrypt','decrypt']);}

/* ---------- the vault: data key locked by PIN (and fingerprint) ---------- */
var V=jget(K.vault),DEK=null,DEKRAW=null,GEN=0;
function vaultOk(v){return v&&v.v===1&&v.salt&&v.iter>=100000&&v.pin&&v.pin.iv&&v.pin.ct;}
if(!vaultOk(V))V=null;
function useRaw(r){if(!(r instanceof Uint8Array)||r.length!==32)return Promise.reject(new Error('bad key'));DEKRAW=r;return importDek(r).then(function(k){DEK=k;});}
function saveVault(){putStrict(K.vault,JSON.stringify(V));}
function pinKind(p){return /^\d+$/.test(p)?'pin':'pass';}
function pinProblem(p){if(/^\d+$/.test(p))return p.length<6?'Use at least 6 digits.':/^(\d)\1+$/.test(p)||'0123456789'.indexOf(p)>=0||'9876543210'.indexOf(p)>=0?'That PIN is too easy to guess.':'';
  return p.length<8?'A passphrase needs at least 8 characters.':'';}
function createVault(pin){var r=rnd(32),salt=rnd(16);
  return kdf(pin,salt,ITER).then(function(k){return seal(k,r,DEK_AAD);}).then(function(w){
    V={v:1,salt:b64(salt),iter:ITER,pin:w,kind:pinKind(pin),bio:null,at:Date.now()};saveVault();return useRaw(r);});}
function unlockPin(pin){return kdf(pin,unb64(V.salt),V.iter).then(function(k){return unseal(k,V.pin,DEK_AAD);}).then(useRaw);}
function unlockBio(){return nat('Vault','unlock',{iv:V.bio.iv,ct:V.bio.ct}).then(function(r){return useRaw(unb64(r.secret));});}
function changePin(pin){var salt=rnd(16);return kdf(pin,salt,ITER).then(function(k){return seal(k,DEKRAW,DEK_AAD);}).then(function(w){
  V.salt=b64(salt);V.iter=ITER;V.pin=w;V.kind=pinKind(pin);saveVault();});}
function enableBio(){return nat('Vault','enable',{secret:b64(DEKRAW)}).then(function(r){V.bio={iv:r.iv,ct:r.ct};saveVault();});}
function disableBio(){V.bio=null;saveVault();return nat('Vault','disable').catch(function(){});}

/* wrong-PIN slowdown: after 5 wrong tries you wait 30 s, then twice as long each time (up to an hour) */
function failState(){return jget(K.fails)||{n:0,until:0};}
function failWait(){var f=failState();return Math.max(0,(f.until||0)-Date.now());}
function failed(){var f=failState();f.n=(f.n||0)+1;if(f.n>=5)f.until=Date.now()+Math.min(3600e3,30e3*Math.pow(2,f.n-5));jset(K.fails,f);}
function failReset(){jset(K.fails,{n:0,until:0});}

/* ---------- encrypted saves with rolling backups ---------- */
function loadData(){
  var cands=[],p=raw(K.data);
  function rec(s,primary){try{var o=JSON.parse(s);if(o&&o.iv&&o.ct)cands.push({o:o,primary:primary});}catch(e){}}
  if(p)rec(p,true);
  for(var i=0;i<NBK;i++){var b=raw(K.bk+i);if(b)rec(b,false);}
  var pv=raw(K.bk+'prev');if(pv)rec(pv,false);
  /* time-spaced backups: carry on spacing them from the newest one, across restarts */
  cands.forEach(function(c){if(!c.primary&&c.o.at>lastBk&&c.o.slot)lastBk=c.o.at;});
  var prim=cands.filter(function(c){return c.primary;}),bks=cands.filter(function(c){return !c.primary;}).sort(function(a,b){return (b.o.gen||0)-(a.o.gen||0);});
  var order=prim.concat(bks),had=!!(p||bks.length);
  function next(i){
    if(i>=order.length)return had?Promise.reject(Object.assign(new Error('damaged'),{damaged:true})):Promise.resolve({S:null,pay:null});
    var c=order[i];
    return unseal(DEK,c.o,DATA_AAD).then(function(u){var d=JSON.parse(TD.decode(u));if(!d||typeof d!=='object')throw new Error('shape');
      GEN=Math.max.apply(null,order.map(function(x){return x.o.gen||0;}).concat([0]));
      d.notice=c.primary?'':'Your latest save couldn’t be read, so the app restored the backup from '+new Date(c.o.at||0).toLocaleString()+'.';
      return d;}).catch(function(){return next(i+1);});}
  return next(0);
}
var saveChain=Promise.resolve(),saveFn=null,lastBk=0,onSaveError=function(){};
/* fn returns the object to save; it is called at write time so the newest data is always written */
function saveData(fn){saveFn=fn;saveChain=saveChain.then(function(){if(!saveFn||!DEK)return;var f=saveFn;saveFn=null;return writeData(f());}).catch(function(e){onSaveError(e);});return saveChain;}
function writeData(obj){
  var json=JSON.stringify(obj),gen=++GEN,at=Date.now();
  return seal(DEK,TE.encode(json),DATA_AAD).then(function(r){
    var s=JSON.stringify({v:1,gen:gen,at:at,iv:r.iv,ct:r.ct});
    /* the previous save is kept, so a glitch while saving loses at most the latest change */
    var old=raw(K.data);if(old){try{localStorage.setItem(K.bk+'prev',old);}catch(e){}}
    putStrict(K.data,s);
    /* plus up to 5 older copies, at least 20 minutes apart, so a bad change can be undone further back */
    if(at-lastBk>20*60000){var slot=((Number(raw(K.slot))||0)+1)%NBK;var sb=JSON.stringify({v:1,gen:gen,at:at,slot:1,iv:r.iv,ct:r.ct});
      try{putStrict(K.bk+slot,sb);localStorage.setItem(K.slot,String(slot));lastBk=at;}catch(e){}}
  });
}
function wipeAll(){var ks=[];try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('fmm-')===0)ks.push(k);}ks.forEach(function(k){localStorage.removeItem(k);});}catch(e){}
  try{sessionStorage.clear();}catch(e){}
  var dk=window.fmDesk&&typeof window.fmDesk.call==='function'?window.fmDesk.call('forgetFile',{}).catch(function(){}):null;
  return Promise.all([nat('PayWatch','wipe').catch(function(){}),nat('Vault','disable').catch(function(){}),nat('Cloud','forgetFile').catch(function(){}),dk]);}

/* ---------- encrypted files (sync between devices, backups) ---------- */
function encFile(kind,obj,pass){var salt=rnd(16);
  return kdf(pass,salt,ITER).then(function(k){return seal(k,TE.encode(JSON.stringify(obj)),'fm-file-v1|'+kind);}).then(function(r){
    return JSON.stringify({fmEnc:1,kind:kind,app:'Finance Manager',kdf:'PBKDF2-SHA256',iter:ITER,salt:b64(salt),iv:r.iv,ct:r.ct,at:Date.now()});});}
function decFile(o,pass){if(!(o.iter>=100000&&o.iter<=5000000))return Promise.reject(new Error('bad file'));
  return kdf(pass,unb64(o.salt),o.iter).then(function(k){return unseal(k,o,'fm-file-v1|'+o.kind);}).then(function(u){return JSON.parse(TD.decode(u));});}

/* ---------- checking data that comes from a file: only well-formed records get in ---------- */
var RID=/^[a-z0-9]{1,24}$/,RDATE=/^\d{4}-\d{2}-\d{2}$/;
function sstr(v,n){return typeof v==='string'?v.slice(0,n):'';}
function snum(v){return typeof v==='number'&&isFinite(v)?v:0;}
function samt(v){return typeof v==='number'&&isFinite(v)&&v>0&&v<=1e13&&Math.round(v)===v;}
function withU(o,src){if(typeof src.u==='number'&&isFinite(src.u))o.u=src.u;return o;}
function sanitizeState(d){
  if(!d||typeof d!=='object'||!Array.isArray(d.friends)||!Array.isArray(d.txns))return null;
  var o={v:2,currency:d.currency==null?'Rs':sstr(d.currency,5),cfgU:snum(d.cfgU),friends:[],trackers:[],txns:[],income:[],dead:{},updatedAt:snum(d.updatedAt)};
  d.friends.forEach(function(f){if(f&&RID.test(f.id)&&typeof f.name==='string'&&f.name.trim())o.friends.push(withU({id:f.id,name:f.name.slice(0,60)},f));});
  (Array.isArray(d.trackers)?d.trackers:[]).forEach(function(t){if(t&&RID.test(t.id)&&typeof t.name==='string')o.trackers.push(withU({id:t.id,name:t.name.slice(0,80)||'Tracker',ts:snum(t.ts),archived:!!t.archived},t));});
  d.txns.forEach(function(t){if(!t||!RID.test(t.id)||!samt(t.amount)||!RDATE.test(t.date))return;
    var tr=t.tracker==null?undefined:(RID.test(t.tracker)?t.tracker:null);if(tr===null)return;
    if(t.type==='payment'){if(!RID.test(t.friend)||(t.dir!=='in'&&t.dir!=='out'))return;
      o.txns.push(withU({id:t.id,type:'payment',tracker:tr,friend:t.friend,dir:t.dir,amount:t.amount,date:t.date,ts:snum(t.ts),note:sstr(t.note,120)},t));return;}
    if(t.type!=='expense'||!t.split||['equal','amounts','shares'].indexOf(t.split.mode)<0||!t.split.parts||typeof t.split.parts!=='object')return;
    if(!(t.payer==='me'||RID.test(t.payer)))return;
    var parts={},ok=true;Object.keys(t.split.parts).forEach(function(k){var v=t.split.parts[k];if(!(k==='me'||RID.test(k))||typeof v!=='number'||!isFinite(v)||v<0)ok=false;else parts[k]=v;});
    if(!ok||!Object.keys(parts).length)return;
    var st={};if(t.settled&&typeof t.settled==='object')Object.keys(t.settled).forEach(function(k){if(RID.test(k)&&t.settled[k])st[k]=typeof t.settled[k]==='string'?t.settled[k].slice(0,10):true;});
    o.txns.push(withU({id:t.id,type:'expense',tracker:tr,desc:sstr(t.desc,120),cat:sstr(t.cat,20),amount:t.amount,date:t.date,payer:t.payer,split:{mode:t.split.mode,parts:parts},settled:st,ts:snum(t.ts)},t));});
  (Array.isArray(d.income)?d.income:[]).forEach(function(x){if(!x||!RID.test(x.id)||!samt(x.amount)||!RDATE.test(x.date))return;
    var ir={id:x.id,amount:x.amount,desc:sstr(x.desc,80),cat:sstr(x.cat,20),date:x.date,ts:snum(x.ts)};
    if(typeof x.tracker==='string'&&RID.test(x.tracker))ir.tracker=x.tracker;  /* which tracker it belongs to (optional) */
    o.income.push(withU(ir,x));});
  if(d.dead&&typeof d.dead==='object')Object.keys(d.dead).forEach(function(k){if(/^[ftxci]_[a-z0-9]{1,24}$/.test(k)&&typeof d.dead[k]==='number'&&isFinite(d.dead[k]))o.dead[k]=d.dead[k];});
  return o;
}
function sanitizeItem(it){
  if(!it||typeof it!=='object'||!(samt(it.amount)||it.amount===-1))return null;   /* -1: a payment whose message didn't show the amount */
  var id=sstr(it.id,40).replace(/[^a-zA-Z0-9_-]/g,'');if(!id)return null;
  return{id:id,src:['sms','app','paste'].indexOf(it.src)>=0?it.src:'paste',origin:sstr(it.origin,200),originName:sstr(it.originName,80),title:sstr(it.title,200),text:sstr(it.text,2000),
    time:snum(it.time)||Date.now(),amount:it.amount,currency:sstr(it.currency,6),dir:['debit','credit'].indexOf(it.dir)>=0?it.dir:'unknown',merchant:sstr(it.merchant,60),dupOf:sstr(it.dupOf,40),history:!!it.history,filled:sstr(it.filled,40)};
}
function sanitizeSkipped(it){if(!it||typeof it!=='object')return null;var id=sstr(it.id,40).replace(/[^a-zA-Z0-9_-]/g,'');if(!id)return null;
  return{id:id,src:it.src==='sms'?'sms':'app',origin:sstr(it.origin,200),originName:sstr(it.originName,80),title:sstr(it.title,200),text:sstr(it.text,2000),time:snum(it.time)||Date.now(),
    amount:samt(it.amount)?it.amount:-1,currency:sstr(it.currency,6),dir:['debit','credit'].indexOf(it.dir)>=0?it.dir:'unknown',merchant:sstr(it.merchant,60),reason:sstr(it.reason,80)||'Not a payment'};}
function sanitizeAuto(a){a=a&&typeof a==='object'?a:{};
  return{fileOn:!!a.fileOn,name:sstr(a.name,120),where:sstr(a.where,40),fileAt:snum(a.fileAt),readAt:snum(a.readAt),fileErr:sstr(a.fileErr,160),ffp:sstr(a.ffp,30)};}
function sanitizePay(p){p=p&&typeof p==='object'?p:{};
  var o={queue:[],skipped:[],history:[],seen:{},lastTracker:RID.test(p.lastTracker)?p.lastTracker:'',syncPass:sstr(p.syncPass,200),lastBackup:snum(p.lastBackup),nagAt:snum(p.nagAt),auto:sanitizeAuto(p.auto)};
  (Array.isArray(p.history)?p.history:[]).forEach(function(x){if(!x||!(samt(x.amount)||x.amount===0))return;
    o.history.push({id:sstr(x.id,44),time:snum(x.time),at:snum(x.at),app:sstr(x.app,40),amount:x.amount,currency:sstr(x.currency,6),dir:x.dir==='credit'?'credit':'debit',name:sstr(x.name,40),
      status:['expense','income','paidback','ignored'].indexOf(x.status)>=0?x.status:'ignored'});});
  (Array.isArray(p.queue)?p.queue:[]).forEach(function(it){var s=sanitizeItem(it);if(s)o.queue.push(s);});o.queue=o.queue.slice(-500);
  (Array.isArray(p.skipped)?p.skipped:[]).forEach(function(it){var x=sanitizeSkipped(it);if(x)o.skipped.push(x);});o.skipped=o.skipped.slice(-60);
  if(p.seen&&typeof p.seen==='object'){var cut=Date.now()-150*864e5;Object.keys(p.seen).slice(-3000).forEach(function(k){var v=p.seen[k];if(Array.isArray(v)){v=v.filter(function(x){return typeof x==='number'&&x>cut;}).slice(-20);if(v.length)o.seen[k.slice(0,300)]=v;}});}
  return o;
}

/* ---------- reading a payment out of a bank SMS or notification (same rules as PayParser.java) ---------- */
var P_AMT=/(?:\b(rs\.?|inr|pkr|usd|aed|sar|eur|gbp)|(₹|\$|€|£))\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s?(rs\.?|inr|pkr|rupees)\b/gi;
var P_BAL=/(bal|balance|avl|available|limit|due|outstanding|minimum|min\.?)[^0-9]{0,18}$/i;
var P_OTP=/\b(otp|one[- ]?time|verification code|passcode|security code|do not share|never share)\b/i;
var P_DEB=/\b(debited|debit|spent|paid|sent|transferred|purchase[ds]?|withdrawn|withdrawal|charged|deducted|payment of|pos|txn of|dr|used at|has been used|bill paid)\b/i;
var P_CRE=/\b(credited|received|deposited|refund(?:ed)?|cashback|reversed|cr|sent you|sent to you|transferred to you|paid you)\b/i;
var P_AMTW=/\b(?:amount|amt)\b(?:\s+of)?\s*[:=\-]?\s*([0-9][0-9,]{0,12}(?:\.[0-9]{1,2})?)(?![0-9])/gi;
var P_TXN=/\b(transaction|txn|trx|tid|trx ?id|ref(?:erence)? ?(?:no|number|#)|successful(?:ly)?|debited|credited|received|sent|transferred|paid|deposited|withdrawn|purchased?|refunded)\b/i;
var P_PROMO=/\b(offers?|win|won|winner|lucky|discount|deals?|sale|promo|coupon|voucher|limited time|hurry|download|install|invite|refer|rate us|survey|sign up|subscribe)\b|[0-9]+ ?%|update (?:the|your) app/i;
var P_MER=/\b(?:at|to|towards|@)\s+([A-Za-z0-9][A-Za-z0-9&.'_\- ]{1,40}?)(?=\s+(?:on|via|ref|from|using|with|dated|is|was|has|avl|bal|upi|txn|tid|at|completed|successful|successfully|done)\b|[.,;:\n(]|$)/gi;
var P_FROM=/\bfrom\s+([A-Za-z][A-Za-z .'\-]{1,40}?)(?=\s+(?:on|via|ref|to|at|in|into|a\/?c|account)\b|[.,;:\n(]|$)/i;
var P_SENTYOU=/^\s*([A-Za-z][A-Za-z .'\-]{1,40}?)\s+(?:has\s+)?(?:sent|transferred|paid)\s+you\b/im;
var P_NOTMER=/^(?:(?:your|ur|a\/?c|ac|acct|account|card|you|the|beneficiary|mobile)\b|(?:rs|inr|pkr|usd)\b|[0-9₹$€£])/i;
function parsePayment(text){
  var r={amount:-1,currency:'',dir:'unknown',merchant:'',otp:false,txn:false,promo:false};var t=String(text||'').replace(/ /g,' ');
  if(!t)return r;if(P_OTP.test(t)){r.otp=true;return r;}
  P_AMT.lastIndex=0;var m;
  while((m=P_AMT.exec(t))){var before=t.slice(Math.max(0,m.index-30),m.index);if(P_BAL.test(before))continue;
    var n=m[3]!=null?m[3]:m[4],c=Math.round(parseFloat(String(n).replace(/,/g,''))*100);if(!(c>0)||c>1e14)continue;
    r.amount=c;r.currency=String(m[1]||m[2]||m[5]||'').replace('.','');break;}
  if(r.amount<0){P_AMTW.lastIndex=0;var w;while((w=P_AMTW.exec(t))){if(P_BAL.test(t.slice(Math.max(0,w.index-30),w.index)))continue;
    var c2=Math.round(parseFloat(w[1].replace(/,/g,''))*100);if(c2>0&&c2<=1e14){r.amount=c2;break;}}}
  r.txn=P_TXN.test(t);r.promo=P_PROMO.test(t);
  var d=P_DEB.exec(t),cr=P_CRE.exec(t);
  if(d&&(!cr||d.index<cr.index))r.dir='debit';else if(cr)r.dir='credit';
  P_MER.lastIndex=0;var mm;while((mm=P_MER.exec(t))){var nm=mm[1].trim();if(nm.length<2||P_NOTMER.test(nm))continue;r.merchant=nm;break;}
  if(!r.merchant&&r.dir==='credit'){[P_SENTYOU,P_FROM].some(function(p){var f=p.exec(t);if(!f)return false;var n2=f[1].trim();if(n2.length<2||P_NOTMER.test(n2))return false;r.merchant=n2;return true;});}
  return r;
}
var CATGUESS=[['food',/food|restaurant|cafe|coffee|pizza|burger|kfc|mcdonald|domino|foodpanda|zomato|swiggy|bakery|biryani|tea\b|chai|subway|hardee/i],
  ['transport',/uber|careem|indrive|in drive|bykea|yango|ola\b|fuel|petrol|diesel|\bpso\b|shell|total parco|attock|metro bus|taxi|railway|airline|\bpia\b/i],
  ['groceries',/grocer|imtiaz|carrefour|naheed|chase up|al-fatah|al fatah|hyperstar|metro cash|utility store|mart\b|bazaar|sabzi/i],
  ['bills',/bill|electric|k-electric|lesco|iesco|mepco|fesco|\bgas\b|sngpl|ssgc|internet|ptcl|nayatel|stormfiber|jazz|zong|telenor|ufone|recharge|top.?up|mobile load|easyload/i],
  ['health',/pharma|medical|hospital|clinic|\blab\b|dawaai|chughtai|shifa/i],
  ['fun',/cinema|cineplex|netflix|spotify|youtube|steam|playstation|xbox|nueplex|cinepax/i],
  ['shopping',/daraz|amazon|aliexpress|temu|outfitters|khaadi|sapphire|gul ahmed|j\.?\s?\.?junaid|bata|mall\b|shop/i]];
/* same rule as WatchPrefs.wanted on the phone: clear payments always; a payment with no amount or direction only if it isn't an offer */
function payWanted(r){if(r.otp)return false;if(r.amount>0&&r.dir!=='unknown')return true;return r.txn&&!r.promo;}
function guessCat(s){s=String(s||'');for(var i=0;i<CATGUESS.length;i++)if(CATGUESS[i][1].test(s))return CATGUESS[i][0];return '';}

/* ---------- the Excel file: its hidden "_sync" sheet holds every record, so the app can read it back ---------- */
var CLX=NATIVE?function(m,o){return nat('Cloud',m,o);}:(window.fmDesk&&typeof window.fmDesk.call==='function')?function(m,o){return window.fmDesk.call(m,o||{});}:null;
function xlLib(){if(window.XLSX)return Promise.resolve(window.XLSX);
  return new Promise(function(res,rej){var s=document.createElement('script');s.src='xlsx.full.min.js';s.onload=function(){window.XLSX?res(window.XLSX):rej(new Error('x'));};s.onerror=rej;document.head.appendChild(s);});}
/* null if it isn't the app's file (or the hidden sheet was damaged) */
function xlParse(X,u8){var wb;try{wb=X.read(u8,{type:'array'});}catch(e){return null;}
  var ws=wb.Sheets&&wb.Sheets._sync;if(!ws)return null;
  var rows=X.utils.sheet_to_json(ws,{header:1,raw:true,defval:''});
  if(!rows.length||rows[0][0]!=='fm-sync')return null;
  var d={v:2,currency:'Rs',cfgU:0,friends:[],trackers:[],txns:[],income:[],dead:{}};
  rows.slice(1).forEach(function(r){var k=String(r[0]||''),u=Number(r[1])||0,j=String(r[2]||''),o;
    if(k==='cfg'){try{o=JSON.parse(j);d.currency=o&&typeof o.currency==='string'?o.currency:'Rs';d.cfgU=u;}catch(e){}return;}
    if(k.indexOf('dead:')===0){d.dead[k.slice(5)]=u;return;}
    var arr={f:d.friends,t:d.trackers,x:d.txns,i:d.income}[k.charAt(0)];if(!arr||k.charAt(1)!=='_')return;
    try{o=JSON.parse(j);}catch(e){return;}if(!o||typeof o!=='object')return;o.id=k.slice(2);o.u=u;arr.push(o);});
  var st=sanitizeState(d);if(st)Object.defineProperty(st,'fmt',{value:Number(rows[0][1])||1});return st;}
var RESTORE=null;

/* ---------- lock screen ---------- */
var root=document.getElementById('root');
(function(){var th=raw(K.theme)||'auto';if(th!=='auto')document.documentElement.setAttribute('data-theme',th);})();
function h(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
var lk={mode:V?'unlock':'setup',msg:'',busy:false,first:''};
function lockView(){
  var head='<div class="lock"><div class="lockmark">'+svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',30)+'</div><h1>Finance</h1>';
  var m=lk.msg?'<div class="msg neg" role="alert">'+h(lk.msg)+'</div>':'';
  var wait=failWait();
  if(lk.mode==='damaged')return head+'<div class="card"><b>Your saved data couldn’t be read.</b><div class="note">It may be damaged. Nothing has been changed or deleted. Restore a backup file to continue, or erase this app’s data and start again.</div>'+
    '<div class="btns"><label class="btn pri" style="position:relative;overflow:hidden">Open backup file<input type="file" id="lkrestore" accept=".json,.fmenc,application/json,text/plain" style="position:absolute;inset:0;opacity:0"></label></div>'+
    '<div class="btns"><button class="btn danger" data-lk="erase">Erase and start again</button></div>'+m+'</div></div>';
  if(lk.mode==='forgot')return head+'<div class="card"><b>Forgot your PIN?</b><div class="note">Get back in with your Finance Excel file. Pick it from Google Drive (or wherever you keep it). The app reads your data from it, then you choose a new PIN.</div>'+
    '<div class="note">This replaces what’s on this '+(NATIVE?'phone':'device')+' with what’s in the file. Anything added after the file was last updated is lost. Nothing is deleted until you’ve chosen the new PIN.</div>'+
    '<div class="btns"><button class="btn" data-lk="forgotback">Back</button>'+(CLX?'<button class="btn pri" data-lk="forgotpick"'+(lk.busy?' disabled':'')+'>'+(lk.busy?'Reading…':'Choose the Excel file')+'</button>':
      '<label class="btn pri" style="position:relative;overflow:hidden">Choose the Excel file<input type="file" id="lkxl" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="position:absolute;inset:0;opacity:0"></label>')+'</div>'+m+'</div></div>';
  if(lk.mode==='bio')return head+'<div class="card"><b>Unlock with your fingerprint?</b><div class="note">Faster than typing your PIN. Your fingerprint never leaves the phone’s secure hardware; the app only gets a yes or no. Your PIN always works too.</div>'+
    '<div class="btns"><button class="btn" data-lk="biono">Not now</button><button class="btn pri" data-lk="bioyes">Turn on</button></div>'+m+'</div></div>';
  if(lk.mode==='setup'||lk.mode==='confirm'){var c=lk.mode==='confirm';
    return head+'<div class="card"><b>'+(c?'Type it again':'Protect your data')+'</b><div class="note">'+(c?'To make sure it’s right.':'Everything you enter is encrypted and stays on this phone. Choose a <b>PIN of 6+ digits</b> or a <b>passphrase</b> of 8+ characters. You’ll need it to open the app.')+'</div>'+
      '<input id="lkpin" type="password" autocomplete="new-password" '+(c&&pinKind(lk.first)==='pin'?'inputmode="numeric" ':'')+'placeholder="'+(c?'Same PIN or passphrase':'PIN or passphrase')+'" aria-label="PIN or passphrase">'+
      '<div class="btns">'+(c?'<button class="btn" data-lk="back">Back</button>':'')+'<button class="btn pri" data-lk="'+(c?'create':'next')+'"'+(lk.busy?' disabled':'')+'>'+(lk.busy?'Encrypting…':c?'Create':'Next')+'</button></div>'+m+
      (RESTORE?'<div class="note">Read from <b>'+h(RESTORE.name)+'</b>: '+RESTORE.S.txns.length+' transactions, '+RESTORE.S.income.length+' income. They’re restored as soon as you’ve chosen the new PIN.</div>':c?'':'<div class="note">If you forget it, you can get back in with your Excel file (Settings → Sync and backup).</div>')+'</div></div>';}
  return head+'<div class="card"><b>Unlock</b>'+
    '<input id="lkpin" type="password" autocomplete="current-password" '+(V.kind==='pin'?'inputmode="numeric" ':'')+'placeholder="'+(V.kind==='pin'?'PIN':'Passphrase')+'" aria-label="PIN or passphrase"'+(wait?' disabled':'')+'>'+
    '<div class="btns">'+(V.bio&&NATIVE?'<button class="btn" data-lk="bio">Use fingerprint</button>':'')+'<button class="btn pri" data-lk="unlock"'+(lk.busy||wait?' disabled':'')+'>'+(lk.busy?'Unlocking…':'Unlock')+'</button></div>'+
    (wait?'<div class="msg neg">Too many wrong tries. Try again in '+Math.ceil(wait/1000)+' s.</div>':m)+'<div class="btns"><button class="linkbtn" data-lk="forgot">Forgot PIN?</button></div></div></div>';
}
var waitTimer=null;
function lockRender(){root.className='';root.innerHTML=lockView();var i=document.getElementById('lkpin');if(i&&!i.disabled)i.focus();
  clearTimeout(waitTimer);if(lk.mode==='unlock'&&failWait())waitTimer=setTimeout(lockRender,1000);}
function lockClick(e){var el=e.target.closest('[data-lk]');if(!el||lk.busy)return;var a=el.dataset.lk,pin=(document.getElementById('lkpin')||{}).value||'';
  if(a==='next'){var pr=pinProblem(pin);if(pr){lk.msg=pr;lockRender();return;}lk.first=pin;lk.mode='confirm';lk.msg='';lockRender();}
  else if(a==='back'){lk.mode='setup';lk.first='';lk.msg='';lockRender();}
  else if(a==='create'){if(pin!==lk.first){lk.msg='They don’t match. Try again.';lockRender();return;}
    lk.busy=true;lk.msg='';lockRender();
    (RESTORE?forgetOld():Promise.resolve()).then(function(){return createVault(pin);}).then(function(){lk.first='';lk.busy=false;
      if(!NATIVE)return boot();
      return nat('Vault','available').then(function(r){if(r&&r.available){lk.mode='bio';lockRender();}else boot();},function(){boot();});},
      function(){lk.busy=false;lk.msg='Couldn’t set up encryption on this device.';lockRender();});}
  else if(a==='unlock'){if(!pin)return;lk.busy=true;lk.msg='';lockRender();
    unlockPin(pin).then(function(){failReset();lk.busy=false;boot();},function(){failed();lk.busy=false;lk.msg='Wrong PIN or passphrase.';lockRender();});}
  else if(a==='bio')tryBio();
  else if(a==='forgot'){lk.mode='forgot';lk.msg='';lockRender();}
  else if(a==='forgotback'){lk.mode=V?'unlock':'setup';lk.msg='';RESTORE=null;lockRender();}
  else if(a==='forgotpick'){lk.busy=true;lk.msg='';lockRender();
    CLX('pickFile',{mode:'open'}).then(function(r){lk.busy=false;if(!r||!r.b64){lk.msg='That file is empty.';lockRender();return;}forgotUse(unb64(r.b64),r.name||'the file');},
      function(e){lk.busy=false;lk.msg=e&&e.code==='CANCELLED'?'':(e&&e.message)||'Couldn’t open that file.';lockRender();});}
  else if(a==='bioyes')enableBio().then(boot,function(err){lk.msg=err&&err.code==='CANCELLED'?'':(err&&err.message)||'Couldn’t turn on fingerprint unlock.';boot();});
  else if(a==='biono')boot();
  else if(a==='erase'){if(confirm('Erase all of this app’s data on this phone? This can’t be undone.'))wipeAll().then(function(){location.reload();});}
}
function lockKey(e){if(e.key==='Enter'&&e.target.id==='lkpin'){e.preventDefault();var b=root.querySelector('[data-lk="unlock"],[data-lk="next"],[data-lk="create"]');if(b)b.click();}}
function forgotUse(u8,name){lk.busy=true;lockRender();
  xlLib().then(function(X){var st=xlParse(X,u8);lk.busy=false;
    if(!st){lk.msg='That isn’t the Finance Excel file (or its hidden data sheet was changed).';lockRender();return;}
    RESTORE={S:st,name:name};V=null;lk.mode='setup';lk.first='';lk.msg='';lockRender();},function(){lk.busy=false;lk.msg='Couldn’t load the Excel reader.';lockRender();});}
/* only once the new PIN is confirmed: the old (unopenable) data, key record and fingerprint key go */
function forgetOld(){try{var ks=[];for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('fmm-')===0&&k!==K.prefs&&k!==K.theme)ks.push(k);}ks.forEach(function(k){localStorage.removeItem(k);});}catch(e){}
  DEK=null;DEKRAW=null;GEN=0;return nat('Vault','disable').catch(function(){});}
function lockChange(e){if(e.target.id==='lkxl'&&e.target.files&&e.target.files[0]){var xf=e.target.files[0],xr=new FileReader();xr.onload=function(){forgotUse(new Uint8Array(xr.result),xf.name);};xr.readAsArrayBuffer(xf);return;}
  if(e.target.id!=='lkrestore'||!e.target.files||!e.target.files[0])return;
  var f=e.target.files[0],r=new FileReader();r.onload=function(){restoreIntoDamaged(String(r.result));};r.readAsText(f);}
function restoreIntoDamaged(txt){var o=null;try{o=JSON.parse(txt);}catch(e){}
  function use(d){var st=sanitizeState(d&&d.fmSync?d.data:d);if(!st){lk.msg='That isn’t a Finance backup.';lockRender();return;}
    writeData({S:st,pay:null}).then(boot,function(){lk.msg='Couldn’t save on this device.';lockRender();});}
  if(o&&o.fmEnc){var pw=window.prompt('Password for this backup file');if(!pw)return;decFile(o,pw).then(use,function(){lk.msg='Wrong password, or the file is damaged.';lockRender();});}
  else use(o);}
function tryBio(){if(!V||!V.bio||!NATIVE)return;lk.busy=true;lockRender();
  unlockBio().then(function(){failReset();lk.busy=false;boot();},function(err){lk.busy=false;
    if(err&&err.code==='INVALIDATED'){V.bio=null;saveVault();}
    lk.msg=err&&err.code==='CANCELLED'?'':(err&&err.message)||'Fingerprint didn’t work. Use your PIN.';lockRender();});}
root.addEventListener('click',lockClick);root.addEventListener('keydown',lockKey);root.addEventListener('change',lockChange);

/* ---------- auto-lock when the app has been in the background ---------- */
var hiddenAt=0,awayOk=0,started=false,LOCKING=false;
function allowAway(){awayOk=Date.now()+10*60000;}
function lockNow(){LOCKING=true;saveChain.then(function(){location.reload();},function(){location.reload();});}
document.addEventListener('visibilitychange',function(){
  if(document.visibilityState==='hidden'){hiddenAt=Date.now();if(DEK)document.documentElement.classList.add('veil');return;}
  document.documentElement.classList.remove('veil');
  if(!DEK||!hiddenAt)return;var away=Date.now()-hiddenAt,lim=prefs().lockAfter*1000;hiddenAt=0;
  if(Date.now()<awayOk){awayOk=0;lim=Math.max(lim,10*60000);}
  if(away>=Math.max(lim,3000))lockNow();});

function boot(){
  loadData().then(function(d){
    root.removeEventListener('click',lockClick);root.removeEventListener('keydown',lockKey);root.removeEventListener('change',lockChange);
    var R=RESTORE;RESTORE=null;
    started=true;startApp({S:d.S?sanitizeState(d.S):R?R.S:null,pay:d.pay||(R&&CLX?{auto:{fileOn:true,name:R.name}}:null),restored:R?R.name:'',notice:d.notice||lk.msg||''});
  },function(e){if(e&&e.damaged){lk.mode='damaged';lk.msg='';lockRender();}else{lk.msg='Couldn’t open your data.';lockRender();}});
}

if(!subtle){root.innerHTML='<div class="lock"><div class="card">This browser can’t encrypt data, so the app won’t run here. Open it in Safari or Chrome, from an https:// link.</div></div>';return;}
lockRender();
if(V&&V.bio&&NATIVE&&!failWait())setTimeout(tryBio,250);

/* =====================================================================================
   The app itself (same features as the original Finance Manager), started after unlock.
   ===================================================================================== */
function startApp(B0){
var PAY=sanitizePay(B0.pay);
function persist(){var p=saveData(function(){return{S:S,pay:PAY};});autoTick();syncWaiting();return p;}
/* tells Android which detected transactions are still waiting in Inbox, so it stops reminding you about the ones you added or ignored */
var waitSig=null,waitT=null;
function syncWaiting(){if(!NATIVE||LOCKING||typeof PAY==='undefined'||!PAY||!PAY.queue)return;clearTimeout(waitT);waitT=setTimeout(function(){
  if(LOCKING)return;var ids=PAY.queue.map(function(q){return q.id;}),sig=ids.join(',');if(sig===waitSig)return;
  nat('PayWatch','setWaiting',{ids:ids}).then(function(){waitSig=sig;},function(){});},300);}
/* ---------- local storage ---------- */
function blank(){return{v:2,currency:'Rs',cfgU:0,friends:[],trackers:[],txns:[],income:[],dead:{},updatedAt:0};}
function uid(){return Math.random().toString(36).slice(2,9).replace(/[^a-z0-9]/g,'x');}
function migrate(d){
  if(!d||!d.v)return blank();
  if(!Array.isArray(d.trackers))d.trackers=[];
  if(!Array.isArray(d.friends))d.friends=[];
  if(!Array.isArray(d.txns))d.txns=[];
  if(!Array.isArray(d.income))d.income=[];
  if(!d.dead||typeof d.dead!=='object')d.dead={};
  if(d.currency==null)d.currency='Rs';
  var loose=d.txns.filter(function(t){return !t.tracker;});
  if(loose.length){var g={id:uid(),name:'General',ts:Date.now(),archived:false};d.trackers.push(g);loose.forEach(function(t){t.tracker=g.id;});}
  d.v=2;return d;
}
var S=migrate(B0.S);
/* derived data (balances, indexes, sorted lists) is cached until the data changes */
var memo={},shCache=new WeakMap();
function bump(){memo={};shCache=new WeakMap();}
function cached(k,fn){return k in memo?memo[k]:(memo[k]=fn());}
function lsWrite(){bump();persist();}

/* ---------- change tracking: every record carries u = last edit time ---------- */
/* keys: f_<id> friend, t_<id> tracker, x_<id> transaction, c_cfg settings */
function recMap(){var m={};
  S.friends.forEach(function(f){m['f_'+f.id]=f;});
  S.trackers.forEach(function(t){m['t_'+t.id]=t;});
  S.txns.forEach(function(x){m['x_'+x.id]=x;});
  S.income.forEach(function(x){m['i_'+x.id]=x;});
  m.c_cfg={currency:S.currency,u:S.cfgU};return m;}
function bare(r){var o={};for(var k in r)if(k!=='u')o[k]=r[k];return JSON.stringify(o);}
function getU(k,r){return k==='c_cfg'?(S.cfgU||0):(r.u||0);}
function setU(k,r,u){if(k==='c_cfg')S.cfgU=u;else r.u=u;}
var prev={};
function snap(){prev={};var m=recMap();for(var k in m)prev[k]={j:bare(m[k]),u:m[k].u};}
function stamp(){
  var m=recMap(),now=Date.now(),next={};
  for(var k in m){var r=m[k],j=bare(r),p=prev[k],u;
    if(p&&p.j===j)u=(p.u!=null?p.u:(r.u!=null?r.u:now));
    else u=Math.max(now,p&&p.u?p.u+1:0);
    setU(k,r,u);if(S.dead[k])delete S.dead[k];next[k]={j:j,u:u};}
  for(var k2 in prev)if(!m[k2]&&k2!=='c_cfg')S.dead[k2]=Math.max(now,(prev[k2].u||0)+1);
  prev=next;
}
function lsSet(){stamp();lsWrite();}
snap();lsSet();

/* ---------- everything stays on this device, encrypted ---------- */
function statusInfo(){return['Encrypted',''];}
function askRestore(d){ask('Replace all data?','Current data will be replaced with the backup ('+d.friends.length+' friends, '+d.txns.length+' transactions).','Restore',function(){S=migrate(JSON.parse(JSON.stringify(d)));S.dead={};snap();commit();toast('Backup restored');go('home');},true);}
function refreshStatus(){var el=document.getElementById('status');if(el){var i=statusInfo();el.textContent=i[0];el.className=i[1];}}
function commit(){S.updatedAt=Date.now();lsSet();refreshStatus();}

/* ---------- theme (per device) ---------- */
var theme='auto';try{theme=localStorage.getItem('fmm-theme')||'auto';}catch(e){}
function isDark(){return theme==='dark'||(theme==='auto'&&!!window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);}
function applyTheme(){if(theme==='auto')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',theme);
  var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',isDark()?'#0f1115':'#f6f7f9');}
function setTheme(t){theme=t;try{localStorage.setItem('fmm-theme',t);}catch(e){}applyTheme();render();}
applyTheme();
try{window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(){if(theme==='auto'){applyTheme();render();}});}catch(e){}
/* ---------- helpers ---------- */
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function today(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function toC(v){var n=parseFloat(String(v).replace(/,/g,''));return isFinite(n)?Math.round(n*100):NaN;}
var NF2=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}),NF0=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
function num(c){c=Math.abs(c);return (c%100?NF2:NF0).format(c/100);}
function fmt(c){return (S.currency?S.currency+' ':'')+num(c);}
function cStr(c){return c%100?(c/100).toFixed(2):String(c/100);}
var DF=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}),DFY=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'}),dfC={};
function dfmt(d){var r=dfC[d];if(r)return r;var x=new Date(d+'T12:00');return dfC[d]=(x.getFullYear()!==new Date().getFullYear()?DFY:DF).format(x);}
function index(k,arr){return cached(k,function(){var o={};for(var i=0;i<arr.length;i++)o[arr[i].id]=arr[i];return o;});}
function friend(id){return index('iF',S.friends)[id]||null;}
function tracker(id){return index('iT',S.trackers)[id]||null;}
function nameOf(id){if(id==='me')return 'You';var f=friend(id);return f?f.name:'(removed)';}
function initial(n){return esc((n||'?').trim().charAt(0).toUpperCase());}
function txById(id){return index('iX',S.txns)[id];}

/* ---------- money logic (everyone settles with you) ---------- */
function shares(t){
  var c=shCache.get(t);if(c)return c;c=calcShares(t);shCache.set(t,c);return c;}
function calcShares(t){
  var ids=Object.keys(t.split.parts),out={},total=t.amount;
  if(t.split.mode==='amounts'){ids.forEach(function(i){out[i]=t.split.parts[i];});return out;}
  var w=ids.map(function(i){return t.split.mode==='equal'?1:(Number(t.split.parts[i])||0);});
  var W=w.reduce(function(a,b){return a+b;},0);if(!W)return out;
  var raw=w.map(function(x){return total*x/W;}),fl=raw.map(Math.floor);
  var rem=total-fl.reduce(function(a,b){return a+b;},0);
  var ord=raw.map(function(r,k){return[r-fl[k],k];}).sort(function(a,b){return b[0]-a[0]||a[1]-b[1];});
  for(var j=0;j<rem;j++)fl[ord[j%ord.length][1]]++;
  ids.forEach(function(i,k){out[i]=fl[k];});return out;
}
function rawEffect(t,fid){var e=shares(t)[fid]||0;if(t.payer===fid)e-=t.amount;return e;}
function effect(t,fid){
  if(t.type==='payment')return t.friend===fid?(t.dir==='in'?-t.amount:t.amount):0;
  if(t.settled&&t.settled[fid])return 0;
  return rawEffect(t,fid);
}
function debtors(t){var out=[];var ids=Object.keys(t.split.parts);if(t.payer!=='me'&&ids.indexOf(t.payer)<0)ids.push(t.payer);
  ids.forEach(function(id){if(id==='me')return;var e=rawEffect(t,id);if(e)out.push({id:id,e:e,paid:!!(t.settled&&t.settled[id])});});return out;}
function involves(t,fid){return t.type==='payment'?t.friend===fid:(t.payer===fid||fid in t.split.parts);}
/* transactions of one tracker (or all); read-only — never mutate the returned array */
function txIn(tid){if(!tid)return S.txns;
  return (cached('byT',function(){var o={};S.txns.forEach(function(t){(o[t.tracker]||(o[t.tracker]=[])).push(t);});return o;})[tid])||[];}
function chronRaw(tid){return cached('c'+tid,function(){return txIn(tid).slice().sort(function(a,b){return a.date<b.date?-1:a.date>b.date?1:(a.ts||0)-(b.ts||0);});});}
function chron(tid){return chronRaw(tid).slice();}
function lastTx(tid){var c=chronRaw(tid);return c[c.length-1];}
/* positive = they owe you; same result as summing effect() for every friend, in one pass */
function balances(tid){return cached('b'+tid,function(){
  var b={};S.friends.forEach(function(f){b[f.id]=0;});
  txIn(tid).forEach(function(t){
    if(t.type==='payment'){if(t.friend in b)b[t.friend]+=t.dir==='in'?-t.amount:t.amount;return;}
    var sh=shares(t),st=t.settled||{};
    for(var id in sh)if(id in b&&!st[id])b[id]+=sh[id];
    if(t.payer in b&&!st[t.payer])b[t.payer]-=t.amount;});
  return b;});}
function totals(tid){return cached('T'+tid,function(){var b=balances(tid),o=0,w=0;for(var k in b){if(b[k]>0)o+=b[k];else w-=b[k];}return{owed:o,owe:w,b:b};});}
function scoreMap(tid){return cached('s'+tid,function(){var sc={},now=Date.now();S.friends.forEach(function(f){sc[f.id]=0;});
  var wd={};
  txIn(tid).forEach(function(t){var w=wd[t.date];if(w==null)w=wd[t.date]=Math.pow(0.5,Math.max(0,(now-new Date(t.date+'T12:00').getTime())/864e5)/30);
    if(t.type==='payment'){if(t.friend in sc)sc[t.friend]+=w;return;}
    for(var id in t.split.parts)if(id in sc)sc[id]+=w;
    if(t.payer in sc&&!(t.payer in t.split.parts))sc[t.payer]+=w;});return sc;});}
/* recent friends in this tracker first, then recent overall, then A–Z */
function byRecent(tid){return cached('r'+tid,function(){var a=tid?scoreMap(tid):null,g=scoreMap(null);
  return S.friends.slice().sort(function(x,y){return(a?(a[y.id]-a[x.id]):0)||(g[y.id]-g[x.id])||x.name.localeCompare(y.name);});});}

/* ---------- routing ---------- */
var root=document.getElementById('root'),view='home',P={},draft=null,payForm=null,modal=null,showArchived=false,showAll=false;
/* long lists show the newest 100 rows first; the rest on request */
var LIM=100;
function capped(rows,fn){var h='<div class="list">'+(showAll?rows:rows.slice(0,LIM)).map(fn).join('')+'</div>';
  if(rows.length>LIM&&!showAll)h+='<div class="btns"><button class="btn sm full" data-act="showall">Show all '+rows.length+'</button></div>';return h;}
function parseHash(){var h=(location.hash||'').slice(1),m;P={};
  if((m=/^t-([a-z0-9]+)$/.exec(h))&&tracker(m[1])){view='tracker';P.t=m[1];P.tab='owed';}
  else if((m=/^ta-([a-z0-9]+)$/.exec(h))&&tracker(m[1])){view='tracker';P.t=m[1];P.tab='activity';}
  else if((m=/^add-([a-z0-9]+)$/.exec(h))&&tracker(m[1])){view='add';P.t=m[1];}
  else if((m=/^edit-([a-z0-9]+)$/.exec(h))&&txById(m[1])){view='edit';P.x=m[1];P.t=txById(m[1]).tracker;}
  else if((m=/^tf-([a-z0-9]+)-([a-z0-9]+)$/.exec(h))&&tracker(m[1])&&friend(m[2])){view='tfriend';P.t=m[1];P.f=m[2];}
  else if((m=/^f-([a-z0-9]+)$/.exec(h))&&friend(m[1])){view='friend';P.f=m[1];}
  else if((m=/^rv-([a-zA-Z0-9_-]+)$/.exec(h))){view='review';P.focus=m[1];}
  else if((m=/^inc-(new|[a-z0-9]+)$/.exec(h))){view='incform';P.inc=m[1];}
  else if((m=/^set-(security|detect|data|general|about|google)$/.exec(h))){view='settings';P.sub=m[1];}
  else if(h==='income')view='income';
  else if(h==='friends'||h==='settings'||h==='me'||h==='review')view=h;
  else view='home';}
function go(h){if(location.hash==='#'+h){enter();render();}else location.hash=h;}
window.addEventListener('hashchange',function(){enter();render();try{window.scrollTo(0,0);}catch(e){}});
function enter(){parseHash();payForm=null;showAll=false;
  if(view==='add'){if(!draft||draft.id||draft.tracker!==P.t){var d=loadDraft();draft=(d&&!d.id&&d.tracker===P.t)?d:newDraft(P.t);}}
  else if(view==='edit'){if(!draft||draft.id!==P.x)draft=fromTxn(txById(P.x));}}
/* re-render after a sync brought changes, without disturbing a form or dialog in use */
function softRender(){
  if(modal||view==='add'||view==='edit'||payForm)return;
  var a=document.activeElement;if(a&&(a.tagName==='INPUT'||a.tagName==='TEXTAREA'))return;
  var y=window.scrollY;enter();render();window.scrollTo(0,y);}
function newDraft(tid){return{id:null,tracker:tid,desc:'',amount:'',date:today(),payer:'me',sel:['me'],mode:'equal',vals:{},fixed:{},q:'',more:false,settled:{},cat:''};}
function fromTxn(t){var v={};for(var k in t.split.parts)v[k]=t.split.mode==='amounts'?cStr(t.split.parts[k]):t.split.mode==='shares'?String(t.split.parts[k]):'';
  return{id:t.id,tracker:t.tracker,desc:t.desc,amount:cStr(t.amount),date:t.date,payer:t.payer,sel:Object.keys(t.split.parts),mode:t.split.mode,vals:v,fixed:t.split.mode==='amounts'?inferFixed(t.split.parts):{},q:'',more:false,settled:JSON.parse(JSON.stringify(t.settled||{})),cat:t.cat||''};}
function saveDraft(){}
function loadDraft(){return null;}
function clearDraft(){draft=null;}

/* ---------- views ---------- */
function render(){
  if((P.t&&!tracker(P.t))||(P.f&&!friend(P.f))||(view==='edit'&&!txById(P.x)))enter();
  var si=statusInfo();
  var formView=view==='add'||view==='edit'||view==='incform';
  root.className=formView?'wide':'';
  var h='<header><h1>Finance</h1><span class="hr"><button class="icon" data-act="locknow" title="Lock" aria-label="Lock the app">'+IC.lock+'</button><button class="icon" data-act="theme" title="Dark mode" aria-label="Switch dark mode">'+(isDark()?IC.sun:IC.moon)+'</button></span></header>';
  if(typeof updReady!=='undefined'&&updReady)h+='<div class="card" style="display:flex;align-items:center;gap:10px;margin-bottom:12px;border-color:var(--acc)"><span class="grow"><b>Update ready</b><span class="s" style="display:block">It installs when you finish this screen.</span></span><button class="btn pri sm" data-act="doupdate">Update now</button></div>';
  h+=({home:vHome,tracker:vTracker,add:vForm,edit:vForm,friends:vFriends,friend:vFriend,me:vMe,tfriend:vTFriend,settings:vSettings,review:vReview,income:vIncome,incform:vIncForm}[view]||vHome)();
  var cur=(view==='friends'||view==='friend')?'friends':view==='settings'?'settings':(view==='me'||view==='income')?'me':view==='review'?'review':'home';
  var tabs=[['home',IC.trackers,'Trackers'],['me',IC.money,'Money'],['review',IC.inbox,'Inbox'],['friends',IC.people,'Friends'],['settings',IC.settings,'Settings']];
  if(!formView)h+='<nav><div class="in">'+tabs.map(function(t){return '<a href="#'+t[0]+'" class="'+(cur===t[0]?'on':'')+'"><span class="i">'+t[1]+(t[0]==='review'&&PAY.queue.length?'<span class="badge">'+(PAY.queue.length>99?'99+':PAY.queue.length)+'</span>':'')+'</span>'+t[2]+'</a>';}).join('')+'</div></nav>';
  if(modal)h+='<div class="modal" data-act="mclose"><div class="card" data-stop="1"><h3>'+esc(modal.title)+'</h3>'+(modal.body||'')+
    '<div class="btns"><button class="btn" data-act="mclose">'+(modal.ok?'Cancel':'Close')+'</button>'+(modal.ok?'<button class="btn '+(modal.danger?'danger':'pri')+'" data-act="mok">'+esc(modal.ok)+'</button>':'')+'</div></div></div>';
  root.innerHTML=h;
  if(view==='add'||view==='edit')updateSplitInfo();if(view==='incform')fitAmt();
  if(view==='tracker'||view==='me')preloadXLSX();
  var mi=document.getElementById('m-in');if(mi){mi.focus();mi.select&&mi.select();}
}
function signAmt(b){return '<span class="amt '+(b>0?'pos':b<0?'neg':'')+'">'+(b?fmt(b):'—')+'</span>';}
function balTxt(b){return b>0?'owes you':b<0?'you owe':'settled';}
function trackerRow(tr){
  var tt=totals(tr.id),n=txIn(tr.id).filter(function(t){return t.type==='expense';}).length,last=lastTx(tr.id);
  var right=tt.owed||tt.owe?('<span class="amt">'+(tt.owed?'<span class="pos">+'+fmt(tt.owed)+'</span>':'')+(tt.owe?'<small class="neg">you owe '+fmt(tt.owe)+'</small>':'')+(tt.owed?'<small>owed to you</small>':'')+'</span>'):'<span class="amt s">settled</span>';
  return '<button class="row" data-act="go" data-h="t-'+tr.id+'"><span class="av sq">'+initial(tr.name)+'</span><span class="grow"><span class="t">'+esc(tr.name)+'</span><span class="s">'+n+' expense'+(n===1?'':'s')+(last?' · last '+dfmt(last.date):'')+'</span></span>'+right+'</button>';
}
function vHome(){
  var tt=totals(null),act=S.trackers.filter(function(t){return !t.archived;}),arc=S.trackers.filter(function(t){return t.archived;});
  var h=reviewBar()+'<div class="stats"><div class="card stat"><div class="l">Owed to you · all trackers</div><div class="v pos">'+fmt(tt.owed)+'</div></div><div class="card stat"><div class="l">You owe · all trackers</div><div class="v neg">'+fmt(tt.owe)+'</div></div></div>';
  h+='<h2>Your trackers</h2>';
  var lk={};act.forEach(function(tr){var l=lastTx(tr.id);lk[tr.id]=l?(l.date+String(l.ts||0)):String(tr.ts||0);});
  act.sort(function(a,b){return lk[b.id]<lk[a.id]?-1:1;});
  if(!act.length&&!S.txns.length)h+='<div class="card empty">Make a tracker for each purpose — a trip, your flat, office lunches.<br><br>Everything you enter is encrypted and stays on this phone. Have a backup or sync file? Open it in <a href="#settings">Settings</a>.<br><br>'+(NATIVE?'Turn on payment detection in Settings to get a notification for each bank payment.':'')+'</div>';
  else if(!act.length)h+='<div class="card empty">Make a tracker for each purpose — a trip, your flat, office lunches.</div>';
  else h+='<div class="list">'+act.map(trackerRow).join('')+'</div>';
  h+='<div class="btns"><button class="btn pri full" data-act="newt">+ New tracker</button></div>';
  if(!NATIVE)h+='<div class="btns"><button class="btn sm full" data-act="pastesms">Paste a bank SMS</button></div>';
  if(arc.length){h+='<div class="btns"><button class="btn sm" data-act="togarc">'+(showArchived?'Hide':'Show')+' archived ('+arc.length+')</button></div>';
    if(showArchived)h+='<h2>Archived</h2><div class="list">'+arc.map(trackerRow).join('')+'</div>';}
  return h;
}
function vTracker(){
  var tr=tracker(P.t),tt=totals(tr.id);
  var h='<button class="back" data-act="go" data-h="home">‹ Trackers</button>';
  h+='<div class="title"><h3>'+esc(tr.name)+(tr.archived?' <span class="tag">archived</span>':'')+'</h3><button class="btn sm" data-act="tmenu">•••</button></div>';
  h+='<div class="stats"><div class="card stat"><div class="l">Owed to you</div><div class="v pos">'+fmt(tt.owed)+'</div></div><div class="card stat"><div class="l">You owe</div><div class="v neg">'+fmt(tt.owe)+'</div></div></div>';
  var tInc=S.income.filter(function(x){return x.tracker===tr.id;}),tIncM=tInc.filter(function(x){return x.date.slice(0,7)===today().slice(0,7);}).reduce(function(a,x){return a+x.amount;},0);
  if(tInc.length)h+='<button class="card row" style="margin-top:10px;width:100%" data-act="inctr" data-t="'+tr.id+'" data-go="1"><span class="grow"><span class="t">Income in this tracker</span><span class="s">This month '+fmt(tIncM)+' · all time '+fmt(tInc.reduce(function(a,x){return a+x.amount;},0))+'</span></span><span class="amt pos">›</span></button>';
  h+='<div class="btns"><a class="btn pri" href="#add-'+tr.id+'">+ Add expense</a><button class="btn" data-act="xlsx" data-id="'+tr.id+'">Export to Excel</button></div>';
  var open=S.friends.filter(function(f){return tt.b[f.id];}).sort(function(x,y){return Math.abs(tt.b[y.id])-Math.abs(tt.b[x.id]);});
  var all=txIn(tr.id);
  h+='<div class="seg" style="margin-top:18px"><button class="'+(P.tab==='owed'?'on':'')+'" data-act="go" data-h="t-'+tr.id+'">Owed ('+open.length+')</button><button class="'+(P.tab==='activity'?'on':'')+'" data-act="go" data-h="ta-'+tr.id+'">Activity ('+all.length+')</button></div>';
  if(P.tab==='owed'){
    h+='<h2>Who owes what</h2>';
    if(!all.length)h+='<div class="card empty">No expenses yet. Add the first one.</div>';
    else if(!open.length)h+='<div class="card empty">Everyone is settled up in this tracker</div>';
    else h+='<div class="list">'+open.map(function(f){var b=tt.b[f.id];return '<button class="row" data-act="go" data-h="tf-'+tr.id+'-'+f.id+'"><span class="av">'+initial(f.name)+'</span><span class="grow"><span class="t">'+esc(f.name)+'</span><span class="s">'+balTxt(b)+'</span></span>'+signAmt(b)+'</button>';}).join('')+'</div><div class="note">Tap a name to mark payments or send a reminder.</div>';
  }else{
    h+='<h2>All activity</h2>';
    if(!all.length)h+='<div class="card empty">No expenses yet. Add the first one.</div>';
    else h+=capped(chron(tr.id).reverse(),function(t){return txRow(t,false);})+'<div class="note">Tap an expense to edit it or mark who paid back.</div>';
  }
  return h;
}
function txRow(t,showTracker){
  var tg=showTracker&&tracker(t.tracker)?'<span class="tag">'+esc(tracker(t.tracker).name)+'</span>':'';
  if(t.type==='payment'){var n=nameOf(t.friend);
    return '<button class="row" data-act="opent" data-id="'+t.id+'"><span class="av">⇄</span><span class="grow"><span class="t">'+esc(t.dir==='in'?n+' paid you':'You paid '+n)+'</span><span class="s">'+tg+dfmt(t.date)+(t.note?' · '+esc(t.note):'')+'</span></span><span class="amt">'+fmt(t.amount)+'</span></button>';}
  var ppl=Object.keys(t.split.parts).length,ds=debtors(t),np=ds.filter(function(d){return d.paid;}).length;
  var st=!ds.length?'':np===ds.length?' · <span class="pos">✓ all paid back</span>':np?' · '+np+' of '+ds.length+' paid back':'';
  return '<button class="row" data-act="opent" data-id="'+t.id+'"><span class="av sq">'+initial(t.desc||catName(t.cat))+'</span><span class="grow"><span class="t">'+esc(t.desc||'Expense')+'</span><span class="s">'+tg+dfmt(t.date)+' · '+esc(nameOf(t.payer))+' paid · '+ppl+' '+(ppl===1?'person':'people')+st+'</span></span><span class="amt">'+fmt(t.amount)+'</span></button>';
}
function vForm(){
  if(!draft||!tracker(draft.tracker)){enter();if(!draft||(view!=='add'&&view!=='edit'))return ({tracker:vTracker,friends:vFriends,friend:vFriend,me:vMe,tfriend:vTFriend,settings:vSettings,review:vReview,income:vIncome,incform:vIncForm}[view]||vHome)();}
  draft.q='';var tr=tracker(draft.tracker);
  var h='<div class="ftop"><span class="side"><button class="tlink" data-act="go" data-h="ta-'+tr.id+'">‹ '+esc(tr.name)+'</button></span><h3>'+(draft.id?'Edit expense':'New expense')+'</h3><span class="side r">'+(draft.id?'<button class="tlink danger" data-act="deltx" data-id="'+draft.id+'">Delete</button>':'')+'</span></div>';
  var src=draft.payRef?itemById(draft.payRef):null;
  if(src)h+='<div class="card srcnote"><span class="s">Detected in <b>'+esc(src.originName||'a message')+'</b>: check the amount, then pick who it’s split with. Just <b>You</b> means it counts as your own spending.</span></div>';
  h+='<div class="fgrid"><div>';
  h+='<div class="card hcard"><div class="amtrow"><span class="cur">'+esc(S.currency||'')+'</span><input class="big" data-f="amount" inputmode="decimal" placeholder="0" value="'+esc(draft.amount)+'" aria-label="Amount"></div>';
  h+='<input class="plain" data-f="desc" placeholder="What was it for?" value="'+esc(draft.desc)+'" maxlength="80" aria-label="Description">';
  h+='<div class="meta"><input type="date" class="pill" data-f="date" value="'+esc(draft.date)+'" aria-label="Date"></div></div>';
  h+='<div class="sec"><div class="sl">Category</div><div class="chips scroll" id="catchips">'+catChips()+'</div></div>';
  h+='<div class="sec"><div class="card"><div class="sl">Paid by</div><div class="chips scroll" id="payerpick">'+payerChips()+'</div>';
  h+='<div class="hr-line"></div><div class="sl">Split with</div><div id="splitpick">'+splitChips()+'</div></div></div>';
  h+='</div><div>';
  h+='<div class="sec"><div class="card" id="splitbox">'+splitbox()+'</div></div>';
  h+='<div class="sec" id="paybox"></div>';
  h+='</div></div><div style="height:84px"></div>';
  h+='<div class="savebar"><div class="in"><button class="btn" data-act="go" data-h="ta-'+tr.id+'">Cancel</button><button class="btn pri" data-act="save">'+(draft.id?'Save changes':'Save expense')+'</button></div></div>';
  return h;
}
function visible(sel,more){
  var all=byRecent(draft.tracker),q=(draft.q||'').trim().toLowerCase(),list;
  if(q)list=all.filter(function(f){return f.name.toLowerCase().indexOf(q)>=0;});
  else if(more)list=all;
  else{list=all.slice(0,6);sel.forEach(function(id){if(id!=='me'&&!list.some(function(f){return f.id===id;})){var f=friend(id);if(f)list.push(f);}});}
  return list;
}
function moreBtn(act,on){return S.friends.length>6?'<button class="chip ghost" data-act="'+act+'">'+(on?'Fewer':'All ('+S.friends.length+')')+'</button>':'';}
function payerChips(){
  return chip('payer','me','You',draft.payer==='me')+visible([draft.payer],draft.moreP).map(function(f){return chip('payer',f.id,f.name,draft.payer===f.id);}).join('')+
    moreBtn('moreP',draft.moreP)+'<button class="chip add" data-act="addfp">+ New</button>';
}
function splitChips(){
  var h='<div class="chips">'+chip('sel','me','You',draft.sel.indexOf('me')>=0)+visible(draft.sel,draft.more).map(function(f){return chip('sel',f.id,f.name,draft.sel.indexOf(f.id)>=0);}).join('');
  h+=moreBtn('more',draft.more)+'<button class="chip add" data-act="addfs">+ New</button></div>';
  if(!S.friends.length)h+='<div class="note">Tap <b>+ New</b> to add the people you split with.</div>';
  return h;
}
function chip(act,id,name,on){return '<button class="chip'+(on?' on':'')+'" data-act="'+act+'" data-id="'+id+'">'+esc(name)+'</button>';}
function splitbox(){
  var h='<div class="sl">Split</div><div class="seg">'+[['equal','Equally'],['amounts','By amount'],['shares','By shares']].map(function(m){return '<button class="'+(draft.mode===m[0]?'on':'')+'" data-act="mode" data-mode="'+m[0]+'">'+m[1]+'</button>';}).join('')+'</div>';
  if(!draft.sel.length)return h+'<div class="note">Pick who shares this expense.</div>';
  h+='<div style="margin-top:8px">';
  draft.sel.forEach(function(id){
    h+='<div class="prow"><span class="av">'+initial(nameOf(id))+'</span><span class="grow t">'+esc(nameOf(id))+'</span>';
    if(draft.mode==='amounts')h+='<input data-f="val" data-id="'+id+'" inputmode="decimal" placeholder="0" class="'+(isFixed(id)?'':'auto')+'" value="'+esc(draft.vals[id]||'')+'">';
    else{if(draft.mode==='shares')h+='<input data-f="val" data-id="'+id+'" inputmode="decimal" placeholder="1" value="'+esc(draft.vals[id]||'')+'" style="width:64px">';
      h+='<span class="amt s" data-calc="'+id+'" style="min-width:80px"></span>';}
    h+='</div>';});
  return h+'</div>'+(draft.mode==='amounts'&&draft.sel.length>1?'<div class="note">Type an amount to fix it — the rest is split evenly. Clear a box to make it even again.</div>':'')+'<div class="msg" id="splitmsg"></div>';
}
function draftTxn(){
  var amount=toC(draft.amount),parts={};
  draft.sel.forEach(function(id){
    if(draft.mode==='equal')parts[id]=1;
    else if(draft.mode==='amounts')parts[id]=toC(draft.vals[id]||0)||0;
    else{var v=draft.vals[id];parts[id]=(v===undefined||v==='')?1:Number(v);}});
  return{amount:amount,payer:draft.payer,split:{mode:draft.mode,parts:parts},settled:draft.settled||{}};
}
function splitValid(t){if(!(t.amount>0)||!Object.keys(t.split.parts).length)return false;
  if(t.split.mode==='amounts'){var s=0;for(var k in t.split.parts)s+=t.split.parts[k];return s===t.amount;}return true;}
function paybox(){
  var t=draftTxn(),box=document.getElementById('paybox');if(!box)return;
  if(!splitValid(t)){box.innerHTML='';return;}
  var ds=debtors(t);if(!ds.length){box.innerHTML='';return;}
  var np=ds.filter(function(d){return d.paid;}).length;
  if(draft.pbOpen===undefined)draft.pbOpen=np>0;
  var h='<div class="card"><button class="pb" data-act="pbtoggle"><span>Paid back?</span><span class="s">'+np+' of '+ds.length+' '+(draft.pbOpen?'▴':'▾')+'</span></button>';
  if(!draft.pbOpen){box.innerHTML=h+'</div>';return;}
  h+='<div style="margin-top:8px">';
  ds.forEach(function(d){var n=esc(nameOf(d.id));
    h+='<div class="prow"><span class="av">'+initial(nameOf(d.id))+'</span><span class="grow"><span class="t">'+n+'</span><span class="s">'+(d.e>0?'owes you '+fmt(d.e):'you owe '+fmt(d.e))+'</span></span>'+
      '<button class="chip'+(d.paid?' on':'')+'" data-act="psettle" data-id="'+d.id+'">'+(d.paid?'✓ '+(d.e>0?'Paid back':'Paid'):'Not yet')+'</button></div>';});
  var allPaid=ds.every(function(d){return d.paid;});
  h+='<div class="btns"><button class="btn sm" data-act="psettleall">'+(allPaid?'Mark all as not paid':'Mark all as paid back')+'</button></div>';
  h+='<div class="note">Paid-back amounts drop out of their balance.</div></div></div>';
  box.innerHTML=h;
}
function fitAmt(){var a=root.querySelector('input.big');if(a)a.style.width=(Math.max(1,(a.value||a.placeholder).length)+0.3)+'ch';}
/* By amount: amounts typed by hand stay fixed; whatever is left is split evenly among the rest */
function inferFixed(parts){var ids=Object.keys(parts),fx={};if(ids.length<2)return fx;
  var best=null,bc=0;ids.forEach(function(i){var v=parts[i],c=ids.filter(function(j){return parts[j]===v||parts[j]===v+1;}).length;if(c>bc){bc=c;best=v;}});
  if(bc<2){ids.slice(0,-1).forEach(function(i){fx[i]=true;});return fx;}
  ids.forEach(function(i){if(parts[i]!==best&&parts[i]!==best+1)fx[i]=true;});return fx;}
function isFixed(id){return !!(draft.fixed&&draft.fixed[id]&&String(draft.vals[id]||'').trim()!=='');}
function autoFill(){
  if(!draft||draft.mode!=='amounts')return;
  if(!draft.fixed){var pv={};draft.sel.forEach(function(id){var c=toC(draft.vals[id]);if(isFinite(c))pv[id]=c;});draft.fixed=inferFixed(pv);}
  var total=toC(draft.amount),auto=draft.sel.filter(function(id){return !isFixed(id);});if(!auto.length)return;
  var fsum=0;draft.sel.forEach(function(id){if(isFixed(id))fsum+=toC(draft.vals[id])||0;});
  var left=isFinite(total)&&total>0?Math.max(0,total-fsum):null,base=left===null?0:Math.floor(left/auto.length),extra=left===null?0:left-base*auto.length;
  auto.forEach(function(id,k){draft.vals[id]=left===null?'':cStr(base+(k<extra?1:0));
    var el=root.querySelector('input[data-f="val"][data-id="'+id+'"]');if(el){if(el!==document.activeElement)el.value=draft.vals[id];el.classList.add('auto');}});
  draft.sel.forEach(function(id){if(isFixed(id)){var el=root.querySelector('input[data-f="val"][data-id="'+id+'"]');if(el)el.classList.remove('auto');}});
  saveDraft();}
function updateSplitInfo(){
  if(!draft)return;fitAmt();autoFill();paybox();var t=draftTxn(),msg=document.getElementById('splitmsg');
  if(draft.mode!=='amounts'){var sh=(t.amount>0)?shares(t):{};
    draft.sel.forEach(function(id){var el=root.querySelector('[data-calc="'+id+'"]');if(el)el.textContent=t.amount>0?fmt(sh[id]||0):'—';});
    if(msg)msg.textContent='';}
  else if(msg){var sum=0;for(var k in t.split.parts)sum+=t.split.parts[k];var left=(t.amount||0)-sum;
    msg.className='msg '+(left===0?'pos':'neg');msg.textContent=!(t.amount>0)?'':left===0?'✓ Amounts add up':left>0?fmt(left)+' left to assign':fmt(-left)+' over the total';}
}
function vFriends(){
  var b=balances(null),h='<h2>Add a friend</h2><div class="card"><div style="display:flex;gap:8px"><input id="nf" placeholder="Name" maxlength="40"><button class="btn pri" data-act="addf">Add</button></div></div>';
  h+='<h2>Friends · most recent first</h2>';
  if(!S.friends.length)h+='<div class="card empty">No friends yet.</div>';
  else h+='<div class="list">'+byRecent(null).map(function(f){return '<button class="row" data-act="go" data-h="f-'+f.id+'"><span class="av">'+initial(f.name)+'</span><span class="grow"><span class="t">'+esc(f.name)+'</span><span class="s">'+balTxt(b[f.id])+' · all trackers</span></span>'+signAmt(b[f.id])+'</button>';}).join('')+'</div>';
  return h;
}
function pending(fid,tid){var list=chron(tid).filter(function(t){return involves(t,fid)&&effect(t,fid)!==0;}),run=0,start=0;
  list.forEach(function(t,i){run+=effect(t,fid);if(run===0)start=i+1;});return list.slice(start);}
function line(t,fid){var e=effect(t,fid),label=t.type==='payment'?(t.dir==='in'?'Paid back':'I paid you'):(t.desc||'Expense');return '• '+label+' ('+dfmt(t.date)+'): '+(e<0?'−':'')+fmt(e);}
function reminderT(f,tid){var bal=balances(tid)[f.id],tr=tracker(tid),lines=pending(f.id,tid).map(function(t){return line(t,f.id);});
  if(!bal)return 'Hi '+f.name+'! We’re all settled up for '+tr.name+'';
  return 'Hi '+f.name+'! Here’s '+(bal>0?'what’s pending':'what I owe you')+' for '+tr.name+':\n'+lines.join('\n')+'\n\n'+(bal>0?'Total you owe me: ':'Total I owe you: ')+fmt(bal);}
function reminderAll(f){var b=balances(null)[f.id];if(!b)return 'Hi '+f.name+'! We’re all settled up';
  var lines=S.trackers.map(function(tr){var x=balances(tr.id)[f.id];return x?'• '+tr.name+': '+(x<0?'I owe you ':'')+fmt(x):null;}).filter(Boolean);
  return 'Hi '+f.name+'! Here’s where we stand:\n'+lines.join('\n')+'\n\n'+(b>0?'Total you owe me: ':'Total I owe you: ')+fmt(b);}
function remCard(text){return '<h2>Send a reminder</h2><div class="card"><div class="s" style="white-space:pre-wrap">'+esc(text)+'</div><div class="btns"><button class="btn" data-act="copy">Copy text</button><a class="btn" href="https://wa.me/?text='+encodeURIComponent(text)+'" target="_blank" rel="noopener">WhatsApp</a></div></div>';}
function hero(f,bal,sub){return '<div class="card hero" style="margin-top:10px"><div class="av" style="width:48px;height:48px;font-size:19px;margin:0 auto 8px">'+initial(f.name)+'</div><span class="t" style="font-size:18px">'+esc(f.name)+'</span>'+
  '<div class="s" style="margin-top:6px">'+balTxt(bal)+(sub?' · '+esc(sub):'')+'</div><div class="v '+(bal>0?'pos':bal<0?'neg':'')+'">'+fmt(bal)+'</div>';}
function histRow(t,fid,showTracker){var e=effect(t,fid),sub,tg=showTracker&&tracker(t.tracker)?'<span class="tag">'+esc(tracker(t.tracker).name)+'</span>':'';
  if(t.type==='payment')sub=(t.dir==='in'?'Paid you back':'You paid them')+(t.note?' · '+esc(t.note):'');
  else{var sh=shares(t)[fid]||0;sub=(t.payer===fid?'Paid '+fmt(t.amount)+' · ':'')+(fid in t.split.parts?'share '+fmt(sh):'not in split')+(t.settled&&t.settled[fid]&&rawEffect(t,fid)?' · <span class="pos">✓ paid back</span>':'');}
  return '<button class="row" data-act="opent" data-id="'+t.id+'"><span class="grow"><span class="t">'+esc(t.type==='payment'?'Payment':(t.desc||'Expense'))+'</span><span class="s">'+tg+dfmt(t.date)+' · '+sub+'</span></span><span class="amt '+(e>0?'pos':e<0?'neg':'')+'">'+(e>0?'+':e<0?'−':'')+num(e)+'</span></button>';}
function vFriend(){
  var f=friend(P.f),bal=balances(null)[f.id];
  var h='<button class="back" data-act="go" data-h="friends">‹ Friends</button>'+hero(f,bal,'all trackers');
  if(bal)h+='<div class="btns"><button class="btn pri" data-act="settleall">Settle everything</button></div>';
  h+='</div>';
  var inT={};S.txns.forEach(function(t){if(involves(t,f.id))inT[t.tracker]=1;});var rows=S.trackers.filter(function(tr){return inT[tr.id];});
  h+='<h2>By tracker</h2>';
  if(!rows.length)h+='<div class="card empty">Not in any tracker yet.</div>';
  else h+='<div class="list">'+rows.map(function(tr){var x=balances(tr.id)[f.id];return '<button class="row" data-act="go" data-h="tf-'+tr.id+'-'+f.id+'"><span class="av sq">'+initial(tr.name)+'</span><span class="grow"><span class="t">'+esc(tr.name)+'</span><span class="s">'+balTxt(x)+'</span></span>'+signAmt(x)+'</button>';}).join('')+'</div><div class="note">Open a tracker to record a partial payment or see its history.</div>';
  h+=remCard(reminderAll(f));
  h+='<div class="btns"><button class="btn sm" data-act="rename">Rename</button>'+(rows.length?'':'<button class="btn sm danger" data-act="delf">Remove friend</button>')+'</div>';
  return h;
}
function vTFriend(){
  var f=friend(P.f),tr=tracker(P.t),bal=balances(tr.id)[f.id];
  var h='<button class="back" data-act="go" data-h="t-'+tr.id+'">‹ '+esc(tr.name)+'</button>'+hero(f,bal,tr.name);
  if(bal)h+='<div class="btns"><button class="btn pri" data-act="settle">'+(bal>0?'Mark '+esc(fmt(bal))+' as paid':'I paid '+esc(fmt(bal)))+'</button></div>';
  h+='<div class="btns"><button class="btn sm" data-act="payopen">Record partial payment</button><button class="btn sm" data-act="go" data-h="f-'+f.id+'">All trackers</button></div></div>';
  if(payForm){
    h+='<h2>Record payment</h2><div class="card"><div class="seg"><button class="'+(payForm.dir==='in'?'on':'')+'" data-act="pdir" data-d="in">'+esc(f.name)+' paid me</button><button class="'+(payForm.dir==='out'?'on':'')+'" data-act="pdir" data-d="out">I paid '+esc(f.name)+'</button></div>';
    h+='<div class="two"><div><label class="f">Amount</label><input data-f="pamount" inputmode="decimal" value="'+esc(payForm.amount)+'"></div><div><label class="f">Date</label><input type="date" data-f="pdate" value="'+esc(payForm.date)+'"></div></div>';
    h+='<label class="f">Note (optional)</label><input data-f="pnote" placeholder="e.g. cash, JazzCash" value="'+esc(payForm.note)+'">';
    h+='<div class="btns"><button class="btn" data-act="pcancel">Cancel</button><button class="btn pri" data-act="psave">Save payment</button></div></div>';
  }
  h+=remCard(reminderT(f,tr.id));
  var hist=chron(tr.id).reverse().filter(function(t){return involves(t,f.id);});
  h+='<h2>History in '+esc(tr.name)+'</h2>';
  if(!hist.length)h+='<div class="card empty">Nothing yet.</div>';
  else h+=capped(hist,function(t){return histRow(t,f.id,false);})+'<div class="note">+ means they owe you more, − means less.</div>';
  return h;
}
var CATS=[['food','','Food'],['transport','','Transport'],['groceries','','Groceries'],['shopping','','Shopping'],['bills','','Bills'],['fun','','Fun'],['health','','Health'],['other','','Other']];
var CAT={};CATS.forEach(function(c){CAT[c[0]]=[c[1],c[2]];});
function catChips(){return CATS.map(function(c){return '<button class="chip'+(draft.cat===c[0]?' on':'')+'" data-act="cat" data-c="'+c[0]+'">'+c[2]+'</button>';}).join('');}
function catName(c){return c&&CAT[c]?CAT[c][1]:'Uncategorised';}
var meMonth=today().slice(0,7);
function monthName(m){if(m==='all')return 'All time';var d=new Date(m+'-15T12:00');return d.toLocaleDateString('en-GB',{month:'short',year:'numeric'});}
function myRows(month){return chron(null).filter(function(t){return t.type==='expense'&&(month==='all'||t.date.slice(0,7)===month);})
  .map(function(t){return{t:t,mine:shares(t).me||0};}).filter(function(r){return r.mine>0;});}
function bars(map,total){var ks=Object.keys(map).sort(function(a,b){return map[b].v-map[a].v;});
  return '<div class="card">'+ks.map(function(k){var p=total?Math.round(map[k].v/total*100):0;
    return '<div style="padding:7px 0"><div style="display:flex;justify-content:space-between;gap:8px"><span>'+map[k].label+'</span><span class="amt">'+fmt(map[k].v)+' <span class="s" style="font-weight:500">'+p+'%</span></span></div><div style="height:6px;background:var(--bg);border-radius:4px;margin-top:5px"><div style="height:6px;width:'+Math.max(p,1)+'%;background:var(--acc);border-radius:4px"></div></div></div>';}).join('')+'</div>';}
function vMe(){
  var months={};months[today().slice(0,7)]=1;chron(null).forEach(function(t){if(t.type==='expense'&&(shares(t).me||0)>0)months[t.date.slice(0,7)]=1;});
  var ml=Object.keys(months).sort().reverse();
  var rows=myRows(meMonth),total=rows.reduce(function(a,r){return a+r.mine;},0);
  var paid=rows.reduce(function(a,r){return a+(r.t.payer==='me'?r.t.amount:0);},0);
  var h=moneySeg('me')+'<div class="chips scroll">'+ml.concat(['all']).map(function(m){return '<button class="chip'+(meMonth===m?' on':'')+'" data-act="mmonth" data-m="'+m+'">'+monthName(m)+'</button>';}).join('')+'</div>';
  h+='<div class="card hero" style="margin-top:12px"><div class="s">Spent on yourself · '+esc(monthName(meMonth))+'</div><div class="v">'+fmt(total)+'</div><div class="s" style="margin-top:4px">'+rows.length+' expense'+(rows.length===1?'':'s')+(paid?' · you paid '+fmt(paid)+' upfront in total':'')+'</div>';
  if(rows.length)h+='<div class="btns"><button class="btn" data-act="mexport">Export to Excel</button></div>';
  h+='</div>';
  if(!rows.length)return h+'<div class="card empty" style="margin-top:12px">Nothing here yet. Expenses count when you include <b>You</b> in the split — for something only for you, split it with just <b>You</b>.</div>';
  var byC={},byT={};rows.forEach(function(r){var c=r.t.cat||'';if(!byC[c])byC[c]={v:0,label:esc(catName(c))};byC[c].v+=r.mine;
    var tr=tracker(r.t.tracker),tk=r.t.tracker;if(!byT[tk])byT[tk]={v:0,label:esc(tr?tr.name:'—')};byT[tk].v+=r.mine;});
  h+='<h2>By category</h2>'+bars(byC,total);
  if(Object.keys(byT).length>1)h+='<h2>By tracker</h2>'+bars(byT,total);
  h+='<h2>Where it went</h2>'+capped(rows.slice().reverse(),function(r){var t=r.t,tr=tracker(t.tracker);
    return '<button class="row" data-act="opent" data-id="'+t.id+'"><span class="av sq">'+initial(t.desc||catName(t.cat))+'</span><span class="grow"><span class="t">'+esc(t.desc||'Expense')+'</span><span class="s">'+(tr?'<span class="tag">'+esc(tr.name)+'</span>':'')+dfmt(t.date)+' · '+esc(catName(t.cat))+(r.mine!==t.amount?' · of '+fmt(t.amount):'')+'</span></span><span class="amt">'+fmt(r.mine)+'</span></button>';});
  h+='<div class="note">Amounts are your share of each expense. Tap one to edit it or set its category.</div>';
  return h;
}

/* ---------- settings screen ---------- */
function vSettings(){
  return '<h2>Appearance on this device</h2><div class="card"><div class="seg">'+[['auto','Automatic'],['light','Light'],['dark','Dark']].map(function(t){return '<button class="'+(theme===t[0]?'on':'')+'" data-act="themeset" data-t="'+t[0]+'">'+t[1]+'</button>';}).join('')+'</div><div class="note">Automatic follows your phone or computer’s dark mode setting.</div></div>'+
  '<h2>Currency</h2><div class="card"><label class="f" style="margin-top:0">Symbol shown before amounts</label><input data-f="cur" value="'+esc(S.currency)+'" maxlength="5"></div>'+
  '<h2>Backup</h2><div class="card"><div class="note" style="margin-top:0">Your data is saved <b>only on this device</b> — nothing is sent online. Save a backup now and then: if the app or browser data is deleted, a backup is the only way to get it back. Restoring <b>replaces</b> everything here.</div><div class="btns"><button class="btn pri" data-act="backupfile">Save backup file</button><button class="btn" data-act="backup">Copy as text</button></div>'+
  '<label class="f">Restore from a backup</label><div class="btns" style="margin-top:4px"><label class="btn" style="position:relative;overflow:hidden">Open backup file<input type="file" id="restorefile" accept=".json,application/json,text/plain" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label></div><textarea id="restore" rows="3" placeholder="…or paste backup text here"></textarea><div class="btns"><button class="btn" data-act="restore">Restore</button></div></div>'+
  '<h2>Danger zone</h2><div class="card"><button class="btn danger full" data-act="erase">Erase all data</button></div>'+
  '<div class="note">'+S.trackers.length+' trackers · '+S.friends.length+' friends · '+S.txns.length+' transactions</div>';
}

/* ---------- files (Excel export) ---------- */
function loadXLSX(){if(window.XLSX)return Promise.resolve(window.XLSX);
  return new Promise(function(res,rej){var s=document.createElement('script');s.src='xlsx.full.min.js';s.onload=function(){window.XLSX?res(window.XLSX):rej(new Error('x'));};s.onerror=rej;document.head.appendChild(s);});}
var xlPre=false;
function preloadXLSX(){if(window.XLSX||xlPre)return;xlPre=true;(window.requestIdleCallback||function(f){setTimeout(f,300);})(function(){loadXLSX().catch(function(){xlPre=false;});});}
function saveFile(name,blob,type){
  if(NATIVE)return blob.arrayBuffer().then(function(ab){allowAway();return nat('Files','share',{name:name,mime:type||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',b64:b64(new Uint8Array(ab))});})
    .then(function(){return true;},function(e){if(e&&e.code==='CANCELLED')return false;toast('Couldn’t share the file.');return false;});
  var mobile=/iPhone|iPad|iPod|Android/i.test(navigator.userAgent),what=/\.json$/.test(name)?'Backup file':'Excel sheet';
  var file=null;try{file=new File([blob],name,{type:type||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});}catch(e){}
  if(mobile&&file&&navigator.canShare&&navigator.canShare({files:[file]})){
    return navigator.share({files:[file],title:name}).then(function(){toast(what+' ready');return true;},function(e){if(e&&e.name==='AbortError')return false;anchorSave(name,blob,what);return true;});}
  anchorSave(name,blob,what);return Promise.resolve(true);
}
function anchorSave(name,blob,what){var u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},4000);toast((what||'Excel sheet')+' saved'+(what==='Backup file'?' to Downloads':''));}
function exportMine(){
  loadXLSX().then(function(X){
    var rows=myRows(meMonth),M=function(c){return Math.round(c)/100;};
    var a=[['Date','Description','Category','Tracker','Total amount','Paid by','My share']];
    rows.forEach(function(x){var t=x.t,tr=tracker(t.tracker);a.push([new Date(t.date+'T12:00:00'),t.desc||'Expense',catName(t.cat),tr?tr.name:'',M(t.amount),nameOf(t.payer),M(x.mine)]);});
    var n=a.length;a.push(['Total','','','','','',{t:'n',v:M(rows.reduce(function(s,x){return s+x.mine;},0)),f:'SUM(G2:G'+n+')'}]);
    var by={};rows.forEach(function(x){var c=catName(x.t.cat);by[c]=(by[c]||0)+x.mine;});
    var b=[['Category','My share']];Object.keys(by).sort(function(p,q){return by[q]-by[p];}).forEach(function(k){b.push([k,M(by[k])]);});
    var ws=X.utils.aoa_to_sheet(a,{cellDates:true}),ws2=X.utils.aoa_to_sheet(b);
    ws['!cols']=[{wch:12},{wch:28},{wch:14},{wch:16},{wch:13},{wch:12},{wch:12}];ws2['!cols']=[{wch:18},{wch:12}];
    [ws,ws2].forEach(function(w){for(var k in w){if(k[0]==='!')continue;var c=w[k];if(c.t==='n')c.z='#,##0.00';if(c.t==='d')c.z='dd mmm yyyy';}});
    var wb=X.utils.book_new();X.utils.book_append_sheet(wb,ws,'My spending');X.utils.book_append_sheet(wb,ws2,'By category');
    var out=X.write(wb,{bookType:'xlsx',type:'array'});
    return saveFile('My spending - '+monthName(meMonth)+'.xlsx',new Blob([out]));
  },function(){toast('Couldn’t load the Excel tool.');});
}
function buildWorkbook(X,tid){
  var tr=tracker(tid),tx=chron(tid),exp=tx.filter(function(t){return t.type==='expense';}),pay=tx.filter(function(t){return t.type==='payment';});
  var M=function(c){return Math.round(c)/100;};
  var D=function(s){return new Date(s+'T12:00:00');};
  var people=S.friends.filter(function(f){return tx.some(function(t){return involves(t,f.id);});}).sort(function(a,b){return a.name.localeCompare(b.name);});
  var wb=X.utils.book_new();
  var sum=[['Tracker',tr.name],['Exported',new Date()],['Currency',S.currency||''],[],['Person','Paid for group','Their share','Paid you back','You paid them','Balance','Status']];
  var meP=0,meS=0;exp.forEach(function(t){if(t.payer==='me')meP+=t.amount;meS+=shares(t).me||0;});
  var r0=sum.length+1;
  people.forEach(function(f){var p=0,s=0,pin=0,pout=0;
    exp.forEach(function(t){if(t.payer===f.id)p+=t.amount;s+=shares(t)[f.id]||0;});
    pay.forEach(function(t){if(t.friend===f.id){if(t.dir==='in')pin+=t.amount;else pout+=t.amount;}});
    exp.forEach(function(t){if(t.settled&&t.settled[f.id]){var re=rawEffect(t,f.id);if(re>0)pin+=re;else pout-=re;}});
    var b=s-p-pin+pout,r=sum.length+1;
    sum.push([f.name,M(p),M(s),M(pin),M(pout),{t:'n',v:M(b),f:'C'+r+'-B'+r+'-D'+r+'+E'+r},b>0?'Owes you':b<0?'You owe':'Settled']);});
  var r1=sum.length;
  sum.push(['You',M(meP),M(meS),'','','','']);
  sum.push([]);
  sum.push(['Total spent',{t:'n',v:M(exp.reduce(function(a,t){return a+t.amount;},0)),f:people.length?'SUM(B'+r0+':B'+(r1+1)+')':'B'+(r1+1)}]);
  sum.push(['Owed to you',{t:'n',v:M(totals(tid).owed),f:people.length?'SUMIF(F'+r0+':F'+r1+',">0")':'0'}]);
  sum.push(['You owe',{t:'n',v:M(totals(tid).owe),f:people.length?'-SUMIF(F'+r0+':F'+r1+',"<0")':'0'}]);
  sum.push([]);sum.push(['Balance = their share − what they paid − what they paid you back + what you paid them. Positive means they owe you. Paid back includes expenses marked as paid back.']);
  var ws1=X.utils.aoa_to_sheet(sum,{cellDates:true});ws1['!cols']=[{wch:22},{wch:15},{wch:13},{wch:14},{wch:14},{wch:13},{wch:10}];
  var cols=[{id:'me',name:'You'}].concat(people.map(function(f){return{id:f.id,name:f.name};}));
  var ex=[['Date','Description','Category','Paid by','Amount','Split'].concat(cols.map(function(c){return c.name+' share';})).concat(['Paid back','Not paid back yet'])];
  var who=function(d){return d.e>0?nameOf(d.id):'You → '+nameOf(d.id);};
  exp.forEach(function(t){var sh=shares(t),ds=debtors(t);ex.push([D(t.date),t.desc||'Expense',catName(t.cat),nameOf(t.payer),M(t.amount),{equal:'Equally',amounts:'By amount',shares:'By shares'}[t.split.mode]].concat(cols.map(function(c){return c.id in sh?M(sh[c.id]):'';}))
    .concat([ds.filter(function(d){return d.paid;}).map(who).join(', ')||'—',ds.filter(function(d){return !d.paid;}).map(who).join(', ')||(ds.length?'All paid back':'—')]));});
  if(exp.length){var last=ex.length,tot=['Total','','','',{t:'n',v:M(exp.reduce(function(a,t){return a+t.amount;},0)),f:'SUM(E2:E'+last+')'},''];
    cols.forEach(function(c,i){var L=X.utils.encode_col(6+i),cs=exp.reduce(function(a,t){return a+(shares(t)[c.id]||0);},0);tot.push({t:'n',v:M(cs),f:'SUM('+L+'2:'+L+last+')'});});ex.push(tot);}
  var ws2=X.utils.aoa_to_sheet(ex,{cellDates:true});ws2['!cols']=[{wch:12},{wch:28},{wch:14},{wch:14},{wch:11},{wch:11}].concat(cols.map(function(){return{wch:13};})).concat([{wch:22},{wch:24}]);
  var pa=[['Date','Friend','Direction','Amount','Note']];
  pay.forEach(function(t){pa.push([D(t.date),nameOf(t.friend),t.dir==='in'?'Paid you':'You paid them',M(t.amount),t.note||'']);});
  var ws3=X.utils.aoa_to_sheet(pa,{cellDates:true});ws3['!cols']=[{wch:12},{wch:18},{wch:15},{wch:11},{wch:24}];
  [ws1,ws2,ws3].forEach(function(ws){for(var k in ws){if(k[0]==='!')continue;var c=ws[k];if(c.t==='n')c.z='#,##0.00';if(c.t==='d')c.z='dd mmm yyyy';}});
  X.utils.book_append_sheet(wb,ws1,'Summary');X.utils.book_append_sheet(wb,ws2,'Expenses');X.utils.book_append_sheet(wb,ws3,'Payments');
  return wb;
}
function exportTracker(tid){
  var tr=tracker(tid);
  loadXLSX().then(function(X){
    var out=X.write(buildWorkbook(X,tid),{bookType:'xlsx',type:'array'});
    var fname=(tr.name.replace(/[\\\/:*?"<>|]+/g,' ').trim()||'Tracker')+' - '+today()+'.xlsx';
    return saveFile(fname,new Blob([out]));
  },function(){toast('Couldn’t load the Excel tool.');});
}

/* ---------- actions ---------- */
function toast(m){var old=document.querySelector('.toast');if(old)old.remove();var t=document.createElement('div');t.className='toast';t.textContent=m;document.body.appendChild(t);setTimeout(function(){t.remove();},2400);}
function copy(text,ok){try{navigator.clipboard.writeText(text).then(function(){toast(ok);},function(){manual(text);});}catch(e){manual(text);}}
function manual(text){modal={title:'Copy this text',body:'<textarea rows="6" readonly>'+esc(text)+'</textarea>'};render();}
function ask(title,body,ok,fn,danger){modal={title:title,body:body?'<div class="s">'+body+'</div>':'',ok:ok,fn:fn,danger:danger};render();}
function prompt2(title,val,ok,fn,ph){modal={title:title,body:'<input id="m-in" value="'+esc(val||'')+'" placeholder="'+esc(ph||'')+'" maxlength="40">',ok:ok,fn:function(){var v=((document.getElementById('m-in')||{}).value||'').trim();if(v)fn(v);}};render();}
function addFriend(name){name=name.trim().replace(/\s+/g,' ');if(!name)return null;
  var ex=S.friends.filter(function(f){return f.name.toLowerCase()===name.toLowerCase();})[0];if(ex)return ex;
  var f={id:uid(),name:name};S.friends.push(f);return f;}
function payment(fid,tid,dir,amount,date,note){S.txns.push({id:uid(),type:'payment',tracker:tid,friend:fid,dir:dir,amount:amount,date:date||today(),ts:Date.now(),note:note||''});}
function saveExpense(){
  var t=draftTxn(),err='';
  if(!(t.amount>0))err='Enter an amount.';
  else if(!draft.sel.length)err='Pick at least one person to split with.';
  else if(draft.mode==='amounts'){var s=0;for(var k in t.split.parts)s+=t.split.parts[k];if(s!==t.amount)err='The amounts must add up to '+fmt(t.amount)+'.';}
  else if(draft.mode==='shares'){var W=0,bad=false;for(var k2 in t.split.parts){var v=t.split.parts[k2];if(!(v>=0)||!isFinite(v))bad=true;W+=v;}if(bad||!(W>0))err='Shares must be positive numbers.';}
  if(err){toast(err);return;}
  var rec={id:draft.id||uid(),type:'expense',tracker:draft.tracker,desc:draft.desc.trim(),cat:draft.cat||'',amount:t.amount,date:draft.date||today(),payer:draft.payer,split:t.split,settled:{}};
  debtors(t).forEach(function(d){if(d.paid)rec.settled[d.id]=draft.settled[d.id];});
  var i=draft.id?S.txns.findIndex(function(x){return x.id===draft.id;}):-1;
  if(i>=0){rec.ts=S.txns[i].ts;rec.u=S.txns[i].u;S.txns[i]=rec;}else{rec.ts=Date.now();S.txns.push(rec);}
  var was=i>=0,tid=draft.tracker;if(draft.payRef)payDone(draft.payRef,'expense');clearDraft();commit();toast(was?'Expense updated':'Expense saved');go('ta-'+tid);
}
root.addEventListener('click',function(e){
  var el=e.target.closest('[data-act]');if(!el)return;
  if(el.dataset.act==='mclose'&&e.target.closest('[data-stop]')&&!e.target.closest('button'))return;
  var a=el.dataset.act,id=el.dataset.id,f,tr,b;
  switch(a){
  case 'doupdate':updReady=false;applyUpdate();break;
  case 'go':go(el.dataset.h);break;
  case 'newt':prompt2('New tracker','', 'Create',function(v){var t={id:uid(),name:v,ts:Date.now(),archived:false};S.trackers.push(t);commit();modal=null;go('t-'+t.id);},'e.g. Murree trip, Flat, Office lunch');break;
  case 'togarc':showArchived=!showArchived;render();break;
  case 'showall':showAll=true;render();break;
  case 'tmenu':tr=tracker(P.t);modal={title:tr.name,body:'<div class="btns" style="flex-direction:column"><button class="btn" data-act="trename">Rename</button><button class="btn" data-act="tarchive">'+(tr.archived?'Unarchive':'Archive')+'</button><button class="btn danger" data-act="tdelete">Delete tracker</button></div>'};render();break;
  case 'trename':tr=tracker(P.t);prompt2('Rename tracker',tr.name,'Save',function(v){tr.name=v;commit();});break;
  case 'tarchive':tr=tracker(P.t);tr.archived=!tr.archived;modal=null;commit();toast(tr.archived?'Tracker archived':'Tracker restored');render();break;
  case 'tdelete':tr=tracker(P.t);var n=txIn(tr.id).length;ask('Delete “'+tr.name+'”?',n?'Its '+n+' transaction'+(n===1?'':'s')+' will be deleted too. This can’t be undone.':'','Delete',function(){S.txns=S.txns.filter(function(t){return t.tracker!==tr.id;});S.trackers=S.trackers.filter(function(t){return t.id!==tr.id;});commit();go('home');},true);break;
  case 'xlsx':exportTracker(id);break;
  case 'opent':var t=txById(id);if(!t)break;
    if(t.type==='expense'){draft=fromTxn(t);go('edit-'+id);}
    else ask('Payment of '+fmt(t.amount),esc(t.dir==='in'?nameOf(t.friend)+' paid you':'You paid '+nameOf(t.friend))+' on '+dfmt(t.date)+(tracker(t.tracker)?' · '+esc(tracker(t.tracker).name):'')+'.','Delete payment',function(){S.txns=S.txns.filter(function(x){return x.id!==id;});commit();},true);
    break;
  case 'cat':draft.cat=draft.cat===el.dataset.c?'':el.dataset.c;saveDraft();var cc=document.getElementById('catchips');if(cc)cc.innerHTML=catChips();break;
  case 'mmonth':meMonth=el.dataset.m;render();break;
  case 'mexport':exportMine();break;
  case 'theme':setTheme(isDark()?'light':'dark');break;
  case 'themeset':setTheme(el.dataset.t);break;
  case 'pbtoggle':draft.pbOpen=!draft.pbOpen;saveDraft();paybox();break;
  case 'payer':draft.payer=id;saveDraft();rp();updateSplitInfo();break;
  case 'psettle':draft.settled=draft.settled||{};if(draft.settled[id])delete draft.settled[id];else draft.settled[id]=today();saveDraft();paybox();break;
  case 'psettleall':var dl=debtors(draftTxn()),allp=dl.every(function(d){return d.paid;});draft.settled={};if(!allp)dl.forEach(function(d){draft.settled[d.id]=today();});saveDraft();paybox();break;
  case 'sel':var i=draft.sel.indexOf(id);if(i>=0)draft.sel.splice(i,1);else draft.sel.push(id);saveDraft();rp();rs();break;
  case 'newf':f=addFriend(draft.q);if(f){commit();if(draft.sel.indexOf(f.id)<0)draft.sel.push(f.id);draft.q='';var qi=root.querySelector('[data-f="q"]');if(qi)qi.value='';saveDraft();rp();rs();}break;
  case 'more':draft.more=!draft.more;saveDraft();rp();break;
  case 'moreP':draft.moreP=!draft.moreP;saveDraft();rp();break;
  case 'addfp':case 'addfs':var asPayer=a==='addfp';
    modal={title:asPayer?'Who paid?':'Add friends to this expense',body:'<input id="m-in" placeholder="'+(asPayer?'Name':'Name — or several, separated by commas')+'" maxlength="300"><div class="note">'+(asPayer?'They’ll be added to your friends and set as the payer.':'They’ll be added to your friends and to this split.')+'</div>',ok:'Add',fn:function(){
      var v=((document.getElementById('m-in')||{}).value||'');var names=asPayer?[v]:v.split(',');var added=[];
      names.forEach(function(n){var nf=addFriend(n);if(nf)added.push(nf);});if(!added.length)return;
      if(asPayer)draft.payer=added[0].id;else added.forEach(function(nf){if(draft.sel.indexOf(nf.id)<0)draft.sel.push(nf.id);});
      commit();saveDraft();toast(added.length===1?added[0].name+' added':added.length+' friends added');}};render();break;
  case 'mode':draft.mode=el.dataset.mode;saveDraft();rs();break;
  case 'save':saveExpense();break;
  case 'deltx':var tid=draft.tracker;ask('Delete this expense?','This can’t be undone.','Delete',function(){S.txns=S.txns.filter(function(x){return x.id!==id;});clearDraft();commit();go('ta-'+tid);},true);break;
  case 'addf':var inp=document.getElementById('nf');if(inp&&inp.value.trim()){f=addFriend(inp.value);commit();toast(f.name+' added');render();}break;
  case 'settle':f=friend(P.f);tr=tracker(P.t);b=balances(tr.id)[f.id];if(!b)break;
    ask(b>0?'Mark as paid?':'Record that you paid?',esc(b>0?f.name+' paid you '+fmt(b):'You paid '+f.name+' '+fmt(b))+' for '+esc(tr.name)+'. Their balance here goes to zero.','Confirm',function(){payment(f.id,tr.id,b>0?'in':'out',Math.abs(b));commit();toast('Settled with '+f.name);});break;
  case 'settleall':f=friend(P.f);var bt=S.trackers.map(function(x){return[x,balances(x.id)[f.id]];}).filter(function(p){return p[1];});
    var net=bt.reduce(function(s,p){return s+p[1];},0);
    ask('Settle everything with '+f.name+'?',bt.map(function(p){return esc(p[0].name)+': '+(p[1]>0?'they pay ':'you pay ')+fmt(p[1]);}).join('<br>')+'<br><br>Net: '+(net>0?esc(f.name)+' pays you ':net<0?'you pay '+esc(f.name)+' ':'nothing to pay ')+(net?fmt(net):'')+'. Every tracker goes to zero.','Settle all',function(){bt.forEach(function(p){payment(f.id,p[0].id,p[1]>0?'in':'out',Math.abs(p[1]),today(),'Settled everything');});commit();toast('All settled with '+f.name);});break;
  case 'payopen':b=balances(P.t)[P.f]||0;payForm={dir:b<0?'out':'in',amount:'',date:today(),note:''};render();break;
  case 'pdir':payForm.dir=el.dataset.d;render();break;
  case 'pcancel':payForm=null;render();break;
  case 'psave':var amt=toC(payForm.amount);if(!(amt>0)){toast('Enter an amount.');break;}
    payment(P.f,P.t,payForm.dir,amt,payForm.date,payForm.note.trim());payForm=null;commit();toast('Payment saved');render();break;
  case 'copy':f=friend(P.f);copy(view==='tfriend'?reminderT(f,P.t):reminderAll(f),'Reminder copied');break;
  case 'rename':f=friend(P.f);prompt2('Rename friend',f.name,'Save',function(v){f.name=v;commit();});break;
  case 'delf':f=friend(P.f);ask('Remove '+f.name+'?','','Remove',function(){S.friends=S.friends.filter(function(x){return x.id!==f.id;});commit();go('friends');},true);break;
  case 'backupfile':saveBackupFile(el.dataset.how||'save');break;
  case 'erase':eraseAll();break;
  case 'mclose':modal=null;render();break;
  case 'mok':var fn=modal&&modal.fn;modal=null;if(fn)fn();render();break;
  default:payAct(a,el,id);
  }
});
function rp(){var p=document.getElementById('payerpick');if(p)p.innerHTML=payerChips();var q=document.getElementById('splitpick');if(q)q.innerHTML=splitChips();}
function rs(){var s=document.getElementById('splitbox');if(s){s.innerHTML=splitbox();updateSplitInfo();}}
root.addEventListener('input',function(e){var t=e.target,f=t.dataset.f;if(!f)return;
  if(draft&&(f==='desc'||f==='date')){draft[f]=t.value;saveDraft();}
  else if(draft&&f==='amount'){draft.amount=t.value;saveDraft();updateSplitInfo();}
  else if(draft&&f==='q'){draft.q=t.value;saveDraft();rp();}
  else if(draft&&f==='val'){draft.vals[t.dataset.id]=t.value;if(!draft.fixed)draft.fixed={};if(t.value.trim()!=='')draft.fixed[t.dataset.id]=true;else delete draft.fixed[t.dataset.id];saveDraft();updateSplitInfo();}
  else if(payForm&&f==='pamount')payForm.amount=t.value;
  else if(payForm&&f==='pdate')payForm.date=t.value;
  else if(payForm&&f==='pnote')payForm.note=t.value;
});
root.addEventListener('focusout',function(e){var t=e.target;if(draft&&t.dataset&&t.dataset.f==='val'&&draft.mode==='amounts'&&!isFixed(t.dataset.id))t.value=draft.vals[t.dataset.id]||'';});
root.addEventListener('change',function(e){if(e.target.dataset.f==='cur'){S.currency=e.target.value.trim();commit();}
  if(e.target.id==='restorefile')readFileInput(e.target,'backup');
  if(e.target.id==='syncfile')readFileInput(e.target,'sync');});
root.addEventListener('click',function(e){var l=e.target.closest('label');if(l&&l.querySelector('input[type=file]'))allowAway();},true);
root.addEventListener('keydown',function(e){if(e.key!=='Enter')return;
  if(e.target.id==='nf'){e.preventDefault();var b=root.querySelector('[data-act="addf"]');if(b)b.click();}
  else if(e.target.dataset.f==='q'&&draft&&draft.q.trim()){e.preventDefault();var n=root.querySelector('[data-act="newf"]');if(n)n.click();else{var m=visible(draft.sel)[0];if(m){var c=root.querySelector('[data-act="sel"][data-id="'+m.id+'"]');if(c&&!c.classList.contains('on'))c.click();}}}
  else if(e.target.id==='m-in'){e.preventDefault();var o=root.querySelector('[data-act="mok"]');if(o)o.click();}
});


/* =====================================================================================
   Detected transactions: Inbox (waiting, not added automatically, last 7 days)
   ===================================================================================== */
function localDate(ms){var d=new Date(ms||Date.now());return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function hhmm(ms){return new Date(ms).toTimeString().slice(0,5);}
function sigOf(it){return (it.origin||'')+'|'+String(it.text||'').replace(/\s+/g,' ').trim().toLowerCase().slice(0,400);}
/* names without account or phone numbers: any word with 3+ digits is dropped */
function cleanName(s){return String(s||'').split(/\s+/).filter(function(w){return (w.match(/\d/g)||[]).length<3&&!/^[*xX•#]{2,}/.test(w);}).join(' ').replace(/\s+/g,' ').trim().slice(0,40);}
function appLabel(it){var n=it.originName||it.origin||'';return (it.src==='sms'&&(n.match(/\d/g)||[]).length>=3)?'SMS':it.src==='paste'?'Pasted message':cleanName(n)||'SMS';}
function knownId(id){return PAY.queue.some(function(q){return q.id===id;})||PAY.skipped.some(function(q){return q.id===id;})||PAY.history.some(function(q){return q.id===id;});}
/* adds detected transactions, skipping the very same message seen within 2 minutes (e.g. a history scan finding an SMS
   that already came in live). Identical messages further apart are real separate payments. */
function addItems(list){var added=0;
  (list||[]).forEach(function(x){var it=sanitizeItem(x);if(!it||knownId(it.id))return;
    var sig=sigOf(it),times=PAY.seen[sig]||[];
    if(times.some(function(t){return Math.abs(t-it.time)<2*60000;}))return;
    times.push(it.time);PAY.seen[sig]=times.slice(-20);
    if(pairUp(it)){added++;return;}
    if(!it.dupOf&&it.amount>0){var d=PAY.queue.filter(function(q){return q.amount===it.amount&&q.src!==it.src&&Math.abs(q.time-it.time)<10*60000;})[0];if(d)it.dupOf=d.id;}
    PAY.queue.push(it);added++;});
  if(added){PAY.queue.sort(function(a,b){return a.time-b.time;});if(PAY.queue.length>500)PAY.queue=PAY.queue.slice(-500);}
  return added;}
/* messages from watched apps that weren't turned into suggestions, with the reason: shown so nothing is silently lost */
function addSkipped(list){var n=0;(list||[]).forEach(function(x){var it=sanitizeSkipped(x);if(!it||knownId(it.id))return;
  if(PAY.skipped.some(function(q){return q.text===it.text&&q.title===it.title&&q.origin===it.origin&&Math.abs(q.time-it.time)<2*60000;}))return;
  PAY.skipped.push(it);n++;});
  if(n){PAY.skipped.sort(function(a,b){return a.time-b.time;});PAY.skipped=PAY.skipped.slice(-60);}return n;}
/* the same payment reported twice within 5 minutes, once without the amount (e.g. the wallet app) and once with it
   (e.g. the bank SMS): keep one, with the amount, instead of asking you twice */
function sameDir(a,b){return a.dir===b.dir||a.dir==='unknown'||b.dir==='unknown';}
function pairUp(it){
  var q=PAY.queue.filter(function(x){return Math.abs(x.time-it.time)<5*60000&&sameDir(x,it)&&(x.amount>0)!==(it.amount>0);})
    .sort(function(a,b){return Math.abs(a.time-it.time)-Math.abs(b.time-it.time);})[0];
  if(!q)return false;
  var has=it.amount>0?it:q,lacks=it.amount>0?q:it;
  q.amount=has.amount;q.currency=has.currency||q.currency;
  if(q.dir==='unknown')q.dir=it.dir;if(!q.merchant)q.merchant=it.merchant;
  if(lacks===q)q.filled=appLabel(it);   /* the waiting card got its amount from this message */
  q.text=(q.text+'\n\n— '+appLabel(it)+': '+(it.text||it.title)).slice(0,2000);
  return true;}
function hasAmt(it){return it.amount>0;}
var RVA={};   /* amounts you typed on Inbox cards, kept while the screen redraws */
function typedCents(id){var v=String(RVA[id]||'').replace(/,/g,'').trim();if(!/^\d+(\.\d{1,2})?$/.test(v))return 0;var c=Math.round(parseFloat(v)*100);return c>0&&c<=1e13?c:0;}
/* use the typed amount; returns false (with a hint) when one is needed and missing */
function applyTyped(it,need){if(hasAmt(it))return true;var c=typedCents(it.id);
  if(c){it.amount=c;if(!it.currency)it.currency=S.currency||'';persist();return true;}
  if(need){toast('Type the amount first');var i=document.getElementById('rva-'+it.id);if(i)i.focus();return false;}return true;}
/* amounts you used before with the same person or shop: one tap to fill */
function amtGuesses(it){var nm=cleanName(it.merchant).toLowerCase(),out=[],seen={};
  function add(c,why){if(c>0&&!seen[c]&&out.length<3){seen[c]=1;out.push({c:c,why:why});}}
  if(nm){S.txns.filter(function(t){return t.type==='expense'&&String(t.desc||'').toLowerCase()===nm;}).sort(function(a,b){return (b.ts||0)-(a.ts||0);}).forEach(function(t){add(t.amount,'last time');});
    S.income.filter(function(x){return String(x.desc||'').toLowerCase()===nm;}).sort(function(a,b){return (b.ts||0)-(a.ts||0);}).forEach(function(x){add(x.amount,'last time');});
    PAY.history.filter(function(h){return h.name.toLowerCase()===nm&&h.amount>0;}).slice().reverse().forEach(function(h){add(h.amount,'before');});}
  return out;}
function itemById(id){return PAY.queue.filter(function(q){return q.id===id;})[0]||null;}
function skippedById(id){return PAY.skipped.filter(function(q){return q.id===id;})[0]||null;}
/* Last 7 days: what was detected and what you did. No message text and no numbers are kept. */
var WEEK=7*864e5;
function histAdd(it,status){if(!it)return;
  PAY.history.push({id:it.id,time:it.time,at:Date.now(),app:appLabel(it),amount:it.amount>0?it.amount:0,currency:it.currency||'',dir:it.dir,name:cleanName(it.merchant),status:status});
  pruneHist();}
function pruneHist(){var cut=Date.now()-WEEK;PAY.history=PAY.history.filter(function(h){return h.time>cut;}).slice(-300);}
function payDone(id,status){var it=itemById(id);PAY.queue=PAY.queue.filter(function(q){return q.id!==id;});if(it)histAdd(it,status||'ignored');}
function curOf(it){var c=String(it.currency||'').toUpperCase();return c==='RS'?'Rs':c||(S.currency||'');}
function itemMoney(it){return it.amount>0?(curOf(it)?curOf(it)+' ':'')+num(it.amount):'amount not shown';}
function maybeEntered(it){if(!(it.amount>0))return false;var d=localDate(it.time);return S.txns.some(function(t){return t.amount===it.amount&&t.date===d;})||S.income.some(function(t){return t.amount===it.amount&&t.date===d;});}

/* Android hands detected transactions over but keeps them until we confirm they're saved in our encrypted data,
   so a lock, crash or closed app in between can't lose them. */
var pulling=null;
function pullPending(){if(!NATIVE||LOCKING)return Promise.resolve(0);if(pulling)return pulling;
  pulling=nat('PayWatch','peekPending').then(function(r){
    var items=(r&&r.items)||[],sk=(r&&r.skipped)||[],ids=items.concat(sk).map(function(x){return x&&x.id;}).filter(Boolean);
    if(!ids.length)return 0;
    var n=addItems(items),k=addSkipped(sk);
    return persist().then(function(){if(LOCKING)return n;return nat('PayWatch','ackPending',{ids:ids}).catch(function(){}).then(function(){if(n||k)refreshAfterPay();return n;});});
  },function(){return 0;}).then(function(n){pulling=null;return n;},function(){pulling=null;return 0;});
  return pulling;}
function refreshAfterPay(){softRender();}
function openTapped(){if(!NATIVE||LOCKING)return;
  pullPending().then(function(){return nat('PayWatch','consumeTap');}).then(function(r){if(r&&r.id)openPending(String(r.id));}).catch(function(){});}
function openPending(id){var it=itemById(id);if(!it){go('review');return;}
  var act=activeTrackers();if(it.dir==='debit'&&act.length===1&&!modal){startFromItem(it,act[0].id);return;}
  go('rv-'+id);}

function startFromItem(it,tid){
  draft=newDraft(tid);draft.amount=it.amount>0?cStr(it.amount):'';draft.desc=cleanName(it.merchant).slice(0,80);draft.date=localDate(it.time);
  draft.cat=guessCat(it.merchant+' '+it.text+' '+it.originName);draft.payRef=it.id;
  PAY.lastTracker=tid;go('add-'+tid);}
function activeTrackers(){return S.trackers.filter(function(t){return !t.archived;});}
function pickTracker(it){var act=activeTrackers();
  if(act.length===1){startFromItem(it,act[0].id);return;}
  var order=act.slice().sort(function(a,b){return (b.id===PAY.lastTracker)-(a.id===PAY.lastTracker);});
  modal={title:hasAmt(it)?'Add '+itemMoney(it)+' to':'Add it to',body:'<div class="btns" style="flex-direction:column">'+order.map(function(t){return '<button class="btn'+(t.id===PAY.lastTracker?' pri':'')+'" data-act="rvto" data-id="'+it.id+'" data-t="'+t.id+'">'+esc(t.name)+'</button>';}).join('')+
    '<button class="btn" data-act="rvnewt" data-id="'+it.id+'">New tracker</button></div>'};render();}
function pickFriendPaid(it){
  if(!S.friends.length){toast('Add the friend first, in Friends.');return;}
  var b=balances(null),fs=byRecent(null).slice().sort(function(x,y){return (b[y.id]>0)-(b[x.id]>0);});
  modal={title:'Who paid you '+itemMoney(it)+'?',body:'<div class="chips">'+fs.map(function(f){return '<button class="chip" data-act="rvfriend" data-id="'+it.id+'" data-f="'+f.id+'">'+esc(f.name)+(b[f.id]>0?' · owes '+esc(fmt(b[f.id])):'')+'</button>';}).join('')+'</div><div class="note">Recorded as a payment in the tracker where they owe you the most.</div>'};render();}
function friendPaid(it,fid){
  var best=null,bv=0;S.trackers.forEach(function(t){var v=balances(t.id)[fid]||0;if(v>bv){bv=v;best=t;}});
  if(!best)best=tracker(PAY.lastTracker)||activeTrackers()[0];
  if(!best){toast('Make a tracker first.');return;}
  payment(fid,best.id,'in',it.amount,localDate(it.time),(it.originName?'via '+appLabel(it):'').slice(0,60));payDone(it.id,'paidback');commit();modal=null;toast('Payment from '+nameOf(fid)+' saved in '+best.name);go('review');}

function itemCard(it){var credit=it.dir==='credit',debit=it.dir==='debit',amt=hasAmt(it);
  var tags=(it.history?'<span class="tag">from SMS history</span>':'')+(it.filled?'<span class="tag">amount from '+esc(it.filled)+'</span>':'')+(it.dupOf&&itemById(it.dupOf)?'<span class="tag warn">maybe a repeat</span>':'')+(maybeEntered(it)?'<span class="tag warn">maybe already added</span>':'')+
    (!debit&&!credit?'<span class="tag">in or out? You choose</span>':'');
  var head=amt?'<span class="rvamt '+(credit?'pos':'')+'">'+(credit?'+ ':'')+esc(itemMoney(it))+'</span>':'<span class="rvamt">Amount not shown</span>';
  var ask=amt?'':'<div class="rvask"><input id="rva-'+it.id+'" data-rva="'+it.id+'" inputmode="decimal" autocomplete="off" placeholder="Amount ('+esc(curOf(it)||'Rs')+')" value="'+esc(RVA[it.id]||'')+'">'+
    amtGuesses(it).map(function(g){return '<button class="chip" data-act="rvsug" data-id="'+it.id+'" data-v="'+cStr(g.c)+'">'+esc(num(g.c))+' · '+g.why+'</button>';}).join('')+'</div>';
  var btn=credit?'<button class="btn pri" data-act="rvinc" data-id="'+it.id+'">Add as income</button><button class="btn" data-act="rvpaid" data-id="'+it.id+'">Friend paid me back</button>'
    :debit?'<button class="btn pri" data-act="rvadd" data-id="'+it.id+'">Add expense</button>'
    :'<button class="btn pri" data-act="rvadd" data-id="'+it.id+'">Add expense</button><button class="btn" data-act="rvinc" data-id="'+it.id+'">Add as income</button>';
  return '<div class="card rv'+(it.id===P.focus?' focus':'')+'"><div class="rvtop"><span class="grow">'+head+
    '<span class="t">'+esc(cleanName(it.merchant)||(credit?'Money received':debit?'Payment':'Transaction'))+'</span><span class="s">'+esc(appLabel(it))+' · '+esc(dfmt(localDate(it.time)))+' '+esc(hhmm(it.time))+'</span></span></div>'+
    (tags?'<div style="margin-top:6px">'+tags+'</div>':'')+ask+
    '<details class="rvmsg"'+(amt?'':' open')+'><summary>Original message</summary><div class="s">'+esc(it.text||it.title)+'</div></details>'+
    '<div class="btns">'+btn+'<button class="btn" data-act="rvdrop" data-id="'+it.id+'">Ignore</button></div></div>';}
function vReview(){
  var q=PAY.queue.slice().reverse();
  if(P.focus){var fi=q.filter(function(x){return x.id===P.focus;})[0];if(fi)q=[fi].concat(q.filter(function(x){return x!==fi;}));}
  var h='<div class="title"><h3>Inbox</h3>'+(q.length>1?'<button class="btn sm" data-act="rvclear">Ignore all</button>':'')+'</div>';
  h+=NATIVE?healthLine():'<div class="btns" style="margin-top:0"><button class="btn full" data-act="pastesms">Paste a bank SMS</button></div>';
  h+='<h2>Waiting for you'+(q.length?' · '+q.length:'')+'</h2>';
  if(!q.length)h+='<div class="card empty">Nothing waiting. Transactions found in your bank SMS'+(NATIVE?' and watched apps':'')+' stay here until you add or ignore them.</div>';
  else h+=q.map(itemCard).join('<div style="height:10px"></div>')+'<div class="note">Nothing is saved until you tap Add and then Save.</div>';
  return h+skippedList()+weekList();
}
function weekList(){pruneHist();
  var rows=PAY.history.map(function(x){return x;}).concat(PAY.queue.filter(function(q){return q.time>Date.now()-WEEK;}).map(function(q){return{id:q.id,time:q.time,app:appLabel(q),amount:q.amount,currency:q.currency,dir:q.dir,name:cleanName(q.merchant),status:'waiting'};}))
    .sort(function(a,b){return b.time-a.time;});
  var L={expense:'Added as expense',income:'Added as income',paidback:'Friend paid back',ignored:'Ignored',waiting:'Waiting'};
  var h='<h2>Last 7 days</h2>';
  if(!rows.length)return h+'<div class="card empty">Detected transactions from the past week show here, with what you did about each one.</div>';
  return h+'<div class="list week">'+rows.map(function(x){var cr=x.dir==='credit';
    return '<div class="row hist"><span class="grow"><span class="t">'+esc(x.name||(cr?'Money received':'Payment'))+'</span><span class="s">'+esc(x.app)+' · '+esc(dfmt(localDate(x.time)))+' '+esc(hhmm(x.time))+'</span></span>'+
      '<span class="amt"><span class="'+(cr?'pos':'')+'">'+(x.amount>0?(cr?'+':'−'):'')+esc(itemMoney(x))+'</span><small class="st-'+x.status+'">'+L[x.status]+'</small></span></div>';}).join('')+'</div>'+
    '<div class="note">Kept for 7 days. Only the app, name, amount and what you did: no message text, account or phone numbers.</div>';}
function healthLine(){
  if(!WS){loadWS();return '';}
  var on=WS.listener&&WS.apps.length,sms=WS.sms&&WS.smsOn;
  if(!on&&!sms)return '<button class="card rvbar warn" data-act="go" data-h="set-detect"><span class="grow"><b>Detection is off</b><span class="s" style="display:block">Turn on bank SMS or app notifications.</span></span><span class="s">›</span></button>';
  var parts=[];if(sms)parts.push('bank SMS');if(on)parts.push(WS.apps.length+' app'+(WS.apps.length===1?'':'s'));
  return '<div class="note">Watching '+esc(parts.join(' and '))+(WS.lastAt?' · last read '+esc(WS.lastApp||'')+' '+esc(agoT(WS.lastAt)):on?' · nothing read from your apps yet':'')+'</div>';}
function agoT(t){var s=Math.round((Date.now()-t)/1000);if(s<60)return 'just now';if(s<3600)return Math.round(s/60)+' min ago';if(s<86400)return Math.round(s/3600)+' h ago';return dfmt(localDate(t));}
function skippedList(){var sk=PAY.skipped.slice().reverse();if(!sk.length)return '';
  return '<details class="rvmsg skbox"'+(sk.length<=3?' open':'')+'><summary>Not added automatically · '+sk.length+'</summary><div class="note">Messages from your watched apps that didn’t look like a transaction. If one was, add it.</div>'+
    sk.map(function(it){return '<div class="card rv sk"><div class="rvtop"><span class="grow"><span class="t">'+(it.amount>0?esc(itemMoney(it))+' · ':'')+esc(appLabel(it))+'</span><span class="s">'+esc(dfmt(localDate(it.time)))+' '+esc(hhmm(it.time))+' · '+esc(it.reason)+'</span></span></div>'+
      '<div class="s skmsg">'+esc((it.title&&it.title!==it.originName?it.title+' — ':'')+it.text)+'</div>'+
      '<div class="btns"><button class="btn sm" data-act="skout" data-id="'+it.id+'">Payment I made</button><button class="btn sm" data-act="skin" data-id="'+it.id+'">Money I received</button><button class="btn sm" data-act="skdrop" data-id="'+it.id+'">Dismiss</button></div>'+
      (it.amount>0?'':'<div class="s" style="margin-top:6px">No amount was found: you type it in the next step.</div>')+'</div>';}).join('<div style="height:8px"></div>')+
    '<div class="btns"><button class="btn sm" data-act="skclear">Clear this list</button></div></details>';}
/* you decide it was a payment: it moves to Waiting (with an amount box if none was found) and opens there */
function skippedToQueue(id,dir){var it=skippedById(id);if(!it)return;
  PAY.skipped=PAY.skipped.filter(function(q){return q!==it;});
  var q=JSON.parse(JSON.stringify(it));q.dir=dir;delete q.reason;q.id='k'+q.id;if(!(q.amount>0))q.amount=-1;
  var sig=sigOf(q);if(PAY.seen[sig])PAY.seen[sig]=PAY.seen[sig].filter(function(t){return Math.abs(t-q.time)>=2*60000;});
  addItems([q]);persist();if(itemById(q.id))go('rv-'+q.id);}
function reviewBar(){var n=PAY.queue.length,h='';
  if(n)h+='<button class="card rvbar" data-act="go" data-h="review"><span class="grow"><b>'+n+' transaction'+(n===1?'':'s')+' waiting</b><span class="s" style="display:block">Found in your '+(NATIVE?'SMS and app notifications':'messages')+'. Review them in Inbox.</span></span><span class="s">›</span></button>';
  if(backupDue()&&!(PAY.nagAt>Date.now()-7*864e5))h+='<div class="card nag"><span class="grow"><b>No backup yet</b><span class="s" style="display:block">'+(lastSafe()?'Your last backup is over a month old.':'If this phone is lost, a backup is the only way to get your data back. Turn on automatic backup in Settings.')+'</span></span><button class="btn sm" data-act="go" data-h="set-data">Back up</button><button class="linkbtn" data-act="nagoff">Later</button></div>';
  return h;}
function backupDue(){var t=lastSafe();return (S.txns.length+S.income.length)>=5&&(!t||t<Date.now()-30*864e5);}

/* =====================================================================================
   Income
   ===================================================================================== */
var INCATS=[['salary','Salary'],['business','Business'],['freelance','Freelance'],['gift','Gift'],['refund','Refund'],['other','Other']];
var INCAT={};INCATS.forEach(function(c){INCAT[c[0]]=c[1];});
var incForm=null;
function incById(id){return S.income.filter(function(x){return x.id===id;})[0]||null;}
function moneySeg(cur){return '<div class="seg" style="margin:4px 0 12px"><button class="'+(cur==='me'?'on':'')+'" data-act="go" data-h="me">Spending</button><button class="'+(cur==='income'?'on':'')+'" data-act="go" data-h="income">Income</button></div>';}
/* income can belong to a tracker: incTr is the Income tab's tracker filter ('all', '' = no tracker, or a tracker id) */
var incTr='all';
function incTrOk(x){if(incTr==='all')return true;if(incTr==='')return !x.tracker||!tracker(x.tracker);return x.tracker===incTr;}
function incTrName(id){var t=id?tracker(id):null;return t?t.name:'No tracker';}
function incRows(month){return S.income.filter(function(x){return (month==='all'||x.date.slice(0,7)===month)&&incTrOk(x);}).slice().sort(function(a,b){return a.date<b.date?1:a.date>b.date?-1:(b.ts||0)-(a.ts||0);});}
function vIncome(){
  var months={};months[today().slice(0,7)]=1;S.income.forEach(function(x){months[x.date.slice(0,7)]=1;});
  var ml=Object.keys(months).sort().reverse();if(meMonth!=='all'&&!months[meMonth])meMonth=ml[0];
  var rows=incRows(meMonth),total=rows.reduce(function(a,x){return a+x.amount;},0);
  var spent=myRows(meMonth).filter(function(r){return incTr==='all'||incTr===''||r.t.tracker===incTr;}).reduce(function(a,r){return a+r.mine;},0),left=total-spent;
  if(incTr!=='all'&&incTr!==''&&!tracker(incTr))incTr='all';
  var trs=S.trackers.filter(function(t){return !t.archived||S.income.some(function(x){return x.tracker===t.id;});});
  var h=moneySeg('income')+'<div class="chips scroll">'+ml.concat(['all']).map(function(m){return '<button class="chip'+(meMonth===m?' on':'')+'" data-act="mmonth" data-m="'+m+'">'+monthName(m)+'</button>';}).join('')+'</div>';
  if(trs.length)h+='<div class="chips scroll" style="margin-top:8px">'+[['all','All trackers']].concat(trs.map(function(t){return [t.id,t.name];})).concat(S.income.some(function(x){return !x.tracker||!tracker(x.tracker);})?[['','No tracker']]:[]).map(function(c){return '<button class="chip'+(incTr===c[0]?' on':'')+'" data-act="inctr" data-t="'+esc(c[0])+'">'+esc(c[1])+'</button>';}).join('')+'</div>';
  h+='<div class="card hero" style="margin-top:12px"><div class="s">Income · '+(incTr==='all'?'':esc(incTrName(incTr))+' · ')+esc(monthName(meMonth))+'</div><div class="v">'+fmt(total)+'</div>'+
    '<div class="s" style="margin-top:4px">Spent on yourself '+fmt(spent)+' · '+(left>=0?'left over ':'over by ')+'<b class="'+(left>=0?'pos':'neg')+'">'+fmt(left)+'</b></div>'+
    '<div class="btns"><button class="btn pri" data-act="go" data-h="inc-new">Add income</button>'+(rows.length?'<button class="btn" data-act="incexport">Export to Excel</button>':'')+'</div></div>';
  if(!rows.length)return h+'<div class="card empty" style="margin-top:12px">No income recorded for this period. Add your salary or other money you receive, or add it from Inbox when money arrives.</div>';
  var byC={};rows.forEach(function(x){var c=x.cat||'other';if(!byC[c])byC[c]={v:0,label:esc(INCAT[c]||'Other')};byC[c].v+=x.amount;});
  if(incTr==='all'){var byT={};rows.forEach(function(x){var k=x.tracker&&tracker(x.tracker)?x.tracker:'';if(!byT[k])byT[k]={v:0,label:esc(incTrName(k))};byT[k].v+=x.amount;});
    if(Object.keys(byT).length>1||!byT[''])h+='<h2>By tracker</h2>'+bars(byT,total);}
  if(Object.keys(byC).length>1)h+='<h2>By type</h2>'+bars(byC,total);
  h+='<h2>Received</h2>'+capped(rows,function(x){return '<button class="row" data-act="go" data-h="inc-'+x.id+'"><span class="av sq">'+initial(x.desc||INCAT[x.cat]||'I')+'</span><span class="grow"><span class="t">'+esc(x.desc||INCAT[x.cat]||'Income')+'</span><span class="s">'+dfmt(x.date)+' · '+esc(INCAT[x.cat]||'Other')+(incTr==='all'&&x.tracker&&tracker(x.tracker)?' · '+esc(tracker(x.tracker).name):'')+'</span></span><span class="amt pos">+'+fmt(x.amount)+'</span></button>';});
  return h;}
function defIncTr(){if(incTr!=='all'&&incTr!==''&&tracker(incTr))return incTr;var act=activeTrackers();return act.length===1?act[0].id:'';}
function newInc(){return{id:null,amount:'',desc:'',date:today(),cat:'',tracker:defIncTr(),payRef:null};}
function vIncForm(){
  if(P.inc==='new'){if(!incForm||incForm.id)incForm=newInc();}
  else{var x=incById(P.inc);if(!x){incForm=null;return vIncome();}if(!incForm||incForm.id!==x.id)incForm={id:x.id,amount:cStr(x.amount),desc:x.desc,date:x.date,cat:x.cat,tracker:x.tracker||'',payRef:null};}
  var f=incForm,src=f.payRef?itemById(f.payRef):null;
  var h='<div class="ftop"><span class="side"><button class="tlink" data-act="go" data-h="income">‹ Income</button></span><h3>'+(f.id?'Edit income':'New income')+'</h3><span class="side r">'+(f.id?'<button class="tlink danger" data-act="incdel">Delete</button>':'')+'</span></div>';
  if(src)h+='<div class="card srcnote"><span class="s">Found in <b>'+esc(appLabel(src))+'</b>. Check the amount and where it came from.</span></div>';
  h+='<div class="card hcard"><div class="amtrow"><span class="cur">'+esc(S.currency||'')+'</span><input class="big" data-i="amount" inputmode="decimal" placeholder="0" value="'+esc(f.amount)+'" aria-label="Amount"></div>';
  h+='<input class="plain" data-i="desc" placeholder="Where from? e.g. Salary, Ahmed" value="'+esc(f.desc)+'" maxlength="80" aria-label="Where it came from">';
  h+='<div class="meta"><input type="date" class="pill" data-i="date" value="'+esc(f.date)+'" aria-label="Date"></div></div>';
  h+='<div class="sec"><div class="sl">Type</div><div class="chips scroll" id="incchips">'+incChips()+'</div></div>';
  h+='<div class="sec"><div class="sl">Tracker</div><div class="chips scroll" id="inctrchips">'+incTrChips()+'</div></div><div style="height:84px"></div>';
  h+='<div class="savebar"><div class="in"><button class="btn" data-act="go" data-h="income">Cancel</button><button class="btn pri" data-act="incsave">'+(f.id?'Save changes':'Save income')+'</button></div></div>';
  return h;}
function incTrChips(){var cur=incForm&&incForm.tracker||'';
  var list=S.trackers.filter(function(t){return !t.archived||t.id===cur;});
  return [['','None']].concat(list.map(function(t){return [t.id,t.name];})).map(function(c){return '<button class="chip'+(cur===c[0]?' on':'')+'" data-act="itr" data-t="'+esc(c[0])+'">'+esc(c[1])+'</button>';}).join('');}
function incChips(){return INCATS.map(function(c){return '<button class="chip'+(incForm&&incForm.cat===c[0]?' on':'')+'" data-act="icat" data-c="'+c[0]+'">'+c[1]+'</button>';}).join('');}
function guessIncCat(s){s=String(s||'');return /salary|payroll|wages|stipend/i.test(s)?'salary':/refund|reversal|reversed|cashback/i.test(s)?'refund':'';}
function startIncome(it){incForm={id:null,amount:it.amount>0?cStr(it.amount):'',desc:cleanName(it.merchant).slice(0,80),date:localDate(it.time),cat:guessIncCat(it.text),tracker:defIncTr(),payRef:it.id};go('inc-new');}
function saveIncome(){var f=incForm;if(!f)return;var amt=toC(f.amount);if(!(amt>0)){toast('Enter an amount.');return;}
  var old=f.id?incById(f.id):null,rec={id:f.id||uid(),amount:amt,desc:String(f.desc||'').trim().slice(0,80),cat:f.cat||'',date:f.date||today(),ts:old?old.ts:Date.now()};
  if(f.tracker&&tracker(f.tracker))rec.tracker=f.tracker;
  if(old){rec.u=old.u;S.income[S.income.indexOf(old)]=rec;}else S.income.push(rec);
  if(f.payRef)payDone(f.payRef,'income');
  meMonth=rec.date.slice(0,7);incForm=null;commit();toast(old?'Income updated':'Income saved');go('income');}
function exportIncome(){loadXLSX().then(function(X){var rows=incRows(meMonth).slice().reverse(),M=function(c){return Math.round(c)/100;};
  var a=[['Date','From','Type','Tracker','Amount']];rows.forEach(function(x){a.push([new Date(x.date+'T12:00:00'),x.desc||'',INCAT[x.cat]||'Other',x.tracker&&tracker(x.tracker)?tracker(x.tracker).name:'',M(x.amount)]);});
  var n=a.length;a.push(['Total','','','',{t:'n',v:M(rows.reduce(function(s,x){return s+x.amount;},0)),f:'SUM(E2:E'+n+')'}]);
  var ws=X.utils.aoa_to_sheet(a,{cellDates:true});ws['!cols']=[{wch:12},{wch:28},{wch:14},{wch:18},{wch:13}];
  for(var k in ws){if(k[0]==='!')continue;var c=ws[k];if(c.t==='n')c.z='#,##0.00';if(c.t==='d')c.z='dd mmm yyyy';}
  var wb=X.utils.book_new();X.utils.book_append_sheet(wb,ws,'Income');
  return saveFile('Income - '+(incTr==='all'?'':incTrName(incTr)+' - ')+monthName(meMonth)+'.xlsx',new Blob([X.write(wb,{bookType:'xlsx',type:'array'})]));},function(){toast('Couldn’t load the Excel tool.');});}

/* native watcher status (Android) */
var WS=null,BIO=null,APPS=null,APPSEL=null,APPQ='',SCANNING=false;
var wsBusy=false;
function loadWS(){if(!NATIVE||wsBusy)return Promise.resolve();wsBusy=true;
  return Promise.all([nat('PayWatch','status').catch(function(){return null;}),nat('Vault','available').catch(function(){return null;})]).then(function(r){wsBusy=false;WS=r[0];BIO=r[1];if((view==='settings'||view==='review')&&!modal)softRender();});}
function onOff(on,txt){return '<span class="pill2 '+(on?'on':'')+'">'+esc(txt)+'</span>';}
function detectSettings(){
  var h='';
  if(!NATIVE){
    h+='<div class="card"><div class="note" style="margin-top:0">On iPhone, apps can’t read SMS or other apps’ notifications. A <b>Shortcuts automation</b> can copy each bank SMS and remind you; then open Finance and tap <b>Paste a bank SMS</b> in Inbox.</div>'+
      '<details class="rvmsg"><summary>Set up the iPhone automation</summary><ol class="steps">'+
      '<li>Open <b>Shortcuts</b> → <b>Automation</b> → <b>+</b> → <b>Message</b>.</li>'+
      '<li><b>Message Contains</b>: a word your bank uses, e.g. <b>debited</b> (one automation per word if needed). Choose <b>Run Immediately</b> → <b>Next</b>.</li>'+
      '<li><b>New Blank Automation</b> → add <b>Copy to Clipboard</b> (<b>Shortcut Input</b> → <b>Content</b>).</li>'+
      '<li>Add <b>Show Notification</b>: <b>Payment detected: open Finance and tap Paste</b>. Tap <b>Done</b>.</li></ol>'+
      '<div class="note">The message only goes to your clipboard and this app.</div></details></div>';
    return h+'<h2>Test a message</h2><div class="card">'+checkBox()+'</div>';}
  if(!WS){loadWS();return '<div class="card"><div class="note" style="margin-top:0">Checking…</div></div>';}
  h+='<h2>Sources</h2><div class="card">';
  h+='<div class="prow"><span class="grow"><span class="t">Bank SMS</span><span class="s">'+(WS.sms&&WS.smsOn?'New bank SMS are checked as they arrive':'Read payment SMS from your bank')+'</span></span>'+(WS.sms&&WS.smsOn?'<button class="btn sm" data-act="wsmsoff">Turn off</button>':'<button class="btn sm pri" data-act="wsms">Turn on</button>')+'</div>';
  h+='<div class="prow"><span class="grow"><span class="t">App notifications</span><span class="s">'+(WS.listener?(WS.apps.length?'Watching '+WS.apps.length+' app'+(WS.apps.length===1?'':'s'):'On, but no apps picked yet'):'Read alerts from apps you pick')+'</span></span>'+(WS.listener?onOff(true,'On'):'<button class="btn sm pri" data-act="wlistener">Turn on</button>')+'</div>';
  h+='<div class="btns"><button class="btn" data-act="wapps">Choose apps'+(WS.apps.length?' ('+WS.apps.length+')':'')+'</button></div>';
  if(WS.listener)h+='<div class="note">'+(WS.lastAt?'Last notification read: <b>'+esc(WS.lastApp)+'</b>, '+esc(agoT(WS.lastAt))+'.':'Nothing read from your watched apps yet. Make a small payment to test.')+'</div>';
  h+='</div><h2>Alerts and reliability</h2><div class="card">';
  h+='<div class="prow"><span class="grow"><span class="t">Alerts</span><span class="s">A notification for each transaction found</span></span>'+(WS.notify&&WS.notifyOn?onOff(true,'On'):'<button class="btn sm pri" data-act="wnotify">Allow</button>')+'</div>';
  var batOk=WS.battery||WS.batteryDone;
  h+='<div class="prow"><span class="grow"><span class="t">Keep running in background</span><span class="s">'+(WS.battery?'Android lets Finance run in the background':WS.batteryDone?'You’ve allowed background activity':'Some phones (Realme, OPPO, Xiaomi, Vivo) stop apps to save battery. Tap <b>Allow</b>; if your phone has its own <b>Allow background activity</b> switch and it’s on, tap <b>Already done</b>.')+'</span></span>'+(batOk?onOff(true,'OK'):'')+'</div>';
  if(!WS.battery)h+='<div class="btns" style="margin-top:4px">'+(WS.batteryDone?'<button class="btn sm" data-act="wbattery">Battery settings</button><button class="btn sm" data-act="wbatundo">Show warning again</button>':'<button class="btn sm pri" data-act="wbattery">Allow</button><button class="btn sm" data-act="wbatdone">Already done</button>')+'</div>';
  h+='</div><h2>Reminders</h2><div class="card">';
  h+='<div class="prow"><span class="grow"><span class="t">Remind me</span><span class="s">Alert again about transactions you haven’t added or ignored'+(WS.remindOn&&WS.remindWaiting?' · '+WS.remindWaiting+' waiting now':'')+'</span></span><button class="btn sm'+(WS.remindOn?'':' pri')+'" data-act="wopt" data-o="remindOn">'+(WS.remindOn?'On':'Off')+'</button></div>';
  if(WS.remindOn){
    h+=remRow('First reminder','After the payment alert','remindFirst');
    h+=remRow('Then every','Until you add or ignore it','remindEvery');
    h+=remRow('Stop after','Older ones stay in Inbox, without reminders','remindDays');
    h+='<div class="prow"><span class="grow"><span class="t">Quiet at night</span><span class="s">No reminders 10 PM – 8 AM; they come at 8 AM</span></span><button class="btn sm" data-act="wopt" data-o="quiet">'+(WS.quiet?'On':'Off')+'</button></div>';
    h+='<div class="note">'+esc(remSummary())+'</div>';}
  h+='<div class="btns"><button class="btn sm" data-act="wremtest">Send a test reminder</button></div>';
  h+='</div><h2>Options</h2><div class="card">';
  h+='<div class="prow"><span class="grow"><span class="t">Money received</span><span class="s">Suggest income and friends paying you back</span></span><button class="btn sm" data-act="wopt" data-o="credits">'+(WS.credits?'On':'Off')+'</button></div>';
  h+='<div class="prow"><span class="grow"><span class="t">Possible transactions</span><span class="s">Alert me when a message looks like money moved but the app couldn’t read all of it</span></span><button class="btn sm" data-act="wopt" data-o="maybe">'+(WS.maybe?'On':'Off')+'</button></div>';
  h+='<div class="prow"><span class="grow"><span class="t">Skip SMS from phone numbers</span><span class="s">Messages from people, not banks</span></span><button class="btn sm" data-act="wopt" data-o="skipPersonal">'+(WS.skipPersonal?'On':'Off')+'</button></div>';
  h+='<div class="sl" style="margin-top:14px">Find past transactions in your SMS</div><div class="btns" style="margin-top:0">'+[7,30,90].map(function(d){return '<button class="btn sm" data-act="wscan" data-d="'+d+'"'+(SCANNING?' disabled':'')+'>'+(d===7?'Last week':'Last '+d+' days')+'</button>';}).join('')+'</div>';
  h+='</div><h2>Troubleshooting</h2><div class="card">'+detectLog()+
    '<details class="rvmsg"><summary>Can’t turn something on?</summary><div class="note">On Android 13 and newer, apps installed outside the Play Store need one extra step: <b>App info</b> → <b>⋮</b> (top right) → <b>Allow restricted settings</b>, then try again.</div><div class="btns"><button class="btn sm" data-act="wappinfo">Open App info</button></div>'+
    '<div class="note">Android lets an app see notifications as they arrive or while they’re still in the shade; ones you’d already cleared can’t be read. Past SMS can: use <b>Find past transactions</b>.</div></details>'+
    '<div class="hr-line"></div>'+checkBox()+'</div>';
  return h;}
/* reminder choices: tap a setting to go to its next value (must match WatchPrefs.java) */
var REM={remindFirst:[[30,'30 min'],[60,'1 hour'],[120,'2 hours'],[240,'4 hours']],remindEvery:[[3,'3 hours'],[6,'6 hours'],[12,'12 hours'],[24,'day']],remindDays:[[1,'1 day'],[3,'3 days'],[7,'7 days']]};
function remLabel(k,v){var o=REM[k].filter(function(x){return x[0]===v;})[0];return o?o[1]:String(v);}
function remRow(t,sub,k){return '<div class="prow"><span class="grow"><span class="t">'+esc(t)+'</span><span class="s">'+esc(sub)+'</span></span><button class="btn sm" data-act="wremcyc" data-o="'+k+'">'+esc(remLabel(k,WS[k]))+'</button></div>';}
function remSummary(){return 'A payment you haven’t answered is alerted again after '+remLabel('remindFirst',WS.remindFirst)+', then every '+remLabel('remindEvery',WS.remindEvery)+', for up to '+remLabel('remindDays',WS.remindDays)+(WS.quiet?', never at night.':'.');}
function detectLog(){var lg=(WS&&WS.log||[]).slice().reverse();
  return '<details class="rvmsg" style="margin-top:0"><summary>Detection log'+(lg.length?' · '+lg.length:'')+'</summary><div class="note">What happened with each message from your watched apps and bank SMS. No amounts or message text.</div>'+
    (lg.length?'<div class="list">'+lg.map(function(e){return '<div class="row" style="cursor:default"><span class="grow"><span class="t">'+esc(e.from||'')+'</span><span class="s">'+esc(e.what||'')+'</span></span><span class="s" style="white-space:nowrap">'+esc(agoT(Number(e.t)||0))+'</span></div>';}).join('')+'</div><div class="btns"><button class="btn sm" data-act="wlogclear">Clear log</button></div>'
      :'<div class="empty">Nothing yet.</div>')+'</details>';}
function checkBox(){return '<div class="sl">Test a message</div><textarea id="chkin" rows="3" placeholder="Paste a bank SMS or notification to see what the app reads from it"></textarea><div class="btns"><button class="btn sm" data-act="chk">Test</button></div><div id="chkout" class="msg"></div>';}
function appsModal(){
  var q=APPQ.trim().toLowerCase(),sugg=/bank|pay|wallet|cash|card|upi|money|finance|jazz|easypaisa|hbl|meezan|ubl|mcb|alfalah|askari|faysal|habib|allied|sada|naya|konnect|zindigi|gpay|phonepe|paytm|bhim/i;
  var list=(APPS||[]).filter(function(a){return !q||a.name.toLowerCase().indexOf(q)>=0;});
  var top=list.filter(function(a){return sugg.test(a.name)||sugg.test(a.pkg);}),rest=list.filter(function(a){return top.indexOf(a)<0;});
  function row(a){var on=APPSEL[a.pkg];return '<button class="row" data-act="wappt" data-pkg="'+esc(a.pkg)+'"><span class="grow"><span class="t">'+esc(a.name)+'</span><span class="s">'+esc(a.pkg)+'</span></span><span class="chk'+(on?' on':'')+'">'+(on?IC.check:'')+'</span></button>';}
  return (top.length?'<div class="sl" style="margin-top:10px">Banks and wallets</div><div class="list">'+top.map(row).join('')+'</div>':'')+
    (rest.length?'<div class="sl" style="margin-top:12px">All apps</div><div class="list">'+rest.map(row).join('')+'</div>':'')+(list.length?'':'<div class="empty">No app matches.</div>');}
function openApps(){nat('PayWatch','listApps').then(function(r){APPS=(r&&r.apps)||[];APPSEL={};(WS&&WS.apps||[]).forEach(function(p){APPSEL[p]=true;});APPQ='';
  modal={title:'Apps to watch',body:'<div class="note" style="margin-top:0">Pick your bank and wallet apps. Only their notifications are read, and only on this phone.</div><input id="appq" placeholder="Search apps" autocomplete="off"><div id="applist" class="applist">'+appsModal()+'</div>',ok:'Save',fn:function(){
    var sel=Object.keys(APPSEL).filter(function(k){return APPSEL[k];});
    nat('PayWatch','setOptions',{apps:sel}).then(function(s){WS=s;toast(sel.length?'Watching '+sel.length+' app'+(sel.length===1?'':'s'):'Not watching any apps');if(sel.length&&!s.listener)toast('Now turn on App notifications');render();});}};render();},function(){toast('Couldn’t list your apps.');});}

/* =====================================================================================
   Encrypted files: sync between your devices, and backups
   ===================================================================================== */
function stampName(kind){var t=new Date(),pad=function(n){return String(n).padStart(2,'0');};return 'Finance '+kind+' '+today()+' '+pad(t.getHours())+pad(t.getMinutes())+'.json';}
function pwModal(title,note,confirmIt,remember,fn){
  modal={title:title,body:'<div class="note" style="margin-top:0">'+note+'</div><input id="pw1" type="password" autocomplete="new-password" placeholder="Password">'+(confirmIt?'<input id="pw2" type="password" autocomplete="new-password" placeholder="Same password again" style="margin-top:8px">':'')+
    (remember?'<label class="cb"><input type="checkbox" id="pwrem"'+(PAY.syncPass?' checked':'')+'> Remember on this phone (kept encrypted)</label>':'')+'<div id="pwmsg" class="msg neg"></div>',ok:'Continue',fn:function(){
      var a=(document.getElementById('pw1')||{}).value||'',b=confirmIt?((document.getElementById('pw2')||{}).value||''):a,rem=!!(document.getElementById('pwrem')||{}).checked;
      if(a.length<8||a!==b){pwModal(title,note,confirmIt,remember,fn);setTimeout(function(){var m=document.getElementById('pwmsg');if(m)m.textContent=a.length<8?'Use at least 8 characters.':'They don’t match.';},0);return;}
      fn(a,rem);}};render();}
function shareOrSave(name,text,how){
  if(NATIVE){allowAway();var b=b64(TE.encode(text));return nat('Files',how==='save'?'save':'share',{name:name,mime:'application/json',b64:b}).then(function(){if(how==='save')toast('Saved');return true;},function(e){if(e&&e.code==='CANCELLED')return false;toast((e&&e.message)||'Couldn’t save the file.');return false;});}
  allowAway();return saveFile(name,new Blob([text],{type:'application/json'}),'application/json');}
function syncData(){return{fmSync:1,at:Date.now(),data:S};}
function sendSync(how){
  function go2(pass){toast('Encrypting…');encFile('sync',syncData(),pass).then(function(txt){return shareOrSave(stampName('sync'),txt,how);});}
  if(PAY.syncPass){go2(PAY.syncPass);return;}
  pwModal('Sync password','Your other device needs this password to open the file. Use the same one on every device.',true,true,function(p,rem){PAY.syncPass=rem?p:'';persist();go2(p);});}
function saveBackupFile(how){pwModal('Backup password','The backup file is encrypted with this password. Without it nobody, including you, can open the file, so keep it somewhere safe.',true,false,function(p){
  toast('Encrypting…');encFile('backup',S,p).then(function(txt){return shareOrSave(stampName('backup'),txt,how);}).then(function(ok){if(ok!==false){PAY.lastBackup=Date.now();persist();render();}});});}
/* mode: 'sync' merges into what's here, 'backup' replaces it */
function importText(txt,mode){var o=null;try{o=JSON.parse(String(txt).trim());}catch(e){}
  if(!o||typeof o!=='object'){toast('That isn’t a Finance file.');return;}
  function use(d){var data=d&&d.fmSync?d.data:d;
    if(mode==='sync')mergeReport(mergeIn(data));else{var st=sanitizeState(data);if(!st){toast('That isn’t a Finance backup.');return;}askRestore(st);}}
  if(o.fmEnc){
    var tryPass=function(p,rem){toast('Decrypting…');decFile(o,p).then(function(d){if(mode==='sync'&&rem!==undefined){PAY.syncPass=rem?p:'';persist();}use(d);},function(){toast('Wrong password, or the file is damaged.');});};
    if(mode==='sync'&&PAY.syncPass&&o.kind==='sync'){decFile(o,PAY.syncPass).then(use,function(){pwModal('Password for this file','This file uses a different password from the one saved here.',false,true,tryPass);});return;}
    pwModal('Password for this file','Type the password the file was made with.',false,mode==='sync',tryPass);return;}
  ask('Open an unencrypted file?','This file isn’t encrypted. It probably comes from the original Finance Manager web app. '+(mode==='sync'?'Its data will be merged into this app.':'It will replace all data here.')+' Delete it from wherever you kept it afterwards.','Open',function(){use(o);});}
function readFileInput(input,mode){var f=input.files&&input.files[0];if(!f)return;if(f.size>20*1024*1024){toast('That file is too big.');return;}
  var r=new FileReader();r.onload=function(){input.value='';importText(r.result,mode);};r.onerror=function(){toast('Couldn’t read that file.');};r.readAsText(f);}

/* merging a sync file: last change wins, per record (same rules as the original app) */
function applyRemote(k,data,u,x){
  var kind=k.charAt(0),id=k.slice(2),m=recMap(),loc=m[k];
  var lu=loc?getU(k,loc):(S.dead[k]||0);
  if(u<=lu)return '';
  var arr=kind==='f'?S.friends:kind==='t'?S.trackers:kind==='x'?S.txns:kind==='i'?S.income:null;
  if(kind==='c'){if(x)return '';S.currency=data.currency==null?'Rs':data.currency;S.cfgU=u;return 'updated';}
  if(!arr)return '';
  var i=-1;for(var n=0;n<arr.length;n++)if(arr[n].id===id){i=n;break;}
  if(x){S.dead[k]=u;if(i>=0){arr.splice(i,1);return 'deleted';}return '';}
  data.id=id;data.u=u;delete S.dead[k];
  if(i>=0){arr[i]=data;return 'updated';}arr.push(data);return 'added';}
function mergeIn(raw0){
  var d=sanitizeState(raw0);if(!d)return null;
  d=migrate(d);
  var c={added:0,updated:0,deleted:0},tally=function(r){if(r)c[r]++;};
  var inc={};
  d.friends.forEach(function(f){inc['f_'+f.id]=f;});d.trackers.forEach(function(t){inc['t_'+t.id]=t;});d.txns.forEach(function(x){inc['x_'+x.id]=x;});d.income.forEach(function(x){inc['i_'+x.id]=x;});
  Object.keys(inc).sort(function(p,q){return (p[0]==='x')-(q[0]==='x');}).forEach(function(k){var r=inc[k];tally(applyRemote(k,JSON.parse(bare(r)),r.u||1,false));});
  if(d.cfgU)applyRemote('c_cfg',{currency:d.currency},d.cfgU,false);
  for(var k in d.dead)tally(applyRemote(k,null,d.dead[k],true));
  bump();
  S.txns.forEach(function(t){if(!tracker(t.tracker)){S.trackers.push({id:t.tracker,name:'Recovered',ts:Date.now(),archived:false});c.added++;}});
  snap();lsSet();return c;}
function mergeReport(c){
  if(!c){toast('That isn’t a Finance Manager sync file.');return;}
  var n=c.added+c.updated+c.deleted;
  toast(n?'Synced: '+[c.added?c.added+' new':'',c.updated?c.updated+' updated':'',c.deleted?c.deleted+' deleted':''].filter(Boolean).join(', '):'Already up to date, nothing new');
  enter();render();}

/* =====================================================================================
   Settings: a short overview, each area on its own page
   ===================================================================================== */
var LOCKS=[[0,'Right away'],[60,'1 min'],[300,'5 min'],[900,'15 min']];
function lockLabel(v){var o=LOCKS.filter(function(x){return x[0]===v;})[0];return o?o[1].toLowerCase():'1 min';}
function setRow(sub,title,summary,warn){return '<button class="row" data-act="go" data-h="set-'+sub+'"><span class="grow"><span class="t">'+title+'</span><span class="s'+(warn?' neg':'')+'">'+summary+'</span></span><span class="chev">'+IC.chev+'</span></button>';}
function subHead(title){return '<button class="back" data-act="go" data-h="settings">‹ Settings</button><div class="title"><h3>'+title+'</h3></div>';}
function vSettings(){
  var sub=P.sub,pr=prefs();
  if(sub==='security')return subHead('Security')+secSettings(pr);
  if(sub==='detect')return subHead('Transaction detection')+detectSettings();
  if(sub==='data')return subHead('Sync and backup')+dataSettings();
  if(sub==='general')return subHead('General')+generalSettings();
  if(sub==='about')return subHead('About and privacy')+aboutPage();
  if(NATIVE&&!WS)loadWS();
  var det=!NATIVE?'Paste bank SMS (iPhone)':!WS?'…':[(WS.sms&&WS.smsOn)?'Bank SMS':'',WS.listener&&WS.apps.length?WS.apps.length+' app'+(WS.apps.length===1?'':'s'):''].filter(Boolean).join(' · ')||'Off';
  var bk=autoSummary()||(PAY.lastBackup?'Last backup '+agoT(PAY.lastBackup):'No backup yet');
  var h='<div class="title"><h3>Settings</h3></div><div class="list">'+
    setRow('security','Security',(V.bio&&NATIVE?'Fingerprint · ':'')+(V.kind==='pin'?'PIN':'Passphrase')+' · '+(pr.lockAfter===0?'locks right away':'locks after '+lockLabel(pr.lockAfter)))+
    setRow('detect','Transaction detection',esc(det),NATIVE&&WS&&det==='Off')+
    setRow('data','Sync and backup',esc(bk),backupDue()||autoProblem())+
    setRow('general','General','Currency '+esc(S.currency||'none')+' · '+({auto:'automatic theme',light:'light theme',dark:'dark theme'}[theme]||'automatic theme'))+
    setRow('about','About and privacy','What is stored and how it’s protected')+'</div>';
  h+='<div class="btns" style="margin-top:28px"><button class="btn danger full" data-act="erase">Erase all data</button></div>';
  h+='<div class="note" style="text-align:center">Finance '+(NATIVE?'for Android':DESK?'for Windows':'web app')+' · version '+(APP_VERSION||1)+'</div>';
  return h;}
function secSettings(pr){var la=pr.lockAfter,h='<div class="card">';
  if(NATIVE){if(!BIO){loadWS();h+='<div class="note" style="margin-top:0">Checking…</div>';}
    else if(BIO.available||V.bio)h+='<div class="prow" style="border-top:0"><span class="grow"><span class="t">Fingerprint unlock</span><span class="s">'+(V.bio?'On':'Unlock with your fingerprint; your PIN always works too')+'</span></span>'+(V.bio?'<button class="btn sm" data-act="biooff">Turn off</button>':'<button class="btn sm pri" data-act="bioon">Turn on</button>')+'</div>';}
  h+='<div class="prow"><span class="grow"><span class="t">'+(V.kind==='pin'?'PIN':'Passphrase')+'</span><span class="s">Needed to open the app and to decrypt your data</span></span><button class="btn sm" data-act="chpin">Change</button></div>';
  h+='<div class="sl" style="margin-top:14px">Lock after the app has been in the background</div><div class="seg">'+LOCKS.map(function(o){return '<button class="'+(la===o[0]?'on':'')+'" data-act="lockafter" data-v="'+o[0]+'">'+o[1]+'</button>';}).join('')+'</div>';
  h+='<div class="btns"><button class="btn" data-act="locknow">Lock now</button></div></div>';
  h+='<div class="note">After 5 wrong tries the app makes you wait, twice as long after each further wrong try. '+(NATIVE?'Screenshots and screen recording of the app are blocked, and the recent-apps preview is hidden.':'')+'</div>';
  return h;}
function dataSettings(){
  var h=(CL?autoSection():'')+'<h2>'+(CL?'Or send a sync file by hand':'Sync with your other devices')+'</h2><div class="card"><div class="note" style="margin-top:0">Send an encrypted sync file to yourself (WhatsApp, email, Drive) and open it in Finance on your other phone or PC. It merges: new things on either side are kept and the later edit wins.</div>'+
    '<div class="btns">'+(NATIVE?'<button class="btn pri" data-act="syncsend" data-how="share">Share sync file</button><button class="btn" data-act="syncsend" data-how="save">Save to phone</button>':'<button class="btn pri" data-act="syncsend">Send sync file</button>')+'</div>'+
    '<div class="btns"><label class="btn" style="position:relative;overflow:hidden">Open sync file<input type="file" id="syncfile" accept=".json,application/json,text/plain,*/*" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label></div>'+
    (PAY.syncPass?'<div class="note">Sync password saved on this phone · <button class="linkbtn" data-act="forgetpw">Forget it</button></div>':'')+'</div>';
  h+='<h2>'+(CL?'Or save a backup file by hand':'Backup')+'</h2><div class="card"><div class="prow" style="border-top:0"><span class="grow"><span class="t">Last backup file</span><span class="s'+(backupDue()?' neg':'')+'">'+(PAY.lastBackup?esc(agoT(PAY.lastBackup)):'Never')+'</span></span></div>'+
    '<div class="note">The app also keeps its last 5 saves on this phone. If the phone is lost or the app is deleted, a backup file is the only way back. Restoring replaces everything here.</div>'+
    '<div class="btns">'+(NATIVE?'<button class="btn pri" data-act="backupfile" data-how="save">Save backup file</button><button class="btn" data-act="backupfile" data-how="share">Share</button>':'<button class="btn pri" data-act="backupfile">Save backup file</button>')+'</div>'+
    '<div class="btns"><label class="btn" style="position:relative;overflow:hidden">Restore from a backup file<input type="file" id="restorefile" accept=".json,application/json,text/plain,*/*" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label></div>'+
    '<div class="note">Also opens backups and sync files from the original Finance Manager web app.</div></div>';
  return h;}
function generalSettings(){
  return '<h2>Appearance on this device</h2><div class="card"><div class="seg">'+[['auto','Automatic'],['light','Light'],['dark','Dark']].map(function(t){return '<button class="'+(theme===t[0]?'on':'')+'" data-act="themeset" data-t="'+t[0]+'">'+t[1]+'</button>';}).join('')+'</div><div class="note">Automatic follows your phone’s dark mode.</div></div>'+
    '<h2>Currency</h2><div class="card"><label class="f" style="margin-top:0">Shown before amounts</label><input data-f="cur" value="'+esc(S.currency)+'" maxlength="5"></div>';}
function aboutPage(){
  var n=S.txns.length,i=S.income.length;
  return '<div class="card about"><p><b>Where your data is.</b> On this '+(NATIVE?'phone':DESK?'computer':'device, in this browser')+'. '+(PAY.auto&&PAY.auto.fileOn?'A readable copy is also kept in your Excel file ('+esc(PAY.auto.name||'Finance.xlsx')+(PAY.auto.where?', '+esc(PAY.auto.where):'')+'). That file is not encrypted. ':'There is no account and no server, and the app sends your data nowhere. ')+'</p>'+(CL?'<p><b>Excel file.</b> The app only gets access to the one file you pick, nothing else in your Drive or storage. It has no Google login of its own: the Google Drive app (or Google Drive for desktop) uploads the file.</p>':'')+''+
    '<p><b>How it’s protected.</b> Everything is encrypted with AES-256. The key is locked by your '+(V.kind==='pin'?'PIN':'passphrase')+(NATIVE?' and, if you turn it on, by your fingerprint through the phone’s secure hardware':'')+'. Each save is checked when it’s read back, and a damaged or altered save is refused.</p>'+
    (NATIVE?'<p><b>Detected transactions.</b> Until you open the app they wait in an encrypted queue on the phone. Messages are only read from the apps you choose and from bank SMS. Message text is deleted once you’ve added or ignored a transaction; the 7-day Inbox history keeps only app, name, amount and what you did.</p>'+
      '<p><b>Permissions.</b> SMS (to read bank messages), notification access (only apps you pick), notifications (to alert you), fingerprint, and background running. Android backup of this app is off; use an encrypted backup file instead.</p>':'')+
    '<p><b>If you forget your '+(V.kind==='pin'?'PIN':'passphrase')+'</b>, tap <b>Forgot PIN?</b> on the lock screen and pick your Excel file: the app restores from it and you choose a new one. Without the Excel file (or a backup file and its password) the data can’t be recovered.</p></div>'+
    '<div class="note">'+S.trackers.length+' trackers · '+S.friends.length+' friends · '+n+' transaction'+(n===1?'':'s')+' · '+i+' income record'+(i===1?'':'s')+'</div>';}

function payAct(a,el,id){var it;
  switch(a){
  case 'rvadd':it=itemById(id);if(it&&applyTyped(it,false))pickTracker(it);return true;
  case 'rvto':it=itemById(id);modal=null;if(it)startFromItem(it,el.dataset.t);return true;
  case 'rvnewt':it=itemById(id);prompt2('New tracker','','Create',function(v){var t={id:uid(),name:v,ts:Date.now(),archived:false};S.trackers.push(t);commit();modal=null;if(it)startFromItem(it,t.id);},'e.g. Everyday spending');return true;
  case 'rvinc':it=itemById(id);if(it&&applyTyped(it,false))startIncome(it);return true;
  case 'rvsug':RVA[id]=el.dataset.v;var ri=document.getElementById('rva-'+id);if(ri)ri.value=el.dataset.v;return true;
  case 'rvpaid':it=itemById(id);if(it&&applyTyped(it,true))pickFriendPaid(it);return true;
  case 'rvfriend':it=itemById(id);if(it)friendPaid(it,el.dataset.f);return true;
  case 'rvdrop':payDone(id,'ignored');persist();toast('Ignored');render();return true;
  case 'rvclear':ask('Ignore all '+PAY.queue.length+'?','They move to Last 7 days as ignored. Nothing else changes.','Ignore all',function(){PAY.queue.slice().forEach(function(q){payDone(q.id,'ignored');});persist();});return true;
  case 'nagoff':PAY.nagAt=Date.now();persist();render();return true;
  case 'itr':if(incForm){incForm.tracker=el.dataset.t||'';var itc=document.getElementById('inctrchips');if(itc)itc.innerHTML=incTrChips();}return true;
  case 'inctr':incTr=el.dataset.t;if(el.dataset.go)go('income');else render();return true;
  case 'icat':if(incForm){incForm.cat=incForm.cat===el.dataset.c?'':el.dataset.c;var ic=document.getElementById('incchips');if(ic)ic.innerHTML=incChips();}return true;
  case 'incsave':saveIncome();return true;
  case 'incdel':var x=incForm&&incById(incForm.id);if(x)ask('Delete this income?','This can’t be undone.','Delete',function(){S.income=S.income.filter(function(y){return y!==x;});incForm=null;commit();go('income');},true);return true;
  case 'incexport':exportIncome();return true;
  case 'pastesms':pasteSms();return true;
  case 'chk':var tx=(document.getElementById('chkin')||{}).value||'',r=parsePayment(tx),o=document.getElementById('chkout');
    if(!o)return true;
    if(!payWanted(r)){o.className='msg neg';o.textContent=r.otp?'Looks like a one-time code: ignored.':r.promo&&r.txn?'Looks like an offer or ad: ignored.':r.amount<0?'No amount, and it doesn’t read like a payment.':'Doesn’t read like a payment.';return true;}
    o.className='msg';o.innerHTML='<b>'+(r.amount>0?esc((r.currency?r.currency.toUpperCase().replace('RS','Rs')+' ':'')+num(r.amount)):'Amount not shown')+'</b> · '+(r.dir==='debit'?'money out':r.dir==='credit'?'money in':'in or out unclear')+(r.merchant?' · '+esc(cleanName(r.merchant)):'')+
      ' · <button class="linkbtn" data-act="chkadd">Add to Inbox</button>';return true;
  case 'chkadd':var t2=(document.getElementById('chkin')||{}).value||'';if(addFromText(t2,'Tested message'))go('review');return true;
  case 'wnotify':nat('PayWatch','requestNotify').then(function(s){WS=s;render();});return true;
  case 'wsms':nat('PayWatch','requestSms').then(function(s){WS=s;if(!s.sms)toast('SMS permission is off. See “Can’t turn something on?” below.');render();},function(){toast('Couldn’t ask for SMS permission.');});return true;
  case 'wsmsoff':nat('PayWatch','setOptions',{smsOn:false}).then(function(s){WS=s;render();});return true;
  case 'wlistener':allowAway();nat('PayWatch','openListenerSettings');toast('Find Finance in the list and switch it on');return true;
  case 'wappinfo':allowAway();nat('PayWatch','openAppInfo');return true;
  case 'wbattery':allowAway();nat('PayWatch','openBattery');return true;
  case 'wbatdone':nat('PayWatch','batteryDone',{done:true}).then(function(s){WS=s;render();});return true;
  case 'wbatundo':nat('PayWatch','batteryDone',{done:false}).then(function(s){WS=s;render();});return true;
  case 'wlogclear':nat('PayWatch','clearLog').then(function(s){WS=s;render();});return true;
  case 'skout':skippedToQueue(id,'debit');toast('Moved to Waiting for you');render();return true;
  case 'skin':skippedToQueue(id,'credit');toast('Moved to Waiting for you');render();return true;
  case 'skdrop':it=skippedById(id);PAY.skipped=PAY.skipped.filter(function(q){return q.id!==id;});if(it)histAdd(it,'ignored');persist();render();return true;
  case 'skclear':PAY.skipped=[];persist();render();return true;
  case 'wapps':openApps();return true;
  case 'wappt':var pk=el.dataset.pkg;APPSEL[pk]=!APPSEL[pk];var al=document.getElementById('applist');if(al){var y=al.scrollTop;al.innerHTML=appsModal();al.scrollTop=y;}return true;
  case 'wremcyc':var k=el.dataset.o,ch=REM[k],ix=ch.map(function(x){return x[0];}).indexOf(WS[k]),o2={};o2[k]=ch[(ix+1)%ch.length][0];nat('PayWatch','setOptions',o2).then(function(s){WS=s;render();});return true;
  case 'wremtest':nat('PayWatch','testReminder').then(function(r){toast(r&&r.shown?'Test reminder sent. Check your notifications.':'Couldn’t show it: allow notifications for Finance first.');},function(){toast('Couldn’t send a test reminder.');});return true;
  case 'wopt':var on={};on[el.dataset.o]=!WS[el.dataset.o];nat('PayWatch','setOptions',on).then(function(s){WS=s;render();});return true;
  case 'wscan':SCANNING=true;render();nat('PayWatch','scanSms',{days:Number(el.dataset.d)}).then(function(r){SCANNING=false;var n=addItems(r.items),all=(r.items||[]).length;if(n)persist();
      toast(all?'Found '+all+' transaction'+(all===1?'':'s')+(n<all?', '+n+' new':'')+'.':'Nothing found in that period.');if(n)go('review');else render();},
    function(e){SCANNING=false;toast(e&&e.code==='NO_PERMISSION'?'Turn on Bank SMS first.':'Couldn’t read your SMS.');render();});return true;
  case 'bioon':enableBio().then(function(){toast('Fingerprint unlock is on');render();},function(e){if(!(e&&e.code==='CANCELLED'))toast((e&&e.message)||'Couldn’t turn it on.');});return true;
  case 'biooff':disableBio().then(function(){toast('Fingerprint unlock is off');render();});return true;
  case 'lockafter':setPref('lockAfter',Number(el.dataset.v));render();return true;
  case 'locknow':lockNow();return true;
  case 'chpin':modal={title:'Change PIN or passphrase',body:'<input id="np1" type="password" autocomplete="new-password" placeholder="New PIN (6+ digits) or passphrase"><input id="np2" type="password" autocomplete="new-password" placeholder="Same again" style="margin-top:8px">',ok:'Change',fn:function(){
      var a1=(document.getElementById('np1')||{}).value||'',a2=(document.getElementById('np2')||{}).value||'',pr=pinProblem(a1);
      if(pr||a1!==a2){toast(pr||'They don’t match.');return;}
      toast('Encrypting…');changePin(a1).then(function(){toast('Changed. Use the new one next time.');render();},function(){toast('Couldn’t change it.');});}};render();return true;
  case 'syncsend':sendSync(el.dataset.how||'share');return true;
  case 'forgetpw':PAY.syncPass='';persist();render();return true;
  }
  return cloudAct(a,el);}
function addFromText(text,originName){var r=parsePayment(text);
  if(!payWanted(r)){toast(r.otp?'That’s a one-time code, not a payment.':r.promo?'That looks like an offer or ad.':'That doesn’t read like a payment.');return false;}
  var n=addItems([{id:'p'+Date.now().toString(36),src:'paste',origin:'paste',originName:originName,title:'',text:String(text).slice(0,2000),time:Date.now(),amount:r.amount,currency:r.currency,dir:r.dir,merchant:r.merchant}]);
  if(!n){toast('Already in your Inbox.');return true;}persist();return true;}
function pasteSms(){
  if(!navigator.clipboard||!navigator.clipboard.readText){pasteManual();return;}
  navigator.clipboard.readText().then(function(t){if(!t||!t.trim()){toast('The clipboard is empty.');return;}if(addFromText(t,'Bank SMS'))go('review');},pasteManual);}
function pasteManual(){modal={title:'Paste the bank SMS',body:'<textarea id="m-sms" rows="5" placeholder="Long-press here and tap Paste"></textarea>',ok:'Add',fn:function(){var t=(document.getElementById('m-sms')||{}).value||'';if(t.trim()&&addFromText(t,'Bank SMS'))go('review');}};render();}

/* erasing everything needs the word ERASE typed, so it can't happen by a mistaken tap */
function eraseAll(){modal={title:'Erase all data?',danger:true,body:'<div class="s">All trackers, friends, transactions, income and settings are deleted from this device, along with your PIN. This can’t be undone. Type <b>ERASE</b> to confirm.</div><input id="m-erase" autocomplete="off" autocapitalize="characters" style="margin-top:10px">',ok:'Erase',fn:function(){
  if(((document.getElementById('m-erase')||{}).value||'').trim().toUpperCase()!=='ERASE'){toast('Type ERASE to confirm.');return;}
  wipeAll().then(function(){location.reload();});}};render();}

/* native events: a payment notification was tapped (handled after unlock if the app was locked) */
if(NATIVE){
  try{window.Capacitor.addListener('PayWatch','pendingTap',function(){openTapped();});}catch(e){}
  openTapped();
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&!LOCKING){openTapped();WS=null;if(view==='settings'||view==='review')loadWS();}});
}
root.addEventListener('input',function(e){var t=e.target;
  if(t.dataset&&t.dataset.rva){RVA[t.dataset.rva]=t.value;return;}
  if(t.id==='appq'){APPQ=t.value;var al=document.getElementById('applist');if(al)al.innerHTML=appsModal();}
  if(t.dataset&&t.dataset.i&&incForm){incForm[t.dataset.i]=t.value;if(t.dataset.i==='amount')fitAmt();}});
onSaveError=function(e){toast(/quota|full/i.test(String(e&&(e.name+e.message)))?'Phone storage is full, couldn’t save.':'Couldn’t save your last change. Try again.');};
pruneHist();syncWaiting();
if(B0.notice)setTimeout(function(){modal={title:'Restored from backup',body:'<div class="s">'+esc(B0.notice)+'</div>'};render();},200);

/* =====================================================================================
   The Excel file: one .xlsx you choose (normally in Google Drive). After every change the
   app reads it, merges in anything your other device added, and writes it back. Its sheets
   are for you to read; a hidden "_sync" sheet holds the exact records the app syncs from.
   Edits you make in Excel are not read back (the hidden sheet is the source).
   ===================================================================================== */
var CL=CLX,DESK=!NATIVE&&!!CL;
var CI=null,ciBusy=false,XSYNC=false,xAgain=false,xT=0,xRetry=0,lastXTry=0,MERGED=0;
function A(){return PAY.auto;}
function errMsg(e,d){return String((e&&e.message)||d).slice(0,140);}
function loadCI(){if(!CL||ciBusy)return Promise.resolve();ciBusy=true;
  return CL('info').then(function(r){CI=r||{};},function(){CI={};}).then(function(){ciBusy=false;cloudRender();});}
function cloudRender(){if(view==='settings'&&(P.sub==='data'||!P.sub)&&!modal)render();}

/* a fingerprint of the data: every record's id and last-change time, plus deletions */
function fpOf(st){var parts=[];function add(arr,p){(arr||[]).forEach(function(r){parts.push(p+r.id+':'+(r.u||0));});}
  add(st.friends,'f');add(st.trackers,'t');add(st.txns,'x');add(st.income,'i');parts.sort();
  var d=st.dead||{};Object.keys(d).sort().forEach(function(k){parts.push('d'+k+':'+d[k]);});parts.push('c'+(st.cfgU||0)+(st.currency||''));
  var s=parts.join('|'),h1=0x811c9dc5,h2=7;for(var i=0;i<s.length;i++){var c=s.charCodeAt(i);h1=Math.imul(h1^c,16777619)>>>0;h2=(Math.imul(h2,31)+c)>>>0;}
  return h1.toString(36)+h2.toString(36)+s.length.toString(36);}

/* ---------- building the workbook ---------- */
var XLFMT=3;  /* layout of the sheets; a file in an older layout is rewritten */
function incCatLabel(c){var o=INCATS.filter(function(x){return x[0]===c;})[0];return o?o[1]:'Other';}
function xlBuild(X){
  var M=function(c){return Math.round(c)/100;},D=function(s){return new Date(s+'T12:00:00');},cur=S.currency||'';
  /* when it was entered, as plain text in this device's time (Excel has no time zones) */
  var T=function(ms){if(!ms)return '';var d=new Date(ms),z=function(n){return String(n).padStart(2,'0');};return d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate())+' '+z(d.getHours())+':'+z(d.getMinutes());};
  var byDate=function(a,b){return a.date<b.date?1:a.date>b.date?-1:(b.ts||0)-(a.ts||0);};
  var oldest=function(a,b){return -byDate(a,b);};
  var exp=S.txns.filter(function(t){return t.type==='expense';}).sort(byDate),pays=S.txns.filter(function(t){return t.type==='payment';}).sort(byDate),inc=S.income.slice().sort(byDate);
  var tn=function(id){var t=tracker(id);return t?t.name:'';};
  var fr=S.friends.slice().sort(function(a,b){return a.name.localeCompare(b.name);});
  var settledOn=function(t,fid){var v=t.settled&&t.settled[fid];return !v?'':typeof v==='string'&&RDATE.test(v)?D(v):'Yes';};
  var splitName={equal:'Equally',amounts:'By amounts',shares:'By shares'};
  /* every expense, with each person's share in its own column */
  var inExp=fr.filter(function(f){return exp.some(function(t){return involves(t,f.id);});});
  var eh=['Date','Tracker','Description','Category','Amount','Paid by','Split','Your share'];
  inExp.forEach(function(f){eh.push(f.name+' share');});inExp.forEach(function(f){eh.push(f.name+' settled on');});eh.push('Added');
  var e=[eh];
  exp.forEach(function(t){var sh=shares(t),row=[D(t.date),tn(t.tracker),t.desc||'Expense',catName(t.cat),M(t.amount),nameOf(t.payer),Object.keys(t.split.parts).join()==='me'?'Just you':splitName[t.split.mode]||'',M(sh.me||0)];
    inExp.forEach(function(f){row.push(f.id in t.split.parts?M(sh[f.id]||0):'');});
    inExp.forEach(function(f){row.push(rawEffect(t,f.id)?settledOn(t,f.id):'');});
    row.push(T(t.ts));e.push(row);});
  var p=[['Date','Tracker','Friend','What','Amount','Note','Added']];
  pays.forEach(function(t){p.push([D(t.date),tn(t.tracker),nameOf(t.friend),t.dir==='in'?'Paid you back':'You paid them',M(t.amount),t.note||'',T(t.ts)]);});
  var ic=[['Date','From / description','Type','Amount','Added','Tracker']];
  inc.forEach(function(x){ic.push([D(x.date),x.desc||'Income',incCatLabel(x.cat),M(x.amount),T(x.ts),x.tracker&&tracker(x.tracker)?tracker(x.tracker).name:'']);});
  /* each friend, tracker by tracker: what they paid, their share, payments, and the balance (+ = they owe you) */
  var fh=[['Friend','Tracker','Paid for the group','Their share','Paid you back','You paid them','Balance','Status']],status=function(b){return b>0?'Owes you':b<0?'You owe':'Settled';};
  var fTot={};
  fr.forEach(function(f){var tot=0,any=false;
    S.trackers.forEach(function(tr){var tx=txIn(tr.id).filter(function(t){return involves(t,f.id);});if(!tx.length)return;any=true;
      var paid=0,share=0,pin=0,pout=0;
      tx.forEach(function(t){if(t.type==='payment'){if(t.dir==='in')pin+=t.amount;else pout+=t.amount;return;}
        if(t.payer===f.id)paid+=t.amount;share+=shares(t)[f.id]||0;
        if(t.settled&&t.settled[f.id]){var re=rawEffect(t,f.id);if(re>0)pin+=re;else pout-=re;}});
      var bal=balances(tr.id)[f.id]||0;tot+=bal;
      fh.push([f.name,tr.name+(tr.archived?' (archived)':''),M(paid),M(share),M(pin),M(pout),M(bal),status(bal)]);});
    fTot[f.id]=tot;
    fh.push([f.name,any?'All trackers':'(nothing yet)','','','','',M(tot),status(tot)]);fh.push([]);});
  /* this month, from the same calculations the app shows */
  var mon=today().slice(0,7),spent=myRows(mon).reduce(function(a,x){return a+x.mine;},0),got=incRows(mon).reduce(function(a,x){return a+x.amount;},0);
  var owed=0,owe=0;S.trackers.forEach(function(t){var x=totals(t.id);owed+=x.owed;owe+=x.owe;});
  var sm=[['Finance'],['Updated',new Date()],['Currency',cur],[],['This month',''],['Income',M(got)],['Spent (your share)',M(spent)],['Left over',M(got-spent)],[],['All trackers',''],['Owed to you',M(owed)],['You owe',M(owe)],[],['Friend','Balance','']];
  fr.forEach(function(f){var b=fTot[f.id]||0;sm.push([f.name,M(b),status(b)]);});
  sm.push([],['Totals',''],['Expenses',exp.length],['Income records',inc.length],['Payments back',pays.length],[],
    ['This file is written by the Finance app on your phone and computer. Changes you make here are not read back: make them in the app.']);
  var tr=[['Tracker','Expenses','Total spent','Owed to you','You owe','Archived','Created']];
  S.trackers.forEach(function(t){var x=exp.filter(function(y){return y.tracker===t.id;}),tt=totals(t.id);tr.push([t.name,x.length,M(x.reduce(function(a,y){return a+y.amount;},0)),M(tt.owed),M(tt.owe),t.archived?'Yes':'',T(t.ts)]);});
  var sy=[['fm-sync',XLFMT,'Finance app data. Don’t edit this sheet.']];
  S.friends.forEach(function(r){sy.push(['f_'+r.id,r.u||0,bare(r)]);});S.trackers.forEach(function(r){sy.push(['t_'+r.id,r.u||0,bare(r)]);});
  S.txns.forEach(function(r){sy.push(['x_'+r.id,r.u||0,bare(r)]);});S.income.forEach(function(r){sy.push(['i_'+r.id,r.u||0,bare(r)]);});
  Object.keys(S.dead||{}).forEach(function(k){sy.push(['dead:'+k,S.dead[k],'']);});sy.push(['cfg',S.cfgU||0,JSON.stringify({currency:S.currency})]);
  var wb=X.utils.book_new(),colL=function(i){var s='';i++;while(i){var m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26);}return s;};
  var money=function(ws,cols){for(var k in ws){if(k[0]==='!')continue;var c=ws[k],col=k.replace(/[0-9]/g,'');if(c.t==='n'&&cols.indexOf(col)>=0)c.z='#,##0.00';if(c.t==='d')c.z='dd mmm yyyy';}return ws;};
  var add=function(a,name,w,cols){var ws=X.utils.aoa_to_sheet(a,{cellDates:true});ws['!cols']=w.map(function(x){return{wch:x};});X.utils.book_append_sheet(wb,money(ws,cols||[]),name);};
  var eCols=['E','H'];for(var i=0;i<inExp.length;i++)eCols.push(colL(8+i));
  /* Day by day: what happened each day, then that day's totals and the running totals so far (opens first) */
  var people=fr.filter(function(f){return S.txns.some(function(t){return involves(t,f.id);});});
  var ev=[];
  exp.forEach(function(t){ev.push({d:t.date,ts:t.ts||0,k:'x',t:t});
    /* settling up on a later day is its own event that day */
    Object.keys(t.settled||{}).forEach(function(fid){var v=t.settled[fid];if(typeof v==='string'&&RDATE.test(v)&&v>t.date&&rawEffect(t,fid))ev.push({d:v,ts:(t.ts||0)+1,k:'s',t:t,f:fid});});});
  pays.forEach(function(t){ev.push({d:t.date,ts:t.ts||0,k:'p',t:t});});
  inc.forEach(function(x){ev.push({d:x.date,ts:x.ts||0,k:'i',x:x});});
  ev.sort(function(a,b){return a.d<b.d?-1:a.d>b.d?1:a.ts-b.ts;});
  var exEffect=function(t,fid){var v=t.settled&&t.settled[fid];if(v&&!(typeof v==='string'&&RDATE.test(v)&&v>t.date))return 0;return rawEffect(t,fid);};
  var dh=['Date','Tracker','What happened','Amount','Paid by','You spent','Income','Spent so far','Income so far','Owed to you','You owe'].concat(people.map(function(f){return f.name+' owes you';}));
  var dd=[dh],run={},spentRun=0,incRun=0,day=null,daySp=0,dayIn=0,first=null;
  people.forEach(function(f){run[f.id]=0;});
  var totals2=function(){var o=0,w=0;people.forEach(function(f){if(run[f.id]>0)o+=run[f.id];else w-=run[f.id];});return [M(o),M(w)];};
  var closeDay=function(){if(day==null)return;var tw=totals2();
    dd.push([D(day),'','Day total','','',M(daySp),M(dayIn),M(spentRun),M(incRun),tw[0],tw[1]].concat(people.map(function(f){return M(run[f.id]);})));dd.push([]);daySp=0;dayIn=0;};
  ev.forEach(function(e){
    if(e.d!==day){closeDay();day=e.d;if(!first)first=e.d;}
    var t=e.t,row;
    if(e.k==='x'){var mine=shares(t).me||0;spentRun+=mine;daySp+=mine;people.forEach(function(f){run[f.id]+=exEffect(t,f.id);});
      var who=Object.keys(t.split.parts).filter(function(k){return k!=='me';}).map(nameOf);
      row=[D(e.d),tn(t.tracker),(t.desc||'Expense')+(who.length?' (with '+who.join(', ')+')':''),M(t.amount),nameOf(t.payer),M(mine),''];}
    else if(e.k==='s'){var re=rawEffect(t,e.f);run[e.f]-=re;
      row=[D(e.d),tn(t.tracker),re>0?nameOf(e.f)+' settled their share of '+(t.desc||'an expense'):'You settled your share of '+(t.desc||'an expense')+' with '+nameOf(e.f),M(Math.abs(re)),re>0?nameOf(e.f):'You','',''];}
    else if(e.k==='p'){people.forEach(function(f){run[f.id]+=effect(t,f.id);});
      row=[D(e.d),tn(t.tracker),(t.dir==='in'?nameOf(t.friend)+' paid you back':'You paid '+nameOf(t.friend))+(t.note?' ('+t.note+')':''),M(t.amount),t.dir==='in'?nameOf(t.friend):'You','',''];}
    else{incRun+=e.x.amount;dayIn+=e.x.amount;row=[D(e.d),e.x.tracker&&tracker(e.x.tracker)?tracker(e.x.tracker).name:'',(e.x.desc||'Income')+' ('+incCatLabel(e.x.cat)+')',M(e.x.amount),'','',M(e.x.amount)];}
    dd.push(row);});
  closeDay();
  var tw=totals2(),till='Till '+dfmt(today());
  dd.push([till,'','Everything','','',M(spentRun),M(incRun),M(spentRun),M(incRun),tw[0],tw[1]].concat(people.map(function(f){return M(run[f.id]);})));
  dd.push([]);
  if(first)dd.push(['You spent '+num(spentRun)+' from '+dfmt(first)+' to '+dfmt(today())+(incRun?', and received '+num(incRun)+' in income':'')+'.']);
  people.forEach(function(f){var b=run[f.id];dd.push([b>0?f.name+' owes you '+num(b)+'.':b<0?'You owe '+f.name+' '+num(-b)+'.':f.name+' is settled up with you.']);});
  if(!ev.length)dd.push(['Nothing recorded yet.']);
  var dCols=['D','F','G','H','I','J','K'];for(var j=0;j<people.length;j++)dCols.push(colL(11+j));
  add(dd,'Day by day',[12,16,40,12,12,11,11,12,12,12,11].concat(people.map(function(){return 14;})),dCols);
  add(sm,'Summary',[24,16,12],['B']);
  add(e,'Expenses',[12,16,28,14,12,12,11,12].concat(inExp.map(function(){return 13;}),inExp.map(function(){return 15;}),[17]),eCols);
  add(ic,'Income',[12,28,12,12,17,18],['D']);add(p,'Paid back',[12,16,18,16,12,24,17],['E']);
  add(fh,'Friends',[20,20,16,13,14,14,12,10],['C','D','E','F','G']);add(tr,'Trackers',[22,10,14,14,12,10,17],['C','D','E']);
  /* one sheet per friend: everything with them, oldest first, and the running balance */
  var used={},sheetName=function(n){var b=String(n).replace(/[:\\\/?*\[\]]/g,' ').trim().slice(0,28)||'Friend',x=b,k=2;
    while(used[x.toLowerCase()]||['day by day','summary','expenses','income','paid back','friends','trackers','_sync'].indexOf(x.toLowerCase())>=0)x=b.slice(0,26)+' '+(k++);used[x.toLowerCase()]=1;return x;};
  fr.forEach(function(f){var run=0,rows=[['Date','Tracker','What','Total amount','Paid by','Their share','Effect on balance','Settled on','Balance after']];
    S.txns.filter(function(t){return involves(t,f.id);}).sort(oldest).forEach(function(t){var ef=effect(t,f.id);run+=ef;
      if(t.type==='payment')rows.push([D(t.date),tn(t.tracker),(t.dir==='in'?'Paid you back':'You paid them')+(t.note?': '+t.note:''),M(t.amount),t.dir==='in'?f.name:'You','',M(ef),'',M(run)]);
      else rows.push([D(t.date),tn(t.tracker),t.desc||'Expense',M(t.amount),nameOf(t.payer),f.id in t.split.parts?M(shares(t)[f.id]||0):'',M(ef),settledOn(t,f.id),M(run)]);});
    rows.push([],['Balance','','','','','','',status(run),M(run)],['(positive = '+f.name+' owes you, negative = you owe '+f.name+')']);
    add(rows,sheetName(f.name),[12,16,28,13,12,12,16,14,14],['D','F','G','I']);});
  var sws=X.utils.aoa_to_sheet(sy);sws['!cols']=[{wch:14},{wch:15},{wch:60}];X.utils.book_append_sheet(wb,sws,'_sync');
  wb.Workbook={Sheets:wb.SheetNames.map(function(n){return{Hidden:n==='_sync'?2:0};})};
  return new Uint8Array(X.write(wb,{bookType:'xlsx',type:'array',compression:true}));}

/* ---------- read, merge, write ---------- */
function xlTick(){var a=PAY&&PAY.auto;if(!CL||!a||!a.fileOn)return;clearTimeout(xT);xT=setTimeout(function(){xlSync(false);},1200);}
function autoTick(){xlTick();}
function xlSync(manual){var a=A();
  if(!CL||!a.fileOn)return Promise.resolve();
  if(XSYNC){xAgain=true;return Promise.resolve();}
  XSYNC=true;MERGED=0;lastXTry=Date.now();clearTimeout(xRetry);if(manual)cloudRender();
  var X0;
  return xlLib().then(function(X){X0=X;return CL('readFile');}).then(function(r){
    var remote=null,b=r&&r.b64?unb64(r.b64):null;
    if(b&&b.length){remote=xlParse(X0,b);
      if(!remote)throw {code:'NOTOURS',message:'That Excel file isn’t the app’s file, or its hidden data sheet was changed. Choose another file or make a new one; the app won’t overwrite it.'};}
    var rfp=remote?fpOf(remote):'';
    if(remote){var c=mergeIn(remote),n=c?c.added+c.updated+c.deleted:0;MERGED=n;
      if(n){bump();toast('Updated from your Excel file: '+n+' change'+(n===1?'':'s'));if(!modal&&['add','edit','incform'].indexOf(view)<0)render();}}
    a.readAt=Date.now();
    var fp=fpOf(S);
    if(remote&&fp===rfp&&remote.fmt>=XLFMT){a.ffp=fp;a.fileErr='';return;}   /* older layout: rewrite it in the new one */
    return CL('writeFile',{b64:b64(xlBuild(X0))}).then(function(){a.ffp=fp;a.fileAt=Date.now();a.fileErr='';});
  }).then(function(){if(manual)toast(MERGED?'Synced':'Synced. Already up to date.');},function(e){
    a.fileErr=errMsg(e,'Couldn’t update the Excel file');
    if(e&&e.code==='NOTOURS'){a.fileOn=false;}
    else xRetry=setTimeout(function(){xlSync(false);},60000);  /* e.g. the file is open in Excel on the computer */
    if(manual)toast(a.fileErr);
  }).then(function(){XSYNC=false;persistQuiet();if(xAgain){xAgain=false;xlTick();}cloudRender();});}
/* saving settings about the file itself must not start another sync */
function persistQuiet(){saveData(function(){return{S:S,pay:PAY};});syncWaiting();}

function xlChoose(mode){allowAway();
  CL('pickFile',{mode:mode}).then(function(r){var a=A();
    var go2=function(){a.fileOn=true;a.name=r.name||'Finance.xlsx';a.where=r.where||'';a.ffp='';a.fileErr='';persistQuiet();loadCI();
      xlSync(false).then(function(){if(A().fileOn&&!A().fileErr)toast((mode==='create'?'Made ':'Using ')+a.name+'. It’s kept up to date from now on.');});};
    if(r&&r.b64){xlLib().then(function(X){var st=xlParse(X,unb64(r.b64));
      if(!st){var a2=A();a2.fileOn=false;a2.ffp='';persistQuiet();toast('That Excel file isn’t the app’s file. Pick the one the app made, or make a new one.');CL('forgetFile').then(loadCI);render();return;}
      go2();});return;}
    go2();
  },function(e){if(!(e&&e.code==='CANCELLED'))toast(errMsg(e,'Couldn’t use that file'));});}
function xlOff(){ask('Stop updating the Excel file?','The file stays where it is with what’s in it now. It just isn’t updated any more.','Stop',function(){CL('forgetFile').then(function(){var a=A();a.fileOn=false;a.ffp='';a.fileErr='';persistQuiet();loadCI();render();});});}

/* ---------- settings ---------- */
function autoSummary(){var a=A();if(!CL||!a.fileOn)return '';return a.fileErr?'Excel file: needs attention':'Excel file · updated '+(a.fileAt?agoT(a.fileAt):'—');}
function autoProblem(){var a=A();return !!(CL&&a.fileOn&&a.fileErr);}
function lastSafe(){var a=PAY.auto||{};return Math.max(PAY.lastBackup||0,a.fileOn&&!a.fileErr?a.fileAt||a.readAt||0:0);}
function autoSection(){var a=A();if(!CI)loadCI();
  var other=NATIVE?'computer':'phone',h='<h2>Excel file in Google Drive</h2><div class="card">';
  if(!a.fileOn){
    h+='<div class="note" style="margin-top:0">Keep a normal Excel file up to date after every change: expenses, income, what friends owe. Put it in Google Drive and your '+other+' uses the same file, so both stay in step. If you ever forget your PIN, this file gets you back in.</div>'+
      '<div class="btns"><button class="btn pri" data-act="xlnew">Make a new file</button><button class="btn" data-act="xlopen">Use an existing file</button></div>'+
      '<div class="note">'+(NATIVE?'In the next screen tap ☰ (or the folder name at the top) and choose <b>Drive</b>. The Google Drive app must be installed and signed in.':'Choose your Google Drive folder (with Google Drive for desktop it’s the <b>G:</b> drive, under <b>My Drive</b>).')+' First device: make a new file. Second device: use the existing one.</div>';
  }else{
    h+='<div class="prow" style="border-top:0"><span class="grow"><span class="t">'+esc(a.name||'Finance.xlsx')+(a.where?' <span class="s" style="display:inline">· '+esc(a.where)+'</span>':'')+'</span><span class="s'+(a.fileErr?' neg':'')+'">'+
      (XSYNC?'Updating…':a.fileErr?esc(a.fileErr):'Updated '+(a.fileAt?esc(agoT(a.fileAt)):a.readAt?esc(agoT(a.readAt)):'—'))+'</span></span></div>'+
      '<div class="btns"><button class="btn sm" data-act="xlsync"'+(XSYNC?' disabled':'')+'>Update now</button><button class="btn sm" data-act="xlopen">Change file</button><button class="btn sm" data-act="xloff">Stop</button></div>';
  }
  h+='</div><div class="note">The Excel file is <b>not encrypted</b>: anyone who can open your Google Drive can read it, so turn on 2-step verification for your Google account. The data inside this app stays encrypted with your PIN. Edits made in Excel aren’t read back: make changes in the app.</div>';
  return h;}
function cloudAct(a,el){
  switch(a){
  case 'xlnew':xlChoose('create');return true;
  case 'xlopen':xlChoose('open');return true;
  case 'xloff':xlOff();return true;
  case 'xlsync':xlSync(true);return true;
  }
  return false;}

/* update when the app opens, comes back, and every few minutes while open; the computer app also says when the file changed */
if(CL){
  setTimeout(function(){loadCI();if(B0.restored){persist();toast('Restored from '+B0.restored+'. Welcome back.');}xlSync(false);},1000);
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&!LOCKING&&Date.now()-lastXTry>15000)setTimeout(function(){xlSync(false);},700);});
  setInterval(function(){if(document.visibilityState==='visible')xlSync(false);},3*60000);
  if(DESK&&typeof window.fmDesk.onFileChange==='function')window.fmDesk.onFileChange(function(){if(Date.now()-lastXTry>3000)xlSync(false);});
}

enter();render();
/* ---------- automatic app updates ---------- */
var APP_VERSION=11,updReady=false,swReg=null;
function busy(){return view==='add'||view==='edit'||view==='incform'||!!modal||!!payForm;}
var updTarget=0;
function applyUpdate(target){updTarget=target||updTarget;
  /* don't loop: if we already reloaded for this version in the last 15 minutes and still got the old one, wait */
  try{var t=JSON.parse(sessionStorage.getItem('fmm-upd-try')||'null');if(t&&t.v===updTarget&&Date.now()-t.at<15*60000)return;}catch(e){}
  if(busy()){if(!updReady){updReady=true;render();}return;}
  try{sessionStorage.setItem('fmm-upd-try',JSON.stringify({v:updTarget,at:Date.now()}));}catch(e){}
  location.reload();}
var lastCheck=0;
function checkUpdate(force){
  if(NATIVE||window.fmDesk||location.protocol==='file:'||(navigator.onLine===false))return;
  var now=Date.now();if(!force&&now-lastCheck<60000)return;lastCheck=now;
  if(swReg)swReg.update().catch(function(){});
  fetch('version.json?t='+now,{cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).then(function(v){
    if(v&&Number(v.version)>APP_VERSION)applyUpdate(Number(v.version));}).catch(function(){});
}
if(!NATIVE&&!window.fmDesk&&'serviceWorker' in navigator&&location.protocol!=='file:'){
  navigator.serviceWorker.register('sw.js').then(function(r){swReg=r;}).catch(function(){});
}
window.addEventListener('online',function(){checkUpdate(true);});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')checkUpdate(false);});
window.addEventListener('hashchange',function(){if(updReady&&!busy())setTimeout(function(){applyUpdate();},50);});
root.addEventListener('click',function(){if(updReady)setTimeout(function(){if(updReady&&!busy())applyUpdate();},150);});
setInterval(function(){if(document.visibilityState==='visible')checkUpdate(false);},30*60000);
setTimeout(function(){checkUpdate(true);},1500);
/* "App updated" shows once per device, only the first time a higher version number runs */
try{
  var seenV=Number(localStorage.getItem('fmm-seen-version'))||0;
  if(seenV&&APP_VERSION>seenV)setTimeout(function(){toast('App updated to the latest version');},300);
  if(APP_VERSION!==seenV)localStorage.setItem('fmm-seen-version',String(APP_VERSION));}catch(e){}

}
})();
