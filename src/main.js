// Tapeo: ein Programm, zwei Betriebsarten.
//   tapeo                      → Launcher (Kacheln, Konto, Einrichtung)
//   tapeo --tapeo-app=<id>     → Fenster einer App als eigener Prozess
// Eigener Prozess je App, weil Taskleisten (vor allem unter Wayland) das Symbol
// an der Kennung des Prozesses festmachen. Den gemeinsamen Login regelt cookies.js.
const { app, BrowserWindow, Menu, Tray, ipcMain, shell, session, Notification, nativeImage, dialog, webContents } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const catalog = require('./apps');
const { Shared } = require('./cookies');
const integrate = require('./integrate');
const { init: logInit, log } = require('./log');
const desk = require('./desktop');
const comfort = require('./comfort');
const account = require('./account');
const emojikey = require('./emojikey');
const snip = require('./snip');
const numlock = require('./numlock');
const oneout = require('./oneout');
const tasks = require('./tasks');
const wake = require('./wake');
const evening = require('./evening');
const winfile = require('./winfile');
const trash = require('./trash');
const ocr = require('./ocr');
const phone = require('./phone');
const drive = require('./drive');
const updater = require('./updater');
const deskdir = require('./deskdir');
const systheme = require('./systheme');
const sound = require('./sound');
const closeinfo = require('./closeinfo');
const i18n = require('./i18n');
const tr = i18n.t;

const arg = n => { const a = process.argv.find(x => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
const APP_ID = arg('tapeo-app');
// tapeo --emoji: Emoji-Fenster (Tastenkürzel Meta + .), eigener kurzer Prozess.
const EMOJI = !APP_ID && process.argv.includes('--emoji');
// tapeo --diag: zeigt als JSON, was tapeo auf dieser Oberfläche erkennt und welche Helfer hier gehen; ändert nichts.
const DIAG = !APP_ID && !EMOJI && process.argv.includes('--diag');
// tapeo --selftest[=clip,emoji,…]: schaltet die Helfer an und aus und prüft die Wirkung (selftest.js). Exit 0 = alles gut.
const SELFTEST = !APP_ID && !EMOJI && process.argv.find(a => a === '--selftest' || a.startsWith('--selftest='));
const BASE = process.env.TAPEO_TEST_HOME || path.join(app.getPath('appData'), 'tapeo');
const APPS = catalog.load(path.join(BASE, 'apps.json'));
const ME = APP_ID ? APPS.find(a => a.id === APP_ID) : null;

if (APP_ID && !ME) { console.error(`Tapeo: unbekannte App "${APP_ID}"`); app.exit(2); }
// tapaint als Programm installiert (Bereich „Programme und Updates“): alte Starter und das Menü im Infobereich
// rufen weiter tapeo --tapeo-app=tapaint auf, das reicht an das Programm weiter.
const LOCAL_TAPAINT = ME && ME.id === 'tapaint' ? updater.localTapaint(BASE) : null;

// Profil und Kennung müssen vor "ready" stehen.
const PROFILE = ME ? path.join(BASE, 'apps', ME.id) : path.join(BASE, EMOJI ? 'emoji' : 'launcher');
app.setPath('userData', PROFILE);
const KENNUNG = ME ? `tapeo-${ME.id}` : 'tapeo';
if (app.setDesktopName) app.setDesktopName(KENNUNG + '.desktop');

const ICONS = path.join(__dirname, '..', 'assets', 'icons');
const cfgFile = path.join(BASE, 'config.json');
let cfg = { menu: true, desktop: [], original: false, tray: true, autostart: false, welcomed: false, clip: false, emoji: false, autoUpdate: true, sound: false, numlock: false, tasks: false, wake: false, evening: false, winfile: false };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch {}
snip.setPref(cfg.snipTool);
// Sprache: Einstellung im Launcher, sonst die des Systems (i18n.js).
i18n.setLang(cfg.lang || '');
// Frühere Fassung: ein Schalter für alle.
if (!Array.isArray(cfg.desktop)) cfg.desktop = cfg.desktop ? APPS.map(a => a.id) : [];
// Bis 0.0.7 hieß die tapaint-Kachel graint.
cfg.desktop = cfg.desktop.map(id => id === 'graint' ? 'tapaint' : id);
// Mitgeliefert sind die Tapir-Symbole; mit dem Schalter "Original-Symbole" gilt, sobald vorhanden,
// das von der Webseite selbst geholte Symbol (siteicon.js).
const ownIcon = id => path.join(BASE, 'icons', id + '.png');
// Mit Original-Symbolen erscheint nie ein Tapir als App-Symbol: bis das Original da ist, ein neutraler Platzhalter.
const iconOf = id => {
  if (id === 'tapeo') return path.join(ICONS, 'tapeo.png');
  if (cfg.original) {
    if (fs.existsSync(ownIcon(id))) return ownIcon(id);
    // Grau nur, solange noch gesucht wird; gab es nirgends ein Original (Marke <id>.none), lieber Tapsi als dauerhaft grau.
    if (!fs.existsSync(path.join(BASE, 'icons', id + '.none'))) return path.join(ICONS, 'blank.png');
  }
  return integrate.iconFile(id) || path.join(ICONS, 'web.png');
};
const LOGIN_HOSTS = /(^|\.)(login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|account\.live\.com|msauth\.net|msftauth\.net)$/;

// Downloads ("Kopie herunterladen", "Speichern unter"): tapeo fragt, wohin (Seb, 25.11.2026: alles landete
// ungefragt im Download-Ordner). Vorgeschlagen wird der Ordner der lokalen Datei, die im Fenster offen ist,
// sonst der Ordner, in den zuletzt gespeichert wurde, sonst Downloads.
// Office lädt über ein eigenes kurzes Fenster herunter, das sich gleich wieder schließt; hing der Speichern-Dialog
// an diesem Fenster, verschwand er mit ihm und der Download war weg (Seb, 26.11.2026: kein Dialog, keine Datei).
// Darum fragt tapeo selbst, über dem Dokument-Fenster, und schließt das Hilfsfenster danach.
const lastDirFile = () => path.join(BASE, 'save-dir');
const winOf = wc => { try { const w = wc && BrowserWindow.fromWebContents(wc); return w && !w.isDestroyed() ? w : null; } catch { return null; } };
// Das Fenster, aus dem der Download kam: bei einem Hilfsfenster das, das es geöffnet hat.
function homeOf(wc) {
  try { const op = wc.opener; const owc = op && webContents.fromFrame(op); const w = winOf(owc); if (w) return w; } catch {}
  const own = winOf(wc);
  if (own && own.tapeoOpener && !own.tapeoOpener.isDestroyed()) return own.tapeoOpener;
  return own || BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows().find(w => w.isVisible()) || null;
}
const saveDirFor = w => {
  try { const f = w && w.tapeoFile; if (f && fs.existsSync(path.dirname(f))) return path.dirname(f); } catch {}
  try { const d = fs.readFileSync(lastDirFile(), 'utf8').trim(); if (d && fs.existsSync(d)) return d; } catch {}
  return app.getPath('downloads');
};
function freePath(dir, name) {
  const ext = path.extname(name), stem = path.basename(name, ext);
  let f = path.join(dir, name);
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${stem} (${i})${ext}`);
  return f;
}
function moveFile(from, to) {
  try { fs.renameSync(from, to); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.copyFileSync(from, to); fs.unlinkSync(from); }
}
// Der Download läuft sofort in eine Zwischendatei, die Frage „wohin?“ läuft daneben; am Ende wird verschoben.
// So hängt nichts mehr an Fenstern, die Office gleich wieder schließt, und nichts wartet in der Download-Routine auf
// einen Dialog (Seb, 26.11.2026: mit dem blockierenden Dialog kam weiter kein Dialog und keine Datei).
function downloads() {
  const tmpDir = path.join(BASE, 'downloads-tmp');
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  session.defaultSession.on('will-download', (_e, item, wc) => {
    const name = path.basename(item.getFilename() || 'download');
    const src = winOf(wc), home = homeOf(wc);
    let from = ''; try { from = new URL(item.getURL()).hostname; } catch {}
    // Selbst nachgeladen, aber es war doch eine Seite und kein Download: still verwerfen.
    const urls = item.getURLChain ? item.getURLChain() : [item.getURL()];
    if (urls.some(u => refetch.has(u)) && /text\/html/.test(item.getMimeType() || '')) { log('Nachgeladen war eine Seite, verworfen'); item.cancel(); return; }
    log('Download beginnt', name, from, src && src !== home ? '(Hilfsfenster)' : '');
    if (src && src.tapeoDl) src.tapeoDl(1);
    const tmp = path.join(tmpDir, Date.now() + '-' + Math.floor(Math.random() * 1e6) + '-' + name);
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch {}
    item.setSavePath(tmp);
    const done = new Promise(ok => item.once('done', (_e2, state) => ok(state)));
    const t0 = Date.now();
    let ask;
    if (process.env.TAPEO_TEST_SAVE) ask = Promise.resolve(process.env.TAPEO_TEST_SAVE === 'cancel' ? null : path.join(process.env.TAPEO_TEST_SAVE, name));
    else {
      const parent = home && !home.isDestroyed() && home.isVisible() ? home : undefined;
      const opts = { title: tr('Speichern unter'), defaultPath: path.join(saveDirFor(home), name), buttonLabel: tr('Speichern'), properties: ['createDirectory', 'showOverwriteConfirmation'] };
      ask = (parent ? dialog.showSaveDialog(parent, opts) : dialog.showSaveDialog(opts))
        .then(r => (r.canceled || !r.filePath ? null : r.filePath), e => { log('Speichern-Dialog:', e.message); return undefined; });
    }
    Promise.all([done, ask]).then(([state, target]) => {
      // Hilfsfenster, das nur für den Download aufging: zu.
      if (src && src.tapeoDl) src.tapeoDl(-1);
      if (src && src !== home && !src.isDestroyed() && !src.isVisible()) { src.tapeoForce = true; src.destroy(); }
      const drop = () => { try { fs.unlinkSync(tmp); } catch {} };
      if (state !== 'completed') { log('Download', state, name); return drop(); }
      let fallback = false;
      // Kein Ziel, obwohl niemand so schnell abbrechen kann: der Dialog kam gar nicht. Dann nicht verlieren,
      // sondern in den vorgeschlagenen Ordner legen und Bescheid sagen.
      if (!target && (target === undefined || Date.now() - t0 < 700) && !process.env.TAPEO_TEST_SAVE) { target = freePath(saveDirFor(home), name); fallback = true; log('Speichern-Dialog kam nicht, lege ab unter', target); }
      if (!target) { log('Download verworfen (abgebrochen)', name); return drop(); }
      try { moveFile(tmp, target); } catch (e) { log('Download ablegen:', e.message); drop(); return; }
      log('Download gespeichert', target);
      try { fs.writeFileSync(lastDirFile(), path.dirname(target)); } catch {}
      if (!Notification.isSupported()) return;
      const n = new Notification({ title: fallback ? tr('Gespeichert (ohne Nachfrage)') : tr('Gespeichert'), body: target.replace(require('node:os').homedir(), '~'), icon: iconOf(ME ? ME.id : 'tapeo'), silent: !fallback });
      n.on('click', () => shell.showItemInFolder(target));
      n.show();
    });
  });
}
logInit(BASE, ME ? ME.id : (EMOJI ? 'emoji' : 'launcher'));
log('Start', process.argv.slice(1).join(' '));
const cleanUA = ua => ua.replace(/\s(Electron|tapeo|Tapeo)\/\S+/g, '');

let shared = null;
// Private Microsoft-Konten haben für manche Apps eine eigene Adresse (urlMsa).
// Privates Microsoft-Konto? Erkannt an den Anmelde-Cookies oder, sicher, an Microsofts eigener Meldung
// "AADSTS500200" (Arbeitskonto-Seite lehnt das private Konto ab); dann merkt tapeo es sich in einer Marke.
const msaMark = () => path.join(BASE, 'consumer');
const isMsa = () => !!(shared && shared.consumer) || fs.existsSync(msaMark());
const urlOf = a => (a.urlMsa && isMsa()) ? a.urlMsa : a.url;
const epochFile = path.join(PROFILE, 'tapeo-epoch');

function startApp(id, extra = []) {
  const local = id === 'tapaint' && updater.localTapaint(BASE);
  if (local) {
    // Auf jeder Distribution startbar: ohne FUSE 2 (Ubuntu ab 22.04 …) entpackt sich das AppImage selbst; wo AppArmor
    // unprivilegierte Namensräume sperrt (Ubuntu ab 24.04), startet ein Electron-AppImage nur ohne Chromium-Sandbox.
    const env = updater.cleanEnv();
    if (!fuseOk()) env.APPIMAGE_EXTRACT_AND_RUN = '1';
    const c = spawn(local, usernsBlocked() ? ['--no-sandbox'] : [], { detached: true, stdio: 'ignore', env });
    c.on('error', e => log('Start von tapaint fehlgeschlagen:', e.message));
    log('starte tapaint (Programm)', local); c.unref(); return;
  }
  const [exe, ...pre] = integrate.command();
  const pass = process.argv.filter(a => a === '--no-sandbox' || a.startsWith('--ozone-platform'));
  // In einer eigenen systemd-Einheit app-tapeo\x2d<id>-….scope starten (XDG-Namensschema). Plasma und GNOME ordnen
  // Fenster über diese Einheit ihrem Starter zu; ohne sie lief Word in der Einheit des Launchers und bekam in der
  // Taskleiste das tapeo-Symbol (Seb, 25.11.2026: erst Word-Logo, dann vom blauen tapeo überschrieben).
  const args = [...pre, `--tapeo-app=${id}`, `--class=tapeo-${id}`, ...pass, ...extra];
  const unit = `app-${('tapeo-' + id).replace(/-/g, '\\x2d')}-${process.pid}${Date.now() % 100000}.scope`;
  const viaSystemd = desk.has('systemd-run') && !process.env.TAPEO_TEST_HOME;
  const child = spawn(viaSystemd ? 'systemd-run' : exe, viaSystemd ? ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, '--', exe, ...args] : args, {
    detached: true, stdio: process.env.TAPEO_DEBUG ? 'inherit' : 'ignore', env: { ...process.env, CHROME_DESKTOP: `tapeo-${id}.desktop` },
  });
  child.on('error', e => log('Start von', id, 'fehlgeschlagen:', e.message));
  // Klappt systemd-run nicht (keine Nutzer-Sitzung von systemd), direkt starten.
  const t0 = Date.now();
  if (viaSystemd) child.on('exit', code => { if (code && Date.now() - t0 < 5000) { log('systemd-run', code, '→ direkter Start'); spawn(exe, args, { detached: true, stdio: 'ignore', env: { ...process.env, CHROME_DESKTOP: `tapeo-${id}.desktop` } }).unref(); } });
  log('starte', id, viaSystemd ? unit : '', exe, pre.join(' '));
  child.unref();
}

// Adresse fürs Protokoll: nur Host und Pfad (keine Tokens aus der Abfrage).
const short = u => { try { const x = new URL(u); return x.protocol === 'blob:' || x.protocol === 'data:' ? x.protocol : x.host + x.pathname.slice(0, 80); } catch { return String(u).slice(0, 40); } };
// Fenster, die eine Seite selbst öffnet (Herunterladen, Teilen, Hilfe …). Seb, 26.11.2026: „Kopie herunterladen“
// tat nichts, im Protokoll kam nie ein Download an. Office öffnet dafür ein Fenster und schließt es per Skript
// gleich wieder; ging das Schließen schneller als die Antwort des Servers, wurde der Download nie gestartet.
// Jetzt: unsichtbar öffnen, Schließen durch die Seite abfangen, solange dort noch etwas lädt oder ein Download
// läuft (höchstens 60 s), zeigen erst, wenn eine echte Seite fertig geladen ist. Alles mit Protokoll.
const refetch = new Set();
function guardOpen(wc, win, inside, icon, title) {
  wc.setWindowOpenHandler(({ url: u, disposition }) => {
    if (inside(u) || u === 'about:blank' || !u) { log('Fenster öffnet:', short(u) || 'leer', disposition || ''); return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon, title, show: false } }; }
    log('Fenster öffnet außen:', short(u));
    if (/^https?:/.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  wc.on('did-create-window', w => {
    w.tapeoOpener = win.tapeoOpener || win;
    const c = w.webContents;
    c.setUserAgent(cleanUA(c.getUserAgent()));
    const t0 = Date.now();
    let loading = false, dl = 0, last = '', shown = false, gotDl = false;
    w.tapeoDl = d => { dl += d; gotDl = true; };
    c.on('did-navigate', (_e, u) => { if (u && u !== 'about:blank') shown = true; });
    c.on('did-start-navigation', (_e, u, inPage, main) => { if (main && !inPage) { loading = true; last = u; log('Hilfsfenster lädt:', short(u)); } });
    c.on('will-redirect', (_e, u) => { last = u; log('Hilfsfenster weiter nach:', short(u)); });
    // Schließt die Seite das Fenster per Skript, lässt sich das nicht aufhalten (Electron schließt dann sofort).
    // Lud es da noch und kam kein Download: dieselbe Adresse selbst laden, als Download über das Dokument-Fenster.
    w.on('closed', () => {
      if (w.tapeoForce || shown || gotDl || !last || !/^https?:/.test(last) || Date.now() - t0 > 60000) return;
      const home = w.tapeoOpener;
      if (!home || home.isDestroyed()) return;
      log('Hilfsfenster zu, bevor der Download kam: lade selbst', short(last));
      refetch.add(last);
      setTimeout(() => refetch.delete(last), 120000);
      try { home.webContents.downloadURL(last); } catch (e) { log('Selbst laden:', e.message); }
    });
    c.on('did-fail-load', (_e, code, desc, u, main) => { if (main) { loading = false; if (code !== -3) log('Hilfsfenster lädt nicht:', code, desc, short(u)); } });
    c.on('did-stop-loading', () => { loading = false; });
    c.on('did-finish-load', () => {
      const u = c.getURL();
      if (!w.isDestroyed() && !w.isVisible() && u && u !== 'about:blank' && !w.tapeoClosing) w.show();
    });
    w.on('close', e => {
      if (w.tapeoForce) return;
      if ((loading || dl > 0) && Date.now() - t0 < 60000) {
        e.preventDefault(); w.tapeoClosing = true; w.hide();
        log('Hilfsfenster: Schließen aufgeschoben', loading ? '(lädt noch)' : '(Download läuft)');
        const tryClose = () => { if (w.isDestroyed()) return; if ((loading || dl > 0) && Date.now() - t0 < 60000) return setTimeout(tryClose, 500); w.tapeoForce = true; w.destroy(); };
        setTimeout(tryClose, 500);
      }
    });
    // Nie unsichtbar liegen bleiben: nach 60 s zeigen, wenn eine Seite drin ist, sonst schließen.
    setTimeout(() => {
      if (w.isDestroyed() || w.isVisible() || dl > 0) return;
      const u = c.getURL();
      w.tapeoForce = true;
      if (!u || u === 'about:blank' || w.tapeoClosing) w.destroy(); else w.show();
    }, 60000);
    guardOpen(c, w, inside, icon, title);
  });
}

// Schließen ohne Datenverlust (Seb, 27.11.2026: „bei unvermitteltem Fenster schließen sollen alle Dateien gespeichert
// werden“). Office hält das Schließen per beforeunload auf, solange es noch Änderungen zu senden hat; Electron bricht
// das Schließen dann still ab (das Kreuz tat nichts) oder, hart geschlossen, gehen die letzten Änderungen verloren.
// Jetzt: Fenster sofort verstecken (fühlt sich zu an), Seite im Hintergrund weiterarbeiten lassen und erst schließen,
// wenn sie nichts mehr aufhält; spätestens nach CLOSE_MAX trotzdem.
const CLOSE_GRACE = +(process.env.TAPEO_TEST_CLOSE_GRACE || 1200);
const CLOSE_MAX = +(process.env.TAPEO_TEST_CLOSE_MAX || 90000);
function guardClose(win, what) {
  let state = 0, t0 = 0, timer = null, told = false, at = null; // 0 offen, 1 versteckt und wartet, 2 Schließen läuft
  const wc = win.webContents;
  const attempt = () => { timer = null; if (win.isDestroyed()) return; state = 2; win.close(); };
  win.on('close', e => {
    if (win.tapeoForce || state === 2) return;
    e.preventDefault();
    if (state === 1) return;
    state = 1; t0 = Date.now();
    try { at = win.getBounds(); } catch {}
    try { wc.setBackgroundThrottling(false); } catch {}
    win.hide();
    log('Fenster zu:', what(), '– speichert im Hintergrund fertig');
    timer = setTimeout(attempt, CLOSE_GRACE);
  });
  wc.on('will-prevent-unload', e => {
    if (state !== 2) return;
    if (Date.now() - t0 > CLOSE_MAX) { log('Seite hält das Schließen seit', Math.round(CLOSE_MAX / 1000), 's auf, schließe trotzdem:', what()); e.preventDefault(); return; }
    state = 1;
    // Office hält auf = Änderungen waren noch nicht gespeichert: einmal erklären, dass das so in Ordnung ist (closeinfo.js).
    if (!told) { told = true; log('Seite speichert noch, warte:', what()); if (!shuttingDown) closeinfo.show(BASE, at); }
    timer = setTimeout(attempt, 1000);
  });
  win.on('closed', () => { if (state && t0) log('Fenster geschlossen nach', ((Date.now() - t0) / 1000).toFixed(1), 's:', what()); });
  // Dieselbe Datei wieder geöffnet, während das Fenster noch versteckt wartet: einfach wieder zeigen.
  win.tapeoReopen = () => { if (win.isDestroyed() || state === 0) return false; clearTimeout(timer); timer = null; state = 0; told = false; win.show(); win.focus(); log('Fenster wieder geöffnet:', what()); return true; };
  win.tapeoClosingNow = () => state !== 0;
}

// Fenster für Webseiten (App-Fenster und Anmeldefenster des Launchers).
function webWindow(url, title, icon, inside, msaUrl) {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 640, minHeight: 420, title, icon, backgroundColor: '#f6f3ec', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true },
  });
  const wc = win.webContents;
  wc.setUserAgent(cleanUA(wc.getUserAgent()));
  wc.on('did-fail-load', (_e, code, desc, u, main) => { if (main) log('Seite lädt nicht:', code, desc, u); });
  wc.on('render-process-gone', (_e, d) => log('Seitenprozess beendet:', d.reason));
  // Der Fenstertitel bleibt der App-Name mit dem Dokumenttitel dahinter.
  win.on('page-title-updated', (e, t) => { e.preventDefault(); win.setTitle(t && t !== title ? `${t} – ${title}` : title); });
  // Nur in den Microsoft-Apps (tapaint fragt selbst nach, bevor ungespeicherte Bilder verloren gehen; der Launcher braucht es nicht).
  if (ME && ME.sync) guardClose(win, () => win.tapeoFile ? path.basename(win.tapeoFile) : (win.getTitle() || title));
  // Nur für Tests: eine echte Nutzergeste, damit Chromium beforeunload ernst nimmt (wie nach dem Tippen in Office).
  if (process.env.TAPEO_TEST_HOOKS) wc.on('did-finish-load', () => { if (!/^data:/.test(wc.getURL())) wc.executeJavaScript('document.title', true).catch(() => {}); });
  // Fenster, die die Seite selbst öffnet, erst zeigen, wenn etwas darin steht: Office öffnet zum Herunterladen ein
  // Fenster, das nie etwas zeigt (Seb, 26.11.2026: „kurz ein leeres OneDrive-Fenster“).
  guardOpen(wc, win, inside, icon, title);
  wc.on('will-navigate', (e, u) => { if (!inside(u)) { e.preventDefault(); log('Seite will nach außen:', short(u)); if (/^https?:/.test(u)) shell.openExternal(u); } });
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F5' || (i.control && i.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    else if (i.alt && i.key === 'ArrowLeft') { wc.navigationHistory.goBack(); e.preventDefault(); }
    else if (i.alt && i.key === 'ArrowRight') { wc.navigationHistory.goForward(); e.preventDefault(); }
  });
  // Lehnt die Arbeitskonto-Anmeldung ein privates Konto ab, einmal auf die Adresse für private Konten wechseln.
  let swapped = false;
  wc.on('did-finish-load', async () => {
    if (swapped || !msaUrl) return;
    let host = ''; try { host = new URL(wc.getURL()).hostname; } catch {}
    if (!/(^|\.)login\.(microsoftonline|microsoft)\.com$/.test(host)) return;
    let hit = false; try { hit = await wc.executeJavaScript("!!document.body && document.body.innerText.includes('AADSTS500200')", true); } catch {}
    if (!hit || win.isDestroyed()) return;
    swapped = true;
    try { fs.writeFileSync(msaMark(), ''); } catch {}
    log('Privates Konto erkannt, wechsle zu', msaUrl);
    wc.loadURL(msaUrl);
  });
  if (url) win.loadURL(url);
  return win;
}

async function setupShared(onChange) {
  shared = new Shared(BASE, catalog.syncDomains(), catalog.inDomains);
  const ses = session.defaultSession;
  await shared.pull(ses, epochFile);
  shared.track(ses);
  shared.watch(ses, epochFile, onChange);
  // Vor dem Beenden die letzten Änderungen sichern, aber höchstens 2 s darauf warten.
  let saved = false;
  app.on('before-quit', e => {
    if (saved) return;
    e.preventDefault(); saved = true;
    Promise.race([shared.flush(), new Promise(ok => setTimeout(ok, 2000))]).finally(() => app.quit());
  });
}

// ---------- App-Betrieb ----------
// Abmelden/Herunterfahren schickt SIGTERM: Fenster wie mit dem Kreuz schließen (Office darf fertig speichern),
// Dateien nur noch kurz nachholen (odQuick), den Rest holt der nächste Start (onedrive.js, Merkliste).
// Meist fängt Electron das Signal selbst ab und ruft app.quit(): dann kommt es über before-quit hier an.
let shuttingDown = false;
function shutdownMode(why) {
  if (shuttingDown) return; shuttingDown = true;
  // Nur, wenn noch etwas offen ist; das normale Ende nach dem letzten Fenster kommt auch über before-quit.
  if (!BrowserWindow.getAllWindows().length && !finishing.size) return;
  log('Beenden angefordert (' + why + ') – schließe alles sauber');
  odQuick = true;
  for (const { sess } of opened.values()) sess.quick = true;
  // Sicherheitsnetz: nach 25 s auf jeden Fall beenden (systemd wartet nicht ewig), den Rest holt der nächste Start.
  setTimeout(() => { log('Beende nach', why); app.exit(0); }, +(process.env.TAPEO_TEST_SIG_MAX || 25000)).unref();
}
function graceful(sig) {
  shutdownMode(sig);
  const wins = BrowserWindow.getAllWindows();
  if (!wins.length) return quitWhenSynced();
  wins.forEach(w => { try { w.close(); } catch {} });
}
async function runApp() {
  if (LOCAL_TAPAINT) { startApp('tapaint'); return app.exit(0); }
  if (!app.requestSingleInstanceLock()) return app.quit();
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => graceful(sig));
  app.on('before-quit', () => shutdownMode('app.quit'));
  // Nur für Tests: SIGUSR2 = alle Fenster wie mit dem Kreuz schließen.
  if (process.env.TAPEO_TEST_HOOKS) process.on('SIGUSR2', () => BrowserWindow.getAllWindows().forEach(w => w.close()));
  await app.whenReady();
  Menu.setApplicationMenu(null);
  // Eigene systemd-Einheit, damit die Taskleiste das Symbol der App zeigt und nicht das von tapeo (scope.js).
  if (!process.env.TAPEO_TEST_HOME) await Promise.race([require('./scope').own(ME.id).then(r => log('Einheit:', r), e => log('Einheit:', e.message)), new Promise(ok => setTimeout(ok, 1500))]);
  const inside = catalog.insideFor(ME);
  const open = () => webWindow(urlOf(ME), ME.name, iconOf(ME.id), inside, ME.urlMsa);
  // Mit Dateien (Doppelklick im Dateimanager): nur diese öffnen, keine Startseite.
  if (FILES.length) {
    if (ME.sync) await setupShared(() => {});
    downloads();
    FILES.forEach(openLocal);
    app.on('second-instance', (_e, argv) => { const f = filesIn(argv); if (f.length) f.forEach(openLocal); else open(); });
    app.on('window-all-closed', () => quitWhenSynced());
    return;
  }
  // Fenster sofort zeigen, die Seite erst laden, wenn die Anmeldung übernommen ist.
  const first = webWindow(null, ME.name, iconOf(ME.id), inside, ME.urlMsa);
  if (ME.sync) await setupShared(reset => { if (reset) BrowserWindow.getAllWindows().forEach(w => w.webContents.loadURL(urlOf(ME))); });
  downloads();
  if (!first.isDestroyed()) first.loadURL(urlOf(ME));
  // Original-Symbol: nur holen, wenn der Starter noch keines gefunden hat, sobald die App-Seite selbst geladen ist.
  if (cfg.original) {
    let old = !fs.existsSync(ownIcon(ME.id));
    const setAll = () => BrowserWindow.getAllWindows().forEach(w => { if (w.isVisible()) w.setIcon(nativeImage.createFromPath(iconOf(ME.id))); });
    let busy = false;
    const tryIcon = async () => {
      if (!old || busy || first.isDestroyed()) return;
      let host = ''; try { host = new URL(first.webContents.getURL()).hostname; } catch {}
      if (!host || LOGIN_HOSTS.test(host)) return;
      busy = true;
      try { if (await require('./siteicon').fetchIcon(first.webContents, ownIcon(ME.id))) { old = false; setAll(); } }
      catch (e) { log('Symbol:', e.message); }
      busy = false;
    };
    first.webContents.on('did-finish-load', () => setTimeout(tryIcon, 1500));
  }
  // Zweiter Start derselben App: weiteres Fenster, oder die übergebene Datei öffnen.
  app.on('second-instance', (_e, argv) => { const f = filesIn(argv); if (f.length) f.forEach(openLocal); else open(); });
  app.on('window-all-closed', () => quitWhenSynced());
}

// ---------- Lokale Office-Dateien (Doppelklick im Dateimanager, onedrive.js) ----------
const od = require('./onedrive');
const filesIn = argv => argv.slice(1).filter(a => !a.startsWith('-') && od.typeOf(a) && (() => { try { return fs.statSync(a).isFile(); } catch { return false; } })());
const FILES = ME ? filesIn(process.argv) : [];
const opened = new Map(); // Pfad → { win, sess }
const finishing = new Set();
const finishingFor = new Map(); // Pfad → Promise, solange nach dem Schließen noch nachgeholt wird
let odTokens = null, odGraph = null, odQuick = false, odOthers = false;
function quitWhenSynced() {
  if (BrowserWindow.getAllWindows().length) return;
  if (!finishing.size) return app.quit();
  Promise.allSettled([...finishing]).then(() => { if (!BrowserWindow.getAllWindows().length) app.quit(); });
}
function odNotify(title, body, file) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: iconOf(ME.id) });
  if (file) n.on('click', () => shell.showItemInFolder(file));
  n.show();
}
const infoPage = (title, text) => 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:15px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#333;background:#f5f5f5}div{max-width:460px;text-align:center;line-height:1.5}b{display:block;font-size:18px;margin-bottom:8px}</style><div><b>${title}</b>${text}</div>`);
const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function openLocal(file) {
  file = path.resolve(file);
  const had = opened.get(file);
  if (had && !had.win.isDestroyed()) {
    // Fenster wartet versteckt aufs Schließen: einfach wieder zeigen, die Sitzung läuft ja noch.
    if (had.win.tapeoReopen && had.win.tapeoReopen()) return;
    if (had.win.isMinimized()) had.win.restore(); had.win.focus(); return;
  }
  if (!od.clientId(BASE)) {
    const { dialog } = require('electron');
    const r = await dialog.showMessageBox({ type: 'info', title: 'Tapeo', message: tr('Office-Dateien per Doppelklick sind noch nicht eingerichtet.'),
      detail: tr('Im Tapeo-Fenster unter „Microsoft 365“ → „Office-Dateien per Doppelklick“ die Anwendungs-ID eintragen.'), buttons: [tr('Tapeo öffnen'), tr('Schließen')], defaultId: 0 });
    if (r.response === 0) { const [exe, ...pre] = integrate.command(); spawn(exe, pre, { detached: true, stdio: 'ignore' }).unref(); }
    return quitWhenSynced();
  }
  odTokens = odTokens || new od.Tokens(BASE); odGraph = odGraph || new od.Graph(odTokens);
  const inside = catalog.insideFor(ME);
  const win = webWindow(null, ME.name, iconOf(ME.id), inside, null);
  win.tapeoFile = file;
  const name = path.basename(file);
  win.loadURL(infoPage(name, tr('Wird für {0} vorbereitet …', escH(ME.name))));
  let started = false;
  odTokens.parent = win;
  // Nur solange die Datei noch vorbereitet wird; später ersetzt ein Hinweis nie das offene Dokument.
  odTokens.onLogin = () => { if (!started && !win.isDestroyed()) win.loadURL(infoPage(name, escH(tr('Einmal bei Microsoft zustimmen: im Fenster „Tapeo – mit OneDrive verbinden“.')) + '<br>' + escH(tr('Danach öffnet sich die Datei hier.')))); };
  // Wird dieselbe Datei gerade noch abgeschlossen (eben geschlossen, Office speichert nach): erst das abwarten.
  const prev = finishingFor.get(file);
  if (prev) { win.loadURL(infoPage(name, tr('Der letzte Stand aus {0} wird noch gespeichert …', escH(ME.name)))); await prev.catch(() => {}); }
  const sess = new od.Session({ file, graph: odGraph, base: BASE, notify: odNotify });
  // Anmeldung unterwegs abgelaufen: einmal Bescheid geben, neu anmelden, sobald das Fenster wieder vorn ist.
  sess.onAuthLost = () => odNotify(tr('{0}: bei Microsoft neu anmelden', ME.name), tr('Änderungen an {0} kommen gerade nicht auf deinen Rechner. Zurück im Fenster fragt Microsoft einmal nach.', name));
  win.on('focus', () => { if (sess.authLost && !sess.closed) { odTokens.parent = win; sess.relogin(); } });
  opened.set(file, { win, sess });
  win.on('closed', () => {
    if (opened.get(file) && opened.get(file).win === win) opened.delete(file);
    const p = sess.finish({ quick: odQuick }).catch(e => log('OneDrive: Abschluss', e.message)).finally(() => { finishing.delete(p); if (finishingFor.get(file) === p) finishingFor.delete(file); quitWhenSynced(); });
    finishing.add(p); finishingFor.set(file, p);
  });
  try {
    const url = await sess.start();
    started = true;
    if (!win.isDestroyed()) win.loadURL(url);
    // Übrig gebliebene Arbeitskopien anderer Dateien (Absturz, späte Fassungen) still nachholen, einmal je Programmstart.
    if (!odOthers) { odOthers = true; setTimeout(() => od.settleAll(BASE, odGraph, { notify: odNotify, skip: new Set([...opened.keys()].map(od.keyOf)) }).then(r => { if (Object.keys(r).length) log('OneDrive: nachgeholt', JSON.stringify(r)); }).catch(e => log('OneDrive: nachholen', e.message)), 3000); }
  } catch (e) {
    log('OneDrive: Öffnen fehlgeschlagen', e.code || '', e.message);
    sess.closed = true;
    if (win.isDestroyed()) return;
    if (e.code === 'cancel') return win.close();
    win.loadURL(infoPage(tr('Ließ sich nicht öffnen'), escH(name) + '<br><br>' + escH(e.message) + '<br><br>' + escH(tr('Die Datei auf deinem Rechner ist unverändert.'))));
  }
}

// ---------- Launcher ----------
const { AUTH } = require('./cookies');

const iconStamp = id => { try { return Math.round(fs.statSync(iconOf(id)).mtimeMs); } catch { return 0; } };
async function runLauncher() {
  if (!app.requestSingleInstanceLock()) return app.quit();
  await app.whenReady();
  Menu.setApplicationMenu(null);
  // Wurde tapeo beendet, während die KDE-Meldung zur Fernsteuerung stumm war: alten Stand zurück.
  require('./kdenotify').recover(BASE);
  let win = null, loginWin = null, tray = null, quitting = false;
  // Zeigt diese Oberfläche Symbole im Infobereich? Sonst nie im Hintergrund weiterlaufen.
  // Beim Anmelden (--hidden aus dem Autostart) ist die Leiste oft noch nicht da: ein Infobereich-Symbol, das vor
  // dem StatusNotifierWatcher angelegt wird, erscheint nie (Seb, 23.11.2026: tapeo „kommt beim Neustart nicht hoch“).
  // Darum bis zu 40 s auf den Infobereich warten.
  let trayCan = await desk.trayOk();
  if (!trayCan && process.argv.includes('--hidden') && !process.env.TAPEO_TEST_TRAY) {
    for (let i = 0; i < 40 && !trayCan; i++) { await new Promise(r => setTimeout(r, 1000)); trayCan = await desk.trayOk(); }
    log('Autostart: Infobereich ' + (trayCan ? 'da' : 'nicht gefunden'));
  }
  if (!trayCan) log('Kein Infobereich auf dieser Oberfläche (' + desk.names() + '): tapeo endet mit dem Fenster');
  const pending = new Set();
  // Starter erst nach der Entscheidung beim ersten Start anlegen.
  const upd = new updater.Updater({ base: BASE, version: app.getVersion(), onChange: () => { send(); updNotify(); } });
  // Ist tapaint als Programm installiert, zeigen Starter und Desktop-Symbol direkt darauf.
  const appsForDesk = () => { const t = upd.tapaint(); return APPS.map(a => a.id === 'tapaint' && t ? { ...a, own: { exec: t.path, wm: 'tapaint', hide: true } } : a); };
  const integ = () => { if (!cfg.welcomed) return; try { integrate.apply(appsForDesk(), cfg, iconOf); } catch (e) { log('Starter anlegen:', e.message); } };
  // Einmal Bescheid geben, wenn ein Update fertig eingespielt ist.
  const told = new Set();
  const updNotify = () => {
    const u = upd.state();
    const tell = (key, title, body) => { if (told.has(key) || !Notification.isSupported() || process.env.TAPEO_UPDATE_BASE) return; told.add(key); new Notification({ title, body, icon: iconOf('tapeo') }).show(); };
    if (u.tapeo.ready) tell('t' + u.tapeo.ready, tr('Tapeo {0} ist installiert', u.tapeo.ready), tr('Gilt ab dem nächsten Start von Tapeo.'));
    if (u.tapaint.fresh && u.tapaint.version) tell('p' + u.tapaint.version, tr('Tapaint ist installiert'), tr('Die Tapaint-Kachel öffnet jetzt das Programm.'));
  };
  let trashOn = false; const peekTrash = () => trash.query().then(v => { trashOn = v; }, () => {});
  const state = () => ({
    lang: i18n.lang, langPref: cfg.lang || '', langs: i18n.LANGS, dict: i18n.dict,
    apps: APPS.map(a => ({ id: a.id, name: a.name, sync: !!a.sync, icon: 'file://' + iconOf(a.id) + '?' + iconStamp(a.id) })),
    logo: 'file://' + iconOf('tapeo'), signedIn: shared.signedIn(), needLogin: cfg.original && !shared.signedIn() && APPS.some(a => a.sync && !fs.existsSync(ownIcon(a.id))), menu: cfg.menu, desktop: cfg.desktop, original: cfg.original, tray: cfg.tray && trayCan, trayCan, gnome: desk.gnome(), clip: cfg.clip, clipInfo: comfort.clipInfo(), emoji: cfg.emoji, emojiPin: require('./emojichrome').getPin(BASE), emojiInfo: emojikey.info(), snip: !!cfg.snip, snipInfo: snip.info(), snipChoice: (() => { try { return snip.choice(); } catch { return { show: false }; } })(), phone: !!cfg.phone, phoneInfo: (() => { try { return phone.status(); } catch { return null; } })(), deskdir: (() => { try { return deskdir.info(BASE); } catch { return { show: false }; } })(), autostart: cfg.autostart, welcome: !cfg.welcomed, tapsi: APPS.map(a => 'file://' + (fs.existsSync(path.join(ICONS, a.id + '.png')) ? path.join(ICONS, a.id + '.png') : path.join(ICONS, 'web.png'))),
    loading: cfg.original ? [...pending] : [], version: app.getVersion(), upd: upd.state(), autoUpdate: cfg.autoUpdate,
    sound: !!cfg.sound, soundInfo: sound.view(), oneout: oneout.active(), oneoutInfo: oneout.info(), numlock: !!cfg.numlock, numlockInfo: numlock.info(),
    tasks: !!cfg.tasks, tasksInfo: tasks.info(), wake: !!cfg.wake, wakeInfo: wake.info(), evening: !!cfg.evening, eveningInfo: evening.info(), winfile: !!cfg.winfile, trash: trashOn, trashInfo: trash.info(), ocr: ocr.info(),
    verify: (() => { try { const v = require('./verified').state(); return { ...v, hidden: cfg.unverifiedOk === v.key }; } catch { return null; } })(),
    account: shared.signedIn() ? accountView() : null,
    fileIcons: (() => { try { return require('./fileicons').active(); } catch { return []; } })(),
    office: (() => { let on = false; try { on = require('./mimedefault').active(); } catch {} return { on, id: od.clientId(BASE) || '', builtIn: od.builtIn() }; })(),
  });
  const send = () => win && !win.isDestroyed() && win.webContents.send('state', state());
  // Konto: Name, Adresse, Bild (account.js) und seit wann angemeldet (cfg.loginAt, gesetzt bei der Anmeldung
  // bzw. als tapeo die Anmeldung zum ersten Mal gesehen hat).
  const accountView = () => {
    const a = account.read(BASE) || {}, f = account.files(BASE).png;
    let pic = null; try { if (a.pic) pic = 'file://' + f + '?' + Math.round(fs.statSync(f).mtimeMs); } catch {}
    return { name: a.name || '', mail: a.mail || '', pic, since: cfg.loginAt || null, drive: drive.view(drive.read(BASE), isMsa()) };
  };
  // OneDrive-Speicher und Kontoart (drive.js): nur mit vorhandener Zustimmung, nie mit Anmeldefenster, höchstens stündlich.
  let driveBusy = false;
  const refreshDrive = async force => {
    if (driveBusy || !shared.signedIn() || !od.clientId(BASE)) return;
    driveBusy = true;
    try { odTokens = odTokens || new od.Tokens(BASE); odGraph = odGraph || new od.Graph(odTokens); await drive.refresh(BASE, odGraph, { force }); }
    catch (e) { log('OneDrive-Speicher:', e.message); } finally { driveBusy = false; send(); }
  };
  let accBusy = false;
  const refreshAccount = async force => {
    if (accBusy || !shared.signedIn()) return;
    const a = account.read(BASE);
    if (!force && a && Date.now() - (a.checked || 0) < 864e5) return;
    accBusy = true;
    try { await account.fetchAccount(BASE, { msa: isMsa(), ua: cleanUA }); } finally { accBusy = false; send(); }
    refreshDrive(force);
  };

  // Erst das Fenster, dann der Abgleich: der Start hängt nie an der Anmeldedatei.
  shared = new Shared(BASE, catalog.syncDomains(), catalog.inDomains);
  const create = () => {
    win = new BrowserWindow({
      // Immer in dieser Größe öffnen (Seb, 26.11.2026: alles sichtbar ohne Scrollen), Innenmaß ohne Rahmen
      width: 760, height: 812, useContentSize: true, center: true, minWidth: 520, minHeight: 420, title: 'Tapeo', icon: iconOf('tapeo'),
      backgroundColor: '#f6f3ec',
      webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'launcher', 'preload.js') },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    // Mit Symbol im Infobereich schließt das Kreuz nur das Fenster, Tapeo läuft weiter.
    win.on('close', e => { if (tray && !quitting) { e.preventDefault(); win.hide(); } });
    systheme.apply(win);
    win.loadFile(path.join(__dirname, 'launcher', 'index.html'));
  };

  const msInside = catalog.insideFor({ url: 'https://www.office.com/', sync: true });
  ipcMain.handle('state', () => { refreshDrive(); Promise.allSettled([sound.peek(), peekTrash()]).then(send); return state(); });
  // Ton über den Monitor (sound.js): Knopf „Jetzt neu verbinden“ und Infobereich
  const soundFix = async () => { const r = await sound.reconnect('manual'); send(); return r; };
  ipcMain.handle('sound-fix', soundFix);
  ipcMain.handle('sound-diag', async () => { const d = sound.openDiag(); if (!d) return { ok: false, msg: tr('Noch keine Aufzeichnungen.') }; const e = await shell.openPath(d); return e ? { ok: false, msg: e } : { ok: true }; });
  ipcMain.handle('open', (_e, id) => { if (APPS.some(a => a.id === id)) startApp(id); });
  ipcMain.handle('login', () => {
    if (loginWin && !loginWin.isDestroyed()) return loginWin.focus();
    const w = loginWin = webWindow(process.env.TAPEO_TEST_LOGIN || 'https://www.office.com/login', tr('Tapeo – Anmeldung'), iconOf('tapeo'), msInside);
    // Sobald die Anmeldung steht und die Seite die Anmeldeseiten verlässt, ist das Fenster fertig.
    const check = async () => {
      if (w.isDestroyed()) return;
      let host = ''; try { host = new URL(w.webContents.getURL()).hostname; } catch {}
      if (!host || LOGIN_HOSTS.test(host)) return;
      const cs = await session.defaultSession.cookies.get({});
      if (cs.some(c => AUTH.test(c.name)) && !w.isDestroyed()) { log('Anmeldung fertig, Fenster schließt'); cfg.loginAt = Date.now(); save(); w.close(); setTimeout(() => refreshAccount(true), 1500); }
    };
    w.webContents.on('did-navigate', check);
    w.webContents.on('did-finish-load', check);
    w.on('closed', async () => { await shared.flush(); send(); fetchIcons(); });
  });
  ipcMain.handle('account', () => { webWindow(isMsa() ? 'https://account.microsoft.com/' : 'https://myaccount.microsoft.com/', tr('Tapeo – Konto'), iconOf('tapeo'), msInside, 'https://account.microsoft.com/'); });
  ipcMain.handle('logout', async () => {
    try { await session.defaultSession.clearStorageData(); } catch (e) { log(e.message); }
    try { fs.unlinkSync(msaMark()); } catch {}
    account.clear(BASE); drive.clear(BASE); cfg.loginAt = null; save();
    const epoch = await shared.logout();
    fs.writeFileSync(epochFile, String(epoch));
    send();
  });
  const save = () => { try { fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch {} };
  const showWin = () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } else create(); upd.nudge(cfg.autoUpdate); };
  const startWake = () => wake.start(r => { send(); if (r.length && Notification.isSupported()) new Notification({ title: r.some(x => !x.ok) ? tr('Nach dem Standby fehlt noch etwas') : tr('Nach dem Standby repariert'), body: r.map(x => x.what).join('\n'), icon: iconOf('tapeo') }).show(); });
  const setTray = () => {
    if (!cfg.tray || !trayCan) { if (tray) { tray.destroy(); tray = null; } return; }
    if (tray) return;
    try {
      tray = new Tray(nativeImage.createFromPath(path.join(ICONS, 'tapeo.png')).resize({ width: 64, height: 64 }));
      tray.setToolTip('Tapeo');
      tray.setContextMenu(Menu.buildFromTemplate([
        ...APPS.map(a => ({ label: a.name, click: () => startApp(a.id) })), { type: 'separator' },
        { label: tr('Was hängt hier?'), click: () => tasks.show() },
        { label: tr('Ton neu verbinden'), visible: !oneout.active(), click: () => soundFix().then(r => { if (Notification.isSupported()) new Notification({ title: r.ok ? tr('Ton neu verbunden') : tr('Ton'), body: r.ok ? tr('Der Ausgang wurde neu geöffnet.') : r.msg, icon: iconOf('tapeo') }).show(); }) },
        { type: 'separator' },
        { label: tr('Tapeo öffnen'), click: showWin }, { label: tr('Beenden'), click: () => { quitting = true; app.quit(); } },
      ]));
      tray.on('click', showWin);
    } catch (e) { log('Infobereich:', e.message); tray = null; }
  };
  // Original-Symbole im Hintergrund holen, ohne dass jemand die Apps öffnen muss: jede Seite
  // einmal unsichtbar laden, Symbol nehmen, wieder schließen. Nacheinander, höchstens alle 7 Tage.
  let fetching = false;
  const fetchIcons = async () => {
    if (!cfg.original || fetching) return;
    fetching = true;
    // Symbole früherer Fassungen (uneinheitlich groß) einmal verwerfen und neu holen.
    try {
      const dir = path.join(BASE, 'icons'), mark = path.join(dir, '.v2');
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(mark)) { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); fs.writeFileSync(mark, ''); }
    } catch (e) { log('Symbole:', e.message); }
    pending.clear();
    const noneMark = id => path.join(BASE, 'icons', id + '.none');
    const fresh = f => { try { return Date.now() - fs.statSync(f).mtimeMs < 864e5; } catch { return false; } };
    // Ein gefundenes Symbol bleibt (kein späteres Austauschen); ohne Fund höchstens einmal am Tag neu suchen.
    const need = a => !fs.existsSync(ownIcon(a.id)) && !fresh(noneMark(a.id));
    for (const a of APPS) if (need(a)) pending.add(a.id);
    send();
    // 1. Runde, alle gleichzeitig und ohne Anmeldung: öffentliche Adressen. Das dauert ein, zwei Sekunden.
    await Promise.all(APPS.filter(a => a.pub && need(a)).map(async a => {
      try {
        if (await require('./siteicon').fetchPublic(session.defaultSession, a.pub, ownIcon(a.id))) { pending.delete(a.id); send(); }
      } catch (e) { log('Symbol', a.id, e.message); }
    }));
    // Was jetzt noch fehlt und erst mit Anmeldung zu holen wäre, zeigt bis dahin keinen Ladekreis.
    for (const a of APPS) if (a.sync && !shared.signedIn()) pending.delete(a.id);
    send();
    // 2. Runde, nur für Apps ohne öffentliches Symbol: das der App-Seite selbst (braucht bei Microsoft die Anmeldung).
    for (const a of APPS) {
      if (!cfg.original) break;
      if (a.sync && !shared.signedIn()) continue;
      if (!need(a)) continue;
      const w = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { contextIsolation: true, sandbox: true } });
      try {
        w.webContents.setAudioMuted(true);
        w.webContents.setUserAgent(cleanUA(w.webContents.getUserAgent()));
        w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        // Erst zugreifen, wenn die Seite 4 s lang nicht mehr weitergeleitet hat: Zwischenseiten
        // (Anmeldung, Weiterleitung) tragen ein anderes Symbol als die App.
        const ok = await new Promise(res => {
          const cap = setTimeout(() => res(false), 40000);
          let quiet = null;
          const settle = () => {
            clearTimeout(quiet);
            let host = ''; try { host = new URL(w.webContents.getURL()).hostname; } catch {}
            if (host && !LOGIN_HOSTS.test(host)) quiet = setTimeout(() => { clearTimeout(cap); res(true); }, 4000);
          };
          w.webContents.on('did-finish-load', settle);
          w.webContents.on('did-navigate', settle);
          w.webContents.on('did-start-navigation', (_e, _u, _inPage, main) => { if (main) clearTimeout(quiet); });
          w.loadURL(urlOf(a)).catch(() => {});
        });
        if (!(ok && await require('./siteicon').fetchIcon(w.webContents, ownIcon(a.id))) && !ok) log('Symbol: Seite nicht erreicht', a.id);
      } catch (e) { log('Symbol', a.id, e.message); }
      if (!w.isDestroyed()) w.destroy();
      if (!fs.existsSync(ownIcon(a.id))) { try { fs.writeFileSync(noneMark(a.id), ''); } catch {} }
      pending.delete(a.id); send();
    }
    pending.clear();
    fetching = false; send();
  };
  // Emoji-Fenster vorbereitet im laufenden tapeo, Meta + . zeigt es über D-Bus (emojiwin.js, emojihost.js).
  let emojiUi = null;
  const startEmoji = () => {
    if (!emojiUi) { try { emojiUi = require('./emojiwin').create({ base: BASE, icon: iconOf('tapeo'), theme: systheme.apply, onPin: () => send() }); } catch (e) { log('Emoji-Fenster:', e.message); } }
    require('./emojihost').serve(BASE, () => emojiUi && emojiUi.show(), id => emojiUi && emojiUi.setPrev(id))
      .then(ok => { if (ok && desk.kde() && !process.env.TAPEO_TEST_HOME) require('./kwin').track(require('./emojiwin').TITLE); });
  };
  if (process.env.TAPEO_TEST_EMOJIWIN) setTimeout(() => { startEmoji(); setTimeout(() => emojiUi.show(), 800); }, 500);
  ipcMain.handle('integrate', async (_e, what, on) => {
    // Antwortet mit einer kurzen Rückmeldung für den Launcher ("Läuft", "Aus", oder warum es nicht ging).
    if (what === 'emojiPin') {
      require('./emojichrome').setPin(BASE, !!on); if (emojiUi) emojiUi.showPin(!!on); send();
      return { ok: true, msg: on ? tr('Das Emoji-Board bleibt nach dem Einfügen offen.') : tr('Das Emoji-Board schließt nach dem Einfügen.') };
    }
    if (what === 'office') {
      if (on && !od.clientId(BASE)) { send(); return { ok: false, msg: tr('Erst die Anwendungs-ID von Microsoft eintragen.') }; }
      let r; try { integ(); r = on ? require('./mimedefault').on(BASE) : require('./mimedefault').off(BASE);
        // Beim ersten Einschalten auch die Office-Symbole für die Dateien (abwählbar unter Einstellungen → Symbole).
        if (on && !cfg.fileIconsSet) { cfg.fileIconsSet = true; save(); try { fileIcons(['word', 'excel', 'powerpoint']); } catch {} } } catch (e) { log('Office-Dateien:', e.message); r = { ok: false, msg: tr('Ging nicht: {0}', e.message) }; }
      send(); return r;
    }
    if (what === 'phone') {
      cfg.phone = !!on; save();
      try { phone.fileMenu(!!on); } catch {}
      if (!on) { phone.stop(); send(); return { ok: true, msg: tr('Aus. tapeo ist für Handys nicht mehr sichtbar.') }; }
      const st = await phone.start({ base: BASE, onChange: send }); send();
      if (!st.on) { cfg.phone = false; save(); send(); return { ok: false, msg: tr('Ging nicht: {0}', st.error || '?') }; }
      return { ok: true, warn: !!(st.firewall && st.firewall.active && !st.firewall.open), msg: st.firewall && st.firewall.active && !st.firewall.open ? tr('Läuft, aber die Firewall ist noch zu. Unten auf „Firewall öffnen“ tippen.') : tr('Läuft. Auf dem Handy: Teilen → Quick Share → „{0}“.', st.name) };
    }
    if (what === 'phoneFw') { const r = await phone.openFirewall(); send(); return r; }
    if (what === 'phoneSend') { phone.sendUi({}); return null; }
    if (what === 'snipTool') {
      // Werkzeug für den Ausschnitt wählen; Spectacle wird auf Wunsch über die Paketverwaltung installiert.
      const want = on === 'spectacle' ? 'spectacle' : 'native';
      if (want === 'spectacle' && !desk.has('spectacle')) {
        const r = await require('./sysinstall').install(['spectacle']);
        if (!r.ok) { send(); return { ok: false, msg: r.cancelled ? tr('Installation abgebrochen.') : tr('Spectacle ließ sich nicht installieren: {0}', r.msg) }; }
      }
      if (cfg.snip) await snip.off();
      cfg.snipTool = want; snip.setPref(want); save();
      let ok = true; if (cfg.snip) ok = await snip.on();
      send();
      if (!ok) return { ok: false, msg: snip.info().how };
      return { ok: true, msg: want === 'spectacle' ? tr('Meta + Umschalt + S nimmt jetzt Spectacle.') : tr('Meta + Umschalt + S nimmt jetzt das Werkzeug deiner Oberfläche.') };
    }
    if (what === 'snip') {
      const ok = on ? await snip.on() : (await snip.off(), true);
      cfg.snip = !!(on && ok); save(); send();
      if (on && !ok) return { ok: false, msg: snip.info().how };
      return { ok: true, msg: on ? tr('Läuft. Meta + Umschalt + S schneidet einen Bereich aus.') : tr('Aus. Das Kürzel gehört wieder deiner Oberfläche.') };
    }
    if (what === 'oneout') {
      if (on) sound.stop();
      const r = await (on ? oneout.on() : oneout.off());
      if (cfg.sound && !oneout.active()) startSound();
      if (tray) { tray.destroy(); tray = null; } // Menü neu: „Ton neu verbinden“ gibt es nur ohne diesen Schalter
      setTray(); send(); return r;
    }
    if (what === 'tasks') {
      const ok = on ? await tasks.on(BASE) : (await tasks.off(), true);
      cfg.tasks = !!(on && ok); save(); send();
      return ok ? { ok: true, msg: on ? tr('Läuft. Strg + Umschalt + Esc zeigt, was bremst.') : tr('Aus. Das Kürzel gehört wieder deiner Oberfläche.') } : { ok: false, msg: tr('Das Kürzel ließ sich nicht einrichten. Details stehen im Protokoll.') };
    }
    if (what === 'tasksShow') { tasks.show(); return null; }
    if (what === 'wake') {
      cfg.wake = !!on; save(); if (on) startWake(); else wake.stop(); send();
      return { ok: true, msg: on ? tr('Läuft. Nach dem Standby prüft tapeo, ob alles wieder da ist.') : tr('Aus. tapeo prüft nach dem Standby nichts mehr.') };
    }
    if (what === 'evening') {
      if (on && !evening.info().can) return { ok: false, msg: evening.info().how };
      cfg.evening = !!on; save(); if (on) await evening.start(cfg.eveningOpts); else await evening.off(); send();
      return { ok: true, msg: on ? tr('Läuft. Mit „Vorschau“ siehst du es sofort.') : tr('Aus. Farben, Hintergrundbild und Dunkelmodus sind wie vorher.') };
    }
    if (what === 'eveningOpts') { cfg.eveningOpts = evening.norm({ ...cfg.eveningOpts, ...on }); save(); if (cfg.evening) await evening.change(cfg.eveningOpts); send(); return null; }
    if (what === 'eveningShow') { if (!cfg.evening) return { ok: false, msg: tr('Erst einschalten.') }; await evening.show(); send(); return { ok: true, msg: tr('Das war ein ganzer Abend im Zeitraffer.') }; }
    if (what === 'winfile') {
      let ok = true; try { if (on) ok = winfile.on(BASE); else winfile.off(BASE); } catch (e) { log('Windows-Datei:', e.message); ok = false; }
      cfg.winfile = !!(on && ok); save(); send();
      return ok ? { ok: true, msg: on ? tr('Läuft. Doppelklick auf eine .exe oder .msi erklärt, was zu tun ist.') : tr('Aus. Windows-Programme öffnen wieder wie vorher.') } : { ok: false, msg: tr('Deine Oberfläche hat die Einstellung nicht übernommen.') };
    }
    if (what === 'trash') {
      const ok = await trash.set(!!on).catch(() => false); await peekTrash(); send();
      return ok ? { ok: true, msg: on ? tr('Der Papierkorb liegt auf dem Desktop.') : tr('Der Papierkorb ist vom Desktop weg.') } : { ok: false, msg: tr('Deine Oberfläche hat die Einstellung nicht übernommen.') };
    }
    if (what === 'ocr') {
      const r = await ocr.setup(); send();
      return r.ok ? { ok: true, msg: tr('Fertig. Beim Aufziehen in Spectacle auf „Text extrahieren“ klicken.') } : { ok: false, msg: r.cancelled ? tr('Installation abgebrochen.') : tr('Ging nicht: {0}', r.msg) };
    }
    if (what === 'numlock') {
      const r = on ? await numlock.on() : (await numlock.off(), { ok: true });
      cfg.numlock = !!(on && r.ok); save(); send();
      if (!r.ok) return { ok: false, msg: numlock.info().can ? tr('Deine Oberfläche hat die Einstellung nicht übernommen.') : numlock.info().how };
      if (!on) return { ok: true, msg: tr('Aus. Der Numblock verhält sich wie vorher.') };
      return r.lit === false ? { ok: true, warn: true, msg: tr('Ab der nächsten Anmeldung an. Für jetzt einmal Num drücken.') } : { ok: true, msg: tr('Läuft. Der Numblock ist nach jeder Anmeldung an.') };
    }
    if (what === 'sound') {
      cfg.sound = !!on; save();
      if (!on) { sound.stop(); send(); return { ok: true, msg: tr('Aus. tapeo schaltet am Ton nichts mehr um.') }; }
      await startSound(); send();
      const v = sound.view();
      if (!v.can) { cfg.sound = false; save(); sound.stop(); send(); return { ok: false, msg: v.how }; }
      return { ok: true, msg: v.how && v.notNow ? tr('Läuft.') + ' ' + v.how : tr('Läuft. Bleibt der Ton über den Monitor stumm, verbindet tapeo ihn neu.') };
    }
    if (what === 'deskdir') {
      let r; try { r = on ? deskdir.on(BASE) : deskdir.off(BASE); } catch (e) { log('Desktop-Ordner:', e.message); r = { ok: false, msg: tr('Ging nicht: {0}', e.message) }; }
      log('Desktop-Ordner', on ? 'an' : 'aus', JSON.stringify(r));
      integ(); send(); return r;
    }
    if (!['menu', 'original', 'tray', 'autostart', 'clip', 'emoji', 'autoUpdate'].includes(what)) return;
    cfg[what] = !!on; save();
    if (what === 'autoUpdate') { if (on) upd.check(true); send(); return { ok: true, msg: on ? tr('Updates kommen ab jetzt von selbst.') : tr('Updates nur noch, wenn du sie startest.') }; }
    if (what === 'emoji') {
      const ok = await (on ? emojikey.on() : emojikey.off());
      if (on && ok === false) { cfg.emoji = false; save(); send(); return { ok: false, msg: tr('Das Kürzel ließ sich nicht einrichten. Details stehen im Protokoll.') }; }
      send();
      if (!on) return { ok: true, msg: tr('Aus. Meta + . öffnet wieder die Auswahl deiner Oberfläche.') };
      if (desk.kde()) startEmoji();
      // Die Erlaubnis für Tastatureingaben gleich jetzt einholen, nicht erst beim ersten Emoji.
      if (emojikey.info().grant) {
        try { if (desk.kde()) await require('./inject').keeper(BASE).open(); else await require('./inject').portal(BASE, []); log('Portal-Freigabe für Emoji erteilt'); }
        catch (e) { log('Portal-Freigabe:', e.message); return { ok: true, warn: true, msg: tr('Läuft, aber ohne Erlaubnis für Tastatureingaben landet das Emoji nur in der Zwischenablage.') }; }
      }
      return { ok: true, msg: tr('Läuft. Drück Meta + . in einem Textfeld.') };
    }
    if (what === 'clip') {
      const ok = await (on ? comfort.startClip() : comfort.clipOff());
      if (on && ok === false) { cfg.clip = false; save(); send(); return { ok: false, msg: comfort.clipInfo().how }; }
      send(); return { ok: true, msg: on ? tr('Läuft. Kopiertes gilt jetzt überall.') : tr('Aus. Markieren und Mittelklick wie vorher.') };
    }
    if (what === 'tray') setTray();
    if (what === 'original' && on) fetchIcons();
    integ(); send();
    return { ok: true, msg: {
      menu: on ? tr('Die Apps stehen im Startmenü.') : tr('Die Apps sind aus dem Startmenü raus.'),
      tray: on ? tr('tapeo bleibt nach dem Schließen neben der Uhr.') : tr('tapeo endet mit dem Fenster.'),
      autostart: on ? tr('tapeo startet beim Anmelden im Hintergrund.') : tr('Kein Start mehr beim Anmelden.'),
      original: on ? tr('Original-Symbole werden geholt …') : tr('Tapsi-Symbole sind zurück.'),
    }[what] };
  });
  // Links aus dem Launcher (Erklärungen auf tapaint.app) im Standardbrowser, nur eigene Seiten.
  // Sprache der Oberfläche ('' = wie das System). Gilt sofort im Launcher; Starter, Infobereich und neu gestartete Apps ziehen nach.
  ipcMain.handle('lang', (_e, l) => {
    l = i18n.CODES.includes(l) ? l : '';
    cfg.lang = l || undefined; save(); i18n.setLang(l);
    if (tray) { tray.destroy(); tray = null; } setTray(); integ(); send();
    return { ok: true, msg: tr('Sprache: {0}', (i18n.LANGS.find(x => x[0] === i18n.lang) || [, i18n.lang])[1]) };
  });
  ipcMain.handle('ext', (_e, u) => { if (/^https:\/\/(tapaint\.app|github\.com\/junki-173\/tapeo)\/[\w\-./#?=&%]*$/.test(String(u))) shell.openExternal(u); });
  // Hinweis „nicht verifiziert“ für diese Kombination wegklicken (kommt erst bei anderer Distro/Oberfläche wieder).
  ipcMain.handle('unverifiedOk', () => { try { cfg.unverifiedOk = require('./verified').state().key; save(); } catch {} send(); });
  // Office-Dateien mit Office-Symbol im Dateimanager (fileicons.js): Original-Symbol, wenn geholt, sonst Tapsi.
  const fileIconOf = a => fs.existsSync(ownIcon(a)) ? ownIcon(a) : (integrate.iconFile(a) || path.join(ICONS, 'web.png'));
  const fileIcons = list => require('./fileicons').apply(list, fileIconOf);
  ipcMain.handle('fileicons', (_e, list) => {
    if (!Array.isArray(list)) return;
    let r; try { r = fileIcons(list.filter(a => ['word', 'excel', 'powerpoint'].includes(a))); } catch (e) { r = { ok: false, msg: tr('Ging nicht: {0}', e.message) }; }
    send(); return r;
  });
  // Anwendungs-ID (Client) der eigenen App-Registrierung bei Microsoft, solange keine fest eingebaut ist.
  ipcMain.handle('msclient', async (_e, id) => {
    id = String(id || '').trim();
    if (id && !od.GUID.test(id)) return { ok: false, msg: tr('Das sieht nicht wie eine Anwendungs-ID aus (Form 1a2b3c4d-…-…).') };
    cfg.msClientId = id || undefined; save();
    try { fs.unlinkSync(path.join(BASE, 'onedrive.bin')); } catch {}
    if (!id) { try { require('./mimedefault').off(BASE); } catch {} send(); return { ok: true, msg: tr('Anwendungs-ID entfernt.') }; }
    integ();
    let r; try { r = require('./mimedefault').on(BASE); } catch (e) { r = { ok: false, msg: tr('Gespeichert, aber Verknüpfen ging nicht: {0}', e.message) }; }
    send(); return r.ok ? { ok: true, msg: tr('Gespeichert. Doppelklick auf eine Word-, Excel- oder PowerPoint-Datei öffnet sie jetzt in tapeo.') } : r;
  });
  // Programme und Updates.
  ipcMain.handle('upd-check', () => upd.check(cfg.autoUpdate));
  ipcMain.handle('upd-install', async (_e, id) => { if (!['tapeo', 'tapaint'].includes(id)) return; await upd.update(id); integ(); send(); });
  ipcMain.handle('upd-remove', (_e, id) => { if (id !== 'tapaint') return; upd.remove(id); integ(); send(); });
  // Neu starten mit der eben eingespielten Fassung (dieselbe Datei, neuer Inhalt).
  ipcMain.handle('upd-restart', () => {
    const pk = !upd.self() && upd.pkg();
    const me = upd.self() || (pk && process.execPath); if (!me) return;
    // Nicht app.relaunch: das erbt die Umgebung der laufenden AppImage-Laufzeit (APPDIR, LD_LIBRARY_PATH in den
    // alten Mount) und startet, bevor der alte Prozess weg ist; die AppImage-Laufzeit meldete dann „Cannot mount
    // AppImage, please check your FUSE setup“ (Seb, 23.11.2026). Jetzt: kleine Shell wartet, bis tapeo beendet ist,
    // und startet die Datei mit bereinigter Umgebung.
    const args = process.argv.slice(1).filter(a => a !== '--hidden');
    const env = updater.cleanEnv();
    if (!pk && !fuseOk()) env.APPIMAGE_EXTRACT_AND_RUN = '1';
    const c = spawn('/bin/sh', ['-c', 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; shift; exec "$@"', 'tapeo-restart', String(process.pid), me, ...args],
      { detached: true, stdio: 'ignore', env, cwd: require('node:os').homedir() });
    c.unref();
    quitting = true; app.quit();
  });
  if (process.env.TAPEO_TEST_INSTALL) setTimeout(() => upd.update(process.env.TAPEO_TEST_INSTALL).then(() => integ()), 300);
  // Erster Start: Entscheidung für die Symbole.
  ipcMain.handle('welcome', (_e, original) => { cfg.welcomed = true; cfg.original = !!original; save(); integ(); send(); fetchIcons(); });
  // Symbole verwerfen und neu holen.
  ipcMain.handle('reicons', () => {
    try { for (const f of fs.readdirSync(path.join(BASE, 'icons'))) if (f !== '.v2') fs.unlinkSync(path.join(BASE, 'icons', f)); } catch {}
    integ(); send(); fetchIcons();
  });
  ipcMain.handle('desk', (_e, id, on) => {
    const a = APPS.find(x => x.id === id); if (!a) return;
    cfg.desktop = cfg.desktop.filter(x => x !== id); if (on) cfg.desktop.push(id);
    save(); integ(); send();
    return { ok: true, msg: on ? tr('{0} liegt jetzt auf dem Desktop.', a.name) : tr('{0} ist vom Desktop weg.', a.name) };
  });

  // Nur für ein einzelnes Fenster gestartet (Aufgaben, Windows-Datei, Senden): den Launcher nicht dazu aufmachen
  const single = process.argv.includes('--tasks') || !!winfile.fileArg(process.argv);
  if (!single && ((!process.argv.includes('--hidden') && !process.argv.includes('--send')) || !cfg.tray || !trayCan)) create();
  downloads();
  // Holt eine App ihr Original-Symbol, Starter und Kacheln nachziehen.
  try { fs.mkdirSync(path.join(BASE, 'icons'), { recursive: true }); let t; fs.watch(path.join(BASE, 'icons'), () => { clearTimeout(t); t = setTimeout(() => { integ(); send(); try { const fi = require('./fileicons').active(); if (fi.length) fileIcons(fi); } catch {} }, 800); }); } catch {}
  setTray();
  if (cfg.clip) comfort.startClip().catch(e => log('Zwischenablage:', e.message));
  // Ton über den Monitor: beobachten und nur bei erkannten Fehlern neu verbinden (sound.js); selbst Umstellen wird aufgezeichnet.
  let soundTold = 0;
  sound.init({ base: BASE, env: updater.cleanEnv });
  const startSound = () => sound.start({ env: updater.cleanEnv, base: BASE, done: (r, why) => {
    send();
    if (r.user) return; // von Hand umgestellt: nur die Karte im Launcher auffrischen
    // Ging es automatisch schief, einmal je Stunde Bescheid geben (sonst still, wie unter Windows).
    if (!r.ok && !r.skip && Date.now() - soundTold > 3600e3 && Notification.isSupported()) { soundTold = Date.now(); new Notification({ title: tr('Ton ließ sich nicht neu verbinden'), body: r.msg, icon: iconOf('tapeo') }).show(); }
  } }).catch(e => log('Ton:', e.message));
  // Mit „Ein Ausgang pro Gerät“ gibt es nichts mehr neu zu verbinden (oneout.js); der Beobachter ruht dann.
  if (cfg.sound && !oneout.active()) startSound();
  try { require('electron').powerMonitor.on('resume', () => { if (cfg.sound) sound.resumed(); numlock.resumed(); wake.resumed(); if (cfg.evening) evening.tick(); }); require('electron').powerMonitor.on('suspend', () => wake.suspend()); } catch {}
  if (cfg.emoji) { emojikey.refresh(); if (desk.kde()) startEmoji(); }
  if (cfg.snip) snip.refresh();
  if (cfg.numlock) numlock.refresh().catch(e => log('Numblock:', e.message));
  tasks.init({ icon: iconOf('tapeo'), theme: systheme.apply });
  if (cfg.tasks) tasks.refresh(BASE).catch(e => log('Aufgaben:', e.message));
  if (cfg.wake) startWake();
  if (cfg.evening) evening.start(cfg.eveningOpts);
  if (cfg.winfile) winfile.refresh();
  const winArgs = argv => {
    if (argv.includes('--tasks')) { tasks.show(); return true; }
    const f = winfile.fileArg(argv); if (!f) return false;
    winfile.show(f, { icon: iconOf('tapeo'), theme: systheme.apply, env: updater.cleanEnv, open: startApp }); return true;
  };
  if (cfg.phone) { phone.start({ base: BASE, onChange: send }).catch(e => log('Handy:', e.message)); phone.fileMenu(true); }
  const sendFromArgs = argv => { const a = phone.sendArgs(argv); if (!a) return false; if (!cfg.phone) { cfg.phone = true; save(); phone.start({ base: BASE, onChange: send }).catch(() => {}); } phone.sendUi(a); return true; };
  app.on('second-instance', (_e, argv) => { if (!winArgs(argv) && !sendFromArgs(argv)) showWin(); });
  if (!winArgs(process.argv)) sendFromArgs(process.argv);
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  if (process.env.TAPEO_TEST_CLICK) setTimeout(() => startApp(process.env.TAPEO_TEST_CLICK), 1500);
  // Starter immer anlegen: die Taskleiste braucht sie für die Symbole.
  if (!process.env.TAPEO_NO_INTEGRATE) integ();

  const ses = session.defaultSession;
  await shared.pull(ses, epochFile);
  shared.track(ses);
  shared.watch(ses, epochFile, () => { send(); if (shared.signedIn()) refreshAccount(); });
  if (shared.signedIn()) { if (!cfg.loginAt) { cfg.loginAt = Date.now(); save(); } setTimeout(() => refreshAccount(), 4000); }
  let saved = false;
  app.on('before-quit', e => {
    quitting = true;
    comfort.stopClip();
    sound.stop();
    numlock.stop();
    wake.stop();
    if (emojiUi && desk.kde()) require('./kwin').untrack();
    if (saved) return;
    e.preventDefault(); saved = true;
    Promise.race([Promise.allSettled([shared.flush(), evening.quit()]), new Promise(ok => setTimeout(ok, 2000))]).finally(() => app.quit());
  });
  send();
  fetchIcons();
  upd.start(() => cfg.autoUpdate);
  // Office-Dateien: Arbeitskopien, die nach dem Schließen noch in OneDrive liegen, nachholen und aufräumen
  // (späte Fassungen aus Office, Absturz, Ausschalten; onedrive.js settle). Nie mit Anmeldefenster.
  const odSettle = async () => {
    if (!od.pending(BASE) || !od.clientId(BASE) || !fs.existsSync(path.join(BASE, 'onedrive.bin'))) return;
    odTokens = odTokens || new od.Tokens(BASE); odGraph = odGraph || new od.Graph(odTokens);
    const n = (title, body, file) => { if (!Notification.isSupported()) return; const x = new Notification({ title, body, icon: iconOf('tapeo') }); if (file) x.on('click', () => shell.showItemInFolder(file)); x.show(); };
    try { const r = await od.settleAll(BASE, odGraph, { notify: n }); if (Object.keys(r).length) log('OneDrive: nachgeholt', JSON.stringify(r)); }
    catch (e) { log('OneDrive: nachholen', e.message); }
  };
  setTimeout(odSettle, +(process.env.TAPEO_TEST_SETTLE_FIRST || 20000));
  setInterval(odSettle, +(process.env.TAPEO_TEST_SETTLE_EVERY || 5 * 60e3));
}

// ---------- Emoji-Fenster ----------
async function runEmoji() {
  // Ein zweites Meta + . schließt das offene Fenster wieder (wie unter Windows).
  if (!app.requestSingleInstanceLock()) return app.quit();
  await app.whenReady();
  Menu.setApplicationMenu(null);
  const { screen, clipboard } = require('electron');
  const inject = require('./inject');
  const recentFile = path.join(BASE, 'emoji-recent.json');
  let recent = []; try { recent = JSON.parse(fs.readFileSync(recentFile, 'utf8')); } catch {}
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'emoji', 'data.json'), 'utf8'));
  const W = 380, H = 440;
  const opt = { width: W, height: H, minWidth: 300, minHeight: 260, frame: false, resizable: true, alwaysOnTop: true, skipTaskbar: true, show: false, title: 'Emoji', icon: iconOf('tapeo'),
    backgroundColor: '#f6f3ec', webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'emoji', 'preload.js') } };
  // Unter X11 am Mauszeiger, unter Wayland setzt die Oberfläche das Fenster selbst.
  if (!desk.wayland()) {
    try {
      const p = screen.getCursorScreenPoint(), a = screen.getDisplayNearestPoint(p).workArea;
      opt.x = Math.max(a.x, Math.min(p.x - W / 2, a.x + a.width - W)); opt.y = Math.max(a.y, Math.min(p.y + 16, a.y + a.height - H));
    } catch {}
  }
  const win = new BrowserWindow(opt);
  let busy = false;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  ipcMain.handle('emoji-data', () => ({ groups: data.groups, list: data.list, recent, ...i18n.emojiPack() }));
  ipcMain.on('emoji-ready', () => { win.show(); win.focus(); });
  // Immer hart beenden: ein hängender Rest-Prozess hielt die Einzelinstanz, und Meta + . ging danach nie wieder.
  const bye = () => { log('Emoji-Fenster zu'); setTimeout(() => app.exit(0), 50); };
  ipcMain.handle('emoji-close', bye);
  const bar = require('./emojichrome').wire(() => win, { base: BASE, onClose: bye });
  bar.attach(win);
  ipcMain.handle('emoji-pick', async (_e, ch) => {
    if (busy || typeof ch !== 'string' || ch.length > 32) return;
    busy = true;
    const keep = bar.pinned();
    if (!keep) setTimeout(() => { log('Emoji: Zeitgrenze, beende'); app.exit(0); }, 12000);
    recent = [ch, ...recent.filter(x => x !== ch)].slice(0, 24);
    try { fs.writeFileSync(recentFile, JSON.stringify(recent)); } catch {}
    // Fenster weg, damit das vorige Fenster den Fokus zurückbekommt, dann dort einfügen.
    win.hide();
    await new Promise(ok => setTimeout(ok, desk.wayland() ? 250 : 120));
    const how = await inject.insert(ch, BASE);
    log('Emoji', how);
    if (process.env.TAPEO_TEST_EMOJI_OUT) fs.writeFileSync(process.env.TAPEO_TEST_EMOJI_OUT, JSON.stringify({ ch, how, clip: await clipboard.readText() }));
    if (how === 'clipboard' && Notification.isSupported() && !process.env.TAPEO_TEST_EMOJI_OUT) {
      new Notification({ title: tr('{0} kopiert', ch), body: tr('Mit Strg+V einfügen. Direkt einfügen braucht die Erlaubnis für Tastatureingaben.'), icon: iconOf('tapeo') }).show();
      await new Promise(ok => setTimeout(ok, 400));
    }
    // Angepinnt: offen bleiben und wieder zeigen, ohne den Fokus zu nehmen.
    if (keep) { busy = false; win.showInactive(); return; }
    bye();
  });
  win.on('blur', () => { if (!busy && !bar.pinned()) bye(); });
  win.on('closed', () => { if (!busy) bye(); });
  // Zweites Meta + . schließt (auch wenn gerade noch eingefügt wird: dann ist es ohnehin vorbei).
  app.on('second-instance', () => bye());
  systheme.apply(win);
  win.loadFile(path.join(__dirname, 'emoji', 'picker.html'));
}

async function runDiag() {
  await app.whenReady();
  const tools = ['bluetoothctl', 'nmcli', 'kscreen-doctor', 'xrandr', 'plasma-apply-colorscheme', 'flatpak', 'wine', 'tesseract', 'numlockx', 'xdotool', 'wtype', 'wl-copy', 'wl-paste', 'pactl', 'wpctl', 'gdbus', 'dbus-send', 'pkexec', 'systemd-run', 'xdg-mime', 'gio', 'gsettings',
    'kwriteconfig6', 'qdbus6', 'spectacle', 'plasma-emojier', 'flameshot', 'gnome-screenshot', 'xfce4-screenshooter', 'journalctl', 'xdg-user-dirs-update'];
  const safe = f => { try { return f(); } catch (e) { return { error: e.message }; } };
  const out = {
    version: app.getVersion(), desktop: desk.names() || '(leer)', session: desk.wayland() ? 'wayland' : 'x11', kde: desk.kde(), gnome: desk.gnome(),
    platform: app.commandLine.getSwitchValue('ozone-platform') || process.env.ELECTRON_OZONE_PLATFORM_HINT || 'auto',
    tray: await desk.trayOk(), clip: safe(() => comfort.clipInfo()), emoji: safe(() => emojikey.info()), snip: safe(() => snip.info()), numlock: safe(() => numlock.info()),
    tasks: safe(() => tasks.info()), wake: safe(() => wake.info()), evening: safe(() => evening.info()), trash: safe(() => trash.info()), ocr: safe(() => ocr.info()),
    deskdir: safe(() => deskdir.info(BASE)), install: process.env.APPIMAGE ? 'appimage' : (safe(() => updater.pkgKind()) || 'dev'),
    fuse2: fuseOk(), usernsBlocked: usernsBlocked(), sandbox: !app.commandLine.hasSwitch('no-sandbox'),
    tools: Object.fromEntries(tools.map(t => [t, desk.has(t)])),
  };
  process.stdout.write(JSON.stringify(out, null, 1) + '\n');
  app.exit(0);
}

async function runSelftest() {
  await app.whenReady();
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(BASE, 'config.json'), 'utf8')); } catch {}
  const only = SELFTEST.includes('=') ? SELFTEST.split('=')[1].split(',').filter(Boolean) : [];
  let r; try { r = await require('./selftest').run({ only, cfg, base: BASE }); }
  catch (e) { r = { ok: false, error: e.stack || e.message }; process.stdout.write('FEHLER ' + e.message + '\n'); }
  process.stdout.write('SELFTEST ' + JSON.stringify(r) + '\n');
  app.exit(r.ok ? 0 : 1);
}

if (SELFTEST) runSelftest(); else if (DIAG) runDiag(); else if (ME) runApp(); else if (EMOJI) runEmoji(); else if (!APP_ID) runLauncher();

// FUSE 2 für AppImages (Typ 2 braucht fusermount und libfuse.so.2); ohne entpackt die Laufzeit sich selbst.
function usernsBlocked() {
  try { if (fs.readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1') return true; } catch {}
  try { if (fs.readFileSync('/proc/sys/kernel/unprivileged_userns_clone', 'utf8').trim() === '0') return true; } catch {}
  return false;
}
function fuseOk() {
  const has = f => { try { fs.accessSync(f); return true; } catch { return false; } };
  const lib = ['/usr/lib/libfuse.so.2', '/usr/lib64/libfuse.so.2', '/lib/x86_64-linux-gnu/libfuse.so.2', '/usr/lib/x86_64-linux-gnu/libfuse.so.2'].some(has);
  const fm = (process.env.PATH || '/usr/bin').split(':').some(d => has(path.join(d, 'fusermount')));
  return has('/dev/fuse') && lib && fm;
}
