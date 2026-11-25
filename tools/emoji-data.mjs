// Emoji-Daten für das Emoji-Fenster aus Emojibase (MIT) erzeugen: src/emoji/data.json.
// Aufruf: node tools/emoji-data.mjs <Ordner mit emojibase-data> [höchste Emoji-Version, Standard: alle]
// (emojibase-data per `npm pack emojibase-data` holen und entpacken; der Ordner enthält de/ und en/.)
// Läuft jede Woche im Workflow .github/workflows/emoji-data.yml, sobald Emojibase eine neue Fassung hat.
// Alle Emoji ohne Hautfarben-Varianten; was die Emoji-Schrift des Rechners noch nicht zeichnen kann, blendet
// das Emoji-Fenster selbst aus (picker.js) und zeigt es, sobald die Schrift nachzieht.
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
const maxV = process.argv[3] ? +process.argv[3] : Infinity;
if (!dir) { console.error('Ordner von emojibase-data fehlt'); process.exit(2); }
const load = (l, f) => JSON.parse(fs.readFileSync(path.join(dir, l, f), 'utf8'));
const de = load('de', 'data.json'), en = load('en', 'data.json');
const enBy = new Map(en.map(e => [e.hexcode, e]));
const msg = load('de', 'messages.json');
const groups = msg.groups.sort((a, b) => a.order - b.order).map(g => g.message);
const list = de.filter(e => e.group !== undefined && e.group !== 2 && (e.version || 0) <= maxV)
  .sort((a, b) => a.order - b.order)
  .map(e => { const n = enBy.get(e.hexcode) || {}; return [e.emoji, n.label || '', e.label || '', (n.tags || []).join(' '), (e.tags || []).join(" "), e.group, e.version || 0]; });
const source = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
const version = Math.max(...list.map(r => r[6]));
const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'emoji', 'data.json');
fs.writeFileSync(out, JSON.stringify({ version, source, groups, list }));
console.log(list.length, 'Emoji bis Version', version, 'aus emojibase-data', source, '→', out);
