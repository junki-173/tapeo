// Office-Dateien als Standard: an, aus, vorheriger Standard kommt zurück, fremde Zeilen bleiben.
// Aufruf: ELECTRON_RUN_AS_NODE=1 npx electron test/mime.js
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapeo-mime-'));
process.env.TAPEO_TEST_XDG_CONFIG = dir;
const Module = require('module'); const orig = Module._load;
Module._load = function (r, ...a) { if (r === 'electron') return { safeStorage: {}, net: {}, BrowserWindow: class {} }; return orig.call(this, r, ...a); };
const m = require('../src/mimedefault');
const before = '[Default Applications]\napplication/vnd.openxmlformats-officedocument.wordprocessingml.document=libreoffice-writer.desktop;\ntext/plain=org.kde.kate.desktop;\n\n[Added Associations]\napplication/pdf=okular.desktop;\n';
fs.writeFileSync(path.join(dir, 'mimeapps.list'), before);
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
m.on(dir);
const on = fs.readFileSync(path.join(dir, 'mimeapps.list'), 'utf8');
ck(/wordprocessingml.document=tapeo-word.desktop;/.test(on) && /spreadsheetml.sheet=tapeo-excel.desktop;/.test(on) && /presentationml.presentation=tapeo-powerpoint.desktop;/.test(on), 'Word, Excel, PowerPoint gehen an tapeo');
ck(m.active(), 'als aktiv erkannt');
ck(/text\/plain=org.kde.kate.desktop;/.test(on) && /application\/pdf=okular.desktop;/.test(on), 'fremde Einträge bleiben');
m.on(dir); // zweimal an darf den gemerkten alten Standard nicht überschreiben
m.off(dir);
const off = fs.readFileSync(path.join(dir, 'mimeapps.list'), 'utf8');
ck(/wordprocessingml.document=libreoffice-writer.desktop;/.test(off), 'vorheriger Standard (LibreOffice) zurück');
ck(!/tapeo-/.test(off), 'keine tapeo-Einträge mehr');
ck(!m.active(), 'als aus erkannt');
process.exit(f ? 1 : 0);
