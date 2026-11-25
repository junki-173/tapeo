// Katalog der Kacheln. Jede App bekommt ein eigenes Fenster, ein eigenes Symbol
// und eine eigene Kennung (tapeo-<id>), damit die Taskleiste sie getrennt zeigt.
// Eigene Web-Apps: ~/.config/tapeo/apps.json mit derselben Form ergänzt die Liste.
const fs = require('node:fs');

// Öffentliche Adressen der Produktsymbole bei Microsoft (ohne Anmeldung abrufbar). Tapeo liefert sie
// nicht mit; mit dem Schalter "Original-Symbole" holt der Rechner sie selbst. Mehrere Kandidaten,
// der erste erreichbare gilt; nach der Anmeldung ersetzt sie das Symbol der App-Seite.
const BRAND = n => [
  `https://res.cdn.office.net/files/fabric-cdn-prod_20230815.002/assets/brand-icons/product/svg/${n}_48x1.svg`,
  `https://static2.sharepointonline.com/files/fabric/assets/brand-icons/product/svg/${n}_48x1.svg`,
];
const APPS = [
  { id: 'word', pub: BRAND('word'), name: 'Word', glyph: 'doc', color: '#3f6fd9', url: 'https://www.office.com/launch/word', sync: true },
  { id: 'excel', pub: BRAND('excel'), name: 'Excel', glyph: 'grid', color: '#2f9e6b', url: 'https://www.office.com/launch/excel', sync: true },
  { id: 'powerpoint', pub: BRAND('powerpoint'), name: 'PowerPoint', glyph: 'slide', color: '#d9743f', url: 'https://www.office.com/launch/powerpoint', sync: true },
  { id: 'outlook', pub: BRAND('outlook'), name: 'Outlook', glyph: 'mail', color: '#3fa7d9', url: 'https://outlook.office.com/mail/',
    // Private Konten haben ihr Postfach unter outlook.live.com; outlook.office.com führt sie nur auf eine Microsoft-Seite.
    urlMsa: 'https://outlook.live.com/mail/', sync: true },
  { id: 'onenote', pub: BRAND('onenote'), name: 'OneNote', glyph: 'note', color: '#8b5fd9', url: 'https://www.office.com/launch/onenote', sync: true },
  { id: 'onedrive', pub: BRAND('onedrive'), name: 'OneDrive', glyph: 'cloud', color: '#4a8fe0', url: 'https://onedrive.live.com/', sync: true },
  { id: 'teams', pub: BRAND('teams'), name: 'Teams', glyph: 'chat', color: '#6a6fd9', url: 'https://teams.microsoft.com/',
    urlMsa: 'https://teams.live.com/v2/', sync: true },
  // tapaint (tapaint.app) gehört zu tapeo: das Bildbearbeitungsprogramm der Suite, ohne Microsoft-Anmeldung.
  // Original-Symbol = das tapaint-Logo (Tapsi-Kopf auf gelbem Kreis), öffentlich abrufbar.
  { id: 'tapaint', pub: ['https://tapaint.app/logo/icon-512.png'], name: 'Tapaint', glyph: 'brush', color: '#c9972b', url: 'https://tapaint.app/editor', sync: false,
    inside: ['tapaint.app', 'graint.net', 'google.com', 'googleusercontent.com', 'stripe.com', 'ko-fi.com'] },
];

// Seiten, die im Programm bleiben dürfen (Anmeldung, Dokumente). Zugleich die
// Domains, deren Cookies zwischen den Apps geteilt werden (ein Login für alle).
const MS_DOMAINS = [
  'microsoft.com', 'microsoftonline.com', 'microsoft365.com', 'cloud.microsoft', 'live.com', 'live.net',
  'office.com', 'office.net', 'office365.com', 'officeapps.live.com', 'sharepoint.com', 'onenote.com',
  'onedrive.com', '1drv.ms', 'msauth.net', 'msftauth.net', 'msauthimages.net', 'skype.com', 'static.microsoft',
  // Wo OneDrive die Dateien selbst ausliefert („Kopie herunterladen“): bleibt in tapeo, damit der Speichern-Dialog
  // kommt, statt dass der Browser die Datei holt (und sie womöglich gleich wieder mit tapeo öffnet).
  '1drv.com', 'microsoftpersonalcontent.com', 'sharepointonline.com', 'svc.ms',
];

function load(userFile, env = process.env) {
  // Nur für Tests: kompletter Ersatz der Liste.
  if (env.TAPEO_TEST_APPS) return JSON.parse(env.TAPEO_TEST_APPS);
  let extra = [];
  try { extra = JSON.parse(fs.readFileSync(userFile, 'utf8')); } catch {}
  const ok = a => a && /^[a-z0-9-]{1,32}$/.test(a.id || '') && /^https:\/\//.test(a.url || '') && a.name;
  const list = APPS.slice();
  for (const a of Array.isArray(extra) ? extra.filter(ok) : []) {
    if (!list.some(x => x.id === a.id)) list.push({ glyph: 'web', color: '#6b7280', sync: false, ...a });
  }
  return list;
}

const host = u => { try { return new URL(u).hostname; } catch { return ''; } };
const inDomains = (h, list) => list.some(d => h === d || h.endsWith('.' + d));
function insideFor(a, env = process.env) {
  const own = host(a.url);
  const list = [...(a.inside || []), ...(a.sync ? syncDomains(env) : []), own];
  return u => inDomains(host(u), list);
}
function syncDomains(env = process.env) {
  return env.TAPEO_TEST_DOMAINS ? env.TAPEO_TEST_DOMAINS.split(',') : MS_DOMAINS;
}

module.exports = { load, insideFor, syncDomains, inDomains };
