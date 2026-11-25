// Ein Fenster unter KDE nach vorn holen, auch wenn tapeo gerade nicht im Vordergrund ist.
// Unter Wayland darf ein Programm im Hintergrund sich nicht selbst den Fokus geben (Schutz vor Fokusraub).
// KWin-Skripte laufen in KWin selbst und dürfen das: kurzes Skript laden, ausführen, wieder entladen
// (derselbe Weg wie kdotool). Geht unter KDE Plasma 5 und 6, X11 und Wayland.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { log } = require('./log');

const KW = { dest: 'org.kde.KWin', path: '/Scripting', iface: 'org.kde.kwin.Scripting' };
let n = 0;
async function activate(caption) {
  const { Bus } = require('./dbus');
  const file = path.join(os.tmpdir(), `tapeo-kwin-${process.pid}.js`);
  const cap = JSON.stringify(caption);
  fs.writeFileSync(file, `(function () {
  var list = workspace.windowList ? workspace.windowList() : workspace.clientList();
  for (var i = 0; i < list.length; i++) {
    var w = list[i];
    if (w.caption === ${cap}) {
      if (w.minimized) w.minimized = false;
      if ('activeWindow' in workspace) workspace.activeWindow = w; else workspace.activeClient = w;
    }
  }
})();
`);
  const plugin = 'tapeo-activate-' + process.pid + '-' + (n++);
  const bus = await Bus.connect();
  try {
    const [id] = await bus.call({ ...KW, member: 'loadScript', sig: 'ss' }, [file, plugin], 2000);
    // KWin 6: /Scripting/Script<id>, KWin 5: /<id>
    for (const p of [`/Scripting/Script${id}`, `/${id}`]) {
      try { await bus.call({ dest: KW.dest, path: p, iface: 'org.kde.kwin.Script', member: 'run' }, [], 2000); break; } catch {}
    }
    try { await bus.call({ ...KW, member: 'unloadScript', sig: 's' }, [plugin], 2000); } catch {}
    return true;
  } catch (e) { log('KWin-Skript:', e.message); return false; }
  finally { bus.close(); }
}

module.exports = { activate };
