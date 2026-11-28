// Office-Datei schließen, ohne dass etwas verloren geht (Seb, 27./28.11.2026): Fenster zu, während Office noch speichert;
// Office schreibt nach dem Schließen noch spät nach, dieselbe Datei gleich wieder öffnen (dieselbe Arbeitskopie weiter);
// Absturz mitten in der Arbeit; Herunterfahren (SIGTERM); Datei inzwischen woanders geändert; Aufräumen übrig gebliebener
// Arbeitskopien nur, wenn OneDrive sie lange nicht mehr geändert hat und sie nicht gesperrt ist. Nachgestellte Anmeldung und Graph auf 127.0.0.1.
// Aufruf: xvfb-run -a node test/onedrive-close.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const electron = createRequire(import.meta.url)('electron');
const home = mkdtempSync(join(tmpdir(), 'tapeo-odc-'));
const cfg = join(home, 'cfg');
mkdirSync(cfg, { recursive: true }); mkdirSync(join(home, 'docs'), { recursive: true });
writeFileSync(join(cfg, 'config.json'), JSON.stringify({ welcomed: true }));
const doc = join(home, 'docs', 'Vortrag.pptx'), doc2 = join(home, 'docs', 'Liste.xlsx'), doc3 = join(home, 'docs', 'Brief.docx');
writeFileSync(doc, 'Fassung 1'); writeFileSync(doc2, 'Liste alt'); writeFileSync(doc3, 'Brief');
const keyOf = f => crypto.createHash('sha256').update(Buffer.from(resolve(f))).digest('hex').slice(0, 10);

const ago = ms => new Date(Date.now() - ms).toISOString();
const seen = []; const items = { I1: { content: null, cTag: 'c1', folder: 'F1', name: 'Vortrag.pptx' }, I2: { content: Buffer.from('Liste aus Excel, spät'), cTag: 'x9', folder: 'F2', name: 'Liste.xlsx', mod: ago(5000) },
  I3: { content: Buffer.from('Brief'), cTag: 'b1', folder: 'F3', name: 'Brief.docx', mod: ago(3600e3), locked: true } };
let mode = '0', uploads = [], deleted = [];
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://127.0.0.1'); seen.push(q.method + ' ' + u.pathname);
  const body = await new Promise(ok => { const b = []; q.on('data', d => b.push(d)); q.on('end', () => ok(Buffer.concat(b))); });
  const json = (o, st = 200) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/auth/authorize') { r.writeHead(302, { location: `http://localhost/?code=abc&state=${u.searchParams.get('state')}` }); return r.end(); }
  if (u.pathname === '/auth/token') return json({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 });
  // Office im Fenster: „edit“ = ungespeicherte Änderung; beforeunload hält das Schließen auf, bis sie nach 2,5 s gesendet ist.
  if (u.pathname === '/doc') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(`<title>Vortrag.pptx</title><script>
    let dirty = false, sent = false;
    addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
    setInterval(async () => { const m = await (await fetch('/mode')).text();
      if (m === 'edit' && !dirty && !sent) { dirty = true; sent = true; setTimeout(async () => { await fetch('/save', { method: 'POST', body: 'Fassung aus der letzten Sekunde' }); dirty = false; }, 2500); } }, 150);
  </script>`); }
  if (u.pathname === '/mode') { r.writeHead(200); return r.end(mode); }
  if (u.pathname === '/save') { items.I1.content = body; items.I1.cTag = 'c-save' + seen.length; r.writeHead(204); return r.end(); }
  if (!u.pathname.startsWith('/g/')) { r.writeHead(404); return r.end(); }
  if (q.headers.authorization !== 'Bearer AT') return json({ error: { message: 'unauth' } }, 401);
  const g = u.pathname.slice(2);
  const view = id => ({ id, name: items[id].name, cTag: items[id].cTag, size: items[id].content.length, webUrl: `http://127.0.0.1:${port}/doc`, parentReference: { id: items[id].folder }, lastModifiedDateTime: items[id].mod || new Date().toISOString() });
  if (q.method === 'PUT' && g.startsWith('/me/drive/root:/Tapeo/') && g.endsWith(':/content')) { items.I1.content = body; items.I1.cTag = 'up' + uploads.length; items.I1.mod = null; uploads.push(String(body)); return json(view('I1'), 201); }
  const m = g.match(/^\/me\/drive\/items\/(I\d)(\/content)?$/);
  if (q.method === 'GET' && m && items[m[1]] && items[m[1]].content) { if (m[2]) { r.writeHead(200); return r.end(items[m[1]].content); } return json(view(m[1])); }
  if (q.method === 'GET' && m) return json({ error: { message: 'nicht da' } }, 404);
  if (q.method === 'GET' && g === '/me/drive/items/F1/children') return json({ value: [view('I1')] });
  if (q.method === 'DELETE') { const f = g.split('/').pop(); if (Object.values(items).some(x => (x.folder === f) && x.locked)) return json({ error: { code: 'resourceLocked', message: 'locked' } }, 423);
    deleted.push(g); for (const k in items) if (items[k].folder === f || k === f) items[k].content = null; r.writeHead(204); return r.end(); }
  json({ error: { message: 'unbekannt ' + g } }, 404);
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const port = srv.address().port;
const env = { ...process.env, TAPEO_TEST_HOME: cfg, TAPEO_TEST_DATA: join(home, 'data'), TAPEO_TEST_DOMAINS: '127.0.0.1', TAPEO_PLAIN: '1',
  TAPEO_TEST_MSLOGIN: `http://127.0.0.1:${port}/auth`, TAPEO_TEST_GRAPH: `http://127.0.0.1:${port}/g`, TAPEO_TEST_POLL: '400',
  TAPEO_MS_CLIENT_ID: '11111111-2222-3333-4444-555555555555', TAPEO_TEST_HOOKS: '1', TAPEO_TEST_QUIET: '1500', TAPEO_TEST_KEEP: '60000', TAPEO_TEST_DEL_QUIET: '600000',
  TAPEO_TEST_APPS: JSON.stringify([{ id: 'powerpoint', name: 'PowerPoint', url: `http://127.0.0.1:${port}/start`, sync: true }]) };
const flags = process.env.NO_SANDBOX ? ['--no-sandbox'] : [];
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; };
const docLoads = () => seen.filter(x => x === 'GET /doc').length;
const jpath = join(cfg, 'onedrive-open', keyOf(doc) + '.json');
const journal = () => { try { return JSON.parse(readFileSync(jpath, 'utf8')); } catch { return null; } };
let fail = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FEHLER ') + what); if (!ok) fail++; };
const start = (extra = {}) => spawn(electron, [root, '--tapeo-app=powerpoint', '--class=tapeo-powerpoint', ...flags, doc], { env: { ...env, ...extra }, stdio: ['ignore', 'inherit', 'inherit'] });

// --- 1. Kreuz, während Office noch speichert ---
const logf = join(cfg, 'tapeo.log'), hints = () => { try { return (readFileSync(logf, 'utf8').match(/Hinweis Schließen gezeigt/g) || []).length; } catch { return 0; } };
const CI = { TAPEO_TEST_CLOSEINFO: '1', TAPEO_TEST_CLOSEINFO_AUTO: '700' };
let p = start(CI);
check(await until(() => docLoads() === 1), 'Datei hochgeladen und in PowerPoint offen');
check(journal() && journal().state === 'open', 'Merkliste: Datei als offen vermerkt');
await wait(2000);
check(hints() === 0, 'beim Öffnen kein Hinweis „Wird im Hintergrund gespeichert“');
mode = 'edit'; await wait(400);
p.kill('SIGUSR2'); const tClose = Date.now();
await wait(1800);
check(p.exitCode === null && !seen.includes('POST /save'), 'Fenster wartet versteckt, solange Office noch nicht gespeichert hat');
check(await until(() => hints() === 1, 4000), 'Kreuz mit ungespeicherten Änderungen: Hinweis erscheint');
check(await until(() => seen.includes('POST /save'), 6000), 'Office durfte fertig speichern');
check(await until(() => readFileSync(doc, 'utf8') === 'Fassung aus der letzten Sekunde', 8000), 'letzte Änderung landet in der Datei');
check(await until(() => p.exitCode !== null, 15000), 'Programm endet danach (' + ((Date.now() - tClose) / 1000).toFixed(1) + ' s)');
check(deleted.length === 0, 'Arbeitskopie bleibt noch liegen (für späte Fassungen)');
check(journal() && journal().state === 'closed', 'Merkliste: als geschlossen vermerkt');

// --- 2. Office schreibt nach dem Schließen noch eine Fassung; dieselbe Datei gleich wieder öffnen ---
items.I1.content = Buffer.from('Späte Fassung aus PowerPoint'); items.I1.cTag = 'c-late';
// Übrig gebliebene Arbeitskopien anderer Dateien: Liste (eben noch von Office geändert) und Brief (gesperrt).
mkdirSync(join(cfg, 'onedrive-open'), { recursive: true });
const jw = (f, o) => writeFileSync(join(cfg, 'onedrive-open', keyOf(f) + '.json'), JSON.stringify({ file: f, target: f, hash: '', local: null, state: 'closed', closedAt: Date.now() - 3600e3, owner: { pid: 999999, start: '1', boot: 'x' }, ...o }));
jw(doc2, { id: 'I2', folder: 'F2', cTag: 'x1' }); jw(doc3, { id: 'I3', folder: 'F3', cTag: 'b1' });
const before = seen.length, up0 = uploads.length;
mode = '0'; p = start();
check(await until(() => docLoads() === 2), 'wieder geöffnet');
check(readFileSync(doc, 'utf8') === 'Späte Fassung aus PowerPoint', 'späte Fassung vor dem Öffnen auf die Platte geholt');
check(uploads.length === up0 && !seen.slice(before).includes('DELETE /g/me/drive/items/F1'), 'dieselbe Arbeitskopie weiter: nichts gelöscht, nichts neu hochgeladen');
check(journal() && journal().state === 'open' && journal().cTag === 'c-late', 'Merkliste: wieder offen, Stand c-late');
check(await until(() => readFileSync(doc2, 'utf8') === 'Liste aus Excel, spät', 10000), 'andere übrig gebliebene Datei: späte Fassung nachgeholt');
await wait(1500);
check(!deleted.includes('/me/drive/items/F2'), 'eben noch geändert: Arbeitskopie bleibt liegen');
check(!deleted.includes('/me/drive/items/F3') && existsSync(join(cfg, 'onedrive-open', keyOf(doc3) + '.json')), 'gesperrt (Office-Sitzung offen): Arbeitskopie bleibt, Merkliste auch');
// Office speichert in die wieder geöffnete Kopie
items.I1.content = Buffer.from('Weiter bearbeitet'); items.I1.cTag = 'c-more';
check(await until(() => readFileSync(doc, 'utf8') === 'Weiter bearbeitet'), 'Änderungen in der weiterverwendeten Kopie landen in der Datei');

// --- 3. Absturz mitten in der Arbeit ---
items.I1.content = Buffer.from('Fassung kurz vor dem Absturz'); items.I1.cTag = 'c-crash';
p.kill('SIGKILL'); await until(() => p.exitCode !== null || p.signalCode, 5000);
check(journal() && journal().state === 'open', 'nach dem Absturz steht die Datei noch als offen in der Merkliste');
items.I2.mod = ago(3600e3);
p = start({ TAPEO_TEST_POLL: '60000' });
check(await until(() => docLoads() === 3), 'nach dem Absturz wieder geöffnet');
check(readFileSync(doc, 'utf8') === 'Fassung kurz vor dem Absturz' && uploads.length === up0, 'Stand von vor dem Absturz nachgeholt, dieselbe Kopie weiter');
check(await until(() => deleted.includes('/me/drive/items/F2'), 10000), 'lange unveränderte übrig gebliebene Kopie wird aufgeräumt');

// --- 4. Herunterfahren (SIGTERM), während Office noch speichert ---
mode = 'edit'; await wait(400);
p.kill('SIGTERM');
check(await until(() => p.exitCode !== null, 20000), 'SIGTERM: Programm endet sauber');
check(seen.includes('POST /save') && seen.lastIndexOf('POST /save') > seen.lastIndexOf('GET /doc'), 'SIGTERM: Office durfte vorher speichern');
check(journal() && journal().state === 'closed', 'SIGTERM: in der Merkliste als geschlossen');
check(hints() === 1, 'Herunterfahren: kein Hinweis');
// --- 5. Datei auf der Platte inzwischen mit einem anderen Programm geändert, dann wieder öffnen ---
mode = '0'; await wait(50); writeFileSync(doc, 'Mit LibreOffice geändert');
const up1 = uploads.length, b5 = seen.length;
p = start();
check(await until(() => docLoads() === 4), 'nach Änderung auf der Platte wieder geöffnet');
check(uploads.length === up1 + 1 && uploads[uploads.length - 1] === 'Mit LibreOffice geändert', 'die neuere Datei von der Platte ersetzt die Arbeitskopie');
check(!seen.slice(b5).includes('DELETE /g/me/drive/items/F1'), 'dabei nichts gelöscht');
p.kill('SIGTERM'); await until(() => p.exitCode !== null, 20000);
// --- 6. Kreuz ohne ungespeicherte Änderungen: kein Hinweis ---
mode = '0'; p = start(CI);
check(await until(() => docLoads() === 5), 'noch einmal geöffnet');
await wait(800); p.kill('SIGUSR2');
check(await until(() => p.exitCode !== null, 15000), 'Kreuz ohne offene Änderungen: Programm endet');
check(hints() === 1, 'Kreuz ohne offene Änderungen: kein Hinweis');
check(!readdirSync(join(home, 'docs')).some(f => f.includes('.tapeo-') || f.includes('(aus ')), 'keine Zwischendateien oder Konfliktkopien');
try { p.kill('SIGKILL'); } catch {}
srv.close();
console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
process.exit(fail ? 1 : 0);
