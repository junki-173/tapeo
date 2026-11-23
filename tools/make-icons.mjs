// Erzeugt die Symbole (256 px PNG): Tapsi (Maskottchen von tapaint) hält je App einen
// passenden Gegenstand. Keine Microsoft-Logos. Braucht rsvg-convert.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'assets', 'icons');
const tmp = mkdtempSync(join(tmpdir(), 'tapeo-'));
const K = '#2a2a30';
const O = `stroke="${K}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;

// Tapsi ohne Pinsel (Formen wie img/tapsi.svg in tapaint).
const TAPSI = `
<rect x="64" y="128" width="16" height="36" rx="8" fill="${K}"/><rect x="128" y="128" width="16" height="36" rx="8" fill="${K}"/>
<rect x="80" y="132" width="15" height="32" rx="7.5" fill="#1f1f24"/><rect x="142" y="130" width="15" height="34" rx="7.5" fill="#1f1f24"/>
<ellipse cx="112" cy="112" rx="58" ry="38" fill="${K}"/>
<path d="M98 76C120 72 150 78 162 96C170 110 166 128 150 140C130 146 108 144 96 132C104 116 104 94 98 76Z" fill="#f2efe8"/>
<path d="M66 92C50 84 32 86 24 98C18 108 22 120 34 124C46 128 60 124 70 116Z" fill="${K}"/>
<path d="M28 100C18 102 10 110 9 120C8 127 12 131 17 129C20 128 20 123 19 120C20 114 24 110 30 109Z" fill="${K}"/>
<circle cx="64" cy="80" r="11" fill="${K}"/><circle cx="64" cy="80" r="6" fill="#f2efe8"/>
<circle cx="44" cy="100" r="3.2" fill="#fff"/><circle cx="44.6" cy="100.6" r="1.7" fill="#111"/>
<ellipse cx="50" cy="112" rx="5" ry="3" fill="#ff8fa3" opacity=".55"/>`;

// Gegenstände am Rüssel (Koordinaten wie Tapsi; Rüsselspitze bei 15/129).
const line = (c, d) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>`;
const PROP = {
  doc: c => `<path d="M-12 128h34l12 12v38h-46z" fill="#fff" ${O}/><path d="M22 128v12h12" fill="#e6e9f2" ${O}/>` +
    line(c, 'M-4 146h28M-4 156h28M-4 166h18'),
  grid: c => `<rect x="-14" y="130" width="50" height="46" rx="5" fill="#fff" ${O}/><path d="M-14 130h50v12h-50z" fill="${c}" ${O}/>` +
    `<path d="M-14 153h50M-14 164h50M3 142v34M20 142v34" fill="none" stroke="${K}" stroke-width="2"/>`,
  slide: c => `<rect x="-16" y="130" width="54" height="38" rx="5" fill="#fff" ${O}/><path d="M11 168v8M0 178h22" fill="none" ${O}/>` +
    `<rect x="-8" y="150" width="8" height="12" fill="${c}"/><rect x="4" y="142" width="8" height="20" fill="${c}"/><rect x="16" y="147" width="8" height="15" fill="${c}"/>`,
  mail: c => `<rect x="-16" y="134" width="54" height="38" rx="5" fill="#fff" ${O}/><path d="M-15 137l26 20 26-20" fill="none" stroke="${c}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/>`,
  note: c => `<rect x="-10" y="128" width="42" height="50" rx="5" fill="${c}" ${O}/><rect x="-2" y="138" width="26" height="12" rx="2" fill="#fff"/>` +
    `<path d="M-14 138h8M-14 150h8M-14 162h8" fill="none" ${O}/>`,
  cloud: c => `<path d="M-6 176h36a13 13 0 0 0 2-26 18 18 0 0 0-34-4 15 15 0 0 0-4 30z" fill="#fff" ${O}/>` +
    `<path d="M11 170v-14M5 162l6-6 6 6" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  chat: c => `<path d="M-14 132h44a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6h-22l-12 10v-10h-10a6 6 0 0 1-6-6v-24a6 6 0 0 1 6-6z" fill="#fff" ${O}/>` +
    `<circle cx="-2" cy="150" r="3.4" fill="${c}"/><circle cx="10" cy="150" r="3.4" fill="${c}"/><circle cx="22" cy="150" r="3.4" fill="${c}"/>`,
  brush: () => `<path d="M13 127L-2 166" stroke="#8a5a2b" stroke-width="5" stroke-linecap="round"/><path d="M-2 166c-6 9-3 17 2 19c6-2 9-10 4-19z" fill="#f5bf2a" ${O}/>`,
  web: c => `<circle cx="11" cy="154" r="24" fill="#fff" ${O}/><path d="M-13 154h48M11 130c-10 12-10 36 0 48M11 130c10 12 10 36 0 48" fill="none" stroke="${c}" stroke-width="2.6"/>`,
  none: () => '',
};
// Helle Kachel in der App-Farbe, Tapsi schaut von rechts herein.
const tile = (color, glyph) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
<defs><clipPath id="c"><rect x="12" y="12" width="232" height="232" rx="52"/></clipPath>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".55"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>
<rect x="12" y="12" width="232" height="232" rx="52" fill="#fff"/><rect x="12" y="12" width="232" height="232" rx="52" fill="url(#g)"/>
<g clip-path="url(#c)"><g transform="translate(50 -92) scale(1.72)"><ellipse cx="100" cy="168" rx="80" ry="7" fill="#000" opacity=".12"/>${TAPSI}${(PROP[glyph] || PROP.web)(color)}</g></g></svg>`;
const png = (name, svg) => { const f = join(tmp, name + '.svg'); writeFileSync(f, svg); execFileSync('rsvg-convert', ['-w', '256', '-h', '256', f, '-o', join(out, name + '.png')]); };

const require = createRequire(import.meta.url);
const apps = require(join(root, 'src', 'apps.js')).load('/nonexistent', {});
for (const a of apps) png(a.id, tile(a.color, a.glyph));
png('web', tile('#8a94a6', 'web'));
// Neutraler Platzhalter, solange ein Original-Symbol noch nicht geholt ist.
png('blank', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect x="12" y="12" width="232" height="232" rx="52" fill="#d9d6cf"/></svg>`);
// Launcher: Tapsi im Büro – sitzt am Schreibtisch vor dem Bildschirm, der Rüssel tippt auf der Tastatur.
// Auf dem Bildschirm ein App-Fenster mit drei Kacheln (eigene Zeichnung, kein Microsoft-Logo). Hellblaue Wand,
// damit tapeo sich vom gelben tapaint-Symbol abhebt.
const OFFICE = `
<rect x="164" y="30" width="48" height="36" rx="5" fill="#fff" opacity=".75" ${O}/><path d="M188 30v36M164 48h48" stroke="${K}" stroke-width="2" opacity=".5"/>
<rect x="206" y="88" width="46" height="96" rx="14" fill="#5b6270" ${O}/>
<rect x="12" y="52" width="84" height="82" rx="9" fill="#2f3440" ${O}/>
<rect x="19" y="59" width="70" height="64" rx="4" fill="#fff"/>
<path d="M19 63a4 4 0 0 1 4-4h62a4 4 0 0 1 4 4v8H19z" fill="#3b6fd8"/>
<circle cx="25.5" cy="65" r="2.2" fill="#fff"/><circle cx="32.5" cy="65" r="2.2" fill="#fff" opacity=".7"/>
<rect x="25" y="80" width="16" height="35" rx="4" fill="#2b7cd3"/><rect x="46" y="80" width="16" height="35" rx="4" fill="#21a366"/><rect x="67" y="80" width="16" height="35" rx="4" fill="#d35230"/>
<g transform="translate(70 10) scale(1.1)">${TAPSI}</g>
<rect x="-10" y="176" width="276" height="12" fill="#c98b4e" ${O}/><rect x="-10" y="187" width="276" height="90" fill="#a8703d"/>
<path d="M-10 196h276" stroke="#8f5d31" stroke-width="2"/>
<rect x="46" y="132" width="13" height="32" fill="#5b6270" ${O}/><path d="M28 176c0-7 9-10 24-10s24 3 24 10z" fill="#5b6270" ${O}/>
<rect x="66" y="168" width="60" height="9" rx="3" fill="#e9e4da" ${O}/><path d="M73 172.5h46" stroke="${K}" stroke-width="1.6" stroke-dasharray="3 3"/>
<path d="M196 152h22v20a6 6 0 0 1-6 6h-10a6 6 0 0 1-6-6z" fill="#f5bf2a" ${O}/><path d="M218 157c8 0 8 12 0 12" fill="none" ${O}/>
<path d="M203 146c-3-5 3-7 0-12M211 146c-3-5 3-7 0-12" fill="none" stroke="${K}" stroke-width="2" stroke-linecap="round" opacity=".45"/>`;
export const TAPEO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
<defs><clipPath id="c"><rect x="12" y="12" width="232" height="232" rx="52"/></clipPath></defs>
<rect x="12" y="12" width="232" height="232" rx="52" fill="#dbe7f8"/><g clip-path="url(#c)">${OFFICE}</g></svg>`;
png('tapeo', TAPEO_SVG);
console.log('Symbole in', out);
