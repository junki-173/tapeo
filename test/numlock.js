// „Numblock immer an“ (src/numlock.js) mit nachgestellten Werkzeugen je Oberfläche: an setzt die richtige Einstellung,
// aus legt den alten Wert zurück, und merkt sich die Oberfläche ein von Hand ausgeschaltetes Num, stellt tapeo das zurück.
// Läuft ein X-Server mit numlockx oder xdotool, wird dort wirklich geschaltet und nachgesehen.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'numlock-'));
const bin = path.join(dir, 'bin'), store = path.join(dir, 'store'), leds = path.join(dir, 'leds');
for (const d of [bin, store, leds, path.join(leds, 'input3::numlock')]) fs.mkdirSync(d, { recursive: true });
const led = v => fs.writeFileSync(path.join(leds, 'input3::numlock', 'brightness'), v + '\n');
const val = (k, v) => v === undefined ? (fs.existsSync(path.join(store, k)) ? fs.readFileSync(path.join(store, k), 'utf8') : null) : fs.writeFileSync(path.join(store, k), v);
const sh = (n, body) => fs.writeFileSync(path.join(bin, n), '#!/bin/sh\n' + body, { mode: 0o755 });
sh('gsettings', `f="${store}/$3"
case "$1" in
  get) cat "$f";;
  set) printf '%s' "$4" > "$f";;
  monitor) o=$(cat "$f"); while [ -d "${store}" ]; do n=$(cat "$f"); [ "$n" != "$o" ] && echo "$3: $n"; o=$n; sleep 0.05; done;;
esac
`);
sh('xfconf-query', `f="${store}/$(basename "$4")"
case "$5" in
  '') [ -f "$f" ] && cat "$f" || exit 1;;
  -r) rm -f "$f";;
  -n) printf '%s' "$9" > "$f";;
esac
`);
sh('hyprctl', `case "$1" in
  getoption) echo "{\\"int\\": $(cat "${store}/hypr")}";;
  keyword) [ "$3" = true ] && printf 1 > "${store}/hypr" || printf 0 > "${store}/hypr";;
esac
`);
sh('labwc', 'exit 0\n');
const realPath = process.env.PATH;
Object.assign(process.env, { PATH: bin + ':/usr/bin:/bin', TAPEO_TEST_HOME: path.join(dir, 'tapeo'), XDG_CONFIG_HOME: path.join(dir, 'cfg'), TAPEO_TEST_LEDS: leds, TAPEO_TEST_SESSION: 'wayland' });
const num = require('../src/numlock');
const use = m => { process.env.TAPEO_TEST_NUMLOCK = m; };
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const memo = path.join(dir, 'tapeo', 'numlock.json');

(async () => {
  // KDE: fremde Einträge bleiben, alter Wert kommt zurück; Lämpchen aus → Hinweis für jetzt
  use('kde');
  const rc = path.join(dir, 'cfg', 'kcminputrc'); fs.mkdirSync(path.dirname(rc), { recursive: true });
  fs.writeFileSync(rc, '[Keyboard]\nRepeatDelay=300\nNumLock=1\n\n[Mouse]\nx=1\n');
  led(0);
  let r = await num.on();
  assert.deepStrictEqual(r, { ok: true, lit: false });
  assert.match(fs.readFileSync(rc, 'utf8'), /\[Keyboard\]\nRepeatDelay=300\nNumLock=0\n/);
  led(1); r = await num.refresh(); assert.strictEqual(r.lit, true);
  await num.off();
  assert.match(fs.readFileSync(rc, 'utf8'), /NumLock=1\n/, 'zweimal an: trotzdem der ursprüngliche Wert');
  assert.match(fs.readFileSync(rc, 'utf8'), /\[Mouse\]\nx=1/);
  assert.ok(!fs.existsSync(memo));
  // GNOME (Wahrheitswert) und MATE (Auswahl), mit Zurückstellen
  for (const [m, offV, onV] of [['gnome', 'false', 'true'], ['cinnamon', 'false', 'true'], ['mate', "'off'", "'on'"]]) {
    use(m); val('remember-numlock-state', 'false'); val('numlock-state', offV);
    assert.ok((await num.on()).ok, m);
    assert.strictEqual(val('numlock-state'), onV, m); assert.strictEqual(val('remember-numlock-state'), 'true', m);
    await wait(400); val('numlock-state', offV);       // Num von Hand aus: die Oberfläche merkt sich das
    for (let i = 0; i < 40 && val('numlock-state') !== onV; i++) await wait(50);
    assert.strictEqual(val('numlock-state'), onV, m + ': zurückgestellt');
    await num.off();
    assert.strictEqual(val('numlock-state'), offV, m); assert.strictEqual(val('remember-numlock-state'), 'false', m);
  }
  // Xfce: vorher nicht gesetzt → danach wieder nicht gesetzt
  use('xfce'); assert.ok((await num.on()).ok);
  assert.strictEqual(val('Numlock'), 'true'); await num.off(); assert.strictEqual(val('Numlock'), null); assert.strictEqual(val('RestoreNumlock'), null);
  // Hyprland; Oberfläche gewechselt: KDE bekommt seinen Wert zurück
  use('kde'); await num.on(); num.stop(); use('hyprland'); val('hypr', '0');
  assert.ok((await num.refresh()).ok); assert.strictEqual(val('hypr'), '1'); assert.match(fs.readFileSync(rc, 'utf8'), /NumLock=1\n/);
  await num.off(); assert.strictEqual(val('hypr'), '0');
  // labwc: eigener Block, der wieder verschwindet
  use('labwc'); const xml = path.join(dir, 'cfg', 'labwc', 'rc.xml');
  assert.ok((await num.on()).ok); assert.match(fs.readFileSync(xml, 'utf8'), /<keyboard>[\s\S]*<numlock>on<\/numlock>[\s\S]*<\/keyboard>/);
  await num.off(); assert.ok(!/numlock/.test(fs.readFileSync(xml, 'utf8')));
  // Geht nicht: ehrlich sagen, nichts anfassen
  for (const m of ['sway', 'need-x11', 'none']) { use(m); assert.strictEqual(num.info().can, false); assert.strictEqual((await num.on()).ok, false); assert.ok(!fs.existsSync(memo)); }
  use('sway'); assert.match(num.info().how, /xkb_numlock enabled/);
  // Echter X-Server
  process.env.PATH = realPath; process.env.TAPEO_TEST_SESSION = 'x11'; use('x11');
  const desk = require('../src/desktop');
  let real = 'ohne X-Server';
  // Eigener Xvfb mit -noreset: sonst vergisst er Num, sobald das letzte Programm die Verbindung trennt.
  let srv = null;
  if (desk.has('Xvfb')) {
    srv = require('node:child_process').spawn('Xvfb', ['-displayfd', '1', '-noreset', '-nolisten', 'tcp'], { stdio: ['ignore', 'pipe', 'ignore'] });
    process.on('exit', () => srv.kill());
    process.env.DISPLAY = ':' + String(await new Promise(ok => srv.stdout.once('data', ok))).trim(); delete process.env.XAUTHORITY;
  }
  if (srv && desk.has('xset') && (desk.has('numlockx') || desk.has('xdotool')) && await desk.run('xset', ['q'])) {
    if (await num.lit()) await desk.run(desk.has('numlockx') ? 'numlockx' : 'xdotool', desk.has('numlockx') ? ['off'] : ['key', 'Num_Lock']);
    assert.strictEqual(await num.lit(), false);
    assert.deepStrictEqual(await num.on(), { ok: true, lit: true });
    await num.resumed(); assert.strictEqual(await num.lit(), true, 'nach dem Standby nicht versehentlich aus');
    await num.off(); real = 'am X-Server geschaltet';
  }
  if (srv) srv.kill();
  console.log('numlock ok (' + real + ')');
  fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error(e); num.stop(); process.exit(1); });
