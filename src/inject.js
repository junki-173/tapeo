// Text dort einfügen, wo vorher getippt wurde (für das Emoji-Fenster), wie unter Windows.
// Linux hat dafür keinen gemeinsamen Weg, darum der Reihe nach:
//   1. X11: xdotool tippt den Text (falls installiert)
//   2. Wayland mit wlroots (Sway, Hyprland …): wtype tippt den Text (KWin und GNOME können das nicht)
//   3. Desktop-Portal „Fernsteuerung“ (KDE Plasma 6, GNOME 46+, auch unter X11): Text in die
//      Zwischenablage, dann Strg+V. Beim ersten Mal fragt die Oberfläche einmal um Erlaubnis,
//      danach merkt sich tapeo die Freigabe (restore_token).
//   4. Sonst bleibt das Emoji in der Zwischenablage (Hinweis: mit Strg+V einfügen).
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { clipboard } = require('electron');
const desk = require('./desktop');
const { Bus, V } = require('./dbus');
const { log } = require('./log');

const wait = ms => new Promise(ok => setTimeout(ok, ms));
const tryRun = (cmd, args, ms = 3000) => new Promise(ok => execFile(cmd, args, { timeout: ms }, e => ok(!e)));

const DESK = { dest: 'org.freedesktop.portal.Desktop', path: '/org/freedesktop/portal/desktop' };
const RD = 'org.freedesktop.portal.RemoteDesktop';
const KEY = { ctrl: 0xffe3, shift: 0xffe1, v: 0x76 };

async function portal(base, keys) {
  const tokFile = path.join(base, 'portal-token');
  const bus = await Bus.connect();
  try {
    const sender = bus.name.slice(1).replace(/\./g, '_');
    let n = 0;
    const rnd = () => 'tapeo' + process.pid + '_' + (n++) + '_' + Math.floor(Math.random() * 1e6);
    // Jede Portal-Anfrage antwortet per Signal "Response" am Pfad .../request/<sender>/<token>.
    const ask = async (member, sig, args, opts) => {
      const tok = rnd(), rpath = `/org/freedesktop/portal/desktop/request/${sender}/${tok}`;
      await bus.addMatch(`type='signal',interface='org.freedesktop.portal.Request',member='Response',path='${rpath}'`);
      const res = new Promise((ok, fail) => {
        const t = setTimeout(() => { bus.removeListener('signal', on); fail(new Error('Portal: keine Antwort auf ' + member)); }, 120000);
        const on = m => { if (m.path === rpath && m.member === 'Response') { clearTimeout(t); bus.removeListener('signal', on); ok(m.body); } };
        bus.on('signal', on);
      });
      opts.handle_token = new V('s', tok);
      await bus.call({ ...DESK, iface: RD, member, sig }, [...args, opts]);
      const [code, results] = await res;
      if (code !== 0) { const e = new Error(code === 1 ? 'abgelehnt' : 'abgebrochen'); e.code = code; throw e; }
      return results || {};
    };
    const s = await ask('CreateSession', 'a{sv}', [], { session_handle_token: new V('s', rnd()) });
    const session = s.session_handle;
    const sel = { types: new V('u', 1), persist_mode: new V('u', 2) };
    let saved = ''; try { saved = fs.readFileSync(tokFile, 'utf8').trim(); } catch {}
    if (saved) sel.restore_token = new V('s', saved);
    try { await ask('SelectDevices', 'oa{sv}', [session], sel); }
    catch (e) { if (!saved) throw e; delete sel.restore_token; await ask('SelectDevices', 'oa{sv}', [session], sel); }
    const st = await ask('Start', 'osa{sv}', [session, ''], {});
    // Ein restore_token gilt nur einmal: den neuen merken.
    if (st.restore_token) { try { fs.writeFileSync(tokFile, st.restore_token, { mode: 0o600 }); } catch {} }
    const key = (sym, down) => bus.call({ ...DESK, iface: RD, member: 'NotifyKeyboardKeysym', sig: 'oa{sv}iu' }, [session, {}, sym, down ? 1 : 0]);
    for (const k of keys) { await key(k, true); await wait(15); }
    for (const k of [...keys].reverse()) { await key(k, false); await wait(15); }
    try { await bus.call({ dest: DESK.dest, path: session, iface: 'org.freedesktop.portal.Session', member: 'Close' }); } catch {}
    return true;
  } finally { bus.close(); }
}

// Zwischenablage für das Einfügen leihen und danach zurückgeben (Text oder Bild).
// Electron 45: Lesen der Zwischenablage ist asynchron, darum überall await.
async function borrow(text) {
  const fmts = await clipboard.availableFormats();
  const prev = fmts.some(f => f.startsWith('image/')) ? { img: await clipboard.readImage() } : { text: await clipboard.readText() };
  await clipboard.writeText(text);
  return async () => {
    await wait(700);
    if (await clipboard.readText() !== text) return; // inzwischen selbst etwas kopiert
    if (prev.img && !prev.img.isEmpty()) await clipboard.writeImage(prev.img); else if (prev.text) await clipboard.writeText(prev.text);
  };
}

// Liefert, wie eingefügt wurde: 'type', 'paste' oder 'clipboard' (nur kopiert).
async function insert(text, base, { terminal = false } = {}) {
  if (process.env.TAPEO_TEST_INJECT === 'clipboard') { await clipboard.writeText(text); return 'clipboard'; }
  if (!desk.wayland() && desk.has('xdotool') && await tryRun('xdotool', ['type', '--clearmodifiers', '--', text])) return 'type';
  if (desk.wayland() && desk.has('wtype') && await tryRun('wtype', ['--', text])) return 'type';
  const give = await borrow(text);
  try {
    await portal(base, terminal ? [KEY.ctrl, KEY.shift, KEY.v] : [KEY.ctrl, KEY.v]);
    await give();
    return 'paste';
  } catch (e) {
    log('Emoji einfügen über das Portal:', e.message);
    await clipboard.writeText(text);
    return 'clipboard';
  }
}

module.exports = { insert, portal };
