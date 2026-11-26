// Programme und Updates ohne tapaint.app: nachgestellter Download-Server (wie src/download.js).
// Prüft: tapeo ersetzt sein eigenes AppImage (Größe/Prüfsumme, ausführbar), falsche Prüfsumme lässt alles stehen,
// tapaint wird in ~/Applications installiert und die Kachel-Starter zeigen darauf.
// Aufruf: xvfb-run -a node test/update.mjs   (im Container zusätzlich NO_SANDBOX=1)
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const electron = createRequire(import.meta.url)('electron');
const flags = process.env.NO_SANDBOX ? ['--no-sandbox'] : [];
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(200); } return false; };
let fail = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };

const NEW_TAPEO = Buffer.from('#!/bin/sh\necho neue tapeo-Fassung\n' + 'x'.repeat(300000));
const TAPAINT = Buffer.from('#!/bin/sh\necho tapaint\n' + 'y'.repeat(200000));
const DEB = Buffer.from('!<arch>\ndebian-binary ' + 'z'.repeat(150000));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
let badSum = false;
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  const json = o => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/download/info') {
    if (u.searchParams.get('app') === 'tapeo') return json({ version: '0.1.999', size: NEW_TAPEO.length, sha256: badSum ? 'a'.repeat(64) : sha(NEW_TAPEO), file: '/download/tapeo-x86_64.AppImage' });
    if (u.searchParams.get('app') === 'tapeo-deb') return json({ version: '0.1.999', size: DEB.length, sha256: sha(DEB), file: '/download/tapeo-amd64.deb' });
    return json({ version: '0.1.77', size: TAPAINT.length, sha256: sha(TAPAINT), file: '/download/tapaint-x86_64.AppImage' });
  }
  const body = u.pathname === '/download/tapeo-x86_64.AppImage' ? NEW_TAPEO : u.pathname === '/download/tapaint-x86_64.AppImage' ? TAPAINT : u.pathname === '/download/tapeo-amd64.deb' ? DEB : null;
  if (!body) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-length': body.length }); r.end(body);
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const BASEURL = `http://127.0.0.1:${srv.address().port}`;

async function round(name, extraEnv) {
  const home = mkdtempSync(join(tmpdir(), 'tapeo-upd-'));
  mkdirSync(join(home, 'cfg'), { recursive: true });
  writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true, tray: false, desktop: ['tapaint'] }));
  const me = join(home, 'bin', 'tapeo-x86_64.AppImage');
  mkdirSync(dirname(me), { recursive: true });
  writeFileSync(me, 'alte Fassung', { mode: 0o755 });
  const env = { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_UPDATE_BASE: BASEURL, APPIMAGE: me, ...extraEnv,
    TAPEO_TEST_APPS: JSON.stringify([{ id: 'word', name: 'Word', url: BASEURL + '/w', sync: true }, { id: 'tapaint', name: 'tapaint', url: BASEURL + '/p', sync: false }]) };
  const p = spawn(electron, [root, ...flags], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  return { home, me, p };
}

// 1. Automatisch: tapeo ersetzt sich, tapaint wird installiert.
{
  const { home, me, p } = await round('auto', { TAPEO_TEST_INSTALL: 'tapaint' });
  check(await until(() => existsSync(me) && readFileSync(me).equals(NEW_TAPEO)), 'tapeo-AppImage durch die neue Fassung ersetzt');
  check(existsSync(me) && (statSync(me).mode & 0o111) !== 0, 'neue Fassung ist ausführbar');
  const tp = join(home, 'data', 'Applications', 'tapaint-x86_64.AppImage');
  check(await until(() => existsSync(tp) && readFileSync(tp).equals(TAPAINT)), 'tapaint in Applications installiert');
  check((statSync(tp).mode & 0o111) !== 0, 'tapaint ist ausführbar');
  const inst = JSON.parse(readFileSync(join(home, 'cfg', 'installed.json'), 'utf8'));
  check(inst.tapaint && inst.tapaint.version === '0.1.77', 'installed.json kennt die tapaint-Version');
  const st = join(home, 'data', 'applications', 'tapeo-tapaint.desktop');
  check(await until(() => existsSync(st) && readFileSync(st, 'utf8').includes('Exec="' + tp + '"')), 'Starter der Kachel zeigt auf das Programm');
  const s = existsSync(st) ? readFileSync(st, 'utf8') : '';
  check(/StartupWMClass=tapaint\n/.test(s) && /NoDisplay=true/.test(s), 'Starter mit tapaint-Fensterklasse, nicht doppelt im Startmenü');
  const d = join(home, 'data', 'Desktop', 'tapeo-tapaint.desktop');
  check(existsSync(d) && readFileSync(d, 'utf8').includes('Exec="' + tp + '"') && !/NoDisplay/.test(readFileSync(d, 'utf8')), 'Schreibtisch-Symbol startet das Programm');
  p.kill(); await wait(500);
}

// 2. Falsche Prüfsumme: nichts wird ersetzt, keine Reste.
{
  badSum = true;
  const { me, p } = await round('bad', {});
  await wait(6000);
  check(readFileSync(me, 'utf8') === 'alte Fassung', 'falsche Prüfsumme: altes AppImage bleibt');
  check(!existsSync(join(dirname(me), '.tapeo-x86_64.AppImage.part')), 'keine halbe Datei liegen geblieben');
  p.kill(); await wait(500);
  badSum = false;
}

// 3. Automatische Updates aus: nur suchen, nichts laden.
{
  const home = mkdtempSync(join(tmpdir(), 'tapeo-upd-'));
  mkdirSync(join(home, 'cfg'), { recursive: true });
  writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true, tray: false, autoUpdate: false }));
  const me = join(home, 'tapeo.AppImage'); writeFileSync(me, 'alte Fassung', { mode: 0o755 });
  const p = spawn(electron, [root, ...flags], { env: { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_UPDATE_BASE: BASEURL, APPIMAGE: me, TAPEO_NO_INTEGRATE: '1' }, stdio: ['ignore', 'inherit', 'inherit'] });
  await wait(6000);
  check(readFileSync(me, 'utf8') === 'alte Fassung', 'ohne automatische Updates bleibt die Fassung');
  p.kill();
}

// 4. Als Paket installiert: nichts von selbst; auf Wunsch wird das Paket geladen, geprüft und der Paketverwaltung übergeben.
{
  const home = mkdtempSync(join(tmpdir(), 'tapeo-upd-'));
  mkdirSync(join(home, 'cfg'), { recursive: true });
  writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true, tray: false }));
  const inst = join(home, 'install.sh'), got = join(home, 'got.txt');
  writeFileSync(inst, `#!/bin/sh\nsha256sum "$1" > "${got}.tmp" && mv "${got}.tmp" "${got}"\n`, { mode: 0o755 }); /* erst fertig schreiben, dann umbenennen: sonst las der Test manchmal eine leere Datei */
  const env = { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_UPDATE_BASE: BASEURL, TAPEO_NO_INTEGRATE: '1', TAPEO_TEST_PKG: 'deb', TAPEO_TEST_PKG_CMD: inst };
  delete env.APPIMAGE;
  let p = spawn(electron, [root, ...flags], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  await wait(6000);
  check(!existsSync(got) && !existsSync(join(home, 'cfg', 'pkg')), 'Paket: von selbst wird nichts geladen oder eingespielt');
  p.kill(); await wait(500);
  p = spawn(electron, [root, ...flags], { env: { ...env, TAPEO_TEST_INSTALL: 'tapeo' }, stdio: ['ignore', 'inherit', 'inherit'] });
  check(await until(() => existsSync(got)), 'Paket: Paketverwaltung wurde mit der Datei aufgerufen');
  const line = existsSync(got) ? readFileSync(got, 'utf8') : '';
  check(line.startsWith(sha(DEB)) && line.trim().endsWith(join('cfg', 'pkg', 'tapeo-amd64.deb')), 'Paket: richtige Datei, Prüfsumme stimmt');
  p.kill();
}

srv.close();
console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
process.exit(fail ? 1 : 0);
