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
const S0 = { profile: 'output:hdmi-stereo', conf: 'alsa_output.pci-0000_05_00.1.hdmi-stereo', failBack: 0, failAll: false };
const setState = o => fs.writeFileSync(st, JSON.stringify({ ...JSON.parse(fs.readFileSync(st, 'utf8')), ...o }));
fs.writeFileSync(st, JSON.stringify(S0)); fs.writeFileSync(calls, ''); fs.writeFileSync(jfile, '');
// pactl: Textausgabe wie bei Seb (Überschriften englisch, Beschreibungen deutsch, Tabs)
fs.writeFileSync(path.join(dir, 'pactl'), `#!/usr/bin/env node
const fs = require('fs'); const st = JSON.parse(fs.readFileSync(${JSON.stringify(st)}, 'utf8'));
const a = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
const HDMI = { 'output:hdmi-stereo': ['hdmi-stereo', '3', 'hdmi:0', 'hdmi-output-0', 'Digitales Stereo (HDMI)'], 'output:hdmi-stereo-extra1': ['hdmi-stereo-extra1', '7', 'hdmi:1', 'hdmi-output-1', 'Digital Stereo (HDMI 2)'] };
const H = HDMI[st.profile];
const sinks = [];
if (H) sinks.push({ name: 'alsa_output.pci-0000_05_00.1.' + H[0], txt: \`Sink #4181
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
sinks.push({ name: 'alsa_output.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00.analog-stereo', txt: \`Sink #4203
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
const save = o => fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify({ ...st, ...o }));
if (st.failAll) { console.error('Connection failure: Connection refused'); process.exit(1); }
if (a[0] === 'get-default-sink') console.log(def);
else if (a[0] === 'list' && a[1] === 'sinks') console.log(sinks.map(s => s.txt).join('\\n'));
else if (a[0] === 'list' && a[1] === 'cards') console.log(cards);
else if (a[0] === 'set-card-profile') {
  if (a[1] !== 'alsa_card.pci-0000_05_00.1') { console.error('Failure: No such entity'); process.exit(1); }
  if (a[2] === 'output:hdmi-stereo' && st.failBack > 0) { save({ failBack: st.failBack - 1 }); console.error('Failure: Input/output error'); process.exit(1); }
  save({ profile: a[2] });
} else if (a[0] === 'set-default-sink') save({ conf: a[1] });
`, { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'journalctl'), `#!/bin/sh\nexec tail -n 0 -f ${jfile}\n`, { mode: 0o755 });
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
Object.assign(process.env, { TAPEO_TEST_ASOUND: asound, TAPEO_TEST_SOUND_RESUME: '100', TAPEO_TEST_SOUND_LOGIN: '100', TAPEO_TEST_SOUND_MONITOR: '150', TAPEO_TEST_SOUND_ELD: '100',
  TAPEO_TEST_SOUND_STALL: '300', TAPEO_TEST_SOUND_GAP: '3000', TAPEO_TEST_SOUND_MAXH: '30', TAPEO_TEST_SOUND_SWITCH: '50' });
const sound = require('../src/sound');
sound.init({ base: dir });
const wait = ms => new Promise(r => setTimeout(r, ms));
const callList = () => fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean);
const switches = () => callList().filter(l => l.startsWith('set-card-profile'));
const reset = () => fs.writeFileSync(calls, '');
const state = () => JSON.parse(fs.readFileSync(st, 'utf8'));
let done = [];

(async () => {
  // Lesen wie bei Seb
  const c = await sound.current();
  assert.ok(c.ok && c.hdmi, 'Monitor-Ausgang erkannt');
  assert.strictEqual(c.card.name, 'alsa_card.pci-0000_05_00.1');
  assert.strictEqual(c.card.active, 'output:hdmi-stereo');
  assert.strictEqual(sound.altProfile(c.card), 'output:hdmi-stereo-extra1', 'Ausweichprofil = HDMI 2 (wie Sebs Handgriff), nicht Pro Audio, nicht das nicht verfügbare HDMI 3');
  assert.strictEqual(c.card.profiles.length, 5);
  console.log('ok   Sebs Karte und Ausgang gelesen, Ausweichprofil HDMI 2');

  // Knopf „Jetzt reparieren“
  reset();
  let r = await sound.reconnect('manual');
  assert.ok(r.ok, r.msg);
  assert.deepStrictEqual(switches(), ['set-card-profile alsa_card.pci-0000_05_00.1 output:hdmi-stereo-extra1', 'set-card-profile alsa_card.pci-0000_05_00.1 output:hdmi-stereo']);
  assert.strictEqual(state().profile, 'output:hdmi-stereo');
  assert.strictEqual(state().conf, 'alsa_output.pci-0000_05_00.1.hdmi-stereo', 'Standard-Ausgang wieder der Monitor');
  console.log('ok   Jetzt reparieren: HDMI → HDMI 2 → HDMI, Standard-Ausgang bleibt');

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

  // Automatik (mit Verlauf in sound.json)
  await sound.start({ base: dir, done: (res, why) => done.push(why), login: true });
  await wait(700);
  assert.deepStrictEqual(done, ['login'], 'einmal nach dem Anmelden');
  console.log('ok   nach dem Anmelden einmal neu verbunden');

  // Monitor aus und wieder an (DPMS, KVM): beide Schnittstellen werden gültig → genau einmal
  await wait(3000); done = []; setEld(false); await wait(400); setEld(true); await wait(1200);
  assert.deepStrictEqual(done, ['monitor']);
  console.log('ok   Monitor wieder da: einmal neu verbunden');

  // Standby
  await wait(3000); done = []; sound.resumed(); await wait(900);
  assert.deepStrictEqual(done, ['resume']);
  console.log('ok   nach dem Standby neu verbunden');

  // Rate-Grenze: zwei Auslöser kurz hintereinander → nur einer
  await wait(3000); done = []; sound.resumed(); await wait(80); fs.appendFileSync(jfile, 'wp-event-dispatcher: <WpAsyncEventHook:0x55e89a405ec0> failed: <WpSiStandardLink:0x55e89a7bbf70> link failed: 1 of 1 PipeWire links failed to activate\n');
  await wait(2500);
  assert.strictEqual(done.length, 1, 'nur einmal: ' + done.join(','));
  console.log('ok   mehrere Auslöser kurz hintereinander: nur einmal');

  // Journal: genau Sebs Zeile aus dem Kaputt-Snapshot
  await wait(3000); done = [];
  fs.appendFileSync(jfile, 'Nov 27 22:45:15 schreiberling wireplumber[1169]: wp-event-dispatcher: <WpAsyncEventHook:0x55e89a405ec0> failed: <WpSiStandardLink:0x55e89a7bbf70> link failed: 1 of 1 PipeWire links failed to activate\n');
  await wait(2500);
  assert.deepStrictEqual(done, ['journal']);
  console.log('ok   WirePlumber „links failed to activate“: neu verbunden');

  // Fremde ALSA-Fehler (Headset front:3p) lösen nichts aus
  await wait(3000); done = [];
  fs.appendFileSync(jfile, 'spa.alsa: front:3p: snd_pcm_start: Datenübergabe unterbrochen (broken pipe)\n');
  await wait(2200);
  assert.deepStrictEqual(done, []);
  console.log('ok   Fehler des Headsets lösen nichts aus');

  // Soundkarte steht, obwohl sie spielen soll → neu verbinden; läuft sie, nichts
  await wait(3000); done = [];
  await wait(1500); assert.deepStrictEqual(done, [], 'läuft normal: nichts');
  moving = false; await wait(2500);
  assert.deepStrictEqual(done, ['stall']);
  await wait(5000);
  assert.deepStrictEqual(done, ['stall', 'stall'], 'höchstens zweimal, wenn es nicht hilft: ' + done.join(','));
  console.log('ok   Soundkarte steht: neu verbunden (höchstens zweimal), läuft sie: nichts');
  moving = true; await wait(3500); done = [];
  moving = false; await wait(2500);
  assert.deepStrictEqual(done, ['stall'], 'nach normalem Lauf wieder bereit');
  moving = true;
  console.log('ok   nach normalem Lauf greift die Erkennung wieder');

  // Ton über das Headset: Automatik greift nicht ein
  await wait(3500); setState({ conf: 'alsa_output.usb-HP__Inc_HyperX_Cloud_III_Wireless_0000000000000000-00.analog-stereo' }); done = []; reset();
  sound.resumed(); setEld(false); await wait(300); setEld(true); await wait(1500);
  assert.strictEqual(switches().length, 0, 'nichts umgeschaltet: ' + switches().join(' | '));
  console.log('ok   Ton über das Headset: tapeo schaltet nichts um');
  // Verlauf: alle Reparaturen mit Grund, auch nach dem Neuladen des Moduls
  const v = sound.view();
  assert.ok(v.stats && v.stats.n >= 9, 'Statistik: ' + JSON.stringify(v.stats));
  assert.ok(v.stats.by.some(x => /Standby/.test(x.why)) && v.stats.by.some(x => /Monitor/.test(x.why)) && v.stats.by.some(x => /von Hand/.test(x.why)), 'Gründe gezählt');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sound.json'), 'utf8'));
  assert.strictEqual(saved.log.length, v.stats.n);
  delete require.cache[require.resolve('../src/sound')];
  const s2 = require('../src/sound'); s2.init({ base: dir });
  assert.strictEqual(s2.view().stats.n, v.stats.n, 'Statistik bleibt über Neustarts');
  console.log('ok   Statistik: ' + v.stats.n + '× (' + v.stats.by.map(x => x.n + '× ' + x.why).join(', ') + '), bleibt über Neustarts');
  sound.stop(); clearInterval(ticker);
  console.log('\nalles ok');
  process.exit(0);
})().catch(e => { console.error('FEHLER', e.message); process.exit(1); });
