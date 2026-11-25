// Updates und Programme (Seb, 23.11.2026: „wenn ich darüber Updates empfangen könnte und natürlich auch tapaint
// verwalten könnte. Will nicht immer mit Zips hantieren.“).
//
// Quelle ist dieselbe wie der Download-Knopf auf tapaint.app (src/download.js im Repo):
//   GET /download/info?app=tapeo   → { version, size, sha256, file }
//   GET /download/info             → dasselbe für tapaint
// tapeo selbst: nur in der AppImage-Fassung ($APPIMAGE). Die neue Datei wird neben die alte geladen,
// Größe und SHA-256 geprüft, ausführbar gemacht und per rename an ihre Stelle gesetzt. Laufende Fenster
// behalten die alte Fassung (das eingehängte Abbild bleibt offen), der nächste Start nimmt die neue.
// tapaint: als Programm in ~/Applications installieren, aktualisieren, entfernen. Danach öffnet die Kachel
// das Programm statt der Webseite (offline, Dateien per Doppelklick; tapaint richtet seinen Starter selbst ein).
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { net } = require('electron');
const { log } = require('./log');

const BASE_URL = () => (process.env.TAPEO_UPDATE_BASE || 'https://tapaint.app').replace(/\/$/, '');
const SRC = { tapeo: '/download/info?app=tapeo', tapaint: '/download/info' };
// Seb, 25.11.2026: Update kam erst nach Klick auf „Suchen“. Jetzt stündlich, nach dem Aufwachen aus dem Standby
// und beim Öffnen des Launchers (höchstens alle 5 min).
const CHECK_EVERY = 3600e3;
const NUDGE_GAP = 5 * 60e3;

// "0.1.42" > "0.1.9"; fehlende Stellen zählen 0.
function newer(a, b) {
  const p = v => String(v || '0').split(/[.+-]/).map(x => parseInt(x, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

const appsDir = () => process.env.TAPEO_TEST_DATA ? path.join(process.env.TAPEO_TEST_DATA, 'Applications') : path.join(os.homedir(), 'Applications');

class Updater {
  constructor({ base, version, onChange }) {
    this.base = base; this.version = version; this.onChange = onChange || (() => {});
    this.file = path.join(base, 'installed.json');
    this.inst = {}; try { this.inst = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch {}
    // Je Programm: { latest, busy: 'download'|'check', pct, ready, error }
    this.st = { tapeo: {}, tapaint: {} };
    this.timer = null;
  }
  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.inst, null, 1)); } catch (e) { log('installed.json:', e.message); } }
  set(id, o) { this.st[id] = { ...this.st[id], ...o }; this.onChange(); }

  // Pfad des eigenen AppImage, sonst null (npm start, entpackte Fassung).
  self() { return process.env.APPIMAGE && fs.existsSync(process.env.APPIMAGE) ? process.env.APPIMAGE : null; }
  // Installiertes tapaint (nur das, was tapeo selbst installiert hat und noch da ist).
  tapaint() { const t = this.inst.tapaint; return t && t.path && fs.existsSync(t.path) ? t : null; }

  state() {
    const t = this.tapaint();
    return {
      tapeo: { version: this.version, canSelf: !!this.self(), ...this.st.tapeo },
      tapaint: { installed: !!t, version: t ? t.version : null, path: t ? t.path : null, ...this.st.tapaint },
    };
  }

  async info(id) {
    const r = await net.fetch(BASE_URL() + SRC[id], { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const m = await r.json();
    if (!m || !m.version || !m.size || !/^[0-9a-f]{64}$/.test(m.sha256 || '') || !/^\/download\/[\w.-]+$/.test(m.file || '')) throw new Error('unerwartete Antwort');
    return m;
  }

  // Lädt nach <ziel>.part im selben Ordner (gleiches Dateisystem, damit rename klappt), prüft, ersetzt.
  async fetchTo(id, m, target) {
    const dir = path.dirname(target);
    fs.mkdirSync(dir, { recursive: true });
    try { fs.accessSync(dir, fs.constants.W_OK); } catch { throw new Error('Keine Schreibrechte in ' + dir); }
    const tmp = path.join(dir, '.' + path.basename(target) + '.part');
    this.set(id, { busy: 'download', pct: 0, error: null });
    const r = await net.fetch(BASE_URL() + m.file, { cache: 'no-store' });
    if (!r.ok || !r.body) throw new Error('Download: HTTP ' + r.status);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(tmp, { mode: 0o755 });
    let got = 0, lastPct = -1;
    try {
      for await (const chunk of Readable.fromWeb(r.body)) {
        hash.update(chunk); got += chunk.length;
        if (got > m.size) throw new Error('Datei größer als angekündigt');
        if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok));
        const pct = Math.floor(got * 100 / m.size);
        if (pct !== lastPct && pct % 5 === 0) { lastPct = pct; this.set(id, { pct }); }
      }
      await new Promise((ok, no) => out.end(e => e ? no(e) : ok()));
      if (got !== m.size) throw new Error(`unvollständig (${got} von ${m.size} Byte)`);
      if (hash.digest('hex') !== m.sha256) throw new Error('Prüfsumme stimmt nicht');
      fs.chmodSync(tmp, 0o755);
      fs.renameSync(tmp, target);
    } catch (e) {
      out.destroy(); try { fs.unlinkSync(tmp); } catch {}
      throw e;
    }
  }

  // Sucht nach Neuem; mit auto=true wird es gleich geladen und eingesetzt.
  async check(auto) {
    for (const id of ['tapeo', 'tapaint']) {
      if (this.st[id].busy) continue;
      if (id === 'tapaint' && !this.tapaint()) { this.info(id).then(m => this.set(id, { latest: m && m.version })).catch(() => {}); continue; }
      this.set(id, { busy: 'check', error: null });
      try {
        const m = await this.info(id);
        const have = id === 'tapeo' ? (this.st.tapeo.ready || this.version) : this.tapaint().version;
        this.set(id, { busy: null, latest: m && m.version, checked: Date.now() });
        if (m && newer(m.version, have) && auto) await this.update(id, m);
      } catch (e) { log('Update-Suche', id, e.message); this.set(id, { busy: null, error: 'Keine Verbindung zu tapaint.app' }); }
    }
  }

  async update(id, m) {
    if (this.st[id].busy === 'download') return false;
    try {
      m = m || await this.info(id);
      if (!m) throw new Error('Noch keine Fassung zum Herunterladen');
      if (id === 'tapeo') {
        const me = this.self();
        if (!me) throw new Error('Nur in der AppImage-Fassung');
        await this.fetchTo(id, m, me);
        log('tapeo aktualisiert auf', m.version);
        this.set(id, { busy: null, ready: m.version, latest: m.version });
      } else {
        const cur = this.tapaint();
        const target = cur ? cur.path : path.join(appsDir(), 'tapaint-x86_64.AppImage');
        await this.fetchTo(id, m, target);
        this.inst.tapaint = { path: target, version: m.version, sha256: m.sha256, at: new Date().toISOString() };
        this.save();
        log('tapaint', cur ? 'aktualisiert auf' : 'installiert:', m.version, target);
        this.set(id, { busy: null, latest: m.version, fresh: !cur });
      }
      return true;
    } catch (e) {
      log('Update', id, e.message);
      this.set(id, { busy: null, pct: 0, error: e.message });
      return false;
    }
  }

  remove(id) {
    if (id !== 'tapaint') return;
    const t = this.tapaint();
    if (t) { try { fs.unlinkSync(t.path); } catch (e) { log('tapaint entfernen:', e.message); } }
    // Starter, Symbol und Dateizuordnung, die tapaint selbst angelegt hat.
    const share = process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    for (const f of ['applications/tapaint.desktop', 'thumbnailers/tapaint.thumbnailer']) { try { fs.unlinkSync(path.join(share, f)); } catch {} }
    delete this.inst.tapaint; this.save();
    this.set('tapaint', { fresh: false, error: null });
  }

  // Anlass von außen (Fenster geöffnet, Rechner aufgewacht): prüfen, wenn die letzte Suche ein paar Minuten her ist.
  nudge(auto) {
    if (Date.now() - (this.lastNudge || 0) < NUDGE_GAP) return;
    this.lastNudge = Date.now();
    this.check(auto);
  }

  start(auto) {
    clearInterval(this.timer);
    this.lastNudge = Date.now();
    try { require('electron').powerMonitor.on('resume', () => setTimeout(() => this.nudge(auto()), 20000)); } catch {}
    setTimeout(() => this.check(auto()), process.env.TAPEO_UPDATE_BASE ? 500 : 15000);
    this.timer = setInterval(() => this.check(auto()), CHECK_EVERY);
  }
}

// Für den App-Betrieb (ohne Updater-Objekt): Pfad des von tapeo installierten tapaint oder null.
function localTapaint(base) {
  try { const t = JSON.parse(fs.readFileSync(path.join(base, 'installed.json'), 'utf8')).tapaint; return t && t.path && fs.existsSync(t.path) ? t.path : null; } catch { return null; }
}
// Ein AppImage aus einem AppImage starten: die Variablen der eigenen Laufzeit nicht weitergeben.
// Umgebung für fremde Programme (tapaint): ohne Spuren von tapeos AppImage und Electron. Electron setzt für sich
// XDG_CURRENT_DESKTOP um (Original in ORIGINAL_XDG_CURRENT_DESKTOP) und unter X11 GDK_BACKEND; geerbt hängt das
// andere Programm am falschen Grafiksystem (Seb, 23.11.2026: tapaint aus tapeo weiß und eingefroren).
function cleanEnv() {
  const e = { ...process.env };
  if (e.ORIGINAL_XDG_CURRENT_DESKTOP) e.XDG_CURRENT_DESKTOP = e.ORIGINAL_XDG_CURRENT_DESKTOP;
  for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'CHROME_DESKTOP', 'ORIGINAL_XDG_CURRENT_DESKTOP', 'GDK_BACKEND', 'CHROME_WRAPPER', 'NO_AT_BRIDGE', 'GIO_LAUNCHED_DESKTOP_FILE', 'GIO_LAUNCHED_DESKTOP_FILE_PID']) delete e[k];
  for (const k of Object.keys(e)) if (/^(ELECTRON_|GOOGLE_API_KEY|TAPEO_)/.test(k) && k !== 'TAPEO_DEBUG') delete e[k];
  if (process.env.APPDIR && e.LD_LIBRARY_PATH) e.LD_LIBRARY_PATH = e.LD_LIBRARY_PATH.split(':').filter(p => p && !p.startsWith(process.env.APPDIR)).join(':') || undefined;
  if (e.LD_LIBRARY_PATH === undefined) delete e.LD_LIBRARY_PATH;
  return e;
}

module.exports = { Updater, newer, appsDir, localTapaint, cleanEnv };
