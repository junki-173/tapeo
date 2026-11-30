// Lokale Office-Dateien per Doppelklick in Word, Excel oder PowerPoint im Web öffnen.
// Die Datei auf der Platte bleibt das Original, OneDrive ist nur die Werkbank, solange das Fenster offen ist:
//   1. tapeo lädt die Datei nach OneDrive /Tapeo/<Kennung>/<Name> (Kennung aus dem Pfad, damit gleich
//      benannte Dateien aus verschiedenen Ordnern sich nicht treffen) und öffnet sie im Office-Fenster.
//   2. Solange das Fenster offen ist, fragt tapeo alle paar Sekunden nach. Hat sich die Datei in OneDrive
//      geändert (cTag), holt es sie auf die Platte.
//   3. Hat sich in der Zwischenzeit auch die Datei auf der Platte geändert (anderes Programm), überschreibt
//      tapeo nichts: die OneDrive-Fassung kommt als „<Name> (aus Word).docx“ daneben, und alles Weitere dorthin.
//   4. Beim Schließen (Seb, 27.11.2026: „bei unvermitteltem Fenster schließen sollen alle Dateien gespeichert werden,
//      der OneDrive-Prozess dahinter muss berücksichtigt werden“): main.js versteckt das Fenster nur und schließt es
//      erst, wenn Office nichts mehr zu speichern hat (beforeunload). Danach fragt tapeo weiter nach, bis sich die
//      Datei in OneDrive QUIET lang nicht mehr ändert (Office schreibt nach dem Schließen oft noch nach), höchstens
//      FINISH_MAX. Die Arbeitskopie bleibt danach noch KEEP lang in OneDrive liegen: kommt in der Zeit noch eine Fassung,
//      holt tapeo sie nach (settle, im Launcher alle 5 min und bei jedem Öffnen), erst dann wird sie gelöscht
//      (landet im OneDrive-Papierkorb).
//   5. Merkliste <BASE>/onedrive-open/<Kennung>.json je geöffneter Datei (Stand, Prozess): stürzt tapeo ab oder geht
//      der Rechner aus, holt der nächste Start (Launcher oder dieselbe Datei wieder öffnen) den letzten Stand nach.
//   6. Dieselbe Datei wieder öffnen, solange die Arbeitskopie noch liegt (Seb, 28.11.2026: „Probleme, wenn man Dateien
//      zu schnell mit X schließt und danach wieder öffnet“): erst eine späte Fassung holen, dann mit DERSELBEN Kopie
//      weitermachen (resume), nichts löschen, nichts neu hochladen. Speichert Office noch nach, landet es in genau der
//      Datei, die wieder offen ist. Nur wenn die Datei auf der Platte inzwischen woanders geändert wurde, wird sie über
//      die Kopie hochgeladen (ersetzen, nicht löschen).
//   7. Gelöscht wird die Kopie erst KEEP nach dem Schließen UND wenn sie DEL_QUIET lang unverändert ist; meldet OneDrive
//      sie als gesperrt (Office-Sitzung noch offen, 423/409), bleibt sie bis zum nächsten Versuch.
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
const { t: tr, N } = require('./i18n');

// Anwendungs-ID (Client) der App-Registrierung „Tapeo“. Nicht geheim.
// Leer = noch nicht eingerichtet; dann gilt, was im Launcher eingetragen ist (config.json "msClientId").
const CLIENT_ID = 'edd2c28c-65e9-4949-b4a2-69d889ee8fac';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE = 'Files.ReadWrite User.Read offline_access';
const AUTH = process.env.TAPEO_TEST_MSLOGIN || 'https://login.microsoftonline.com/common/oauth2/v2.0';
const GRAPH = process.env.TAPEO_TEST_GRAPH || 'https://graph.microsoft.com/v1.0';
const REDIRECT = 'http://localhost';
const POLL = +(process.env.TAPEO_TEST_POLL || 4000);
const envMs = (n, d) => { const v = process.env[n]; return v !== undefined && v !== '' && isFinite(+v) ? +v : d; };
// Nach dem Schließen: so lange ohne neue Fassung in OneDrive, dann gilt die Datei als fertig (höchstens FINISH_MAX).
const QUIET = envMs('TAPEO_TEST_QUIET', 10000);
const FINISH_MAX = envMs('TAPEO_TEST_FINISH_MAX', 120000);
// So lange bleibt die Arbeitskopie nach dem Schließen in OneDrive, falls Office noch spät speichert.
const KEEP = envMs('TAPEO_TEST_KEEP', 15 * 60e3);
// Gelöscht wird die Arbeitskopie erst, wenn sie in OneDrive so lange unverändert ist (Office schreibt nicht mehr hinein).
const DEL_QUIET = envMs('TAPEO_TEST_DEL_QUIET', 10 * 60e3);
const wait = ms => new Promise(r => setTimeout(r, ms));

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
      if (!interactive) throw loginErr(tr('Bei Microsoft neu anmelden'), 'login');
      if (Date.now() - this.lastLogin < LOGIN_GAP) { log('OneDrive: Anmeldung eben erst erfolgt, kein zweites Fenster'); throw loginErr(tr('Die Anmeldung bei Microsoft hat gerade nicht geklappt. Bitte gleich noch einmal versuchen.'), 'login_loop'); }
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
      const win = new BrowserWindow({ width: 540, height: 720, title: tr('Tapeo – mit OneDrive verbinden'), autoHideMenuBar: true, show: false,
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
        else if (what === 'more') shell.openExternal('https://tapaint.app/faq#onedrive');
      };
      win.on('closed', () => ipcMain.removeListener('consent', onIntro));
      const catchUrl = (e, u) => {
        let x; try { x = new URL(u); } catch { return; }
        if (x.protocol !== 'http:' || x.hostname !== 'localhost' || x.port) return;
        e.preventDefault(); done = true;
        const q = new URL(u).searchParams;
        setImmediate(() => { if (!win.isDestroyed()) win.destroy(); });
        if (q.get('state') !== state) return fail(new Error('Anmeldung: falscher state'));
        if (!q.get('code')) return fail(new Error(q.get('error_description') || q.get('error') || tr('Anmeldung abgebrochen')));
        this.post({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: verifier }).then(ok, fail);
      };
      win.webContents.on('will-redirect', catchUrl);
      win.webContents.on('will-navigate', catchUrl);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.on('closed', () => { if (!done) fail(Object.assign(new Error(tr('Anmeldung abgebrochen')), { code: 'cancel' })); });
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

// Stand in die Datei übernehmen; wurde sie inzwischen von woanders geändert, nichts überschreiben, sondern daneben legen.
// o: { target, local } wird angepasst. Gibt den geschriebenen Pfad zurück.
function writeBack(o, buf, label, notify) {
  const now = stamp(o.target);
  if (o.local != null && now !== null && now !== o.local) {
    const ext = path.extname(o.target);
    const out = freeName(path.dirname(o.target), tr('{0} (aus {1})', path.basename(o.target, ext), label), ext);
    log('OneDrive: lokale Datei geändert, lege daneben', out);
    notify(tr('Datei wurde auch hier geändert'), tr('Nichts überschrieben. Der Stand aus {0} liegt daneben: {1}', label, path.basename(out)), out);
    o.target = out; o.local = null;
  }
  replaceFile(o.target, buf);
  o.local = stamp(o.target); o.hash = sha(buf);
  return o.target;
}

// ---------- Merkliste offener Dateien (überlebt Absturz und Ausschalten) ----------
const keyOf = file => sha(Buffer.from(path.resolve(file))).slice(0, 10);
const jdir = base => path.join(base, 'onedrive-open');
const jfile = (base, key) => path.join(jdir(base), key + '.json');
function jRead(base, key) { try { return JSON.parse(fs.readFileSync(jfile(base, key), 'utf8')); } catch { return null; } }
function jWrite(base, key, o) {
  try {
    fs.mkdirSync(jdir(base), { recursive: true });
    const f = jfile(base, key), tmp = f + '.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(tmp, f);
  } catch (e) { log('OneDrive: Merkliste', e.message); }
}
function jDel(base, key) { try { fs.unlinkSync(jfile(base, key)); } catch {} }
function jKeys(base) { try { return fs.readdirSync(jdir(base)).filter(f => /^[0-9a-f]{10}\.json$/.test(f)).map(f => f.slice(0, 10)); } catch { return []; } }
const pending = base => jKeys(base).length > 0;
// Gehört der Eintrag einem Prozess, der noch läuft? Prozessnummer + Startzeit + Boot-Kennung (Nummern werden wiederverwendet).
const readT = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } };
const BOOT = readT('/proc/sys/kernel/random/boot_id');
const startOf = pid => { const st = readT(`/proc/${pid}/stat`); if (!st) return null; return st.slice(st.lastIndexOf(')') + 2).split(' ')[19] || null; };
const ME = { pid: process.pid, start: startOf(process.pid), boot: BOOT };
const alive = w => !!(w && w.pid && w.boot === BOOT && startOf(w.pid) === w.start);
// Sperre je Datei, damit Launcher und App nicht gleichzeitig nachholen (sonst zweimal geschrieben, zweimal „daneben“).
function lock(base, key) {
  const f = path.join(jdir(base), key + '.lock');
  for (let i = 0; i < 2; i++) {
    try { fs.mkdirSync(jdir(base), { recursive: true }); fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return () => { try { fs.unlinkSync(f); } catch {} }; }
    catch { try { if (Date.now() - fs.statSync(f).mtimeMs > 120000) { fs.unlinkSync(f); continue; } } catch { continue; } return null; }
  }
  return null;
}
const labelOf = f => APP_NAME[(typeOf(f) || {}).app] || 'Office';

// Arbeitskopie einer früher geöffneten Datei abschließen: späte Fassung holen, nach KEEP (oder mit force) löschen.
// Nie bei Dateien, die gerade in einem laufenden tapeo offen sind. ask: darf das Anmeldefenster kommen.
// Ergebnis: 'none' | 'busy' | 'kept' | 'done' | 'gone' | 'error'
async function settle(base, graph, key, { force = false, ask = false, notify = () => {} } = {}) {
  let o = jRead(base, key); if (!o) return 'none';
  if (o.state !== 'closed' && alive(o.owner) && !(o.owner.pid === ME.pid && force)) return 'busy';
  const unlock = lock(base, key); if (!unlock) return 'busy';
  try {
    o = jRead(base, key); if (!o) return 'none';
    let it;
    try { it = await graph.req('GET', `/me/drive/items/${o.id}?$select=id,name,cTag,lastModifiedDateTime`, { ask }); }
    catch (e) {
      if (e.status === 404) { jDel(base, key); log('OneDrive: Arbeitskopie schon weg', path.basename(o.target)); return 'gone'; }
      log('OneDrive: nachholen', path.basename(o.target), e.code || e.status || '', e.message); return 'error';
    }
    if (o.state !== 'closed') { o.state = 'closed'; o.closedAt = Date.now(); log('OneDrive: übrig von früher (tapeo lief nicht mehr)', path.basename(o.target)); }
    if (it.cTag !== o.cTag) {
      const r = await graph.req('GET', `/me/drive/items/${o.id}/content`, { raw: true, ask });
      if (!r.ok) { log('OneDrive: nachholen, Herunterladen HTTP', r.status); jWrite(base, key, o); return 'error'; }
      const buf = Buffer.from(await r.arrayBuffer());
      o.cTag = it.cTag;
      if (sha(buf) !== o.hash) {
        const out = writeBack(o, buf, labelOf(o.target), notify);
        log('OneDrive: späte Fassung nachgeholt →', out);
        if (!force) notify(tr('Nachgeholt: {0}', path.basename(out)), tr('{0} hatte nach dem Schließen noch gespeichert. Die Datei ist jetzt auf dem neuesten Stand.', labelOf(o.target)), out);
      }
    }
    jWrite(base, key, o);
    if (!force && Date.now() - (o.closedAt || 0) < KEEP) return 'kept';
    // Hat Office die Kopie eben noch geändert, noch nicht löschen.
    const mod = Date.parse(it.lastModifiedDateTime || '') || 0;
    if (!force && mod && Date.now() - mod < DEL_QUIET) { log('OneDrive: Arbeitskopie eben noch geändert, bleibt', path.basename(o.target)); return 'kept'; }
    try { await graph.del(o.folder || o.id); log('OneDrive: Arbeitskopie gelöscht', path.basename(o.target)); }
    catch (e) {
      if (e.status === 423 || e.status === 409) { log('OneDrive: Arbeitskopie noch in Bearbeitung (gesperrt), bleibt', path.basename(o.target)); return 'kept'; }
      if (e.status !== 404) { log('OneDrive: Löschen', e.message); return 'error'; }
    }
    jDel(base, key);
    return 'done';
  } catch (e) { log('OneDrive: nachholen', e.code || '', e.message); return 'error'; }
  finally { unlock(); }
}
let settling = null;
// Alle offenen Einträge (Launcher alle 5 min, App beim Start). Nie interaktiv.
function settleAll(base, graph, opt = {}) {
  if (settling) return settling;
  settling = (async () => {
    const out = {};
    for (const k of jKeys(base)) { if (opt.skip && opt.skip.has(k)) continue; out[k] = await settle(base, graph, k, { ...opt, ask: false, force: false }); if (out[k] === 'error' && opt.stopOnError) break; }
    return out;
  })().finally(() => { settling = null; });
  return settling;
}

class Session {
  constructor({ file, graph, base, notify }) {
    this.file = path.resolve(file); this.graph = graph; this.base = base; this.notify = notify || (() => {});
    this.type = typeOf(this.file); this.app = this.type ? this.type.app : 'word';
    this.target = this.file; this.item = null; this.folder = null; this.timer = null; this.closed = false; this.seen = new Set();
    this.key = keyOf(this.file);
  }
  // Stand in die Merkliste (überlebt Absturz und Ausschalten).
  save(state = 'open') {
    if (!this.item) return;
    jWrite(this.base, this.key, { file: this.file, target: this.target, id: this.item.id, folder: this.folder, cTag: this.cTag, hash: this.hash,
      local: this.local, state, closedAt: state === 'closed' ? Date.now() : null, owner: ME });
  }
  get label() { return APP_NAME[this.app] || 'Office'; }
  // Hochladen und die Adresse zum Öffnen liefern.
  async start() {
    const key = this.key;
    const name = path.basename(this.file);
    // Liegt von früher noch eine Arbeitskopie (eben erst geschlossen, Absturz): damit weitermachen (resume).
    const prev = jRead(this.base, key);
    if (prev) { const url = await this.resume(prev); if (url) return url; }
    this.item = await this.graph.upload(`Tapeo/${key}/${name}`, this.file, true);
    if (!this.item || !this.item.id) throw new Error('Hochladen ohne Antwort');
    this.folder = this.item.parentReference && this.item.parentReference.id;
    // Fenster schon zu, während hochgeladen wurde: Kopie gleich wieder weg.
    if (this.closed) { await this.graph.del(this.folder || this.item.id).catch(() => {}); throw Object.assign(new Error('abgebrochen'), { code: 'cancel' }); }
    this.cTag = this.item.cTag;
    this.local = stamp(this.file);
    this.hash = sha(fs.readFileSync(this.file));
    try { if (this.folder) for (const c of (await this.graph.children(this.folder)).value || []) this.seen.add(c.id); } catch {}
    this.save();
    log('OneDrive: hochgeladen', name, '→', this.item.id);
    this.timer = setInterval(() => this.poll().catch(e => this.pollFailed(e)), POLL);
    return this.item.webUrl;
  }
  // Dieselbe Datei wieder geöffnet, solange ihre Arbeitskopie noch in OneDrive liegt. Liefert die Adresse zum Öffnen,
  // oder null, wenn neu hochgeladen werden soll (Kopie weg, oder die Datei auf der Platte wurde inzwischen geändert).
  async resume(o) {
    const fail = msg => { throw new Error(msg); };
    if (o.state !== 'closed' && alive(o.owner) && o.owner.pid !== ME.pid) fail(tr('Die Datei ist in einem anderen Tapeo-Fenster noch offen.'));
    // Nach einem Konflikt („… (aus Word)“) oder bei umgewandelten alten Formaten gehört die Kopie zu einer anderen
    // Datei: dann wie bisher abschließen (holen, aufräumen) und neu hochladen.
    if (path.resolve(o.file || '') !== this.file || path.resolve(o.target || '') !== this.file) {
      const r = await settle(this.base, this.graph, this.key, { force: true, ask: true, notify: this.notify });
      log('OneDrive: alte Arbeitskopie abgeschlossen:', r);
      if (r === 'error' || r === 'busy') fail(tr('Von der letzten Sitzung liegt noch eine Arbeitskopie in OneDrive, die sich gerade nicht abholen lässt. Bitte gleich noch einmal öffnen.'));
      return null;
    }
    const unlock = lock(this.base, this.key);
    if (!unlock) fail(tr('Tapeo räumt diese Datei gerade auf. Bitte gleich noch einmal öffnen.'));
    try {
      let it;
      try { it = await this.graph.req('GET', `/me/drive/items/${o.id}?$select=id,name,cTag,webUrl,lastModifiedDateTime,parentReference`, { ask: true }); }
      catch (e) { if (e.status === 404) { jDel(this.base, this.key); log('OneDrive: alte Arbeitskopie war schon weg'); return null; } throw e; }
      const st = { target: this.file, local: o.local, hash: o.hash };
      if (it.cTag !== o.cTag) {
        const buf = await this.graph.download(o.id);
        if (sha(buf) !== o.hash) { const out = writeBack(st, buf, this.label, this.notify); log('OneDrive: späte Fassung vor dem Öffnen geholt →', out); }
        else st.hash = sha(buf);
      }
      // Auf der Platte inzwischen woanders geändert (oder Konflikt eben): diese Fassung gilt, sie ersetzt die Kopie.
      if (st.target !== this.file || st.local == null || stamp(this.file) !== st.local) {
        jWrite(this.base, this.key, { ...o, cTag: it.cTag, state: 'closed' });
        log('OneDrive: Datei wurde inzwischen hier geändert, lade sie über die Arbeitskopie hoch');
        return null;
      }
      this.item = it; this.folder = o.folder || (it.parentReference && it.parentReference.id) || null;
      this.cTag = it.cTag; this.local = st.local; this.hash = st.hash;
      try { if (this.folder) for (const c of (await this.graph.children(this.folder)).value || []) this.seen.add(c.id); } catch {}
      if (this.closed) throw Object.assign(new Error('abgebrochen'), { code: 'cancel' });
      this.save();
      log('OneDrive: Arbeitskopie weiterverwendet', path.basename(this.file), '→', it.id);
      this.timer = setInterval(() => this.poll().catch(e => this.pollFailed(e)), POLL);
      return it.webUrl;
    } finally { unlock(); }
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
        this.changed = Date.now();
        this.save(this.closed ? 'closing' : 'open');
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
          this.notify(tr('Umgewandelt'), tr('Office hat eine neue Datei angelegt: {0}. Die alte bleibt unverändert.', path.basename(out)), out);
          this.item = c; this.cTag = null; this.target = out; this.local = null; this.hash = '';
          this.type = typeOf(c.name);
          this.save(this.closed ? 'closing' : 'open');
          await this.pollAgain();
        }
      }
    } finally { this.polling = false; }
  }
  async pollAgain() { this.polling = false; return this.poll(); }
  takeIn(buf) {
    // Wurde die Datei auf der Platte inzwischen von woanders geändert? Dann nichts überschreiben (writeBack).
    writeBack(this, buf, this.label, this.notify);
    log('OneDrive: Stand übernommen →', this.target);
  }
  // Fenster zu: so lange nachfragen, bis sich in OneDrive QUIET lang nichts mehr tut (Office speichert nach dem
  // Schließen oft noch), höchstens FINISH_MAX. Die Arbeitskopie bleibt danach noch mindestens KEEP lang liegen (settle).
  // quick: der Rechner fährt herunter, nur kurz warten; den Rest holt der nächste Start.
  async finish({ quick = false } = {}) {
    if (this.closed) return; this.closed = true;
    clearInterval(this.timer);
    if (!this.item) return;
    // Anmeldung unterwegs verloren: jetzt einmal fragen, sonst ginge der letzte Stand verloren.
    if (this.authLost && !quick) await this.relogin();
    const name = path.basename(this.target), t0 = Date.now(), quiet = quick ? Math.min(QUIET, 3000) : QUIET, max = quick ? Math.min(FINISH_MAX, 8000) : FINISH_MAX;
    this.save('closing');
    log('OneDrive: Fenster zu, warte auf die letzte Fassung von', name);
    let errs = 0, last = t0, n = 0;
    this.changed = 0;
    for (;;) {
      try { this.polling = false; await this.poll(); errs = 0; n++; }
      catch (e) { errs++; log('OneDrive: letzter Abgleich', e.code || '', e.message); }
      if (this.changed > last) last = this.changed;
      if (errs >= 3 || Date.now() - t0 >= max || (n && Date.now() - last >= quiet)) break;
      if (this.quick && !quick) return this.finishQuick();
      await wait(Math.min(2000, POLL));
    }
    this.save('closed');
    if (errs) { this.notify(tr('Nicht alles abgeholt'), tr('{0}: die Arbeitskopie bleibt in OneDrive unter „Tapeo“. tapeo holt den Rest später von selbst.', path.basename(this.target))); return; }
    log('OneDrive: fertig nach', Math.round((Date.now() - t0) / 1000), 's' + (last > t0 ? ', zuletzt geändert nach ' + Math.round((last - t0) / 1000) + ' s' : ', nichts mehr geändert'));
    if (KEEP > 0) return log('OneDrive: Arbeitskopie bleibt noch', Math.round(KEEP / 60000), 'min für späte Änderungen');
    try { await this.graph.del(this.folder || this.item.id); jDel(this.base, this.key); log('OneDrive: Arbeitskopie gelöscht'); }
    catch (e) { log('OneDrive: Löschen', e.message); }
  }
  // Herunterfahren, während noch gewartet wird: abkürzen.
  async finishQuick() { this.save('closed'); log('OneDrive: abgekürzt (Herunterfahren), Rest beim nächsten Start'); }
}

module.exports = { TYPES, typeOf, mimesFor, clientId, builtIn, GUID, Tokens, Graph, Session, replaceFile, APP_NAME, settle, settleAll, pending, keyOf };
