// Test: Kopiertes landet auch in der zweiten Zwischenablage (X11-Weg), Markiertes überschreibt nichts.
// Aufruf: TAPEO_TEST_CLIPMODE=x11 xvfb-run -a npx electron test/clip.js --no-sandbox
// Achtung: Electron setzt beim eigenen Kopieren beide Zwischenablagen; die Gegenprobe mit einem fremden
// X11-Programm (Kopieren dort → Mittelklick liefert es) lief am 23.11.2026 von Hand.
const { app, clipboard } = require('electron');
app.setPath('userData', (process.env.TAPEO_TEST_HOME || '/tmp/tapeo-clip') + '/helper');
require('../src/log').init(process.env.TAPEO_TEST_HOME || '/tmp/tapeo-clip', 'cliptest');
const comfort = require('../src/comfort');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
app.whenReady().then(async () => {
  let fail = 0; const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };
  await clipboard.selection.writeText('alt');
  await comfort.startClip();
  await clipboard.writeText('kopiert'); await wait(1200);
  check(await clipboard.selection.readText() === 'kopiert', 'Kopiertes gilt auch für den Mittelklick');
  await clipboard.selection.writeText('markiert'); await wait(1200);
  check(await clipboard.readText() === 'kopiert', 'Markieren überschreibt das Kopierte nicht');
  comfort.stopClip();
  app.exit(fail ? 1 : 0);
});
