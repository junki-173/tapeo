// Hintergrundbild im Lauf des Abends dunkler und wärmer (evening.js). tapeo rechnet aus dem eigenen Bild des Nutzers eine
// gedämpfte Fassung (<tapeo>/wallpaper/…jpg) und setzt sie; das Original wird nie verändert. Wählt jemand zwischendurch
// ein neues Bild, gilt ab da das neue. KDE: je Monitor einzeln, nur Bilder (keine Diashow, keine Animation).
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath, pathToFileURL } = require('node:url');
const desk = require('./desktop');
const { log } = require('./log');

const STEPS = 12;
const base = () => path.join(process.env.TAPEO_TEST_HOME || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'tapeo'), 'wallpaper');
const is = n => desk.names().split(/[:;,\s]+/).includes(n);
const ours = p => !!p && p.startsWith(base() + path.sep);
const toPath = s => { try { return s.startsWith('file:') ? fileURLToPath(s) : s; } catch { return null; } };
function mode() {
  if (desk.kde()) return 'kde';
  if (is('x-cinnamon') || is('cinnamon')) return desk.has('gsettings') ? 'cinnamon' : null;
  if (is('mate')) return desk.has('gsettings') ? 'mate' : null;
  if (is('xfce')) return desk.has('xfconf-query') ? 'xfce' : null;
  if (desk.gnome()) return desk.has('gsettings') ? 'gnome' : null;
  return null;
}
async function plasma(script) {
  const { Bus } = require('./dbus'), b = await Bus.connect(2000);
  try { return (await b.call({ dest: 'org.kde.plasmashell', path: '/PlasmaShell', iface: 'org.kde.PlasmaShell', member: 'evaluateScript', sig: 's' }, [script], 5000))[0]; } finally { b.close(); }
}
const GS = {
  gnome: [['org.gnome.desktop.background', 'picture-uri'], ['org.gnome.desktop.background', 'picture-uri-dark']],
  cinnamon: [['org.cinnamon.desktop.background', 'picture-uri']], mate: [['org.mate.background', 'picture-filename']],
};
// Alle Stellen mit Hintergrundbild: { id, val }. val ist der Eintrag, wie er dort steht.
async function read() {
  const m = mode();
  if (m === 'kde') {
    const t = await plasma(`var o=[];desktops().forEach(function(d){if(d.wallpaperPlugin!=='org.kde.image'||d.screen<0)return;d.currentConfigGroup=['Wallpaper','org.kde.image','General'];o.push({id:String(d.id),val:String(d.readConfig('Image')||'')});});print(JSON.stringify(o));`);
    return JSON.parse(t || '[]');
  }
  if (GS[m]) { const o = []; for (const k of GS[m]) { const v = await desk.run('gsettings', ['get', ...k]); if (v !== null) o.push({ id: k.join(' '), val: v.trim().replace(/^'|'$/g, '') }); } return o; }
  if (m === 'xfce') {
    const l = (await desk.run('xfconf-query', ['-c', 'xfce4-desktop', '-l']) || '').split('\n').filter(x => /\/last-image$/.test(x)), o = [];
    for (const p of l) { const v = await desk.run('xfconf-query', ['-c', 'xfce4-desktop', '-p', p]); if (v) o.push({ id: p, val: v.trim() }); } return o;
  }
  return [];
}
async function write(list) {
  const m = mode();
  if (m === 'kde') return plasma(`var w=${JSON.stringify(Object.fromEntries(list.map(x => [x.id, x.val])))};desktops().forEach(function(d){var v=w[String(d.id)];if(v===undefined||d.wallpaperPlugin!=='org.kde.image')return;d.currentConfigGroup=['Wallpaper','org.kde.image','General'];d.writeConfig('Image',v);d.reloadConfig();});`);
  for (const x of list) {
    if (m === 'xfce') await desk.run('xfconf-query', ['-c', 'xfce4-desktop', '-p', x.id, '-s', x.val]);
    else await desk.run('gsettings', ['set', ...x.id.split(' '), `'${x.val.replace(/'/g, "\\'")}'`]);
  }
}
// KDE speichert statt eines Bildes oft den Ordner eines Hintergrundpakets: daraus das größte Bild. Leer = Standard von Breeze.
function file(val) {
  let p = toPath(val || '');
  if (!p && mode() === 'kde') p = '/usr/share/wallpapers/Next';
  if (!p) return null;
  try {
    if (!fs.statSync(p).isDirectory()) return /\.(jpe?g|png|webp|avif|bmp|gif)$/i.test(p) ? p : null;
    const d = path.join(p, 'contents', 'images'), f = fs.readdirSync(d).map(n => ({ n, m: n.match(/^(\d+)x(\d+)\.(jpe?g|png|webp|avif)$/i) })).filter(x => x.m && +x.m[1] >= +x.m[2]).sort((a, b) => b.m[1] * b.m[2] - a.m[1] * a.m[2])[0];
    return f ? path.join(d, f.n) : null;
  } catch { return null; }
}
const MIME = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', avif: 'avif', bmp: 'bmp', gif: 'gif' };
// Das Rechnen macht ein unsichtbares Fenster (Chromium kann alle üblichen Bildformate), danach ist es wieder weg.
async function render(src, k, out) {
  const { BrowserWindow, screen } = require('electron');
  const max = Math.max(1920, ...screen.getAllDisplays().map(d => Math.round(Math.max(d.size.width, d.size.height) * d.scaleFactor)));
  const w = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { contextIsolation: true, sandbox: true, offscreen: true } });
  try {
    await w.loadURL('data:text/html,<meta charset=utf-8>');
    const url = `data:image/${MIME[path.extname(src).slice(1).toLowerCase()]};base64,` + fs.readFileSync(src).toString('base64');
    const res = await w.webContents.executeJavaScript(`(async()=>{const i=new Image();i.src=${JSON.stringify(url)};await i.decode();const f=Math.min(1,${max}/Math.max(i.naturalWidth,i.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(i.naturalWidth*f);c.height=Math.round(i.naturalHeight*f);const g=c.getContext('2d');g.drawImage(i,0,0,c.width,c.height);g.globalCompositeOperation='multiply';g.fillStyle=${JSON.stringify(tint(k))};g.fillRect(0,0,c.width,c.height);return c.toDataURL('image/jpeg',0.92)})()`);
    fs.mkdirSync(base(), { recursive: true }); fs.writeFileSync(out + '.neu', Buffer.from(res.split(',')[1], 'base64')); fs.renameSync(out + '.neu', out);
  } finally { if (!w.isDestroyed()) w.destroy(); }
}
// Ganz Nacht: gut halb so hell, Blau stärker zurückgenommen als Rot
const tint = k => `rgb(${[0.42, 0.5, 0.56].map(x => Math.round(255 * (1 - x * k))).join(',')})`;

let last = null;
async function set(k, memo, keep) {
  if (!mode()) return;
  const step = Math.round(k * STEPS); if (step === last) return;
  const now = await read(); if (!now.length) return;
  const orig = memo.wall || {}; let dirty = false;
  // Was nicht von tapeo stammt, hat der Nutzer (neu) gewählt
  for (const x of now) if (!ours(toPath(x.val)) && orig[x.id] !== x.val) { orig[x.id] = x.val; dirty = true; }
  if (dirty || !memo.wall) { memo.wall = orig; keep(); }
  const list = [], used = new Set();
  for (const x of now) {
    const o = orig[x.id]; if (o === undefined) continue;
    if (!step) { if (x.val !== o) list.push({ id: x.id, val: o }); continue; }
    const src = file(o); if (!src) continue;
    const st = fs.statSync(src), key = require('node:crypto').createHash('sha1').update(src + st.mtimeMs).digest('hex').slice(0, 10), out = path.join(base(), `${key}-${step}.jpg`);
    used.add(path.basename(out));
    if (!fs.existsSync(out)) await render(src, step / STEPS, out);
    const val = /^file:/.test(x.val) || mode() === 'kde' || mode() === 'gnome' || mode() === 'cinnamon' ? pathToFileURL(out).href : out;
    if (val !== x.val) list.push({ id: x.id, val });
  }
  if (list.length) await write(list);
  last = step;
  // Aufräumen; die vorige Stufe bleibt liegen, solange die Oberfläche noch überblendet
  try { const all = fs.readdirSync(base()).map(n => ({ n, t: fs.statSync(path.join(base(), n)).mtimeMs })); for (const f of all) if (!used.has(f.n) && Date.now() - f.t > 30 * 60e3) fs.unlinkSync(path.join(base(), f.n)); } catch {}
}
async function back(memo, keep) {
  last = null; if (!memo.wall) return;
  try { const now = await read(); await write(now.filter(x => ours(toPath(x.val)) && memo.wall[x.id] !== undefined).map(x => ({ id: x.id, val: memo.wall[x.id] }))); } catch (e) { log('Hintergrundbild zurück:', e.message); return; }
  delete memo.wall; keep();
  setTimeout(() => { try { fs.rmSync(base(), { recursive: true, force: true }); } catch {} }, 5000).unref();
}

module.exports = { set, back, read, file, tint, can: () => !!mode(), mode };
