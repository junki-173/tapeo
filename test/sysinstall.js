// Nachinstallieren über pkexec (src/sysinstall.js) mit nachgestelltem pkexec und Paketverwaltungen:
// richtige Paketverwaltung und Paketnamen je Distribution, Abbruch der Passwortabfrage, Fehler, Erfolg.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sysinst-'));
const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
const argsFile = path.join(dir, 'args');
// pkexec: Argumente merken; PKEXEC_RC steuert den Ausgang, bei Erfolg „installiert“ es spectacle
fs.writeFileSync(path.join(bin, 'pkexec'), `#!/bin/sh
echo "$@" > "${argsFile}"
rc=$(cat "${dir}/rc" 2>/dev/null || echo 0)
[ "$rc" = 0 ] && { printf '#!/bin/sh\\n' > "${bin}/spectacle"; chmod +x "${bin}/spectacle"; }
[ "$rc" = 1 ] && echo "E: Paket nicht gefunden" >&2
exit $rc
`, { mode: 0o755 });
for (const b of ['apt-get', 'dnf', 'pacman', 'zypper']) fs.writeFileSync(path.join(bin, b), '#!/bin/sh\n', { mode: 0o755 });
process.env.PATH = bin + ':/usr/bin:/bin';
process.env.TAPEO_TEST_OSRELEASE = path.join(dir, 'os-release');
const osr = s => fs.writeFileSync(process.env.TAPEO_TEST_OSRELEASE, s);
const rc = n => fs.writeFileSync(path.join(dir, 'rc'), String(n));
const sys = require('../src/sysinstall');

(async () => {
  for (const [o, fam, cmd] of [
    ['ID=ubuntu\nID_LIKE=debian', 'apt', 'apt-get install -y kde-spectacle'],
    ['ID=linuxmint\nID_LIKE="ubuntu debian"', 'apt', 'apt-get install -y kde-spectacle'],
    ['ID=cachyos\nID_LIKE=arch', 'pacman', 'pacman -S --needed --noconfirm spectacle'],
    ['ID=fedora', 'dnf', 'dnf install -y spectacle'],
    ['ID=opensuse-tumbleweed\nID_LIKE="opensuse suse"', 'zypper', 'zypper --non-interactive install spectacle'],
  ]) {
    osr(o); assert.strictEqual(sys.family(), fam, o);
    assert.strictEqual(sys.manual(['spectacle']), 'sudo ' + cmd);
  }
  osr('ID=cachyos\nID_LIKE=arch');
  rc(126); let r = await sys.install(['spectacle']);
  assert.ok(!r.ok && r.cancelled, 'Abbruch der Passwortabfrage');
  assert.strictEqual(fs.readFileSync(argsFile, 'utf8').trim(), 'pacman -S --needed --noconfirm spectacle');
  rc(1); r = await sys.install(['spectacle']);
  assert.ok(!r.ok && !r.cancelled && /nicht gefunden/.test(r.msg), 'Fehler mit Grund: ' + r.msg);
  rc(0); r = await sys.install(['spectacle']);
  assert.ok(r.ok, 'Erfolg: ' + JSON.stringify(r));
  // Ohne pkexec: nur der Befehl zum selbst Ausführen
  fs.unlinkSync(path.join(bin, 'pkexec')); process.env.PATH = bin;
  assert.strictEqual(sys.can(), false);
  r = await sys.install(['flameshot']);
  assert.ok(!r.ok && /sudo pacman -S --needed --noconfirm flameshot/.test(r.msg));
  console.log('sysinstall: ok');
})().catch(e => { console.error(e); process.exit(1); });
