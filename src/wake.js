// „Aufwachen ohne Macken“ (Seb, 18.12.2026): nach dem Standby ist alles wieder da, wie unter Windows. tapeo merkt sich im
// Betrieb, was verbunden war (Bluetooth-Geräte, WLAN, Lage und Auflösung der Monitore), und vergleicht nach dem
// Aufwachen. Nur was fehlt, wird nachgeholt; ist alles da, passiert nichts. Kein root, keine Dienste neu starten.
//   Bluetooth  bluetoothctl: Adapter einschalten, vorher verbundene Geräte verbinden
//   WLAN       nmcli: Funk einschalten, neu suchen, die vorherige Verbindung aktivieren
//   Monitore   KDE kscreen-doctor, andere X11-Oberflächen xrandr: nur wenn dieselben Monitore da sind, aber anders liegen
// Den Ton übernimmt oneout.js (an der Wurzel) bzw. sound.js.
const desk = require('./desktop');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const wait = ms => new Promise(ok => setTimeout(ok, process.env.TAPEO_TEST_FAST ? Math.min(ms, 30) : ms));
const run = (c, a, ms = 8000) => desk.run('env', ['LC_ALL=C', c, ...a], ms);

// ---------- Was ist gerade da?
async function bt() {
  if (!desk.has('bluetoothctl')) return null;
  const s = await run('bluetoothctl', ['show']); if (!s || !/^Controller/m.test(s)) return { power: false, devs: [], none: true };
  const d = await run('bluetoothctl', ['devices', 'Connected']) || '';
  return { power: /Powered:\s*yes/.test(s), devs: [...d.matchAll(/^Device\s+([0-9A-F:]{17})\s+(.*)$/gmi)].map(m => ({ mac: m[1], name: m[2].trim() })) };
}
// nmcli -t trennt mit „:“ und schützt Doppelpunkte im Namen mit „\“
const cells = l => l.split(/(?<!\\):/).map(x => x.replace(/\\:/g, ':').replace(/\\\\/g, '\\'));
async function wifi() {
  if (!desk.has('nmcli')) return null;
  const r = await run('nmcli', ['-t', 'radio', 'wifi']); if (r === null) return null;
  const a = await run('nmcli', ['-t', '-f', 'UUID,TYPE,DEVICE,STATE,NAME', 'connection', 'show', '--active']) || '';
  const c = a.split('\n').map(cells).find(x => x[1] === '802-11-wireless' && x[3] === 'activated');
  return { radio: r.trim() === 'enabled', con: c ? { uuid: c[0], dev: c[2], name: c[4] } : null };
}
async function screens() {
  if (desk.kde() && desk.has('kscreen-doctor')) {
    const t = await run('kscreen-doctor', ['-j']); if (!t) return null;
    let j; try { j = JSON.parse(t.slice(t.indexOf('{'))); } catch { return null; }
    return { via: 'kscreen', outs: (j.outputs || []).filter(o => o.connected).map(o => ({ name: o.name, on: !!o.enabled, mode: String(o.currentModeId || ''), x: (o.pos || {}).x || 0, y: (o.pos || {}).y || 0, scale: o.scale || 1, rot: o.rotation || 1, prio: o.priority || 0 })).sort((a, b) => a.name < b.name ? -1 : 1) };
  }
  if (!desk.wayland() && desk.has('xrandr')) {
    const t = await run('xrandr', ['--query']); if (!t) return null;
    const outs = []; let cur = null;
    for (const l of t.split('\n')) {
      const m = l.match(/^(\S+) connected( primary)?(?: (\d+)x(\d+)\+(\d+)\+(\d+))?(?: (left|right|inverted))?/);
      if (m) { outs.push(cur = { name: m[1], on: !!m[3], prim: !!m[2], x: +m[5] || 0, y: +m[6] || 0, rot: m[7] || 'normal', mode: '', rate: '' }); continue; }
      if (/^\S/.test(l)) { cur = null; continue; }
      const k = cur && l.match(/^\s+(\d+x\d+\S*)\s.*?([\d.]+)\*/); if (k) { cur.mode = k[1]; cur.rate = k[2]; }
    }
    return { via: 'xrandr', outs };
  }
  return null;
}
const snapshot = async () => { const [b, w, s] = await Promise.all([bt(), wifi(), screens()]); return { at: Date.now(), bt: b, wifi: w, screens: s }; };

// ---------- Nachholen. Jede Funktion liefert, was sie getan hat (oder null).
async function fixBt(was) {
  if (!was || !was.power) return null;
  let now = await bt(); if (!now) return null;
  for (let i = 0; i < 5 && now.none; i++) { await wait(2000); now = await bt(); } // Adapter kommt manchmal spät zurück
  if (now.none) return { ok: false, what: tr('Der Bluetooth-Empfänger ist nicht wieder aufgetaucht') };
  let did = false;
  if (!now.power) { await run('bluetoothctl', ['power', 'on']); did = true; await wait(2000); }
  const miss = []; now = await bt();
  for (const d of was.devs) {
    if (now.devs.some(x => x.mac === d.mac)) continue;
    let ok = false;
    for (let i = 0; i < 2 && !ok; i++) { await run('bluetoothctl', ['--timeout', '10', 'connect', d.mac], 14000); ok = (await bt()).devs.some(x => x.mac === d.mac); if (!ok) await wait(3000); }
    if (ok) miss.push(d.name); else log('Aufwachen: Bluetooth', d.mac, 'nicht erreichbar'); // ausgeschaltetes Gerät ist kein Fehler
  }
  return miss.length ? { ok: true, what: tr('Bluetooth: {0} wieder verbunden', miss.join(', ')) } : did ? { ok: true, what: tr('Bluetooth wieder eingeschaltet') } : null;
}
async function fixWifi(was) {
  if (!was || !was.con) return null;
  for (let i = 0; i < 4; i++) { const n = await wifi(); if (n && n.con) return null; await wait(3000); } // meist klappt es von allein
  const n = await wifi(); if (!n) return null;
  if (!n.radio) { await run('nmcli', ['radio', 'wifi', 'on']); await wait(3000); }
  await run('nmcli', ['device', 'wifi', 'rescan']); await wait(3000);
  // Nur wenn das Netz hier zu sehen ist: wer woanders aufwacht, soll keine Fehlermeldung bekommen
  if ((await wifi()).con) return { ok: true, what: tr('WLAN wieder verbunden') };
  await run('nmcli', ['--wait', '20', 'connection', 'up', was.con.uuid], 25000);
  if ((await wifi()).con) return { ok: true, what: tr('WLAN wieder verbunden') };
  log('Aufwachen: WLAN', was.con.name, 'nicht erreichbar'); return null;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function screenArgs(was, now) {
  if (!was || !now || was.via !== now.via || !was.outs.length) return null;
  // Andere Monitore als vorher (Dock ab, Beamer dran): nicht anfassen, das regelt die Oberfläche
  if (was.outs.map(o => o.name).join() !== now.outs.map(o => o.name).join() || same(was.outs, now.outs) || !was.outs.some(o => o.on)) return null;
  const a = [];
  if (was.via === 'kscreen') {
    const ROT = { 1: 'none', 2: 'left', 4: 'inverted', 8: 'right' };
    for (const o of was.outs) {
      const p = 'output.' + o.name + '.';
      if (!o.on) { a.push(p + 'disable'); continue; }
      a.push(p + 'enable'); if (o.mode) a.push(p + 'mode.' + o.mode);
      a.push(p + `position.${o.x},${o.y}`, p + 'scale.' + o.scale, p + 'rotation.' + (ROT[o.rot] || 'none')); if (o.prio) a.push(p + 'priority.' + o.prio);
    }
    return ['kscreen-doctor', a];
  }
  for (const o of was.outs) { a.push('--output', o.name); if (!o.on) { a.push('--off'); continue; } if (o.mode) a.push('--mode', o.mode); if (o.rate) a.push('--rate', o.rate); a.push('--pos', `${o.x}x${o.y}`, '--rotate', o.rot); if (o.prim) a.push('--primary'); }
  return ['xrandr', a];
}
async function fixScreens(was) {
  if (!was) return null;
  // Monitore melden sich nach dem Standby nacheinander: erst abwarten, bis es zweimal gleich aussieht
  let now = await screens();
  for (let i = 0; i < 6; i++) { await wait(3000); const n = await screens(); const calm = same(n, now); now = n; if (calm && (!n || n.outs.length >= was.outs.length)) break; }
  const c = screenArgs(was, now); if (!c) return null;
  log('Aufwachen: Monitore lagen anders', JSON.stringify(now.outs)); await run(c[0], c[1], 10000); await wait(1500);
  return screenArgs(was, await screens()) ? { ok: false, what: tr('Die Monitore ließen sich nicht ganz zurückstellen') } : { ok: true, what: tr('Monitore wieder wie vorher angeordnet') };
}

let snap = null, timer = null, busy = false, done = null, last = null;
const take = async () => { if (busy) return; try { const s = await snapshot(); if (!busy) snap = s; } catch (e) { log('Aufwachen:', e.message); } };
async function repair(was) {
  const r = await Promise.all([fixScreens(was.screens), fixWifi(was.wifi), fixBt(was.bt)].map(p => p.catch(e => { log('Aufwachen:', e.message); return null; })));
  return r.filter(Boolean);
}
function start(onDone) { stop(); done = onDone; take(); timer = setInterval(take, 90e3); log('Aufwachen ohne Macken: an'); }
function stop() { clearInterval(timer); timer = null; done = null; }
// Beim Einschlafen nichts mehr messen: halb abgemeldete Geräte wären ein falscher Vergleich.
const suspend = () => { if (timer) busy = true; };
async function resumed() {
  if (!timer || !snap) { busy = false; return; }
  busy = true;
  try { await wait(4000); const r = await repair(snap); last = { at: Date.now(), did: r }; log('Aufwachen:', r.length ? r.map(x => x.what).join('; ') : 'alles da'); if (done) done(r); }
  finally { busy = false; take(); }
}
const info = () => {
  const p = [desk.has('bluetoothctl') && 'Bluetooth', desk.has('nmcli') && tr('WLAN'), ((desk.kde() && desk.has('kscreen-doctor')) || (!desk.wayland() && desk.has('xrandr'))) && tr('Monitore')].filter(Boolean);
  return { can: p.length > 0, how: p.length ? tr('Prüft hier: {0}.', p.join(', ')) : tr(N('Auf dieser Oberfläche kann tapeo das leider nicht einstellen.')), last };
};

module.exports = { start, stop, suspend, resumed, snapshot, repair, screenArgs, info };
