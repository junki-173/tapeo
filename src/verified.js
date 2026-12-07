// Ist diese Distribution und Oberfläche für tapeo geprüft? (Seb, 07.12.2026: „beim Start sagen: achtung, deine distro
// ist nicht verifiziert“, 80/20: gängige Systeme prüfen, seltene ehrlich benennen statt mühsam nachziehen.)
// Geprüft heißt: Paket/AppImage wird wöchentlich auf der Distribution installiert und gestartet, die Helfer laufen im
// Selbsttest auf der Oberfläche (Workflow distros.yml, docs/COMPAT.md). Abgeleitete Distributionen (ID_LIKE) zählen mit.
const fs = require('node:fs');
const desk = require('./desktop');

const DISTROS = ['ubuntu', 'debian', 'linuxmint', 'pop', 'fedora', 'almalinux', 'rhel', 'rocky', 'opensuse', 'opensuse-tumbleweed',
  'opensuse-leap', 'suse', 'arch', 'cachyos', 'manjaro', 'endeavouros'];
// Oberfläche → Name für die Anzeige; nur diese gelten als geprüft.
const DESKTOPS = [['kde', 'KDE Plasma'], ['plasma', 'KDE Plasma'], ['gnome', 'GNOME'], ['ubuntu', 'GNOME'], ['xfce', 'Xfce'],
  ['x-cinnamon', 'Cinnamon'], ['cinnamon', 'Cinnamon'], ['mate', 'MATE'], ['sway', 'Sway']];

function osRelease() {
  let t = ''; try { t = fs.readFileSync(process.env.TAPEO_TEST_OSRELEASE || '/etc/os-release', 'utf8'); } catch {}
  const get = k => ((t.match(new RegExp('^' + k + '="?([^"\\n]*)', 'm')) || [])[1] || '').trim();
  return { id: get('ID').toLowerCase(), like: get('ID_LIKE').toLowerCase().split(/\s+/).filter(Boolean), name: get('PRETTY_NAME') || get('NAME') || 'Linux' };
}

function state() {
  const os = osRelease();
  const parts = desk.names().split(/[:;,\s]+/).filter(Boolean);
  const dHit = DESKTOPS.find(([k]) => parts.includes(k));
  const distroOk = DISTROS.includes(os.id) || os.like.some(x => DISTROS.includes(x));
  const desktopOk = !!dHit;
  return {
    distro: os.name, distroOk, desktop: dHit ? dHit[1] : (parts[0] || '?'), desktopOk,
    ok: distroOk && desktopOk,
    key: `${os.id}|${parts.join(':')}`,        // gemerkt, wenn jemand den Hinweis wegklickt
  };
}

module.exports = { state, osRelease, DISTROS, DESKTOPS };
