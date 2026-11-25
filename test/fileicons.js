// Office-Symbole für Office-Dateien: Typ-Eintrag und Symbole anlegen, abwählen, aus.
// Aufruf: ELECTRON_RUN_AS_NODE=1 npx electron test/fileicons.js
const fs = require('fs'), os = require('os'), path = require('path');
process.env.TAPEO_TEST_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tapeo-fi-'));
const Module = require('module'); const orig = Module._load;
Module._load = function (r, ...a) { if (r === 'electron') return { safeStorage: {}, net: {}, BrowserWindow: class {} }; return orig.call(this, r, ...a); };
const fi = require('../src/fileicons');
const png = path.join(__dirname, '..', 'assets', 'icons', 'tapeo.png');
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
fi.apply(['word', 'excel', 'powerpoint'], () => png);
const x = fs.readFileSync(fi.pkgFile(), 'utf8');
ck(/wordprocessingml\.document"><icon name="tapeo-office-word"/.test(x) && /presentationml\.presentation"><icon name="tapeo-office-powerpoint"/.test(x), 'Typen bekommen Office-Symbole');
ck(fs.readFileSync(path.join(fi.icoDir(), 'tapeo-office-excel.svg'), 'utf8').includes('data:image/png;base64,'), 'Symbol mit eingebettetem Programm-Symbol');
fi.apply(['word'], () => png);
ck(fi.active().join() === 'word' && !fs.existsSync(path.join(fi.icoDir(), 'tapeo-office-excel.svg')), 'abwählen räumt Excel weg');
fi.apply([], () => png);
ck(!fs.existsSync(fi.pkgFile()) && fi.active().length === 0, 'aus: Eintrag weg');
process.exit(f ? 1 : 0);
