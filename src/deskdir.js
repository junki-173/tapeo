// „Desktop heißt Desktop“ (Seb, 23.11.2026: „Schreibtisch, manchmal Arbeitsplatz … alles in Desktop umbenennen
// und gucken, dass trotzdem alles weiter funktioniert“). Deutsche Oberflächen nennen den Desktop-Ordner
// „Schreibtisch“ (KDE, GNOME, Xfce), Windows-Wechsler suchen „Desktop“.
//
// Was beim Einschalten passiert (alles wird beim Ausschalten genau zurückgedreht):
//  1. ~/Schreibtisch wird zu ~/Desktop umbenannt (gleiches Dateisystem: ein einziges rename, nichts wird kopiert).
//  2. Am alten Ort bleibt eine Verknüpfung Schreibtisch → Desktop, damit Pfade in fremden Einstellungen,
//     Skripten und Verknüpfungen weiter stimmen; sie steht in ~/.hidden und ist in Dolphin/Nautilus unsichtbar.
//  3. XDG_DESKTOP_DIR in ~/.config/user-dirs.dirs zeigt auf $HOME/Desktop (xdg-user-dirs-update, sonst selbst).
//  4. Lesezeichen in Dolphin (user-places.xbel) und GTK (gtk-3.0/bookmarks) zeigen auf den neuen Pfad.
// Nicht angefasst wird, was sich nicht sicher umstellen lässt: ~/Desktop gibt es schon mit Inhalt, der Ordner liegt
// auf einem anderen Dateisystem, oder er ist selbst schon eine Verknüpfung.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { t: tr, N } = require('./i18n');

const home = () => process.env.TAPEO_TEST_HOME || os.homedir();
const cfgHome = () => process.env.TAPEO_TEST_HOME ? path.join(home(), '.config') : (process.env.XDG_CONFIG_HOME || path.join(home(), '.config'));
const dataHome = () => process.env.TAPEO_TEST_HOME ? path.join(home(), '.local', 'share') : (process.env.XDG_DATA_HOME || path.join(home(), '.local', 'share'));
const dirsFile = () => path.join(cfgHome(), 'user-dirs.dirs');
const TARGET = 'Desktop';

function readDirs() { try { return fs.readFileSync(dirsFile(), 'utf8'); } catch { return null; } }
// Pfad aus user-dirs.dirs ($HOME/… oder absolut); ohne Eintrag gilt ~/Desktop.
function current() {
  const t = readDirs();
  const m = t && t.match(/^XDG_DESKTOP_DIR="([^"]*)"/m);
  if (!m) return path.join(home(), TARGET);
  const v = m[1].replace(/^\$HOME/, home());
  return path.resolve(v);
}
function setDirs(p) {
  const rel = p.startsWith(home() + '/') ? '$HOME/' + p.slice(home().length + 1) : p;
  if (!process.env.TAPEO_TEST_HOME) {
    try { execFileSync('xdg-user-dirs-update', ['--set', 'DESKTOP', p], { timeout: 4000 }); if (current() === p) return; } catch {}
  }
  let t = readDirs() || '';
  const line = `XDG_DESKTOP_DIR="${rel}"`;
  t = /^XDG_DESKTOP_DIR=.*$/m.test(t) ? t.replace(/^XDG_DESKTOP_DIR=.*$/m, line) : t + (t && !t.endsWith('\n') ? '\n' : '') + line + '\n';
  fs.mkdirSync(path.dirname(dirsFile()), { recursive: true });
  fs.writeFileSync(dirsFile(), t);
}
const marker = base => path.join(base, 'deskdir.json');
function readMark(base) { try { return JSON.parse(fs.readFileSync(marker(base), 'utf8')); } catch { return null; } }

// Lesezeichen von Dolphin und GTK auf den neuen Pfad umschreiben (auch URL-kodiert).
function rewrite(from, to) {
  const files = [path.join(dataHome(), 'user-places.xbel'), path.join(cfgHome(), 'gtk-3.0', 'bookmarks')];
  const pairs = [['file://' + from, 'file://' + to], ['file://' + encodeURI(from), 'file://' + encodeURI(to)]];
  let n = 0;
  for (const f of files) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    let u = t;
    // Nur ganze Pfade (danach Ende, / oder Anführungszeichen), damit „/Schreibtisch2“ unberührt bleibt.
    for (const [a, b] of pairs) u = u.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=["/\\s<]|$)', 'gm'), b);
    if (u !== t) { fs.writeFileSync(f, u); n++; }
  }
  return n;
}
function hiddenList(add, name) {
  const f = path.join(home(), '.hidden');
  let lines = []; try { lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch {}
  const has = lines.includes(name);
  if (add && !has) lines.push(name); else if (!add && has) lines = lines.filter(l => l !== name); else return;
  if (lines.length) fs.writeFileSync(f, lines.join('\n') + '\n'); else { try { fs.unlinkSync(f); } catch {} }
}

// Zustand für den Launcher: zeigen (nur wenn der Ordner anders heißt oder tapeo ihn umbenannt hat), an/aus, warum nicht.
function info(base) {
  const m = readMark(base), cur = current();
  const name = path.basename(m ? m.from : cur);
  const show = !!m || path.basename(cur) !== TARGET;
  let why = '';
  if (!m && show) why = check(cur) || '';
  return { show, on: !!m, name, can: !why, why, how: m ? tr('„{0}“ heißt jetzt „Desktop“. Am alten Ort liegt eine unsichtbare Verknüpfung, alte Pfade gehen weiter.', name) : (why || tr('Dein Desktop-Ordner heißt „{0}“. Tapeo benennt ihn in „Desktop“ um wie unter Windows; alte Pfade gehen weiter.', name)) };
}
function check(cur) {
  const target = path.join(home(), TARGET);
  if (path.basename(cur) === TARGET) return tr('Heißt schon „Desktop“.');
  if (path.dirname(cur) !== home()) return tr('Der Ordner liegt nicht direkt in deinem Persönlichen Ordner ({0}).', cur);
  let st = null; try { st = fs.lstatSync(cur); } catch {}
  if (st && st.isSymbolicLink()) return tr('„{0}“ ist selbst eine Verknüpfung. Tapeo lässt das lieber in Ruhe.', path.basename(cur));
  let t = null; try { t = fs.lstatSync(target); } catch {}
  if (t && t.isSymbolicLink()) { try { if (fs.realpathSync(target) === fs.realpathSync(cur)) return ''; } catch {} return tr('„Desktop“ gibt es schon als Verknüpfung woandershin.'); }
  if (t && !t.isDirectory()) return tr('Es gibt schon eine Datei „Desktop“.');
  if (t && fs.readdirSync(target).length) return tr('Es gibt schon einen Ordner „Desktop“ mit Inhalt. Bitte erst zusammenlegen oder umbenennen.');
  if (st && t && st.dev !== t.dev) return tr('Die Ordner liegen auf verschiedenen Laufwerken.');
  return '';
}

function on(base) {
  const cur = current(), target = path.join(home(), TARGET);
  const why = check(cur); if (why) return { ok: false, msg: why };
  let t = null; try { t = fs.lstatSync(target); } catch {}
  if (t && t.isSymbolicLink()) fs.unlinkSync(target);
  else if (t) fs.rmdirSync(target);                       // leer, siehe check()
  if (fs.existsSync(cur)) fs.renameSync(cur, target); else fs.mkdirSync(target, { recursive: true });
  try { fs.symlinkSync(TARGET, cur); } catch (e) { /* weiter: ohne Verknüpfung, user-dirs zeigt trotzdem richtig */ }
  hiddenList(true, path.basename(cur));
  setDirs(target);
  const n = rewrite(cur, target);
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(marker(base), JSON.stringify({ from: cur, to: target, at: Date.now(), links: n }));
  return { ok: true, msg: tr('„{0}“ heißt jetzt „Desktop“. Ganz sichtbar wird es nach dem nächsten Anmelden.', path.basename(cur)) };
}

function off(base) {
  const m = readMark(base); if (!m) return { ok: true, msg: tr('Nichts zurückzustellen.') };
  let st = null; try { st = fs.lstatSync(m.from); } catch {}
  if (st && !st.isSymbolicLink()) return { ok: false, msg: tr('Am alten Ort gibt es wieder einen echten Ordner „{0}“. Tapeo lässt beide in Ruhe.', path.basename(m.from)) };
  if (st) fs.unlinkSync(m.from);
  if (fs.existsSync(m.to)) fs.renameSync(m.to, m.from); else fs.mkdirSync(m.from, { recursive: true });
  hiddenList(false, path.basename(m.from));
  setDirs(m.from);
  rewrite(m.to, m.from);
  fs.unlinkSync(marker(base));
  return { ok: true, msg: tr('Wieder „{0}“. Ganz sichtbar nach dem nächsten Anmelden.', path.basename(m.from)) };
}

module.exports = { info, on, off, current };
