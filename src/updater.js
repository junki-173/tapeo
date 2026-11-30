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
const { spawn, spawnSync } = require('node:child_process');
const { net } = require('electron');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const BASE_URL = () => (process.env.TAPEO_UPDATE_BASE || 'https://tapaint.app').replace(/\/$/, '');
const SRC = { tapeo: '/download/info?app=tapeo', tapaint: '/download/info', deb: '/download/info?app=tapeo-deb', rpm: '/download/info?app=tapeo-rpm', pacman: '/download/info?app=tapeo-pacman' };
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

// Als Paket installiert (Seb, 26.11.2026: „auf möglichst allen Linux-Distros … out of the box“)? 'deb', 'rpm', 'pacman' oder null
// (AppImage, npm start, Paket einer Distribution wie AUR: dort aktualisiert die Paketverwaltung).
let pkgMemo;
function pkgKind() {
  if (process.env.TAPEO_TEST_PKG !== undefined) return process.env.TAPEO_TEST_PKG || null;
  if (pkgMemo !== undefined) return pkgMemo;
  pkgMemo = null;
  if (process.env.APPIMAGE) return pkgMemo;
  const exe = process.execPath;
  if (!/^\/(opt|usr)\//.test(exe)) return pkgMemo;
  try {
    if (fs.existsSync('/var/lib/dpkg/info/tapeo.list') && fs.readFileSync('/var/lib/dpkg/info/tapeo.list', 'utf8').includes(exe)) return (pkgMemo = 'deb');
  } catch {}
  // Arch, CachyOS, Manjaro: nur unser eigenes Paket (aus dem AUR aktualisiert die Paketverwaltung bzw. der AUR-Helfer).
  try {
    const r = spawnSync('pacman', ['-Qo', exe], { timeout: 4000, encoding: 'utf8' });
    if (r.status === 0) { if (/\btapeo \d/.test(r.stdout || '')) pkgMemo = 'pacman'; return pkgMemo; }
  } catch {}
  try { const r = spawnSync('rpm', ['-qf', exe], { timeout: 4000, stdio: 'ignore' }); if (r.status === 0) return (pkgMemo = 'rpm'); } catch {}
  return pkgMemo;
}
const has = cmd => (process.env.PATH || '').split(':').some(d => { try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; } });
// Befehl, der ein Paket mit der Paketverwaltung des Systems einspielt (fragt über pkexec nach dem Passwort).
function pkgInstallCmd(kind, file) {
  if (process.env.TAPEO_TEST_PKG_CMD) return [process.env.TAPEO_TEST_PKG_CMD, file];
  if (!has('pkexec')) return null;
  if (kind === 'deb') return has('apt-get') ? ['pkexec', 'apt-get', 'install', '-y', file] : has('dpkg') ? ['pkexec', 'dpkg', '-i', file] : null;
  if (kind === 'pacman') return has('pacman') ? ['pkexec', 'pacman', '-U', '--noconfirm', file] : null;
  if (has('dnf')) return ['pkexec', 'dnf', 'install', '-y', file];
  if (has('zypper')) return ['pkexec', 'zypper', '--non-interactive', 'install', '--allow-unsigned-rpm', file];
  if (has('rpm')) return ['pkexec', 'rpm', '-U', file];
  return null;
}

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
  pkg() { return this.self() ? null : pkgKind(); }
  // Installiertes tapaint (nur das, was tapeo selbst installiert hat und noch da ist).
  tapaint() { const t = this.inst.tapaint; return t && t.path && fs.existsSync(t.path) ? t : null; }

  state() {
    const t = this.tapaint();
    return {
      tapeo: { version: this.version, canSelf: !!this.self(), pkg: this.pkg(), ...this.st.tapeo },
      tapaint: { installed: !!t, version: t ? t.version : null, path: t ? t.path : null, ...this.st.tapaint },
    };
  }

  async info(id) {
    /* Kennung für die anonyme Zählung laufender Installationen (nur Version und Art, keine Gerätekennung; Datenschutz 2a) */
    const r = await net.fetch(BASE_URL() + SRC[id], { cache: 'no-store', headers: { 'x-tapeo': String(this.version || '0').replace(/[^\w.-]/g, '').slice(0, 24) + ' ' + (this.self() ? 'appimage' : (this.pkg() || 'dev')) } });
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
        if (got > m.size) throw new Error(tr('Datei größer als angekündigt'));
        if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok));
        const pct = Math.floor(got * 100 / m.size);
        if (pct !== lastPct && pct % 5 === 0) { lastPct = pct; this.set(id, { pct }); }
      }
      await new Promise((ok, no) => out.end(e => e ? no(e) : ok()));
      if (got !== m.size) throw new Error(tr('unvollständig ({0} von {1} Byte)', got, m.size));
      if (hash.digest('hex') !== m.sha256) throw new Error(tr('Prüfsumme stimmt nicht'));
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
        const pk = id === 'tapeo' ? this.pkg() : null;
        const m = await this.info(pk || id);
        const have = id === 'tapeo' ? (this.st.tapeo.ready || this.version) : this.tapaint().version;
        this.set(id, { busy: null, latest: m && m.version, checked: Date.now() });
        // Pakete nie von selbst: das Einspielen fragt nach dem Passwort, das soll niemanden überraschen.
        if (m && newer(m.version, have) && auto && !pk) await this.update(id, m);
      } catch (e) { log('Update-Suche', id, e.message); this.set(id, { busy: null, error: tr('Keine Verbindung zu tapaint.app') }); }
    }
  }

  async update(id, m) {
    if (this.st[id].busy === 'download' || this.st[id].busy === 'install') return false;
    try {
      const pk = id === 'tapeo' ? this.pkg() : null;
      m = m || await this.info(pk || id);
      if (!m) throw new Error(tr('Noch keine Fassung zum Herunterladen'));
      if (pk) {
        await this.installPkg(pk, m);
      } else if (id === 'tapeo') {
        const me = this.self();
        if (!me) throw new Error(tr('Nur in der AppImage-Fassung'));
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

  // Paket laden (geprüft), mit der Paketverwaltung einspielen. Ohne pkexec oder Paketverwaltung: Datei mit dem
  // Programm des Systems öffnen (Discover, GNOME Software …) und sagen, wo sie liegt.
  async installPkg(kind, m) {
    const dir = path.join(this.base, 'pkg');
    try { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); } catch {}
    const file = path.join(dir, path.basename(m.file));
    await this.fetchTo('tapeo', m, file);
    try { fs.chmodSync(dir, 0o755); fs.chmodSync(file, 0o644); } catch {}
    const cmd = pkgInstallCmd(kind, file);
    if (!cmd) {
      let err = ''; try { err = await require('electron').shell.openPath(file); } catch (e) { err = e.message; }
      log('Paket geöffnet:', file, err || 'ok');
      this.set('tapeo', { busy: null, latest: m.version, pkgFile: file, error: null });
      return;
    }
    this.set('tapeo', { busy: 'install', pct: 100 });
    const r = await new Promise(ok => {
      let out = '';
      const c = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
      c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
      c.on('error', e => ok({ code: -1, out: e.message }));
      c.on('close', code => ok({ code, out }));
    });
    log('Paket einspielen:', cmd.join(' '), '→', r.code, r.out.slice(-600));
    // pkexec: 126 = abgelehnt/abgebrochen, 127 = nicht berechtigt.
    if (r.code === 126 || r.code === 127) throw new Error(tr('Abgebrochen (kein Passwort). Das Paket liegt in {0}', file));
    if (r.code !== 0) { this.set('tapeo', { pkgFile: file }); throw new Error(tr('Die Paketverwaltung meldete einen Fehler. Das Paket liegt in {0}', file)); }
    this.set('tapeo', { busy: null, ready: m.version, latest: m.version, pkgFile: null });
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

module.exports = { Updater, newer, appsDir, localTapaint, cleanEnv, pkgKind, pkgInstallCmd };
