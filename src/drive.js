// OneDrive-Speicher und Kontoart für die Kontokarte im Launcher (Merkzettel 26.11.2026).
// Nur, wenn „Office-Dateien per Doppelklick“ schon einmal eine Zustimmung bekommen hat (onedrive.bin):
// dann holt tapeo mit denselben Rechten (Files.ReadWrite, User.Read) ohne Fenster
//   GET /me/drive?$select=driveType,quota  → belegt/gesamt, privat oder Firma/Schule
//   GET /me/licenseDetails                 → Lizenzen bei Firmen- und Schulkonten (privat: gibt es nicht)
// Private Konten verraten ihr Abo nicht; die Speichergröße lässt es nur vermuten (1 TB → Personal/Family,
// 100 GB → Basic, 5 GB → kostenlos). Darum steht dort „vermutlich“. Gespeichert in drive.json, höchstens einmal je Stunde.
const fs = require('node:fs');
const path = require('node:path');
const { log } = require('./log');
const i18n = require('./i18n');
const { t: tr, N } = i18n;

const GB = 1024 ** 3, TB = 1024 ** 4;
const SKU = {
  O365_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic', O365_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard',
  SPB: 'Microsoft 365 Business Premium', O365_BUSINESS: 'Microsoft 365 Apps for business', OFFICESUBSCRIPTION: 'Microsoft 365 Apps for enterprise',
  STANDARDPACK: 'Office 365 E1', ENTERPRISEPACK: 'Office 365 E3', ENTERPRISEPREMIUM: 'Office 365 E5',
  SPE_E3: 'Microsoft 365 E3', SPE_E5: 'Microsoft 365 E5', SPE_F1: 'Microsoft 365 F3', DESKLESSPACK: 'Office 365 F3',
  STANDARDWOFFPACK_STUDENT: N('Office 365 A1 (Schüler/Studierende)'), STANDARDWOFFPACK_FACULTY: N('Office 365 A1 (Lehrkräfte)'),
  M365EDU_A3_STUDENT: N('Microsoft 365 A3 (Schüler/Studierende)'), M365EDU_A3_FACULTY: N('Microsoft 365 A3 (Lehrkräfte)'),
  M365EDU_A5_STUDENT: N('Microsoft 365 A5 (Schüler/Studierende)'), M365EDU_A5_FACULTY: N('Microsoft 365 A5 (Lehrkräfte)'),
  STANDARDWOFFPACK_IW_STUDENT: N('Office 365 A1 Plus (Schüler/Studierende)'), STANDARDWOFFPACK_IW_FACULTY: N('Office 365 A1 Plus (Lehrkräfte)'),
};
// Nur Pakete mit Office/OneDrive zeigen, nicht jede Zusatzlizenz (Power BI, Teams-Telefonie …)
const OFFICEISH = /^(O365|OFFICE|SPB|SPE_|ENTERPRISE|STANDARD|DESKLESS|M365)/;

const file = base => path.join(base, 'drive.json');
const read = base => { try { return JSON.parse(fs.readFileSync(file(base), 'utf8')); } catch { return null; } };
const clear = base => { try { fs.unlinkSync(file(base)); } catch {} };

function guessPersonal(total) {
  if (!total) return null;
  if (total >= 1.9 * TB) return N('Microsoft 365 mit Zusatzspeicher');
  if (total >= 0.9 * TB) return N('Microsoft 365 Personal oder Family');
  if (total >= 90 * GB) return 'Microsoft 365 Basic';
  if (total <= 15 * GB) return N('kostenloser Speicher');
  return null;
}

// Holt den Stand neu, wenn es eine Zustimmung gibt. graph: od.Graph (wird nie interaktiv).
async function refresh(base, graph, { force = false } = {}) {
  const old = read(base);
  if (!force && old && Date.now() - (old.checked || 0) < 3600e3) return old;
  if (!fs.existsSync(path.join(base, 'onedrive.bin'))) return old;
  try {
    const d = await graph.req('GET', '/me/drive?$select=driveType,quota');
    const q = (d && d.quota) || {};
    const out = { checked: Date.now(), type: d && d.driveType === 'personal' ? 'personal' : 'work', used: q.used || 0, total: q.total || 0, state: q.state || 'normal', plans: [] };
    if (out.type === 'work') {
      try {
        const l = await graph.req('GET', '/me/licenseDetails?$select=skuPartNumber');
        out.plans = [...new Set(((l && l.value) || []).map(x => x.skuPartNumber).filter(s => s && OFFICEISH.test(s)).map(s => SKU[s] || s))].slice(0, 3);
      } catch (e) { log('Lizenzen:', e.status || '', e.message); }
    } else { const g = guessPersonal(out.total); if (g) out.plans = [g]; out.guess = true; }
    fs.writeFileSync(file(base), JSON.stringify(out));
    return out;
  } catch (e) { log('OneDrive-Speicher:', e.code || e.status || '', e.message); return old; }
}

// Für die Anzeige: „312 GB von 1 TB belegt“
function fmt(n) {
  if (n >= TB) return (n / TB).toLocaleString(i18n.locale, { maximumFractionDigits: n >= 10 * TB ? 0 : 1 }) + ' TB';
  if (n >= GB) return (n / GB).toLocaleString(i18n.locale, { maximumFractionDigits: n >= 10 * GB ? 0 : 1 }) + ' GB';
  return Math.max(0, Math.round(n / 1024 ** 2)).toLocaleString(i18n.locale) + ' MB';
}
function view(d, msa) {
  const kind = d ? (d.type === 'personal' ? tr('Privates Konto') : tr('Firmen- oder Schulkonto')) : (msa ? tr('Privates Konto') : null);
  const plans = d && d.plans && d.plans.length ? d.plans.map(p => tr(p)).join(', ') : null;
  if (!d || !d.total) return { kind, plan: plans, guess: !!(d && d.guess) };
  return { kind, plan: plans, guess: !!d.guess, used: d.used, total: d.total,
    pct: Math.min(100, Math.round(d.used / d.total * 1000) / 10), text: tr('{0} von {1} belegt', fmt(d.used), fmt(d.total)), warn: d.state && d.state !== 'normal' };
}

module.exports = { refresh, read, clear, view, guessPersonal, fmt };
