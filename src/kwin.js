// Fenster unter KDE nach vorn holen, auch wenn tapeo gerade nicht im Vordergrund ist.
// Unter Wayland darf ein Programm im Hintergrund sich nicht selbst den Fokus geben (Schutz vor Fokusraub).
// KWin-Skripte laufen in KWin selbst und dürfen das (derselbe Weg wie kdotool). KDE Plasma 5 und 6, X11 und Wayland.
//   activate(caption)  – Fenster mit diesem Titel nach vorn
//   activateId(id)     – Fenster mit dieser KWin-Kennung nach vorn (das Fenster, in dem vorher getippt wurde)
//   track(caption)     – bleibt geladen und meldet jedes Fenster, das den Fokus bekommt (außer dem mit diesem Titel,
//                        Arbeitsfläche und Leisten), per D-Bus an tapeo (app.tapaint.Tapeo Prev). So weiß tapeo, wohin
//                        ein Emoji gehört: nach dem Verstecken des Emoji-Fensters gab KWin den Fokus sonst teils der
//                        Arbeitsfläche, und Strg + V landete dort (Seb, 26.11.2026: „Inhalt der Zwischenablage einfügen“).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { log } = require('./log');

const KW = { dest: 'org.kde.KWin', path: '/Scripting', iface: 'org.kde.kwin.Scripting' };
const HEAD = `var list = function () { return workspace.windowList ? workspace.windowList() : workspace.clientList(); };
var front = function (w) { if (w.minimized) w.minimized = false; if ('activeWindow' in workspace) workspace.activeWindow = w; else workspace.activeClient = w; };
var active = function () { return 'activeWindow' in workspace ? workspace.activeWindow : workspace.activeClient; };
var tell = function (w, cap) { if (w && w.caption !== cap && !w.desktopWindow && !w.dock) callDBus('app.tapaint.Tapeo', '/tapeo', 'app.tapaint.Tapeo', 'Prev', String(w.internalId)); };
`;
let n = 0;
async function run(body, plugin, keep) {
  const { Bus } = require('./dbus');
  const file = path.join(os.tmpdir(), `tapeo-kwin-${process.pid}-${n++}.js`);
  fs.writeFileSync(file, `(function () {\n${HEAD}${body}\n})();\n`);
  const bus = await Bus.connect();
  try {
    if (keep) { try { await bus.call({ ...KW, member: 'unloadScript', sig: 's' }, [plugin], 2000); } catch {} }
    const [id] = await bus.call({ ...KW, member: 'loadScript', sig: 'ss' }, [file, plugin], 2000);
    // KWin 6: /Scripting/Script<id>, KWin 5: /<id>
    for (const p of [`/Scripting/Script${id}`, `/${id}`]) {
      try { await bus.call({ dest: KW.dest, path: p, iface: 'org.kde.kwin.Script', member: 'run' }, [], 2000); break; } catch {}
    }
    if (!keep) { try { await bus.call({ ...KW, member: 'unloadScript', sig: 's' }, [plugin], 2000); } catch {} }
    return true;
  } catch (e) { log('KWin-Skript:', e.message); return false; }
  finally { bus.close(); try { fs.unlinkSync(file); } catch {} }
}
const once = () => 'tapeo-once-' + process.pid + '-' + n;
const activate = caption => run(`var cap = ${JSON.stringify(caption)}; tell(active(), cap);
  list().forEach(function (w) { if (w.caption === cap) front(w); });`, once());
const activateId = id => run(`var id = ${JSON.stringify(String(id))};
  list().forEach(function (w) { if (String(w.internalId) === id) front(w); });`, once());
const TRACK = 'tapeo-track';
const track = caption => run(`var cap = ${JSON.stringify(caption)};
  var sig = workspace.windowActivated || workspace.clientActivated;
  sig.connect(function (w) { tell(w, cap); });
  tell(active(), cap);`, TRACK, true);
async function untrack() {
  const { Bus } = require('./dbus');
  try { const bus = await Bus.connect(); try { await bus.call({ ...KW, member: 'unloadScript', sig: 's' }, [TRACK], 1500); } finally { bus.close(); } } catch {}
}

module.exports = { activate, activateId, track, untrack };
