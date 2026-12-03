/* Organize Life Co. — login lock (fingerprint / Face ID / passphrase)
   Same design as Ledger: a random 256-bit data key (DEK) encrypts every record kept on this device
   (AES-256-GCM). The DEK is only ever stored wrapped: once under a key from your passphrase
   (PBKDF2-SHA256, 600k rounds) and, optionally, once under a key produced by your device's
   fingerprint / Face ID sensor (WebAuthn passkey + PRF). The unwrapped key lives in memory until the
   app locks. Works in the installed app / website; inside claude.ai your Claude account protects it. */
(function(){
'use strict';
const te = new TextEncoder(), td = new TextDecoder();
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const ITER = 600000, CFG = '__lock';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ua = navigator.userAgent;
const BIO = /iPhone|iPad/.test(ua) ? 'Face ID / Touch ID' : /Macintosh/.test(ua) ? 'Touch ID' : /Windows/.test(ua) ? 'Windows Hello fingerprint' : 'fingerprint';
const FP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 11v4.5"/><path d="M8.6 8.4A4.4 4.4 0 0 1 16.4 11v1.6c0 2.2-.5 4.3-1.5 6.1"/><path d="M7.6 12v1a11 11 0 0 0 1.3 5.2"/><path d="M5 8.6A7.8 7.8 0 0 1 19.6 11"/><path d="M4.4 12.6c.2 2.2.8 4.2 1.8 6"/><path d="M12 7.6A3.4 3.4 0 0 1 14 13.8c0 1.7-.3 3.4-1 5"/></svg>';
const LOCK_SVG = '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7"/></svg>';

/* ---------- raw IndexedDB access (bypasses encryption) ---------- */
const db = () => LOS.Store.idb;
const rawPut = (id, v) => new Promise(ok => { try { const tx = db().transaction('docs', 'readwrite'); const st = tx.objectStore('docs'); v ? st.put(v, id) : st.delete(id); tx.oncomplete = ok; tx.onerror = ok; tx.onabort = ok; } catch (e) { console.warn(e); ok(); } });
const rawGet = id => new Promise(ok => { try { const r = db().transaction('docs').objectStore('docs').get(id); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); } catch (e) { ok(null); } });
const rawEntries = () => new Promise(ok => { const out = []; try { const c = db().transaction('docs').objectStore('docs').openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } else ok(out); }; c.onerror = () => ok(out); } catch (e) { ok(out); } });
const rawClear = () => new Promise(ok => { try { const tx = db().transaction('docs', 'readwrite'); tx.objectStore('docs').clear(); tx.oncomplete = ok; tx.onerror = ok; } catch (e) { ok(); } });

/* ---------- crypto ---------- */
async function kekFromPass(pass, salt, iter = ITER) { const k = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256'}, k, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']); }
async function kekFromPrf(prf) { const k = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']); return crypto.subtle.deriveKey({name: 'HKDF', hash: 'SHA-256', salt: te.encode('organize-life-fingerprint-v1'), info: te.encode('wrap-data-key')}, k, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']); }
async function wrapDEK(kek, dek) { const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dek)), iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, kek, raw); raw.fill(0); return {iv: b64(iv), ct: b64(new Uint8Array(ct))}; }
async function unwrapDEK(kek, w) { const raw = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: ub64(w.iv)}, kek, ub64(w.ct))); const k = await crypto.subtle.importKey('raw', raw, {name: 'AES-GCM'}, true, ['encrypt', 'decrypt']); raw.fill(0); return k; }
const newDEK = () => crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, true, ['encrypt', 'decrypt']);
const WA = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext && !window.claude);
async function fpRegister() {
  const cred = await navigator.credentials.create({publicKey: {rp: {name: 'Organize Life Co.'}, user: {id: crypto.getRandomValues(new Uint8Array(16)), name: 'Organize Life on ' + location.hostname, displayName: 'Organize Life Co.'}, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{type: 'public-key', alg: -7}, {type: 'public-key', alg: -257}], authenticatorSelection: {authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred'}, timeout: 90000, attestation: 'none', extensions: {prf: {}}}});
  const ext = cred.getClientExtensionResults() || {}; if (ext.prf && ext.prf.enabled === false) throw {code: 'noprf'};
  return b64(new Uint8Array(cred.rawId));
}
async function fpPrf(cred, prfSalt) {
  const a = await navigator.credentials.get({publicKey: {challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{type: 'public-key', id: ub64(cred)}], userVerification: 'required', timeout: 90000, extensions: {prf: {eval: {first: ub64(prfSalt)}}}}});
  const r = (a.getClientExtensionResults() || {}).prf; if (!r || !r.results || !r.results.first) throw {code: 'noprf'};
  return new Uint8Array(r.results.first);
}
const fpMsg = e => e && e.code === 'noprf' ? `This browser or device can’t produce an encryption key from ${BIO}, so it isn’t available here. Use Chrome or Edge with Windows Hello, Safari with Touch ID / Face ID (iOS 18+ or macOS 15+), or Chrome with a fingerprint on Android.`
  : e && e.name === 'NotAllowedError' ? `${BIO} was cancelled or not recognised.` : e && e.name === 'InvalidStateError' ? 'This device already has a login for Organize Life.' : `${BIO} didn’t work: ` + ((e && (e.message || e.name)) || 'unknown error');
async function addFingerprint(dek) { const cred = await fpRegister(), prfSalt = b64(crypto.getRandomValues(new Uint8Array(32))); const prf = await fpPrf(cred, prfSalt); const w = await wrapDEK(await kekFromPrf(prf), dek); prf.fill(0); return {cred, prfSalt, wrapF: w}; }

/* ---------- failed attempts slow down ---------- */
const failInfo = () => { try { return JSON.parse(localStorage.getItem('olc.fails') || '{"n":0,"t":0}'); } catch (e) { return {n: 0, t: 0}; } };
const setFails = f => { try { localStorage.setItem('olc.fails', JSON.stringify(f)); } catch (e) {} };
const waitLeft = () => { const f = failInfo(); if (f.n < 5) return 0; const w = Math.min(15 * 60e3, 30e3 * 2 ** (f.n - 5)); return Math.max(0, f.t + w - Date.now()); };

/* ---------- session: stay unlocked across reloads/updates until auto-lock or the app is closed ---------- */
function sessDB() { return new Promise((ok, no) => { if (!window.indexedDB) return no(new Error('no idb')); const r = indexedDB.open('olc-session', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function sessKey(create) {
  const d = await sessDB(); let k = await new Promise(ok => { try { const q = d.transaction('k').objectStore('k').get('key'); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); } catch (e) { ok(null); } });
  if (!k && create) { k = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']); await new Promise(ok => { const tx = d.transaction('k', 'readwrite'); tx.objectStore('k').put(k, 'key'); tx.oncomplete = ok; tx.onerror = ok; }); }
  return k;
}

const Lock = LOS.Lock = {
  cfg: null, key: null, chain: Promise.resolve(), lastAct: Date.now(), hiddenAt: 0, touchedAt: 0,
  active() { return !!(this.cfg && this.key); },
  available() { return LOS.Store.mode === 'local' && !!window.crypto && !!crypto.subtle; },
  fpAvailable: WA, BIO,
  minutes() { return (this.cfg && this.cfg.autoLock) || 5; },

  async enc(obj) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, this.key, te.encode(JSON.stringify(obj)))); const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return {__e: b64(out)}; },
  async dec(v) { if (!v || !v.__e) return v; const u = ub64(v.__e); return JSON.parse(td.decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: u.slice(0, 12)}, this.key, u.slice(12)))); },
  async decAll(vals) { if (!this.key) return vals.filter(v => !(v && v.__e)); const out = []; for (const v of vals) { try { out.push(await this.dec(v)); } catch (e) { console.warn('could not decrypt a record', e); } } return out; },
  /* every write while locked-mode is on goes through one ordered queue */
  queue(id, data) { this.chain = this.chain.then(async () => { await rawPut(id, data && this.key ? await this.enc(data) : data); }).catch(e => console.warn('encrypted save failed', e)); return this.chain; },

  /* called by Store.init before reading records */
  async gate() {
    this.cfg = await rawGet(CFG);
    if (!this.cfg) return;
    if (await this.sessRestore()) return this.afterUnlock();
    await new Promise(res => this.showLock(res));
    this.afterUnlock();
  },
  afterUnlock() { this.lastAct = Date.now(); setFails({n: 0, t: 0}); this.sessSave(); this.watch(); this.topButton(); },

  async sessSave() { if (!this.active()) return; try { const k = await sessKey(true), raw = new Uint8Array(await crypto.subtle.exportKey('raw', this.key)), iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, k, raw); raw.fill(0); sessionStorage.setItem('olc.sess', JSON.stringify({iv: b64(iv), ct: b64(new Uint8Array(ct))})); this.sessTouch(true); } catch (e) {} },
  sessTouch(force) { if (!this.active()) return; const n = Date.now(); if (!force && n - this.touchedAt < 20000) return; this.touchedAt = n; try { sessionStorage.setItem('olc.sessexp', String(n + this.minutes() * 60e3)); } catch (e) {} },
  sessClear() { try { sessionStorage.removeItem('olc.sess'); sessionStorage.removeItem('olc.sessexp'); } catch (e) {} },
  async sessRestore() {
    try {
      const v = JSON.parse(sessionStorage.getItem('olc.sess') || 'null'), exp = +sessionStorage.getItem('olc.sessexp') || 0;
      if (!v || Date.now() > exp) { this.sessClear(); return false; }
      const k = await sessKey(false); if (!k) return false;
      const raw = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: ub64(v.iv)}, k, ub64(v.ct)));
      this.key = await crypto.subtle.importKey('raw', raw, {name: 'AES-GCM'}, true, ['encrypt', 'decrypt']); raw.fill(0);
      return true;
    } catch (e) { this.sessClear(); return false; }
  },

  /* ---------- the login screen ---------- */
  showLock(done) {
    const c = this.cfg, fp = !!(c.wrapF && WA());
    let L = document.getElementById('lock');
    if (!L) { L = document.createElement('div'); L.id = 'lock'; document.body.appendChild(L); }
    document.body.classList.add('locked');
    L.innerHTML = `<form id="lockf" autocomplete="off" class="lock-card">
      <img src="icons/logo-full.png" alt="Organize Life Co." class="lock-logo">
      <h1>Welcome back</h1><p class="muted lock-sub">Your planner is locked and encrypted on this device.</p>
      ${fp ? `<button type="button" class="fpbtn" id="fpgo"><span class="fpic" aria-hidden="true">${FP_SVG}</span><span>Unlock with ${esc(BIO)}</span></button><div class="lock-or"><span>or use your passphrase</span></div>` : ''}
      <div class="field"><label for="lp">Passphrase</label><input id="lp" type="password" autocomplete="current-password" spellcheck="false"></div>
      <p class="lock-err" id="lerr" role="alert"></p>
      <button class="btn primary" id="lbtn" style="width:100%;justify-content:center">Unlock</button>
      <p class="tiny muted lock-foot">Forgot your passphrase and can’t use ${esc(BIO)}? The data on this device can’t be decrypted. <button type="button" class="lnk" id="lreset">Erase it and start over</button></p>
    </form>`;
    const $ = s => L.querySelector(s), err = t => { $('#lerr').textContent = t; };
    const finish = () => { L.classList.add('out'); document.body.classList.remove('locked'); setTimeout(() => L.remove(), LOS.animOn && LOS.animOn() ? 420 : 0); done(); };
    let opened = false;
    const go = async (dekFn, silent, viaFp) => {
      const w = waitLeft(); if (w) { err(`Too many attempts. Try again in ${Math.ceil(w / 1000)} seconds.`); return; }
      const btn = viaFp ? $('#fpgo') : $('#lbtn'); btn.disabled = true; if (!viaFp) err('Unlocking…');
      try { const k = await dekFn(); if (opened) return; opened = true; this.key = k; err(''); finish(); }
      catch (e) {
        if (opened) return; if (e && e.fp) err(silent ? '' : fpMsg(e.e));
        else { const f = failInfo(); setFails({n: f.n + 1, t: Date.now()}); err(f.n + 1 >= 5 ? 'Wrong passphrase. Organize Life will slow down further attempts.' : 'That passphrase didn’t work.'); const card = $('#lockf'); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
        btn.disabled = false;
      }
    };
    $('#lockf').onsubmit = e => { e.preventDefault(); const p = $('#lp').value; if (!p) return err('Enter your passphrase.'); go(async () => unwrapDEK(await kekFromPass(p, ub64(c.salt), c.iter || ITER), c.wrapP)); };
    if (fp) {
      const run = silent => go(async () => { let prf; try { prf = await fpPrf(c.cred, c.prfSalt); } catch (e) { throw {fp: 1, e}; } const k = await unwrapDEK(await kekFromPrf(prf), c.wrapF); prf.fill(0); return k; }, silent, true);
      $('#fpgo').onclick = () => run(false); $('#fpgo').focus();
      const auto = () => { if (document.getElementById('lock') === L && !document.hidden) run(true); };
      if (document.hasFocus() && !document.hidden) setTimeout(auto, 350); else addEventListener('focus', () => setTimeout(auto, 350), {once: true});
    } else $('#lp').focus();
    $('#lreset').onclick = () => {
      $('#lockf').innerHTML = `<h2>Erase this device?</h2><p class="small">This deletes everything Organize Life keeps on this device, including the lock. If you use device sync, you can reconnect it afterwards with your sync passphrase to bring your data back.</p>
        <div class="field"><label for="lx">Type ERASE to confirm</label><input id="lx" autocomplete="off"></div>
        <div class="row" style="justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn" id="lxn">Cancel</button><button type="button" class="btn danger" id="lxy">Erase everything</button></div>`;
      $('#lx').focus();
      $('#lxn').onclick = () => this.showLock(done);
      $('#lxy').onclick = async () => { if ($('#lx').value.trim() !== 'ERASE') { $('#lx').focus(); return; } await rawClear(); this.sessClear(); setFails({n: 0, t: 0}); location.reload(); };
    };
  },

  async lockNow() {
    if (!this.active()) return;
    try { await this.chain; } catch (e) {}
    this.sessClear(); this.key = null;
    document.body.classList.add('locked'); document.getElementById('view').innerHTML = '';
    location.reload();
  },
  watch() {
    if (this.watching) return; this.watching = true;
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => addEventListener(ev, () => { this.lastAct = Date.now(); this.sessTouch(); }, {passive: true}));
    document.addEventListener('visibilitychange', () => { if (!this.active()) return; if (document.hidden) this.hiddenAt = Date.now(); else if (this.hiddenAt && Date.now() - this.hiddenAt > this.minutes() * 60e3) this.lockNow(); });
    setInterval(() => { if (this.active() && Date.now() - this.lastAct > this.minutes() * 60e3) this.lockNow(); }, 15000);
  },
  topButton() {
    const bell = document.querySelector('#topbar .bell'); if (!bell) return;
    let b = document.getElementById('lock-btn');
    if (this.active()) { if (!b) { b = document.createElement('button'); b.id = 'lock-btn'; b.className = 'icon-btn'; b.dataset.action = 'lock-now'; b.title = 'Lock now'; b.setAttribute('aria-label', 'Lock now'); b.innerHTML = LOCK_SVG; bell.parentNode.insertBefore(b, bell); } }
    else if (b) b.remove();
  },

  /* ---------- turn on / change / off ---------- */
  async encryptEverything() {
    for (const [k, v] of await rawEntries()) { if (k === CFG || (v && v.__e)) continue; this.queue(k, v); }
    await this.chain;
  },
  async decryptEverything() {
    const key = this.key;
    for (const [k, v] of await rawEntries()) { if (k === CFG || !(v && v.__e)) continue; try { await rawPut(k, await this.dec(v)); } catch (e) { console.warn(e); } }
    return key;
  },
  async turnOn(pass, useFp, minutes) {
    const dek = await newDEK(), salt = crypto.getRandomValues(new Uint8Array(16));
    const cfg = {v: 1, iter: ITER, salt: b64(salt), wrapP: await wrapDEK(await kekFromPass(pass, salt), dek), autoLock: minutes || 5, createdAt: Date.now()};
    let fpNote = '';
    if (useFp) { try { Object.assign(cfg, await addFingerprint(dek)); } catch (e) { fpNote = fpMsg(e); } }
    await rawPut(CFG, cfg);                // the wrapped key goes first, so a half-finished switch can always be opened
    this.cfg = cfg; this.key = dek;
    await this.encryptEverything();
    this.afterUnlock();
    return fpNote;
  },
  async checkPass(pass) { return unwrapDEK(await kekFromPass(pass, ub64(this.cfg.salt), this.cfg.iter || ITER), this.cfg.wrapP); },
  async changePass(oldP, newP) { await this.checkPass(oldP); const salt = crypto.getRandomValues(new Uint8Array(16)); this.cfg = {...this.cfg, iter: ITER, salt: b64(salt), wrapP: await wrapDEK(await kekFromPass(newP, salt), this.key)}; await rawPut(CFG, this.cfg); },
  async addFp() { const f = await addFingerprint(this.key); this.cfg = {...this.cfg, ...f}; await rawPut(CFG, this.cfg); },
  async removeFp() { const c = {...this.cfg}; delete c.wrapF; delete c.cred; delete c.prfSalt; this.cfg = c; await rawPut(CFG, c); },
  async setMinutes(m) { this.cfg = {...this.cfg, autoLock: m}; await rawPut(CFG, this.cfg); this.sessTouch(true); },
  async turnOff(pass) {
    await this.checkPass(pass);
    await this.chain;
    await this.decryptEverything();
    await rawPut(CFG, null);
    this.sessClear(); this.cfg = null; this.key = null; this.topButton();
  }
};

/* ---------- Settings card ---------- */
const autoOpts = [[1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours']];
LOS.lockCard = () => {
  const I = LOS.icon;
  if (!Lock.available()) return `<div class="card"><div class="card-h"><h3>Login & security</h3></div><p class="small muted" style="margin:0">${LOS.Store.mode === 'cloud' ? 'Here inside Claude, your data is protected by your Claude account. Fingerprint / Face ID login is available in the installed app.' : 'Login isn’t available in this browser.'}</p></div>`;
  if (!Lock.active()) return `<div class="card"><div class="card-h"><h3>Login & security</h3></div>
    <p class="small" style="margin-top:0">Lock Organize Life behind ${esc(BIO)} and a passphrase. Everything saved on this device — tasks, money, journal, photos and your sync settings — is then encrypted, and nobody can open it without you.</p>
    <button class="btn primary sm" data-action="lock-setup">${FP_SVG.replace('<svg', '<svg style="width:18px;height:18px"')} Set up login</button></div>`;
  const c = Lock.cfg, fp = !!c.wrapF;
  return `<div class="card"><div class="card-h"><h3>Login & security</h3><span class="chip sage">${I('check')} On</span></div>
    <div class="grid g3" style="gap:10px;margin-bottom:12px">
      <div class="stat"><div class="l">Encryption</div><div class="v" data-nc style="font-size:18px">AES-256</div></div>
      <div class="stat"><div class="l">${esc(BIO[0].toUpperCase() + BIO.slice(1))}</div><div class="v" data-nc style="font-size:18px">${fp ? 'On' : 'Off'}</div></div>
      <div class="stat"><div class="l">Auto-lock</div><div class="v" data-nc style="font-size:18px">${esc((autoOpts.find(o => o[0] === Lock.minutes()) || [0, Lock.minutes() + ' min'])[1])}</div></div></div>
    <div class="row wrap"><button class="btn sm" data-action="lock-now">${LOCK_SVG.replace('<svg', '<svg style="width:18px;height:18px"')} Lock now</button>
      ${WA() ? (fp ? `<button class="btn sm ghost" data-action="lock-fp-del">Remove ${esc(BIO)}</button>` : `<button class="btn sm" data-action="lock-fp-add">Add ${esc(BIO)}</button>`) : ''}
      <button class="btn sm ghost" data-action="lock-auto">Auto-lock time</button><button class="btn sm ghost" data-action="lock-pass">Change passphrase</button><button class="btn sm ghost danger" data-action="lock-off">Turn off login</button></div>
    <p class="tiny muted" style="margin:10px 0 0">Login is set per device — set it up on your phone and computer separately. Backups you export are not encrypted, so keep them somewhere private.</p></div>`;
};

/* small form helper with password fields */
function passForm({title, intro = '', fields, ok, onOk}) {
  const m = LOS.modal({title, size: 'narrow', body: `${intro ? `<p class="small" style="margin-top:0">${intro}</p>` : ''}${fields.map(f => f.type === 'check' ? `<label class="check" style="margin:6px 0 10px"><input type="checkbox" class="cb" id="pf-${f.k}" ${f.on ? 'checked' : ''}> <span class="small">${f.label}</span></label>`
      : f.type === 'select' ? `<div class="field"><label for="pf-${f.k}">${f.label}</label><select id="pf-${f.k}">${f.opts.map(([v, l]) => `<option value="${v}" ${v === f.value ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`
      : `<div class="field"><label for="pf-${f.k}">${f.label}</label><input id="pf-${f.k}" type="password" autocomplete="${f.ac || 'new-password'}" spellcheck="false"></div>`).join('')}<p class="lock-err" data-err role="alert"></p>`,
    foot: `<button class="btn" data-cancel>Cancel</button><button class="btn primary" data-ok>${ok}</button>`,
    onMount: w => {
      const err = t => { w.querySelector('[data-err]').textContent = t; };
      const val = () => Object.fromEntries(fields.map(f => [f.k, f.type === 'check' ? w.querySelector('#pf-' + f.k).checked : w.querySelector('#pf-' + f.k).value]));
      w.querySelector('[data-cancel]').onclick = () => m.close();
      const btn = w.querySelector('[data-ok]');
      const submit = async () => { btn.disabled = true; const t = btn.textContent; btn.textContent = 'Working…'; try { const r = await onOk(val(), err); if (r !== false) m.close(); } catch (e) { err(e && e.message || String(e)); } btn.disabled = false; btn.textContent = t; };
      btn.onclick = submit; w.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } });
      const first = w.querySelector('input[type=password]'); first && setTimeout(() => first.focus(), 60);
    }});
  return m;
}
const MIN = 10;
LOS.actions['lock-setup'] = () => passForm({title: 'Set up login', ok: 'Turn on login',
  intro: `Choose a passphrase you’ll remember — a short sentence works well. It’s the backup way in if ${esc(BIO)} isn’t available. <b>If you forget it and lose ${esc(BIO)}, the data on this device can’t be recovered</b> (device sync can bring it back).`,
  fields: [{k: 'p1', label: `Passphrase (at least ${MIN} characters)`}, {k: 'p2', label: 'Repeat passphrase'}, ...(WA() ? [{k: 'fp', type: 'check', on: true, label: `Also unlock with ${esc(BIO)}`}] : []), {k: 'al', type: 'select', label: 'Lock automatically after', value: '5', opts: autoOpts.map(([v, l]) => [String(v), l + ' without use'])}],
  onOk: async (v, err) => {
    if (v.p1.length < MIN) { err(`Use at least ${MIN} characters.`); return false; }
    if (v.p1 !== v.p2) { err('The two passphrases don’t match.'); return false; }
    const note = await Lock.turnOn(v.p1, !!v.fp, +v.al);
    LOS.render(); LOS.toast(`Login is on${Lock.cfg.wrapF ? ' with ' + BIO : ''}. ${note}`, {ms: note ? 12000 : 4000});
  }});
LOS.actions['lock-now'] = () => Lock.lockNow();
LOS.actions['lock-fp-add'] = async () => { try { await Lock.addFp(); LOS.render(); LOS.toast(BIO + ' unlock is on'); } catch (e) { LOS.toast(fpMsg(e), {ms: 10000}); } };
LOS.actions['lock-fp-del'] = async () => { if (!(await LOS.confirm(`Turn off ${BIO} unlock? You’ll unlock with your passphrase.`))) return; await Lock.removeFp(); LOS.render(); LOS.toast(BIO + ' unlock is off'); };
LOS.actions['lock-auto'] = () => passForm({title: 'Lock automatically after', ok: 'Save', fields: [{k: 'al', type: 'select', label: 'Time without use (or with the app in the background)', value: String(Lock.minutes()), opts: autoOpts.map(([v, l]) => [String(v), l])}], onOk: async v => { await Lock.setMinutes(+v.al); LOS.render(); LOS.toast('Auto-lock updated'); }});
LOS.actions['lock-pass'] = () => passForm({title: 'Change passphrase', ok: 'Change', fields: [{k: 'o', label: 'Current passphrase', ac: 'current-password'}, {k: 'p1', label: `New passphrase (at least ${MIN} characters)`}, {k: 'p2', label: 'Repeat new passphrase'}],
  onOk: async (v, err) => { if (v.p1.length < MIN) { err(`Use at least ${MIN} characters.`); return false; } if (v.p1 !== v.p2) { err('The new passphrases don’t match.'); return false; } try { await Lock.changePass(v.o, v.p1); } catch (e) { err('Your current passphrase isn’t right.'); return false; } LOS.toast('Passphrase changed'); }});
LOS.actions['lock-off'] = () => passForm({title: 'Turn off login?', ok: 'Turn off', intro: 'Your data on this device will be stored without encryption, and the app will open without asking for a login.', fields: [{k: 'o', label: 'Passphrase', ac: 'current-password'}],
  onOk: async (v, err) => { try { await Lock.turnOff(v.o); } catch (e) { err('That passphrase isn’t right.'); return false; } LOS.render(); LOS.toast('Login is off'); }});
})();
