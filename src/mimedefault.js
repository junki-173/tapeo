// Office-Dateien standardmäßig mit tapeo öffnen (Doppelklick im Dateimanager), wie unter Windows mit Office.
// Schreibt ~/.config/mimeapps.list (freedesktop-Standard, gilt für KDE, GNOME, Xfce …) selbst, ohne xdg-mime:
// [Default Applications] <mime>=tapeo-word.desktop; und dasselbe unter [Added Associations].
// Was vorher als Standard eingetragen war, merkt sich tapeo in mime-prev.json; Aus stellt es genau wieder her.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { TYPES } = require('./onedrive');
const { t: tr, N } = require('./i18n');

const cfgHome = () => process.env.TAPEO_TEST_XDG_CONFIG || process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const listFile = () => path.join(cfgHome(), 'mimeapps.list');
const prevFile = base => path.join(base, 'mime-prev.json');
const desktopFor = app => `tapeo-${app}.desktop`;
const pairs = () => { const m = new Map(); for (const t of Object.values(TYPES)) if (!m.has(t.mime)) m.set(t.mime, desktopFor(t.app)); return m; };

// Kleines INI: Abschnitte mit Zeilen, Reihenfolge und Kommentare bleiben.
function parse(txt) {
  const secs = []; let cur = { name: null, lines: [] }; secs.push(cur);
  for (const line of txt.split('\n')) {
    const m = line.match(/^\s*\[(.+)\]\s*$/);
    if (m) { cur = { name: m[1], lines: [] }; secs.push(cur); } else cur.lines.push(line);
  }
  return secs;
}
const dump = secs => secs.map(s => (s.name === null ? '' : `[${s.name}]\n`) + s.lines.join('\n')).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n*$/, '\n');
const sec = (secs, name) => { let s = secs.find(x => x.name === name); if (!s) { s = { name, lines: [] }; secs.push(s); } return s; };
const getKey = (s, k) => { const l = s.lines.find(x => x.startsWith(k + '=')); return l === undefined ? null : l.slice(k.length + 1); };
function setKey(s, k, v) {
  const i = s.lines.findIndex(x => x.startsWith(k + '='));
  if (v === null) { if (i >= 0) s.lines.splice(i, 1); return; }
  if (i >= 0) s.lines[i] = `${k}=${v}`;
  else { let j = s.lines.length; while (j > 0 && s.lines[j - 1].trim() === '') j--; s.lines.splice(j, 0, `${k}=${v}`); }
}
const read = () => { try { return fs.readFileSync(listFile(), 'utf8'); } catch { return ''; } };
const write = txt => { fs.mkdirSync(cfgHome(), { recursive: true }); const t = listFile() + '.tapeo'; fs.writeFileSync(t, txt); fs.renameSync(t, listFile()); };
const ours = v => !!v && v.split(';').filter(Boolean)[0]?.startsWith('tapeo-');

function on(base) {
  const secs = parse(read());
  const def = sec(secs, 'Default Applications'), add = sec(secs, 'Added Associations');
  let prev = {}; try { prev = JSON.parse(fs.readFileSync(prevFile(base), 'utf8')); } catch {}
  for (const [mime, d] of pairs()) {
    const old = getKey(def, mime);
    if (!(mime in prev) && !ours(old)) prev[mime] = old;
    setKey(def, mime, d + ';');
    const a = (getKey(add, mime) || '').split(';').filter(x => x && x !== d);
    setKey(add, mime, [d, ...a].join(';') + ';');
  }
  fs.writeFileSync(prevFile(base), JSON.stringify(prev));
  write(dump(secs)); refresh();
  return { ok: true, msg: tr('Word-, Excel- und PowerPoint-Dateien öffnen jetzt per Doppelklick in tapeo.') };
}
function off(base) {
  const secs = parse(read());
  const def = sec(secs, 'Default Applications'), add = sec(secs, 'Added Associations');
  let prev = {}; try { prev = JSON.parse(fs.readFileSync(prevFile(base), 'utf8')); } catch {}
  for (const [mime, d] of pairs()) {
    if (ours(getKey(def, mime))) setKey(def, mime, prev[mime] === undefined ? null : prev[mime]);
    const a = (getKey(add, mime) || '').split(';').filter(x => x && x !== d);
    setKey(add, mime, a.length ? a.join(';') + ';' : null);
  }
  try { fs.unlinkSync(prevFile(base)); } catch {}
  write(dump(secs)); refresh();
  return { ok: true, msg: tr('Aus. Office-Dateien öffnen wieder mit dem Programm von vorher.') };
}
// Ist tapeo gerade überall Standard?
function active() { const def = sec(parse(read()), 'Default Applications'); return [...pairs().keys()].every(m => ours(getKey(def, m))); }
// Dateimanager neu einlesen lassen (fehlt ein Programm, egal).
function refresh() {
  if (process.env.TAPEO_TEST_XDG_CONFIG) return;
  const apps = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
  for (const [c, a] of [['update-desktop-database', [apps]], ['kbuildsycoca6', []], ['kbuildsycoca5', []]]) { try { execFile(c, a, { timeout: 15000 }, () => {}).on('error', () => {}); } catch {} }
}

module.exports = { on, off, active, parse, dump, listFile };
