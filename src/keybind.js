// Tastenkürzel auf Oberflächen außer KDE und GNOME (die haben eigene Wege in emojikey.js / snip.js).
// Seb, 07.12.2026: „kann man das nicht eintragen lassen?“ – statt „trag den Befehl selbst ein“ setzt tapeo das Kürzel
// dort, wo die Oberfläche es von außen zulässt, und nimmt es beim Ausschalten genau wieder heraus:
//   xfce      xfconf-query, Kanal xfce4-keyboard-shortcuts, /commands/custom/<Kürzel> (wirkt sofort)
//   cinnamon  gsettings org.cinnamon.desktop.keybindings custom-list + eigenes custom-keybinding (wirkt sofort)
//   mate      gsettings org.mate.control-center.keybinding unter /org/mate/desktop/keybindings/<id>/ (wirkt sofort)
//   sway      swaymsg bindsym (gilt bis zum Abmelden; tapeo setzt es bei jedem Start neu, refresh())
//   hyprland  hyprctl keyword bind (ebenso)
//   labwc     eigener, markierter Block in ~/.config/labwc/rc.xml + labwc --reconfigure
//   gnome     gsettings media-keys custom-keybindings (eigener Pfad /…/custom-keybindings/tapeo-<id>/); nur für Fälle,
//             die nicht schon eigene GNOME-Wege haben (z. B. Spectacle als Ausschnitt-Werkzeug statt der GNOME-Leiste)
// Belegte das Kürzel vorher etwas anderes, wird das gemerkt (keybind-<id>.json) und beim Ausschalten zurückgelegt.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const { log } = require('./log');

const cfgHome = () => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const tapeoDir = () => process.env.TAPEO_TEST_HOME || path.join(cfgHome(), 'tapeo');
const memo = id => path.join(tapeoDir(), `keybind-${id}.json`);
const readMemo = id => { try { return JSON.parse(fs.readFileSync(memo(id), 'utf8')); } catch { return null; } };
const writeMemo = (id, v) => { try { fs.mkdirSync(tapeoDir(), { recursive: true }); fs.writeFileSync(memo(id), JSON.stringify(v)); } catch {} };
const dropMemo = id => { try { fs.unlinkSync(memo(id)); } catch {} };

const is = n => desk.names().split(/[:;,\s]+/).includes(n);
function backend() {
  if (process.env.TAPEO_TEST_KEYBIND) return process.env.TAPEO_TEST_KEYBIND;
  if (is('xfce') && desk.has('xfconf-query')) return 'xfce';
  if ((is('x-cinnamon') || is('cinnamon')) && desk.has('gsettings')) return 'cinnamon';
  if (is('mate') && desk.has('gsettings')) return 'mate';
  if ((is('sway') || process.env.SWAYSOCK) && desk.has('swaymsg')) { swaySock(); return 'sway'; }
  if ((is('hyprland') || process.env.HYPRLAND_INSTANCE_SIGNATURE) && desk.has('hyprctl')) return 'hyprland';
  if (is('labwc') && desk.has('labwc')) return 'labwc';
  if (desk.gnome() && desk.has('gsettings')) return 'gnome';
  return null;
}
// Kürzel als { shift, key } mit Super/Meta, oder { ctrl, shift, key } mit Strg statt Meta; key ist ein X-Keysym-Name.
const fmt = {
  xfce: k => k.ctrl ? '<Primary>' + (k.shift ? '<Shift>' : '') + k.key : (k.shift ? '<Shift>' : '') + '<Super>' + k.key,
  cinnamon: k => k.ctrl ? '<Primary>' + (k.shift ? '<Shift>' : '') + k.key : (k.shift ? '<Shift>' : '') + '<Super>' + k.key,
  mate: k => (k.ctrl ? '<Control>' : '<Mod4>') + (k.shift ? '<Shift>' : '') + k.key,
  sway: k => (k.ctrl ? 'Ctrl+' : 'Mod4+') + (k.shift ? 'Shift+' : '') + k.key,
  hyprland: k => (k.ctrl ? 'CTRL' : 'SUPER') + (k.shift ? ' SHIFT' : '') + ',' + k.key,
  labwc: k => (k.ctrl ? 'C-' : 'W-') + (k.shift ? 'S-' : '') + k.key,
  gnome: k => (k.ctrl ? '<Control>' : '<Super>') + (k.shift ? '<Shift>' : '') + k.key,
};
const label = k => (k.ctrl ? 'Strg + ' : 'Meta + ') + (k.shift ? 'Umschalt + ' : '') + ({ period: '.' }[k.key] || k.key.toUpperCase());

const gvList = s => (s || '').trim().replace(/^@as\s*/, '').match(/'([^']*)'/g)?.map(x => x.slice(1, -1)) || [];
const gvStr = a => '[' + a.map(x => `'${String(x).replace(/'/g, "\\'")}'`).join(', ') + ']';
const gq = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const run = (cmd, args, ms) => { if (cmd === 'swaymsg') swaySock(); return desk.run(cmd, args, ms); };
// swaymsg braucht SWAYSOCK; Sway setzt es für seine Programme, sonst den Socket im Laufzeitordner suchen.
function swaySock() {
  if (process.env.SWAYSOCK) return;
  const dir = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
  try { const f = fs.readdirSync(dir).filter(x => /^sway-ipc\..*\.sock$/.test(x)).sort().pop(); if (f) process.env.SWAYSOCK = path.join(dir, f); } catch {}
}
const ok = r => r !== null;

const CIN = 'org.cinnamon.desktop.keybindings';
async function cinReload(id, want) {
  const list = gvList(await run('gsettings', ['get', CIN, 'custom-list'])).filter(x => x !== '__dummy__' && x !== 'tapeo-' + id);
  const next = want ? [...list, 'tapeo-' + id] : list;
  await run('gsettings', ['set', CIN, 'custom-list', gvStr([...next, '__dummy__'])]);
  await run('gsettings', ['set', CIN, 'custom-list', gvStr(next)]);
}
const cinItem = id => `${CIN}.custom-keybinding:/org/cinnamon/desktop/keybindings/custom-keybindings/tapeo-${id}/`;
const GN = 'org.gnome.settings-daemon.plugins.media-keys';
const gnPath = id => `/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/tapeo-${id}/`;
const gnItem = id => `${GN}.custom-keybinding:${gnPath(id)}`;
const gvOne = s => { const m = (s || '').trim().match(/^'((?:[^'\\]|\\.)*)'$/); return m ? m[1].replace(/\\(.)/g, '$1') : null; };
const mateItem = id => `org.mate.control-center.keybinding:/org/mate/desktop/keybindings/tapeo-${id}/`;
const LABWC = () => path.join(cfgHome(), 'labwc', 'rc.xml');
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const lwStart = id => `<!-- tapeo:${id} -->`, lwEnd = id => `<!-- /tapeo:${id} -->`;

async function bind(id, name, key, cmd) {
  const b = backend();
  if (!b) return false;
  const k = fmt[b](key);
  try {
    if (b === 'xfce') {
      const prop = '/commands/custom/' + k;
      const prev = await run('xfconf-query', ['-c', 'xfce4-keyboard-shortcuts', '-p', prop]);
      if (prev !== null && prev.trim() && prev.trim() !== cmd && !readMemo(id)) writeMemo(id, { prev: prev.trim() });
      await run('xfconf-query', ['-c', 'xfce4-keyboard-shortcuts', '-p', prop, '-n', '-t', 'string', '-s', cmd]);
    } else if (b === 'cinnamon') {
      // Erst den Eintrag, dann die Liste: Cinnamon liest Einträge nur, wenn sich custom-list ändert. Der Umweg über
      // „__dummy__“ ist derselbe wie in Cinnamons Tastatur-Einstellungen und zwingt das Neueinlesen.
      await run('gsettings', ['set', cinItem(id), 'name', gq(name)]);
      await run('gsettings', ['set', cinItem(id), 'command', gq(cmd)]);
      await run('gsettings', ['set', cinItem(id), 'binding', gvStr([k])]);
      await cinReload(id, true);
    } else if (b === 'mate') {
      await run('gsettings', ['set', mateItem(id), 'name', gq(name)]);
      await run('gsettings', ['set', mateItem(id), 'action', gq(cmd)]);
      await run('gsettings', ['set', mateItem(id), 'binding', gq(k)]);
    } else if (b === 'sway') {
      const r = await run('swaymsg', ['--', 'bindsym', '--no-warn', k, 'exec', cmd]);
      if (!ok(r)) throw new Error('swaymsg bindsym schlug fehl');
      writeMemo(id, { sway: k, cmd });
    } else if (b === 'hyprland') {
      await run('hyprctl', ['keyword', 'unbind', k]);
      const r = await run('hyprctl', ['keyword', 'bind', k + ',exec,' + cmd]);
      if (!ok(r) || /error|invalid/i.test(r)) throw new Error('hyprctl: ' + (r || '').trim());
      writeMemo(id, { hypr: k, cmd });
    } else if (b === 'gnome') {
      await run('gsettings', ['set', gnItem(id), 'name', gq(name)]);
      await run('gsettings', ['set', gnItem(id), 'command', gq(cmd)]);
      await run('gsettings', ['set', gnItem(id), 'binding', gq(k)]);
      const list = gvList(await run('gsettings', ['get', GN, 'custom-keybindings']));
      if (!list.includes(gnPath(id))) await run('gsettings', ['set', GN, 'custom-keybindings', gvStr([...list, gnPath(id)])]);
    } else if (b === 'labwc') {
      labwcWrite(id, `<keybind key="${k}"><action name="Execute" command="${xmlEsc(cmd)}" /></keybind>`);
      await run('labwc', ['--reconfigure']);
    }
    const q = await query(id, key);
    log('Kürzel', label(key), '(' + b + '):', q.bound ? 'gesetzt' : 'nicht übernommen');
    return q.bound;
  } catch (e) { log('Kürzel', label(key), '(' + b + '):', e.message); return false; }
}

async function unbind(id, key) {
  const b = backend();
  if (!b) return;
  const k = fmt[b](key), m = readMemo(id);
  try {
    if (b === 'xfce') {
      const prop = '/commands/custom/' + k;
      if (m && m.prev) await run('xfconf-query', ['-c', 'xfce4-keyboard-shortcuts', '-p', prop, '-n', '-t', 'string', '-s', m.prev]);
      else await run('xfconf-query', ['-c', 'xfce4-keyboard-shortcuts', '-p', prop, '-r']);
    } else if (b === 'cinnamon') {
      for (const f of ['name', 'command', 'binding']) await run('gsettings', ['reset', cinItem(id), f]);
      await cinReload(id, false);
    } else if (b === 'mate') {
      for (const f of ['name', 'action', 'binding']) await run('gsettings', ['reset', mateItem(id), f]);
    } else if (b === 'sway') {
      await run('swaymsg', ['--', 'unbindsym', k]);
    } else if (b === 'hyprland') {
      await run('hyprctl', ['keyword', 'unbind', k]);
    } else if (b === 'gnome') {
      const list = gvList(await run('gsettings', ['get', GN, 'custom-keybindings']));
      await run('gsettings', ['set', GN, 'custom-keybindings', gvStr(list.filter(x => x !== gnPath(id)))]);
      for (const f of ['name', 'command', 'binding']) await run('gsettings', ['reset', gnItem(id), f]);
    } else if (b === 'labwc') {
      labwcWrite(id, null); await run('labwc', ['--reconfigure']);
    }
  } catch (e) { log('Kürzel aus', label(key), '(' + b + '):', e.message); }
  dropMemo(id);
}

// Ist das Kürzel wirklich eingetragen, und auf welchen Befehl? (für Launcher-Anzeige und Selbsttest)
async function query(id, key) {
  const b = backend();
  if (!b) return { backend: null, bound: false };
  const k = fmt[b](key);
  let cmd = null;
  try {
    if (b === 'xfce') cmd = (await run('xfconf-query', ['-c', 'xfce4-keyboard-shortcuts', '-p', '/commands/custom/' + k]) || '').trim() || null;
    else if (b === 'cinnamon') {
      const list = gvList(await run('gsettings', ['get', CIN, 'custom-list']));
      const bnd = gvList(await run('gsettings', ['get', cinItem(id), 'binding']));
      if (list.includes('tapeo-' + id) && bnd.includes(k)) cmd = gvList(await run('gsettings', ['get', cinItem(id), 'command']))[0] || null;
    } else if (b === 'mate') {
      const bnd = gvList(await run('gsettings', ['get', mateItem(id), 'binding']))[0];
      if (bnd === k) cmd = gvList(await run('gsettings', ['get', mateItem(id), 'action']))[0] || null;
    } else if (b === 'sway') {
      // swaymsg kennt keine Liste der Kürzel; gemerkt wird, was tapeo in dieser Sitzung gesetzt hat.
      const m = readMemo(id); cmd = m && m.sway === k ? m.cmd : null;
    } else if (b === 'hyprland') {
      const j = JSON.parse(await run('hyprctl', ['binds', '-j']) || '[]');
      const [mods, key2] = k.split(',');
      const hit = j.find(x => x.key === key2 && x.dispatcher === 'exec' && (x.modmask === (mods.includes('CTRL') ? 4 : 64) + (mods.includes('SHIFT') ? 1 : 0)));
      cmd = hit ? hit.arg : null;
    } else if (b === 'gnome') {
      const list = gvList(await run('gsettings', ['get', GN, 'custom-keybindings']));
      if (list.includes(gnPath(id)) && gvOne(await run('gsettings', ['get', gnItem(id), 'binding'])) === k) cmd = gvOne(await run('gsettings', ['get', gnItem(id), 'command']));
    } else if (b === 'labwc') {
      const t = fs.readFileSync(LABWC(), 'utf8');
      const i = t.indexOf(lwStart(id)), j = t.indexOf(lwEnd(id));
      if (i >= 0 && j > i && t.slice(i, j).includes(`key="${k}"`)) cmd = (t.slice(i, j).match(/command="([^"]*)"/) || [])[1]?.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&') || null;
    }
  } catch {}
  return { backend: b, key: k, bound: !!cmd, cmd };
}

// labwc: eigener Block zwischen Markierungen in <keyboard>; fehlt rc.xml, eine neue mit <default />,
// damit labwcs eigene Kürzel erhalten bleiben.
function labwcWrite(id, entry) {
  const f = LABWC();
  let t = null; try { t = fs.readFileSync(f, 'utf8'); } catch {}
  if (t === null) { if (!entry) return; t = '<?xml version="1.0"?>\n<labwc_config>\n  <keyboard>\n    <default />\n  </keyboard>\n</labwc_config>\n'; }
  const i = t.indexOf(lwStart(id)), j = t.indexOf(lwEnd(id));
  if (i >= 0 && j > i) t = t.slice(0, i).replace(/[ \t]*$/, '') + t.slice(j + lwEnd(id).length).replace(/^\n/, '');
  if (entry) {
    if (!/<keyboard>/.test(t)) t = t.replace(/<\/labwc_config>/, '  <keyboard>\n    <default />\n  </keyboard>\n</labwc_config>');
    t = t.replace(/<\/keyboard>/, `    ${lwStart(id)}${entry}${lwEnd(id)}\n  </keyboard>`);
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t);
}

// sway/Hyprland vergessen Kürzel beim Abmelden: beim Start von tapeo neu setzen (nur, wenn es an ist).
async function refresh(id, name, key, cmd) {
  const b = backend();
  if (b === 'sway' || b === 'hyprland') return bind(id, name, key, cmd);
  if (b) { const q = await query(id, key); if (q.cmd !== cmd) return bind(id, name, key, cmd); }
  return true;
}

const labwcHas = id => { try { return fs.readFileSync(LABWC(), 'utf8').includes(lwStart(id)); } catch { return false; } };

module.exports = { backend, bind, unbind, query, refresh, fmt, label, swaySock, labwcWrite, labwcHas };
