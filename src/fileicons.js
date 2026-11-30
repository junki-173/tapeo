// Office-Dateien im Dateimanager mit Word-, Excel- und PowerPoint-Symbol (Seb, 25.11.2026: .docx sahen aus wie
// gewöhnliche Textdokumente). Ein eigener Eintrag in der Typ-Datenbank des Nutzers (shared-mime-info,
// ~/.local/share/mime/packages/tapeo-office.xml) gibt den Office-Typen ein eigenes Symbol; die Symbole liegen im
// Symbol-Ordner des Nutzers (hicolor/scalable/mimetypes). Gilt für Dolphin, Nautilus, Thunar, Nemo …
// Das Symbol: weißes Blatt mit Eselsohr, darauf das Programm-Symbol (Original von der Webseite, wenn tapeo es hat,
// sonst Tapsi). Aus = Datei und Symbole weg, die Typen zeigen wieder das Symbol des Themas.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { TYPES } = require('./onedrive');
const { t: tr, N } = require('./i18n');

const data = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const pkgFile = () => path.join(data(), 'mime', 'packages', 'tapeo-office.xml');
const icoDir = () => path.join(data(), 'icons', 'hicolor', 'scalable', 'mimetypes');
const APPS = ['word', 'excel', 'powerpoint'];
const icoName = app => `tapeo-office-${app}`;

// Blatt mit Eselsohr, Programm-Symbol als eingebettetes PNG unten rechts groß.
function svg(png) {
  const b64 = fs.readFileSync(png).toString('base64');
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="256" height="256" viewBox="0 0 256 256">
<path d="M52 12h108l56 56v164a12 12 0 0 1-12 12H52a12 12 0 0 1-12-12V24a12 12 0 0 1 12-12z" fill="#fff" stroke="#c9ccd2" stroke-width="4"/>
<path d="M160 12v44a12 12 0 0 0 12 12h44" fill="#eef0f3" stroke="#c9ccd2" stroke-width="4" stroke-linejoin="round"/>
<path d="M66 92h86M66 112h100M66 132h70" stroke="#d9dce1" stroke-width="7" stroke-linecap="round"/>
<image x="76" y="132" width="132" height="112" preserveAspectRatio="xMidYMid meet" xlink:href="data:image/png;base64,${b64}" href="data:image/png;base64,${b64}"/>
</svg>
`;
}

function refresh() {
  if (process.env.TAPEO_TEST_DATA) return;
  for (const [c, a] of [['update-mime-database', [path.join(data(), 'mime')]], ['gtk-update-icon-cache', ['-f', '-t', path.join(data(), 'icons', 'hicolor')]], ['kbuildsycoca6', []], ['kbuildsycoca5', []]]) {
    try { execFile(c, a, { timeout: 20000 }, () => {}).on('error', () => {}); } catch {}
  }
}

// which: Liste der Programme ('word', 'excel', 'powerpoint'); iconOf(app) = Pfad zum PNG des Programm-Symbols.
function apply(which, iconOf) {
  const want = APPS.filter(a => which.includes(a));
  fs.mkdirSync(icoDir(), { recursive: true });
  for (const a of APPS) {
    const f = path.join(icoDir(), icoName(a) + '.svg');
    if (want.includes(a)) { try { fs.writeFileSync(f, svg(iconOf(a))); } catch (e) { require('./log').log('Datei-Symbol', a, e.message); } }
    else { try { fs.unlinkSync(f); } catch {} }
  }
  if (!want.length) { try { fs.unlinkSync(pkgFile()); } catch {} refresh(); return { ok: true, msg: tr('Office-Dateien zeigen wieder die Symbole deines Themas.') }; }
  const types = Object.values(TYPES).filter(t => want.includes(t.app));
  const seen = new Set();
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<!-- Von tapeo angelegt: Office-Symbole für Office-Dateien. -->',
    '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">',
    ...types.filter(t => !seen.has(t.mime) && seen.add(t.mime)).map(t => `  <mime-type type="${t.mime}"><icon name="${icoName(t.app)}"/></mime-type>`),
    '</mime-info>', ''].join('\n');
  fs.mkdirSync(path.dirname(pkgFile()), { recursive: true });
  fs.writeFileSync(pkgFile(), xml);
  refresh();
  return { ok: true, msg: tr('Office-Dateien zeigen jetzt Office-Symbole. Ein offener Dateimanager zeigt sie nach einem Neustart.') };
}
const active = () => { try { const t = fs.readFileSync(pkgFile(), 'utf8'); return APPS.filter(a => t.includes(icoName(a))); } catch { return []; } };

module.exports = { apply, active, APPS, pkgFile, icoDir };
