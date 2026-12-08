// Sammelt alle zu übersetzenden Texte (tr('…'), N('…') im Code, Texte und Attribute in den HTML-Seiten) und prüft
// src/i18n/<code>.json: fehlende Einträge, übrige Einträge, Platzhalter {0} … gleich wie im Original.
// Collects all translatable strings and checks src/i18n/<code>.json for missing/extra keys and placeholders.
//   node tools/i18n-check.mjs            Bericht, Exit 1 bei Fehlern
//   node tools/i18n-check.mjs --keys     alle Schlüssel als JSON ausgeben
//   node tools/i18n-check.mjs --missing <code>  fehlende Schlüssel einer Sprache als JSON-Vorlage
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src');
const LANGS = ['en', 'fr', 'es', 'zh', 'ja', 'ru'];
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(SRC);
const keys = new Map(); // Text → erste Fundstelle
const add = (k, where) => { k = k.trim(); if (k && /\p{L}/u.test(k) && !keys.has(k)) keys.set(k, where); };
const unq = s => s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');

for (const f of files.filter(f => f.endsWith('.js'))) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\b(?:tr|N)\(\s*'((?:[^'\\]|\\.)*)'/g)) add(unq(m[1]), path.relative(ROOT, f));
}
// HTML: Textknoten und Attribute wie im Launcher (i18nDom) und in den Erklärseiten
const SKIP = ['Tapeo', 'Desktop Linux Enhancement Suite', 'Spectacle', 'Microsoft 365', 'Word', 'Excel', 'PowerPoint', 'Outlook', 'OneNote', 'OneDrive', 'Teams', 'Tapaint', 'Emoji', 'AB', '⚙', 'W', 'X', 'P', 'O', 'N'];
for (const f of files.filter(f => f.endsWith('.html'))) {
  let s = fs.readFileSync(f, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
  const title = (s.match(/<title>([^<]*)<\/title>/) || [])[1]; if (title) add(title, path.relative(ROOT, f));
  s = s.replace(/<head>[\s\S]*?<\/head>/, '');
  for (const m of s.matchAll(/\s(?:title|aria-label|placeholder|data-tip)="([^"]*)"/g)) if (!SKIP.includes(m[1])) add(m[1], path.relative(ROOT, f));
  for (const m of s.matchAll(/>([^<>]+)</g)) { const t = m[1].replace(/\s+/g, ' ').trim(); if (t && !SKIP.includes(t)) add(t, path.relative(ROOT, f)); }
}

const arg = process.argv[2];
if (arg === '--keys') { console.log(JSON.stringify([...keys.keys()], null, 1)); process.exit(0); }
const ph = s => (s.match(/\{\d+\}/g) || []).sort().join(',');
let bad = 0;
for (const l of LANGS) {
  const file = path.join(SRC, 'i18n', l + '.json');
  let d = {}; try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.log(`${l}: ${e.message}`); bad++; continue; }
  const missing = [...keys.keys()].filter(k => !(k in d));
  const extra = Object.keys(d).filter(k => !keys.has(k));
  const wrong = Object.keys(d).filter(k => keys.has(k) && ph(k) !== ph(d[k]));
  if (arg === '--missing' && process.argv[3] === l) { console.log(JSON.stringify(Object.fromEntries(missing.map(k => [k, ''])), null, 1)); process.exit(0); }
  console.log(`${l}: ${keys.size - missing.length}/${keys.size}` + (missing.length ? `, fehlt ${missing.length}` : '') + (extra.length ? `, übrig ${extra.length}` : '') + (wrong.length ? `, Platzhalter falsch ${wrong.length}` : ''));
  if (process.argv.includes('-v')) { for (const k of missing) console.log('  fehlt:', k, '←', keys.get(k)); for (const k of extra) console.log('  übrig:', k); for (const k of wrong) console.log('  Platzhalter:', k); }
  if (missing.length || wrong.length) bad++;
}
process.exit(bad ? 1 : 0);
