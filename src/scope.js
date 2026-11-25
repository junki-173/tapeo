// Jede App (Word, Excel …) in ihre eigene systemd-Einheit app-tapeo\x2d<id>-<pid>.scope.
// Plasma ordnet ein Fenster in der Taskleiste über die systemd-Einheit seines Prozesses einem Starter zu und
// zieht das der Fensterkennung (app_id) vor. Lief Word in der Einheit des Launchers (gestartet von einer älteren
// tapeo-Fassung, aus dem Infobereich oder aus einem Terminal), bekam es das tapeo-Symbol (Seb, 25./26.11.2026:
// erst das Word-Logo, dann „vom blauen tapeo überschrieben“). Darum zieht jede App beim Start selbst um, wie es
// auch KDE beim Starten von Programmen macht (StartTransientUnit mit PIDs). Ohne systemd: nichts zu tun.
const fs = require('node:fs');
const { Bus, V } = require('./dbus');

const esc = s => s.replace(/-/g, '\\x2d');
const unitBase = id => 'app-' + esc('tapeo-' + id);

// Alle Nachfahren (GPU-, Netz-, Renderer-Prozesse), damit sie mit umziehen.
function family(root) {
  const kids = new Map();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
      const ppid = +st.slice(st.lastIndexOf(')') + 2).split(' ')[1];
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(+d);
    } catch {}
  }
  const out = [root];
  for (let i = 0; i < out.length; i++) for (const k of kids.get(out[i]) || []) out.push(k);
  return out;
}

async function own(id, opt = {}) {
  if (process.platform !== 'linux') return 'kein Linux';
  const want = unitBase(id);
  let cg = '';
  try { cg = fs.readFileSync(opt.cgroupFile || '/proc/self/cgroup', 'utf8'); } catch { return 'keine cgroup'; }
  // Schon richtig (von tapeo per systemd-run oder von KDE über den Starter tapeo-<id>.desktop gestartet).
  if (cg.includes('/' + want + '-') || cg.includes('/' + want + '@')) return 'schon eigene Einheit';
  if (!cg.includes('/user@')) return 'nicht unter dem systemd des Nutzers';
  const pids = opt.pids || family(process.pid);
  const unit = `${want}-${process.pid}.scope`;
  const bus = await Bus.connect(2000);
  try {
    await bus.call({ dest: 'org.freedesktop.systemd1', path: '/org/freedesktop/systemd1', iface: 'org.freedesktop.systemd1.Manager', member: 'StartTransientUnit', sig: 'ssa(sv)a(sa(sv))' },
      [unit, 'fail', [['PIDs', new V('au', pids)], ['Slice', new V('s', 'app.slice')], ['CollectMode', new V('s', 'inactive-or-failed')], ['Description', new V('s', 'Tapeo ' + id)]], []], 4000);
    return unit;
  } finally { bus.close(); }
}

module.exports = { own, unitBase, family };
