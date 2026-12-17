// „Ein Ausgang pro Gerät“ (Seb, 17.12.2026: „es soll praktisch keine zwei Ausgabekanäle eines Gerätes geben … die Profile
// sind das Problem, ich will nicht mehrere Profile“). Löst die Ursache statt wie sound.js die Folgen zu reparieren.
//
// Sebs Monitor hängt zweimal an der Grafikkarte (DisplayPort und HDMI). Für Linux sind das zwei Profile derselben Karte,
// von denen immer nur eins spielt, und hörbar ist nur das des Eingangs, den der Monitor gerade zeigt. Nach dem Standby
// wählt WirePlumber gern das andere. Mit diesem Schalter:
//   Grafikkarte   ein einziges Profil (eigene Profildatei), das alle angeschlossenen HDMI/DP-Ausgänge gleichzeitig öffnet.
//                 Die einzelnen Ausgänge sind unsichtbar (Audio/Sink/Internal), sichtbar ist nur der Sammelausgang
//                 „tapeo_monitor“ (libpipewire-module-combine-stream), der auf alle zugleich spielt. Es gibt nichts mehr,
//                 worauf ausgewichen werden könnte; ohne Pfade (paths-output) hängt das Profil auch nicht am Standby.
//   andere Karten nur das gerade benutzte Profil bleibt sichtbar (api.acp.hidden-profiles, PipeWire ab 1.2).
//   unberührt     Bluetooth (Musik/Telefon sind dort zwei Profile) und Karten mit HDMI und Analog zugleich (Laptops).
// Alles steht in drei eigenen Dateien; tapeo muss dafür nicht laufen. Ausschalten löscht sie. Nach jedem Umstellen werden
// PipeWire und WirePlumber neu gestartet und nachgesehen: kommt der Ton-Dienst nicht wie erwartet zurück, geht alles zurück.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const { parseCards, parseSinks } = require('./sound');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const SINK = 'tapeo_monitor', PROFILE = 'output:tapeo';
const cfgHome = () => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const F = () => ({
  wp: path.join(cfgHome(), 'wireplumber', 'wireplumber.conf.d', '60-tapeo-sound.conf'),
  pw: path.join(cfgHome(), 'pipewire', 'pipewire.conf.d', '60-tapeo-sound.conf'),
  // PipeWire sucht Profildateien fest unter $HOME/.config
  set: path.join(os.homedir(), '.config', 'alsa-card-profile', 'mixer', 'profile-sets', 'tapeo-monitor.conf'),
});
const memo = () => path.join(process.env.TAPEO_TEST_HOME || path.join(cfgHome(), 'tapeo'), 'oneout.json');
const readMemo = () => { try { return JSON.parse(fs.readFileSync(memo(), 'utf8')); } catch { return null; } };
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const run = (c, a, ms = 6000) => desk.run('env', ['LC_ALL=C', c, ...a], ms);
const q = s => JSON.stringify(String(s));
const HEAD = '# Von tapeo angelegt („Ein Ausgang pro Gerät“). Im Launcher ausschalten entfernt diese Datei wieder.\n';

// Was ist mit den Karten zu tun? Liefert { gpu: { card, desc, ports: [0, 1] } | null, hide: [{ card, names }] }
function plan(cards) {
  const out = { gpu: null, hide: [] };
  for (const c of cards) {
    if (c.props['device.api'] !== 'alsa') continue;
    const outs = c.profiles.filter(p => p.sinks > 0 && p.name !== 'pro-audio');
    const hdmi = outs.filter(p => /^output:hdmi-/.test(p.name));
    if (hdmi.length && hdmi.length < outs.length) continue;
    const ports = hdmi.filter(p => p.available).map(p => p.name.match(/^output:hdmi-stereo(?:-extra(\d+))?$/)).filter(Boolean).map(m => +(m[1] || 0)).sort((a, b) => a - b);
    // Mehrere Grafikkarten: die mit dem laufenden Ausgang gibt es nur einmal, sonst die erste
    if (ports.length > 1 && !out.gpu) { out.gpu = { card: c.name, alsa: c.props['alsa.card'], ports }; continue; }
    if (!c.active || c.active === 'off' || c.active === 'pro-audio') continue;
    const names = c.profiles.map(p => p.name).filter(n => n !== 'off' && n !== c.active);
    if (names.length) out.hide.push({ card: c.name, names });
  }
  return out;
}
// Name des Monitors aus der ELD („LS27D60xU“)
function monitorName(alsa) {
  const dir = path.join(process.env.TAPEO_TEST_ASOUND || '/proc/asound', 'card' + alsa);
  try {
    for (const f of fs.readdirSync(dir).filter(x => /^eld#/.test(x)).sort()) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      const m = /^eld_valid\s+1/m.test(t) && t.match(/^monitor_name\s+(\S.*?)\s*$/m);
      if (m) return m[1];
    }
  } catch {}
  return null;
}
const nodeName = (card, n) => 'alsa_output.' + card.replace(/^alsa_card\./, '') + '.tapeo-hdmi-' + n;

function files(p, label) {
  const rules = [], out = {};
  if (p.gpu) {
    const { card, ports } = p.gpu;
    rules.push(`  {
    matches = [ { device.name = ${q(card)} } ]
    actions = { update-props = { api.alsa.use-ucm = false, device.profile-set = "tapeo-monitor.conf", device.profile = ${q(PROFILE)}, api.acp.auto-profile = false, api.acp.disable-pro-audio = true } }
  }`, `  {
    matches = [ ${ports.map(n => `{ node.name = ${q(nodeName(card, n))} }`).join(' ')} ]
    actions = { update-props = { media.class = "Audio/Sink/Internal", state.restore-props = false } }
  }`);
    // skip-probe: auch da sein, wenn ein Ausgang beim Anmelden gerade schläft
    out.set = HEAD + '[General]\nauto-profiles = no\n\n' + ports.map(n => `[Mapping tapeo-hdmi-${n}]\ndescription = HDMI/DisplayPort ${n + 1}\ndevice-strings = hdmi:%f${n ? ',' + n : ''}\nchannel-map = left,right\npriority = ${9 - Math.min(n, 8)}\ndirection = output\n`).join('\n')
      + `\n[Profile ${PROFILE}]\ndescription = ${label}\noutput-mappings = ${ports.map(n => 'tapeo-hdmi-' + n).join(' ')}\npriority = 100\nskip-probe = yes\n`;
    out.pw = HEAD + `context.modules = [
  {
    name = libpipewire-module-combine-stream
    flags = [ nofail ]
    args = {
      combine.mode = sink
      node.name = ${q(SINK)}
      node.description = ${q(label)}
      combine.latency-compensate = false
      combine.props = { audio.position = [ FL FR ] }
      stream.props = { media.class = "Stream/Output/Audio/Internal", state.restore-props = false, node.dont-fallback = true, node.linger = true }
      stream.rules = [
        {
          matches = [ ${ports.map(n => `{ node.name = ${q(nodeName(card, n))} }`).join(' ')} ]
          actions = { create-stream = { } }
        }
      ]
    }
  }
]
`;
  }
  for (const h of p.hide) rules.push(`  {
    matches = [ { device.name = ${q(h.card)} } ]
    actions = { update-props = { api.acp.hidden-profiles = ${q('[ ' + h.names.map(n => q(n)).join(', ') + ' ]')} } }
  }`);
  out.wp = HEAD + 'monitor.alsa.rules = [\n' + rules.join('\n') + '\n]\n';
  return out;
}
function write(x) { for (const [k, f] of Object.entries(F())) if (x[k]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, x[k]); } }
function unwrite() { for (const f of Object.values(F())) try { fs.unlinkSync(f); } catch {} }

const cards = async () => { const t = await run('pactl', ['list', 'cards']); return t === null ? null : parseCards(t); };
const sinks = async () => { const t = await run('pactl', ['list', 'sinks']); return t === null ? null : parseSinks(t); };
const defSink = async () => (await run('pactl', ['get-default-sink']) || '').trim() || null;
const restart = () => run('systemctl', ['--user', 'restart', 'wireplumber.service', 'pipewire.service', 'pipewire-pulse.service'], 30000);
async function until(f, ms = 15000) { const t = Date.now(); do { if (await f().catch(() => false)) return true; await wait(300); } while (Date.now() - t < ms); return false; }
const volOf = s => ((s.f.Volume || '').match(/(\d+)%/) || [])[1];

// Steht alles wie geplant? Grafikkarte: ein Profil, beide Ausgänge verbunden; andere Karten: verborgene Profile weg.
async function verify(p) {
  const c = await cards(), s = await sinks(); if (!c || !s) return false;
  if (p.gpu) {
    const g = c.find(x => x.name === p.gpu.card);
    if (!g || g.active !== PROFILE || !s.some(x => x.name === SINK)) return false;
    if (s.some(x => x.name.startsWith(nodeName(p.gpu.card, '')))) return false;     // Einzelausgänge noch sichtbar
    const links = await run('pw-link', ['-l']) || '';
    if (!p.gpu.ports.every(n => links.includes(nodeName(p.gpu.card, n) + ':playback_FL'))) return false;
  }
  return p.hide.every(h => { const x = c.find(y => y.name === h.card); return x && !x.profiles.some(y => h.names.includes(y.name)); });
}

let version = undefined;
function support() {
  if (!desk.has('pactl') || !desk.has('pw-link') || !desk.has('systemctl') || !desk.has('wireplumber')) return 'need';
  if (version === undefined) {
    try { version = (require('node:child_process').execFileSync('wireplumber', ['--version'], { timeout: 3000, encoding: 'utf8' }).match(/(\d+)\.(\d+)/) || []).slice(1).map(Number); } catch { version = []; }
  }
  return version.length && (version[0] > 0 || version[1] >= 5) ? 'ok' : 'need'; // 0.4 (Debian 12, Ubuntu 24.04) kennt diese Dateien nicht
}

let busy = false;
async function on() {
  if (busy) return { ok: false, msg: tr('Läuft gerade schon.') };
  if (support() !== 'ok') return { ok: false, msg: info().how };
  busy = true;
  try {
    if (readMemo()) await undo();
    const c = await cards(); if (!c) return { ok: false, msg: tr('Die Tonausgabe ließ sich nicht abfragen.') };
    const p = plan(c);
    if (!p.gpu && !p.hide.length) return { ok: false, msg: tr('Hier gibt es nichts zusammenzulegen: Jedes Gerät hat schon nur einen Ausgang.') };
    const def = await defSink(), s = await sinks() || [];
    const pre = p.gpu && 'alsa_output.' + p.gpu.card.replace(/^alsa_card\./, '') + '.';
    const old = pre && s.find(x => x.name.startsWith(pre)), mon = p.gpu && monitorName(p.gpu.alsa);
    fs.mkdirSync(path.dirname(memo()), { recursive: true });
    fs.writeFileSync(memo(), JSON.stringify({ plan: p, def, active: p.gpu && c.find(x => x.name === p.gpu.card).active, at: Date.now() }));
    write(files(p, mon ? 'Monitor ' + mon : 'Monitor'));
    await restart();
    if (!await until(() => verify(p))) {
      log('Ein Ausgang: kam nicht wie erwartet zurück, stelle zurück', JSON.stringify(p));
      await undo();
      return { ok: false, msg: tr('Dein Ton-Dienst hat das nicht übernommen. Alles ist wieder wie vorher.') };
    }
    if (p.gpu) {
      // Sonst spränge der neue Ausgang mit voller Lautstärke an
      const v = old && volOf(old); await run('pactl', ['set-sink-volume', SINK, (v || 40) + '%']);
      if (!def || def.startsWith(pre)) await run('pactl', ['set-default-sink', SINK]);
    }
    log('Ein Ausgang pro Gerät: an', JSON.stringify(p));
    return { ok: true, msg: tr('Läuft. Jedes Gerät hat jetzt nur noch einen Ausgang.') };
  } finally { busy = false; }
}
async function undo() {
  const m = readMemo(); unwrite();
  await restart();
  if (m) {
    const g = m.plan.gpu;
    await until(async () => { const c = await cards(); return c && (!g || c.some(x => x.name === g.card && x.profiles.some(y => y.name === m.active))); });
    if (g && m.active) await run('pactl', ['set-card-profile', g.card, m.active]);
    if (m.def && await until(async () => (await sinks() || []).some(x => x.name === m.def), 5000)) await run('pactl', ['set-default-sink', m.def]);
    try { fs.unlinkSync(memo()); } catch {}
  }
}
async function off() {
  if (busy) return { ok: false, msg: tr('Läuft gerade schon.') };
  busy = true;
  try { await undo(); log('Ein Ausgang pro Gerät: aus'); return { ok: true, msg: tr('Aus. Alle Profile sind wieder da.') }; } finally { busy = false; }
}
const active = () => !!readMemo() && fs.existsSync(F().wp);

const HOW = {
  ok: N('Beim Umschalten ist der Ton kurz weg. Neuen Monitor oder neues Gerät angeschlossen? Einmal aus- und wieder einschalten.'),
  need: N('Dafür braucht es PipeWire mit WirePlumber ab Version 0.5.'),
};
const info = () => { const s = support(); return { can: s === 'ok', how: tr(HOW[s]) }; };

module.exports = { on, off, active, info, plan, files, verify, SINK };
