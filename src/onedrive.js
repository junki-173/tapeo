// Lokale Office-Dateien per Doppelklick in Word, Excel oder PowerPoint im Web öffnen.
// Die Datei auf der Platte bleibt das Original, OneDrive ist nur die Werkbank, solange das Fenster offen ist:
//   1. tapeo lädt die Datei nach OneDrive /Tapeo/<Kennung>/<Name> (Kennung aus dem Pfad, damit gleich
//      benannte Dateien aus verschiedenen Ordnern sich nicht treffen) und öffnet sie im Office-Fenster.
//   2. Solange das Fenster offen ist, fragt tapeo alle paar Sekunden nach. Hat sich die Datei in OneDrive
//      geändert (cTag), holt es sie auf die Platte.
//   3. Hat sich in der Zwischenzeit auch die Datei auf der Platte geändert (anderes Programm), überschreibt
//      tapeo nichts: die OneDrive-Fassung kommt als „<Name> (aus Word).docx“ daneben, und alles Weitere dorthin.
//   4. Beim Schließen noch einmal holen, dann die Kopie in OneDrive löschen (landet im OneDrive-Papierkorb).
//   Alte Formate (.doc, .xls, .ppt) wandelt Office beim Bearbeiten in eine neue Datei um (.docx …): die taucht
//   im selben OneDrive-Ordner auf und kommt als neue Datei neben das Original.
//
// Anmeldung: OAuth 2.0 mit PKCE als öffentlicher Client (App-Registrierung „Tapeo“ in Microsoft Entra,
// Umleitung http://localhost). Das Anmeldefenster nutzt dieselben Cookies wie die Apps, darum meist ohne Eingabe,
// nur beim ersten Mal fragt Microsoft nach der Zustimmung. Token in ~/.config/tapeo/onedrive.bin (verschlüsselt,
// sobald der Schlüsselbund mitspielt).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { BrowserWindow, safeStorage, net, ipcMain, shell } = require('electron');
const { log } = require('./log');

// Anwendungs-ID (Client) der App-Registrierung „Tapeo“. Nicht geheim.
// Leer = noch nicht eingerichtet; dann gilt, was im Launcher eingetragen ist (config.json "msClientId").
const CLIENT_ID = 'edd2c28c-65e9-4949-b4a2-69d889ee8fac';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE = 'Files.ReadWrite User.Read offline_access';
const AUTH = process.env.TAPEO_TEST_MSLOGIN || 'https://login.microsoftonline.com/common/oauth2/v2.0';
const GRAPH = process.env.TAPEO_TEST_GRAPH || 'https://graph.microsoft.com/v1.0';
const REDIRECT = 'http://localhost';
const POLL = +(process.env.TAPEO_TEST_POLL || 4000);

// Dateien, die Office im Web öffnet. app = welche Kachel (Symbol, Fenstername); old = wird beim Bearbeiten umgewandelt.
const TYPES = {
  docx: { app: 'word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  docm: { app: 'word', mime: 'application/vnd.ms-word.document.macroEnabled.12' },
  dotx: { app: 'word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' },
  doc: { app: 'word', mime: 'application/msword', old: true },
  odt: { app: 'word', mime: 'application/vnd.oasis.opendocument.text', old: true },
  rtf: { app: 'word', mime: 'application/rtf', old: true },
  xlsx: { app: 'excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  xlsm: { app: 'excel', mime: 'application/vnd.ms-excel.sheet.macroEnabled.12' },
  xlsb: { app: 'excel', mime: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12' },
  xltx: { app: 'excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template' },
  xls: { app: 'excel', mime: 'application/vnd.ms-excel', old: true },
  ods: { app: 'excel', mime: 'application/vnd.oasis.opendocument.spreadsheet', old: true },
  pptx: { app: 'powerpoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  ppsx: { app: 'powerpoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' },
  potx: { app: 'powerpoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.template' },
  pptm: { app: 'powerpoint', mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12' },
  ppt: { app: 'powerpoint', mime: 'application/vnd.ms-powerpoint', old: true },
  pps: { app: 'powerpoint', mime: 'application/vnd.ms-powerpoint', old: true },
  odp: { app: 'powerpoint', mime: 'application/vnd.oasis.opendocument.presentation', old: true },
};
const extOf = f => path.extname(f).slice(1).toLowerCase();
const typeOf = f => TYPES[extOf(f)] || null;
const mimesFor = app => [...new Set(Object.values(TYPES).filter(t => t.app === app).map(t => t.mime))];
const APP_NAME = { word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint' };

function clientId(base) {
  if (process.env.TAPEO_MS_CLIENT_ID) return process.env.TAPEO_MS_CLIENT_ID;
  if (GUID.test(CLIENT_ID)) return CLIENT_ID;
  try { const c = JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8')).msClientId; if (GUID.test(c || '')) return c; } catch {}
  return null;
}
const builtIn = () => GUID.test(CLIENT_ID);

// ---------- Token ----------
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Anmeldefenster nie kurz hintereinander: kam eben erst eins und das Token ist trotzdem nicht nutzbar, stimmt etwas
// anderes nicht. Dann lieber eine Meldung als eine Schleife (Seb, 26.11.2026: „Möchten Sie sich bei Tapeo anmelden?“
// kam nach „Weiter“ immer wieder).
const LOGIN_GAP = +(process.env.TAPEO_TEST_LOGIN_GAP || 60000);
const loginErr = (msg, code) => Object.assign(new Error(msg), { code });
class Tokens {
  constructor(base) { this.file = path.join(base, 'onedrive.bin'); this.base = base; this.t = null; this.busy = null; this.lastLogin = 0; this.warned = false; }
  // Token aus der Datei (gemeinsam für Word, Excel, PowerPoint). null, wenn keine da ist oder sie sich hier nicht lesen lässt.
  read() {
    let raw; try { raw = fs.readFileSync(this.file); } catch { return null; }
    try { return JSON.parse(raw[0] === 0x7b ? raw.toString('utf8') : safeStorage.decryptString(raw)); }
    catch (e) {
      if (!this.warned) { this.warned = true; let be = ''; try { be = safeStorage.getSelectedStorageBackend(); } catch {} log('OneDrive: Token-Datei nicht lesbar', be, e.message); }
      return null;
    }
  }
  load() { if (!this.t) this.t = this.read(); return this.t; }
  save(t) {
    this.t = t;
    const txt = JSON.stringify(t);
    let data = Buffer.from(txt);
    try { if (!process.env.TAPEO_PLAIN && safeStorage.isEncryptionAvailable()) data = safeStorage.encryptString(txt); } catch {}
    // Klappt das Schreiben nicht, gilt das Token trotzdem, solange dieses Programm läuft.
    try { const tmp = this.file + '.' + process.pid; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, this.file); }
    catch (e) { log('OneDrive: Token nicht gespeichert', e.message); }
  }
  clear() { this.t = null; try { fs.unlinkSync(this.file); } catch {} }
  async post(body) {
    const id = clientId(this.base);
    const r = await net.fetch(AUTH + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, scope: SCOPE, ...body }).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) { const e = new Error(j.error_description || j.error || 'Token: HTTP ' + r.status); e.code = j.error; throw e; }
    this.save({ access: j.access_token, refresh: j.refresh_token || (this.t && this.t.refresh), exp: Date.now() + Math.max(60, (j.expires_in || 3600) - 120) * 1000, client: id });
    return this.t.access;
  }
  // Gilt das Zugangstoken als abgelaufen (Graph sagte 401)?
  // Das Token merken, damit es auch aus der Datei nicht wieder als gültig gilt.
  expire() { if (this.t) { this.bad = this.t.access; this.save({ ...this.t, exp: 0 }); } }
  // Gültiges Zugangstoken. Das Anmeldefenster nur mit interactive (Datei öffnen, nach einer Rückfrage), nie aus dem
  // Abgleich im Hintergrund heraus.
  async get(interactive = false) {
    if (this.busy) {
      // Läuft gerade ein stiller Versuch und hier darf gefragt werden: danach selbst fragen.
      if (!interactive) return this.busy;
      try { return await this.busy; } catch {}
    }
    const parent = this.parent && !this.parent.isDestroyed() ? this.parent : null;
    this.busy = (async () => {
      const id = clientId(this.base);
      const mem = this.t && this.t.client === id ? this.t : null;
      const ok = x => x && x.access && x.exp > Date.now() && x.access !== this.bad;
      if (ok(mem)) return mem.access;
      // Abgelaufen oder keins: vielleicht hat eine andere App (Word/Excel) schon erneuert, also die Datei lesen.
      // Ist sie hier nicht lesbar oder älter, gilt das eigene (Seb, 26.11.2026: sonst neue Anmeldung bei jedem Abgleich).
      let t = this.read();
      if (t && t.client !== id) { log('OneDrive: Token für andere Anwendungs-ID, verworfen'); this.clear(); t = null; }
      if (!t || (mem && (mem.exp || 0) > (t.exp || 0))) t = mem;
      this.t = t;
      if (ok(t)) return t.access;
      if (t && t.refresh) {
        try { return await this.post({ grant_type: 'refresh_token', refresh_token: t.refresh }); }
        catch (e) { log('OneDrive: Erneuern fehlgeschlagen:', e.code || '', e.message); }
      }
      if (!interactive) throw loginErr('Bei Microsoft neu anmelden', 'login');
      if (Date.now() - this.lastLogin < LOGIN_GAP) { log('OneDrive: Anmeldung eben erst erfolgt, kein zweites Fenster'); throw loginErr('Die Anmeldung bei Microsoft hat gerade nicht geklappt. Bitte gleich noch einmal versuchen.', 'login_loop'); }
      if (this.onLogin) this.onLogin();
      log('OneDrive: Anmeldefenster');
      try { return await this.login(parent); } finally { this.lastLogin = Date.now(); }
    })().finally(() => { this.busy = null; });
    return this.busy;
  }
  // Anmeldung mit PKCE in einem Fenster; Microsoft leitet am Ende auf http://localhost/?code=… um,
  // das Fenster fängt die Umleitung ab, bevor sie geladen wird (kein lokaler Server nötig).
  login(parent) {
    const verifier = b64u(crypto.randomBytes(48));
    const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
    const state = b64u(crypto.randomBytes(16));
    const url = AUTH + '/authorize?' + new URLSearchParams({ client_id: clientId(this.base), response_type: 'code', redirect_uri: REDIRECT,
      response_mode: 'query', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' });
    return new Promise((ok, fail) => {
      // Als Kind des Dokument-Fensters, damit es nicht dahinter verschwindet (Seb, 25.11.2026: Word hing bei
      // „Wird vorbereitet“, die Zustimmung lag unbemerkt als eigenes Fenster in der Taskleiste).
      const win = new BrowserWindow({ width: 540, height: 720, title: 'Tapeo – mit OneDrive verbinden', autoHideMenuBar: true, show: false,
        ...(parent ? { parent } : {}), webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'consent', 'preload.js') } });
      win.on('page-title-updated', e => e.preventDefault());
      win.once('ready-to-show', () => { win.show(); win.focus(); });
      let done = false;
      // Beim allerersten Mal erklärt tapeo vorher in eigenen Worten, was gleich passiert (Seb, 26.11.2026:
      // „ein tapeo-Popup, das kompakt erklärt, was hier gerade passiert“). Danach direkt zu Microsoft.
      const seen = path.join(this.base, 'onedrive-intro');
      const intro = !fs.existsSync(seen) && (!process.env.TAPEO_TEST_MSLOGIN || process.env.TAPEO_TEST_INTRO);
      const onIntro = (e, what) => {
        if (win.isDestroyed() || e.sender !== win.webContents) return;
        if (what === 'go') { ipcMain.removeListener('consent', onIntro); try { fs.writeFileSync(seen, ''); } catch {} log('OneDrive: Erklärung gelesen, weiter zu Microsoft'); win.loadURL(url); }
        else if (what === 'cancel') win.close();
        else if (what === 'more') shell.openExternal('https://tapaint.app/tapeo/faq#onedrive');
      };
      win.on('closed', () => ipcMain.removeListener('consent', onIntro));
      const catchUrl = (e, u) => {
        let x; try { x = new URL(u); } catch { return; }
        if (x.protocol !== 'http:' || x.hostname !== 'localhost' || x.port) return;
        e.preventDefault(); done = true;
        const q = new URL(u).searchParams;
        setImmediate(() => { if (!win.isDestroyed()) win.destroy(); });
        if (q.get('state') !== state) return fail(new Error('Anmeldung: falscher state'));
        if (!q.get('code')) return fail(new Error(q.get('error_description') || q.get('error') || 'Anmeldung abgebrochen'));
        this.post({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: verifier }).then(ok, fail);
      };
      win.webContents.on('will-redirect', catchUrl);
      win.webContents.on('will-navigate', catchUrl);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.on('closed', () => { if (!done) fail(Object.assign(new Error('Anmeldung abgebrochen'), { code: 'cancel' })); });
      if (intro) { ipcMain.on('consent', onIntro); win.loadFile(path.join(__dirname, 'consent', 'consent.html')); }
      else win.loadURL(url);
    });
  }
}

// ---------- Graph ----------
class Graph {
  constructor(tokens) { this.tokens = tokens; }
  // ask: darf dafür das Anmeldefenster kommen (nur beim Öffnen einer Datei)?
  async req(method, u, { body, headers = {}, raw = false, auth = true, ask = false } = {}) {
    for (let i = 0; i < 2; i++) {
      const h = { ...headers };
      if (auth) h.authorization = 'Bearer ' + await this.tokens.get(ask);
      const r = await net.fetch(u.startsWith('http') ? u : GRAPH + u, { method, headers: h, body });
      if (r.status === 401 && auth && i === 0) { this.tokens.expire(); continue; }
      if (raw) return r;
      if (r.status === 204) return null;
      const j = await r.json().catch(() => null);
      if (!r.ok) { const e = new Error((j && j.error && j.error.message) || 'Graph: HTTP ' + r.status); e.status = r.status; throw e; }
      return j;
    }
  }
  pathUrl(p) { return '/me/drive/root:/' + p.split('/').map(encodeURIComponent).join('/'); }
  // Hochladen; bis 4 MB in einem Stück, sonst über eine Upload-Sitzung in Teilen.
  async upload(remote, file, ask = false) {
    const buf = fs.readFileSync(file);
    if (buf.length <= 4 * 1024 * 1024) {
      return this.req('PUT', this.pathUrl(remote) + ':/content?@microsoft.graph.conflictBehavior=replace', { body: buf, headers: { 'content-type': 'application/octet-stream' }, ask });
    }
    const s = await this.req('POST', this.pathUrl(remote) + ':/createUploadSession', { body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }), headers: { 'content-type': 'application/json' }, ask });
    const CH = 320 * 1024 * 20; // Vielfaches von 320 KiB
    let res = null;
    for (let o = 0; o < buf.length; o += CH) {
      const part = buf.subarray(o, Math.min(o + CH, buf.length));
      const r = await net.fetch(s.uploadUrl, { method: 'PUT', body: part, headers: { 'content-range': `bytes ${o}-${o + part.length - 1}/${buf.length}` } });
      if (!r.ok && r.status !== 202) throw new Error('Hochladen: HTTP ' + r.status);
      if (r.status === 200 || r.status === 201) res = await r.json();
    }
    return res;
  }
  item(id) { return this.req('GET', `/me/drive/items/${id}?$select=id,name,cTag,eTag,size,webUrl,lastModifiedDateTime`); }
  children(id) { return this.req('GET', `/me/drive/items/${id}/children?$select=id,name,cTag,size,webUrl,lastModifiedDateTime`); }
  async download(id) {
    const r = await this.req('GET', `/me/drive/items/${id}/content`, { raw: true });
    if (!r.ok) throw new Error('Herunterladen: HTTP ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  del(id) { return this.req('DELETE', `/me/drive/items/${id}`); }
}

// ---------- Eine geöffnete Datei ----------
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const stamp = f => { try { const s = fs.statSync(f); return s.size + ':' + Math.round(s.mtimeMs); } catch { return null; } };
function freeName(dir, base, ext) {
  let f = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${base} ${i}${ext}`);
  return f;
}
// Atomar ersetzen: neben die Datei schreiben, dann umbenennen. Rechte bleiben.
function replaceFile(file, buf) {
  let mode = 0o644; try { mode = fs.statSync(file).mode & 0o777; } catch {}
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.tapeo-' + process.pid);
  fs.writeFileSync(tmp, buf, { mode }); fs.renameSync(tmp, file);
}

class Session {
  constructor({ file, graph, base, notify }) {
    this.file = path.resolve(file); this.graph = graph; this.base = base; this.notify = notify || (() => {});
    this.type = typeOf(this.file); this.app = this.type ? this.type.app : 'word';
    this.target = this.file; this.item = null; this.folder = null; this.timer = null; this.closed = false; this.seen = new Set();
  }
  get label() { return APP_NAME[this.app] || 'Office'; }
  // Hochladen und die Adresse zum Öffnen liefern.
  async start() {
    const key = sha(Buffer.from(this.file)).slice(0, 10);
    const name = path.basename(this.file);
    this.item = await this.graph.upload(`Tapeo/${key}/${name}`, this.file, true);
    if (!this.item || !this.item.id) throw new Error('Hochladen ohne Antwort');
    this.folder = this.item.parentReference && this.item.parentReference.id;
    // Fenster schon zu, während hochgeladen wurde: Kopie gleich wieder weg.
    if (this.closed) { await this.graph.del(this.folder || this.item.id).catch(() => {}); throw Object.assign(new Error('abgebrochen'), { code: 'cancel' }); }
    this.cTag = this.item.cTag;
    this.local = stamp(this.file);
    this.hash = sha(fs.readFileSync(this.file));
    try { if (this.folder) for (const c of (await this.graph.children(this.folder)).value || []) this.seen.add(c.id); } catch {}
    log('OneDrive: hochgeladen', name, '→', this.item.id);
    this.timer = setInterval(() => this.poll().catch(e => this.pollFailed(e)), POLL);
    return this.item.webUrl;
  }
  // Im Hintergrund nie das Anmeldefenster: einmal melden, neu angemeldet wird erst auf Zutun (Fenster wieder im
  // Vordergrund, Schließen) über relogin().
  pollFailed(e) {
    if (e.code === 'login') { if (!this.authLost) { this.authLost = true; log('OneDrive: Abgleich braucht neue Anmeldung'); if (this.onAuthLost) this.onAuthLost(); } return; }
    log('OneDrive: Abgleich', e.message);
  }
  async relogin() {
    if (!this.authLost) return true;
    try { await this.graph.tokens.get(true); this.authLost = false; log('OneDrive: wieder angemeldet'); return true; }
    catch (e) { log('OneDrive: neue Anmeldung', e.code || '', e.message); return false; }
  }
  // Neueren Stand aus OneDrive holen.
  async poll() {
    if (this.polling || !this.item) return; this.polling = true;
    try {
      const it = await this.graph.item(this.item.id);
      if (it.cTag !== this.cTag) {
        const buf = await this.graph.download(it.id);
        this.cTag = it.cTag;
        if (sha(buf) !== this.hash) this.takeIn(buf);
      }
      // Umgewandelte Fassung alter Formate (z. B. Brief.doc → Brief.docx) erscheint als neue Datei im Ordner.
      if (this.type && this.type.old && this.folder) {
        const stem = path.basename(this.file, path.extname(this.file)).toLowerCase();
        for (const c of (await this.graph.children(this.folder)).value || []) {
          if (this.seen.has(c.id) || c.id === this.item.id) continue;
          if (path.basename(c.name, path.extname(c.name)).toLowerCase() !== stem || !typeOf(c.name)) continue;
          this.seen.add(c.id);
          const out = freeName(path.dirname(this.file), path.basename(c.name, path.extname(c.name)), path.extname(c.name));
          log('OneDrive: umgewandelt zu', c.name, '→', out);
          this.notify('Umgewandelt', `Office hat eine neue Datei angelegt: ${path.basename(out)}. Die alte bleibt unverändert.`, out);
          this.item = c; this.cTag = null; this.target = out; this.local = null; this.hash = '';
          this.type = typeOf(c.name);
          await this.pollAgain();
        }
      }
    } finally { this.polling = false; }
  }
  async pollAgain() { this.polling = false; return this.poll(); }
  takeIn(buf) {
    const now = stamp(this.target);
    // Wurde die Datei auf der Platte inzwischen von woanders geändert? Dann nichts überschreiben.
    if (this.local !== null && now !== null && now !== this.local) {
      const ext = path.extname(this.target);
      const out = freeName(path.dirname(this.target), `${path.basename(this.target, ext)} (aus ${this.label})`, ext);
      log('OneDrive: lokale Datei geändert, lege daneben', out);
      this.notify('Datei wurde auch hier geändert', `Nichts überschrieben. Der Stand aus ${this.label} liegt daneben: ${path.basename(out)}`, out);
      this.target = out; this.local = null;
    }
    replaceFile(this.target, buf);
    this.local = stamp(this.target); this.hash = sha(buf);
    log('OneDrive: Stand übernommen →', this.target);
  }
  // Fenster zu: letzten Stand holen, Kopie in OneDrive löschen (Papierkorb).
  async finish() {
    if (this.closed) return; this.closed = true;
    clearInterval(this.timer);
    if (!this.item) return;
    let ok = true;
    // Anmeldung unterwegs verloren: jetzt einmal fragen, sonst ginge der letzte Stand verloren.
    if (this.authLost) await this.relogin();
    // Office speichert beim Schließen manchmal noch kurz nach: zweimal schauen.
    for (const wait of [0, 2500]) {
      await new Promise(r => setTimeout(r, wait));
      try { this.polling = false; await this.poll(); } catch (e) { ok = false; log('OneDrive: letzter Abgleich', e.message); }
    }
    if (!ok) { this.notify('Nicht alles abgeholt', `Die Arbeitskopie bleibt in OneDrive unter „Tapeo“, damit nichts verloren geht.`); return; }
    try { await this.graph.del(this.folder || this.item.id); log('OneDrive: Arbeitskopie gelöscht'); }
    catch (e) { log('OneDrive: Löschen', e.message); }
  }
}

module.exports = { TYPES, typeOf, mimesFor, clientId, builtIn, GUID, Tokens, Graph, Session, replaceFile, APP_NAME };
