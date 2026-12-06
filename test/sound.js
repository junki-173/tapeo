// Ton über den Monitor neu verbinden (src/sound.js) mit nachgestelltem pactl im Format von Sebs echtem Snapshot
// (NVIDIA-HDMI-Karte mit „HDMI“ = DisplayPort und „HDMI 2“, dazu ein USB-Headset), nachgestellten ELD- und
// PCM-Dateien (/proc/asound) und nachgestelltem Journal. Aufruf: node test/sound.js
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sound-'));
const st = path.join(dir, 'state.json'), calls = path.join(dir, 'calls.txt'), jfile = path.join(dir, 'journal.txt');
const asound = path.join(dir, 'asound');
const evfile = path.join(dir, 'events.txt');
// Ströme wie in Sebs Kaputt-Snapshot: Firefox (pulse, spielt), Firefox (pulse, pausiert), Spotify (nativ, ohne pulse.corked)
const IN0 = [{ idx: 5137, app: 'Firefox', media: 'Startseite / X', pulse: 'false', corked: 'no' }, { idx: 5309, app: 'Firefox', media: 'YouTube', pulse: 'true', corked: 'yes' }, { idx: 929, app: 'Spotify', media: 'Spotify', pulse: null, corked: 'yes' }];
const S0 = { profile: 'output:hdmi-stereo', conf: 'alsa_output.pci-0000_05_00.1.hdmi-stereo', failBack: 0, failAll: false, gen: 0, inputs: IN0, fixOnFlip: false };
const setState = o => fs.writeFileSync(st, JSON.stringify({ ...JSON.parse(fs.readFileSync(st, 'utf8')), ...o }));
fs.writeFileSync(st, JSON.stringify(S0)); fs.writeFileSync(calls, ''); fs.writeFileSync(jfile, ''); fs.writeFileSync(evfile, '');
// pactl: Textausgabe wie bei Seb (Überschriften englisch, Beschreibungen deutsch, Tabs)
fs.writeFileSync(path.join(dir, 'pactl'), `#!/usr/bin/env node
const fs = require('fs'); const st = JSON.parse(fs.readFileSync(${JSON.stringify(st)}, 'utf8'));
const a = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
const EV = ${JSON.stringify(evfile)};
if (a[0] === 'subscribe') {
  let pos = fs.statSync(EV).size;
  setInterval(() => { const n = fs.statSync(EV).size; if (n > pos) { const fd = fs.openSync(EV, 'r'), b = Buffer.alloc(n - pos); fs.readSync(fd, b, 0, n - pos, pos); fs.closeSync(fd); pos = n; process.stdout.write(b); } }, 30);
  return;
}
const HDMI = { 'output:hdmi-stereo': ['hdmi-stereo', '3', 'hdmi:0', 'hdmi-output-0', 'Digitales Stereo (HDMI)'], 'output:hdmi-stereo-extra1': ['hdmi-stereo-extra1', '7', 'hdmi:1', 'hdmi-output-1', 'Digital Stereo (HDMI 2)'] };
const H = HDMI[st.profile];
const sinks = [];
const HIDX = 4181 + 2 * st.gen;
if (H) sinks.push({ name: 'alsa_output.pci-0000_05_00.1.' + H[0], txt: \`Sink #\${HIDX}
\\tState: RUNNING
\\tName: alsa_output.pci-0000_05_00.1.\${H[0]}
\\tDescription: GP107GL High Definition Audio Controller \${H[4]} [LS27D60xU]
\\tDriver: PipeWire
\\tMute: no
\\tProperties:
\\t\\tobject.path = "alsa:acp:NVidia:4:playback"
\\t\\tapi.alsa.path = "\${H[2]}"
\\t\\tapi.alsa.pcm.card = "0"
\\t\\talsa.card = "0"
\\t\\talsa.name = "LS27D60xU"
\\t\\talsa.device = "\${H[1]}"
\\t\\tdevice.api = "alsa"
\\t\\tdevice.profile.name = "\${H[0]}"
\\t\\tdevice.profile.description = "\${H[4]}"
\\t\\tmedia.class = "Audio/Sink"
\\t\\tnode.name = "alsa_output.pci-0000_05_00.1.\${H[0]}"
\\t\\tdevice.name = "alsa_card.pci-0000_05_00.1"
\\tPorts:
\\t\\t\${H[3]}: HDMI / DisplayPort (type: HDMI, priority: 5900, availability group: Legacy 1, available)
\\tActive Port: \${H[3]}
\\tFormats:
\\t\\tpcm
\` });
sinks.push({ name: 'alsa_output.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00.analog-stereo', txt: \`Sink #9203
\\tState: IDLE
\\tName: alsa_output.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00.analog-stereo
\\tDescription: HyperX Cloud III Wireless Analoges Stereo
\\tProperties:
\\t\\tapi.alsa.path = "front:3"
\\t\\talsa.card = "3"
\\t\\talsa.device = "0"
\\t\\tdevice.api = "alsa"
\\t\\tdevice.profile.name = "analog-stereo"
\\t\\tdevice.name = "alsa_card.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00"
\\tPorts:
\\t\\tanalog-output: Analoge Ausgabe (type: Analog, priority: 9900, availability unknown)
\\tActive Port: analog-output
\` });
const def = sinks.some(s => s.name === st.conf) ? st.conf : sinks[sinks.length - 1].name;
const cards = \`Card #50
\\tName: alsa_card.pci-0000_05_00.1
\\tDriver: alsa
\\tOwner Module: n/a
\\tProperties:
\\t\\tdevice.api = "alsa"
\\t\\tapi.alsa.card = "0"
\\t\\talsa.card = "0"
\\t\\tdevice.name = "alsa_card.pci-0000_05_00.1"
\\tProfiles:
\\t\\toff: Aus (sinks: 0, sources: 0, priority: 0, available: yes)
\\t\\toutput:hdmi-stereo: Digitales Stereo (HDMI)-Ausgabe (sinks: 1, sources: 0, priority: 5900, available: yes)
\\t\\toutput:hdmi-stereo-extra1: Digital Stereo (HDMI 2)-Ausgabe (sinks: 1, sources: 0, priority: 5700, available: yes)
\\t\\toutput:hdmi-stereo-extra2: Digital Stereo (HDMI 3)-Ausgabe (sinks: 1, sources: 0, priority: 5700, available: no)
\\t\\tpro-audio: Pro Audio (sinks: 4, sources: 0, priority: 1, available: yes)
\\tActive Profile: \${st.profile}
\\tPorts:
\\t\\thdmi-output-0: HDMI / DisplayPort (type: HDMI, priority: 5900, latency offset: 0 usec, availability group: Legacy 1, available)
\\t\\t\\tProperties:
\\t\\t\\t\\tport.type = "hdmi"
\\t\\t\\tPart of profile(s): output:hdmi-stereo
\\t\\thdmi-output-1: HDMI / DisplayPort 2 (type: HDMI, priority: 5800, latency offset: 0 usec, availability group: Legacy 2, available)
\\t\\t\\tPart of profile(s): output:hdmi-stereo-extra1

Card #4202
\\tName: alsa_card.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00
\\tDriver: alsa
\\tProperties:
\\t\\tdevice.api = "alsa"
\\t\\talsa.card = "3"
\\tProfiles:
\\t\\toff: Aus (sinks: 0, sources: 0, priority: 0, available: yes)
\\t\\toutput:analog-stereo+input:mono-fallback: Analoges Stereo-Ausgabe + Mono-Eingang (sinks: 1, sources: 1, priority: 6501, available: yes)
\\t\\toutput:analog-stereo: Analoges Stereo-Ausgabe (sinks: 1, sources: 0, priority: 6500, available: yes)
\\tActive Profile: output:analog-stereo+input:mono-fallback
\`;
// unavail: Profile, die gerade nicht verfügbar sind (Monitor im Standby)
const cardsOut = cards.split('\\n').map(l => { const m = l.match(/^\\t\\t(\\S+): .*available: yes\\)$/); return m && (st.unavail || []).includes(m[1]) ? l.replace('available: yes)', 'available: no)') : l; }).join('\\n');
const save = o => fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify({ ...st, ...o }));
if (st.failAll) { console.error('Connection failure: Connection refused'); process.exit(1); }
if (a[0] === 'get-default-sink') console.log(def);
else if (a[0] === 'list' && a[1] === 'sinks') console.log(sinks.map(s => s.txt).join('\\n'));
else if (a[0] === 'list' && a[1] === 'cards') console.log(cardsOut);
else if (a[0] === 'list' && a[1] === 'sink-inputs') {
  const sk = H ? HIDX : 9203;
  console.log(st.inputs.map(i => \`Sink Input #\${i.idx}
\tDriver: PipeWire
\tOwner Module: n/a
\tClient: 129
\tSink: \${sk}
\tSample Specification: float32le 2ch 48000Hz
\tCorked: \${i.corked}
\tMute: no
\tVolume: front-left: 65536 / 100% / 0,00 dB,   front-right: 65536 / 100% / 0,00 dB
\t        balance 0,00
\tProperties:
\t\tapplication.name = "\${i.app}"
\t\tmedia.name = "\${i.media}"
\${i.pulse != null ? '\\t\\tpulse.corked = "' + i.pulse + '"\\n' : ''}\t\tnode.name = "\${i.app}"
\t\tmedia.class = "Stream/Output/Audio"
\`).join('\\n'));
}
else if (a[0] === 'set-card-profile' || a[0] === '__user') {
  // __user: wie Plasmas Audioeinstellungen (zählt nicht als Aufruf von tapeo)
  const card = a[0] === '__user' ? 'alsa_card.pci-0000_05_00.1' : a[1], prof = a[0] === '__user' ? a[1] : a[2];
  if (card !== 'alsa_card.pci-0000_05_00.1') { console.error('Failure: No such entity'); process.exit(1); }
  if (a[0] !== '__user' && prof === 'output:hdmi-stereo' && st.failBack > 0) { save({ failBack: st.failBack - 1 }); console.error('Failure: Input/output error'); process.exit(1); }
  const inputs = st.fixOnFlip && prof === 'output:hdmi-stereo' ? st.inputs.map(i => i.pulse === 'false' ? { ...i, corked: 'no' } : i) : st.inputs;
  save({ profile: prof, gen: st.gen + 1, inputs });
  fs.appendFileSync(EV, "Event 'change' on card #50\\nEvent 'remove' on sink #" + HIDX + "\\nEvent 'new' on sink #" + (HIDX + 1) + "\\n" + st.inputs.map(i => "Event 'change' on sink-input #" + i.idx + "\\n").join('') + "Event 'change' on server #4294967295\\n");
} else if (a[0] === 'set-default-sink') { save({ conf: a[1] }); fs.appendFileSync(EV, "Event 'change' on server #4294967295\\n"); }
`, { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'journalctl'), `#!/bin/sh\ncase " $* " in *" -f "*) exec tail -n 0 -f ${jfile};; esac\ncat ${jfile}\n`, { mode: 0o755 });
// wpctl und pw-dump: Knoten und Verbindungen aus denselben Strömen
fs.writeFileSync(path.join(dir, 'wpctl'), `#!/bin/sh\necho "Audio"\necho " ├─ Sinks:"\necho " │  *   69. GP107GL Digitales Stereo (HDMI) [LS27D60xU]"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'pw-dump'), `#!/usr/bin/env node
const st = JSON.parse(require('fs').readFileSync(${JSON.stringify(st)}, 'utf8'));
const sink = { id: 69, type: 'PipeWire:Interface:Node', info: { state: 'running', error: null, props: { 'node.name': 'alsa_output.pci-0000_05_00.1.hdmi-stereo', 'media.class': 'Audio/Sink' } } };
const out = [sink];
st.inputs.forEach((i, k) => { out.push({ id: 100 + k, type: 'PipeWire:Interface:Node', info: { state: i.corked === 'no' ? 'running' : 'paused', error: null, props: { 'node.name': i.app, 'media.class': 'Stream/Output/Audio' } } });
  for (const ch of [0, 1]) out.push({ id: 200 + k * 2 + ch, type: 'PipeWire:Interface:Link', info: { 'output-node-id': 100 + k, 'input-node-id': 69, state: i.corked === 'no' ? 'active' : 'paused', error: null } }); });
console.log(JSON.stringify(out, null, 2));
`, { mode: 0o755 });
// pw-metadata: eingestellter Standard-Ausgang (bleibt, auch wenn es ihn gerade nicht gibt)
fs.writeFileSync(path.join(dir, 'pw-metadata'), `#!/usr/bin/env node
const st = JSON.parse(require('fs').readFileSync(${JSON.stringify(st)}, 'utf8'));
console.log("Found \\"default\\" metadata 0");
console.log("update: id:0 key:'default.configured.audio.sink' value:'" + JSON.stringify({ name: st.conf }) + "' type:'Spa:String:JSON'");
`, { mode: 0o755 });
const drm = path.join(dir, 'drm'); for (const [d, v] of [['card1-DP-1', 'connected'], ['card1-HDMI-A-1', 'connected'], ['card1-DVI-D-1', 'disconnected']]) { fs.mkdirSync(path.join(drm, d), { recursive: true }); fs.writeFileSync(path.join(drm, d, 'status'), v + '\n'); }
// /proc/asound: Karte 0 mit zwei Monitor-Schnittstellen (DP eld#0.0, HDMI eld#0.4) und dem Ausgang pcm3p
const eld = (on, type) => `monitor_present\t\t${on ? 1 : 0}\neld_valid\t\t${on ? 1 : 0}\n` + (on ? `monitor_name\t\tLS27D60xU\nconnection_type\t\t${type}\nproduct_id\t\t0x7617\n` : '');
const setEld = on => { fs.writeFileSync(path.join(asound, 'card0', 'eld#0.0'), eld(on, 'DisplayPort')); fs.writeFileSync(path.join(asound, 'card0', 'eld#0.4'), eld(on, 'HDMI')); };
const pcm = path.join(asound, 'card0', 'pcm3p', 'sub0');
fs.mkdirSync(pcm, { recursive: true }); setEld(true);
let hw = 1000, moving = true; const pcmTick = () => fs.writeFileSync(path.join(pcm, 'status'), `state: RUNNING\nowner_pid   : 1168\n-----\nhw_ptr      : ${hw}\nappl_ptr    : ${hw + 1024}\n`);
pcmTick();
// Die Karte spielt normal (Zeiger läuft), außer im Abschnitt „Soundkarte steht“
const ticker = setInterval(() => { if (moving) { hw += 4800; pcmTick(); } }, 100);

process.env.PATH = dir + ':' + process.env.PATH;
Object.assign(process.env, { TAPEO_TEST_ASOUND: asound, TAPEO_TEST_DRM: drm, TAPEO_TEST_SOUND_ELD: '100', TAPEO_TEST_SOUND_STALL: '300', TAPEO_TEST_SOUND_GAP: '1200',
  TAPEO_TEST_SOUND_MAXH: '40', TAPEO_TEST_SOUND_SWITCH: '50', TAPEO_TEST_SOUND_STUCK: '400', TAPEO_TEST_SOUND_QUIET: '700', TAPEO_TEST_SOUND_BACKOFF: '8000',
  TAPEO_TEST_SOUND_FLIP: '4000', TAPEO_TEST_SOUND_AFTER: '200', TAPEO_TEST_SOUND_SNAPGAP: '200', TAPEO_TEST_SOUND_SNAPDEB: '100', TAPEO_TEST_SOUND_SNAPEVERY: '600000', TAPEO_TEST_SOUND_WATCH: '1000',
  TAPEO_TEST_SOUND_HOMEELD: '1500', TAPEO_TEST_SOUND_HOMERES: '1500', TAPEO_TEST_SOUND_HOMESET: '600' });
const { execFileSync } = require('node:child_process');
const sound = require('../src/sound');
sound.init({ base: dir });
const wait = ms => new Promise(r => setTimeout(r, ms));
const callList = () => fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean);
const switches = () => callList().filter(l => l.startsWith('set-card-profile'));
const reset = () => fs.writeFileSync(calls, '');
const state = () => JSON.parse(fs.readFileSync(st, 'utf8'));
const diags = k => { try { return fs.readdirSync(path.join(dir, 'sound-diag')).filter(f => !k || f.endsWith('-' + k + '.txt')).sort(); } catch { return []; } };
const readDiag = f => fs.readFileSync(path.join(dir, 'sound-diag', f), 'utf8');
const ev = l => fs.appendFileSync(evfile, l + '\n');
const setInput = (idx, o) => { setState({ inputs: state().inputs.map(i => i.idx === idx ? { ...i, ...o } : i) }); ev("Event 'change' on sink-input #" + idx); };
const user = prof => execFileSync(path.join(dir, 'pactl'), ['__user', prof]);
const JLINE = 'Nov 27 22:45:15 schreiberling wireplumber[1169]: wp-event-dispatcher: <WpAsyncEventHook:0x55e89a405ec0> failed: <WpSiStandardLink:0x55e89a7bbf70> link failed: 1 of 1 PipeWire links failed to activate';
let done = [];
const tapeoDone = () => done.filter(w => w !== 'user');
// Warten, bis n Reparaturen gemeldet sind (höchstens ms), danach noch kurz, damit nichts Weiteres untergeht
const until = async (n, ms = 12000) => { const t = Date.now(); while (tapeoDone().length < n && Date.now() - t < ms) await wait(50); };

(async () => {
  // Lesen wie bei Seb
  const c = await sound.current();
  assert.ok(c.ok && c.hdmi, 'Monitor-Ausgang erkannt');
  assert.strictEqual(c.card.name, 'alsa_card.pci-0000_05_00.1');
  assert.strictEqual(c.card.active, 'output:hdmi-stereo');
  assert.strictEqual(sound.altProfile(c.card), 'output:hdmi-stereo-extra1', 'Ausweichprofil = HDMI 2 (wie Sebs Handgriff), nicht Pro Audio, nicht das nicht verfügbare HDMI 3');
  assert.strictEqual(c.card.profiles.length, 5);
  const ins = sound.parseInputs(execFileSync(path.join(dir, 'pactl'), ['list', 'sink-inputs'], { encoding: 'utf8' }));
  assert.deepStrictEqual(ins.map(i => [i.index, i.f.Sink, i.f.Corked, i.props['pulse.corked'] || null]), [[5137, '4181', 'no', 'false'], [5309, '4181', 'yes', 'true'], [929, '4181', 'yes', null]]);
  console.log('ok   Sebs Karte, Ausgang und Ströme gelesen, Ausweichprofil HDMI 2');

  // Knopf „Jetzt neu verbinden“, mit Aufzeichnung vorher/nachher
  reset();
  let r = await sound.reconnect('manual');
  assert.ok(r.ok, r.msg);
  assert.deepStrictEqual(switches(), ['set-card-profile alsa_card.pci-0000_05_00.1 output:hdmi-stereo-extra1', 'set-card-profile alsa_card.pci-0000_05_00.1 output:hdmi-stereo']);
  assert.strictEqual(state().profile, 'output:hdmi-stereo');
  assert.strictEqual(state().conf, 'alsa_output.pci-0000_05_00.1.hdmi-stereo', 'Standard-Ausgang wieder der Monitor');
  await wait(1200);
  assert.strictEqual(diags('tapeo-manual').length, 1, 'Aufzeichnung: ' + diags().join(','));
  const d1 = readDiag(diags('tapeo-manual')[0]);
  for (const k of ['== Kurzfassung vorher ==', '== Kurzfassung nachher ==', 'Karte alsa_card.pci-0000_05_00.1: Profil output:hdmi-stereo', 'Strom #5137 Firefox „Startseite / X“: an alsa_output.pci-0000_05_00.1.hdmi-stereo, Corked no, pulse.corked false',
    'Strom #929 Spotify „Spotify“: an alsa_output.pci-0000_05_00.1.hdmi-stereo, Corked yes, pulse.corked –', 'Verbindung Firefox → alsa_output.pci-0000_05_00.1.hdmi-stereo: active ×2', 'Verbindung Spotify → alsa_output.pci-0000_05_00.1.hdmi-stereo: paused ×2',
    'Soundkarte: RUNNING, läuft (hw_ptr', 'eld#0.0: LS27D60xU DisplayPort, gültig 1', 'card1-DP-1: connected', '== Journal'])
    assert.ok(d1.includes(k), 'Aufzeichnung enthält ' + k);
  console.log('ok   Jetzt neu verbinden: HDMI → HDMI 2 → HDMI, Standard-Ausgang bleibt, Aufzeichnung vorher/nachher');

  // Zurückschalten klappt erst beim dritten Mal: nie auf HDMI 2 hängen bleiben
  reset(); setState({ failBack: 2 });
  r = await sound.reconnect('manual');
  assert.ok(r.ok, r.msg); assert.strictEqual(state().profile, 'output:hdmi-stereo');
  assert.strictEqual(switches().filter(l => l.endsWith('output:hdmi-stereo')).length, 3);
  console.log('ok   Zurückschalten wird wiederholt, bis es klappt');

  // pactl geht gar nicht: saubere Meldung, nichts umgeschaltet
  setState({ failAll: true }); reset();
  r = await sound.reconnect('manual');
  assert.ok(!r.ok && r.msg); setState({ failAll: false });
  assert.strictEqual(switches().length, 0);
  console.log('ok   ohne erreichbares PipeWire: Meldung statt Umschalten');

  // Automatik: beim Start, nach dem Standby und wenn der Monitor wieder angeht, schaltet tapeo NICHTS um
  await wait(800); reset();
  await sound.start({ base: dir, done: (res, why) => done.push(why) });
  sound.resumed();
  await wait(1200); setEld(false); await wait(400); setEld(true); await wait(2000);
  assert.deepStrictEqual(done, [], 'nichts ausgelöst: ' + done.join(','));
  assert.strictEqual(switches().length, 0, 'beim Start, nach Standby, Monitor an: kein Umschalten (keine Lautsprecher-Meldung)');
  console.log('ok   Start, Standby, Monitor an: kein Umschalten');

  // Journal: genau Sebs Zeile aus dem Kaputt-Snapshot
  fs.appendFileSync(jfile, JLINE + '\n');
  await until(1); await wait(300);
  assert.deepStrictEqual(tapeoDone(), ['journal']);
  console.log('ok   WirePlumber „links failed to activate“: neu verbunden');

  // Gleich danach (Folge des eigenen Umschaltens) zählt sie nicht
  done = []; fs.appendFileSync(jfile, JLINE + '\n'); await wait(1800);
  assert.deepStrictEqual(tapeoDone(), [], 'Meldung direkt nach dem eigenen Umschalten: ' + done.join(','));
  console.log('ok   dieselbe Meldung direkt nach dem Umschalten: kein Fehler');

  // Rückzug: hilft es zweimal nicht, nicht im Kreis schalten
  fs.appendFileSync(jfile, JLINE + '\n'); await until(1); await wait(1400);
  fs.appendFileSync(jfile, JLINE + '\n'); await wait(2600);
  assert.deepStrictEqual(tapeoDone(), ['journal'], 'höchstens zweimal in kurzer Zeit: ' + done.join(','));
  await wait(7000); done = [];
  fs.appendFileSync(jfile, JLINE + '\n'); await until(1); await wait(300);
  assert.deepStrictEqual(tapeoDone(), ['journal'], 'nach der Pause wieder bereit');
  console.log('ok   zweimal kurz hintereinander geholfen? danach Pause, später wieder bereit');

  // Fremde ALSA-Fehler (Headset front:3p) lösen nichts aus
  await wait(1500); done = [];
  fs.appendFileSync(jfile, 'spa.alsa: front:3p: snd_pcm_start: Datenübergabe unterbrochen (broken pipe)\n');
  await wait(1800);
  assert.deepStrictEqual(done, []);
  console.log('ok   Fehler des Headsets lösen nichts aus');

  // Ströme wie im Kaputt-Snapshot (spielt, pausiert, Spotify nativ pausiert): kein Fehler
  done = []; setInput(5309, {}); setInput(929, {}); await wait(1800);
  assert.deepStrictEqual(done, [], 'normale Ströme: ' + done.join(','));
  // Firefox will spielen (pulse.corked false), Strom läuft nicht → nach STUCK_WAIT neu verbinden; danach läuft er
  setState({ fixOnFlip: true }); setInput(5137, { corked: 'yes' }); await until(1); await wait(300);
  assert.deepStrictEqual(tapeoDone(), ['stuck']);
  assert.strictEqual(state().inputs.find(i => i.idx === 5137).corked, 'no');
  await wait(2000); assert.deepStrictEqual(tapeoDone(), ['stuck'], 'danach Ruhe');
  console.log('ok   Programm will spielen, kommt nicht durch: neu verbunden, danach Ruhe');
  // Nur kurz hängend (Start eines Stroms): nichts
  await wait(1500); done = [];
  setInput(5137, { corked: 'yes' }); await wait(150); setInput(5137, { corked: 'no' }); await wait(2000);
  assert.deepStrictEqual(done, []);
  console.log('ok   nur kurz nicht laufend: nichts');
  // Hilft es nicht (bleibt hängen): höchstens zweimal
  setState({ fixOnFlip: false }); done = []; setInput(5137, { corked: 'yes' }); await until(2, 9000); await wait(3000);
  assert.deepStrictEqual(tapeoDone(), ['stuck', 'stuck'], 'höchstens zweimal: ' + done.join(','));
  setState({ inputs: IN0 }); ev("Event 'change' on sink-input #5137");
  console.log('ok   hilft es nicht: höchstens zweimal, dann Ruhe');

  // Soundkarte steht, obwohl sie spielen soll → neu verbinden; läuft sie, nichts
  await wait(4500); done = [];
  await wait(1200); assert.deepStrictEqual(done, [], 'läuft normal: nichts');
  moving = false; await until(1); await wait(200);
  assert.deepStrictEqual(tapeoDone(), ['stall']);
  await until(2); await wait(2500);
  assert.deepStrictEqual(tapeoDone(), ['stall', 'stall'], 'höchstens zweimal, wenn es nicht hilft: ' + done.join(','));
  console.log('ok   Soundkarte steht: neu verbunden (höchstens zweimal), läuft sie: nichts');
  moving = true; await wait(2500); done = [];
  moving = false; await until(1); await wait(200);
  assert.deepStrictEqual(tapeoDone(), ['stall'], 'nach normalem Lauf wieder bereit');
  moving = true;
  console.log('ok   nach normalem Lauf greift die Erkennung wieder');

  // Von Hand umgestellt (Plasma: HDMI → HDMI 2 → HDMI): gezählt und aufgezeichnet, tapeo schaltet nichts
  await wait(2500); done = []; reset();
  const u0 = (sound.view().user || { n: 0 }).n, nU = diags('user').length;
  setInput(5137, {}); await wait(600); // frische Momentaufnahme vorher
  fs.appendFileSync(jfile, JLINE + '\n'); // Folge des Umstellens, kommt hier sogar vor dem Karten-Ereignis an
  user('output:hdmi-stereo-extra1'); await wait(300);
  fs.appendFileSync(jfile, JLINE + '\n'); // und noch einmal danach
  await wait(900); user('output:hdmi-stereo');
  for (let t = Date.now(); !done.includes('user') && Date.now() - t < 4000;) await wait(50);
  await wait(1500);
  assert.strictEqual(switches().length, 0, 'tapeo hat nichts umgeschaltet: ' + switches().join(' | '));
  assert.deepStrictEqual(tapeoDone(), [], 'kein Neuverbinden durch tapeo: ' + done.join(','));
  assert.ok(done.includes('user'), 'Launcher erfährt davon');
  assert.strictEqual(sound.view().user.n, u0 + 1, 'als „selbst umgestellt“ gezählt');
  assert.strictEqual(diags('user').length, nU + 1, 'Aufzeichnung: ' + diags().join(','));
  const du = readDiag(diags('user').slice(-1)[0]);
  assert.ok(/Vorher aufgenommen: .*s vorher\)/.test(du), 'vorher vorhanden');
  assert.ok(du.split('== Kurzfassung nachher ==')[0].includes('Profil output:hdmi-stereo\n'), 'vorher: Profil HDMI');
  assert.ok(du.includes('output:hdmi-stereo → … → output:hdmi-stereo'));
  const only = du.split('== Nur vorher ==')[1].split('== Kurzfassung vorher ==')[0];
  assert.ok(!/Strom|Ausgang|Soundkarte/.test(only), 'gleicher Zustand vorher/nachher: keine Scheinunterschiede\n' + only);
  console.log('ok   von Hand umgestellt: gezählt, vorher/nachher aufgezeichnet, tapeo schaltet nichts');

  // Eigenes Umschalten zählt nicht als „von Hand“
  await wait(1500); r = await sound.reconnect('manual'); await wait(1500);
  assert.ok(r.ok); assert.strictEqual(sound.view().user.n, u0 + 1, 'eigenes Umschalten nicht als „selbst umgestellt“');
  console.log('ok   eigenes Umschalten zählt nicht als „von Hand“');

  // Nur hin, nicht zurück (anderen Ausgang gewählt): kein „neu verbunden“
  await wait(1500); reset(); user('output:hdmi-stereo-extra1'); await wait(5000);
  assert.strictEqual(sound.view().user.n, u0 + 1, 'nur umgestellt, nicht zurück');
  assert.strictEqual(switches().length, 0, 'selbst gewähltes HDMI 2 bleibt: ' + switches().join(' | '));
  assert.strictEqual(state().profile, 'output:hdmi-stereo-extra1');
  user('output:hdmi-stereo'); await wait(1500);
  assert.strictEqual(sound.view().user.n, u0 + 1, 'Rückweg nach Ablauf des Fensters zählt nicht');
  console.log('ok   nur umgestellt (nicht zurück): nicht gezählt, tapeo stellt nicht zurück');

  // Stammausgang (Snapshots 06.12.2026): Monitor schläft, DisplayPort-Profil unverfügbar, WirePlumber weicht auf HDMI 2
  // aus und der Standard-Ausgang folgt. Solange der Monitor schläft: nichts. Wacht er auf: zurück auf HDMI.
  const homeDone = async () => { for (let t = Date.now(); !done.includes('home') && Date.now() - t < 6000;) await wait(50); await wait(600); };
  const H1 = 'alsa_output.pci-0000_05_00.1.hdmi-stereo', H2 = 'alsa_output.pci-0000_05_00.1.hdmi-stereo-extra1';
  await wait(1500); done = []; reset();
  assert.strictEqual(state().profile, 'output:hdmi-stereo');
  setEld(false); setState({ unavail: ['output:hdmi-stereo'] }); ev("Event 'change' on card #50"); await wait(400);
  user('output:hdmi-stereo-extra1'); setState({ conf: H2 }); ev("Event 'change' on server #4294967295");
  await wait(2500);
  assert.strictEqual(switches().length, 0, 'Monitor schläft: nichts umgeschaltet');
  assert.strictEqual(sound.view().user.n, u0 + 1, 'Ausweichen zählt nicht als „selbst umgestellt“');
  setEld(true); setState({ unavail: [] }); ev("Event 'change' on card #50");
  await homeDone();
  assert.deepStrictEqual(tapeoDone(), ['home'], 'zurückgestellt: ' + done.join(','));
  assert.deepStrictEqual(switches(), ['set-card-profile alsa_card.pci-0000_05_00.1 output:hdmi-stereo'], 'genau ein Umschalten, kein Hin und Her');
  assert.strictEqual(state().profile, 'output:hdmi-stereo');
  assert.strictEqual(state().conf, H1, 'Standard-Ausgang wieder DisplayPort');
  console.log('ok   Monitor-Standby, WirePlumber weicht auf HDMI 2 aus: nach dem Aufwachen zurück auf HDMI (wie Windows)');

  // Dasselbe, aber der Standard-Ausgang fällt aufs Headset (eingestellt bleibt HDMI): auch zurück
  await wait(1500); done = []; reset();
  setEld(false); setState({ unavail: ['output:hdmi-stereo'] }); ev("Event 'change' on card #50"); await wait(400);
  user('output:hdmi-stereo-extra1'); await wait(1500);
  setEld(true); setState({ unavail: [] }); ev("Event 'change' on card #50");
  await homeDone();
  assert.deepStrictEqual(tapeoDone(), ['home']); assert.strictEqual(state().profile, 'output:hdmi-stereo');
  console.log('ok   Standard-Ausgang war aufs Headset gefallen: ebenfalls zurück');

  // tapeo startet im kaputten Zustand (genau Sebs Kaputt-Snapshot): Stammausgang steht in sound.json, wird zurückgestellt
  await wait(1500); sound.stop(); done = []; reset();
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'sound.json'), 'utf8')).home.prof, 'output:hdmi-stereo', 'Stammausgang gespeichert');
  setState({ profile: 'output:hdmi-stereo-extra1', conf: H2, gen: state().gen + 1 });
  await sound.start({ base: dir, done: (res, why) => done.push(why) });
  await homeDone();
  assert.deepStrictEqual(tapeoDone(), ['home'], 'beim Start zurückgestellt: ' + done.join(','));
  assert.strictEqual(state().profile, 'output:hdmi-stereo'); assert.strictEqual(state().conf, H1);
  assert.ok(diags('tapeo-home').length >= 1, 'Aufzeichnung vorher/nachher');
  console.log('ok   Start im Kaputt-Zustand (Snapshot 06.12.): zurück auf HDMI, Aufzeichnung geschrieben');

  // Monitor schläft und wacht wieder auf, Profil bleibt: nichts
  await wait(1500); done = []; reset();
  setEld(false); await wait(400); setEld(true); await wait(2500);
  assert.strictEqual(switches().length, 0); assert.deepStrictEqual(done, []);
  console.log('ok   Monitor aus und an ohne Ausweichen: nichts');

  // Ton über das Headset: Automatik greift nicht ein
  await wait(1500); setState({ conf: 'alsa_output.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00.analog-stereo' }); ev("Event 'change' on server #4294967295"); await wait(1200);
  done = []; reset();
  sound.resumed(); setEld(false); await wait(300); setEld(true); fs.appendFileSync(jfile, JLINE + '\n'); setInput(5137, { corked: 'yes' }); await wait(2500);
  assert.strictEqual(switches().length, 0, 'nichts umgeschaltet: ' + switches().join(' | '));
  console.log('ok   Ton über das Headset: tapeo schaltet nichts um');

  // Verlauf: Reparaturen mit Grund (getrennt von „selbst umgestellt“), auch nach dem Neuladen des Moduls
  const v = sound.view();
  assert.ok(v.stats && v.stats.n >= 10, 'Statistik: ' + JSON.stringify(v.stats));
  for (const k of [/PipeWire ein Programm/, /nicht durchkam/, /Soundkarte stand/, /von Hand/, /ausgewichen/]) assert.ok(v.stats.by.some(x => k.test(x.why)), 'Grund gezählt: ' + k);
  assert.ok(!v.stats.by.some(x => /umgestellt/.test(x.why)), 'selbst umgestellt nicht unter tapeo');
  assert.ok(v.diag >= 1 && v.diag <= 12, 'höchstens 12 Aufzeichnungen: ' + v.diag);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sound.json'), 'utf8'));
  assert.strictEqual(saved.log.length, v.stats.n + v.user.n);
  delete require.cache[require.resolve('../src/sound')];
  const s2 = require('../src/sound'); s2.init({ base: dir });
  assert.strictEqual(s2.view().stats.n, v.stats.n, 'Statistik bleibt über Neustarts');
  assert.strictEqual(s2.view().user.n, v.user.n);
  console.log('ok   Statistik: ' + v.stats.n + '× (' + v.stats.by.map(x => x.n + '× ' + x.why).join(', ') + '), selbst ' + v.user.n + '×, ' + v.diag + ' Aufzeichnungen, bleibt über Neustarts');
  sound.stop(); clearInterval(ticker);
  console.log('\nalles ok');
  process.exit(0);
})().catch(e => { console.error('FEHLER', e.message); process.exit(1); });
