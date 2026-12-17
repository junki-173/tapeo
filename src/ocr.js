// Text aus dem Bildschirm kopieren (Seb, 18.12.2026: „sollte man in Spectacle integrieren“). Spectacle kann das ab Plasma 6.6
// selbst (Knopf „Text extrahieren“ beim Aufziehen), aber nur mit Tesseract und der Sprachdatei; voreingestellt ist Englisch.
// tapeo installiert beides und stellt die eigene Sprache ein.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const sys = require('./sysinstall');
const i18n = require('./i18n');
const { iniGet, iniSet } = require('./ini');
const { log } = require('./log');

const T3 = { de: 'deu', en: 'eng', fr: 'fra', es: 'spa', zh: 'chi_sim', ja: 'jpn', ru: 'rus' };
const SUSE = { deu: 'german', eng: 'english', fra: 'french', spa: 'spanish', chi_sim: 'chinese_simplified', jpn: 'japanese', rus: 'russian' };
const langs = () => [...new Set([T3[i18n.lang] || 'eng', 'eng'])];
function pkgs(f = sys.family()) {
  const l = langs();
  if (f === 'pacman') return ['tesseract', ...l.map(x => 'tesseract-data-' + x)];
  if (f === 'apt') return ['tesseract-ocr', ...l.map(x => 'tesseract-ocr-' + x.replace('_', '-'))];
  // Fedora: Spectacle sucht die Bibliothek ohne Versionsnummer, die liegt dort im -devel-Paket (bugs.kde.org 516162)
  if (f === 'dnf') return ['tesseract', 'tesseract-devel', ...l.filter(x => x !== 'eng').map(x => 'tesseract-langpack-' + x)];
  if (f === 'zypper') return ['tesseract-ocr', ...l.map(x => 'tesseract-ocr-traineddata-' + SUSE[x])];
  return null;
}
let ver;
function spectacle() {
  if (!desk.has('spectacle')) return null;
  if (ver === undefined) { try { const t = require('node:child_process').execFileSync('spectacle', ['--version'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }); ver = (t.match(/(\d+)\.(\d+)/) || []).slice(1).map(Number); } catch { ver = []; } }
  return ver;
}
// 6.6 und neuer; die alte Zählung (24.08, 25.04 …) hatte es noch nicht
const able = v => !!v && v.length === 2 && v[0] < 20 && (v[0] > 6 || (v[0] === 6 && v[1] >= 6));
const data = l => ['/usr/share/tessdata', '/usr/share/tesseract/tessdata', '/usr/share/tesseract-ocr/5/tessdata', '/usr/share/tesseract-ocr/4.00/tessdata'].some(d => fs.existsSync(path.join(process.env.TAPEO_TEST_TESS || '', d, l + '.traineddata')));
const rc = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'spectaclerc');
const readRc = () => { try { return fs.readFileSync(rc(), 'utf8'); } catch { return ''; } };
const ready = () => langs().every(data) && langs().every(l => (iniGet(readRc(), 'General', 'ocrLanguages') || 'eng').split(',').includes(l));
function info() { const v = spectacle(); return { show: able(v), ready: able(v) && ready(), can: sys.can() && !!pkgs() }; }
async function setup() {
  if (!langs().every(data) || !desk.has('tesseract')) {
    const f = sys.family(), p = pkgs(f); if (!p) return { ok: false, msg: '?' };
    const r = await sys.installPkgs(p); if (!r.ok) return r;
  }
  if (!langs().every(data)) return { ok: false, msg: langs().filter(l => !data(l)).join(', ') };
  fs.mkdirSync(path.dirname(rc()), { recursive: true }); fs.writeFileSync(rc(), iniSet(readRc(), 'General', 'ocrLanguages', langs().join(',')));
  log('Texterkennung in Spectacle: eingerichtet,', langs().join('+')); return { ok: true };
}

module.exports = { info, setup, pkgs, able };
