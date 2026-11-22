// Was die Arbeitsfläche dieses Rechners kann. tapeo ist für Linux gedacht, nicht für eine bestimmte
// Oberfläche: wo etwas fehlt (Infobereich unter GNOME ohne Erweiterung), passt sich tapeo an,
// statt unsichtbar weiterzulaufen oder Schalter zu zeigen, die nichts tun.
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const crypto = require('node:crypto');

const env = process.env;
const names = () => (env.TAPEO_TEST_DESKTOP || env.XDG_CURRENT_DESKTOP || env.DESKTOP_SESSION || '').toLowerCase();
const is = n => names().split(/[:;,\s]+/).includes(n);
const gnome = () => is('gnome') || is('unity') || is('pantheon') || is('budgie');
const kde = () => is('kde') || is('plasma');
const wayland = () => (env.TAPEO_TEST_SESSION || env.XDG_SESSION_TYPE || (env.WAYLAND_DISPLAY ? 'wayland' : 'x11')) === 'wayland';
const has = cmd => (env.PATH || '').split(':').some(d => { try { fs.accessSync(d + '/' + cmd, fs.constants.X_OK); return true; } catch { return false; } });
const run = (cmd, args, ms = 2500) => new Promise(ok => { try { execFile(cmd, args, { timeout: ms, encoding: 'utf8' }, (e, out) => ok(e ? null : String(out))); } catch { ok(null); } });

// Infobereich: gibt es jemanden, der Symbole anzeigt (StatusNotifierWatcher)? Unter GNOME nur mit
// der Erweiterung "AppIndicator"; ohne sie wäre tapeo nach dem Schließen unsichtbar.
async function trayOk() {
  if (env.TAPEO_TEST_TRAY) return env.TAPEO_TEST_TRAY === '1';
  for (const n of ['org.kde.StatusNotifierWatcher', 'org.freedesktop.StatusNotifierWatcher']) {
    const out = has('gdbus')
      ? await run('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.NameHasOwner', n])
      : (has('dbus-send') ? await run('dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', 'string:' + n]) : null);
    if (out === null) return !gnome();          // nicht feststellbar: nur GNOME gilt als "ohne"
    if (/true/.test(out)) return true;
  }
  return false;
}

// Schreibtisch-Starter als vertrauenswürdig kennzeichnen, sonst fragen GNOME (auch Ubuntu), Cinnamon und
// Xfce bei jedem Start nach oder zeigen nur ein Textsymbol. Fehlt das Werkzeug, bleibt es beim Ausführbar-Bit.
function trust(file) {
  if (!has('gio')) return;
  try {
    execFileSync('gio', ['set', file, 'metadata::trusted', 'true'], { timeout: 2000, stdio: 'ignore' });
    const sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    execFileSync('gio', ['set', file, 'metadata::xfce-exe-checksum', sum], { timeout: 2000, stdio: 'ignore' });
  } catch {}
}

module.exports = { gnome, kde, wayland, has, run, trayOk, trust, names };
