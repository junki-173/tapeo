// Eigene Leiste des Emoji-Fensters (Seb, 26.11.2026: „kann man nicht bewegen … kleine Oberleiste zum Anklicken und
// Verschieben“): links eine Pinnnadel, rechts Minimieren, Maximieren und Schließen. Das Fenster hat keinen Rahmen der
// Oberfläche, weil in deren Leiste keine Nadel passt; die drei Knöpfe ahmen darum die Fensterknöpfe des Systems nach:
// Reihenfolge aus KDEs Einstellung (kwinrc [org.kde.kdecoration2] ButtonsOnRight, I = minimieren, A = maximieren,
// X = schließen), farbige Punkte bei macOS-artigen Dekorationen (WhiteSur, McMojave …), sonst schlichte Zeichen wie Breeze.
// Angepinnt bleibt das Fenster nach einer Auswahl und beim Wechsel in ein anderes Fenster offen.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ipcMain } = require('electron');

const MAC = /mac|sur|sierra|mojave|monterey|ventura|sonoma|sequoia|apple|cupertino|yosemite|catalina/i;
function deco() {
  const home = process.env.TAPEO_TEST_HOME || os.homedir();
  let t = ''; try { t = fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'kwinrc'), 'utf8'); } catch {}
  const g = {}; let sec = '';
  for (const raw of t.split('\n')) {
    const l = raw.trim(); const m = l.match(/^\[(.+)\]$/); if (m) { sec = m[1]; continue; }
    const i = l.indexOf('='); if (i > 0 && sec === 'org.kde.kdecoration2') g[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const style = MAC.test(`${g.theme || ''} ${g.library || ''}`) ? 'dots' : 'flat';
  const map = { I: 'min', A: 'max', X: 'close' };
  const order = [...new Set(String(g.ButtonsOnRight || 'IAX').split('').map(c => map[c]).filter(Boolean))];
  for (const b of ['min', 'max', 'close']) if (!order.includes(b)) order.push(b);
  return { style, order };
}

// getWin: liefert das aktuelle Fenster (es kann neu angelegt werden); onClose: was „Schließen“ tut.
const uiFile = base => path.join(base, 'emoji-ui.json');
// Immer frisch aus der Datei: der Schalter steht auch in den Einstellungen des Launchers (anderer Prozess möglich).
const getPin = base => { try { return !!JSON.parse(fs.readFileSync(uiFile(base), 'utf8')).pin; } catch { return false; } };
const setPin = (base, on) => { try { fs.writeFileSync(uiFile(base), JSON.stringify({ pin: !!on })); } catch {} };

function wire(getWin, { base, onClose, onPin }) {
  const send = (ch, v) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, v); };
  ipcMain.handle('emoji-deco', () => { const w = getWin(); return { ...deco(), pin: getPin(base), max: !!(w && w.isMaximized()) }; });
  ipcMain.handle('emoji-win', (_e, what) => {
    const w = getWin(); if (!w || w.isDestroyed()) return;
    if (what === 'min') w.minimize();
    else if (what === 'max') { if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
    else if (what === 'close') onClose();
    else if (what === 'pin') { const on = !getPin(base); setPin(base, on); if (onPin) onPin(on); return on; }
  });
  return {
    pinned: () => getPin(base),
    show: on => send('emoji-state', { pin: !!on }),
    attach(w) {
      w.on('maximize', () => send('emoji-state', { max: true }));
      w.on('unmaximize', () => send('emoji-state', { max: false }));
      w.on('focus', () => send('emoji-state', { active: true }));
      w.on('blur', () => send('emoji-state', { active: false }));
      // Minimiert in der Taskleiste zeigen, sonst käme man nur noch über Meta + . heran.
      w.on('minimize', () => w.setSkipTaskbar(false));
      w.on('restore', () => w.setSkipTaskbar(true));
    },
  };
}

module.exports = { wire, deco, getPin, setPin };
