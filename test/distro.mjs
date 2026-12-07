// Prüft ein installiertes tapeo (Paket oder AppImage) auf einer echten Distribution, ohne Microsoft-Konto und ohne
// node: läuft mit der Electron-Laufzeit von tapeo selbst.
//   ELECTRON_RUN_AS_NODE=1 /opt/Tapeo/tapeo test/distro.mjs /usr/bin/tapeo [name]
// Erwartet DISPLAY (Xvfb) und, wenn vorhanden, eine D-Bus-Sitzung. Schreibt am Ende eine Zeile
// "RESULT {json}" und endet mit 0 (alles gut) oder 1.
//
// Checks an installed tapeo on a real distribution: launcher starts with and without the Chromium sandbox,
// writes its starters, an app window loads a page, tapaint tile is there. Prints "RESULT {json}".
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = process.argv[2] || 'tapeo';
// Zusätzliche Schalter, z. B. --ozone-platform=headless auf Systemen ohne Xvfb (AlmaLinux 10).
const EXTRA = (process.env.DISTRO_FLAGS || '').split(' ').filter(Boolean);
const name = process.argv[3] || '';
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(250); } return false; };
const res = { name, bin, checks: {}, notes: [] };
let fail = 0;
const check = (ok, what) => { res.checks[what] = !!ok; console.log((ok ? 'ok     ' : 'FEHLER ') + what); if (!ok) fail++; return ok; };

const seen = [];
const srv = http.createServer((q, r) => { seen.push(q.url); r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>Dokument</title><p>ok</p>'); });
await new Promise(ok => srv.listen(0, 'localhost', ok));
const port = srv.address().port;

function envFor(home) {
  mkdirSync(join(home, 'cfg'), { recursive: true });
  writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true }));
  const e = { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_TEST_DOMAINS: 'localhost', TAPEO_LANG: 'en',
    TAPEO_TEST_APPS: JSON.stringify([
      { id: 'word', name: 'Word', url: `http://localhost:${port}/word`, sync: true },
      { id: 'tapaint', name: 'Tapaint', url: `http://localhost:${port}/tapaint`, sync: false },
    ]) };
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}
const logs = [];
function run(env, args) {
  const p = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = d => { const s = String(d); logs.push(s); if (logs.length > 400) logs.shift(); };
  p.stdout.on('data', keep); p.stderr.on('data', keep);
  return p;
}
const stop = async p => { if (!p || p.exitCode !== null) return; p.kill('SIGTERM'); if (!await until(() => p.exitCode !== null, 8000)) p.kill('SIGKILL'); };

// 1. Mit Sandbox (so, wie es auf dem Desktop startet). Klappt das nicht, mit --no-sandbox, damit der Rest geprüft wird.
async function launch(flags) {
  const home = mkdtempSync(join(tmpdir(), 'tapeo-distro-'));
  const env = envFor(home);
  const p = run(env, [...flags, ...EXTRA]);
  const desk = join(home, 'data', 'applications', 'tapeo.desktop');
  const ok = await until(() => existsSync(desk) || p.exitCode !== null);
  await wait(2500);
  // Das AppImage-Startskript von electron-builder hängt selbst --no-sandbox an, wenn die Sandbox nicht geht:
  // darum an der echten Befehlszeile ablesen, ob sie läuft (und nicht nur, ob tapeo startet).
  let cmd = ''; try { cmd = readFileSync(`/proc/${p.pid}/cmdline`, 'utf8'); } catch {}
  return { p, home, env, ok: ok && existsSync(desk) && p.exitCode === null, noSandbox: cmd.includes('--no-sandbox') };
}
let L = await launch([]);
res.sandbox = L.ok && !L.noSandbox;
if (L.ok && L.noSandbox) res.notes.push('Startskript hat selbst --no-sandbox gesetzt');
if (!L.ok) {
  const tail = logs.join('').split('\n').filter(Boolean).slice(-6).join(' | ');
  res.notes.push('ohne --no-sandbox: ' + (tail || 'Exit ' + L.p.exitCode).slice(0, 400));
  await stop(L.p);
  L = await launch(['--no-sandbox']);
}
const flags = L.noSandbox || res.sandbox ? [] : ['--no-sandbox'];
check(L.ok, 'Launcher startet und läuft');
const appDir = join(L.home, 'data', 'applications');
const td = existsSync(join(appDir, 'tapeo.desktop')) ? readFileSync(join(appDir, 'tapeo.desktop'), 'utf8') : '';
check(/^GenericName=Desktop Linux Enhancement Suite$/m.test(td) && /^Categories=Utility;$/m.test(td), 'Starter tapeo.desktop mit Suite-Namen');
check(existsSync(join(appDir, 'tapeo-word.desktop')) && existsSync(join(appDir, 'tapeo-tapaint.desktop')), 'Starter für Word und tapaint');
let icons = []; try { icons = readdirSync(join(L.home, 'data', 'icons', 'hicolor', '256x256', 'apps')); } catch {}
check(icons.some(f => /^tapeo-\d+\.png$/.test(f)), 'Symbole kopiert');

// 2. App-Betrieb: eigener Prozess lädt seine Seite.
const word = run(L.env, ['--tapeo-app=word', '--class=tapeo-word', ...flags, ...EXTRA]);
check(await until(() => seen.includes('/word')), 'App-Fenster (Word) lädt seine Seite');
const paint = run(L.env, ['--tapeo-app=tapaint', '--class=tapeo-tapaint', ...flags, ...EXTRA]);
check(await until(() => seen.includes('/tapaint')), 'App-Fenster (tapaint) lädt seine Seite');
await wait(1000);
check(L.p.exitCode === null, 'Launcher läuft danach weiter');
await stop(word); await stop(paint); await stop(L.p);

// Was die Umgebung kann (für die Übersicht).
const has = c => { try { return !!process.env.PATH.split(':').find(d => existsSync(join(d, c))); } catch { return false; } };
res.tools = Object.fromEntries(['xdotool', 'wtype', 'wl-copy', 'pactl', 'wpctl', 'gdbus', 'pkexec', 'systemd-run', 'xdg-mime', 'gio', 'kwriteconfig6', 'gsettings'].map(c => [c, has(c)]));
try { res.os = (readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]*)/m) || [])[1]; } catch {}
res.ok = !fail;
if (fail) console.log(logs.join('').split('\n').filter(Boolean).slice(-30).join('\n'));
console.log('RESULT ' + JSON.stringify(res));
srv.close();
process.exit(fail ? 1 : 0);
