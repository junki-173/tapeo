// Programme der Distribution nachinstallieren (Seb, 07.12.2026: „völlig okay, dass tapeo root-Rechte einfordert,
// solange das unkompliziert integriert ist“). Ein Klick im Launcher → die Passwortabfrage des Systems (pkexec/polkit)
// → die Paketverwaltung der Distribution installiert. tapeo selbst läuft nie als root.
const { spawn } = require('node:child_process');
const desk = require('./desktop');
const { log } = require('./log');
const { osRelease } = require('./verified');

// Paketverwaltung nach Distribution (auch abgeleitete über ID_LIKE)
function family() {
  if (process.env.TAPEO_TEST_PKGFAMILY) return process.env.TAPEO_TEST_PKGFAMILY;
  const o = osRelease(), ids = [o.id, ...o.like];
  if (ids.some(x => ['debian', 'ubuntu'].includes(x)) && desk.has('apt-get')) return 'apt';
  if (ids.some(x => ['arch'].includes(x)) && desk.has('pacman')) return 'pacman';
  if (ids.some(x => /^opensuse|^suse$|^sles$/.test(x)) && desk.has('zypper')) return 'zypper';
  if (ids.some(x => ['fedora', 'rhel', 'centos'].includes(x)) && desk.has('dnf')) return 'dnf';
  for (const [b, f] of [['apt-get', 'apt'], ['pacman', 'pacman'], ['zypper', 'zypper'], ['dnf', 'dnf']]) if (desk.has(b)) return f;
  return null;
}

// Paketnamen je Familie (nur, wo sie abweichen)
const NAMES = {
  spectacle: { apt: 'kde-spectacle' },
  flameshot: {},
  'wl-clipboard': {},
  xdotool: {},
};
const pkgName = (prog, f) => (NAMES[prog] && NAMES[prog][f]) || prog;

function argv(f, pkgs) {
  if (f === 'apt') return ['apt-get', 'install', '-y', ...pkgs];
  if (f === 'pacman') return ['pacman', '-S', '--needed', '--noconfirm', ...pkgs];
  if (f === 'zypper') return ['zypper', '--non-interactive', 'install', ...pkgs];
  if (f === 'dnf') return ['dnf', 'install', '-y', ...pkgs];
  return null;
}

// Was ein Mensch selbst eintippen würde (für die Anzeige, wenn es ohne pkexec nicht geht)
function manual(progs) {
  const f = family(); const a = f && argv(f, progs.map(p => pkgName(p, f)));
  return a ? 'sudo ' + a.join(' ') : null;
}

function can() { return !!family() && desk.has('pkexec'); }

// Installieren; liefert { ok, msg }. Abbruch der Passwortabfrage ist kein Fehler im Protokoll, nur „abgebrochen“.
const install = progs => run(progs.map(p => pkgName(p, family())), progs);
// Pakete mit ihren fertigen Namen (ocr.js, winfile.js); progs: Programme, die danach da sein müssen
const installPkgs = (pkgs, progs = []) => run(pkgs, progs);
function run(pkgs, progs) {
  const f = family();
  if (!f) return Promise.resolve({ ok: false, msg: 'Paketverwaltung nicht erkannt' });
  const a = argv(f, pkgs);
  if (!desk.has('pkexec')) return Promise.resolve({ ok: false, msg: 'Ohne pkexec – bitte selbst ausführen: sudo ' + a.join(' ') });
  log('Installiere über pkexec:', a.join(' '));
  return new Promise(res => {
    let out = '';
    const p = spawn('pkexec', a, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } });
    p.stdout.on('data', d => { out = (out + d).slice(-4000); });
    p.stderr.on('data', d => { out = (out + d).slice(-4000); });
    p.on('error', e => res({ ok: false, msg: e.message }));
    p.on('close', code => {
      // 126/127: Passwortabfrage abgebrochen oder abgelehnt
      if (code === 126 || code === 127) { log('Installation abgebrochen (pkexec', code + ')'); return res({ ok: false, cancelled: true, msg: 'abgebrochen' }); }
      if (code !== 0) { log('Installation fehlgeschlagen:', code, out.trim().split('\n').slice(-5).join(' | ')); return res({ ok: false, msg: out.trim().split('\n').pop() || 'Fehler ' + code }); }
      const missing = progs.filter(x => !desk.has(x));
      log('Installiert:', pkgs.join(', '), missing.length ? '(fehlt danach noch: ' + missing.join(', ') + ')' : '');
      res(missing.length ? { ok: false, msg: 'nach der Installation nicht gefunden: ' + missing.join(', ') } : { ok: true });
    });
  });
}

module.exports = { family, install, installPkgs, manual, can, pkgName, argv };
