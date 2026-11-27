// Ton über den Monitor (HDMI/DisplayPort) wieder verbinden, wie Sebs Handgriff, nur von selbst (Seb, 26./27.11.2026:
// „das manuelle Hin- und Herstellen würde ich gerne automatisieren per Slider … wie unter Windows, wo es einfach funzt“).
//
// Sebs Aufbau: Soundanlage am Monitor, Monitor zweimal an der NVIDIA-Karte (DisplayPort und HDMI). Nach Standby oder
// wenn der Monitor wieder angeht, läuft der Ton sporadisch „ins Leere“: PipeWire meldet den Ausgang als laufend, das
// Kabel als erkannt (ELD gültig), aber es kommt nichts an. Was jedes Mal hilft: Profil der Karte auf ein anderes und
// zurück (HDMI → HDMI 2 → HDMI). Das öffnet den Ausgang neu. Kaputt-Snapshot 27.11.2026: alles sah gesund aus, einziger
// Hinweis im Journal war WirePlumbers „link failed: 1 of 1 PipeWire links failed to activate“.
//
// Wann tapeo neu verbindet (nur, wenn der Standard-Ausgang ein HDMI/DP-Ausgang einer ALSA-Karte ist):
//   resume   – nach dem Aufwachen aus dem Standby (main.js, powerMonitor), RESUME_DELAY später
//   login    – einmal nach dem Anmelden (Autostart), LOGIN_DELAY später
//   monitor  – ELD einer Schnittstelle der Karte wird gültig (Monitor an, KVM zurück, Kabel), MONITOR_DELAY später
//   journal  – WirePlumber/PipeWire melden, dass etwas sich nicht mit dem Ausgang verbinden ließ
//   stall    – PipeWire spielt, aber die Soundkarte steht (hw_ptr bewegt sich nicht)
//   manual   – Knopf „Jetzt reparieren“ / Infobereich „Ton reparieren“ (auch für andere Ausgänge)
// Neu verbinden: Profil auf ein anderes verfügbares Ausgabeprofil derselben Karte (lieber ein HDMI-Profil, sonst „off“)
// und zurück, danach den Standard-Ausgang wieder setzen und prüfen. Höchstens alle MIN_GAP, höchstens MAX_HOUR je
// Stunde (automatisch). Jede Reparatur steht mit Grund im Protokoll und im Launcher („Zuletzt …“).
// Werkzeug: pactl (PipeWire-Pulse und PulseAudio), immer mit LC_ALL=C, damit die Überschriften englisch sind.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { log } = require('./log');

const envMs = (n, d) => { const v = process.env[n]; return v !== undefined && v !== '' && isFinite(+v) ? +v : d; };
const ASOUND = process.env.TAPEO_TEST_ASOUND || '/proc/asound';
const RESUME_DELAY = envMs('TAPEO_TEST_SOUND_RESUME', 4000);
const LOGIN_DELAY = envMs('TAPEO_TEST_SOUND_LOGIN', 12000);
const MONITOR_DELAY = envMs('TAPEO_TEST_SOUND_MONITOR', 3000);
const ELD_EVERY = envMs('TAPEO_TEST_SOUND_ELD', 3000);
const STALL_EVERY = envMs('TAPEO_TEST_SOUND_STALL', 15000);
const MIN_GAP = envMs('TAPEO_TEST_SOUND_GAP', 30000);
const MAX_HOUR = envMs('TAPEO_TEST_SOUND_MAXH', 6);
const SWITCH_WAIT = envMs('TAPEO_TEST_SOUND_SWITCH', 700);
const wait = ms => new Promise(r => setTimeout(r, ms));

let childEnv = () => ({ ...process.env });
const pactl = (args, ms = 5000) => new Promise(ok => {
  try {
    execFile('pactl', args, { timeout: ms, encoding: 'utf8', env: { ...childEnv(), LC_ALL: 'C', LANG: 'C' } },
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
    if (m) { cur = { index: +m[1], props: {}, profiles: [], ports: [] }; out.push(cur); sect = null; continue; }
    if (!cur) continue;
    let k;
    if ((k = line.match(/^\t([A-Za-z][A-Za-z ]*):\s?(.*)$/))) {
      const key = k[1].trim(), val = k[2];
      sect = val === '' ? key : null;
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
// welcher Auslöser wie oft gegriffen hat, auch über Neustarts hinweg.
let base = null, log200 = [];
const histFile = () => base && path.join(base, 'sound.json');
function init(o = {}) {
  if (o.base && o.base !== base) { base = o.base; try { const j = JSON.parse(fs.readFileSync(histFile(), 'utf8')); log200 = Array.isArray(j.log) ? j.log : []; } catch { log200 = []; } }
  if (o.env) childEnv = o.env;
}
function remember(e) {
  log200.push(e); if (log200.length > 200) log200 = log200.slice(-200);
  if (!histFile()) return;
  try { fs.mkdirSync(base, { recursive: true }); const tmp = histFile() + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify({ log: log200 })); fs.renameSync(tmp, histFile()); } catch (err) { log('Ton: Verlauf', err.message); }
}

// ---------- Neu verbinden ----------
let busy = null;
const history = []; // Zeitpunkte automatischer Reparaturen (Rate-Grenze)
async function reconnect(why, { auto = false } = {}) {
  if (busy) return busy;
  busy = (async () => {
    const st = await current();
    if (!st.ok) return { ok: false, msg: st.why === 'nopactl' ? 'Dafür fehlt das Programm pactl (Paket pulseaudio-utils bzw. libpulse).' : 'Die Tonausgabe ließ sich nicht abfragen.' };
    if (!st.sink) return { ok: false, msg: 'Kein Standard-Ausgang eingestellt.' };
    if (!st.alsa) return { ok: false, msg: `„${st.sink.desc || st.name}“ lässt sich nicht neu verbinden.` };
    if (auto && !st.hdmi) return { ok: false, skip: true, msg: 'Ton läuft nicht über den Monitor.' };
    const card = st.card, prof = card.active, alt = altProfile(card), sinkName = st.name;
    if (!prof || prof === 'off') return { ok: false, msg: 'Die Karte ist ausgeschaltet.' };
    log('Ton: verbinde neu (' + why + '):', card.name, prof, '→', alt, '→', prof, '| Ausgang', sinkName);
    const a = await pactl(['set-card-profile', card.name, alt]);
    if (!a.ok) { log('Ton: Umschalten ging nicht:', a.err.trim()); return { ok: false, msg: 'Umschalten ging nicht: ' + a.err.trim().slice(0, 120) }; }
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
    try { await refreshWatched(); if (watched) eldPrev = eldState(watched.card); } catch {}
    remember({ at: Date.now(), why, ok: !!ok });
    log('Ton:', ok ? 'neu verbunden' : 'neu verbinden unvollständig', JSON.stringify({ profile: now && now.card && now.card.active, sink: now && now.name }));
    return ok ? { ok: true, msg: 'Ton neu verbunden.' } : { ok: false, msg: 'Neu verbinden hat nicht ganz geklappt. Details stehen im Protokoll.' };
  })().finally(() => { busy = null; });
  return busy;
}

// Automatisch: nur mit Schalter, nur über den Monitor, mit Rate-Grenze.
let enabled = false, onDone = () => {};
const timers = {}, logged = {};
function schedule(why, ms) {
  if (!enabled) return;
  clearTimeout(timers[why]);
  timers[why] = setTimeout(async () => {
    delete timers[why];
    const t = Date.now();
    while (history.length && t - history[0] > 3600e3) history.shift();
    if (busy) return;
    const quiet = (k, ...m) => { if (t - (logged[k] || 0) > 60000) { logged[k] = t; log(...m); } };
    if (history.length && t - history[history.length - 1] < MIN_GAP) return quiet('gap', 'Ton: kein neues Verbinden (' + why + '), eben erst passiert');
    if (history.length >= MAX_HOUR) return quiet('hour', 'Ton: kein neues Verbinden (' + why + '), schon', MAX_HOUR, 'Mal in der letzten Stunde');
    const st = await current();
    if (!st.ok || !st.hdmi) return;
    history.push(t);
    if (why === 'stall') stallTries++;
    const r = await reconnect(why, { auto: true });
    onDone(r, why);
  }, ms);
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

let eldTimer = null, stallTimer = null, journal = null, watched = null, eldPrev = null, stallHits = 0, stallTries = 0;
async function refreshWatched() {
  const st = await current();
  const p = st.ok && st.sink ? st.sink.props : {};
  watched = st.ok && st.hdmi ? { card: p['alsa.card'], dev: p['alsa.device'], path: p['api.alsa.path'] || '', name: st.name, desc: st.sink.desc } : null;
  info.cur = st.ok && st.sink ? { hdmi: !!st.hdmi, desc: st.sink.desc || st.name } : null;
  return watched;
}
function eldTick() {
  if (!watched || watched.card == null) { eldPrev = null; return; }
  const now = eldState(watched.card);
  if (eldPrev) for (const [k, v] of Object.entries(now)) if (v !== 'off' && eldPrev[k] !== v) { log('Ton: Monitor wieder da (' + k + ': ' + v + ')'); schedule('monitor', MONITOR_DELAY); }
  eldPrev = now;
}
async function stallTick() {
  if (!watched || watched.card == null || watched.dev == null) return;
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
// Journal von WirePlumber und PipeWire mitlesen.
const JOURNAL_HIT = [/links? failed to activate/i];
function journalLine(line) {
  if (!watched) return;
  let hit = JOURNAL_HIT.some(r => r.test(line));
  // ALSA-Fehler genau dieses Ausgangs (z. B. „spa.alsa: hdmi:0p: snd_pcm_start: …“)
  if (!hit && watched.path && line.includes('spa.alsa: ' + watched.path) && /snd_pcm_(start|avail|writei|recover|prepare)/.test(line)) hit = true;
  if (hit) { log('Ton: Hinweis im Journal:', line.slice(0, 160)); schedule('journal', 1500); }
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

const info = { cur: null };
// Schalter an/aus. env: Umgebung für Kindprozesse (ohne AppImage-Spuren); done(result, why) nach jeder Reparatur.
async function start({ env, done, login, base: b } = {}) {
  init({ env, base: b });
  if (done) onDone = done;
  enabled = true;
  await refreshWatched();
  eldPrev = watched ? eldState(watched.card) : null;
  let n = 0;
  // Ausgang alle paar Durchgänge neu bestimmen (jemand stellt um), die ELD-Dateien bei jedem.
  clearInterval(eldTimer); eldTimer = setInterval(async () => { if (++n % 5 === 0 && !busy) await refreshWatched().catch(() => {}); eldTick(); }, ELD_EVERY);
  clearInterval(stallTimer); stallTimer = setInterval(() => { stallTick().catch(() => {}); }, STALL_EVERY);
  startJournal();
  if (login) schedule('login', LOGIN_DELAY);
  log('Ton: beobachte', watched ? watched.desc + ' (Karte ' + watched.card + ', Gerät ' + watched.dev + ')' : 'nichts (Ton läuft nicht über den Monitor)');
}
function stop() {
  enabled = false;
  clearInterval(eldTimer); clearInterval(stallTimer); eldTimer = stallTimer = null;
  for (const k of Object.keys(timers)) { clearTimeout(timers[k]); delete timers[k]; }
  if (journal) { const p = journal; journal = null; try { p.kill(); } catch {} }
}
const resumed = () => schedule('resume', RESUME_DELAY);
// Für die Anzeige im Launcher: aktuellen Ausgang nachsehen (höchstens alle 5 s).
let peekAt = 0;
async function peek() { if (Date.now() - peekAt < 5000 || busy) return; peekAt = Date.now(); try { await refreshWatched(); } catch {} }

const WHY = { resume: 'nach dem Standby', login: 'nach dem Anmelden', monitor: 'als der Monitor wieder anging', journal: 'weil PipeWire den Ausgang nicht erreichte', stall: 'weil die Soundkarte stehen blieb', manual: 'von Hand' };
function view() {
  const can = hasPactl();
  let how = '';
  if (!can) how = 'Dafür fehlt das Programm pactl (Paket pulseaudio-utils bzw. libpulse).';
  else if (info.cur && !info.cur.hdmi) how = `Gerade läuft der Ton über „${info.cur.desc}“. tapeo greift nur ein, wenn der Ton über den Monitor läuft.`;
  else if (info.cur) how = `Ausgang: ${info.cur.desc}`;
  const e = log200[log200.length - 1], l = e ? { at: e.at, ok: e.ok, why: WHY[e.why] || e.why } : null;
  // Statistik: wie oft insgesamt, je Grund (häufigster zuerst), seit wann
  let stats = null;
  if (log200.length) {
    const by = {}; for (const x of log200) by[x.why] = (by[x.why] || 0) + 1;
    stats = { n: log200.length, since: log200[0].at, fails: log200.filter(x => !x.ok).length,
      by: Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ why: WHY[k] || k, n })) };
  }
  return { can, how, last: l, stats };
}

module.exports = { init, start, stop, resumed, reconnect, current, view, peek, parseSinks, parseCards, altProfile, isHdmi, eldState, pcmStatus };
