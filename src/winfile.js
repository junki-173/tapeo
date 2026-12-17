// Windows-Programme (.exe, .msi) per Doppelklick (Seb, 18.12.2026): statt einer unverständlichen Meldung sagt tapeo, was das
// ist, welches Programm es dafür unter Linux gibt, und installiert es auf Wunsch (Flatpak von Flathub, ohne root).
// Unbekannte Programme lassen sich mit Wine oder Bottles starten; tapeo startet nie etwas von selbst.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { BrowserWindow, ipcMain, shell } = require('electron');
const desk = require('./desktop');
const sys = require('./sysinstall');
const { parse, dump, listFile } = require('./mimedefault');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const CAT = JSON.parse(fs.readFileSync(path.join(__dirname, 'winfile', 'catalog.json'), 'utf8')).map(x => ({ ...x, re: new RegExp(x.re, 'i') }));
const BOTTLES = 'com.usebottles.bottles';
const MIMES = ['application/vnd.microsoft.portable-executable', 'application/x-ms-dos-executable', 'application/x-msdownload', 'application/x-dosexec', 'application/x-msi'];
const ID = 'tapeo-winfile.desktop';

// Produktname aus den Versionsangaben der Datei (UTF-16, „ProductName“ und dahinter der Wert)
function product(file) {
  let fd; try {
    fd = fs.openSync(file, 'r'); const b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 24e6)); fs.readSync(fd, b, 0, b.length, 0);
    if (b.toString('latin1', 0, 2) !== 'MZ') return null;
    for (const key of ['ProductName', 'FileDescription']) {
      const k = Buffer.from(key + '\0', 'utf16le'); let i = b.indexOf(k); if (i < 0) continue;
      i += k.length; while (i + 1 < b.length && b.readUInt16LE(i) === 0) i += 2;
      let s = ''; for (; i + 1 < b.length && s.length < 80; i += 2) { const c = b.readUInt16LE(i); if (!c) break; s += String.fromCharCode(c); }
      s = s.trim(); if (s.length > 1 && /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]+$/u.test(s)) return s;
    }
  } catch {} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  return null;
}
const pretty = f => path.basename(f).replace(/\.(exe|msi)$/i, '').replace(/[_+]/g, ' ').replace(/[-. ]?(v?\d+(\.\d+)+|x64|x86|win(32|64|dows)?|amd64|setup|installer|install)\b/gi, ' ').replace(/[-\s]+/g, ' ').trim();
function match(file, prod = product(file)) {
  const base = path.basename(file);
  // Der Dateiname ist meist eindeutiger als der Produktname („Setup“), darum zuerst
  const hit = CAT.find(x => x.re.test(base)) || (prod && CAT.find(x => x.re.test(prod))) || null;
  return { file, title: prod && !/^(setup|installer|install)/i.test(prod) ? prod : pretty(file) || base, hit };
}
const flat = a => desk.run('flatpak', a, 10000);
async function installed(x) { if (x.bin && desk.has(x.bin)) return 'bin'; return desk.has('flatpak') && await flat(['info', x.id]) !== null ? 'flatpak' : null; }
const runners = async () => ({ wine: desk.has('wine') ? 'wine' : null, bottles: desk.has('bottles-cli') ? 'bin' : desk.has('flatpak') && await flat(['info', BOTTLES]) !== null ? 'flatpak' : null });

let env = () => process.env, openApp = () => {};
const detach = (c, a) => { log('Windows-Datei: starte', c, a.join(' ')); const p = spawn(c, a, { detached: true, stdio: 'ignore', env: env(), cwd: os.homedir() }); p.on('error', e => log('Windows-Datei:', e.message)); p.unref(); };
function installFlat(id, onLine) {
  return (async () => {
    if (!desk.has('flatpak')) { const r = await sys.install(['flatpak']); if (!r.ok) return r; }
    if (await desk.run('flatpak', ['remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'], 60000) === null) return { ok: false, msg: tr('Flathub ist nicht erreichbar.') };
    return new Promise(ok => {
      let out = ''; const p = spawn('flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', id], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...env(), LC_ALL: 'C' } });
      const d = x => { out = (out + x).slice(-2000); onLine(); }; p.stdout.on('data', d); p.stderr.on('data', d);
      p.on('error', e => ok({ ok: false, msg: e.message })); p.on('close', c => { log('Flatpak', id, c); ok(c ? { ok: false, msg: out.trim().split('\n').pop() } : { ok: true }); });
    });
  })();
}

let win = null, cur = null, busy = null, err = null;
async function view() {
  const x = cur.hit, r = await runners();
  return { title: cur.title, file: path.basename(cur.file), have: (x && x.have) || null, games: !!(x && x.games), alt: x && x.name ? { name: x.name, app: x.app || null, id: x.id || null, installed: x.app ? 'app' : await installed(x) } : null, wine: !!r.wine, bottles: !!r.bottles, busy, err, flatpak: desk.has('flatpak'), canRoot: sys.can() };
}
const push = async () => { if (win && !win.isDestroyed()) { const v = await view(); if (win && !win.isDestroyed()) win.webContents.send('winfile', v); } };
let wired = false;
function wire() {
  if (wired) return; wired = true;
  ipcMain.on('winfile', async (e, what) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || busy) return;
    const x = cur.hit;
    const inst = async (id, label) => { busy = label; err = null; push(); const r = await installFlat(id, () => {}); busy = null; if (!r.ok && !r.cancelled) err = tr('Ging nicht: {0}', r.msg || '?'); push(); };
    if (what === 'ready') return push();
    if (what === 'close') return win.close();
    if (what === 'search') return shell.openExternal('https://flathub.org/apps/search?q=' + encodeURIComponent(cur.title));
    if (what === 'install' && x && x.id) return inst(x.id, x.name);
    if (what === 'bottlesGet') return inst(BOTTLES, 'Bottles');
    if (what === 'open' && x) { if (x.app) openApp(x.app); else if (await installed(x) === 'bin') detach(x.bin, []); else detach('flatpak', ['run', x.id]); return win.close(); }
    if (what === 'run') {
      const r = await runners(), msi = /\.msi$/i.test(cur.file);
      if (r.bottles === 'bin') detach('bottles', ['-e', cur.file]); else if (r.bottles) detach('flatpak', ['run', '--file-forwarding', BOTTLES, '-e', '@@', cur.file, '@@']); else if (r.wine) detach('wine', msi ? ['msiexec', '/i', cur.file] : [cur.file]);
      return win.close();
    }
  });
}
function show(file, o = {}) {
  if (o.env) env = o.env; if (o.open) openApp = o.open;
  wire(); cur = match(file); err = null; log('Windows-Datei:', path.basename(file), '→', cur.hit ? cur.hit.name || cur.hit.have : 'unbekannt');
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return push(); }
  win = new BrowserWindow({ width: 520, height: 270, useContentSize: true, title: 'Tapeo', icon: o.icon, autoHideMenuBar: true, show: false, backgroundColor: '#f3f3f4', webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'winfile', 'preload.js') } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', e => e.preventDefault());
  if (o.theme) o.theme(win);
  win.once('ready-to-show', () => win && win.show()); win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'winfile', 'winfile.html'));
}
// Datei aus der Befehlszeile: tapeo --winfile <Pfad>
const fileArg = argv => { const i = argv.indexOf('--winfile'); if (i < 0) return null; const f = argv.slice(i + 1).find(a => /\.(exe|msi)$/i.test(a) && (() => { try { return fs.statSync(a).isFile(); } catch { return false; } })()); return f || null; };

// ---------- Doppelklick: eigener, unsichtbarer Starter und Standardprogramm für die Dateitypen
const appDir = () => path.join(process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
const prevFile = base => path.join(base, 'winfile-prev.json');
const readList = () => { try { return fs.readFileSync(listFile(), 'utf8'); } catch { return ''; } };
const section = s => { let x = s.find(y => y.name === 'Default Applications'); if (!x) s.push(x = { name: 'Default Applications', lines: [] }); return x; };
const get = (s, k) => { const l = s.lines.find(x => x.startsWith(k + '=')); return l === undefined ? null : l.slice(k.length + 1); };
const put = (s, k, v) => { const i = s.lines.findIndex(x => x.startsWith(k + '=')); if (i >= 0) s.lines.splice(i, 1); if (v !== null && v !== undefined) s.lines.unshift(`${k}=${v}`); };
const save = t => { fs.mkdirSync(path.dirname(listFile()), { recursive: true }); fs.writeFileSync(listFile() + '.tapeo', t); fs.renameSync(listFile() + '.tapeo', listFile()); };
const reindex = () => { if (process.env.TAPEO_TEST_DATA) return; desk.run('update-desktop-database', [appDir()], 15000); desk.run('kbuildsycoca6', [], 15000); };
function starter() {
  const q = s => '"' + String(s).replace(/(["\\`$])/g, '\\$1') + '"';
  fs.mkdirSync(appDir(), { recursive: true });
  fs.writeFileSync(path.join(appDir(), ID), `[Desktop Entry]\nType=Application\nName=${tr('Windows-Programm (tapeo)')}\nExec=${require('./integrate').command().map(q).join(' ')} --winfile %f\nIcon=tapeo\nTerminal=false\nNoDisplay=true\nMimeType=${MIMES.join(';')};\n`);
}
function on(base) {
  starter(); const secs = parse(readList()), d = section(secs); let prev = {}; try { prev = JSON.parse(fs.readFileSync(prevFile(base), 'utf8')); } catch {}
  for (const m of MIMES) { const old = get(d, m); if (!(m in prev) && !(old || '').startsWith(ID)) prev[m] = old; put(d, m, ID + ';'); }
  fs.writeFileSync(prevFile(base), JSON.stringify(prev)); save(dump(secs)); reindex(); return active();
}
function off(base) {
  const secs = parse(readList()), d = section(secs); let prev = {}; try { prev = JSON.parse(fs.readFileSync(prevFile(base), 'utf8')); } catch {}
  for (const m of MIMES) if ((get(d, m) || '').startsWith(ID)) put(d, m, prev[m]);
  save(dump(secs)); for (const f of [prevFile(base), path.join(appDir(), ID)]) try { fs.unlinkSync(f); } catch {}
  reindex();
}
const active = () => { const d = section(parse(readList())); return MIMES.every(m => (get(d, m) || '').startsWith(ID)); };
const refresh = () => { try { starter(); } catch (e) { log('Windows-Datei:', e.message); } };

module.exports = { show, fileArg, match, product, on, off, active, refresh, CAT, MIMES, ID, BOTTLES };
