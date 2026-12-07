// Starter und Symbole im Benutzerordner.
// Die Starter unter ~/.local/share/applications braucht die Taskleiste immer, um einem
// Fenster das richtige Symbol zuzuordnen; ob sie im Startmenü erscheinen, regelt NoDisplay.
// Zusätzlich auf Wunsch Verknüpfungen auf dem Schreibtisch.
const fs = require('node:fs');
const { t: tr } = require('./i18n');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, execFile } = require('node:child_process');
const { app } = require('electron');
const { trust } = require('./desktop');

const ICONS = path.join(__dirname, '..', 'assets', 'icons');
const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
function desktopDir() {
  if (process.env.TAPEO_TEST_DATA) return path.join(process.env.TAPEO_TEST_DATA, 'Desktop');
  try { const d = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8', timeout: 2000 }).trim(); if (d && d !== os.homedir()) return d; } catch {}
  return path.join(os.homedir(), 'Desktop');
}

function command() {
  if (process.env.APPIMAGE) return [process.env.APPIMAGE];
  return app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()];
}
const q = s => '"' + String(s).replace(/(["\\`$])/g, '\\$1') + '"';

function iconFile(id) {
  for (const f of [path.join(ICONS, id + '.png'), path.join(ICONS, 'web.png')]) if (fs.existsSync(f)) return f;
  return null;
}
// tapeo-graint: alter Name der tapaint-Kachel (bis 0.0.7), wird beim nächsten Anlegen weggeräumt.
const OLD = ['tapeo-graint'];
const names = apps => ['tapeo', ...apps.map(a => 'tapeo-' + a.id), ...OLD];

function apply(apps, { menu = true, desktop = [], autostart = false } = {}, pick = iconFile) {
  const onDesk = new Set(Array.isArray(desktop) ? desktop : (desktop ? apps.map(a => a.id) : []));
  const appDir = path.join(data(), 'applications');
  const icoDir = path.join(data(), 'icons', 'hicolor', '256x256', 'apps');
  const desk = desktopDir();
  fs.mkdirSync(appDir, { recursive: true }); fs.mkdirSync(icoDir, { recursive: true });
  const cmd = command().map(q).join(' ');
  const text = (name, extra, icon, wm, cat, hide, mimes = []) => ['[Desktop Entry]', 'Type=Application', `Name=${name}`, `Exec=${cmd}${extra}`,
    `Icon=${icon}`, ...(wm ? [`StartupWMClass=${wm}`] : []), 'Terminal=false', `Categories=${cat};`, ...(mimes.length ? [`MimeType=${mimes.join(';')};`] : []), ...(hide ? ['NoDisplay=true'] : []), ''].join('\n');
  // Symbol unter einem Namen mit Zeitstempel ablegen und mit vollem Pfad eintragen: ändert sich
  // das Symbol, ändert sich der Pfad, und die Arbeitsfläche zeigt es sofort statt aus ihrem Zwischenspeicher.
  const icon = (n, src) => {
    let stamp = 0; try { stamp = Math.round(fs.statSync(src).mtimeMs); } catch {}
    const file = path.join(icoDir, `${n}-${stamp}.png`);
    for (const f of fs.readdirSync(icoDir)) if ((f === n + '.png' || new RegExp('^' + n + '-\\d+\\.png$').test(f)) && f !== path.basename(file)) { try { fs.unlinkSync(path.join(icoDir, f)); } catch {} }
    if (!fs.existsSync(file)) fs.copyFileSync(src, file);
    return file;
  };
  let changed = false;
  const write = (f, t, mode) => { let old = null; try { old = fs.readFileSync(f, 'utf8'); } catch {} if (old === t) return false; fs.writeFileSync(f, t, mode ? { mode } : undefined); if (mode) fs.chmodSync(f, mode); changed = true; return true; };
  // own: { exec, wm, hide } für Apps, die als eigenes Programm installiert sind (tapaint): Starter ruft das Programm
  // direkt auf und erscheint nicht zusätzlich im Startmenü (das Programm legt dort seinen eigenen an).
  const put = (n, name, extra, cat, ico, own, mimes) => {
    // Der Starter von tapeo selbst trägt keine Fensterklasse: Plasma vergleicht StartupWMClass zuerst mit dem Namen des
    // Programms hinter dem Fenster, und der ist bei allen Apps „tapeo“. Mit StartupWMClass=tapeo bekamen darum Word & Co.
    // in der Taskleiste das tapeo-Symbol (Seb, 25./26.11.2026). Das Launcher-Fenster findet seinen Starter über den Dateinamen.
    const t0 = hide => own ? text(name, '', ico, own.wm, cat, hide).replace(/^Exec=.*$/m, 'Exec=' + q(own.exec)) : text(name, extra, ico, n === 'tapeo' ? '' : n, cat, hide, mimes);
    // tapeo selbst: Suite-Name als Untertitel im Startmenü (Seb, 07.12.2026: „Desktop Linux Enhancement Suite“).
    const t = hide => n !== 'tapeo' ? t0(hide) : t0(hide).replace('Terminal=false', 'GenericName=Desktop Linux Enhancement Suite\nComment='
      + tr('Kleine Helfer für den Linux-Desktop, das Bildprogramm tapaint und Microsoft 365 als Apps') + '\nKeywords=desktop;clipboard;emoji;screenshot;paint;office;\nTerminal=false');
    write(path.join(appDir, n + '.desktop'), t(!menu || !!(own && own.hide)));
    const f = path.join(desk, n + '.desktop');
    if (onDesk.has(n.replace(/^tapeo-/, '')) && n !== 'tapeo') { fs.mkdirSync(desk, { recursive: true }); if (write(f, t(false), 0o755) && !process.env.TAPEO_TEST_DATA) trust(f); }
    else { try { fs.unlinkSync(f); } catch {} }
  };
  // Alte Namen (tapeo-graint) wegräumen.
  for (const n of OLD) {
    for (const d of [appDir, desk]) { try { fs.unlinkSync(path.join(d, n + '.desktop')); changed = true; } catch {} }
    try { for (const f of fs.readdirSync(icoDir)) if (new RegExp('^' + n + '(-\\d+)?\\.png$').test(f)) fs.unlinkSync(path.join(icoDir, f)); } catch {}
  }
  const tIco = icon('tapeo', path.join(ICONS, 'tapeo.png'));
  put('tapeo', 'Tapeo', '', 'Utility', tIco);
  // Beim Anmelden im Hintergrund starten (nur das Symbol im Infobereich).
  const auto = path.join(process.env.TAPEO_TEST_DATA ? path.join(process.env.TAPEO_TEST_DATA, 'autostart') : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart'), 'tapeo.desktop');
  if (autostart) { fs.mkdirSync(path.dirname(auto), { recursive: true }); fs.writeFileSync(auto, text('Tapeo', ' --hidden', tIco, 'tapeo', 'Utility', false) + 'X-KDE-autostart-after=panel\nX-GNOME-Autostart-Delay=5\nX-GNOME-Autostart-enabled=true\n'); }
  else { try { fs.unlinkSync(auto); } catch {} }
  for (const a of apps) {
    const src = pick(a.id) || path.join(ICONS, 'web.png');
    // Word, Excel, PowerPoint öffnen auch lokale Dateien (onedrive.js): Dateitypen im Starter, Dateien als %F.
    const mimes = require('./onedrive').mimesFor(a.id);
    put(`tapeo-${a.id}`, a.name, ` --tapeo-app=${a.id} --class=tapeo-${a.id}` + (mimes.length ? ' %F' : ''), a.id === 'tapaint' ? 'Graphics' : 'Office', icon(`tapeo-${a.id}`, src), a.own, mimes);
  }
  // KDE liest Starter über einen eigenen Index; nach Änderungen neu aufbauen lassen (fehlt das Programm, egal).
  if (changed && !process.env.TAPEO_TEST_DATA) {
    try { execFile('update-desktop-database', [appDir], { timeout: 15000 }, () => {}).on('error', () => {}); } catch {}
    for (const k of ['kbuildsycoca6', 'kbuildsycoca5']) { try { execFile(k, [], { timeout: 15000 }, () => {}).on('error', () => {}); } catch {} }
  }
}

// Alles wieder entfernen (für eine spätere Deinstallation).
function remove(apps) {
  const dirs = [path.join(data(), 'applications'), desktopDir()];
  const icoDir = path.join(data(), 'icons', 'hicolor', '256x256', 'apps');
  for (const n of names(apps)) {
    for (const d of dirs) { try { fs.unlinkSync(path.join(d, n + '.desktop')); } catch {} }
    try { for (const f of fs.readdirSync(icoDir)) if (f === n + '.png' || new RegExp('^' + n + '-\\d+\\.png$').test(f)) fs.unlinkSync(path.join(icoDir, f)); } catch {}
  }
}

module.exports = { apply, remove, command, iconFile, desktopDir };
