// Bildschirmausschnitt-Kürzel (src/snip.js) unter GNOME mit nachgestelltem gsettings: an hängt <Super><Shift>s an
// die vorhandenen Kürzel an, aus nimmt nur unseres wieder heraus. Ohne passende Oberfläche: kein Schalter, nur der Befehl.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snip-'));
const store = path.join(dir, 'value');
fs.writeFileSync(store, "['Print']");
fs.writeFileSync(path.join(dir, 'gsettings'), `#!/bin/sh
case "$1" in
  get) cat "${store}";;
  set) printf '%s' "$4" > "${store}";;
esac
`, { mode: 0o755 });
process.env.PATH = dir + ':' + process.env.PATH;
process.env.TAPEO_TEST_HOME = dir;
process.env.TAPEO_TEST_DESKTOP = 'GNOME';
const snip = require('../src/snip');

(async () => {
  assert.strictEqual(snip.mode(), 'gnome');
  assert.strictEqual(snip.info().can, true);
  assert.strictEqual(await snip.on(), true);
  assert.strictEqual(fs.readFileSync(store, 'utf8'), "['Print', '<Super><Shift>s']");
  assert.strictEqual(await snip.on(), true, 'zweimal an bleibt eins');
  assert.strictEqual(fs.readFileSync(store, 'utf8'), "['Print', '<Super><Shift>s']");
  await snip.off();
  assert.strictEqual(fs.readFileSync(store, 'utf8'), "['Print']");
  process.env.TAPEO_TEST_DESKTOP = 'weston'; // ohne Kürzelverwaltung (Xfce, Cinnamon, MATE … setzt keybind.js selbst)
  const i = snip.info();
  assert.strictEqual(i.can, false);
  assert.strictEqual(await snip.on(), false);
  console.log('snip ok:', i.how.slice(0, 60) + '…');
  fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
