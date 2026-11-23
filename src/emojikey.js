// Tastenkürzel Meta + . für das Emoji-Fenster von tapeo (wie Win + . unter Windows).
//   KDE:   Meta + . startet dort das Plasma-Auswahlfenster (org.kde.plasma.emojier.desktop), das nur
//          kopiert. tapeo legt einen gleichnamigen Starter im Benutzerordner an, der stattdessen
//          "tapeo --emoji" startet; das Kürzel selbst bleibt unangetastet. Aus = Starter weg.
//   GNOME: eigenes Tastenkürzel <Super>period über gsettings.
//   Sonst: Befehl anzeigen, den man selbst auf ein Kürzel legt.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const integrate = require('./integrate');
const { log } = require('./log');

const KDE_ID = 'org.kde.plasma.emojier.desktop';
const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const dataDirs = () => (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
const q = s => '"' + String(s).replace(/(["\\`$])/g, '\\$1') + '"';
const cmdLine = () => [...integrate.command(), '--emoji'].map(q).join(' ');
const cmdText = () => [...integrate.command(), '--emoji'].join(' ');

const GN_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys';
const GN_PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/tapeo-emoji/';
const GN_ITEM = `${GN_SCHEMA}.custom-keybinding:${GN_PATH}`;

function mode() {
  if (desk.kde()) return 'kde';
  if (desk.gnome() && desk.has('gsettings')) return 'gnome';
  return 'manual';
}

async function kdeOn() {
  const own = path.join(data(), 'applications', KDE_ID);
  let src = null;
  for (const d of dataDirs()) { const f = path.join(d, 'applications', KDE_ID); if (fs.existsSync(f)) { src = f; break; } }
  let txt = src ? fs.readFileSync(src, 'utf8') : '[Desktop Entry]\nType=Application\nX-KDE-Shortcuts=Meta+.\n';
  // Nur den Hauptabschnitt anpassen; Exec ersetzen, TryExec raus (zeigt aufs Plasma-Programm).
  const parts = txt.split(/(?=^\[)/m);
  parts[0] = parts[0].split('\n').filter(l => !/^(Exec|TryExec|Name(\[[^\]]*\])?|X-Tapeo|DBusActivatable)=/.test(l)).join('\n').replace(/\n*$/, '\n')
    + `Name=Emoji (tapeo)\nExec=${cmdLine()}\nX-Tapeo=1\n` + (parts.length > 1 ? '\n' : '');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, parts.join(''));
  for (const b of ['kbuildsycoca6', 'kbuildsycoca5']) if (desk.has(b)) { await desk.run(b, [], 15000); break; }
  return true;
}
async function kdeOff() {
  const own = path.join(data(), 'applications', KDE_ID);
  try { if (!fs.readFileSync(own, 'utf8').includes('X-Tapeo=1')) return; } catch { return; }
  fs.unlinkSync(own);
  for (const b of ['kbuildsycoca6', 'kbuildsycoca5']) if (desk.has(b)) { await desk.run(b, [], 15000); break; }
}

const gvList = s => (s || '').trim().replace(/^@as\s*/, '').match(/'([^']*)'/g)?.map(x => x.slice(1, -1)) || [];
const gvStr = a => '[' + a.map(x => `'${x}'`).join(', ') + ']';
async function gnomeOn() {
  const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, 'custom-keybindings']));
  if (!list.includes(GN_PATH)) list.push(GN_PATH);
  await desk.run('gsettings', ['set', GN_SCHEMA, 'custom-keybindings', gvStr(list)]);
  await desk.run('gsettings', ['set', GN_ITEM, 'name', 'Emoji (tapeo)']);
  await desk.run('gsettings', ['set', GN_ITEM, 'command', cmdLine()]);
  await desk.run('gsettings', ['set', GN_ITEM, 'binding', '<Super>period']);
  return true;
}
async function gnomeOff() {
  const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, 'custom-keybindings']));
  if (!list.includes(GN_PATH)) return;
  await desk.run('gsettings', ['set', GN_SCHEMA, 'custom-keybindings', gvStr(list.filter(x => x !== GN_PATH))]);
  for (const k of ['name', 'command', 'binding']) await desk.run('gsettings', ['reset', GN_ITEM, k]);
}

async function on() {
  try {
    const m = mode();
    if (m === 'kde') await kdeOn(); else if (m === 'gnome') await gnomeOn();
    log('Emoji-Kürzel an (' + m + ')');
    return true;
  } catch (e) { log('Emoji-Kürzel:', e.message); return false; }
}
async function off() {
  try { if (desk.kde()) await kdeOff(); if (desk.gnome()) await gnomeOff(); } catch (e) { log('Emoji-Kürzel aus:', e.message); }
}
// Pfad des AppImage kann sich ändern (neue Fassung woanders abgelegt): bei jedem Start nachziehen.
async function refresh() { const m = mode(); if (m === 'kde') await kdeOn().catch(() => {}); else if (m === 'gnome') await gnomeOn().catch(() => {}); }

function info() {
  const m = mode();
  const how = {
    kde: 'Meta + . öffnet dann das Emoji-Fenster von tapeo statt der Plasma-Auswahl. Ein Klick fügt das Emoji direkt ein, wo du gerade schreibst.',
    gnome: 'Super + . öffnet das Emoji-Fenster von tapeo. Ein Klick fügt das Emoji direkt ein, wo du gerade schreibst.',
    manual: 'Lege in den Einstellungen deiner Oberfläche ein Tastenkürzel (z. B. Super + .) für diesen Befehl an: ' + cmdText(),
  }[m];
  const grant = (desk.wayland() ? (desk.kde() || desk.gnome() || !desk.has('wtype')) : !desk.has('xdotool')) ? true : false;
  const first = grant ? ' Beim Einschalten fragt die Oberfläche einmal, ob tapeo Tastatureingaben senden darf.' : '';
  return { mode: m, grant, how: how + first };
}

module.exports = { on, off, refresh, info, mode, cmdText };
