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
const clip = require('./clip');
const desk = require('./desktop');
const { Bus, V } = require('./dbus');
const { log } = require('./log');
const kdenotify = require('./kdenotify');

const wait = ms => new Promise(ok => setTimeout(ok, ms));
const tryRun = (cmd, args, ms = 3000) => new Promise(ok => execFile(cmd, args, { timeout: ms }, e => ok(!e)));

const DESK = { dest: 'org.freedesktop.portal.Desktop', path: '/org/freedesktop/portal/desktop' };
const RD = 'org.freedesktop.portal.RemoteDesktop';
// evdev-Tastencodes (NotifyKeyboardKeycode). KDE schickt Keysyms über libei an ein „Text-Gerät“, das KWin
// nicht anbietet: Keysyms kamen dort nie an (Seb, 23.11.2026: nichts eingefügt). Strg und V über die
// Tastencodes gehen auf jeder Tastaturbelegung (V liegt bei QWERTZ, QWERTY und AZERTY auf derselben Taste).
const KEY = { ctrl: 29, shift: 42, v: 47 };

async function portal(base, keys) {
  const tokFile = path.join(base, 'portal-token');
  const bus = await Bus.connect();
  const release = await kdenotify.hold(base, bus);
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
    const key = (code, down) => bus.call({ ...DESK, iface: RD, member: 'NotifyKeyboardKeycode', sig: 'oa{sv}iu' }, [session, {}, code, down ? 1 : 0]);
    if (keys.length) {
      // KDE baut die Verbindung zur Eingabe (libei) erst nach Start auf und puffert bis dahin;
      // zu frühes Schließen der Sitzung verwarf die Tasten.
      await wait(250);
      for (const k of keys) { await key(k, true); await wait(25); }
      for (const k of [...keys].reverse()) { await key(k, false); await wait(25); }
      await wait(350);
    }
    try { await bus.call({ dest: DESK.dest, path: session, iface: 'org.freedesktop.portal.Session', member: 'Close' }, [], 3000); } catch {}
    return true;
  } finally { bus.close(); release(); }
}

// Dauerhafte Fernsteuerungs-Sitzung für das Emoji-Fenster im laufenden tapeo: einmal starten, dann für jedes Emoji
// nur noch Strg + V schicken; das Anlegen (drei Rückfragen ans Portal) fällt weg (Seb, 25.11.2026: zu langsam,
// jedes Mal die große Meldung). KDE meldet „Fernsteuerung gestartet“ bei jedem Start einer Sitzung; diese
// Meldung schaltet tapeo für die eigene Sitzung stumm (kdenotify.js).
class Keeper {
  constructor(base) { this.base = base; this.s = null; this.opening = null; }
  async open() {
    if (this.s) return this.s;
    if (this.opening) return this.opening;
    this.opening = (async () => {
      const tokFile = path.join(this.base, 'portal-token');
      const bus = await Bus.connect();
      // KDE: „Fernsteuerung gestartet“ nur für tapeos eigene Sitzung stummschalten (kdenotify.js).
      const release = await kdenotify.hold(this.base, bus);
      try {
        const sender = bus.name.slice(1).replace(/\./g, '_');
        let n = 0;
        const rnd = () => 'tapeok' + process.pid + '_' + (n++) + '_' + Math.floor(Math.random() * 1e6);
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
          if (code !== 0) throw new Error(code === 1 ? 'abgelehnt' : 'abgebrochen');
          return results || {};
        };
        const r = await ask('CreateSession', 'a{sv}', [], { session_handle_token: new V('s', rnd()) });
        const session = r.session_handle;
        const sel = { types: new V('u', 1), persist_mode: new V('u', 2) };
        let saved = ''; try { saved = fs.readFileSync(tokFile, 'utf8').trim(); } catch {}
        if (saved) sel.restore_token = new V('s', saved);
        try { await ask('SelectDevices', 'oa{sv}', [session], sel); }
        catch (e) { if (!saved) throw e; delete sel.restore_token; await ask('SelectDevices', 'oa{sv}', [session], sel); }
        const st = await ask('Start', 'osa{sv}', [session, ''], {});
        if (st.restore_token) { try { fs.writeFileSync(tokFile, st.restore_token, { mode: 0o600 }); } catch {} }
        // Schließt die Oberfläche die Sitzung (Abmelden, Freigabe entzogen), beim nächsten Emoji neu öffnen.
        await bus.addMatch(`type='signal',interface='org.freedesktop.portal.Session',member='Closed',path='${session}'`);
        bus.on('signal', m => { if (m.path === session && m.member === 'Closed') { log('Fernsteuerung: Sitzung beendet'); this.drop(); } });
        bus.on('close', () => this.drop());
        this.s = { bus, session };
        await wait(250); // libei-Verbindung aufbauen lassen
        log('Fernsteuerung: Sitzung offen');
        return this.s;
      } catch (e) { bus.close(); throw e; }
      finally { release(); }
    })().finally(() => { this.opening = null; });
    return this.opening;
  }
  drop() { if (this.s) { try { this.s.bus.close(); } catch {} } this.s = null; }
  async keys(keys) {
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      const s = await this.open();
      const key = (code, down) => s.bus.call({ ...DESK, iface: RD, member: 'NotifyKeyboardKeycode', sig: 'oa{sv}iu' }, [s.session, {}, code, down ? 1 : 0], 3000);
      try {
        for (const k of keys) { await key(k, true); await wait(12); }
        for (const k of [...keys].reverse()) { await key(k, false); await wait(12); }
        return true;
      } catch (e) { log('Fernsteuerung: Tasten', e.message); this.drop(); }
    }
    return false;
  }
}
const keepers = new Map();
const keeper = base => { if (!keepers.has(base)) keepers.set(base, new Keeper(base)); return keepers.get(base); };

// Zwischenablage für das Einfügen leihen und danach zurückgeben (Text oder Bild).
// Electron 45: Lesen der Zwischenablage ist asynchron, darum überall await.
// Electron 45 hat nur noch readText/writeText/has/read/write (asynchron); availableFormats/readImage gibt es nicht
// mehr. Daran scheiterte das Einfügen bisher still (Seb, 23.11.2026). Gemerkt und zurückgelegt wird darum Text.
async function snapshot() { return { text: await clip.read() }; }
async function borrow(text, known) {
  const prev = known || await snapshot();
  if (await clip.read() !== text) await clip.write(text);
  return async () => {
    await wait(700);
    if (await clip.read() !== text) return; // inzwischen selbst etwas kopiert
    if (prev && prev.text) await clip.write(prev.text);
  };
}

// Liefert, wie eingefügt wurde: 'type', 'paste' oder 'clipboard' (nur kopiert).
async function insert(text, base, { terminal = false, prev = null } = {}) {
  if (process.env.TAPEO_TEST_INJECT === 'clipboard') { await clip.write(text); return 'clipboard'; }
  if (!desk.wayland() && desk.has('xdotool') && await tryRun('xdotool', ['type', '--clearmodifiers', '--', text])) return 'type';
  if (desk.wayland() && desk.has('wtype') && await tryRun('wtype', ['--', text])) return 'type';
  const give = await borrow(text, prev);
  try {
    // Höchstens 8 s: hängt das Portal, bleibt das Emoji in der Zwischenablage (kein hängender Prozess mehr).
    await Promise.race([portal(base, terminal ? [KEY.ctrl, KEY.shift, KEY.v] : [KEY.ctrl, KEY.v]), wait(8000).then(() => { throw new Error('Portal antwortet nicht'); })]);
    await give();
    return 'paste';
  } catch (e) {
    log('Emoji einfügen über das Portal:', e.message);
    await clip.write(text);
    return 'clipboard';
  }
}

module.exports = { insert, portal, snapshot, keeper, KEY };
