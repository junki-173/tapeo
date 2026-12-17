// „Was hängt hier?“ (Seb, 18.12.2026): Strg + Umschalt + Esc wie der Task-Manager unter Windows, aber nur die eine Frage:
// welches Programm bremst gerade, und wie werde ich es los. Kein Systemmonitor. Daten: proc.js.
// Das Kürzel ruft tasks.sh: läuft tapeo, zeigt es das Fenster über D-Bus (sofort), sonst startet `tapeo --tasks`.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain } = require('electron');
const hotkey = require('./hotkey');
const host = require('./emojihost');
const desk = require('./desktop');
const proc = require('./proc');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const DEF = { id: 'tasks', name: 'Was hängt hier? (tapeo)', key: { ctrl: true, shift: true, key: 'Escape' }, qt: 0x04000000 | 0x02000000 | 0x01000000, seq: 'Ctrl+Shift+Esc' };
const q = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
function script() {
  const f = path.join(path.dirname(host.scriptPath()), 'tasks.sh');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `#!/bin/sh
# Von tapeo angelegt: „Was hängt hier?“ zeigen (Strg + Umschalt + Esc).
D=${host.NAME}
gdbus call --session --timeout 4 --dest "$D" --object-path /tapeo --method "$D.Tasks" >/dev/null 2>&1 && exit 0
dbus-send --session --print-reply --reply-timeout=4000 --dest="$D" /tapeo "$D.Tasks" >/dev/null 2>&1 && exit 0
exec ${[...require('./integrate').command(), '--tasks'].map(q).join(' ')}
`, { mode: 0o755 });
  fs.chmodSync(f, 0o755);
  return '"' + f + '"';
}

let win = null, timer = null, prev = null, last = null, opt = {};
function tick() {
  const now = proc.sample();
  if (prev) {
    last = proc.rank(proc.groups(prev, now));
    const pick = x => ({ key: x.key, name: x.name, sub: x.sub, cpu: x.cpu, mem: x.mem, io: x.io, can: x.can, core: x.core, shell: x.shell });
    if (win && !win.isDestroyed()) win.webContents.send('tasks', { cpu: last.cpu, mem: last.mem, why: last.why, who: last.who && { name: last.who.name, cpu: last.who.cpu, mem: last.who.mem }, list: last.list.filter(x => x.cpu > 0.3 || x.mem > 60e6 || x.io > 1e5).slice(0, 12).map(pick) });
  }
  prev = now;
}
function show() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
  win = new BrowserWindow({ width: 460, height: 560, useContentSize: true, minWidth: 360, minHeight: 320, title: tr('Was hängt hier?'), icon: opt.icon, autoHideMenuBar: true, alwaysOnTop: true, show: false, backgroundColor: '#f3f3f4',
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'tasks', 'preload.js') } });
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  if (opt.theme) opt.theme(win);
  win.once('ready-to-show', () => { if (win) { win.show(); win.focus(); if (desk.kde()) require('./kwin').activate(win.getTitle()); } });
  // Erste Messung sofort, die zweite nach kurzer Zeit, dann im Zwei-Sekunden-Takt
  win.webContents.once('did-finish-load', () => { prev = null; tick(); setTimeout(tick, 700); timer = setInterval(tick, 2000); });
  win.on('closed', () => { clearInterval(timer); win = null; prev = null; if (opt.onClose) opt.onClose(); });
  win.loadFile(path.join(__dirname, 'tasks', 'tasks.html'));
}
let wired = false;
function init(o = {}) {
  opt = o; if (wired) return; wired = true;
  const mine = e => win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.handle('tasks-kill', async (e, key, hard) => {
    if (!mine(e) || !last) return null;
    const x = last.list.find(y => y.key === key); if (!x) return { ok: true };
    if (x.shell) { const r = await desk.run('systemctl', ['--user', 'restart', 'plasma-plasmashell.service'], 15000); log('Aufgaben: Leiste neu gestartet', r !== null); return { ok: r !== null }; }
    if (!x.can) return { ok: false };
    const n = proc.kill(x, hard ? 'SIGKILL' : 'SIGTERM'); log('Aufgaben:', hard ? 'sofort beendet' : 'beendet', x.name, n);
    for (let i = 0; i < (hard ? 10 : 25); i++) { await new Promise(ok => setTimeout(ok, 200)); if (!proc.alive(x)) return { ok: true }; }
    return { ok: false, stuck: true };
  });
  ipcMain.on('tasks-close', e => { if (mine(e)) win.close(); });
}
const serve = base => { host.hook('Tasks', show); return host.serve(base); };
async function on(base) { const ok = await hotkey.on(DEF, script()); if (!ok) { await hotkey.off(DEF); return false; } await serve(base); return true; }
async function off() { host.hook('Tasks', null); await hotkey.off(DEF); }
async function refresh(base) { await hotkey.refresh(DEF, script()); await serve(base); }
const HOW = {
  ok: N('Strg + Umschalt + Esc öffnet das Fenster sofort, solange tapeo neben der Uhr läuft.'),
  none: N('Deine Oberfläche lässt tapeo hier kein Kürzel setzen. Öffnen geht trotzdem mit dem Knopf.'),
};
const info = () => ({ can: hotkey.can(), how: tr(hotkey.can() ? HOW.ok : HOW.none) });

module.exports = { init, show, on, off, refresh, info, query: () => hotkey.query(DEF), DEF };
