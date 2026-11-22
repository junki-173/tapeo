// Original-Symbol einer Web-App: wird nicht mitgeliefert, sondern (nur wenn der Schalter an ist)
// von der Webseite selbst geholt, so wie ein Browser es für eine installierte Web-App tut,
// und als 256-px-PNG unter ~/.config/tapeo/icons/<id>.png abgelegt.
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { log } = require('./log');

const FIND = `(() => { const out = []; for (const l of document.querySelectorAll('link[rel]')) { const r = l.rel.toLowerCase();
  if (r === 'manifest') out.push({ href: l.href, manifest: true });
  else if (r.includes('icon')) out.push({ href: l.href, sizes: l.sizes ? l.sizes.value : '', rel: r, type: l.type || '' }); }
  out.push({ href: location.origin + '/favicon.ico', sizes: '', rel: 'fallback', type: '' }); return out; })()`;

function score(c) {
  const m = [...String(c.sizes || '').matchAll(/(\d+)x(\d+)/g)].map(x => +x[1]);
  if (m.length) return Math.max(...m);
  if (/svg/.test(c.type || '') || /\.svg(\?|$)/.test(c.href)) return 512;
  if (/apple-touch/.test(c.rel || '')) return 180;
  if (c.rel === 'fallback') return 16;
  return 48;
}
const MIME = { png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

async function get(ses, url, max = 2 * 1024 * 1024) {
  const r = await ses.fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > max) throw new Error('Größe ' + buf.length);
  return { buf, type: (r.headers.get('content-type') || '').split(';')[0].trim() };
}

// Beliebiges Bildformat (ICO, SVG, PNG …) über Chromium selbst in ein PNG wandeln.
async function toPng(buf, mime) {
  const w = new BrowserWindow({ show: false, width: 300, height: 300, webPreferences: { partition: 'tapeo-icon', sandbox: true, contextIsolation: true } });
  try {
    await w.loadURL('data:text/html,<meta charset=utf-8>');
    const src = `data:${mime};base64,${buf.toString('base64')}`;
    const res = await w.webContents.executeJavaScript(`new Promise(ok => { const i = new Image();
      i.onload = () => { const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
        const iw = i.naturalWidth || S, ih = i.naturalHeight || S, f = Math.min(S / iw, S / ih), dw = iw * f, dh = ih * f;
        x.imageSmoothingQuality = 'high'; x.drawImage(i, (S - dw) / 2, (S - dh) / 2, dw, dh);
        ok({ d: c.toDataURL('image/png'), w: iw }); };
      i.onerror = () => ok(null); i.src = ${JSON.stringify(src)}; setTimeout(() => ok(null), 5000); })`);
    if (!res) return null;
    return { png: Buffer.from(res.d.split(',')[1], 'base64'), w: res.w };
  } finally { if (!w.isDestroyed()) w.destroy(); }
}

async function fetchIcon(wc, file) {
  const ses = wc.session;
  let list = await wc.executeJavaScript(FIND, true);
  const cands = [];
  for (const c of list) {
    if (!/^https?:/.test(c.href || '')) continue;
    if (!c.manifest) { cands.push(c); continue; }
    try {
      const m = JSON.parse((await get(ses, c.href, 300000)).buf.toString('utf8'));
      for (const i of m.icons || []) cands.push({ href: new URL(i.src, c.href).href, sizes: i.sizes || '', type: i.type || '', rel: 'manifest' });
    } catch (e) { log('Symbol: Manifest', e.message); }
  }
  cands.sort((a, b) => score(b) - score(a));
  for (const c of cands.slice(0, 6)) {
    try {
      const { buf, type } = await get(ses, c.href);
      const ext = (new URL(c.href).pathname.split('.').pop() || '').toLowerCase();
      const mime = /^image\//.test(type) ? type : (MIME[ext] || c.type || 'image/png');
      const out = await toPng(buf, mime);
      if (!out) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp'; fs.writeFileSync(tmp, out.png); fs.renameSync(tmp, file);
      log('Symbol geholt:', c.href, out.w + ' px');
      return true;
    } catch (e) { log('Symbol:', c.href, e.message); }
  }
  return false;
}

// Symbol von einer festen öffentlichen Adresse (ohne Anmeldung).
async function fetchPublic(ses, urls, file) {
  for (const u of urls || []) {
    try {
      const { buf, type } = await get(ses, u);
      const ext = (new URL(u).pathname.split('.').pop() || '').toLowerCase();
      const out = await toPng(buf, /^image\//.test(type) ? type : (MIME[ext] || 'image/png'));
      if (!out) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp'; fs.writeFileSync(tmp, out.png); fs.renameSync(tmp, file);
      log('Symbol (öffentlich) geholt:', u);
      return true;
    } catch (e) { log('Symbol (öffentlich):', u, e.message); }
  }
  return false;
}

module.exports = { fetchIcon, fetchPublic };
