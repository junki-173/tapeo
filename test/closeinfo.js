// Hinweis „Wird im Hintergrund gespeichert“ (src/closeinfo.js): eigenes Fenster über der Stelle des geschlossenen
// Office-Fensters, „Nicht wieder erinnern“ setzt die Marke, danach kommt er nicht wieder; ohne Haken beim nächsten Start
// wieder. Wann er kommt (nur beim Schließen mit ungespeicherten Änderungen), prüft test/onedrive-close.mjs.
// Aufruf: xvfb-run -a electron test/closeinfo.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'closeinfo-'));
process.env.TAPEO_TEST_HOME = base; process.env.TAPEO_TEST_CLOSEINFO = '1';
const closeinfo = require('../src/closeinfo');
let fail = 0; const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
app.on('window-all-closed', () => {}); // der Test schließt selbst
app.whenReady().then(async () => {
  const parent = new BrowserWindow({ width: 900, height: 700, show: true });
  await parent.loadURL('data:text/html,<title>Dokument</title>');
  const near = parent.getBounds();
  parent.hide(); // so wie das Office-Fenster beim Kreuz
  let pop = closeinfo.show(base, near);
  check(!!pop, 'Hinweis erscheint');
  await new Promise(r => pop.webContents.once('did-finish-load', r));
  const txt = await pop.webContents.executeJavaScript('document.body.innerText');
  check(/im Hintergrund gespeichert/.test(txt) && /noch unterwegs/.test(txt) && /Nicht wieder erinnern/.test(txt) && /gleich wieder öffnen/.test(txt) && txt.length < 440, 'kurzer Text mit Haken „Nicht wieder erinnern“ (' + txt.length + ' Zeichen)');
  check(pop.isVisible() && !pop.getParentWindow(), 'eigenes Fenster, sichtbar, obwohl das Dokument-Fenster versteckt ist');
  const b = pop.getBounds();
  check(Math.abs(b.x + b.width / 2 - (near.x + near.width / 2)) < 40, 'mittig über der Stelle des geschlossenen Fensters');
  parent.destroy(); await wait(300);
  check(!pop.isDestroyed(), 'bleibt stehen, wenn das Dokument-Fenster ganz zugeht');
  check(closeinfo.show(base, near) === null, 'zweites Mal im selben Start: nicht noch einmal');
  // ohne Haken schließen
  pop.webContents.executeJavaScript("setTimeout(() => document.getElementById('ok').click(), 0); 1");
  await wait(400);
  check(pop.isDestroyed(), '„Verstanden“ schließt den Hinweis');
  check(!closeinfo.off(base), 'ohne Haken: beim nächsten Start wieder');
  // nächster Start (Modul neu laden), mit Haken
  delete require.cache[require.resolve('../src/closeinfo')];
  const ci2 = require('../src/closeinfo');
  pop = ci2.show(base, near);
  check(!!pop, 'nächster Start: Hinweis wieder da');
  await new Promise(r => pop.webContents.once('did-finish-load', r));
  pop.webContents.executeJavaScript("setTimeout(() => { document.getElementById('never').click(); document.getElementById('ok').click(); }, 0); 1");
  await wait(400);
  check(pop.isDestroyed() && ci2.off(base), 'mit Haken: Marke gesetzt');
  delete require.cache[require.resolve('../src/closeinfo')];
  check(require('../src/closeinfo').show(base, near) === null, 'danach nie wieder');
  console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
  app.exit(fail ? 1 : 0);
});
