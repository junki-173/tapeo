// Bildschirmausschnitt mit Meta + Umschalt + S, wie Win + Umschalt + S unter Windows (Merkzettel 26.11.2026).
// tapeo nimmt jeweils das Werkzeug der Oberfläche und legt nur das Kürzel darauf:
//   KDE:   eigener kglobalaccel-Befehl `spectacle -rbc` (Bereich wählen, ohne Fenster, in die Zwischenablage;
//          Spectacle meldet sich mit einer Benachrichtigung). Gehört das Kürzel schon jemandem, wird es ihm
//          genommen und beim Ausschalten zurückgegeben (wie beim Emoji-Kürzel, emojikey.js).
//   GNOME: Super + Umschalt + S zusätzlich auf die eingebaute Bildschirmfoto-Oberfläche (show-screenshot-ui).
//   Sonst: vorhandenes Werkzeug suchen (flameshot, xfce4-screenshooter, gnome-screenshot) und das Kürzel über
//          keybind.js setzen.
// Wahl (Seb, 07.12.2026: „für alle Features entscheidbar, ob man tapeo-Optimum oder Distro-Natives nutzen will“;
// „Spectacle ist richtig gut“): pref 'native' = Werkzeug der Oberfläche (Standard), 'spectacle' = tapeo-Empfehlung,
// fehlt es, installiert der Launcher es auf Wunsch über die Paketverwaltung (sysinstall.js). Unter KDE ist beides
// dasselbe, dort gibt es keine Wahl.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const conf = () => process.env.TAPEO_TEST_HOME || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'tapeo');
const OUR_ID = 'tapeo-snip.desktop', NAME = 'Bildschirmausschnitt (tapeo)';
const META_SHIFT_S = 0x10000000 | 0x02000000 | 0x53; // Qt::MetaModifier | Qt::ShiftModifier | Qt::Key_S
const KGA = { dest: 'org.kde.kglobalaccel', path: '/kglobalaccel', iface: 'org.kde.KGlobalAccel' };
const act = (comp, name) => [comp, '_launch', name, name];
const seqs = keys => keys.map(k => [[k, 0, 0, 0]]);
const flat = r => (r || []).map(x => (Array.isArray(x[0]) ? x[0][0] : x[0])).filter(Boolean);
const stateFile = () => path.join(conf(), 'snip-kde.json');

const GN_SCHEMA = 'org.gnome.shell.keybindings', GN_KEY = 'show-screenshot-ui', GN_BIND = '<Super><Shift>s';
const gvList = s => (s || '').trim().replace(/^@as\s*/, '').match(/'([^']*)'/g)?.map(x => x.slice(1, -1)) || [];
const gvStr = a => '[' + a.map(x => `'${x}'`).join(', ') + ']';

// Werkzeuge außerhalb von KDE und GNOME, in dieser Reihenfolge
let gnSchema = null;
function gnomeSchema() {
  if (gnSchema === null) { try { require('node:child_process').execFileSync('gsettings', ['list-keys', 'org.gnome.shell.keybindings'], { stdio: 'ignore', timeout: 3000 }); gnSchema = true; } catch { gnSchema = false; } }
  return gnSchema;
}
const TOOLS = [['flameshot', 'flameshot gui'], ['xfce4-screenshooter', 'xfce4-screenshooter -r -c'], ['gnome-screenshot', 'gnome-screenshot -a -c'], ['spectacle', 'spectacle -rbc']];

const keybind = require('./keybind');
const KEY = { shift: true, key: 's' };
const SPECTACLE = 'spectacle -rbc';
let pref = 'native';
const setPref = p => { pref = p === 'spectacle' ? 'spectacle' : 'native'; };
const getPref = () => pref;
const manualCmd = () => { const t = TOOLS.find(([b]) => desk.has(b)); return t ? t[1] : null; };
const toolName = () => { const t = TOOLS.find(([b]) => desk.has(b)); return t ? t[0] : null; };
function mode() {
  if (desk.kde() && desk.has('spectacle')) return 'kde';
  if (pref === 'spectacle' && desk.has('spectacle') && keybind.backend()) return 'spectacle';
  // Die Bildschirmfoto-Leiste gehört zur GNOME Shell; ohne deren Schema (nur Mutter) gibt es sie nicht.
  if (desk.gnome() && desk.has('gsettings') && gnomeSchema()) return 'gnome';
  if (keybind.backend() && manualCmd()) return 'other';
  return 'manual';
}

async function kga(fn) {
  const { Bus } = require('./dbus');
  const bus = await Bus.connect();
  try { return await fn((member, sig, body) => bus.call({ ...KGA, member, sig }, body)); } finally { bus.close(); }
}
async function kdeOn() {
  const dir = path.join(data(), 'kglobalaccel');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, OUR_ID), `[Desktop Entry]\nType=Application\nName=${NAME}\nExec=spectacle -rbc\nIcon=spectacle\nX-KDE-GlobalAccel-CommandShortcut=true\nX-KDE-Shortcuts=Meta+Shift+S\nStartupNotify=false\n`);
  return kga(async call => {
    const ours = act(OUR_ID, NAME);
    let owner = null;
    try { const [a] = await call('actionList', '(ai)', [[META_SHIFT_S, 0, 0, 0]]); if (a && a.length >= 4 && a[0]) owner = a; } catch {}
    let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
    if (owner && owner[0] !== OUR_ID) {
      let was = []; try { [was] = await call('shortcutKeys', 'as', [owner]); } catch {}
      was = flat(was);
      if (was.includes(META_SHIFT_S)) {
        if (!st.owner) { st = { owner, keys: was }; try { fs.mkdirSync(conf(), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(st)); } catch {} }
        await call('setForeignShortcutKeys', 'asa(ai)', [owner, seqs(was.filter(k => k !== META_SHIFT_S))]);
      }
    }
    await call('doRegister', 'as', [[OUR_ID, '', NAME, '']]);
    try { await call('unregister', 'ss', [OUR_ID, '']); } catch {}
    await call('setForeignShortcutKeys', 'asa(ai)', [ours, seqs([META_SHIFT_S])]);
    const [now] = await call('shortcutKeys', 'as', [ours]);
    const ok = flat(now).includes(META_SHIFT_S);
    log('Ausschnitt-Kürzel KDE:', ok ? 'Meta+Shift+S gehört tapeo' : 'nicht übernommen', owner ? 'vorher bei ' + owner[0] : '');
    if (!ok) throw new Error('kglobalaccel hat Meta+Shift+S nicht übernommen');
    return true;
  });
}
async function kdeOff() {
  try { fs.unlinkSync(path.join(data(), 'kglobalaccel', OUR_ID)); } catch {}
  let st = {}; try { st = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
  await kga(async call => {
    try { await call('setForeignShortcutKeys', 'asa(ai)', [act(OUR_ID, NAME), []]); } catch {}
    try { await call('unregister', 'ss', [OUR_ID, '_launch']); } catch {}
    if (st.owner) await call('setForeignShortcutKeys', 'asa(ai)', [st.owner, seqs(st.keys || [META_SHIFT_S])]);
  }).catch(e => log('Ausschnitt-Kürzel KDE aus:', e.message));
  try { fs.unlinkSync(stateFile()); } catch {}
}
async function gnomeOn() {
  const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, GN_KEY]));
  if (!list.includes(GN_BIND)) await desk.run('gsettings', ['set', GN_SCHEMA, GN_KEY, gvStr([...list, GN_BIND])]);
  const now = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, GN_KEY]));
  if (!now.includes(GN_BIND)) throw new Error('gsettings hat das Kürzel nicht übernommen');
  return true;
}
async function gnomeOff() {
  const list = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, GN_KEY]));
  if (list.includes(GN_BIND)) await desk.run('gsettings', ['set', GN_SCHEMA, GN_KEY, gvStr(list.filter(x => x !== GN_BIND))]);
}

async function on() {
  const m = mode();
  try {
    if (m === 'kde') await kdeOn(); else if (m === 'gnome') await gnomeOn();
    else if (m === 'spectacle') { if (!await keybind.bind('snip', NAME, KEY, SPECTACLE)) throw new Error('Kürzel nicht übernommen (' + keybind.backend() + ')'); }
    else if (m === 'other') { if (!await keybind.bind('snip', NAME, KEY, manualCmd())) throw new Error('Kürzel nicht übernommen (' + keybind.backend() + ')'); }
    else return false;
    log('Ausschnitt-Kürzel an (' + m + ')');
    return true;
  } catch (e) { log('Ausschnitt-Kürzel:', e.message); return false; }
}
async function off() {
  try { if (desk.kde()) await kdeOff(); if (desk.gnome() && desk.has('gsettings')) await gnomeOff(); if (keybind.backend()) await keybind.unbind('snip', KEY); } catch (e) { log('Ausschnitt-Kürzel aus:', e.message); }
}

function info() {
  const m = mode(), cmd = manualCmd();
  if (m === 'kde') return { mode: m, can: true, how: tr('Meta + Umschalt + S: Bereich aufziehen, das Bild liegt sofort in der Zwischenablage (Strg + V fügt es ein). Spectacle meldet sich kurz und bietet Speichern an.') };
  if (m === 'spectacle') return { mode: m, can: true, how: tr('Meta + Umschalt + S startet Spectacle: Bereich aufziehen, das Bild liegt sofort in der Zwischenablage. Spectacle meldet sich kurz und bietet Speichern an.') };
  if (m === 'other') return { mode: m, can: true, how: tr('Meta + Umschalt + S startet {0}: Bereich wählen, das Bild liegt in der Zwischenablage.', toolName()) };
  if (m === 'gnome') return { mode: m, can: true, how: tr('Super + Umschalt + S öffnet die Bildschirmfoto-Leiste von GNOME: Bereich wählen, das Bild liegt in der Zwischenablage und unter Bilder → Bildschirmfotos.') };
  return { mode: m, can: false, how: cmd ? tr('Deine Oberfläche lässt tapeo das Kürzel nicht selbst setzen. Lege in ihren Einstellungen Meta + Umschalt + S auf diesen Befehl: {0}', cmd) : tr('Kein Bildschirmfoto-Werkzeug gefunden. Installiere z. B. Flameshot und lege Meta + Umschalt + S auf „flameshot gui“.') };
}

// Für den Selbsttest und die Anzeige: ist das Kürzel wirklich eingetragen, und worauf?
async function query() {
  const m = mode();
  if (m === 'other' || m === 'spectacle') return keybind.query('snip', KEY);
  if (m === 'gnome') { const l = gvList(await desk.run('gsettings', ['get', GN_SCHEMA, GN_KEY])); return { backend: 'gnome', bound: l.includes(GN_BIND), cmd: 'show-screenshot-ui' }; }
  if (m === 'kde') {
    try {
      const keys = await kga(async call => flat((await call('shortcutKeys', 'as', [act(OUR_ID, NAME)]))[0]));
      let cmd = null; try { cmd = (fs.readFileSync(path.join(data(), 'kglobalaccel', OUR_ID), 'utf8').match(/^Exec=(.*)$/m) || [])[1] || null; } catch {}
      return { backend: 'kde', bound: keys.includes(META_SHIFT_S) && !!cmd, cmd };
    } catch (e) { return { backend: 'kde', bound: false, error: e.message }; }
  }
  return { backend: null, bound: false };
}
async function refresh() {
  const m = mode();
  if (m === 'other' || m === 'spectacle') await keybind.refresh('snip', NAME, KEY, m === 'spectacle' ? SPECTACLE : manualCmd()).catch(() => {});
}

// Für den Launcher: welches Werkzeug ist das der Oberfläche, und gibt es die Wahl überhaupt?
function choice() {
  if (desk.kde()) return { show: false };
  const native = desk.gnome() && gnomeSchema() ? 'GNOME' : (toolName() || null);
  const sys = require('./sysinstall');
  return {
    show: !!(keybind.backend() || (desk.gnome() && gnomeSchema())), pref, native,
    spectacle: desk.has('spectacle'), canInstall: sys.can(), manual: sys.manual(['spectacle']),
  };
}

module.exports = { on, off, info, mode, query, refresh, choice, setPref, getPref, META_SHIFT_S, OUR_ID, NAME, SPECTACLE };
