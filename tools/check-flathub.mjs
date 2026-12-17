// Gibt es jede Kennung aus src/winfile/catalog.json auf Flathub? Exit 1, wenn eine fehlt.
import fs from 'node:fs';
const cat = JSON.parse(fs.readFileSync(new URL('../src/winfile/catalog.json', import.meta.url), 'utf8'));
let bad = 0;
for (const id of new Set([...cat.map(x => x.id).filter(Boolean), 'com.usebottles.bottles'])) {
  let s = 0; for (let i = 0; i < 3 && s !== 200 && s !== 404; i++) { try { s = (await fetch('https://flathub.org/api/v2/appstream/' + id)).status; } catch { await new Promise(r => setTimeout(r, 2000)); } }
  if (s !== 200) { bad++; console.log('FEHLT', id, s); } else console.log('ok   ', id);
}
process.exit(bad ? 1 : 0);
