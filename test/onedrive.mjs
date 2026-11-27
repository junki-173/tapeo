// Lokale Office-Datei per Doppelklick: Anmeldung (PKCE), Hochladen, Zurückholen, Konflikt, Aufräumen.
// Nachgestellte Microsoft-Anmeldung und Graph auf 127.0.0.1. Aufruf: xvfb-run -a node test/onedrive.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const electron = createRequire(import.meta.url)('electron');
const home = mkdtempSync(join(tmpdir(), 'tapeo-od-'));
mkdirSync(join(home, 'cfg'), { recursive: true }); mkdirSync(join(home, 'docs'), { recursive: true }); mkdirSync(join(home, 'saved'), { recursive: true });
writeFileSync(join(home, 'cfg', 'config.json'), JSON.stringify({ welcomed: true }));
const doc = join(home, 'docs', 'Brief an Oma.docx');
writeFileSync(doc, 'Fassung 1');

const seen = []; let content = null, cTag = 'c1', closeNow = false, challenge = null, uploads = 0, deleted = [];
let validAT = 'AT', refreshOk = true, logins = 0, refreshes = 0, dlNow = false;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://127.0.0.1'); seen.push(q.method + ' ' + u.pathname);
  const body = await new Promise(ok => { const b = []; q.on('data', d => b.push(d)); q.on('end', () => ok(Buffer.concat(b))); });
  const json = (o, st = 200) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/auth/authorize') {
    logins++;
    challenge = u.searchParams.get('code_challenge');
    r.writeHead(302, { location: `http://localhost/?code=abc&state=${u.searchParams.get('state')}` }); return r.end();
  }
  if (u.pathname === '/auth/token') {
    const p = new URLSearchParams(body.toString());
    if (p.get('grant_type') === 'refresh_token') { refreshes++; return refreshOk && p.get('refresh_token') === 'RT' ? json({ access_token: validAT, refresh_token: 'RT', expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400); }
    const ok = p.get('grant_type') === 'authorization_code' && crypto.createHash('sha256').update(p.get('code_verifier')).digest('base64url') === challenge;
    return ok ? json({ access_token: validAT, refresh_token: 'RT', expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
  }
  if (!u.pathname.startsWith('/g/')) {
    if (u.pathname === '/doc') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<title>Brief an Oma.docx</title><script>let d=0;setInterval(async()=>{const t=await (await fetch("/close")).text();if(t==="1")window.close();if(t==="dl"&&!d){d=1;const w=window.open("/dl");setTimeout(()=>w&&w.close(),200)}},300)</script>'); }
    if (u.pathname === '/close') { r.writeHead(200); return r.end(closeNow ? '1' : dlNow ? 'dl' : '0'); }
    // „Kopie herunterladen“: Office öffnet dafür ein Fenster, das nur den Download liefert.
    // Wie bei Office: der Server braucht etwas, die Seite schließt das Fenster vorher schon wieder.
    if (u.pathname === '/dl') { await new Promise(ok => setTimeout(ok, 1500)); r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="Kopie.docx"' }); return r.end('Kopie aus Word'); }
    r.writeHead(404); return r.end();
  }
  if (q.headers.authorization !== 'Bearer ' + validAT) return json({ error: { message: 'unauth' } }, 401);
  const g = u.pathname.slice(2);
  const item = () => ({ id: 'I1', name: 'Brief an Oma.docx', cTag, size: content.length, webUrl: `http://127.0.0.1:${port}/doc`, parentReference: { id: 'F1' } });
  if (q.method === 'PUT' && g.startsWith('/me/drive/root:/Tapeo/') && g.endsWith(':/content')) { uploads++; content = body; return json(item(), 201); }
  if (q.method === 'GET' && g === '/me/drive/items/I1') return json(item());
  if (q.method === 'GET' && g === '/me/drive/items/I1/content') { r.writeHead(200); return r.end(content); }
  if (q.method === 'GET' && g === '/me/drive/items/F1/children') return json({ value: [item()] });
  if (q.method === 'DELETE') { deleted.push(g); r.writeHead(204); return r.end(); }
  json({ error: { message: 'unbekannt ' + g } }, 404);
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const port = srv.address().port;
const env = { ...process.env, TAPEO_TEST_HOME: join(home, 'cfg'), TAPEO_TEST_DATA: join(home, 'data'), TAPEO_TEST_DOMAINS: '127.0.0.1', TAPEO_PLAIN: '1',
  TAPEO_TEST_MSLOGIN: `http://127.0.0.1:${port}/auth`, TAPEO_TEST_GRAPH: `http://127.0.0.1:${port}/g`, TAPEO_TEST_POLL: '400',
  TAPEO_MS_CLIENT_ID: '11111111-2222-3333-4444-555555555555', TAPEO_TEST_LOGIN_GAP: '1500', TAPEO_TEST_SAVE: join(home, 'saved'),
  TAPEO_TEST_QUIET: '1500', TAPEO_TEST_KEEP: '0',
  TAPEO_TEST_APPS: JSON.stringify([{ id: 'word', name: 'Word', url: `http://127.0.0.1:${port}/start`, sync: true }]) };
const flags = process.env.NO_SANDBOX ? ['--no-sandbox'] : [];
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(150); } return false; };
let fail = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };

const p = spawn(electron, [root, '--tapeo-app=word', '--class=tapeo-word', ...flags, doc], { env, stdio: ['ignore', 'inherit', 'inherit'] });
check(await until(() => seen.includes('GET /doc')), 'Anmeldung, Hochladen und Word-Fenster');
check(uploads === 1 && String(content) === 'Fassung 1', 'Datei liegt in OneDrive');
check(!seen.includes('GET /start'), 'keine Startseite neben der Datei');

// In Word geändert → kommt auf die Platte.
content = Buffer.from('Fassung 2 aus Word'); cTag = 'c2';
check(await until(() => readFileSync(doc, 'utf8') === 'Fassung 2 aus Word'), 'Änderung aus Word landet in der Datei');

// Datei auch lokal geändert → nichts überschreiben, Kopie daneben.
await wait(50); writeFileSync(doc, 'lokal geändert');
content = Buffer.from('Fassung 3 aus Word'); cTag = 'c3';
const side = join(home, 'docs', 'Brief an Oma (aus Word).docx');
check(await until(() => existsSync(side) && readFileSync(side, 'utf8') === 'Fassung 3 aus Word'), 'Konflikt: Stand aus Word liegt daneben');
check(readFileSync(doc, 'utf8') === 'lokal geändert', 'lokale Änderung bleibt unangetastet');

check(logins === 1, 'bisher eine Anmeldung');

// „Kopie herunterladen“ aus einem Hilfsfenster: landet am gewählten Ort, das Hilfsfenster geht zu.
dlNow = true;
check(await until(() => existsSync(join(home, 'saved', 'Kopie.docx')) && readFileSync(join(home, 'saved', 'Kopie.docx'), 'utf8') === 'Kopie aus Word'), 'Kopie herunterladen: Datei am gewählten Ort');

// Token-Datei hier nicht lesbar (z. B. anderer Schlüsselbund) und Token abgelaufen: Erneuern mit dem eigenen, keine neue Anmeldung.
writeFileSync(join(home, 'cfg', 'onedrive.bin'), Buffer.from('v11kaputt'));
validAT = 'AT2'; content = Buffer.from('Fassung 3b aus Word'); cTag = 'c3b';
check(await until(() => readFileSync(side, 'utf8') === 'Fassung 3b aus Word'), 'unlesbare Token-Datei: weiter mit dem eigenen Token');
check(logins === 1 && refreshes >= 1, 'erneuert statt neu angemeldet (Anmeldungen: ' + logins + ', Erneuerungen: ' + refreshes + ')');

// Erneuern scheitert: im Hintergrund kein Anmeldefenster (früher: Schleife bei jedem Abgleich).
validAT = 'AT3'; refreshOk = false; content = Buffer.from('Fassung 3c aus Word'); cTag = 'c3c';
await wait(2500);
check(logins === 1, 'Abgleich im Hintergrund öffnet kein Anmeldefenster');
check(readFileSync(side, 'utf8') === 'Fassung 3b aus Word', 'ohne Anmeldung nichts überschrieben');

// Fenster zu → einmal anmelden, letzter Stand, Arbeitskopie in OneDrive löschen, Programm endet.
content = Buffer.from('Fassung 4 beim Schließen'); cTag = 'c4'; closeNow = true;
check(await until(() => deleted.length > 0, 20000), 'Arbeitskopie in OneDrive gelöscht: ' + deleted.join(','));
check(readFileSync(side, 'utf8') === 'Fassung 4 beim Schließen', 'letzter Stand beim Schließen geholt');
check(logins === 2, 'beim Schließen genau eine neue Anmeldung: ' + logins);
check(await until(() => p.exitCode !== null, 10000), 'Programm beendet sich danach (kein unsichtbares Fenster übrig)');
check(!readdirSync(join(home, 'docs')).some(f => f.includes('.tapeo-')), 'keine Zwischendateien übrig');
try { p.kill(); } catch {}
srv.close();
console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
process.exit(fail ? 1 : 0);
