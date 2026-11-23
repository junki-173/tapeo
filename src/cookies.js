// Ein Login für alle Apps.
// Chromium sperrt einen Profilordner für genau einen Prozess. Damit jede App ein
// eigener Prozess mit eigenem Symbol sein kann, hat jede ihr eigenes Profil; die
// Anmelde-Cookies der Microsoft-Domains liegen zusätzlich in einer gemeinsamen
// Datei (verschlüsselt über den Schlüsselbund, wenn er antwortet). Jeder Prozess
// schreibt Änderungen hinein und übernimmt die der anderen.
// Nichts hier darf den Start aufhalten: Schlüsselbund (KWallet, GNOME) und jedes
// einzelne Cookie haben eine Frist; läuft sie ab, geht es ohne weiter.
const fs = require('node:fs');
const path = require('node:path');
const { safeStorage } = require('electron');
const { log } = require('./log');

const key = c => `${c.name}\n${c.domain}\n${c.path}`;
const within = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('Frist: ' + what)), ms))]);
const AUTH = /^(ESTSAUTH|ESTSAUTHPERSISTENT|__Host-MSAAUTH|__Host-MSAAUTHP|MSPAuth|TAPEO_TEST_AUTH)$/;
// Anmelde-Cookies eines privaten Microsoft-Kontos (login.live.com); Firmen- und Schulkonten haben nur ESTS….
const MSA = /^(__Host-MSAAUTH|__Host-MSAAUTHP|MSAAUTH|MSAAUTHP|MSPAuth|MSPProf|WLSSC|TAPEO_TEST_MSA)$/;

class Shared {
  constructor(dir, domains, inDomains) {
    this.file = path.join(dir, 'session.bin');
    this.domains = domains; this.inDomains = inDomains;
    this.ops = new Map(); this.timer = null; this.known = new Map();
    this.queue = Promise.resolve(); this.crypt = null; this.auth = false; this.consumer = false;
  }
  wants(c) { return this.inDomains(String(c.domain || '').replace(/^\./, ''), this.domains); }
  // Alles nacheinander, nie zwei Zugriffe gleichzeitig.
  run(fn) { const p = this.queue.then(fn, fn); this.queue = p.catch(e => log('shared', String(e && e.message || e))); return p; }

  async canCrypt() {
    if (this.crypt !== null) return this.crypt;
    if (process.env.TAPEO_PLAIN) return (this.crypt = false);
    try { this.crypt = !!(await within(safeStorage.isAsyncEncryptionAvailable(), 3000, 'Schlüsselbund')); }
    catch (e) { log('Schlüsselbund antwortet nicht, Anmeldung wird unverschlüsselt (nur für dich lesbar) gespeichert:', e.message); this.crypt = false; }
    return this.crypt;
  }
  async read() {
    let raw;
    try { raw = fs.readFileSync(this.file); } catch { return { epoch: 0, cookies: [] }; }
    try {
      let txt;
      if (raw[0] === 0x7b) txt = raw.toString('utf8');
      else {
        if (!(await this.canCrypt())) throw new Error('verschlüsselte Datei, aber kein Schlüsselbund');
        txt = (await within(safeStorage.decryptStringAsync(raw), 3000, 'Entschlüsseln')).result;
      }
      const s = JSON.parse(txt);
      const out = { epoch: s.epoch | 0, cookies: Array.isArray(s.cookies) ? s.cookies : [] };
      this.auth = out.cookies.some(c => AUTH.test(c.name));
      this.consumer = out.cookies.some(c => MSA.test(c.name));
      return out;
    } catch (e) { log('Anmeldedatei nicht lesbar:', e.message); return { epoch: 0, cookies: [], broken: true }; }
  }
  async write(s) {
    const txt = JSON.stringify({ epoch: s.epoch, cookies: s.cookies });
    let data = Buffer.from(txt, 'utf8');
    if (await this.canCrypt()) {
      try { data = await within(safeStorage.encryptStringAsync(txt), 3000, 'Verschlüsseln'); }
      catch (e) { log('Verschlüsseln fehlgeschlagen:', e.message); this.crypt = false; }
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.auth = s.cookies.some(c => AUTH.test(c.name));
    this.consumer = s.cookies.some(c => MSA.test(c.name));
  }

  // Beim Start und bei jeder Änderung der Datei: Stand der anderen übernehmen.
  pull(ses, epochFile) {
    return this.run(async () => {
      const t0 = Date.now();
      const s = await this.read();
      if (s.broken) return false;
      let mine = 0, reset = false, n = 0, bad = 0;
      try { mine = parseInt(fs.readFileSync(epochFile, 'utf8'), 10) || 0; } catch {}
      if (s.epoch !== mine) {
        // Seit dem letzten Abgleich wurde abgemeldet: dieses Profil vergisst alles.
        try { await within(ses.clearStorageData(), 5000, 'Profil leeren'); reset = true; } catch (e) { log(e.message); }
        this.known.clear();
        fs.mkdirSync(path.dirname(epochFile), { recursive: true });
        fs.writeFileSync(epochFile, String(s.epoch));
      }
      const todo = [];
      for (const c of s.cookies) {
        const k = key(c);
        if (this.known.get(k) === c.value) continue;
        this.known.set(k, c.value);
        const d = String(c.domain).replace(/^\./, '');
        const o = { url: `http${c.secure ? 's' : ''}://${d}${c.path || '/'}`, name: c.name, value: c.value, path: c.path,
          secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite };
        if (!c.hostOnly) o.domain = c.domain;
        if (c.expirationDate) o.expirationDate = c.expirationDate;
        n++;
        todo.push(ses.cookies.set(o).catch(() => { bad++; }));
      }
      // Alle gleichzeitig, zusammen höchstens 4 s: ein hängendes Cookie hält nichts auf.
      try { await within(Promise.all(todo), 4000, 'Cookies setzen'); } catch (e) { log(e.message, `(${n} Cookies)`); }
      if (n) log(`Anmeldung übernommen: ${n} Cookies, ${bad} abgelehnt, ${Date.now() - t0} ms`);
      return reset;
    });
  }

  // Eigene Änderungen sammeln und gebündelt in die Datei schreiben.
  track(ses) {
    ses.cookies.on('changed', (_e, c, cause, removed) => {
      if (!this.wants(c)) return;
      const k = key(c);
      // "overwrite" meldet erst das Entfernen, gleich danach das neue Cookie.
      if (removed && cause === 'overwrite') return;
      if (!removed && this.known.get(k) === c.value) return;
      if (removed) this.known.delete(k); else this.known.set(k, c.value);
      this.ops.set(k, removed ? null : c);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 800);
    });
  }
  flush() {
    clearTimeout(this.timer);
    if (!this.ops.size) return this.queue;
    return this.run(async () => {
      if (!this.ops.size) return;
      const ops = this.ops; this.ops = new Map();
      const s = await this.read();
      const m = new Map(s.cookies.map(c => [key(c), c]));
      for (const [k, c] of ops) { if (c) m.set(k, c); else m.delete(k); }
      const now = Date.now() / 1000;
      s.cookies = [...m.values()].filter(c => !c.expirationDate || c.expirationDate > now);
      await this.write(s);
    });
  }
  watch(ses, epochFile, onChange) {
    let t = null;
    const go = () => { clearTimeout(t); t = setTimeout(async () => { const reset = await this.pull(ses, epochFile); onChange && onChange(reset); }, 300); };
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try { fs.watch(path.dirname(this.file), (_ev, f) => { if (f === path.basename(this.file)) go(); }); } catch (e) { log('watch', e.message); }
  }
  // Abmelden: alle Profile leeren sich beim nächsten Abgleich.
  logout() {
    return this.run(async () => {
      this.ops.clear(); this.known.clear();
      const s = await this.read();
      const epoch = (s.epoch | 0) + 1;
      await this.write({ epoch, cookies: [] });
      return epoch;
    });
  }
  // Grobe Erkennung, ob eine Anmeldung vorliegt (Namen der Anmelde-Cookies von Microsoft).
  signedIn() { return this.auth; }
}

module.exports = { Shared, AUTH };
