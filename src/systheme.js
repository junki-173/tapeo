// Farben wie das System (Seb, 23.11.2026: „etwas zu beige … kann man tapeo und alle seine Apps ans System angleichen?
// mein Firefox etc. ist weißer“). KDE: Farbschema aus ~/.config/kdeglobals ([Colors:Window] Hintergrund des Fensters,
// [Colors:View] Karten und Eingabefelder, [Colors:Selection] Markierung). Sonst neutrale Grautöne, hell oder dunkel
// nach dem System (prefers-color-scheme). Wird per insertCSS in Launcher und Emoji-Fenster gelegt (CSP bleibt streng).
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function ini(file) {
  const out = {}; let sec = '';
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const raw of t.split('\n')) {
    const l = raw.trim();
    const m = l.match(/^\[(.+)\]$/); if (m) { sec = m[1]; continue; }
    const i = l.indexOf('='); if (i > 0 && sec) (out[sec] = out[sec] || {})[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return out;
}
const rgb = v => { const m = String(v || '').match(/^(\d+),(\d+),(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; };
const css = c => `rgb(${c[0]},${c[1]},${c[2]})`;
const mix = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

function kde() {
  const home = process.env.TAPEO_TEST_HOME || os.homedir();
  const k = ini(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'kdeglobals'));
  const win = rgb(k['Colors:Window'] && k['Colors:Window'].BackgroundNormal);
  const fg = rgb(k['Colors:Window'] && k['Colors:Window'].ForegroundNormal);
  if (!win || !fg) return null;
  const view = rgb(k['Colors:View'] && k['Colors:View'].BackgroundNormal) || win;
  const sel = rgb(k['Colors:Selection'] && k['Colors:Selection'].BackgroundNormal);
  return { bg: win, card: view, fg, sel };
}

// CSS-Variablen für Launcher und Emoji-Fenster. Ohne KDE-Schema: nur die neutrale Grundfarbe (Datei-CSS).
function cssVars() {
  const k = kde(); if (!k) return '';
  const dark = lum(k.bg) < 0.45;
  const line = mix(k.bg, k.fg, dark ? 0.18 : 0.12), mut = mix(k.fg, k.bg, 0.4), selBg = mix(k.card, k.fg, dark ? 0.16 : 0.08);
  const v = { '--bg': css(k.bg), '--card': css(k.card), '--fg': css(k.fg), '--mut': css(mut), '--line': css(line), '--acc': css(k.fg), '--sel': css(selBg) };
  if (k.sel) v['--hl'] = css(k.sel);
  return ':root{' + Object.entries(v).map(([a, b]) => `${a}:${b} !important`).join(';') + '}';
}
// An ein Fenster hängen: bei jedem Laden neu (Farbschema kann sich ändern).
function apply(win) {
  const add = () => { const c = cssVars(); if (c) win.webContents.insertCSS(c).catch(() => {}); };
  win.webContents.on('dom-ready', add);
}

module.exports = { cssVars, apply };
