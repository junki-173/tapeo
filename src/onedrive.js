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
const { BrowserWindow, safeStorage, net } = require('electron');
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
class Tokens {
  constructor(base) { this.file = path.join(base, 'onedrive.bin'); this.base = base; this.t = null; this.busy = null; }
  load() {
    if (this.t) return this.t;
    try {
      const raw = fs.readFileSync(this.file);
      const txt = raw[0] === 0x7b ? raw.toString('utf8') : safeStorage.decryptString(raw);
      this.t = JSON.parse(txt);
    } catch { this.t = null; }
    return this.t;
  }
  save(t) {
    this.t = t;
    const txt = JSON.stringify(t);
    let data = Buffer.from(txt);
    try { if (!process.env.TAPEO_PLAIN && safeStorage.isEncryptionAvailable()) data = safeStorage.encryptString(txt); } catch {}
    const tmp = this.file + '.' + process.pid;
    fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  clear() { this.t = null; try { fs.unlinkSync(this.file); } catch {} }
  async post(body) {
    const id = clientId(this.base);
    const r = await net.fetch(AUTH + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, scope: SCOPE, ...body }).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) { const e = new Error(j.error_description || j.error || 'Token: HTTP ' + r.status); e.code = j.error; throw e; }
    this.save({ access: j.access_token, refresh: j.refresh_token || (this.t && this.t.refresh), exp: Date.now() + (j.expires_in - 120) * 1000, client: id });
    return this.t.access;
  }
  // Gültiges Zugangstoken; nur wenn nötig das Anmeldefenster.
  async get(interactive = true) {
    const parent = this.parent && !this.parent.isDestroyed() ? this.parent : null;
    if (this.busy) return this.busy;
    this.busy = (async () => {
      // Eine andere App (Word/Excel) hat vielleicht schon erneuert: frisch lesen.
      this.t = null; const t = this.load();
      const id = clientId(this.base);
      if (t && t.client !== id) this.clear();
      else if (t && t.access && t.exp > Date.now()) return t.access;
      if (this.t && this.t.refresh) {
        try { return await this.post({ grant_type: 'refresh_token', refresh_token: this.t.refresh }); }
        catch (e) { log('OneDrive: Erneuern fehlgeschlagen:', e.message); }
      }
      if (!interactive) throw new Error('nicht angemeldet');
      if (this.onLogin) this.onLogin();
      return this.login(parent);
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
      const win = new BrowserWindow({ width: 520, height: 700, title: 'Tapeo – mit OneDrive verbinden', autoHideMenuBar: true,
        ...(parent ? { parent } : {}), webPreferences: { contextIsolation: true, sandbox: true } });
      win.on('page-title-updated', e => e.preventDefault());
      win.once('ready-to-show', () => { win.show(); win.focus(); });
      let done = false;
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
      win.loadURL(url);
    });
  }
}

// ---------- Graph ----------
class Graph {
  constructor(tokens) { this.tokens = tokens; }
  async req(method, u, { body, headers = {}, raw = false, auth = true } = {}) {
    for (let i = 0; i < 2; i++) {
      const h = { ...headers };
      if (auth) h.authorization = 'Bearer ' + await this.tokens.get();
      const r = await net.fetch(u.startsWith('http') ? u : GRAPH + u, { method, headers: h, body });
      if (r.status === 401 && auth && i === 0) { const t = this.tokens.load(); if (t) { t.exp = 0; this.tokens.save(t); } continue; }
      if (raw) return r;
      if (r.status === 204) return null;
      const j = await r.json().catch(() => null);
      if (!r.ok) { const e = new Error((j && j.error && j.error.message) || 'Graph: HTTP ' + r.status); e.status = r.status; throw e; }
      return j;
    }
  }
  pathUrl(p) { return '/me/drive/root:/' + p.split('/').map(encodeURIComponent).join('/'); }
  // Hochladen; bis 4 MB in einem Stück, sonst über eine Upload-Sitzung in Teilen.
  async upload(remote, file) {
    const buf = fs.readFileSync(file);
    if (buf.length <= 4 * 1024 * 1024) {
      return this.req('PUT', this.pathUrl(remote) + ':/content?@microsoft.graph.conflictBehavior=replace', { body: buf, headers: { 'content-type': 'application/octet-stream' } });
    }
    const s = await this.req('POST', this.pathUrl(remote) + ':/createUploadSession', { body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }), headers: { 'content-type': 'application/json' } });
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
    this.item = await this.graph.upload(`Tapeo/${key}/${name}`, this.file);
    if (!this.item || !this.item.id) throw new Error('Hochladen ohne Antwort');
    this.folder = this.item.parentReference && this.item.parentReference.id;
    // Fenster schon zu, während hochgeladen wurde: Kopie gleich wieder weg.
    if (this.closed) { await this.graph.del(this.folder || this.item.id).catch(() => {}); throw Object.assign(new Error('abgebrochen'), { code: 'cancel' }); }
    this.cTag = this.item.cTag;
    this.local = stamp(this.file);
    this.hash = sha(fs.readFileSync(this.file));
    try { if (this.folder) for (const c of (await this.graph.children(this.folder)).value || []) this.seen.add(c.id); } catch {}
    log('OneDrive: hochgeladen', name, '→', this.item.id);
    this.timer = setInterval(() => this.poll().catch(e => log('OneDrive: Abgleich', e.message)), POLL);
    return this.item.webUrl;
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
