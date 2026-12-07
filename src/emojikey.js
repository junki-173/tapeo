// Tastenkürzel Meta + . für das Emoji-Fenster von tapeo (wie Win + . unter Windows).
//   KDE:   Meta + . startet dort das Plasma-Auswahlfenster, das nur kopiert. tapeo legt über
//          kglobalaccel einen eigenen Befehl mit Meta + . an (siehe kdeOn), wirkt sofort.
//   GNOME: eigenes Tastenkürzel <Super>period über gsettings.
//   Sonst: Befehl anzeigen, den man selbst auf ein Kürzel legt.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const integrate = require('./integrate');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const KDE_ID = 'org.kde.plasma.emojier.desktop';
const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const dataDirs = () => (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
const q = s => '"' + String(s).replace(/(["\\`$])/g, '\\$1') + '"';
const cmdLine = () => [...integrate.command(), '--emoji'].map(q).join(' ');
// KDE: Meta + . ruft über emoji.sh das Emoji-Fenster im laufenden tapeo (sofort); läuft tapeo nicht, startet
// das Skript `tapeo --emoji`.
const kdeCmd = () => {
  try { return q(require('./emojihost').writeScript([...integrate.command(), '--emoji'])); } catch (e) { log('Emoji-Skript:', e.message); }
  return cmdLine();
};
const cmdText = () => [...integrate.command(), '--emoji'].join(' ');

const GN_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys';
const GN_PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/tapeo-emoji/';
const GN_ITEM = `${GN_SCHEMA}.custom-keybinding:${GN_PATH}`;

const keybind = require('./keybind');
const KEY = { key: 'period' };
function mode() {
  if (desk.kde()) return 'kde';
  if (desk.gnome() && desk.has('gsettings')) return 'gnome';
  if (keybind.backend()) return 'other';
  return 'manual';
}

// KDE Plasma 6: Kürzel verwaltet kglobalaccel (in KWin). Ein Starter dort lädt es nur beim Anmelden neu,
// darum alles über D-Bus, das wirkt sofort (wie „Befehl hinzufügen“ in den Systemeinstellungen):
// eigener Befehl ~/.local/share/kglobalaccel/tapeo-emoji.desktop mit Meta + ., der Plasma-Auswahl
// wird Meta + . genommen (ihre übrigen Kürzel bleiben). Aus = alles zurück, wie es vorher war.
const OUR_ID = 'tapeo-emoji.desktop';
const META_DOT = 0x10000000 | 0x2e; // Qt::MetaModifier | Qt::Key_Period
const KGA = { dest: 'org.kde.kglobalaccel', path: '/kglobalaccel', iface: 'org.kde.KGlobalAccel' };
const act = (comp, name) => [comp, '_launch', name, name];
const seqs = keys => keys.map(k => [[k, 0, 0, 0]]);
const flat = r => (r || []).map(x => (Array.isArray(x[0]) ? x[0][0] : x[0])).filter(Boolean);
const stateFile = () => path.join(process.env.TAPEO_TEST_HOME || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'tapeo'), 'emoji-kde.json');
async function kga(fn) {
  const { Bus } = require('./dbus');
  const bus = await Bus.connect();
  try { return await fn((member, sig, body) => bus.call({ ...KGA, member, sig }, body)); } finally { bus.close(); }
}
async function kdeOn() {
  // Starter-Ersatz der Fassung vom 23.11. wegräumen (wirkte erst nach neuer Anmeldung).
  try { const old = path.join(data(), 'applications', KDE_ID); if (fs.readFileSync(old, 'utf8').includes('X-Tapeo=1')) fs.unlinkSync(old); } catch {}
  const dir = path.join(data(), 'kglobalaccel');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, OUR_ID), `[Desktop Entry]\nType=Application\nName=Emoji (tapeo)\nExec=${kdeCmd()}\nIcon=tapeo\nX-KDE-GlobalAccel-CommandShortcut=true\nX-KDE-Shortcuts=Meta+.\nStartupNotify=false\n`);
  return kga(async call => {
    const ours = act(OUR_ID, 'Emoji (tapeo)');
    // Wem gehört Meta + . gerade? Meist der Plasma-Auswahl (org.kde.plasma.emojier.desktop).
    let owner = null;
    try { const [a] = await call('actionList', '(ai)', [[META_DOT, 0, 0, 0]]); if (a && a.length >= 4 && a[0]) owner = a; } catch {}
    if (!owner) owner = act(KDE_ID, 'Emoji');
    let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
    if (owner[0] !== OUR_ID) {
      let was = []; try { [was] = await call('shortcutKeys', 'as', [owner]); } catch {}
      was = flat(was);
      if (was.includes(META_DOT)) {
        // Nur beim ersten Mal merken, wem es vorher gehörte (für Aus).
        if (!st.owner) { st = { owner, keys: was }; try { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(st)); } catch {} }
        await call('setForeignShortcutKeys', 'asa(ai)', [owner, seqs(was.filter(k => k !== META_DOT))]);
      }
    }
    // Wie die Systemeinstellungen: Schein-Eintrag anmelden und wieder abmelden, damit kglobalaccel den
    // Befehl einliest (registriert dabei _launch mit X-KDE-Shortcuts), dann das Kürzel fest setzen.
    await call('doRegister', 'as', [[OUR_ID, '', 'Emoji (tapeo)', '']]);
    try { await call('unregister', 'ss', [OUR_ID, '']); } catch {}
    await call('setForeignShortcutKeys', 'asa(ai)', [ours, seqs([META_DOT])]);
    const [now] = await call('shortcutKeys', 'as', [ours]);
    const ok = flat(now).includes(META_DOT);
    log('Emoji-Kürzel KDE:', ok ? 'Meta+. gehört tapeo' : 'Meta+. nicht übernommen', 'vorher bei', owner[0]);
    if (!ok) throw new Error('kglobalaccel hat Meta+. nicht übernommen');
    return true;
  });
}
async function kdeOff() {
  try { fs.unlinkSync(path.join(data(), 'kglobalaccel', OUR_ID)); } catch {}
  let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
  await kga(async call => {
    try { await call('setForeignShortcutKeys', 'asa(ai)', [act(OUR_ID, 'Emoji (tapeo)'), []]); } catch {}
    try { await call('unregister', 'ss', [OUR_ID, '_launch']); } catch {}
    if (st.owner) await call('setForeignShortcutKeys', 'asa(ai)', [st.owner, seqs(st.keys || [META_DOT])]);
  }).catch(e => log('Emoji-Kürzel KDE aus:', e.message));
  try { fs.unlinkSync(stateFile()); } catch {}
}
// Beim Start nur den Befehl nachziehen (Pfad des AppImage kann sich ändern), Kürzel bleiben.
function kdeRefresh() {
  const f = path.join(data(), 'kglobalaccel', OUR_ID);
  // Geänderter Befehl: neu anmelden lassen, kglobalaccel hält sonst den alten bis zur nächsten Anmeldung fest.
  try { const t = fs.readFileSync(f, 'utf8'); const n = t.replace(/^Exec=.*$/m, 'Exec=' + kdeCmd()); if (n !== t) { fs.writeFileSync(f, n); return kdeOn(); } } catch {}
  try { const old = path.join(data(), 'applications', KDE_ID); if (fs.readFileSync(old, 'utf8').includes('X-Tapeo=1')) { fs.unlinkSync(old); return kdeOn(); } } catch {}
  return Promise.resolve();
}

const gvList = s => (s || '').trim().replace(/^@as\s*/, '').match(/'([^']*)'/g)?.map(x => x.slice(1, -1)) || [];
const gvStr = a => '[' + a.map(x => `'${x}'`).join(', ') + ']';
async function gnomeOn() {
  const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, 'custom-keybindings']));
  if (!list.includes(GN_PATH)) list.push(GN_PATH);
  await desk.run('gsettings', ['set', GN_SCHEMA, 'custom-keybindings', gvStr(list)]);
  // Werte als GVariant-Zeichenkette übergeben: der Befehl enthält Anführungszeichen, ungeschützt bricht gsettings mit
  // „expected end of input“ ab und das Kürzel tut nichts (gefunden vom Selbsttest, 07.12.2026).
  const gq = v => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  await desk.run('gsettings', ['set', GN_ITEM, 'name', gq('Emoji (tapeo)')]);
  await desk.run('gsettings', ['set', GN_ITEM, 'command', gq(cmdLine())]);
  await desk.run('gsettings', ['set', GN_ITEM, 'binding', gq('<Super>period')]);
  const q = await query();
  if (!q.bound) throw new Error('gsettings hat das Kürzel nicht übernommen');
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
    else if (m === 'other') { if (!await keybind.bind('emoji', 'Emoji (tapeo)', KEY, cmdLine())) throw new Error('Kürzel nicht übernommen (' + keybind.backend() + ')'); }
    log('Emoji-Kürzel an (' + m + ')');
    return true;
  } catch (e) { log('Emoji-Kürzel:', e.message); return false; }
}
async function off() {
  try { if (desk.kde()) await kdeOff(); if (desk.gnome()) await gnomeOff(); if (mode() === 'other') await keybind.unbind('emoji', KEY); } catch (e) { log('Emoji-Kürzel aus:', e.message); }
}
// Pfad des AppImage kann sich ändern (neue Fassung woanders abgelegt): bei jedem Start nachziehen.
async function refresh() { const m = mode(); if (m === 'kde') await kdeRefresh().catch(() => {}); else if (m === 'gnome') await gnomeOn().catch(() => {}); else if (m === 'other') await keybind.refresh('emoji', 'Emoji (tapeo)', KEY, cmdLine()).catch(() => {}); }
// Für den Selbsttest und die Anzeige: ist das Kürzel wirklich eingetragen, und worauf?
async function query() {
  const m = mode();
  if (m === 'other') return keybind.query('emoji', KEY);
  if (m === 'gnome') {
    const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, 'custom-keybindings']));
    const b = gvList(await desk.run('gsettings', ['get', GN_ITEM, 'binding']))[0] || (await desk.run('gsettings', ['get', GN_ITEM, 'binding']) || '').trim().replace(/^'|'$/g, '');
    const c = (await desk.run('gsettings', ['get', GN_ITEM, 'command']) || '').trim().replace(/^'|'$/g, '');
    return { backend: 'gnome', bound: list.includes(GN_PATH) && b === '<Super>period' && !!c, cmd: c || null };
  }
  if (m === 'kde') {
    try {
      const keys = await kga(async call => flat((await call('shortcutKeys', 'as', [act(OUR_ID, 'Emoji (tapeo)')]))[0]));
      let cmd = null; try { cmd = (fs.readFileSync(path.join(data(), 'kglobalaccel', OUR_ID), 'utf8').match(/^Exec=(.*)$/m) || [])[1] || null; } catch {}
      return { backend: 'kde', bound: keys.includes(META_DOT) && !!cmd, cmd };
    } catch (e) { return { backend: 'kde', bound: false, error: e.message }; }
  }
  return { backend: null, bound: false };
}

function info() {
  const m = mode();
  const how = {
    kde: tr('Meta + . öffnet sofort die Emoji-Auswahl von tapeo mit allen aktuellen Emoji, die deine Emoji-Schrift kennt. Ein Klick oder Enter fügt es direkt ein, wo du gerade schreibst.'),
    gnome: tr('Super + . öffnet das Emoji-Fenster von tapeo. Ein Klick fügt das Emoji direkt ein, wo du gerade schreibst.'),
    other: tr('Meta + . öffnet das Emoji-Fenster von tapeo. Ein Klick fügt das Emoji direkt ein, wo du gerade schreibst.'),
    manual: tr('Lege in den Einstellungen deiner Oberfläche ein Tastenkürzel (z. B. Super + .) für diesen Befehl an: {0}', cmdText()),
  }[m];
  const grant = (desk.wayland() ? (desk.kde() || desk.gnome() || !desk.has('wtype')) : !desk.has('xdotool')) ? true : false;
  const first = grant ? ' ' + tr('Beim Einschalten fragt die Oberfläche einmal, ob tapeo Tastatureingaben senden darf.') : '';
  return { mode: m, grant, how: how + first };
}

module.exports = { on, off, refresh, info, mode, cmdText, cmdLine, query, KEY, OUR_ID };
