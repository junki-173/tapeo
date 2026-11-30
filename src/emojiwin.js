// Emoji-Fenster im laufenden tapeo (Seb, 25.11.2026: Plasma-Auswahl zu langsam, zeigt nicht alle aktuellen Emoji,
// jedes Mal die Meldung „Fernsteuerung gestartet“). Das Fenster ist vorbereitet und versteckt; Meta + . zeigt es
// über D-Bus (emojihost.js) sofort, ohne ein Programm zu starten. Daten: Emojibase bis Emoji 17 (tools/emoji-data.mjs).
// Einfügen: Emoji in die Zwischenablage, Fenster weg, Strg + V über die dauerhafte Fernsteuerungs-Sitzung,
// alte Zwischenablage zurück.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain, screen } = require('electron');
const desk = require('./desktop');
const clip = require('./clip');
const inject = require('./inject');
const chrome = require('./emojichrome');
const { log } = require('./log');

const TITLE = 'Tapeo Emoji';
const W = 380, H = 440;
const wait = ms => new Promise(ok => setTimeout(ok, ms));

function create({ base, icon, theme, onPin }) {
  const recentFile = path.join(base, 'emoji-recent.json');
  const readRecent = () => { try { return JSON.parse(fs.readFileSync(recentFile, 'utf8')); } catch { return []; } };
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'emoji', 'data.json'), 'utf8'));
  let win = null, busy = false, readyOk = false, prevWin = null;
  const bar = chrome.wire(() => win, { base, onClose: () => hide(), onPin });
  const make = () => {
    win = new BrowserWindow({ width: W, height: H, minWidth: 300, minHeight: 260, frame: false, resizable: true, alwaysOnTop: true, skipTaskbar: true, show: false,
      title: TITLE, icon, backgroundColor: '#f3f3f4',
      webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'emoji', 'preload.js') } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.on('page-title-updated', e => e.preventDefault());
    // Angepinnt bleibt es beim Wechsel in ein anderes Fenster offen.
    win.on('blur', () => { if (!busy && !bar.pinned()) hide(); });
    bar.attach(win);
    win.on('closed', () => { win = null; readyOk = false; });
    if (theme) theme(win);
    win.loadFile(path.join(__dirname, 'emoji', 'picker.html'));
  };
  const hide = () => { if (win && !win.isDestroyed() && win.isVisible()) win.hide(); };
  ipcMain.handle('emoji-data', () => ({ groups: data.groups, list: data.list, recent: readRecent(), ...require('./i18n').emojiPack() }));
  ipcMain.on('emoji-ready', () => { readyOk = true; });
  ipcMain.handle('emoji-close', () => hide());
  ipcMain.handle('emoji-pick', async (_e, ch) => {
    if (busy || typeof ch !== 'string' || ch.length > 32) return;
    busy = true;
    const t0 = Date.now();
    try {
      const recent = [ch, ...readRecent().filter(x => x !== ch)].slice(0, 24);
      try { fs.writeFileSync(recentFile, JSON.stringify(recent)); } catch {}
      const prev = await clip.read();
      await clip.write(ch);
      // KDE: genau das Fenster nach vorn holen, in dem vorher getippt wurde (kwin.track meldet es), dann einfügen.
      // Angepinnt bleibt das Emoji-Fenster dabei einfach stehen (Seb, 26.11.2026: kein Schließen und Wiederöffnen).
      const pin = bar.pinned(), viaKwin = desk.kde() && prevWin && !process.env.TAPEO_TEST_INJECT;
      if (!pin || !viaKwin) hide();
      if (viaKwin) await require('./kwin').activateId(prevWin);
      await wait(desk.wayland() ? 90 : 60);
      const ok = process.env.TAPEO_TEST_INJECT ? true : await inject.keeper(base).keys([inject.KEY.ctrl, inject.KEY.v]).catch(e => { log('Emoji:', e.message); return false; });
      log('Emoji', ok ? 'eingefügt' : 'nur kopiert', viaKwin ? 'in ' + prevWin : '', (Date.now() - t0) + ' ms');
      if (process.env.TAPEO_TEST_EMOJI_OUT) fs.writeFileSync(process.env.TAPEO_TEST_EMOJI_OUT, JSON.stringify({ ch, how: ok ? 'paste' : 'clipboard', clip: await clip.read() }));
      // Zurücklegen erst, wenn das Programm das Emoji sicher abgeholt hat.
      if (ok && prev) setTimeout(async () => { if (await clip.read() === ch) await clip.write(prev); }, 600);
      // Angepinnt ohne KWin: nach dem Einfügen wieder zeigen, ohne dem Programm den Fokus zu nehmen.
      if (pin && !viaKwin) setTimeout(() => { if (win && !win.isDestroyed()) win.showInactive(); }, 250);
    } finally { busy = false; }
  });
  make();
  return {
    async show() {
      if (!win || win.isDestroyed()) make();
      for (let i = 0; i < 40 && !readyOk; i++) await wait(25);
      if (win.isMinimized()) win.restore();
      else if (win.isVisible() && win.isFocused()) { hide(); return; } // zweites Meta + . schließt
      // Unter X11 am Mauszeiger, unter Wayland setzt die Oberfläche das Fenster selbst.
      if (!desk.wayland()) {
        try {
          const p = screen.getCursorScreenPoint(), a = screen.getDisplayNearestPoint(p).workArea;
          win.setPosition(Math.round(Math.max(a.x, Math.min(p.x - W / 2, a.x + a.width - W))), Math.round(Math.max(a.y, Math.min(p.y + 16, a.y + a.height - H))));
        } catch {}
      }
      win.webContents.send('emoji-show', readRecent());
      win.show(); win.focus();
      // Unter KDE holt ein KWin-Skript das Fenster sicher nach vorn (Wayland verbietet sich selbst nach vorn holen).
      if (desk.kde()) require('./kwin').activate(TITLE).catch(() => {});
      // Die Fernsteuerung schon jetzt öffnen, solange gesucht wird (nur beim ersten Mal nötig).
      if (!process.env.TAPEO_TEST_INJECT) inject.keeper(base).open().catch(e => log('Fernsteuerung:', e.message));
    },
    win: () => win,
    setPrev(id) { prevWin = id; },
    showPin: on => bar.show(on),
  };
}

module.exports = { create, TITLE };
