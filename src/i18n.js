// Übersetzungen. Die Texte stehen im Code auf Deutsch (Quellsprache), die übrigen Sprachen in
// src/i18n/<code>.json als { "deutscher Text": "Übersetzung" }. Platzhalter: {0}, {1} …
// Sprache: Einstellung im Launcher (config.json "lang"), sonst die des Systems, sonst Englisch.
//
// Translations. Source strings in the code are German; other languages live in
// src/i18n/<code>.json as { "German text": "translation" }. Placeholders: {0}, {1} …
// Language: launcher setting (config.json "lang"), else the system language, else English.
const fs = require('node:fs');
const path = require('node:path');

const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['zh', '中文'], ['ja', '日本語'], ['ru', 'Русский']];
const CODES = LANGS.map(l => l[0]);
const LOCALE = { en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', zh: 'zh-CN', ja: 'ja-JP', ru: 'ru-RU' };
let lang = 'en', dict = {};

const pick = s => { const c = String(s || '').toLowerCase().replace(/[_.@].*$/, '').slice(0, 2); return CODES.includes(c) ? c : ''; };

// Sprache des Systems aus der Umgebung (wie gettext: LANGUAGE, LC_ALL, LC_MESSAGES, LANG), sonst Electron.
function systemLang() {
  for (const k of ['LANGUAGE', 'LC_ALL', 'LC_MESSAGES', 'LANG']) {
    const v = process.env[k]; if (!v || v === 'C' || v === 'POSIX' || /^C\./.test(v)) continue;
    for (const part of v.split(':')) { const c = pick(part); if (c) return c; }
  }
  try { const { app } = require('electron'); if (app && app.isReady && app.isReady()) { const c = pick(app.getLocale()); if (c) return c; } } catch {}
  return 'en';
}

function load(code) {
  if (code === 'de') return {};
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'i18n', code + '.json'), 'utf8')); } catch { return {}; }
}

// pref: 'de' | 'en' | … | '' (= Systemsprache)
function setLang(pref) {
  const c = pick(pref) || pick(process.env.TAPEO_LANG) || systemLang();
  lang = c; dict = load(c);
  return lang;
}

// Liest die gewählte Sprache aus config.json (für Prozesse ohne eigenen Zustand: Apps, Emoji-Fenster).
function fromConfig(base) {
  let pref = '';
  try { pref = JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8')).lang || ''; } catch {}
  return setLang(pref);
}

function t(s, ...a) {
  const r = Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s;
  return a.length ? r.replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m)) : r;
}

// Für das Emoji-Fenster: Wörterbuch plus Emoji-Namen in der gewählten Sprache (src/emoji/names-<code>.json, fehlt bei de/en).
function emojiPack() {
  let local = null;
  if (!['de', 'en'].includes(lang)) { try { local = JSON.parse(fs.readFileSync(path.join(__dirname, 'emoji', 'names-' + lang + '.json'), 'utf8')); } catch {} }
  return { lang, dict, local };
}

// N: markiert Texte in festen Tabellen für die Übersetzung; übersetzt wird erst beim Anzeigen mit t().
const N = s => s;

// Fenster mit eigenem Preload (consent/, emoji/) holen sich Sprache und Wörterbuch synchron (nur im Hauptprozess).
try { const { ipcMain } = require('electron'); if (ipcMain && ipcMain.on) ipcMain.on('i18n-dict', e => { e.returnValue = { lang, dict }; }); } catch {}

setLang('');
module.exports = { t, N, emojiPack, setLang, fromConfig, LANGS, CODES, get lang() { return lang; }, get locale() { return LOCALE[lang] || 'en-US'; }, get dict() { return dict; } };
