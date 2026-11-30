// "Wie gewohnt": Dinge, die unter Windows einfach so sind.
// Eine Zwischenablage: Linux hat zwei (Strg+C/Strg+V und "Markiertes per Mittelklick einfügen").
// Wie unter Windows gilt mit diesem Schalter nur noch, was kopiert wurde: Markieren überschreibt
// nichts, und der Mittelklick fügt dasselbe ein wie Strg+V. Je nach Oberfläche auf anderem Weg:
//   x11    – tapeo spiegelt Kopiertes selbst in die zweite Zwischenablage
//   wl     – dasselbe über wl-clipboard (KDE, Sway, Hyprland … mit Wayland)
//   gnome  – GNOME mit Wayland lässt das nicht zu; dort wird der Mittelklick abgeschaltet,
//            dann gibt es ebenfalls nur noch eine Zwischenablage
// KDE Plasma: hat dort jemand „Auswahl und Zwischenablage gleich halten“ an, kopiert Klipper jedes
// Markieren in die Zwischenablage. Das schaltet tapeo mit dem Schalter ab (und beim Ausschalten
// wieder an). Terminals wie Konsole kopieren beim Markieren über ihre eigene Einstellung
// („Beim Markieren kopieren“), das bleibt davon unberührt: so wirkt es nur dort, wo man es erwartet.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { clipboard } = require('electron');
const desk = require('./desktop');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

function clipMode() {
  if (process.env.TAPEO_TEST_CLIPMODE) return process.env.TAPEO_TEST_CLIPMODE;
  if (!desk.wayland()) return 'x11';
  if (desk.gnome()) return desk.has('gsettings') ? 'gnome' : 'none';
  return desk.has('wl-paste') && desk.has('wl-copy') ? 'wl' : 'need-wl';
}
const HOW = {
  x11: N('Kopiertes gilt überall: auch der Mittelklick fügt es ein, Markieren überschreibt nichts.'),
  wl: N('Kopiertes gilt überall: auch der Mittelklick fügt es ein, Markieren überschreibt nichts.'),
  gnome: N('Unter GNOME schaltet tapeo dafür das Einfügen per Mittelklick ab. Dann gibt es nur noch die eine Zwischenablage.'),
  'need-wl': N('Dafür fehlt auf diesem Rechner das Paket „wl-clipboard“. Nach der Installation geht der Schalter.'),
  none: N('Auf dieser Oberfläche kann tapeo das leider nicht einstellen.'),
};

// Klipper (KDE): Einstellung SyncClipboards in klipperrc, Gruppe General; danach per D-Bus neu laden.
const klipperrc = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'klipperrc');
const klipperMark = () => path.join(process.env.TAPEO_TEST_HOME || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'tapeo'), 'klipper-sync');
function iniGet(txt, group, key) {
  let g = null;
  for (const l of txt.split('\n')) {
    const m = l.match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; continue; }
    const k = l.match(/^\s*([^=]+?)\s*=\s*(.*?)\s*$/);
    if (g === group && k && k[1] === key) return k[2];
  }
  return null;
}
function iniSet(txt, group, key, val) {
  const lines = txt ? txt.replace(/\n$/, '').split('\n') : [];
  let g = null, gi = -1, last = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; if (g === group) { gi = i; last = i; } continue; }
    if (g !== group) continue;
    last = i;
    const k = lines[i].match(/^\s*([^=]+?)\s*=/);
    if (k && k[1] === key) { lines[i] = key + '=' + val; return lines.join('\n') + '\n'; }
  }
  if (gi < 0) { if (lines.length) lines.push(''); lines.push('[' + group + ']', key + '=' + val); }
  else lines.splice(last + 1, 0, key + '=' + val);
  return lines.join('\n') + '\n';
}
async function klipperSet(val) {
  if (desk.has('kwriteconfig6')) await desk.run('kwriteconfig6', ['--file', 'klipperrc', '--group', 'General', '--key', 'SyncClipboards', '--type', 'bool', String(val)]);
  else { let t = ''; try { t = fs.readFileSync(klipperrc(), 'utf8'); } catch {} fs.writeFileSync(klipperrc(), iniSet(t, 'General', 'SyncClipboards', String(val))); }
  if (desk.has('dbus-send')) await desk.run('dbus-send', ['--session', '--type=method_call', '--dest=org.kde.klipper', '/klipper', 'org.kde.klipper.klipper.reloadConfig']);
}
// An: war der Abgleich an, ausschalten und merken. Aus: nur zurückstellen, was tapeo selbst geändert hat.
async function klipperOff() {
  if (!desk.kde()) return;
  let t = ''; try { t = fs.readFileSync(klipperrc(), 'utf8'); } catch { return; }
  if (iniGet(t, 'General', 'SyncClipboards') !== 'true') return;
  await klipperSet(false);
  try { fs.mkdirSync(path.dirname(klipperMark()), { recursive: true }); fs.writeFileSync(klipperMark(), '1'); } catch {}
  log('Eine Zwischenablage: Klipper-Abgleich von Markieren und Zwischenablage ausgeschaltet');
}
async function klipperBack() {
  if (!fs.existsSync(klipperMark())) return;
  try { fs.unlinkSync(klipperMark()); } catch {}
  await klipperSet(true);
  log('Eine Zwischenablage: Klipper-Abgleich wiederhergestellt');
}

let timer = null, child = null, last = null, on = false, cant = false;
function stopClip() {
  on = false;
  clearInterval(timer); timer = null;
  if (child) { try { child.kill(); } catch {} child = null; }
}
async function startClip() {
  stopClip();
  const mode = clipMode();
  on = true;
  if (mode === 'x11') {
    last = null;
    let busy = false;
    timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const t = await clipboard.readText();
        if (t !== last) { last = t; if (t && on) await clipboard.selection.writeText(t); }
      } catch (e) { log('Zwischenablage:', e.message); }
      busy = false;
    }, 400);
  } else if (mode === 'wl') {
    let t0 = 0;
    const go = () => {
      if (!on) return;
      t0 = Date.now();
      child = spawn('wl-paste', ['--watch', 'wl-copy', '--primary'], { stdio: 'ignore' });
      child.on('error', e => log('wl-paste:', e.message));
      // Der Dienst der Oberfläche kann neu starten; dann nach kurzer Pause wieder ansetzen.
      child.on('exit', () => { child = null; if (on) setTimeout(go, 5000); });
    };
    go();
    // Kann die Oberfläche das Beobachten nicht (z. B. Weston), endet wl-paste sofort: dann ehrlich "geht nicht".
    await new Promise(ok => setTimeout(ok, 1200));
    if (!child && Date.now() - t0 >= 1000) { stopClip(); cant = true; log('Eine Zwischenablage: die Oberfläche lässt das Beobachten nicht zu'); return false; }
  } else if (mode === 'gnome') {
    await desk.run('gsettings', ['set', 'org.gnome.desktop.interface', 'gtk-enable-primary-paste', 'false']);
  } else { on = false; return false; }
  await klipperOff().catch(e => log('Klipper:', e.message));
  log('Eine Zwischenablage: an (' + mode + ')');
  return true;
}
// Ausschalten stellt bei GNOME den Mittelklick wieder her.
async function clipOff() {
  const was = on;
  stopClip();
  if (clipMode() === 'gnome') await desk.run('gsettings', ['reset', 'org.gnome.desktop.interface', 'gtk-enable-primary-paste']);
  await klipperBack().catch(e => log('Klipper:', e.message));
  if (was) log('Eine Zwischenablage: aus');
}
const KDE_TERM = N('In Terminals wie Konsole kopiert Markieren weiter, wenn dort „Beim Markieren kopieren“ an ist (Profil → Maus).');
const clipInfo = () => {
  const m = cant ? 'none' : clipMode(), can = ['x11', 'wl', 'gnome'].includes(m);
  return { mode: m, can, how: tr(HOW[m] || HOW.none) + (can && desk.kde() ? ' ' + tr(KDE_TERM) : '') };
};

module.exports = { startClip, stopClip, clipOff, clipInfo, clipMode, iniGet, iniSet };
