// Hinweis „Office-Fenster schließen“ (Seb, 28.11.2026: „wenn tapeo oder eine Office-App das nächste Mal gestartet wird,
// ein Popup, das das erklärt … mit Checkmark ‚Nicht wieder erinnern‘ im selben Fenster lässt es sich ausschalten“).
// Erklärt das Schließen ohne Datenverlust (main.js guardClose, onedrive.js finish/resume/settle). Einmal je Programmstart,
// bis jemand „Nicht wieder erinnern“ anhakt (Marke <BASE>/close-info-off, gilt für Launcher und alle Apps).
// In Tests aus, außer mit TAPEO_TEST_CLOSEINFO.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain, shell } = require('electron');
const { log } = require('./log');

const MORE = 'https://tapaint.app/tapeo/faq#closing';
const mark = base => path.join(base, 'close-info-off');
let shown = false;
const wanted = base => !fs.existsSync(mark(base)) && (!process.env.TAPEO_TEST_HOME || !!process.env.TAPEO_TEST_CLOSEINFO);

// parent: Fenster, über dem der Hinweis stehen soll (Launcher oder Dokument). Gibt das Fenster zurück oder null.
function show(base, parent) {
  if (shown || !wanted(base)) return null;
  if (!parent || parent.isDestroyed()) return null;
  shown = true;
  const win = new BrowserWindow({ width: 500, height: 360, useContentSize: true, parent, title: 'Tapeo – Office-Fenster schließen', autoHideMenuBar: true,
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
  // Geht das Fenster darunter zu, geht der Hinweis mit.
  const bye = () => { if (!win.isDestroyed()) win.destroy(); };
  parent.once('closed', bye); parent.once('hide', bye);
  win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.show(); win.focus(); } });
  win.loadFile(path.join(__dirname, 'consent', 'closing.html'));
  log('Hinweis Schließen gezeigt');
  return win;
}
const off = base => fs.existsSync(mark(base));

module.exports = { show, off, mark };
