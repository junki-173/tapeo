// Was läuft gerade und was bremst? Liest /proc und fasst Prozesse zu Programmen zusammen (tasks.js zeigt es an).
// Programme erkennt man an ihrer systemd-Einheit (KDE und GNOME starten jede App in app-<Name>-….scope/.service),
// sonst am Namen des Programms. Fremde und lebenswichtige Prozesse (Oberfläche, Ton, Anmeldung) sind nicht beendbar.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PROC = () => process.env.TAPEO_TEST_PROC || '/proc';
const HZ = 100; // USER_HZ, unter Linux auf allen gängigen Architekturen 100
const CORE = new Set(('systemd (sd-pam) init dbus-daemon dbus-broker dbus-broker-lau kwin_wayland kwin_wayland_wr kwin_x11 plasmashell ksmserver startplasma-way startplasma-x11 '
  + 'kded5 kded6 kglobalaccel5 kglobalacceld kaccess ksecretd kwalletd6 org_kde_powerde polkit-kde-auth xdg-desktop-por xdg-document-po xdg-permission- gnome-shell gnome-session-b gnome-session-c gnome-keyring-d gsd-xsettings gsd-media-keys '
  + 'mutter-x11-fram cinnamon cinnamon-sessio muffin xfce4-session xfwm4 xfdesktop xfce4-panel xfsettingsd mate-session marco mate-panel mate-settings-d '
  + 'sway Hyprland labwc Xorg Xwayland sddm sddm-helper gdm-session-wor gdm-wayland-ses lightdm pipewire pipewire-pulse wireplumber pulseaudio '
  + 'at-spi-bus-laun at-spi2-registr dconf-service gvfsd NetworkManager login sshd').split(' '));

// Laufzeiten, hinter denen ganz verschiedene Programme stecken: nie zusammenfassen, sonst beendet ein Klick alle.
const SHARED = /^(sh|bash|zsh|fish|dash|node|MainThread|python[\d.]*|java|ruby|perl|mono|wine.*|electron|sudo|ssh)$/;

const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
// Feld 2 (Name) steht in Klammern und darf Leerzeichen enthalten, darum ab der letzten Klammer zählen.
function stat(pid) {
  const t = read(path.join(PROC(), String(pid), 'stat')); if (!t) return null;
  const a = t.indexOf('('), b = t.lastIndexOf(')'), f = t.slice(b + 2).split(' ');
  return { pid, comm: t.slice(a + 1, b), state: f[0], ppid: +f[1], cpu: +f[11] + +f[12], start: f[19] };
}
function sample() {
  const out = new Map(); let ids = [];
  try { ids = fs.readdirSync(PROC()).filter(x => /^\d+$/.test(x)); } catch {}
  for (const id of ids) {
    const s = stat(+id); if (!s || s.ppid === 2 || s.pid === 2) continue; // ohne Kernel-Threads
    const st = read(path.join(PROC(), id, 'status')) || '';
    s.uid = +((st.match(/^Uid:\s+(\d+)/m) || [])[1] ?? -1);
    const kb = k => +((st.match(new RegExp('^' + k + ':\\s+(\\d+)', 'm')) || [])[1] || 0);
    s.mem = (kb('RssAnon') + kb('RssShmem') + kb('VmSwap')) * 1024;
    const io = read(path.join(PROC(), id, 'io')); // nur eigene Prozesse lesbar
    s.io = io ? ['read_bytes', 'write_bytes'].reduce((n, k) => n + +((io.match(new RegExp('^' + k + ': (\\d+)', 'm')) || [])[1] || 0), 0) : 0;
    s.cg = ((read(path.join(PROC(), id, 'cgroup')) || '').match(/^0::(.*)$/m) || [])[1] || '';
    out.set(s.pid, s);
  }
  const c = (read(path.join(PROC(), 'stat')) || '').match(/^cpu\s+(.*)$/m);
  const t = c ? c[1].trim().split(/\s+/).map(Number) : [];
  const m = read(path.join(PROC(), 'meminfo')) || '', mk = k => +((m.match(new RegExp('^' + k + ':\\s+(\\d+)', 'm')) || [])[1] || 0) * 1024;
  return { at: Date.now(), procs: out, total: t.slice(0, 8).reduce((a, b) => a + b, 0), idle: (t[3] || 0) + (t[4] || 0), mem: { total: mk('MemTotal'), free: mk('MemAvailable') } };
}

// systemd maskiert Sonderzeichen in Einheiten als \x2d
const unesc = s => s.replace(/\\x([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
// app-org.kde.konsole-1234.scope, app-gnome-firefox-1234.scope, app-firefox@abc.service, app-flatpak-org.x.Y-1234.scope → Kennung der App
function appId(cg) {
  const u = cg.split('/').reverse().find(x => /^app-.*\.(scope|service)$/.test(x)); if (!u) return null;
  let n = u.replace(/\.(scope|service)$/, '').replace(/^app-/, '').replace(/@[^@]*$/, '').replace(/-\d+$/, '');
  n = unesc(n).replace(/^(gnome|KDE|flatpak|cinnamon|xfce|dbus-:[\d.]+)-/, '');
  return { unit: u, id: n };
}
let names = null;
function entries() {
  if (names && Date.now() - names.at < 60000) return names.map;
  const map = new Map(), lang = (process.env.LANG || '').slice(0, 2);
  const dirs = [path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'applications'), ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').map(d => path.join(d, 'applications')),
    '/var/lib/flatpak/exports/share/applications', path.join(os.homedir(), '.local/share/flatpak/exports/share/applications')];
  for (const d of dirs) {
    let fsn = []; try { fsn = fs.readdirSync(d); } catch { continue; }
    for (const f of fsn) {
      if (!f.endsWith('.desktop')) continue;
      const t = read(path.join(d, f)); if (!t) continue;
      const head = t.split(/^\[Desktop Action/m)[0];
      const n = (head.match(new RegExp('^Name\\[' + lang + '\\]=(.*)$', 'm')) || head.match(/^Name=(.*)$/m) || [])[1]; if (!n) continue;
      const id = f.slice(0, -8).toLowerCase(); if (!map.has(id)) map.set(id, n);
      const ex = ((head.match(/^Exec=(.*)$/m) || [])[1] || '').replace(/^"([^"]+)".*/, '$1').split(/\s+/)[0].split('/').pop().toLowerCase();
      if (ex && !['env', 'sh', 'bash', 'flatpak', 'python3', 'tapeo', 'snap'].includes(ex) && !map.has('x:' + ex)) map.set('x:' + ex, n);
    }
  }
  names = { at: Date.now(), map }; return map;
}
const nameOf = (id, comm) => { const m = entries(); return (id && m.get(id.toLowerCase())) || m.get('x:' + String(comm).toLowerCase()) || null; };

// Zwei Messungen → Programme mit Anteil am ganzen Prozessor (0–100), Speicher und Datenträger (Bytes je Sekunde).
function groups(a, b, me = process.getuid(), own = process.pid) {
  const dt = Math.max(1, b.total - a.total), sec = Math.max(0.1, (b.at - a.at) / 1000), g = new Map();
  for (const p of b.procs.values()) {
    const q = a.procs.get(p.pid), same = q && q.start === p.start;
    const cpu = same ? Math.max(0, p.cpu - q.cpu) / dt * 100 : 0, io = same ? Math.max(0, p.io - q.io) / sec : 0;
    const app = p.uid === me ? appId(p.cg) : null, core = CORE.has(p.comm) || p.uid !== me;
    const key = core ? 'c:' + p.comm : app ? 'a:' + app.unit : 'p:' + p.comm + (SHARED.test(p.comm) ? ':' + p.pid : '');
    let x = g.get(key);
    if (!x) g.set(key, x = { key, id: app && app.id, core, cpu: 0, mem: 0, io: 0, pids: [], wait: 0, top: null, mine: p.uid === me });
    x.cpu += cpu; x.mem += p.mem; x.io += io; x.pids.push({ pid: p.pid, start: p.start }); if (p.state === 'D') x.wait++;
    if (!x.top || cpu > x.top.cpu) x.top = { comm: p.comm, cpu };
    if (!b.procs.has(p.ppid) || (b.procs.get(p.ppid).cg !== p.cg)) x.lead = x.lead || p.comm;
  }
  for (const x of g.values()) {
    const comm = x.lead || x.top.comm;
    x.name = nameOf(x.id, comm) || (x.id && !x.core ? x.id.split('.').pop() : comm);
    // In Terminals interessiert, was darin läuft
    x.sub = !x.core && x.top.cpu > 2 && x.top.comm !== comm && !x.name.toLowerCase().includes(x.top.comm.toLowerCase()) ? x.top.comm : null;
    x.can = !x.core && x.mine && !x.pids.some(p => p.pid === own);
    x.shell = x.core && x.mine && comm === 'plasmashell';
  }
  return { cpu: Math.max(0, Math.min(100, (1 - (b.idle - a.idle) / dt) * 100)), mem: { used: b.mem.total - b.mem.free, total: b.mem.total }, list: [...g.values()] };
}
// Wer bremst? Prozessor zählt, dazu Speicher, sobald er knapp wird, und Datenträger.
function rank(r) {
  const tight = r.mem.total ? r.mem.used / r.mem.total : 0;
  const score = x => x.cpu + (tight > 0.85 ? x.mem / r.mem.total * 100 : x.mem / r.mem.total * 10) + Math.min(20, x.io / 5e6);
  const list = r.list.map(x => ({ ...x, score: score(x) })).sort((a, b) => b.score - a.score);
  const top = list[0];
  let why = 'calm';
  if (tight > 0.9) why = 'mem'; else if (top && (top.cpu > 25 || (r.cpu > 70 && top.cpu > 8))) why = 'cpu'; else if (top && top.io > 4e7) why = 'io';
  const who = why === 'mem' ? [...list].sort((a, b) => b.mem - a.mem)[0] : why === 'io' ? [...list].sort((a, b) => b.io - a.io)[0] : top;
  return { ...r, list, why, who: why === 'calm' ? null : who };
}
// Beenden nur, wenn es noch derselbe Prozess ist (gleiche Startzeit) und er uns gehört.
function kill(x, sig) {
  let n = 0;
  for (const p of x.pids) { const s = stat(p.pid); if (!s || s.start !== p.start || p.pid === process.pid) continue; try { process.kill(p.pid, sig); n++; } catch {} }
  return n;
}
const alive = x => x.pids.filter(p => { const s = stat(p.pid); return s && s.start === p.start && s.state !== 'Z'; }).length;

module.exports = { sample, groups, rank, kill, alive, appId, CORE, HZ };
