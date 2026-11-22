// "Wie gewohnt": Dinge, die unter Windows einfach so sind.
// Eine Zwischenablage: Linux hat zwei (Strg+C/Strg+V und "Markiertes per Mittelklick einfügen").
// Wie unter Windows gilt mit diesem Schalter nur noch, was kopiert wurde: Markieren überschreibt
// nichts, und der Mittelklick fügt dasselbe ein wie Strg+V. Je nach Oberfläche auf anderem Weg:
//   x11    – tapeo spiegelt Kopiertes selbst in die zweite Zwischenablage
//   wl     – dasselbe über wl-clipboard (KDE, Sway, Hyprland … mit Wayland)
//   gnome  – GNOME mit Wayland lässt das nicht zu; dort wird der Mittelklick abgeschaltet,
//            dann gibt es ebenfalls nur noch eine Zwischenablage
const { spawn } = require('node:child_process');
const { clipboard } = require('electron');
const desk = require('./desktop');
const { log } = require('./log');

function clipMode() {
  if (process.env.TAPEO_TEST_CLIPMODE) return process.env.TAPEO_TEST_CLIPMODE;
  if (!desk.wayland()) return 'x11';
  if (desk.gnome()) return desk.has('gsettings') ? 'gnome' : 'none';
  return desk.has('wl-paste') && desk.has('wl-copy') ? 'wl' : 'need-wl';
}
const HOW = {
  x11: 'Kopiertes gilt überall: auch der Mittelklick fügt es ein, Markieren überschreibt nichts.',
  wl: 'Kopiertes gilt überall: auch der Mittelklick fügt es ein, Markieren überschreibt nichts.',
  gnome: 'Unter GNOME schaltet tapeo dafür das Einfügen per Mittelklick ab. Dann gibt es nur noch die eine Zwischenablage.',
  'need-wl': 'Dafür fehlt auf diesem Rechner das Paket „wl-clipboard“. Nach der Installation geht der Schalter.',
  none: 'Auf dieser Oberfläche kann tapeo das leider nicht einstellen.',
};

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
  log('Eine Zwischenablage: an (' + mode + ')');
  return true;
}
// Ausschalten stellt bei GNOME den Mittelklick wieder her.
async function clipOff() {
  const was = on;
  stopClip();
  if (clipMode() === 'gnome') await desk.run('gsettings', ['reset', 'org.gnome.desktop.interface', 'gtk-enable-primary-paste']);
  if (was) log('Eine Zwischenablage: aus');
}
const clipInfo = () => { const m = cant ? 'none' : clipMode(); return { mode: m, can: ['x11', 'wl', 'gnome'].includes(m), how: HOW[m] || HOW.none }; };

module.exports = { startClip, stopClip, clipOff, clipInfo, clipMode };
