// Quick Share (src/quickshare): eigener Sender gegen eigenen Empfänger über 127.0.0.1 (Dateien, Link, Ablehnen,
// große Datei in Stücken), Protobuf mit negativen int64, mDNS sichtbar machen und finden.
// Gegenprobe mit einer unabhängigen Implementierung (rquickshare) liegt nicht im Repo (GPL, Rust): beschrieben in
// docs/PHONE.md, dort lief Empfangen und Senden in beide Richtungen.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const { enc, dec } = require('../src/quickshare/pb');
const { Receiver } = require('../src/quickshare/receiver');
const { send } = require('../src/quickshare/sender');
const { Mdns, v4 } = require('../src/quickshare/mdns');
const { endpointInfo, parseEndpointInfo } = require('../src/quickshare/conn');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-'));
const out = path.join(dir, 'out'); const src = path.join(dir, 'src'); fs.mkdirSync(src);
const big = path.join(src, 'groß bild.jpg'); fs.writeFileSync(big, require('node:crypto').randomBytes(1_700_000));
const small = path.join(src, 'notiz.txt'); fs.writeFileSync(small, 'Hallo vom PC');
fs.writeFileSync(path.join(dir, 'x'), '');

(async () => {
  // Protobuf
  const b = enc('PayloadHeader', { id: -1234567890123456789n, type: 2, total_size: 5n, file_name: 'ä.jpg' });
  const d = dec('PayloadHeader', b);
  assert.strictEqual(d.id, -1234567890123456789n); assert.strictEqual(d.file_name, 'ä.jpg'); assert.strictEqual(d.total_size, 5n);
  const ep = parseEndpointInfo(endpointInfo('Sebs PC'));
  assert.strictEqual(ep.name, 'Sebs PC'); assert.strictEqual(ep.type, 3);

  const r = new Receiver({ name: 'Test-PC', dir: out, log: () => {}, port: 0 });
  r.mdns.advertise = async () => {};    // mDNS hier nicht nötig
  const port = await r.start();
  let decide = 'accept', reqSeen = null, texts = [];
  r.on('request', q => { reqSeen = q; q[decide](); });
  r.on('text', x => texts.push(x));
  const target = { address: '127.0.0.1', port };
  const pins = [];
  // 1. Zwei Dateien
  let res = await send(target, { files: [big, small] }, { name: 'Testhandy', onEvent: e => { if (e.type === 'pin') pins.push(e.pin); } });
  assert.ok(res.ok, 'Dateien senden: ' + JSON.stringify(res));
  assert.strictEqual(reqSeen.from, 'Testhandy'); assert.strictEqual(reqSeen.pin, pins[0], 'PIN beider Seiten gleich');
  assert.ok(fs.readFileSync(path.join(out, 'groß bild.jpg')).equals(fs.readFileSync(big)), 'große Datei gleich');
  assert.strictEqual(fs.readFileSync(path.join(out, 'notiz.txt'), 'utf8'), 'Hallo vom PC');
  // 2. Gleiche Datei nochmal → neuer Name, nichts überschrieben
  res = await send(target, { files: [small] }, { name: 'Testhandy' });
  assert.ok(res.ok && fs.existsSync(path.join(out, 'notiz (1).txt')), 'zweite Fassung daneben');
  // 3. Link
  res = await send(target, { url: 'https://tapaint.app/faq' }, { name: 'Testhandy' });
  await new Promise(x => setTimeout(x, 200));
  assert.ok(res.ok, 'Link senden'); assert.deepStrictEqual([texts[0].kind, texts[0].text], ['url', 'https://tapaint.app/faq']);
  // 4. Abgelehnt
  decide = 'reject';
  res = await send(target, { files: [small] }, { name: 'Testhandy' });
  assert.ok(!res.ok && /abgelehnt/i.test(res.why), 'Ablehnen kommt beim Sender an: ' + res.why);
  // 5. Kein Empfänger
  res = await send({ address: '127.0.0.1', port: 1 }, { files: [small] }, { name: 'x', timeout: 2000 });
  assert.ok(!res.ok && res.why, 'ohne Empfänger klare Meldung');
  assert.ok(!fs.readdirSync(out).some(f => f.endsWith('.part')), 'keine halben Dateien');
  r.stop();

  // mDNS: sichtbar machen und mit eigener Suche finden (nur mit Netzwerk-Schnittstelle)
  if (v4().length) {
    const m1 = new Mdns(() => {}), m2 = new Mdns(() => {});
    await m1.advertise({ name: 'IzEyMzT8n14AAA', host: 'tapeo-test', port: 4711, txt: { n: 'abc' } });
    const got = await new Promise(resolve => { let stop; const t = setTimeout(() => { stop && stop(); resolve(null); }, 5000); m2.browse(dv => { if (dv.port === 4711) { clearTimeout(t); stop(); resolve(dv); } }).then(s => { stop = s; }); });
    m1.close(); m2.close();
    assert.ok(got && got.txt.n === 'abc', 'mDNS gefunden: ' + JSON.stringify(got));
  } else console.log('quickshare: mDNS übersprungen (keine Schnittstelle)');
  console.log('quickshare: ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
