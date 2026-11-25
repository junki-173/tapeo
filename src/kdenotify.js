// KDE Plasma meldet jede wiederhergestellte Fernsteuerungs-Sitzung mit „Fernsteuerung gestartet“
// (xdg-desktop-portal-kde, Ereignis „remotedesktopstarted“; per Hand abschaltbar unter
// Systemeinstellungen → Benachrichtigungen → KDE-Portal-Integration). tapeo braucht die Sitzung nur,
// um nach einem Emoji Strg+V zu drücken; die Meldung ist dafür bloß Rauschen (Seb, 25.11.2026:
// „ohne dass User was extra gucken tun muss“).
//
// Darum schaltet tapeo genau dieses Ereignis stumm, solange es seine eigene Sitzung startet, und stellt
// danach wieder her, was vorher galt. Sitzungen anderer Programme (KRDP, KDE Connect …) melden sich
// weiter. Weg: Benutzereinstellung ~/.config/xdg-desktop-portal-kde.notifyrc, [Event/remotedesktopstarted]
// Action=None (KNotification zeigt dann nichts), danach das D-Bus-Signal, mit dem auch die
// Systemeinstellungen den Portal-Dienst die Datei neu lesen lassen (/Config org.kde.knotification
// reparseConfiguration). Was vorher dort stand, steht in <BASE>/notify-mute.json; stürzt tapeo
// dazwischen ab, stellt der nächste Start es zurück (recover).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const desk = require('./desktop');
const { Bus } = require('./dbus');
const { log } = require('./log');

const APP = 'xdg-desktop-portal-kde';
const GROUP = 'Event/remotedesktopstarted';
const cfgHome = () => process.env.TAPEO_TEST_XDG_CONFIG || process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const file = () => path.join(cfgHome(), APP + '.notifyrc');
const markOf = base => path.join(base, 'notify-mute.json');
const HOLD_MS = () => +(process.env.TAPEO_TEST_MUTE_MS || 6000);

function iniGet(txt, group, key) {
  let g = null;
  for (const l of txt.split('\n')) {
    const m = l.match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; continue; }
    const k = l.match(/^\s*([^=#][^=]*?)\s*=\s*(.*?)\s*$/);
    if (g === group && k && k[1] === key) return k[2];
  }
  return null;
}
// val === null: Schlüssel entfernen (und die Gruppe, wenn sie dann leer ist).
function iniPut(txt, group, key, val) {
  const lines = txt ? txt.replace(/\n$/, '').split('\n') : [];
  let g = null, gi = -1, last = -1, ki = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; if (g === group && gi < 0) { gi = i; last = i; } continue; }
    if (g !== group) continue;
    if (lines[i].trim()) last = i;
    const k = lines[i].match(/^\s*([^=]+?)\s*=/);
    if (k && k[1] === key) ki = i;
  }
  if (val === null) {
    if (ki < 0) return lines.length ? lines.join('\n') + '\n' : '';
    lines.splice(ki, 1);
    // Gruppe leer? Dann samt Kopfzeile (und einer Leerzeile davor) weg.
    let end = gi + 1; while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
    if (lines.slice(gi + 1, end).every(l => !l.trim())) {
      let from = gi; if (from > 0 && !lines[from - 1].trim()) from--;
      lines.splice(from, end - from);
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.length ? lines.join('\n') + '\n' : '';
  }
  if (ki >= 0) lines[ki] = key + '=' + val;
  else if (gi < 0) { if (lines.length) lines.push(''); lines.push('[' + group + ']', key + '=' + val); }
  else lines.splice(last + 1, 0, key + '=' + val);
  return lines.join('\n') + '\n';
}

const read = () => { try { return fs.readFileSync(file(), 'utf8'); } catch { return null; } };
function write(txt) {
  if (!txt) { try { fs.unlinkSync(file()); } catch {} return; }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + '.tapeo-tmp';
  fs.writeFileSync(tmp, txt); fs.renameSync(tmp, file());
}

// Den Portal-Dienst die Datei neu lesen lassen (dasselbe Signal schicken die Systemeinstellungen).
async function reparse(bus) {
  let own = null;
  try {
    const b = bus || (own = await Bus.connect());
    b.signal({ path: '/Config', iface: 'org.kde.knotification', member: 'reparseConfiguration', sig: 's' }, [APP]);
    // Einmal hin und zurück, damit das Signal sicher draußen ist, bevor es weitergeht.
    await b.call({ dest: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'GetId', sig: '' }, [], 3000).catch(() => {});
  } catch (e) { log('Meldung Fernsteuerung: neu lesen', e.message); }
  finally { if (own) own.close(); }
}

const usable = () => desk.kde() || !!process.env.TAPEO_TEST_KDENOTIFY;

function muteNow(base) {
  const txt = read() || '';
  const cur = iniGet(txt, GROUP, 'Action');
  // Schon stumm (von tapeo und noch nicht zurückgestellt, oder vom Nutzer selbst): nichts merken.
  if (!fs.existsSync(markOf(base))) {
    if (cur === 'None') return false;
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(markOf(base), JSON.stringify({ file: file(), action: cur, existed: read() !== null }));
  }
  write(iniPut(txt, GROUP, 'Action', 'None'));
  return true;
}

function restoreNow(base) {
  let m; try { m = JSON.parse(fs.readFileSync(markOf(base), 'utf8')); } catch { return false; }
  const txt = read() || '';
  // Nur zurückstellen, was tapeo selbst gesetzt hat; hat jemand inzwischen etwas anderes eingestellt, bleibt es.
  if (iniGet(txt, GROUP, 'Action') === 'None') {
    const out = iniPut(txt, GROUP, 'Action', m.action === null || m.action === undefined ? null : m.action);
    write(out || (m.existed ? '\n' : ''));
  }
  try { fs.unlinkSync(markOf(base)); } catch {}
  return true;
}

// Halten: die erste Anforderung schaltet stumm, die letzte Freigabe stellt nach HOLD_MS wieder her
// (die Meldung entsteht beim Start der Sitzung; etwas Luft, falls der Dienst sie verzögert schickt).
const held = new Map();
async function hold(base, bus) {
  if (!usable()) return async () => {};
  const h = held.get(base) || { n: 0, timer: null };
  held.set(base, h);
  if (h.timer) { clearTimeout(h.timer); h.timer = null; }
  if (h.n++ === 0) {
    try { if (muteNow(base) || fs.existsSync(markOf(base))) await reparse(bus); }
    catch (e) { log('Meldung Fernsteuerung: stumm schalten', e.message); }
  }
  let done = false;
  return () => new Promise(ok => {
    if (done) return ok(); done = true;
    if (--h.n > 0) return ok();
    h.timer = setTimeout(async () => {
      h.timer = null;
      if (h.n > 0) return ok();
      try { if (restoreNow(base)) await reparse(); } catch (e) { log('Meldung Fernsteuerung: zurückstellen', e.message); }
      ok();
    }, HOLD_MS());
    if (h.timer.unref) h.timer.unref();
  });
}

// Beim Start: war tapeo mitten im Stummschalten beendet worden, den alten Stand zurückstellen.
async function recover(base) {
  if (!fs.existsSync(markOf(base)) || held.get(base)?.n) return;
  try { if (restoreNow(base)) { await reparse(); log('Meldung Fernsteuerung: alter Stand zurückgestellt'); } }
  catch (e) { log('Meldung Fernsteuerung: zurückstellen', e.message); }
}

module.exports = { hold, recover, iniGet, iniPut, file, GROUP };
