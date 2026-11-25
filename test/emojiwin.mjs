// Emoji-Fenster im laufenden tapeo (Meta + . unter KDE): vorbereitet, Zeigen, Suche, Enter, zweites Zeigen frisch.
// Aufruf: NO_SANDBOX=1 xvfb-run -a node test/emojiwin.mjs (playwright-core unter PW oder /opt/node-tools)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { _electron } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const electronPath = require('../node_modules/electron');
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
const home = '/tmp/tapeo-ew'; fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home + '/cfg', { recursive: true });
fs.writeFileSync(home + '/cfg/config.json', JSON.stringify({ welcomed: true }));
const out = home + '/out.json';
const app = await _electron.launch({ executablePath: electronPath, args: [new URL('..', import.meta.url).pathname, '--no-sandbox'],
  env: { ...process.env, TAPEO_TEST_HOME: home + '/cfg', TAPEO_TEST_DATA: home + '/data', TAPEO_NO_INTEGRATE: '1', TAPEO_TEST_EMOJIWIN: '1', TAPEO_TEST_INJECT: '1', TAPEO_TEST_EMOJI_OUT: out, TAPEO_TEST_APPS: '[]' } });
const find = async () => { for (let i = 0; i < 60; i++) { for (const w of app.windows()) if ((await w.title().catch(() => '')) === 'Tapeo Emoji') return w; await new Promise(r => setTimeout(r, 100)); } };
const p = await find();
ck(!!p, 'Emoji-Fenster vorbereitet');
await p.waitForSelector('#grid button');
for (let i = 0; i < 40; i++) { const v = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.getTitle() === 'Tapeo Emoji' && w.isVisible())); if (v) break; await new Promise(r => setTimeout(r, 100)); }
const known = await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); return true; });
const vis0 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getTitle() === 'Tapeo Emoji').map(w => w.isVisible()));
ck(vis0[0] === true, 'Meta + . zeigt das Fenster');
// Die Sandbox-Schrift (Noto Color Emoji 2.047) kennt Emoji 17 nicht: dann darf 🫪 nicht als leeres Kästchen erscheinen.
const has17 = await p.evaluate(() => [...document.querySelectorAll('#grid button')].some(b => b.textContent === '🫪'));
ck(!has17, 'Emoji, die die Schrift nicht kennt, sind ausgeblendet');
const has14 = await p.evaluate(() => [...document.querySelectorAll('#grid button')].some(b => b.textContent === '🫠'));
ck(has14, 'neuere Emoji, die die Schrift kennt (🫠, Emoji 14), sind da');
await p.evaluate(() => { const q = document.getElementById('q'); q.value = 'katze'; q.dispatchEvent(new Event('input')); });
const first = await p.locator('#grid button').first().textContent();
ck(/🐱|🐈/.test(first), 'Suche „katze“: ' + first);
await p.screenshot({ path: home + '/search.png' });
await p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })));
for (let i = 0; i < 40 && !fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 100));
const r = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
ck(r && r.ch === first && r.clip === first, 'Enter: Emoji in der Zwischenablage, Einfügen angestoßen');
const vis = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getTitle() === 'Tapeo Emoji').map(w => w.isVisible()));
ck(vis.length === 1 && !vis[0], 'Fenster danach versteckt, nicht geschlossen');
await app.close();
const rec = JSON.parse(fs.readFileSync(home + '/cfg/emoji-recent.json', 'utf8'));
ck(rec[0] === first, 'Zuletzt benutzt gemerkt');
process.exit(f ? 1 : 0);
