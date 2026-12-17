// „Ein Ausgang pro Gerät“ (src/oneout.js): Plan und Dateien für Sebs Aufbau (NVIDIA mit Monitor an zwei Anschlüssen,
// HyperX-Headset), Laptop, Bluetooth. Den echten Ablauf mit PipeWire 1.6 und WirePlumber 0.5 hat am 17.12.2026 eine
// virtuelle Maschine mit snd-aloop geprüft (docs/ARCHITECTURE.de.md).
const assert = require('node:assert');
const { plan, files } = require('../src/oneout');
const P = (name, available = true, sinks = /output/.test(name) ? 1 : 0) => ({ name, available, sinks });
const card = (name, active, profiles, api = 'alsa') => ({ name, active, profiles: [P('off'), ...profiles, P('pro-audio', true, 1)], props: { 'device.api': api, 'alsa.card': '1' } });

const gpu = card('alsa_card.pci-0000_01_00.1', 'output:hdmi-stereo-extra1', [P('output:hdmi-stereo'), P('output:hdmi-stereo-extra1'), P('output:hdmi-stereo-extra2', false), P('output:hdmi-surround')]);
const hyperx = card('alsa_card.usb-HyperX-00', 'output:analog-stereo+input:mono-fallback', [P('output:analog-stereo+input:mono-fallback'), P('output:analog-stereo'), P('output:iec958-stereo'), P('input:mono-fallback')]);
const laptop = card('alsa_card.pci-0000_00_1f.3', 'output:analog-stereo', [P('output:analog-stereo'), P('output:hdmi-stereo'), P('output:hdmi-stereo-extra1')]);
const bt = card('bluez_card.AA', 'a2dp-sink', [P('a2dp-sink', true, 1), P('headset-head-unit', true, 1)], 'bluez5');

const p = plan([gpu, hyperx, laptop, bt]);
assert.deepStrictEqual(p.gpu, { card: gpu.name, alsa: '1', ports: [0, 1] }, 'nur angeschlossene Ausgänge');
assert.deepStrictEqual(p.hide, [{ card: hyperx.name, names: ['output:analog-stereo', 'output:iec958-stereo', 'input:mono-fallback', 'pro-audio'] }], 'Headset: nur das benutzte Profil; Laptop und Bluetooth unberührt');
const f = files(p, 'Monitor LS27D60xU');
assert.match(f.set, /auto-profiles = no/);
assert.match(f.set, /output-mappings = tapeo-hdmi-0 tapeo-hdmi-1\n/);
assert.match(f.set, /device-strings = hdmi:%f\n/); assert.match(f.set, /device-strings = hdmi:%f,1\n/);
assert.match(f.pw, /node\.name = "tapeo_monitor"/); assert.match(f.pw, /alsa_output\.pci-0000_01_00\.1\.tapeo-hdmi-1/);
assert.ok(!f.wp.includes('1f.3') && !f.wp.includes('bluez'));
assert.ok(f.wp.includes('api.acp.hidden-profiles = "[ \\"output:analog-stereo\\"'));
for (const x of [f.wp, f.pw]) assert.strictEqual((x.match(/[{[]/g) || []).length, (x.match(/[}\]]/g) || []).length, 'Klammern');
// Ein einziger Monitor: kein Sammelausgang nötig, nur das benutzte Profil bleibt
const single = plan([card('alsa_card.x', 'output:hdmi-stereo', [P('output:hdmi-stereo'), P('output:hdmi-stereo-extra1', false)])]);
assert.strictEqual(single.gpu, null); assert.deepStrictEqual(single.hide[0].names, ['output:hdmi-stereo-extra1', 'pro-audio']);
assert.ok(!files(single, 'x').set);
console.log('oneout ok');
