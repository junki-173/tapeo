// Zwischenablage lesen und schreiben, auch ohne Fenster im Vordergrund.
// Unter Wayland bekommt ein Programm die Zwischenablage nur, solange eines seiner Fenster den Fokus hat.
// tapeo läuft beim Emoji-Einfügen im Hintergrund: Electrons clipboard.readText() lieferte dort den alten
// Stand, das neue Emoji galt als „nichts Neues gewählt“, und nichts wurde eingefügt (Seb, 25.11.2026).
// Darum der Reihe nach:
//   1. KDE: Klipper über D-Bus (org.kde.klipper /klipper), läuft in Plasma 6 immer mit der Leiste
//   2. Wayland mit wl-clipboard: wl-paste / wl-copy (Datenkontroll-Protokoll, ohne Fokus)
//   3. Electron (X11 und XWayland: dort geht es ohne Fokus)
const { execFile, spawn } = require('node:child_process');
const { clipboard } = require('electron');
const desk = require('./desktop');
const { log } = require('./log');

const KL = { dest: 'org.kde.klipper', path: '/klipper', iface: 'org.kde.klipper.klipper' };
async function klipper(member, sig, body) {
  const { Bus } = require('./dbus');
  const bus = await Bus.connect();
  try { return await bus.call({ ...KL, member, sig }, body, 2000); } finally { bus.close(); }
}
const wlPaste = () => new Promise(ok => execFile('wl-paste', ['-n', '-t', 'text'], { timeout: 2000, encoding: 'utf8' }, (e, out) => ok(e ? null : out)));
const wlCopy = text => new Promise(ok => {
  try {
    const c = spawn('wl-copy', ['--type', 'text/plain;charset=utf-8'], { stdio: ['pipe', 'ignore', 'ignore'] });
    c.on('error', () => ok(false)); c.on('exit', code => ok(code === 0));
    c.stdin.end(text);
  } catch { ok(false); }
});
const way = () => process.env.TAPEO_TEST_CLIP || (desk.kde() ? 'klipper' : (desk.wayland() && desk.has('wl-paste') ? 'wl' : 'electron'));

async function read() {
  const w = way();
  if (w === 'klipper') { try { const [t] = await klipper('getClipboardContents', '', []); return t || ''; } catch (e) { log('Zwischenablage (Klipper) lesen:', e.message); } }
  if (w === 'wl' || (w === 'klipper' && desk.wayland() && desk.has('wl-paste'))) { const t = await wlPaste(); if (t !== null) return t; }
  try { return (await clipboard.readText()) || ''; } catch { return ''; }
}
async function write(text) {
  const w = way();
  if (w === 'klipper') { try { await klipper('setClipboardContents', 's', [text]); return true; } catch (e) { log('Zwischenablage (Klipper) schreiben:', e.message); } }
  if ((w === 'wl' || desk.wayland()) && desk.has('wl-copy') && await wlCopy(text)) return true;
  try { await clipboard.writeText(text); return true; } catch { return false; }
}

module.exports = { read, write, way };
