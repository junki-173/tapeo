// Ton über den Monitor (HDMI/DisplayPort) wieder verbinden, wie Sebs Handgriff, nur von selbst (Seb, 26./27.11.2026:
// „das manuelle Hin- und Herstellen würde ich gerne automatisieren per Slider … wie unter Windows, wo es einfach funzt“).
//
// Sebs Aufbau: Soundanlage am Monitor, Monitor zweimal an der NVIDIA-Karte (DisplayPort und HDMI). Sporadisch läuft der
// Ton „ins Leere“. Was jedes Mal hilft: Profil der Karte auf ein anderes und zurück (HDMI → HDMI 2 → HDMI). Das öffnet den
// Ausgang neu, und WirePlumber verbindet alle Programme frisch. Kaputt-Snapshot 27.11.2026 22:45: Ausgang RUNNING, ELD
// gültig, Firefox aktiv verbunden, Spotify pausiert; einziger Hinweis war 39 s vorher WirePlumbers
// „link failed: 1 of 1 PipeWire links failed to activate“.
//
// Neu verbunden wird nur, wenn tapeo einen Fehler sieht (Seb, 28.11.2026: „tatsächlich detektieren, wann der fehlerhafte
// Zustand eintritt, und es nur dann ausführen“; vorher auch blind nach Anmelden, Standby und Monitor an, das zeigte bei
// jedem Start Plasmas Lautsprecher-Meldung). Nur, wenn der Standard-Ausgang ein HDMI/DP-Ausgang einer ALSA-Karte ist:
//   journal  – WirePlumber/PipeWire melden, dass sich ein Programm nicht mit dem Ausgang verbinden ließ, oder ALSA-Fehler
//              genau dieses Ausgangs (nicht in den QUIET_AFTER nach einem Profilwechsel: dann sind sie dessen Folge)
//   stuck    – ein Programm will spielen (pulse.corked = false), sein Strom läuft aber nicht (pactl „Corked: yes“ =
//              Knoten nicht RUNNING), länger als STUCK_WAIT. Geprüft nach jeder Änderung an einem Strom (pactl subscribe).
//   stall    – PipeWire spielt, aber die Soundkarte steht (hw_ptr bewegt sich nicht)
//   manual   – Knopf „Jetzt neu verbinden“ / Infobereich „Ton neu verbinden“ (auch für andere Ausgänge)
// Je Grund höchstens TRIES Mal in BACKOFF (hilft es nicht, nicht im Kreis schalten), insgesamt höchstens alle MIN_GAP und
// MAX_HOUR je Stunde.
//
// Lernen statt raten: Stellt jemand das Profil selbst um und zurück (Plasma-Audioeinstellungen), merkt tapeo das an den
// Ereignissen der Karte (pactl subscribe), zählt es als „von dir umgestellt“ und schreibt eine Aufzeichnung nach
// <BASE>/sound-diag/: Zustand vorher (letzte Momentaufnahme vor dem ersten Umstellen) und nachher, mit Kurzfassung,
// Unterschieden und Journal. Dasselbe bei jedem eigenen Neuverbinden. Damit lässt sich das genaue Kaputt-Merkmal finden.
// Momentaufnahmen (pactl, wpctl, pw-dump, ELD, PCM) nur, solange der Ton über den Monitor läuft: nach Änderungen an
// Strömen/Ausgängen (frühestens alle SNAP_GAP), nach Standby, wenn der Monitor wieder angeht, sonst alle SNAP_EVERY.
// Werkzeug: pactl (PipeWire-Pulse und PulseAudio), immer mit LC_ALL=C, damit die Überschriften englisch sind.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const envMs = (n, d) => { const v = process.env[n]; return v !== undefined && v !== '' && isFinite(+v) ? +v : d; };
const ASOUND = process.env.TAPEO_TEST_ASOUND || '/proc/asound';
const DRM = process.env.TAPEO_TEST_DRM || '/sys/class/drm';
const ELD_EVERY = envMs('TAPEO_TEST_SOUND_ELD', 3000);
const STALL_EVERY = envMs('TAPEO_TEST_SOUND_STALL', 15000);
const MIN_GAP = envMs('TAPEO_TEST_SOUND_GAP', 30000);
const MAX_HOUR = envMs('TAPEO_TEST_SOUND_MAXH', 6);
const SWITCH_WAIT = envMs('TAPEO_TEST_SOUND_SWITCH', 700);
const STUCK_WAIT = envMs('TAPEO_TEST_SOUND_STUCK', 5000);
const QUIET_AFTER = envMs('TAPEO_TEST_SOUND_QUIET', 10000);
const TRIES = 2, BACKOFF = envMs('TAPEO_TEST_SOUND_BACKOFF', 10 * 60e3);
const FLIP_WINDOW = envMs('TAPEO_TEST_SOUND_FLIP', 180e3);
const AFTER_WAIT = envMs('TAPEO_TEST_SOUND_AFTER', 3000);
const SNAP_GAP = envMs('TAPEO_TEST_SOUND_SNAPGAP', 30000);
const SNAP_EVERY = envMs('TAPEO_TEST_SOUND_SNAPEVERY', 5 * 60e3);
const SNAP_DEBOUNCE = envMs('TAPEO_TEST_SOUND_SNAPDEB', 1500);
const WATCH_EVERY = envMs('TAPEO_TEST_SOUND_WATCH', 60000);
const DIAG_KEEP = 12;
const wait = ms => new Promise(r => setTimeout(r, ms));

let childEnv = () => ({ ...process.env });
const pactl = (args, ms = 5000) => new Promise(ok => {
  try {
    execFile('pactl', args, { timeout: ms, encoding: 'utf8', env: { ...childEnv(), LC_ALL: 'C', LANG: 'C' } },
      (e, out, err) => ok({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') }));
  } catch (e) { ok({ ok: false, out: '', err: e.message }); }
});
const run = (cmd, args, ms = 5000, max = 8 << 20) => new Promise(ok => {
  try {
    execFile(cmd, args, { timeout: ms, maxBuffer: max, encoding: 'utf8', env: { ...childEnv(), LC_ALL: 'C', LANG: 'C' } },
      (e, out, err) => ok({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') }));
  } catch (e) { ok({ ok: false, out: '', err: e.message }); }
});
const hasPactl = () => (process.env.PATH || '').split(':').some(d => { try { fs.accessSync(path.join(d, 'pactl'), fs.constants.X_OK); return true; } catch { return false; } });

// ---------- pactl list … lesen (Textform; --format=json gibt es erst ab pactl 16) ----------
function blocks(txt, head) {
  const out = [];
  let cur = null, sect = null;
  for (const raw of txt.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = line.match(new RegExp('^' + head + ' #(\\d+)'));
    if (m) { cur = { index: +m[1], f: {}, props: {}, profiles: [], ports: [] }; out.push(cur); sect = null; continue; }
    if (!cur) continue;
    let k;
    if ((k = line.match(/^\t([A-Za-z][A-Za-z ]*):\s?(.*)$/))) {
      const key = k[1].trim(), val = k[2];
      sect = val === '' ? key : null;
      if (val !== '') cur.f[key] = val;
      if (key === 'Name') cur.name = val;
      else if (key === 'Description') cur.desc = val;
      else if (key === 'State') cur.state = val;
      else if (key === 'Active Profile') cur.active = val;
      else if (key === 'Active Port') cur.activePort = val;
      continue;
    }
    if ((k = line.match(/^\t\t([\w.\-]+) = "(.*)"$/)) && sect === 'Properties') { cur.props[k[1]] = k[2]; continue; }
    if (sect === 'Profiles' && (k = line.match(/^\t\t(\S+): (.*) \(sinks: (\d+), sources: (\d+), priority: (\d+), available: (\w+)\)$/))) {
      cur.profiles.push({ name: k[1], desc: k[2], sinks: +k[3], sources: +k[4], prio: +k[5], available: k[6] === 'yes' }); continue;
    }
    if (sect === 'Ports' && (k = line.match(/^\t\t(\S+): (.*)$/)) && !/^\t\t\t/.test(line)) {
      const type = (k[2].match(/\(type: ([^,)]+)/) || [])[1] || '';
      cur.ports.push({ name: k[1], desc: k[2], type });
    }
  }
  return out;
}
const parseSinks = txt => blocks(txt, 'Sink');
const parseCards = txt => blocks(txt, 'Card');
const parseInputs = txt => blocks(txt, 'Sink Input');

async function defaultSinkName() {
  const r = await pactl(['get-default-sink']);
  if (r.ok && r.out.trim()) return r.out.trim();
  const i = await pactl(['info']);
  const m = i.out.match(/^Default Sink: (.+)$/m);
  return m ? m[1].trim() : null;
}

// Ist dieser Ausgang der Monitor (HDMI oder DisplayPort, beide heißen bei ALSA „hdmi“)?
function isHdmi(sink) {
  if (!sink) return false;
  const p = sink.props || {};
  if (p['device.api'] && p['device.api'] !== 'alsa') return false;
  const port = (sink.ports || []).find(x => x.name === sink.activePort);
  return /hdmi/i.test(p['device.profile.name'] || '') || /^hdmi:/.test(p['api.alsa.path'] || '') || /^(HDMI|DisplayPort)$/i.test(port ? port.type : '')
    || /hdmi|displayport/i.test(sink.activePort || '');
}

// Was gerade gilt: Standard-Ausgang, seine Karte, aktives Profil, Ausweichprofil.
async function current() {
  if (!hasPactl()) return { ok: false, why: 'nopactl' };
  const [name, s, c] = await Promise.all([defaultSinkName(), pactl(['list', 'sinks']), pactl(['list', 'cards'])]);
  if (!s.ok || !c.ok) return { ok: false, why: 'pactl', err: (s.err || c.err).slice(0, 200) };
  const sinks = parseSinks(s.out), cards = parseCards(c.out);
  const sink = sinks.find(x => x.name === name) || null;
  const names = sinks.map(x => x.name);
  if (!sink) return { ok: true, sink: null, name, names };
  const p = sink.props;
  const card = cards.find(x => (p['device.name'] && x.name === p['device.name']) || (p['alsa.card'] && x.props['alsa.card'] === p['alsa.card'] && x.props['device.api'] === 'alsa')) || null;
  return { ok: true, name, names, sink, card, hdmi: isHdmi(sink), alsa: (p['device.api'] || 'alsa') === 'alsa' && !!card };
}

// Ausweichprofil: ein anderes verfügbares Ausgabeprofil derselben Karte, lieber HDMI (Sebs HDMI 2), nie Pro Audio; sonst off.
function altProfile(card) {
  const act = card.active;
  const ok = (card.profiles || []).filter(p => p.name !== act && p.name !== 'off' && p.sinks > 0 && p.available && !/pro-audio/.test(p.name) && !/input/.test(p.name));
  const h = ok.filter(p => /hdmi/i.test(p.name)).sort((a, b) => b.prio - a.prio);
  return (h[0] || ok.sort((a, b) => b.prio - a.prio)[0] || { name: 'off' }).name;
}

// ---------- Verlauf (Seb, 28.11.2026: „die gesammelte Statistik“ finde ich gut) ----------
// Jede Reparatur mit Zeit, Grund und Ergebnis in <BASE>/sound.json (höchstens 200), damit auf der Karte steht,
// welcher Auslöser wie oft gegriffen hat, auch über Neustarts hinweg. why 'user' = jemand hat selbst umgestellt.
// home: der Stammausgang { card, prof, sink, alsa } – Karte und Profil, auf denen der Ton zuletzt gewollt lief
// (siehe „Stammausgang“ weiter unten). Steht mit in sound.json, damit er Neustarts übersteht.
let base = null, log200 = [], home = null;
const histFile = () => base && path.join(base, 'sound.json');
const diagDir = () => base && path.join(base, 'sound-diag');
function init(o = {}) {
  if (o.base && o.base !== base) {
    base = o.base;
    try { const j = JSON.parse(fs.readFileSync(histFile(), 'utf8')); log200 = Array.isArray(j.log) ? j.log : []; home = j.home && j.home.card && j.home.prof ? j.home : null; } catch { log200 = []; home = null; }
  }
  if (o.env) childEnv = o.env;
}
function saveState() {
  if (!histFile()) return;
  try { fs.mkdirSync(base, { recursive: true }); const tmp = histFile() + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify({ log: log200, home })); fs.renameSync(tmp, histFile()); } catch (err) { log('Ton: Verlauf', err.message); }
}
function remember(e) {
  log200.push(e); if (log200.length > 200) log200 = log200.slice(-200);
  saveState();
}

// ---------- Momentaufnahmen und Aufzeichnungen ----------
const readF = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
// Zuletzt bekannte Monitor-Karte (bleibt, auch wenn der Standard-Ausgang beim Umstellen kurz woanders hinspringt)
let track = null;
async function snapNow() {
  const at = Date.now(), t = track;
  const [def, sinks, inputs, cards, wp, dump] = await Promise.all([
    pactl(['get-default-sink']), pactl(['list', 'sinks']), pactl(['list', 'sink-inputs']), pactl(['list', 'cards']),
    run('wpctl', ['status'], 4000), run('pw-dump', [], 6000, 48 << 20)]);
  const parts = [['pactl get-default-sink', def.out || def.err], ['pactl list sinks', sinks.out || sinks.err], ['pactl list sink-inputs', inputs.out || inputs.err],
    ['pactl list cards', cards.out || cards.err], ['wpctl status', wp.ok ? wp.out : '(nicht da: ' + wp.err.trim().slice(0, 80) + ')']];
  const files = {};
  if (t && t.alsa != null) {
    const cdir = path.join(ASOUND, 'card' + t.alsa);
    let names = []; try { names = fs.readdirSync(cdir).filter(f => /^eld#/.test(f)).sort((x, y) => x.localeCompare(y, 'en', { numeric: true })); } catch {}
    for (const f of names) files[f] = readF(path.join(cdir, f));
    if (t.dev != null) {
      const pdir = path.join(cdir, 'pcm' + t.dev + 'p', 'sub0');
      files['pcm' + t.dev + 'p status (1)'] = readF(path.join(pdir, 'status'));
      await wait(300);
      files['pcm' + t.dev + 'p status (2, 0,3 s später)'] = readF(path.join(pdir, 'status'));
      files['pcm' + t.dev + 'p hw_params'] = readF(path.join(pdir, 'hw_params'));
      files['pcm' + t.dev + 'p sw_params'] = readF(path.join(pdir, 'sw_params'));
    }
  }
  try { for (const d of fs.readdirSync(DRM)) { const v = readF(path.join(DRM, d, 'status')); if (v != null) files['drm ' + d] = v.trim(); } } catch {}
  for (const [k, v] of Object.entries(files)) if (v != null) parts.push([k, v]);
  if (dump.ok) parts.push(['pw-dump', dump.out]); else parts.push(['pw-dump', '(nicht da: ' + dump.err.trim().slice(0, 80) + ')']);
  return { at, sum: summarize({ def: def.out.trim(), sinks: sinks.out, inputs: inputs.out, cards: cards.out, dump: dump.ok ? dump.out : '', files, track: t }), parts };
}
// Kurzfassung: das, worin sich kaputt und heil unterscheiden könnten, je eine Zeile
function summarize(x) {
  const L = [];
  L.push('Standard-Ausgang: ' + (x.def || '?'));
  const t = x.track;
  for (const c of parseCards(x.cards || '')) if (t && c.name === t.name) L.push('Karte ' + c.name + ': Profil ' + c.active);
  const sinks = parseSinks(x.sinks || '');
  // Ohne Nummern der Ausgänge (ändern sich bei jedem Umstellen), Ströme mit dem Namen ihres Ausgangs
  for (const k of sinks) L.push('Ausgang ' + k.name + ': ' + (k.state || '?') + (k.activePort ? ', Port ' + k.activePort : ''));
  const sinkName = n => { const k = sinks.find(y => String(y.index) === String(n)); return k ? k.name : 'nichts (#' + n + ')'; };
  for (const i of parseInputs(x.inputs || '')) {
    const p = i.props, m = (p['media.name'] || '').slice(0, 48);
    L.push('Strom #' + i.index + ' ' + (p['application.name'] || p['node.name'] || '?') + (m ? ' „' + m + '“' : '') + ': an ' + sinkName(i.f.Sink) + ', Corked ' + (i.f.Corked || '?')
      + ', pulse.corked ' + (p['pulse.corked'] || '–') + (p['node.driver-id'] ? ', Treiber ' + p['node.driver-id'] : ''));
  }
  if (x.dump) {
    try {
      const all = JSON.parse(x.dump), nodes = {};
      for (const o of all) if (o && o.type === 'PipeWire:Interface:Node' && o.info) nodes[o.id] = o.info;
      const nm = id => { const n = nodes[id]; return n ? ((n.props || {})['node.name'] || '#' + id) : '#' + id; };
      const audio = id => /^(Audio\/Sink|Stream\/Output\/Audio)$/.test(((nodes[id] || {}).props || {})['media.class'] || '');
      for (const [id, n] of Object.entries(nodes)) if (audio(id)) L.push('Knoten ' + nm(id) + ' (' + n.props['media.class'] + '): ' + n.state + (n.error ? ' [' + n.error + ']' : ''));
      const links = {};
      for (const o of all) if (o && o.type === 'PipeWire:Interface:Link' && o.info) {
        const i = o.info; if (!audio(i['output-node-id']) && !audio(i['input-node-id'])) continue;
        const k = 'Verbindung ' + nm(i['output-node-id']) + ' → ' + nm(i['input-node-id']) + ': ' + i.state + (i.error ? ' [' + i.error + ']' : '');
        links[k] = (links[k] || 0) + 1;
      }
      for (const [k, n] of Object.entries(links)) L.push(k + (n > 1 ? ' ×' + n : ''));
    } catch (e) { L.push('pw-dump nicht lesbar: ' + e.message); }
  }
  const f = x.files || {};
  const st = k => { const v = Object.entries(f).find(([n]) => n.includes(k)); return v ? v[1] : null; };
  const s1 = st('status (1)'), s2 = st('status (2');
  if (s1 != null) {
    const g = (v, r) => ((v || '').match(r) || [])[1] || (v && v.trim() === 'closed' ? 'closed' : '?');
    const h1 = g(s1, /^hw_ptr\s*:\s*(\d+)/m), h2 = g(s2, /^hw_ptr\s*:\s*(\d+)/m);
    L.push('Soundkarte: ' + g(s1, /^state:\s*(\S+)/m) + (h1 !== '?' && h2 !== '?' ? (h1 === h2 ? ', steht' : ', läuft') : '') + ' (hw_ptr ' + h1 + ' → ' + h2 + ')');
  }
  for (const [k, v] of Object.entries(f)) if (/^eld#/.test(k) && v) {
    const g = r => ((v.match(r) || [])[1] || '');
    if (g(/^monitor_present\s+(\S+)/m) === '1' || g(/^eld_valid\s+(\S+)/m) === '1') L.push(k + ': ' + g(/^monitor_name\s+(.+)$/m) + ' ' + g(/^connection_type\s+(\S+)/m) + ', gültig ' + g(/^eld_valid\s+(\S+)/m));
  }
  for (const [k, v] of Object.entries(f)) if (/^drm /.test(k) && v === 'connected') L.push(k.slice(4) + ': connected');
  return L;
}
let lastSnap = null, snapAt = 0, snapping = null;
async function takeSnap() {
  if (snapping) return snapping;
  snapping = (async () => { try { if (watched) { lastSnap = await snapNow(); snapAt = Date.now(); } } catch (e) { log('Ton: Momentaufnahme', e.message); } })().finally(() => { snapping = null; });
  return snapping;
}
// Nach Änderungen: kurz warten, frühestens SNAP_GAP nach der letzten
function snapSoon(ms = SNAP_DEBOUNCE) {
  if (!enabled || !watched) return;
  soonEarly('snap', Math.max(ms, snapAt + SNAP_GAP - Date.now()), takeSnap);
}
const stamp = t => { const d = new Date(t), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '_' + z(d.getHours()) + '-' + z(d.getMinutes()) + '-' + z(d.getSeconds()); };
const KIND = { user: 'von Hand umgestellt (Profil hin und zurück)', 'tapeo-manual': 'tapeo hat neu verbunden (Knopf)', 'tapeo-journal': 'tapeo hat neu verbunden (Meldung im Journal)',
  'tapeo-stuck': 'tapeo hat neu verbunden (Programm kam nicht durch)', 'tapeo-stall': 'tapeo hat neu verbunden (Soundkarte stand)',
  'tapeo-home': 'tapeo hat die Karte zurück auf den Stammausgang gestellt (Profil war ausgewichen)' };
async function writeDiag(kind, before, after, note) {
  const dir = diagDir(); if (!dir) return null;
  const jr = await run('journalctl', ['--user', '-u', 'wireplumber', '-u', 'pipewire', '-u', 'pipewire-pulse', '--since', '-15min', '--no-pager', '-o', 'short-iso'], 6000);
  const t = Date.now(), iso = x => new Date(x).toLocaleString('de-DE');
  const bs = before ? before.sum : [], as = after ? after.sum : [];
  const key = l => l.replace(/ \(hw_ptr [^)]*\)/, ''), bk = new Set(bs.map(key)), ak = new Set(as.map(key)); // Zählerstände ändern sich immer
  const out = ['tapeo Ton-Aufzeichnung', 'Was: ' + (KIND[kind] || kind) + (note ? ' – ' + note : ''), 'Wann: ' + iso(t),
    'Vorher aufgenommen: ' + (before ? iso(before.at) + ' (' + Math.round((t - before.at) / 1000) + ' s vorher)' : 'fehlt'),
    'Nachher aufgenommen: ' + (after ? iso(after.at) : 'fehlt'), '',
    '== Nur vorher ==', ...bs.filter(l => !ak.has(key(l))), '', '== Nur nachher ==', ...as.filter(l => !bk.has(key(l))), '',
    '== Kurzfassung vorher ==', ...bs, '', '== Kurzfassung nachher ==', ...as, '',
    '== Journal (wireplumber, pipewire, pipewire-pulse; letzte 15 Minuten) ==', (jr.ok ? jr.out : '(nicht lesbar: ' + jr.err.trim().slice(0, 120) + ')').split('\n').slice(-400).join('\n')];
  for (const [n, sn] of [['Vorher', before], ['Nachher', after]]) if (sn) for (const [k, v] of sn.parts) out.push('', '== ' + n + ': ' + k + ' ==', String(v).replace(/\s+$/, ''));
  const file = path.join(dir, stamp(t) + '-' + kind + '.txt');
  try {
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, out.join('\n') + '\n');
    const all = fs.readdirSync(dir).filter(f => /\.txt$/.test(f)).sort();
    for (const f of all.slice(0, Math.max(0, all.length - DIAG_KEEP))) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
    log('Ton: Aufzeichnung', file);
    return file;
  } catch (e) { log('Ton: Aufzeichnung ging nicht', e.message); return null; }
}
const diagCount = () => { try { return fs.readdirSync(diagDir()).filter(f => /\.txt$/.test(f)).length; } catch { return 0; } };

// ---------- Neu verbinden ----------
let busy = null, ownUntil = 0, quietUntil = 0, profAt = 0, jHintAt = 0;
const history = []; // Zeitpunkte automatischer Reparaturen (Rate-Grenze)
async function reconnect(why, { auto = false } = {}) {
  if (busy) return busy;
  busy = (async () => {
    const st = await current();
    if (!st.ok) return { ok: false, msg: st.why === 'nopactl' ? tr('Dafür fehlt das Programm pactl (Paket pulseaudio-utils bzw. libpulse).') : tr('Die Tonausgabe ließ sich nicht abfragen.') };
    if (!st.sink) return { ok: false, msg: tr('Kein Standard-Ausgang eingestellt.') };
    if (!st.alsa) return { ok: false, msg: tr('„{0}“ lässt sich nicht neu verbinden.', st.sink.desc || st.name) };
    if (auto && !st.hdmi) return { ok: false, skip: true, msg: tr('Ton läuft nicht über den Monitor.') };
    const card = st.card, prof = card.active, alt = altProfile(card), sinkName = st.name;
    if (!prof || prof === 'off') return { ok: false, msg: tr('Die Karte ist ausgeschaltet.') };
    if (st.hdmi) setTrack(st);
    const before = await snapNow().catch(() => null);
    ownUntil = Infinity;
    log('Ton: verbinde neu (' + why + '):', card.name, prof, '→', alt, '→', prof, '| Ausgang', sinkName);
    const a = await pactl(['set-card-profile', card.name, alt]);
    if (!a.ok) { ownUntil = Date.now() + QUIET_AFTER; log('Ton: Umschalten ging nicht:', a.err.trim()); return { ok: false, msg: tr('Umschalten ging nicht: {0}', a.err.trim().slice(0, 120)) }; }
    await wait(SWITCH_WAIT);
    // Zurück, notfalls mehrmals: auf dem Ausweichprofil darf es nie hängen bleiben.
    let back = false;
    for (let i = 0; i < 5 && !back; i++) {
      const b = await pactl(['set-card-profile', card.name, prof]);
      if (b.ok) back = true; else { log('Ton: zurückschalten, Versuch', i + 1, b.err.trim()); await wait(400 * (i + 1)); }
    }
    // Warten, bis der Ausgang wieder da ist, dann Standard-Ausgang zurück (WirePlumber tut das meist selbst).
    let now = null;
    for (let i = 0; i < 20; i++) {
      await wait(150);
      now = await current();
      if (now.ok && now.card && now.card.active === prof && (now.names || []).includes(sinkName)) break;
    }
    if (now && now.ok && now.name !== sinkName) { const d = await pactl(['set-default-sink', sinkName]); log('Ton: Standard-Ausgang zurück auf', sinkName, d.ok ? 'ok' : d.err.trim()); now = await current(); }
    const ok = back && now && now.ok && now.card && now.card.active === prof && now.name === sinkName;
    ownUntil = quietUntil = Date.now() + QUIET_AFTER;
    if (track && now && now.card && now.card.name === track.name) track.prof = now.card.active;
    try { await refreshWatched(); if (watched) eldPrev = eldState(watched.card); } catch {}
    remember({ at: Date.now(), why, ok: !!ok });
    log('Ton:', ok ? 'neu verbunden' : 'neu verbinden unvollständig', JSON.stringify({ profile: now && now.card && now.card.active, sink: now && now.name }));
    setTimeout(async () => { const after = await snapNow().catch(() => null); await writeDiag('tapeo-' + why, before, after); }, AFTER_WAIT);
    return ok ? { ok: true, msg: tr('Ton neu verbunden.') } : { ok: false, msg: tr('Neu verbinden hat nicht ganz geklappt. Details stehen im Protokoll.') };
  })().finally(() => { busy = null; if (ownUntil === Infinity) ownUntil = Date.now() + QUIET_AFTER; });
  return busy;
}

// ---------- Stammausgang (Seb, 06.12.2026: „es geht in Windows auch automatisch“) ----------
// Zweites Fehlerbild, ohne hängendes Programm: Geht der Monitor in Standby, meldet er sein Audio ab (ELD ungültig), das
// Profil wird unverfügbar und WirePlumber weicht auf ein anderes aus (bei Seb „HDMI“ = DisplayPort → „HDMI 2“). Wacht der
// Monitor auf, schaltet niemand zurück: Ausgang RUNNING, Firefox verbunden, nur der Ton geht an einen Eingang des
// Monitors, den er gerade nicht zeigt. Snapshots 06.12.2026 21:09 (kaputt: Profil output:hdmi-stereo-extra1, Standard
// …hdmi-stereo-extra1) und 21:10 (heil, von Hand zurückgestellt: output:hdmi-stereo). Windows merkt sich das gewählte
// Gerät und kehrt dahin zurück; tapeo jetzt auch:
//   – Stammausgang = Karte + Profil, auf dem der Ton über den Monitor läuft. Gelernt beim ersten Mal und immer dann, wenn
//     jemand das Profil selbst umstellt (Plasma), nie, wenn es ausgewichen ist.
//   – Ausgewichen = von außen umgestellt, während das alte Profil unverfügbar war, ein Monitor gerade weg/wieder da war
//     (ELD, ±HOME_ELD) oder kurz nach dem Standby (HOME_RESUME).
//   – Steht die Karte auf einem anderen Profil, ist der Stammausgang wieder verfügbar und zeigt der Standard-Ausgang (oder
//     der eingestellte, falls der verschwunden ist) auf diese Karte, stellt tapeo zurück und setzt den Standard-Ausgang.
//     Wer bewusst das Headset gewählt hat, bleibt unberührt.
const HOME_ELD = envMs('TAPEO_TEST_SOUND_HOMEELD', 15000);
const HOME_RESUME = envMs('TAPEO_TEST_SOUND_HOMERES', 60000);
const HOME_SETTLE = envMs('TAPEO_TEST_SOUND_HOMESET', 4000);
// away: Profil, auf das die Karte ausgewichen ist (nur dieses wird zurückgestellt, nie ein selbst gewähltes)
let eldAt = 0, resumedAt = 0, pendingUser = null, away = null;
const cardSinkPrefix = cardName => 'alsa_output.' + String(cardName).replace(/^alsa_card\./, '') + '.';
const onCard = (sink, cardName) => !!sink && (sink.props ? sink.props['device.name'] === cardName : false);
function learnHome(st) {
  const c = st.card, nm = st.name;
  if (!c || !c.active || c.active === 'off' || /pro-audio/.test(c.active)) return;
  const alsa = st.sink && st.sink.props['alsa.card'];
  if (!home || home.card !== c.name) {
    home = { card: c.name, prof: c.active, sink: nm, alsa };
    log('Ton: Stammausgang', c.active, '(' + nm + ')'); saveState(); return;
  }
  if (c.active === home.prof && (home.sink !== nm || home.alsa !== alsa)) { home.sink = nm; home.alsa = alsa; saveState(); }
}
// Ist gerade etwas zurückzustellen? Liefert, was zu tun ist, oder null.
async function homeNeed() {
  if (!home || !hasPactl()) return null;
  const [c, s, def, conf] = await Promise.all([pactl(['list', 'cards']), pactl(['list', 'sinks']), defaultSinkName(), configuredSink()]);
  if (!c.ok || !s.ok) return null;
  const card = parseCards(c.out).find(x => x.name === home.card); if (!card) return null;
  const sinks = parseSinks(s.out), names = sinks.map(x => x.name), pre = cardSinkPrefix(home.card);
  const mine = n => !!n && (n.startsWith(pre) || onCard(sinks.find(x => x.name === n), home.card));
  // Gehört der Ton gerade auf diese Karte? Standard-Ausgang dort (oder keiner), oder der eingestellte zeigt dorthin.
  const wants = mine(def) || !def || !names.includes(def) || mine(conf);
  if (!wants) return null;
  if (card.active !== home.prof) {
    if (away !== card.active) return null; // nicht als ausgewichen erkannt (z. B. gerade selbst umgestellt): nichts
    const hp = card.profiles.find(p => p.name === home.prof);
    if (!hp || !hp.available) return null; // Monitor schläft noch: später
    return { card, from: card.active, def, conf };
  }
  // Profil stimmt, aber der Standard-Ausgang zeigt auf einen verschwundenen Ausgang dieser Karte
  const hs = home.sink && names.includes(home.sink) ? home.sink : null;
  if (hs && def !== hs && (mine(def) || !names.includes(def) || (mine(conf) && conf !== hs && !names.includes(conf)))) return { card, from: null, def, conf };
  return null;
}
// Eingestellter Standard-Ausgang (WirePlumber-Metadaten), auch wenn es ihn gerade nicht gibt; ohne pw-metadata: null
async function configuredSink() {
  const r = await run('pw-metadata', ['0', 'default.configured.audio.sink'], 3000, 1 << 20);
  const m = r.ok && r.out.match(/"name"\s*:\s*"([^"]+)"/);
  return m ? m[1] : null;
}
async function restoreHome(need) {
  if (busy) return busy;
  busy = (async () => {
    const h = { ...home }, before = lastSnap || await snapNow().catch(() => null);
    ownUntil = Infinity;
    let ok = true;
    if (need.from) {
      log('Ton: Profil war ausgewichen (' + need.from + '), zurück auf den Stammausgang', h.prof);
      const a = await pactl(['set-card-profile', h.card, h.prof]);
      if (!a.ok) { log('Ton: Zurückstellen ging nicht:', a.err.trim()); ok = false; }
    } else log('Ton: Standard-Ausgang zeigte ins Leere (' + (need.def || '–') + '), zurück auf', h.sink);
    // Ausgang abwarten; heißt er anders als gemerkt (anderes System), den ersten Ausgang der Karte nehmen
    let target = null;
    for (let i = 0; ok && i < 25 && !target; i++) {
      const s = await pactl(['list', 'sinks']);
      const ks = s.ok ? parseSinks(s.out) : [];
      target = (ks.find(x => x.name === h.sink) || ks.find(x => onCard(x, h.card) || x.name.startsWith(cardSinkPrefix(h.card))) || {}).name || null;
      if (!target) await wait(150);
    }
    if (target) {
      const def = await defaultSinkName();
      if (def !== target) { const d = await pactl(['set-default-sink', target]); log('Ton: Standard-Ausgang', target, d.ok ? 'ok' : d.err.trim()); }
      // Ströme, die noch woanders auf dieser Karte hängen, mitnehmen (WirePlumber tut das meist selbst)
      const [si, sk] = await Promise.all([pactl(['list', 'sink-inputs']), pactl(['list', 'sinks'])]);
      const ks = sk.ok ? parseSinks(sk.out) : [], tIdx = (ks.find(x => x.name === target) || {}).index;
      const other = new Set(ks.filter(x => x.name !== target && (onCard(x, h.card) || x.name.startsWith(cardSinkPrefix(h.card)))).map(x => String(x.index)));
      if (si.ok && tIdx != null) for (const x of parseInputs(si.out)) if (other.has(String(x.f.Sink))) await pactl(['move-sink-input', String(x.index), target]);
    }
    const now = await current();
    ok = ok && !!target && now.ok && now.card && now.card.active === h.prof && now.name === target;
    if (ok && home) { home.sink = target; saveState(); }
    if (ok) away = null;
    ownUntil = quietUntil = Date.now() + QUIET_AFTER;
    if (track && now.ok && now.card && now.card.name === track.name) track.prof = now.card.active;
    try { await refreshWatched(); if (watched) eldPrev = eldState(watched.card); } catch {}
    remember({ at: Date.now(), why: 'home', ok: !!ok });
    log('Ton:', ok ? 'zurück auf dem Stammausgang' : 'Zurückstellen unvollständig', JSON.stringify({ profile: now.ok && now.card && now.card.active, sink: now.ok && now.name }));
    setTimeout(async () => { const after = await snapNow().catch(() => null); await writeDiag('tapeo-home', before, after, (need.from || '–') + ' → ' + h.prof); }, AFTER_WAIT);
    return ok ? { ok: true, msg: tr('Ton zurück auf dem gewohnten Ausgang.') } : { ok: false, msg: tr('Zurückstellen hat nicht ganz geklappt. Details stehen im Protokoll.') };
  })().finally(() => { busy = null; if (ownUntil === Infinity) ownUntil = Date.now() + QUIET_AFTER; });
  return busy;
}
const homeSoon = (ms = 1500) => { if (enabled && home) soonEarly('homeQ', ms, () => schedule('home', 0)); };

// Automatisch: nur mit Schalter, nur über den Monitor, mit Rate-Grenze und Rückzug je Grund.
let enabled = false, onDone = () => {};
const timers = {}, logged = {}, tries = {};
function soon(k, ms, fn) { clearTimeout(timers[k]); const due = Date.now() + Math.max(0, ms); timers[k] = setTimeout(() => { delete timers[k]; Promise.resolve().then(fn).catch(e => log('Ton:', k, e.message)); }, Math.max(0, ms)); timers[k].due = due; }
// Wie soon, schiebt aber einen schon geplanten früheren Lauf nicht nach hinten (ständige Ereignisse dürfen nichts aushungern).
function soonEarly(k, ms, fn) { if (timers[k] && timers[k].due <= Date.now() + ms) return; soon(k, ms, fn); }
function schedule(why, ms) {
  if (!enabled) return;
  soon(why, ms, async () => {
    const t = Date.now();
    while (history.length && t - history[0] > 3600e3) history.shift();
    if (busy) return;
    const quiet = (k, ...m) => { if (t - (logged[k] || 0) > 60000) { logged[k] = t; log(...m); } };
    // Stammausgang: erst nachsehen, ob überhaupt etwas zu tun ist (läuft regelmäßig, darf nichts protokollieren)
    let need = null;
    if (why === 'home') { if (flip || pendingUser) return; need = await homeNeed(); if (!need || busy) return; }
    // Jemand stellt gerade selbst um: nicht dazwischenschalten.
    if (flip) return log('Ton: kein neues Verbinden (' + why + '), es wird gerade von Hand umgestellt');
    // Journal-Meldung rund um einen Profilwechsel (das Karten-Ereignis kann nach der Meldung ankommen): dessen Folge.
    if (why === 'journal' && Math.abs(profAt - jHintAt) < QUIET_AFTER) return log('Ton: Hinweis im Journal gehörte zu einem Profilwechsel, kein Fehler');
    if (history.length && t - history[history.length - 1] < MIN_GAP) return quiet('gap', 'Ton: kein neues Verbinden (' + why + '), eben erst passiert');
    if (history.length >= MAX_HOUR) return quiet('hour', 'Ton: kein neues Verbinden (' + why + '), schon', MAX_HOUR, 'Mal in der letzten Stunde');
    const tc = tries[why] || (tries[why] = { n: 0, last: 0 });
    if (t - tc.last > BACKOFF) tc.n = 0;
    if (why !== 'stall' && tc.n >= TRIES) return quiet('back-' + why, 'Ton: kein neues Verbinden (' + why + '), hat eben', TRIES, 'Mal nicht geholfen');
    if (why !== 'home') { const st = await current(); if (!st.ok || !st.hdmi) return; }
    history.push(t); tc.n++; tc.last = t;
    if (why === 'stall') stallTries++;
    const r = why === 'home' ? await restoreHome(need) : await reconnect(why, { auto: true });
    if (why === 'home' && r.ok) tc.n = 0; // gelungenes Zurückstellen ist kein „hat nicht geholfen“ (Monitor kann öfter schlafen)
    onDone(r, why);
  });
}

// ---------- Beobachten ----------
// ELD je Schnittstelle der Karte: gültig ↔ ungültig. Wird eine gültig, ist ein Monitor (wieder) da.
function eldState(cardNo) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(path.join(ASOUND, 'card' + cardNo)).filter(f => /^eld#/.test(f)); } catch { return out; }
  for (const f of names) {
    let t = ''; try { t = fs.readFileSync(path.join(ASOUND, 'card' + cardNo, f), 'utf8'); } catch { continue; }
    const v = k => ((t.match(new RegExp('^' + k + '\\s+(\\S+)', 'm')) || [])[1] || '');
    out[f] = v('eld_valid') === '1' && v('monitor_present') === '1' ? 'on:' + v('monitor_name') + ':' + v('product_id') : 'off';
  }
  return out;
}
// Läuft der Ausgang laut Soundkarte, bewegt sich aber nicht? (/proc/asound/cardN/pcmMp/sub0/status)
function pcmStatus(cardNo, dev) {
  try {
    const t = fs.readFileSync(path.join(ASOUND, 'card' + cardNo, 'pcm' + dev + 'p', 'sub0', 'status'), 'utf8');
    return { state: ((t.match(/^state:\s*(\S+)/m) || [])[1] || (t.trim() === 'closed' ? 'closed' : '')), hw: (t.match(/^hw_ptr\s*:\s*(\d+)/m) || [])[1] || null };
  } catch { return null; }
}

let eldTimer = null, stallTimer = null, snapTimer = null, journal = null, sub = null, watched = null, eldPrev = null, stallHits = 0, stallTries = 0, hdmiAt = 0;
function setTrack(st) {
  const p = st.sink.props;
  if (!track || track.name !== st.card.name) track = { name: st.card.name, prof: st.card.active };
  Object.assign(track, { alsa: p['alsa.card'], dev: p['alsa.device'] });
  if (!sub && !busy) track.prof = st.card.active; // mit Ereignissen ändert nur cardEvent das Profil (sonst ginge ein Umstellen unter)
  hdmiAt = Date.now();
  if (!busy && !pendingUser) learnHome(st);
}
async function refreshWatched() {
  const st = await current();
  const p = st.ok && st.sink ? st.sink.props : {};
  watched = st.ok && st.hdmi ? { card: p['alsa.card'], dev: p['alsa.device'], path: p['api.alsa.path'] || '', name: st.name, index: st.sink.index, desc: st.sink.desc } : null;
  if (watched && st.card) setTrack(st);
  info.cur = st.ok && st.sink ? { hdmi: !!st.hdmi, desc: st.sink.desc || st.name } : null;
  return watched;
}
// Auch ohne Ton über den Monitor (Profil ausgewichen oder aus, Standard-Ausgang woanders) die Karte des Stammausgangs.
function eldTick() {
  const cardNo = watched && watched.card != null ? watched.card : home && home.alsa != null ? home.alsa : null;
  if (cardNo == null) { eldPrev = null; return; }
  const now = eldState(cardNo);
  if (eldPrev) for (const [k, v] of Object.entries(now)) if (eldPrev[k] !== v) {
    // Monitor an/aus ist kein Fehler (kein Neuverbinden); kommt er wieder, nachsehen, ob das Profil ausgewichen ist.
    log('Ton: Monitor ' + (v === 'off' ? 'weg' : 'wieder da') + ' (' + k + (v === 'off' ? '' : ': ' + v) + ')');
    eldAt = Date.now();
    if (v !== 'off') { snapSoon(3000); homeSoon(2000); }
  }
  eldPrev = now;
}
async function stallTick() {
  if (!sub) stuckCheck().catch(() => {}); // ohne pactl subscribe: hier mitprüfen
  if (!watched || watched.card == null || watched.dev == null || busy) return;
  const a = pcmStatus(watched.card, watched.dev); if (!a || a.state !== 'RUNNING' || a.hw == null) { stallHits = 0; return; }
  await wait(400);
  const b = pcmStatus(watched.card, watched.dev); if (!b || b.state !== 'RUNNING' || b.hw == null) { stallHits = 0; return; }
  if (a.hw === b.hw) {
    stallHits++;
    // Hilft das Neuverbinden nicht (steht nach zwei Versuchen immer noch), nicht weiter im Kreis schalten,
    // bis die Karte wieder einmal normal gelaufen ist.
    if (stallHits >= 2 && stallTries < 2) { stallHits = 0; if (!timers.stall) log('Ton: Soundkarte steht, obwohl sie spielen soll (hw_ptr ' + b.hw + ')'); schedule('stall', 200); }
    else if (stallHits >= 2 && stallTries === 2) { stallTries++; log('Ton: Soundkarte steht weiter, Neuverbinden hilft hier nicht; warte, bis sie wieder läuft'); }
  }
  else { stallHits = 0; stallTries = 0; }
}
// Ein Programm will spielen, kommt aber nicht durch: pulse.corked = false (das Programm hat „Play“ gedrückt), aber pactl
// zeigt Corked: yes (der PipeWire-Knoten läuft nicht), am Monitor-Ausgang, länger als STUCK_WAIT.
let stuckSince = {};
async function stuckCheck() {
  if (!enabled || !watched || watched.index == null || busy) return;
  const r = await pactl(['list', 'sink-inputs']); if (!r.ok) return;
  const bad = parseInputs(r.out).filter(x => String(x.f.Sink) === String(watched.index) && x.f.Corked === 'yes' && x.props['pulse.corked'] === 'false');
  const t = Date.now(), next = {};
  for (const x of bad) next[x.index] = stuckSince[x.index] || t;
  stuckSince = next;
  if (!bad.length) return;
  const long = bad.filter(x => t - next[x.index] >= STUCK_WAIT - 150);
  if (long.length) {
    log('Ton: ' + long.map(x => (x.props['application.name'] || '?') + ' (#' + x.index + ')').join(', ') + ' will spielen, kommt aber nicht durch');
    stuckSince = {};
    snapSoon(0);
    schedule('stuck', 100);
  } else soonEarly('stuckCheck', STUCK_WAIT - Math.min(...bad.map(x => t - next[x.index])), stuckCheck);
}
// Journal von WirePlumber und PipeWire mitlesen.
const JOURNAL_HIT = [/links? failed to activate/i];
function journalLine(line) {
  if (!watched) return;
  let hit = JOURNAL_HIT.some(r => r.test(line));
  // ALSA-Fehler genau dieses Ausgangs (z. B. „spa.alsa: hdmi:0p: snd_pcm_start: …“)
  if (!hit && watched.path && line.includes('spa.alsa: ' + watched.path) && /snd_pcm_(start|avail|writei|recover|prepare)/.test(line)) hit = true;
  if (!hit) return;
  // Während und kurz nach einem Profilwechsel (tapeo oder von Hand) sind solche Meldungen dessen Folge, kein Fehler.
  if (busy || Date.now() < Math.max(quietUntil, ownUntil)) { log('Ton: Hinweis im Journal kurz nach einem Profilwechsel, kein Fehler:', line.slice(0, 120)); return; }
  log('Ton: Hinweis im Journal:', line.slice(0, 160));
  jHintAt = Date.now();
  snapSoon(0);
  schedule('journal', 2500); // Zeit, damit ein gleichzeitiges Umstellen (Karten-Ereignis) vorher ankommt
}
function startJournal() {
  if (journal || process.env.TAPEO_NO_JOURNAL) return;
  let p;
  try { p = spawn('journalctl', ['--user', '-f', '-n', '0', '-o', 'cat', '-u', 'wireplumber', '-u', 'pipewire'], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...childEnv(), LC_ALL: 'C' } }); }
  catch (e) { log('Ton: Journal nicht lesbar', e.message); return; }
  journal = p;
  let buf = '';
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { journalLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  p.on('error', () => {});
  p.on('exit', () => { if (journal === p) { journal = null; if (enabled) setTimeout(startJournal, 30000); } });
}
// Ereignisse von PipeWire-Pulse (pactl subscribe): Ströme, Ausgänge, Karten, Standard-Ausgang
let flip = null;
function subLine(line) {
  const m = line.match(/^Event '(\w+)' on ([\w-]+) #(-?\d+)/); if (!m) return;
  const [, ev, what] = m;
  if (what === 'sink-input') { if (watched) { soonEarly('stuckCheck', 1200, stuckCheck); snapSoon(); } return; }
  if (what === 'card' && ev === 'change') soonEarly('card', 300, cardEventQ);
  if (what === 'sink' || what === 'server' || what === 'card') soonEarly('watch', 800, () => refreshWatched().then(w => { if (w) snapSoon(); }));
}
// Profil der Monitor-Karte geändert? Nicht von tapeo und innerhalb FLIP_WINDOW zurück = jemand hat selbst neu verbunden.
async function cardEvent() {
  if (!track || !enabled) return;
  const r = await pactl(['list', 'cards']); if (!r.ok) return;
  const c = parseCards(r.out).find(x => x.name === track.name); if (!c || !c.active) return;
  const t = Date.now(), p = c.active;
  if (flip && t - flip.at > FLIP_WINDOW) flip = null;
  if (p === track.prof) return;
  const prev = track.prof; track.prof = p;
  quietUntil = t + QUIET_AFTER; profAt = t;
  if (busy || t < ownUntil) return;
  // Ausgewichen oder selbst umgestellt? (siehe „Stammausgang“)
  eldTick();
  const pv = (c.profiles || []).find(x => x.name === prev);
  const forced = (pv && !pv.available) || t - eldAt < HOME_ELD || t - resumedAt < HOME_RESUME;
  if (forced) {
    log('Ton: Profil ausgewichen:', prev, '→', p, pv && !pv.available ? '(' + prev + ' nicht verfügbar)' : '(Monitor/Standby)');
    if (home && home.card === c.name) { away = p !== home.prof ? p : null; if (away) homeSoon(1500); }
    return;
  }
  // Selbst umgestellt: neuer Stammausgang, sobald klar ist, dass nicht doch gleich ein Monitor weg/wieder da war
  if (home && home.card === c.name && p !== 'off' && !/pro-audio/.test(p)) {
    const pu = pendingUser = { prof: p, at: t };
    setTimeout(() => {
      if (pendingUser !== pu) return;
      pendingUser = null; eldTick();
      if (Math.abs(eldAt - pu.at) < HOME_ELD) { log('Ton: Umstellen auf', pu.prof, 'fiel mit Monitor weg/wieder da zusammen, Stammausgang bleibt', home.prof); homeSoon(500); return; }
      away = null;
      if (home.prof !== pu.prof) { home.prof = pu.prof; home.sink = null; saveState(); log('Ton: neuer Stammausgang (selbst umgestellt):', pu.prof); refreshWatched().catch(() => {}); }
    }, HOME_SETTLE);
  }
  // Von außen umgestellt: geplantes eigenes Neuverbinden fällt weg (der Zustand ändert sich ohnehin gerade).
  for (const k of ['journal', 'stuck', 'stall', 'stuckCheck']) if (timers[k]) { clearTimeout(timers[k]); delete timers[k]; if (k !== 'stuckCheck') log('Ton: geplantes Neuverbinden (' + k + ') entfällt, Profil wurde von außen umgestellt'); }
  stuckSince = {};
  if (t - hdmiAt > FLIP_WINDOW && !flip) return; // Ton lief da gar nicht über den Monitor
  log('Ton: Profil von außen umgestellt:', prev, '→', p);
  if (!flip) { flip = { from: prev, at: t, before: lastSnap }; return; }
  if (p !== flip.from) return;
  const f = flip; flip = null;
  log('Ton: von Hand neu verbunden (' + f.from + ' hin und zurück, ' + Math.round((t - f.at) / 1000) + ' s)');
  remember({ at: t, why: 'user', ok: true });
  onDone({ ok: true, user: true }, 'user');
  setTimeout(async () => {
    const after = await snapNow().catch(() => null);
    await writeDiag('user', f.before, after, f.from + ' → … → ' + f.from + ' in ' + Math.round((t - f.at) / 1000) + ' s');
    onDone({ ok: true, user: true, diag: true }, 'user');
  }, AFTER_WAIT);
}
let cardQ = Promise.resolve();
const cardEventQ = () => (cardQ = cardQ.then(cardEvent, cardEvent).catch(e => log('Ton: Karte', e.message)));
function startSub() {
  if (sub || !hasPactl()) return;
  let p;
  try { p = spawn('pactl', ['subscribe'], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...childEnv(), LC_ALL: 'C', LANG: 'C' } }); }
  catch (e) { log('Ton: pactl subscribe ging nicht', e.message); return; }
  sub = p;
  let buf = '';
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { subLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  p.on('error', () => {});
  p.on('exit', () => { if (sub === p) { sub = null; if (enabled) setTimeout(startSub, 30000); } });
}

const info = { cur: null };
// Schalter an/aus. env: Umgebung für Kindprozesse (ohne AppImage-Spuren); done(result, why) nach jeder Reparatur.
async function start({ env, done, base: b } = {}) {
  init({ env, base: b });
  if (done) onDone = done;
  enabled = true;
  await refreshWatched();
  eldPrev = watched ? eldState(watched.card) : null;
  let n = 0;
  // Ausgang nachsehen: nach Ereignissen (pactl subscribe), sonst alle WATCH_EVERY; ohne Ereignisse alle 5 Durchgänge.
  clearInterval(eldTimer); eldTimer = setInterval(async () => { n++; if (!busy && (sub ? n * ELD_EVERY % WATCH_EVERY < ELD_EVERY : n % 5 === 0)) { await refreshWatched().catch(() => {}); homeSoon(0); } eldTick(); }, ELD_EVERY);
  clearInterval(stallTimer); stallTimer = setInterval(() => { stallTick().catch(() => {}); }, STALL_EVERY);
  clearInterval(snapTimer); snapTimer = setInterval(() => { if (watched && Date.now() - snapAt >= SNAP_EVERY - 50) takeSnap(); }, Math.min(SNAP_EVERY, 60000));
  startJournal();
  startSub();
  if (watched) snapSoon(2000);
  // Steht die Karte schon beim Start nicht auf dem Stammausgang (z. B. Standby vor dem Start), gilt sie als ausgewichen.
  if (home) {
    const r = await pactl(['list', 'cards']);
    const c = r.ok && parseCards(r.out).find(x => x.name === home.card);
    away = c && c.active && c.active !== home.prof ? c.active : null;
    if (away) log('Ton: Karte steht nicht auf dem Stammausgang (' + away + ' statt ' + home.prof + ')');
  }
  homeSoon(3000);
  log('Ton: beobachte', watched ? watched.desc + ' (Karte ' + watched.card + ', Gerät ' + watched.dev + ')' : 'nichts (Ton läuft nicht über den Monitor)');
}
function stop() {
  enabled = false;
  clearInterval(eldTimer); clearInterval(stallTimer); clearInterval(snapTimer); eldTimer = stallTimer = snapTimer = null;
  for (const k of Object.keys(timers)) { clearTimeout(timers[k]); delete timers[k]; }
  for (const k of ['journal', 'sub']) { const p = k === 'journal' ? journal : sub; if (k === 'journal') journal = null; else sub = null; if (p) { try { p.kill(); } catch {} } }
  flip = null; stuckSince = {}; pendingUser = null; away = null;
}
// Nach dem Standby nur hinsehen (kein Neuverbinden): Ausgang neu bestimmen und einen frischen Stand merken.
const resumed = () => { resumedAt = Date.now(); if (enabled) { soon('resume', 5000, () => refreshWatched().then(w => { if (w) snapSoon(0); })); homeSoon(8000); } };
// Für die Anzeige im Launcher: aktuellen Ausgang nachsehen (höchstens alle 5 s).
let peekAt = 0;
async function peek() { if (Date.now() - peekAt < 5000 || busy) return; peekAt = Date.now(); try { await refreshWatched(); } catch {} }

const WHY = { home: N('weil das Profil nach dem Standby ausgewichen war'), journal: N('weil PipeWire ein Programm nicht verbinden konnte'), stuck: N('weil ein Programm nicht durchkam'), stall: N('weil die Soundkarte stand'), manual: N('von Hand'),
  resume: N('nach dem Standby'), login: N('nach dem Anmelden'), monitor: N('als der Monitor wieder anging') }; // die letzten drei: ältere Fassungen
function view() {
  const can = hasPactl();
  let how = '';
  if (!can) how = tr('Dafür fehlt das Programm pactl (Paket pulseaudio-utils bzw. libpulse).');
  else if (info.cur && !info.cur.hdmi) how = tr('Gerade läuft der Ton über „{0}“. tapeo greift nur ein, wenn der Ton über den Monitor läuft.', info.cur.desc);
  else if (info.cur) how = tr('Ausgang: {0}', info.cur.desc);
  const own = log200.filter(x => x.why !== 'user'), mine = log200.filter(x => x.why === 'user');
  const e = own[own.length - 1], l = e ? { at: e.at, ok: e.ok, why: tr(WHY[e.why] || e.why) } : null;
  // Statistik: wie oft tapeo neu verbunden hat, je Grund (häufigster zuerst), seit wann; getrennt: wie oft von Hand
  let stats = null;
  if (own.length) {
    const by = {}; for (const x of own) by[x.why] = (by[x.why] || 0) + 1;
    stats = { n: own.length, since: own[0].at, fails: own.filter(x => !x.ok).length,
      by: Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ why: tr(WHY[k] || k), n })) };
  }
  const user = mine.length ? { n: mine.length, last: mine[mine.length - 1].at } : null;
  return { can, how, notNow: !!(can && info.cur && !info.cur.hdmi), last: l, stats, user, diag: diagCount() };
}
const openDiag = () => { const d = diagDir(); if (d) try { fs.mkdirSync(d, { recursive: true }); } catch {} return d; };

module.exports = { init, start, stop, resumed, reconnect, current, view, peek, openDiag, snapNow, summarize, parseSinks, parseCards, parseInputs, altProfile, isHdmi, eldState, pcmStatus };
