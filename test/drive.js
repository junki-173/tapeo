// OneDrive-Speicher und Kontoart (src/drive.js): Abruf mit nachgestelltem Graph, Vermutung des Abos, Anzeige.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert');
const drive = require('../src/drive');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-'));
const TB = 1024 ** 4, GB = 1024 ** 3;
const graph = (d, lic) => ({ calls: [], async req(m, u) { this.calls.push(u); if (u.startsWith('/me/drive')) return d; if (u.startsWith('/me/licenseDetails')) { if (!lic) throw Object.assign(new Error('nope'), { status: 400 }); return { value: lic }; } } });
(async () => {
  assert.strictEqual(await drive.refresh(base, graph({})), null, 'ohne Zustimmung kein Abruf');
  fs.writeFileSync(path.join(base, 'onedrive.bin'), 'x');
  let g = graph({ driveType: 'personal', quota: { used: 300 * GB, total: TB, state: 'normal' } });
  let d = await drive.refresh(base, g);
  assert.deepStrictEqual([d.type, d.plans[0], d.guess], ['personal', 'Microsoft 365 Personal oder Family', true]);
  assert.strictEqual(g.calls.length, 1, 'privat: keine Lizenzabfrage');
  await drive.refresh(base, g); assert.strictEqual(g.calls.length, 1, 'höchstens stündlich');
  let v = drive.view(drive.read(base), true);
  assert.strictEqual(v.kind, 'Privates Konto'); assert.strictEqual(v.text, '300 GB von 1 TB belegt'); assert.ok(Math.abs(v.pct - 29.3) < .1);
  assert.strictEqual(drive.guessPersonal(5 * GB), 'kostenloser Speicher'); assert.strictEqual(drive.guessPersonal(100 * GB), 'Microsoft 365 Basic');
  g = graph({ driveType: 'business', quota: { used: GB, total: TB } }, [{ skuPartNumber: 'O365_BUSINESS_PREMIUM' }, { skuPartNumber: 'POWER_BI_STANDARD' }]);
  d = await drive.refresh(base, g, { force: true });
  assert.deepStrictEqual(d.plans, ['Microsoft 365 Business Standard']);
  assert.strictEqual(drive.view(d, false).kind, 'Firmen- oder Schulkonto');
  assert.strictEqual(drive.view(null, true).kind, 'Privates Konto');
  console.log('drive ok');
  fs.rmSync(base, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
