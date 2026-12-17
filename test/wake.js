// „Aufwachen ohne Macken“ (src/wake.js) mit nachgestellten Werkzeugen: Bluetooth, WLAN und Monitore gehen im Standby verloren
// und kommen zurück; ist alles da, passiert nichts; andere Monitore als vorher werden nicht angefasst.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-')), bin = path.join(dir, 'bin'), S = path.join(dir, 's');
fs.mkdirSync(bin); fs.mkdirSync(S);
const sh = (n, b) => fs.writeFileSync(path.join(bin, n), '#!/bin/sh\necho "' + n + ' $*" >> ' + dir + '/calls\n' + b, { mode: 0o755 });
const put = (k, v) => fs.writeFileSync(path.join(S, k), v), got = k => fs.readFileSync(path.join(S, k), 'utf8').trim(), calls = () => { try { return fs.readFileSync(dir + '/calls', 'utf8'); } catch { return ''; } };
sh('bluetoothctl', `case "$*" in show) echo "Controller AA"; echo "	Powered: $(cat ${S}/pow)";; "devices Connected") cat ${S}/dev;; "power on") echo yes > ${S}/pow;; *connect*) grep -q "$4" ${S}/far || echo "Device $4 HyperX" > ${S}/dev;; esac`);
sh('nmcli', `case "$*" in "-t radio wifi") cat ${S}/radio;; *"--active"*) cat ${S}/con;; "radio wifi on") echo enabled > ${S}/radio;; *"connection up"*) cp ${S}/con0 ${S}/con;; esac`);
sh('kscreen-doctor', `if [ "$1" = -j ]; then cat ${S}/scr; else cp ${S}/scr0 ${S}/scr; fi`);
Object.assign(process.env, { PATH: bin + ':/usr/bin:/bin', TAPEO_TEST_FAST: '1', TAPEO_TEST_DESKTOP: 'KDE', TAPEO_LANG: 'de', TAPEO_TEST_HOME: dir });
const wake = require('../src/wake');
const scr = (a, b, name = 'HDMI-A-1') => JSON.stringify({ outputs: [{ name: 'DP-1', connected: true, enabled: true, currentModeId: '1', pos: { x: a, y: 0 }, scale: 1, rotation: 1, priority: 1 }, { name, connected: true, enabled: b, currentModeId: '7', pos: { x: 2560, y: 0 }, scale: 1.25, rotation: 2, priority: 2 }] });
(async () => {
  const CON = '1-2-3:802-11-wireless:wlan0:activated:Heim\\:netz\n', DEV = 'Device 11:22:33:44:55:66 HyperX\n';
  put('pow', 'yes'); put('dev', DEV); put('far', ''); put('radio', 'enabled'); put('con', CON); put('con0', CON); put('scr', scr(0, true)); put('scr0', scr(0, true));
  const was = await wake.snapshot();
  assert.strictEqual(was.wifi.con.name, 'Heim:netz'); assert.strictEqual(was.bt.devs.length, 1); assert.strictEqual(was.screens.outs.length, 2);
  fs.unlinkSync(dir + '/calls'); assert.deepStrictEqual(await wake.repair(was), []); assert.ok(!/power on|connect |connection up|output\./.test(calls()), 'nichts anfassen, wenn alles da ist');
  put('pow', 'no'); put('dev', ''); put('radio', 'disabled'); put('con', ''); put('scr', scr(2560, false));
  const r = await wake.repair(was);
  assert.strictEqual(r.length, 3); assert.ok(r.every(x => x.ok), JSON.stringify(r)); assert.strictEqual(got('pow'), 'yes'); assert.match(got('dev'), /11:22/);
  assert.match(calls(), /kscreen-doctor output\.DP-1\.enable output\.DP-1\.mode\.1 output\.DP-1\.position\.0,0 .*output\.HDMI-A-1\.scale\.1\.25 output\.HDMI-A-1\.rotation\.left/);
  // Gerät ausgeschaltet oder anderer Monitor: still bleiben
  put('dev', ''); put('far', '11:22:33:44:55:66'); put('scr', scr(0, true, 'DP-3')); fs.unlinkSync(dir + '/calls');
  assert.deepStrictEqual(await wake.repair(was), []); assert.ok(!/output\./.test(calls()));
  fs.rmSync(dir, { recursive: true, force: true }); console.log('wake ok');
})().catch(e => { console.error(e); process.exit(1); });
