// Prüft ohne Microsoft-Konto: Start beider Betriebsarten, Starter/Symbole,
// geteilte Anmeldung zwischen zwei App-Prozessen, Abmelden für alle.
// Aufruf: xvfb-run -a node test/smoke.mjs   (im Container zusätzlich NO_SANDBOX=1)
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const electron = createRequire(import.meta.url)('electron');
const home = mkdtempSync(join(tmpdir(), 'tapeo-test-'));
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
mkdirSync(join(home, 'cfg'), { recursive: true });
writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true }));
const seen = [];
const srv = http.createServer((q, r) => {
  seen.push({ url: q.url, cookie: q.headers.cookie || '' });
  const h = { 'content-type': 'text/html' };
  if (q.url === '/login') h['set-cookie'] = ['TAPEO_TEST_AUTH=geheim; Max-Age=3600; Path=/; HttpOnly', 'sitzung=nur-sitzung; Path=/'];
  r.writeHead(200, h); r.end('<title>Dokument</title><p>ok</p>');
});
await new Promise(ok => srv.listen(0, 'localhost', ok));
const port = srv.address().port;
const env = { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_TEST_DOMAINS: 'localhost',
  TAPEO_TEST_APPS: JSON.stringify([
    { id: 'word', name: 'Word', url: `http://localhost:${port}/login`, sync: true },
    { id: 'excel', name: 'Excel', url: `http://localhost:${port}/app`, sync: true },
    { id: 'tapaint', name: 'tapaint', url: `http://localhost:${port}/fremd`, sync: false },
  ]) };
const flags = process.env.NO_SANDBOX ? ['--no-sandbox'] : [];
const run = (...a) => spawn(electron, [root, ...a, ...flags], { env, stdio: ['ignore', 'inherit', 'inherit'] });
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(200); } return false; };
const last = u => seen.filter(s => s.url === u).pop();
let fail = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };

// 1. Launcher startet, legt Starter und Symbole an.
const launcher = run();
check(await until(() => existsSync(join(home, 'data', 'applications', 'tapeo-word.desktop'))), 'Launcher legt Starter an');
const d = existsSync(join(home, 'data', 'applications', 'tapeo-word.desktop')) ? readFileSync(join(home, 'data', 'applications', 'tapeo-word.desktop'), 'utf8') : '';
check(/--tapeo-app=word --class=tapeo-word/.test(d) && /StartupWMClass=tapeo-word/.test(d) && /Icon=\/.*tapeo-word-\d+\.png/.test(d), 'Starter hat eigene Kennung und eigenes Symbol');
check(/MimeType=application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document;/.test(d) && / %F$/m.test(d), 'Word-Starter nimmt Office-Dateien an');
check(readdirSync(join(home, 'data', 'icons', 'hicolor', '256x256', 'apps')).some(f => /^tapeo-word-\d+\.png$/.test(f)), 'Symbol kopiert');
await wait(1500);
if (process.env.SHOT) { try { execFileSync('import', ['-window', 'root', process.env.SHOT]); } catch {} }
check(launcher.exitCode === null, 'Launcher läuft weiter');

// 2. "Word" meldet an, "Excel" (anderer Prozess, anderes Profil) ist danach auch angemeldet.
const word = run('--tapeo-app=word', '--class=tapeo-word');
check(await until(() => last('/login')), 'Word lädt die Anmeldeseite');
check(await until(() => existsSync(join(home, 'cfg', 'session.bin'))), 'gemeinsame Anmeldedatei entsteht');
const excel = run('--tapeo-app=excel', '--class=tapeo-excel');
check(await until(() => last('/app')), 'Excel startet');
check(/TAPEO_TEST_AUTH=geheim/.test(last('/app')?.cookie || ''), 'Excel ist ohne eigenen Login angemeldet');
check(/sitzung=nur-sitzung/.test(last('/app')?.cookie || ''), 'auch Sitzungs-Cookies kommen an');

// 3. Fremde App (ohne sync) bekommt die Anmeldung nicht.
const other = run('--tapeo-app=tapaint', '--class=tapeo-tapaint');
check(await until(() => last('/fremd')), 'dritte App startet');
check(!(last('/fremd')?.cookie || '').includes('TAPEO_TEST_AUTH'), 'App ohne sync bekommt keine Anmelde-Cookies');

// 4. Zweiter Start derselben App öffnet ein weiteres Fenster im selben Prozess.
const n = seen.filter(s => s.url === '/app').length;
const again = run('--tapeo-app=excel', '--class=tapeo-excel');
check(await until(() => seen.filter(s => s.url === '/app').length > n), 'zweiter Start öffnet ein weiteres Fenster');
check(await until(() => again.exitCode !== null), 'zweiter Prozess beendet sich');

// 5. Abmelden: laufendes Excel lädt neu und hat keine Anmeldung mehr.
const m = seen.filter(s => s.url === '/app').length;
execFileSync(electron, [join(root, 'test', 'logout.js'), ...flags], { env, stdio: 'ignore' });
check(await until(() => seen.filter(s => s.url === '/app').length > m), 'Excel lädt nach dem Abmelden neu');
check(!(last('/app')?.cookie || '').includes('TAPEO_TEST_AUTH'), 'Excel ist abgemeldet');

for (const p of [launcher, word, excel, other]) p.kill();
srv.close();
console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
process.exit(fail ? 1 : 0);
