// „Numblock immer an“ (Seb, 17.12.2026). Unter Windows ist der Ziffernblock nach dem Anmelden einfach an; unter Linux
// hängt das an der Oberfläche. Jede hat dafür eine eigene Einstellung, tapeo setzt genau die und merkt sich den alten
// Wert (numlock.json), damit Ausschalten ihn zurücklegt:
//   kde       kcminputrc [Keyboard] NumLock=0 (0 an, 1 aus, 2 lassen). KWin liest das nur beim Anmelden (xkb.cpp, s_startup)
//   gnome     gsettings org.gnome.desktop.peripherals.keyboard, ebenso cinnamon und mate mit eigenem Schema:
//             remember-numlock-state + numlock-state. Die Oberfläche schreibt dort aber mit, was man drückt: einmal Num
//             aus, und es bliebe nach dem nächsten Anmelden aus. Darum beobachtet tapeo den Wert und stellt ihn zurück.
//   xfce      xfconf keyboards /Default/Numlock + /Default/RestoreNumlock (xfsettingsd schreibt beim Abmelden mit;
//             das holt apply() beim nächsten Start nach)
//   hyprland  hyprctl keyword input:numlock_by_default (gilt bis zum Abmelden, refresh() setzt es neu; wirkt sofort)
//   labwc     markierter Block <numlock>on</numlock> in rc.xml
//   x11       andere X11-Oberflächen: nur schalten, beim Start von tapeo
// Sway wertet xkb_numlock nur beim Laden seiner Konfiguration aus (keyboard.c): da hilft nur die Zeile dort.
// Unter X11 schaltet tapeo zusätzlich sofort um (numlockx, sonst xdotool). Die Num-Taste selbst bleibt frei benutzbar.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const desk = require('./desktop');
const keybind = require('./keybind');
const { log } = require('./log');
const { iniGet, iniSet } = require('./ini');
const { t: tr, N } = require('./i18n');

const cfgHome = () => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const memo = () => path.join(process.env.TAPEO_TEST_HOME || path.join(cfgHome(), 'tapeo'), 'numlock.json');
const readMemo = () => { try { return JSON.parse(fs.readFileSync(memo(), 'utf8')); } catch { return null; } };
const writeMemo = v => { fs.mkdirSync(path.dirname(memo()), { recursive: true }); fs.writeFileSync(memo(), JSON.stringify(v)); };

const SCHEMA = { gnome: 'org.gnome.desktop.peripherals.keyboard', cinnamon: 'org.cinnamon.desktop.peripherals.keyboard', mate: 'org.mate.peripherals-keyboard' };
const LINE = 'input type:keyboard xkb_numlock enabled';
const tool = () => desk.has('numlockx') ? 'numlockx' : desk.has('xdotool') ? 'xdotool' : null;

function mode() {
  if (process.env.TAPEO_TEST_NUMLOCK) return process.env.TAPEO_TEST_NUMLOCK;
  if (desk.kde()) return 'kde';
  const b = keybind.backend();
  if (b && b !== 'sway') return b;
  if (b === 'sway') return 'sway';
  if (!desk.wayland()) return tool() ? 'x11' : 'need-x11';
  return 'none';
}
const can = m => !['sway', 'need-x11', 'none'].includes(m);

// Leuchtet Num gerade? X11 fragt den Server, sonst die Lämpchen der Tastaturen (für alle lesbar). null = unbekannt.
async function lit() {
  if (!desk.wayland() && desk.has('xset')) {
    const m = (await desk.run('xset', ['q']) || '').match(/Num Lock:\s*(on|off)/);
    if (m) return m[1] === 'on';
  }
  const dir = process.env.TAPEO_TEST_LEDS || '/sys/class/leds';
  let seen = null;
  try {
    for (const d of fs.readdirSync(dir)) {
      if (!d.endsWith('::numlock')) continue;
      seen = seen || +fs.readFileSync(path.join(dir, d, 'brightness'), 'utf8') > 0;
    }
  } catch {}
  return seen;
}
// Sofort einschalten: geht von außen nur unter X11. xdotool drückt die Taste, darf also nur, wenn Num sicher aus ist.
async function live() {
  if (desk.wayland()) return;
  if (desk.has('numlockx')) await desk.run('numlockx', ['on']);
  else if (desk.has('xdotool') && await lit() === false) await desk.run('xdotool', ['key', 'Num_Lock']);
}

const gget = (s, k) => desk.run('gsettings', ['get', s, k]).then(v => v === null ? null : v.trim());
const gset = (s, k, v) => desk.run('gsettings', ['set', s, k, v]);
const xfget = p => desk.run('xfconf-query', ['-c', 'keyboards', '-p', p]).then(v => v === null ? null : v.trim());
const xfset = (p, v) => v === null ? desk.run('xfconf-query', ['-c', 'keyboards', '-p', p, '-r'])
  : desk.run('xfconf-query', ['-c', 'keyboards', '-p', p, '-n', '-t', 'bool', '-s', v]);
// numlock-state ist je nach Fassung ein Wahrheitswert (true) oder eine Auswahl ('on')
const onVal = cur => /^(true|false)$/.test(cur) ? 'true' : "'on'";
const kfile = () => path.join(cfgHome(), 'kcminputrc');
const kread = () => { try { return fs.readFileSync(kfile(), 'utf8'); } catch { return ''; } };
async function kset(v) {
  if (desk.has('kwriteconfig6')) await desk.run('kwriteconfig6', ['--file', 'kcminputrc', '--group', 'Keyboard', '--key', 'NumLock', v]);
  else { fs.mkdirSync(cfgHome(), { recursive: true }); fs.writeFileSync(kfile(), iniSet(kread(), 'Keyboard', 'NumLock', v)); }
}

// Steht die Einstellung der Oberfläche auf „an“? Liefert { on, prev }: prev ist das, was off() zurücklegt.
async function query() {
  const m = mode();
  if (m === 'kde') { const v = iniGet(kread(), 'Keyboard', 'NumLock'); return { on: v === '0', prev: v }; }
  if (SCHEMA[m]) {
    const r = await gget(SCHEMA[m], 'remember-numlock-state'), n = await gget(SCHEMA[m], 'numlock-state');
    return { on: r === 'true' && n !== null && n === onVal(n), prev: [r, n] };
  }
  if (m === 'xfce') { const r = await xfget('/Default/RestoreNumlock'), n = await xfget('/Default/Numlock'); return { on: n === 'true' && r !== 'false', prev: [r, n] }; }
  if (m === 'hyprland') {
    let v = null; try { const j = JSON.parse(await desk.run('hyprctl', ['getoption', 'input:numlock_by_default', '-j'])); v = j.int ?? (j.bool === undefined ? null : +j.bool); } catch {}
    return { on: v === 1, prev: v };
  }
  if (m === 'labwc') return { on: keybind.labwcHas('numlock'), prev: null };
  if (m === 'x11') return { on: await lit() === true, prev: null };
  return { on: false, prev: null };
}

async function apply(m) {
  if (m === 'kde') await kset('0');
  else if (SCHEMA[m]) {
    const n = await gget(SCHEMA[m], 'numlock-state');
    if (n !== null) { await gset(SCHEMA[m], 'remember-numlock-state', 'true'); await gset(SCHEMA[m], 'numlock-state', onVal(n)); }
  } else if (m === 'xfce') { await xfset('/Default/RestoreNumlock', 'true'); await xfset('/Default/Numlock', 'true'); }
  else if (m === 'hyprland') await desk.run('hyprctl', ['keyword', 'input:numlock_by_default', 'true']);
  else if (m === 'labwc') { keybind.labwcWrite('numlock', '<numlock>on</numlock>'); await desk.run('labwc', ['--reconfigure']); }
  await live();
}

// GNOME, Cinnamon, MATE: drückt jemand Num aus, merkt sich die Oberfläche das für das nächste Anmelden. Zurückstellen
// ändert nur das Gemerkte, nicht die Taste.
let child = null, active = false;
function watch(m) {
  if (child || !SCHEMA[m]) return;
  const c = child = spawn('gsettings', ['monitor', SCHEMA[m], 'numlock-state'], { stdio: ['ignore', 'pipe', 'ignore'] });
  c.stdout.on('data', d => {
    const v = String(d).trim().split('\n').pop().replace(/^numlock-state:\s*/, '');
    if (active && v !== onVal(v)) gset(SCHEMA[m], 'numlock-state', onVal(v));
  });
  c.on('error', e => log('Numblock:', e.message));
  c.on('exit', () => { if (child === c) child = null; });
}
function stop() { active = false; const c = child; child = null; if (c) try { c.kill(); } catch {} }

async function on() {
  const m = mode();
  if (!can(m)) return { ok: false };
  const q = await query();
  if (!readMemo()) writeMemo({ mode: m, prev: q.prev });
  await apply(m);
  const ok = (await query()).on || (m === 'x11' && await lit() === null);
  if (!ok) { await off(); log('Numblock: Einstellung nicht übernommen (' + m + ')'); return { ok: false }; }
  active = true; watch(m);
  log('Numblock immer an: an (' + m + ')');
  return { ok: true, lit: await lit() };
}
async function off() {
  stop();
  const x = readMemo(); if (!x) return;
  const m = x.mode, p = x.prev;
  if (m === 'kde') await kset(p === null ? '2' : p);
  else if (SCHEMA[m] && p) {
    if (p[1] !== null) await gset(SCHEMA[m], 'numlock-state', p[1]);
    if (p[0] !== null) await gset(SCHEMA[m], 'remember-numlock-state', p[0]);
  } else if (m === 'xfce' && p) { await xfset('/Default/Numlock', p[1]); await xfset('/Default/RestoreNumlock', p[0]); }
  else if (m === 'hyprland') await desk.run('hyprctl', ['keyword', 'input:numlock_by_default', p ? 'true' : 'false']);
  else if (m === 'labwc') { keybind.labwcWrite('numlock', null); await desk.run('labwc', ['--reconfigure']); }
  try { fs.unlinkSync(memo()); } catch {}
  log('Numblock immer an: aus');
}
// Beim Start von tapeo. Wer inzwischen die Oberfläche gewechselt hat, bekommt den alten Wert dort zurück.
async function refresh() {
  const x = readMemo();
  if (x && x.mode !== mode()) await off();
  return on();
}
// Nach dem Standby: unter X11 kann eine neu erkannte Tastatur ohne Num aufwachen.
const resumed = () => active ? live() : undefined;

const HOW = {
  late: N('Gilt ab jeder Anmeldung. Sofort umschalten lässt deine Oberfläche nicht zu: leuchtet Num jetzt nicht, drück die Taste einmal.'),
  now: N('Gilt sofort und nach jeder Anmeldung.'),
  sway: N('Sway liest das nur aus seiner Konfiguration. Trag dort diese Zeile ein: {0}'),
  'need-x11': N('Dafür fehlt auf diesem Rechner das Paket „numlockx“. Nach der Installation geht der Schalter.'),
  none: N('Auf dieser Oberfläche kann tapeo das leider nicht einstellen.'),
};
function info() {
  const m = mode();
  const late = desk.wayland() ? ['kde', 'gnome', 'cinnamon', 'mate', 'xfce'].includes(m) : !tool();
  return { mode: m, can: can(m), how: m === 'sway' ? tr(HOW.sway, LINE) : tr(HOW[m] || (late ? HOW.late : HOW.now)) };
}

module.exports = { mode, info, on, off, stop, refresh, resumed, query, lit };
