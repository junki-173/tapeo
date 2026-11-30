// Hinweis „Wird im Hintergrund gespeichert“ (Seb, 28.11.2026: Popup mit „Nicht wieder erinnern“; dann: „nur, wenn man eine
// Office-App mit X schließt, ohne dass man vorher speicherte“, nicht schon beim Öffnen von tapeo).
// Kommt nur, wenn ein Office-Fenster per Kreuz zugeht und Office das Schließen aufhält, weil Änderungen noch unterwegs sind
// (main.js guardClose, will-prevent-unload). Erklärt das Schließen ohne Datenverlust (onedrive.js finish/resume/settle).
// Höchstens einmal je Programmstart, bis jemand „Nicht wieder erinnern“ anhakt (Marke <BASE>/close-info-off, gilt für alle
// Apps). Eigenes Fenster ohne Elternfenster: das Office-Fenster ist da schon versteckt und geht gleich ganz zu.
// In Tests aus, außer mit TAPEO_TEST_CLOSEINFO (TAPEO_TEST_CLOSEINFO_AUTO=<ms>: schließt sich selbst).
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain, shell } = require('electron');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const MORE = 'https://tapaint.app/faq#closing';
const mark = base => path.join(base, 'close-info-off');
let shown = false;
const wanted = base => !fs.existsSync(mark(base)) && (!process.env.TAPEO_TEST_HOME || !!process.env.TAPEO_TEST_CLOSEINFO);

// near: Lage des eben geschlossenen Fensters ({ x, y, width, height }), der Hinweis steht mittig darüber. Gibt das Fenster zurück oder null.
const W = 500, H = 372;
function show(base, near) {
  if (shown || !wanted(base)) return null;
  shown = true;
  const at = near && near.width ? { x: Math.round(near.x + (near.width - W) / 2), y: Math.round(near.y + Math.max(0, (near.height - H) / 3)) } : {};
  const win = new BrowserWindow({ width: W, height: H, ...at, useContentSize: true, title: tr('Tapeo – wird gespeichert'), autoHideMenuBar: true,
    show: false, minimizable: false, maximizable: false, backgroundColor: '#f3f3f4',
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'consent', 'preload.js') } });
  win.on('page-title-updated', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  try { require('./systheme').apply(win); } catch {}
  const onMsg = (e, what, never) => {
    if (win.isDestroyed() || e.sender !== win.webContents) return;
    if (never) { try { fs.mkdirSync(base, { recursive: true }); fs.writeFileSync(mark(base), new Date().toISOString() + '\n'); } catch (err) { log('Hinweis Schließen: Marke', err.message); } }
    if (what === 'more') shell.openExternal(MORE);
    log('Hinweis Schließen:', what, never ? '(nicht wieder erinnern)' : '');
    win.close();
  };
  ipcMain.on('closing', onMsg);
  win.on('closed', () => ipcMain.removeListener('closing', onMsg));
  win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.show(); win.focus(); } });
  if (process.env.TAPEO_TEST_CLOSEINFO_AUTO) setTimeout(() => { if (!win.isDestroyed()) win.close(); }, +process.env.TAPEO_TEST_CLOSEINFO_AUTO);
  win.loadFile(path.join(__dirname, 'consent', 'closing.html'));
  log('Hinweis Schließen gezeigt');
  return win;
}
const off = base => fs.existsSync(mark(base));

module.exports = { show, off, mark };
