// Test Emoji-Fenster: suchen, Enter/Klick, Zuletzt benutzt. Einfügen nur in die Zwischenablage (TAPEO_TEST_INJECT).
// Aufruf: NO_SANDBOX=1 xvfb-run -a node test/emoji.mjs (braucht playwright-core, Pfad PW oder /opt/node-tools)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { _electron } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const electronPath = require('../node_modules/electron');
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
async function run(act) {
  const out = '/tmp/tapeo-emoji/out.json'; fs.rmSync(out, { force: true });
  const app = await _electron.launch({ executablePath: electronPath, args: [new URL('..', import.meta.url).pathname, '--emoji', '--no-sandbox'],
    env: { ...process.env, TAPEO_TEST_HOME: '/tmp/tapeo-emoji/home', TAPEO_TEST_INJECT: 'clipboard', TAPEO_TEST_EMOJI_OUT: out } });
  const page = await app.firstWindow();
  await page.waitForSelector('#grid button');
  await act(page);
  for (let i = 0; i < 50 && !fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 100));
  try { await app.close(); } catch {}
  return fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
}
fs.rmSync('/tmp/tapeo-emoji/home', { recursive: true, force: true });
let r = await run(async p => { await p.keyboard.type('katze'); await p.screenshot({ path: '/tmp/tapeo-emoji/search.png' }); await p.keyboard.press('Enter'); });
ck(r && /🐱|🐈/.test(r.ch) && r.clip === r.ch, 'Suche „katze“ + Enter: ' + (r && r.ch));
r = await run(async p => { await p.screenshot({ path: '/tmp/tapeo-emoji/start.png' }); await p.keyboard.type('daumen hoch'); await p.locator('#grid button').first().click(); });
ck(r && r.ch.startsWith('👍'), 'Suche „daumen hoch“ + Klick: ' + (r && r.ch));
r = await run(async p => { const n = await p.locator('#grid h3').first().textContent(); ck(n === 'Zuletzt benutzt', 'Zuletzt benutzt oben'); await p.keyboard.press('Enter'); });
ck(r && r.ch.startsWith('👍'), 'Enter ohne Suche nimmt das zuletzt benutzte: ' + (r && r.ch));
r = await run(async p => { await p.keyboard.type('heart'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter'); });
ck(r && r.ch, 'englisch + Pfeil: ' + (r && r.ch));
const rec = JSON.parse(fs.readFileSync('/tmp/tapeo-emoji/home/emoji-recent.json', 'utf8'));
ck(rec.length === 3, 'Zuletzt-Liste ohne Doppelte: ' + rec.join(''));
process.exit(f ? 1 : 0);
