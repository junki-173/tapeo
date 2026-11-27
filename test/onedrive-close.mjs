// Office-Datei schließen, ohne dass etwas verloren geht (Seb, 27.11.2026): Fenster zu, während Office noch speichert;
// Office schreibt nach dem Schließen noch spät nach; Absturz mitten in der Arbeit; Herunterfahren (SIGTERM);
// übrig gebliebene Arbeitskopie einer anderen Datei. Nachgestellte Anmeldung und Graph auf 127.0.0.1.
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
const doc = join(home, 'docs', 'Vortrag.pptx'), doc2 = join(home, 'docs', 'Liste.xlsx');
writeFileSync(doc, 'Fassung 1'); writeFileSync(doc2, 'Liste alt');
const keyOf = f => crypto.createHash('sha256').update(Buffer.from(resolve(f))).digest('hex').slice(0, 10);

const seen = []; const items = { I1: { content: null, cTag: 'c1', folder: 'F1', name: 'Vortrag.pptx' }, I2: { content: Buffer.from('Liste aus Excel, spät'), cTag: 'x9', folder: 'F2', name: 'Liste.xlsx' } };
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
  if (u.pathname === '/save') { items.I1.content = body; items.I1.cTag = 'c-save'; r.writeHead(204); return r.end(); }
  if (!u.pathname.startsWith('/g/')) { r.writeHead(404); return r.end(); }
  if (q.headers.authorization !== 'Bearer AT') return json({ error: { message: 'unauth' } }, 401);
  const g = u.pathname.slice(2);
  const view = id => ({ id, name: items[id].name, cTag: items[id].cTag, size: items[id].content.length, webUrl: `http://127.0.0.1:${port}/doc`, parentReference: { id: items[id].folder } });
  if (q.method === 'PUT' && g.startsWith('/me/drive/root:/Tapeo/') && g.endsWith(':/content')) { items.I1.content = body; items.I1.cTag = 'up' + uploads.length; uploads.push(String(body)); return json(view('I1'), 201); }
  const m = g.match(/^\/me\/drive\/items\/(I\d)(\/content)?$/);
  if (q.method === 'GET' && m && items[m[1]] && items[m[1]].content) { if (m[2]) { r.writeHead(200); return r.end(items[m[1]].content); } return json(view(m[1])); }
  if (q.method === 'GET' && m) return json({ error: { message: 'nicht da' } }, 404);
  if (q.method === 'GET' && g === '/me/drive/items/F1/children') return json({ value: [view('I1')] });
  if (q.method === 'DELETE') { deleted.push(g); const f = g.split('/').pop(); for (const k in items) if (items[k].folder === f || k === f) items[k].content = null; r.writeHead(204); return r.end(); }
  json({ error: { message: 'unbekannt ' + g } }, 404);
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
const port = srv.address().port;
const env = { ...process.env, TAPEO_TEST_HOME: cfg, TAPEO_TEST_DATA: join(home, 'data'), TAPEO_TEST_DOMAINS: '127.0.0.1', TAPEO_PLAIN: '1',
  TAPEO_TEST_MSLOGIN: `http://127.0.0.1:${port}/auth`, TAPEO_TEST_GRAPH: `http://127.0.0.1:${port}/g`, TAPEO_TEST_POLL: '400',
  TAPEO_MS_CLIENT_ID: '11111111-2222-3333-4444-555555555555', TAPEO_TEST_HOOKS: '1', TAPEO_TEST_QUIET: '1500', TAPEO_TEST_KEEP: '60000',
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
let p = start();
check(await until(() => docLoads() === 1), 'Datei hochgeladen und in PowerPoint offen');
check(journal() && journal().state === 'open', 'Merkliste: Datei als offen vermerkt');
mode = 'edit'; await wait(400);
p.kill('SIGUSR2'); const tClose = Date.now();
await wait(1800);
check(p.exitCode === null && !seen.includes('POST /save'), 'Fenster wartet versteckt, solange Office noch nicht gespeichert hat');
check(await until(() => seen.includes('POST /save'), 6000), 'Office durfte fertig speichern');
check(await until(() => readFileSync(doc, 'utf8') === 'Fassung aus der letzten Sekunde', 8000), 'letzte Änderung landet in der Datei');
check(await until(() => p.exitCode !== null, 15000), 'Programm endet danach (' + ((Date.now() - tClose) / 1000).toFixed(1) + ' s)');
check(deleted.length === 0, 'Arbeitskopie bleibt noch liegen (für späte Fassungen)');
check(journal() && journal().state === 'closed', 'Merkliste: als geschlossen vermerkt');

// --- 2. Office schreibt nach dem Schließen noch eine Fassung; dieselbe Datei wieder öffnen ---
items.I1.content = Buffer.from('Späte Fassung aus PowerPoint'); items.I1.cTag = 'c-late';
// Zweite, übrig gebliebene Datei (z. B. Absturz vor Tagen): soll beim Start nebenbei nachgeholt und aufgeräumt werden.
mkdirSync(join(cfg, 'onedrive-open'), { recursive: true });
writeFileSync(join(cfg, 'onedrive-open', keyOf(doc2) + '.json'), JSON.stringify({ file: doc2, target: doc2, id: 'I2', folder: 'F2', cTag: 'x1', hash: '', local: null, state: 'closed', closedAt: Date.now() - 3600e3, owner: { pid: 999999, start: '1', boot: 'x' } }));
const before = seen.length;
mode = '0'; p = start();
check(await until(() => docLoads() === 2), 'wieder geöffnet');
const after = seen.slice(before);
const iDel = after.indexOf('DELETE /g/me/drive/items/F1'), iPut = after.findIndex(x => x.startsWith('PUT /g/me/drive/root:/Tapeo/'));
check(uploads[1] === 'Späte Fassung aus PowerPoint', 'späte Fassung erst geholt, dann hochgeladen: ' + uploads[1]);
check(iDel >= 0 && iDel < iPut, 'alte Arbeitskopie vor dem neuen Hochladen gelöscht');
check(readFileSync(doc, 'utf8') === 'Späte Fassung aus PowerPoint', 'späte Fassung liegt auf der Platte');
check(await until(() => readFileSync(doc2, 'utf8') === 'Liste aus Excel, spät' && deleted.includes('/me/drive/items/F2'), 10000), 'übrig gebliebene zweite Datei nachgeholt und aufgeräumt');
check(!existsSync(join(cfg, 'onedrive-open', keyOf(doc2) + '.json')), 'Merkliste der zweiten Datei ist leer');

// --- 3. Absturz mitten in der Arbeit ---
items.I1.content = Buffer.from('Fassung kurz vor dem Absturz'); items.I1.cTag = 'c-crash';
p.kill('SIGKILL'); await until(() => p.exitCode !== null || p.signalCode, 5000);
check(journal() && journal().state === 'open', 'nach dem Absturz steht die Datei noch als offen in der Merkliste');
p = start({ TAPEO_TEST_POLL: '60000' });
check(await until(() => docLoads() === 3), 'nach dem Absturz wieder geöffnet');
check(uploads[2] === 'Fassung kurz vor dem Absturz' && readFileSync(doc, 'utf8') === 'Fassung kurz vor dem Absturz', 'Stand von vor dem Absturz nachgeholt');

// --- 4. Herunterfahren (SIGTERM), während Office noch speichert ---
mode = 'edit'; await wait(400);
p.kill('SIGTERM');
check(await until(() => p.exitCode !== null, 20000), 'SIGTERM: Programm endet sauber');
check(seen.includes('POST /save') && seen.lastIndexOf('POST /save') > seen.lastIndexOf('GET /doc'), 'SIGTERM: Office durfte vorher speichern');
check(journal() && journal().state === 'closed', 'SIGTERM: in der Merkliste als geschlossen');
check(!readdirSync(join(home, 'docs')).some(f => f.includes('.tapeo-') || f.includes('(aus ')), 'keine Zwischendateien oder Konfliktkopien');
try { p.kill('SIGKILL'); } catch {}
srv.close();
console.log(fail ? `\n${fail} Fehler` : '\nalles ok');
process.exit(fail ? 1 : 0);
