// Ein eigenes Tastenkürzel auf jeder Oberfläche: unter KDE über kglobalaccel (wirkt sofort, wie emojikey.js und snip.js),
// sonst über keybind.js. Gehört das Kürzel unter KDE schon jemandem, wird es beim Ausschalten zurückgegeben.
//   def = { id: 'tasks', name: 'Anzeigename', key: { ctrl, shift, key }, qt: Qt-Tastencode, seq: 'Ctrl+Shift+Esc', icon }
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const keybind = require('./keybind');
const { log } = require('./log');

const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const conf = () => process.env.TAPEO_TEST_HOME || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'tapeo');
const KGA = { dest: 'org.kde.kglobalaccel', path: '/kglobalaccel', iface: 'org.kde.KGlobalAccel' };
const comp = d => `tapeo-${d.id}.desktop`;
const act = (c, name) => [c, '_launch', name, name];
const seqs = keys => keys.map(k => [[k, 0, 0, 0]]);
const flat = r => (r || []).map(x => (Array.isArray(x[0]) ? x[0][0] : x[0])).filter(Boolean);
const stateFile = d => path.join(conf(), `hotkey-${d.id}.json`);
const readState = d => { try { return JSON.parse(fs.readFileSync(stateFile(d), 'utf8')); } catch { return {}; } };
const file = d => path.join(data(), 'kglobalaccel', comp(d));
async function kga(fn) {
  const { Bus } = require('./dbus');
  const bus = await Bus.connect();
  try { return await fn((member, sig, body) => bus.call({ ...KGA, member, sig }, body)); } finally { bus.close(); }
}
async function kdeOn(d, cmd) {
  fs.mkdirSync(path.dirname(file(d)), { recursive: true });
  fs.writeFileSync(file(d), `[Desktop Entry]\nType=Application\nName=${d.name}\nExec=${cmd}\nIcon=${d.icon || 'tapeo'}\nX-KDE-GlobalAccel-CommandShortcut=true\nX-KDE-Shortcuts=${d.seq}\nStartupNotify=false\n`);
  return kga(async call => {
    let owner = null;
    try { const [a] = await call('actionList', '(ai)', [[d.qt, 0, 0, 0]]); if (a && a.length >= 4 && a[0]) owner = a; } catch {}
    if (owner && owner[0] !== comp(d)) {
      let was = []; try { [was] = await call('shortcutKeys', 'as', [owner]); } catch {}
      was = flat(was);
      if (was.includes(d.qt)) {
        if (!readState(d).owner) { fs.mkdirSync(conf(), { recursive: true }); fs.writeFileSync(stateFile(d), JSON.stringify({ owner, keys: was })); }
        await call('setForeignShortcutKeys', 'asa(ai)', [owner, seqs(was.filter(k => k !== d.qt))]);
      }
    }
    await call('doRegister', 'as', [[comp(d), '', d.name, '']]);
    try { await call('unregister', 'ss', [comp(d), '']); } catch {}
    await call('setForeignShortcutKeys', 'asa(ai)', [act(comp(d), d.name), seqs([d.qt])]);
    return flat((await call('shortcutKeys', 'as', [act(comp(d), d.name)]))[0]).includes(d.qt);
  });
}
async function kdeOff(d) {
  try { fs.unlinkSync(file(d)); } catch {}
  const st = readState(d);
  await kga(async call => {
    try { await call('setForeignShortcutKeys', 'asa(ai)', [act(comp(d), d.name), []]); } catch {}
    try { await call('unregister', 'ss', [comp(d), '_launch']); } catch {}
    if (st.owner) await call('setForeignShortcutKeys', 'asa(ai)', [st.owner, seqs(st.keys)]);
  });
  try { fs.unlinkSync(stateFile(d)); } catch {}
}
const can = () => desk.kde() || !!keybind.backend();
async function on(d, cmd) {
  try { const ok = desk.kde() ? await kdeOn(d, cmd) : await keybind.bind(d.id, d.name, d.key, cmd); log('Kürzel', d.seq + ':', ok ? 'an' : 'nicht übernommen'); return !!ok; }
  catch (e) { log('Kürzel', d.seq + ':', e.message); return false; }
}
async function off(d) { try { if (desk.kde()) await kdeOff(d); else await keybind.unbind(d.id, d.key); } catch (e) { log('Kürzel aus', d.seq + ':', e.message); } }
async function query(d) {
  if (!desk.kde()) return keybind.query(d.id, d.key);
  try {
    const keys = await kga(async call => flat((await call('shortcutKeys', 'as', [act(comp(d), d.name)]))[0]));
    let cmd = null; try { cmd = (fs.readFileSync(file(d), 'utf8').match(/^Exec=(.*)$/m) || [])[1] || null; } catch {}
    return { backend: 'kde', bound: keys.includes(d.qt) && !!cmd, cmd };
  } catch (e) { return { backend: 'kde', bound: false, error: e.message }; }
}
// Beim Start: Pfad des AppImage kann sich ändern, Sway und Hyprland vergessen Kürzel beim Abmelden.
async function refresh(d, cmd) {
  if (!desk.kde()) return keybind.refresh(d.id, d.name, d.key, cmd);
  const q = await query(d); return q.bound && q.cmd === cmd ? true : on(d, cmd);
}

module.exports = { on, off, query, refresh, can };
