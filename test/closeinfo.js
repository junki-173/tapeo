// Hinweis „Office-Fenster schließen“ (src/closeinfo.js): erscheint über dem Fenster, „Nicht wieder erinnern“ setzt die
// Marke, danach kommt er nicht wieder; ohne Haken kommt er beim nächsten Start wieder. Aufruf: xvfb-run -a electron test/closeinfo.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'closeinfo-'));
process.env.TAPEO_TEST_HOME = base; process.env.TAPEO_TEST_CLOSEINFO = '1';
const closeinfo = require('../src/closeinfo');
let fail = 0; const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const parent = new BrowserWindow({ width: 900, height: 700, show: true });
  await parent.loadURL('data:text/html,<title>Dokument</title>');
  let pop = closeinfo.show(base, parent);
  check(!!pop, 'Hinweis erscheint');
  await new Promise(r => pop.webContents.once('did-finish-load', r));
  const txt = await pop.webContents.executeJavaScript('document.body.innerText');
  check(/einfach schließen/.test(txt) && /Nicht wieder erinnern/.test(txt) && /gleich wieder öffnen/.test(txt) && txt.length < 420, 'kurzer Text mit Haken „Nicht wieder erinnern“ (' + txt.length + ' Zeichen)');
  check(closeinfo.show(base, parent) === null, 'zweites Mal im selben Start: nicht noch einmal');
  // ohne Haken schließen
  pop.webContents.executeJavaScript("setTimeout(() => document.getElementById('ok').click(), 0); 1");
  await wait(400);
  check(pop.isDestroyed(), '„Verstanden“ schließt den Hinweis');
  check(!closeinfo.off(base), 'ohne Haken: beim nächsten Start wieder');
  // nächster Start (Modul neu laden), mit Haken
  delete require.cache[require.resolve('../src/closeinfo')];
  const ci2 = require('../src/closeinfo');
  pop = ci2.show(base, parent);
  check(!!pop, 'nächster Start: Hinweis wieder da');
  await new Promise(r => pop.webContents.once('did-finish-load', r));
  pop.webContents.executeJavaScript("setTimeout(() => { document.getElementById('never').click(); document.getElementById('ok').click(); }, 0); 1");
  await wait(400);
  check(pop.isDestroyed() && ci2.off(base), 'mit Haken: Marke gesetzt');
  delete require.cache[require.resolve('../src/closeinfo')];
  check(require('../src/closeinfo').show(base, parent) === null, 'danach nie wieder');
  // Fenster darunter geht zu → Hinweis geht mit
  fs.unlinkSync(path.join(base, 'close-info-off'));
  delete require.cache[require.resolve('../src/closeinfo')];
  pop = require('../src/closeinfo').show(base, parent);
  await new Promise(r => pop.webContents.once('did-finish-load', r));
  parent.hide(); await wait(300);
  check(pop.isDestroyed(), 'Dokument-Fenster weg (Kreuz) → Hinweis geht mit');
  console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
  app.exit(fail ? 1 : 0);
});
