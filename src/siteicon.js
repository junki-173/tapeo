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
    // Groß rastern, durchsichtigen Rand abschneiden und den Inhalt einheitlich auf 216 px in die
    // 256er-Fläche setzen: sonst sitzen die Symbole der einzelnen Seiten verschieden groß und schief.
    // Nebenbei erkennen, ob es nur das allgemeine Microsoft-Logo (vier Farbquadrate) ist.
    const res = await w.webContents.executeJavaScript(`new Promise(ok => { const i = new Image();
      i.onload = () => { try {
        const S = 256, M = 216, R = 512, iw = i.naturalWidth || S, ih = i.naturalHeight || S, f0 = Math.min(R / iw, R / ih);
        const a = document.createElement('canvas'); a.width = Math.max(1, Math.round(iw * f0)); a.height = Math.max(1, Math.round(ih * f0));
        const ax = a.getContext('2d'); ax.imageSmoothingQuality = 'high'; ax.drawImage(i, 0, 0, a.width, a.height);
        const d = ax.getImageData(0, 0, a.width, a.height).data, W = a.width, H = a.height;
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) return ok(null);
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        const px = (fx, fy) => { const k = (Math.round(y0 + bh * fy) * W + Math.round(x0 + bw * fx)) * 4; return [d[k], d[k + 1], d[k + 2]]; };
        const near = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 90;
        const ms = near(px(.25, .25), [242, 80, 34]) && near(px(.75, .25), [127, 186, 0]) && near(px(.25, .75), [0, 164, 239]) && near(px(.75, .75), [255, 185, 0]);
        const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
        const f = Math.min(M / bw, M / bh), dw = bw * f, dh = bh * f;
        x.imageSmoothingQuality = 'high'; x.drawImage(a, x0, y0, bw, bh, (S - dw) / 2, (S - dh) / 2, dw, dh);
        ok({ d: c.toDataURL('image/png'), w: iw, ms });
      } catch (e) { ok(null); } };
      i.onerror = () => ok(null); i.src = ${JSON.stringify(src)}; setTimeout(() => ok(null), 5000); })`);
    if (!res) return null;
    return { png: Buffer.from(res.d.split(',')[1], 'base64'), w: res.w, ms: res.ms };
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
      // Das allgemeine Microsoft-Logo ist kein App-Symbol (z. B. Zwischen- oder Werbeseite): nächster Kandidat.
      if (out.ms) { log('Symbol: nur Microsoft-Logo, übersprungen', c.href); continue; }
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
      // Das allgemeine Microsoft-Logo ist kein App-Symbol (z. B. Zwischen- oder Werbeseite): nächster Kandidat.
      if (out.ms) { log('Symbol: nur Microsoft-Logo, übersprungen', u); continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp'; fs.writeFileSync(tmp, out.png); fs.renameSync(tmp, file);
      log('Symbol (öffentlich) geholt:', u);
      return true;
    } catch (e) { log('Symbol (öffentlich):', u, e.message); }
  }
  return false;
}

module.exports = { fetchIcon, fetchPublic };
