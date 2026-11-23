// Wer ist angemeldet? Name, Adresse und Profilbild aus der Kopfzeile der Microsoft-Seite (Kontomenü "MeControl"),
// gelesen in einem unsichtbaren Fenster mit der gemeinsamen Anmeldung. Gespeichert in account.json/account.png,
// damit der Launcher es sofort zeigt. Microsoft ändert die Seiten öfter: findet sich nichts, bleibt es beim
// schlichten "Angemeldet" (keine Fehlermeldung).
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { log } = require('./log');

const SCRAPE = `(() => {
  const q = s => document.querySelector(s);
  const txt = s => { const e = q(s); return e ? e.textContent.trim() : ''; };
  let name = txt('#mectrl_currentAccount_primary'), mail = txt('#mectrl_currentAccount_secondary');
  const trig = q('#mectrl_main_trigger') || q('[data-tid="me-control-avatar-trigger"]') || q('button[aria-label*="Account manager"], button[aria-label*="Konto-Manager"], button[aria-label*="Kontoverwaltung"]');
  if (!name && trig) { const a = trig.getAttribute('aria-label') || ''; const m = a.match(/(?:for|für)\\s+(.+)$/i); if (m) name = m[1].trim(); }
  let pic = '';
  const imgs = ['#mectrl_currentAccount_picture img', '#mectrl_headerPicture img', 'img.mectrl_profilepic', '#O365_MainLink_MePhoto img'];
  for (const s of imgs) { const e = q(s); if (e && e.src && !/\\.svg|data:image\\/svg/.test(e.src)) { pic = e.src; break; } }
  if (!pic) for (const s of ['#mectrl_headerPicture', '#mectrl_currentAccount_picture .mectrl_profilepic', '.mectrl_profilepic']) {
    const e = q(s); const bg = e && getComputedStyle(e).backgroundImage; const m = bg && bg.match(/url\\(["']?(.*?)["']?\\)/); if (m && m[1]) { pic = m[1]; break; }
  }
  if (!pic && trig) { const i = trig.querySelector('img'); if (i && i.src) pic = i.src; }
  return { name, mail, pic, clicked: !!window.__tapeoClicked, hasTrig: !!trig };
})()`;
// Bild im Fenster selbst laden (gleiche Cookies, auch blob:), als data:-Adresse zurück.
const READPIC = u => `fetch(${JSON.stringify(u)}, { credentials: 'include' }).then(r => r.ok ? r.blob() : null).then(b => b && b.size > 200 ? new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); }) : '').catch(() => '')`;

const files = base => ({ json: path.join(base, 'account.json'), png: path.join(base, 'account.png') });
function read(base) { try { return JSON.parse(fs.readFileSync(files(base).json, 'utf8')); } catch { return null; } }
function clear(base) { for (const f of Object.values(files(base))) { try { fs.unlinkSync(f); } catch {} } }

async function fetchAccount(base, { msa = false, ua } = {}) {
  const url = process.env.TAPEO_TEST_ACCOUNT || (msa ? 'https://account.microsoft.com/' : 'https://www.office.com/');
  const w = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { contextIsolation: true, sandbox: true } });
  try {
    w.webContents.setAudioMuted(true);
    if (ua) w.webContents.setUserAgent(ua(w.webContents.getUserAgent()));
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.loadURL(url).catch(() => {});
    let got = null, extra = 0;
    for (let i = 0; i < 40 && !w.isDestroyed(); i++) {
      await new Promise(ok => setTimeout(ok, 1000));
      let r; try { r = await w.webContents.executeJavaScript(SCRAPE); } catch { continue; }
      if (r.name && (r.pic || i > 25) && (r.mail || !r.hasTrig || (r.clicked && ++extra > 3))) { got = r; break; }
      // Das Kontomenü füllt sich bei manchen Seiten erst nach dem Öffnen: einmal anklicken.
      if (r.hasTrig && !r.clicked && (i > 4 || r.name)) await w.webContents.executeJavaScript(`window.__tapeoClicked = 1; (document.querySelector('#mectrl_main_trigger') || document.querySelector('[data-tid="me-control-avatar-trigger"]'))?.click()`).catch(() => {});
      if (r.name) got = r;
    }
    if (!got || !got.name) { log('Konto: Name nicht gefunden auf', w.isDestroyed() ? url : w.webContents.getURL()); return read(base); }
    const f = files(base);
    let pic = false;
    if (got.pic) {
      const data = await w.webContents.executeJavaScript(READPIC(got.pic)).catch(() => '');
      const m = /^data:image\/[a-z+]+;base64,(.+)$/.exec(data || '');
      if (m) { fs.writeFileSync(f.png, Buffer.from(m[1], 'base64')); pic = true; }
    }
    if (!pic) { try { fs.unlinkSync(f.png); } catch {} }
    const prev = read(base) || {};
    const info = { ...prev, name: got.name, mail: got.mail || prev.mail || '', pic, checked: Date.now() };
    fs.writeFileSync(f.json, JSON.stringify(info));
    log('Konto erkannt', pic ? 'mit Bild' : 'ohne Bild');
    return info;
  } catch (e) { log('Konto:', e.message); return read(base); } finally { if (!w.isDestroyed()) w.destroy(); }
}

module.exports = { fetchAccount, read, clear, files };
