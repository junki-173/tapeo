// „Sanfter Abend“ (Seb, 18.12.2026: „bitte dynamisch … nicht punkt 20 Uhr komplett dunkel, sondern graduell … das
// Hintergrundbild am besten auch … für alle Programme“). Ein einziger Wert k (0 = Tag, 1 = Nacht) wandert über etwa zwei
// Stunden, nach dem Sonnenstand oder nach der Uhr, und steuert drei Dinge:
//   Farbe    das Bild wird wärmer. Macht die Oberfläche selbst für alles auf dem Schirm, auch Firefox:
//            KDE KWin (kwinrc [NightColor], Modus „Constant“, tapeo schiebt die Temperatur nach), GNOME und Cinnamon
//            settings-daemon (night-light), andere X11-Oberflächen xrandr --gamma, Hyprland hyprsunset.
//   Hintergrundbild  wird in kleinen Schritten dunkler und wärmer (wallpaper.js).
//   Dunkel   Programme kennen nur hell oder dunkel, kein Dazwischen. tapeo schaltet darum erst spät um, wenn der Schirm
//            schon warm und gedämpft ist; KDE blendet dabei über. Firefox, GTK- und Qt-Programme folgen von selbst.
// Was vorher eingestellt war, steht in evening.json und kommt beim Ausschalten zurück.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const desk = require('./desktop');
const wallpaper = require('./wallpaper');
const { iniGet, iniSet } = require('./ini');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const cfgHome = () => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const tapeoDir = () => process.env.TAPEO_TEST_HOME || path.join(cfgHome(), 'tapeo');
const memoFile = () => path.join(tapeoDir(), 'evening.json');
let M = null; // { warm: alter Stand, dark: { prev, is }, wall: … }
const memo = () => { if (!M) { try { M = JSON.parse(fs.readFileSync(memoFile(), 'utf8')); } catch { M = {}; } } return M; };
const keep = () => { try { fs.mkdirSync(tapeoDir(), { recursive: true }); fs.writeFileSync(memoFile(), JSON.stringify(memo())); } catch (e) { log('Abend:', e.message); } };
const wait = ms => new Promise(ok => setTimeout(ok, ms));

// ---------- Wann?
// Ort aus der Zeitzone (zone1970.tab: „DE,… +5230+01322 Europe/Berlin“): kein Standortdienst, kein Netz. Auf eine Stadt
// genau, das macht in Deutschland höchstens rund 20 Minuten aus.
function place(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  for (const f of ['/usr/share/zoneinfo/zone1970.tab', '/usr/share/zoneinfo/zone.tab']) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const l = t.split('\n').find(x => !x.startsWith('#') && x.split('\t')[2] === zone); if (!l) continue;
    const m = l.split('\t')[1].match(/^([+-]\d+)([+-]\d+)$/); if (!m) continue;
    const deg = (s, n) => { const v = s.slice(1), d = +v.slice(0, n), mi = +v.slice(n, n + 2), se = +(v.slice(n + 2) || 0); return (s[0] === '-' ? -1 : 1) * (d + mi / 60 + se / 3600); };
    return { lat: deg(m[1], 2), lon: deg(m[2], 3) };
  }
  return null;
}
// Höhe der Sonne über dem Horizont in Grad (Näherung nach NOAA, auf etwa ein Viertelgrad genau)
function sunHeight(ms, { lat, lon }) {
  const r = Math.PI / 180, n = ms / 864e5 + 2440587.5 - 2451545;
  const L = (280.46 + 0.9856474 * n) % 360, g = (357.528 + 0.9856003 * n) * r;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, eps = 23.439 * r;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ha = ((280.46061837 + 360.98564736629 * n + lon) % 360) * r - ra;
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(ha)) / r;
}
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
// when: 'sun' oder die Stunde, ab der es losgeht ('18' … '22'); morgens dann von 6 bis 8 Uhr zurück
function level(when, ms = Date.now(), at) {
  if (when === 'sun') {
    if (at === undefined) at = place();
    if (at) {
      // Im hohen Norden steht die Wintersonne auch mittags tief: dann zählt der Höchststand des Tages als Tag.
      const day = new Date(ms); day.setHours(0, 0, 0, 0); let max = -90; for (let h = 0; h < 24; h++) max = Math.max(max, sunHeight(+day + h * 36e5, at));
      const hi = Math.min(8, max - 2); return smooth((hi - sunHeight(ms, at)) / 14);
    }
    when = '20';
  }
  const d = new Date(ms), h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600, s = +when || 20;
  if (h >= s) return smooth((h - s) / 2);
  if (h < 6) return 1;
  return h < 8 ? 1 - smooth((h - 6) / 2) : 0;
}

// ---------- Farbe
const STRENGTH = { mild: 5000, mid: 4200, strong: 3400 };
const kelvin = (k, strength) => Math.round((6500 - (6500 - (STRENGTH[strength] || 4200)) * k) / 50) * 50;
const is = n => desk.names().split(/[:;,\s]+/).includes(n);
const GSC = { gnome: 'org.gnome.settings-daemon.plugins.color', cinnamon: 'org.cinnamon.settings-daemon.plugins.color' };
const kw = () => desk.has('kwriteconfig6') ? 'kwriteconfig6' : desk.has('kwriteconfig5') ? 'kwriteconfig5' : null;
let gsOk = {};
const hasSchema = s => { if (!(s in gsOk)) { try { require('node:child_process').execFileSync('gsettings', ['get', s, 'night-light-enabled'], { stdio: 'ignore', timeout: 2000 }); gsOk[s] = true; } catch { gsOk[s] = false; } } return gsOk[s]; };
function warmMode() {
  if (desk.kde()) return kw() ? 'kde' : null;
  if ((is('x-cinnamon') || is('cinnamon')) && desk.has('gsettings') && hasSchema(GSC.cinnamon)) return 'cinnamon';
  if (desk.gnome() && desk.has('gsettings') && hasSchema(GSC.gnome)) return 'gnome';
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE && desk.has('hyprctl') && desk.has('hyprsunset')) return 'hypr';
  if (!desk.wayland() && desk.has('xrandr')) return 'xrandr';
  return null;
}
const kwinrc = () => path.join(cfgHome(), 'kwinrc');
const NL = ['Active', 'Mode', 'NightTemperature'];
const readKwin = () => { let t = ''; try { t = fs.readFileSync(kwinrc(), 'utf8'); } catch {} return Object.fromEntries(NL.map(k => [k, iniGet(t, 'NightColor', k)])); };
const setKwin = async o => { for (const [k, v] of Object.entries(o)) await desk.run(kw(), ['--file', 'kwinrc', '--group', 'NightColor', '--key', k, '--notify', ...(v === null ? ['--delete', ''] : [String(v)])]); };
const GK = ['night-light-enabled', 'night-light-schedule-automatic', 'night-light-schedule-from', 'night-light-schedule-to', 'night-light-temperature'];
// Schwarzkörper-Farbe als Faktoren für Rot, Grün, Blau (Näherung nach Tanner Helland, auf 6500 K = weiß bezogen)
function rgb(K) {
  const f = k => { const t = k / 100; return [t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332, t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755, t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04].map(x => Math.max(0, Math.min(255, x))); };
  const a = f(K), b = f(6500); return a.map((x, i) => Math.min(1, x / b[i]));
}
let lastK = null;
async function warm(K) {
  const m = warmMode(); if (!m || K === lastK) return;
  const x = memo();
  if (m === 'kde') {
    if (!x.warm) { x.warm = { mode: m, prev: readKwin() }; keep(); }
    await setKwin(lastK === null ? { NightTemperature: K, Mode: 'Constant', Active: 'true' } : { NightTemperature: K });
  } else if (GSC[m]) {
    const s = GSC[m], set = (k, v) => desk.run('gsettings', ['set', s, k, String(v)]);
    if (!x.warm) { const prev = {}; for (const k of GK) prev[k] = ((await desk.run('gsettings', ['get', s, k])) || '').trim().replace(/^uint32 /, '') || null; x.warm = { mode: m, prev }; keep(); }
    if (lastK === null) {
      await set(GK[1], false); await set(GK[2], 0); await set(GK[3], 24); // rund um die Uhr; wie warm, bestimmt tapeo
      if (m === 'cinnamon') await desk.run('gsettings', ['set', s, 'night-light-schedule-mode', 'always']);
    }
    await set(GK[4], K); await set(GK[0], K < 6500);
  } else if (m === 'hypr') {
    if (!x.warm) { x.warm = { mode: m }; keep(); }
    if (await desk.run('pgrep', ['-x', 'hyprsunset']) === null) { require('node:child_process').spawn('hyprsunset', [], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); await wait(600); }
    await desk.run('hyprctl', ['hyprsunset', 'temperature', String(K)]);
  } else {
    if (!x.warm) { x.warm = { mode: m }; keep(); }
    const g = rgb(K).map(v => v.toFixed(3)).join(':'), t = await desk.run('xrandr', ['--query']) || '';
    for (const o of t.matchAll(/^(\S+) connected(?: primary)? \d/gm)) await desk.run('xrandr', ['--output', o[1], '--gamma', g]);
  }
  lastK = K;
}
async function warmBack() {
  const w = memo().warm; lastK = null; if (!w) return;
  if (w.mode === 'kde') await setKwin({ ...w.prev, Active: w.prev.Active === null ? 'false' : w.prev.Active });
  else if (GSC[w.mode]) {
    for (const k of GK) if (w.prev[k] !== null) await desk.run('gsettings', ['set', GSC[w.mode], k, w.prev[k]]);
    if (w.mode === 'cinnamon') await desk.run('gsettings', ['reset', GSC.cinnamon, 'night-light-schedule-mode']);
  } else if (w.mode === 'hypr') await desk.run('hyprctl', ['hyprsunset', 'identity']);
  else { const t = await desk.run('xrandr', ['--query']) || ''; for (const o of t.matchAll(/^(\S+) connected(?: primary)? \d/gm)) await desk.run('xrandr', ['--output', o[1], '--gamma', '1:1:1']); }
  delete memo().warm; keep();
}

// ---------- Hell und dunkel
const themeDirs = () => [path.join(os.homedir(), '.themes'), path.join(os.homedir(), '.local/share/themes'), '/usr/share/themes'];
const hasTheme = n => themeDirs().some(d => fs.existsSync(path.join(d, n)));
const unq = s => (s || '').trim().replace(/^'|'$/g, '');
const kdeglobals = () => { try { return fs.readFileSync(path.join(cfgHome(), 'kdeglobals'), 'utf8'); } catch { return ''; } };
const isDarkRgb = v => { const m = String(v || '').match(/(\d+),(\d+),(\d+)/); return m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) < 115 : false; };
// Einstellungen, die außerhalb von KDE zusammen „dunkel“ bedeuten: [Werkzeug, …Schlüssel] → Wert
function looks() {
  const l = [];
  if (desk.has('gsettings')) {
    l.push({ k: ['org.gnome.desktop.interface', 'color-scheme'], dark: () => 'prefer-dark' }); // lesen Firefox, GTK 4, Electron über das Portal
    const s = is('mate') ? 'org.mate.interface' : is('x-cinnamon') || is('cinnamon') ? 'org.cinnamon.desktop.interface' : 'org.gnome.desktop.interface';
    l.push({ k: [s, 'gtk-theme'], dark: darkTheme });
    if (is('x-cinnamon') || is('cinnamon')) l.push({ k: ['org.x.apps.portal', 'color-scheme'], dark: () => 'prefer-dark' }, { k: ['org.cinnamon.theme', 'name'], dark: darkTheme });
  }
  if (is('xfce') && desk.has('xfconf-query')) l.push({ xf: ['xsettings', '/Net/ThemeName'], dark: darkTheme });
  return l;
}
function darkTheme(n) {
  if (!n || /dark/i.test(n)) return null;
  for (const c of [n.replace(/-?light/i, '') + '-dark', n + '-dark', n + '-Dark', n.replace(/^(Mint-[XY]|Adwaita|Yaru|Greybird|Arc)(.*)$/, '$1-Dark$2'), n.replace(/^(Yaru)(.*)$/, '$1$2-dark')]) if (hasTheme(c)) return c;
  return null;
}
const getL = async x => x.xf ? (await desk.run('xfconf-query', ['-c', x.xf[0], '-p', x.xf[1]]) || '').trim() || null : unq(await desk.run('gsettings', ['get', ...x.k])) || null;
const setL = (x, v) => x.xf ? desk.run('xfconf-query', ['-c', x.xf[0], '-p', x.xf[1], '-s', v]) : desk.run('gsettings', ['set', ...x.k, `'${v}'`]);
async function blend() { // KWin blendet Farbwechsel über, wie beim Wechsel in den Systemeinstellungen
  try { const { Bus } = require('./dbus'), b = await Bus.connect(1000); try { await b.call({ dest: 'org.kde.KWin', path: '/org/kde/KWin/BlendChanges', iface: 'org.kde.KWin.BlendChanges', member: 'start', sig: 'i' }, [300], 1000); } finally { b.close(); } } catch {}
}
const darkCan = () => desk.kde() ? desk.has('plasma-apply-colorscheme') : looks().length > 0;
async function schemes() { return (await desk.run('plasma-apply-colorscheme', ['--list-schemes'], 6000) || '').split('\n').map(l => (l.match(/^\s*\*\s+(\S+)/) || [])[1]).filter(Boolean); }
async function dark(on) {
  const x = memo();
  if (!darkCan()) return;
  if (on) {
    if (x.dark) return; // schon geschaltet; stellt jemand nachts selbst auf hell, bleibt das so
    if (desk.kde()) {
      const g = kdeglobals();
      if (isDarkRgb(iniGet(g, 'Colors:Window', 'BackgroundNormal'))) return;
      const have = await schemes(), prev = iniGet(g, 'General', 'ColorScheme') || 'BreezeLight';
      const want = [prev.replace(/Light$/, 'Dark'), prev + 'Dark', 'BreezeDark'].find(n => n !== prev && have.includes(n)); if (!want) return;
      x.dark = { prev: have.includes(prev) ? prev : 'BreezeLight', now: want }; keep();
      await blend(); await desk.run('plasma-apply-colorscheme', [want], 8000);
    } else {
      const prev = [];
      for (const l of looks()) { const v = await getL(l); if (v === null || /dark/i.test(v)) continue; const w = l.dark(v); if (!w) continue; prev.push({ k: l.k, xf: l.xf, v, w }); }
      if (!prev.length) return;
      x.dark = { prev }; keep();
      for (const p of prev) await setL(p, p.w);
    }
    log('Abend: Programme dunkel');
  } else if (x.dark) {
    const d = x.dark; delete x.dark; keep();
    // Nur zurück, was noch so steht, wie tapeo es gesetzt hat
    if (typeof d.prev === 'string') { if (iniGet(kdeglobals(), 'General', 'ColorScheme') === d.now) { await blend(); await desk.run('plasma-apply-colorscheme', [d.prev], 8000); } }
    else for (const p of d.prev) if (await getL(p) === p.w) await setL(p, p.v);
    log('Abend: Programme hell');
  }
}

// ---------- Ablauf
let timer = null, opts = null, chain = Promise.resolve(), preview = false;
const DEF = { when: 'sun', warm: true, strength: 'mid', wall: true, dark: true };
const norm = o => { const x = { ...DEF, ...(o || {}) }; if (!/^(sun|18|19|20|21|22)$/.test(x.when)) x.when = 'sun'; if (!STRENGTH[x.strength]) x.strength = 'mid'; return x; };
async function setLevel(k) {
  const o = opts; if (!o) return;
  // Jeder Teil für sich: hängt gerade die Arbeitsfläche, wird die Farbe trotzdem warm
  const part = (n, p) => p.catch(e => log('Abend,', n + ':', e.message));
  if (o.warm) await part('Farbe', warm(kelvin(k, o.strength)));
  if (o.wall) await part('Hintergrundbild', wallpaper.set(k, memo(), keep));
  // Umschalten mit Abstand, damit es um die Grenze herum nicht flackert
  if (o.dark) { if (k >= 0.7) await part('dunkel', dark(true)); else if (k <= 0.5) await part('hell', dark(false)); }
}
// Alles nacheinander: Takt, Vorschau und Ausschalten dürfen sich nicht überholen.
const queue = f => (chain = chain.then(f).catch(e => log('Abend:', e.message)));
const tick = () => preview ? chain : queue(() => opts && setLevel(level(opts.when)));
function start(o) { opts = norm(o); lastK = null; clearInterval(timer); timer = setInterval(tick, 60e3); log('Sanfter Abend: an', JSON.stringify(opts)); return tick(); }
async function change(o) { // einzelne Teile abgewählt: zurückstellen, dann neu ansetzen
  const n = norm(o), was = opts; opts = n;
  return queue(async () => {
    if (was && was.warm && !n.warm) await warmBack(); if (was && was.wall && !n.wall) await wallpaper.back(memo(), keep); if (was && was.dark && !n.dark) await dark(false);
    await setLevel(level(n.when));
  });
}
async function off() {
  clearInterval(timer); timer = null; preview = false;
  await queue(async () => { opts = null; await warmBack(); await wallpaper.back(memo(), keep); await dark(false); try { fs.unlinkSync(memoFile()); } catch {} M = null; });
  log('Sanfter Abend: aus');
}
// tapeo wird beendet: ohne tapeo schiebt niemand die Farbe nach, sie bliebe morgens warm stehen.
async function quit() { if (!timer) return; clearInterval(timer); timer = null; await queue(warmBack); opts = null; }
// Vorschau: ein Abend in zehn Sekunden, danach zurück zur echten Zeit
async function show() {
  if (preview || !opts) return false;
  preview = true;
  try {
    for (let i = 0; i <= 8; i++) { await queue(() => setLevel(i / 8)); await wait(800); }
    await wait(3500);
  } finally { preview = false; await tick(); }
  return true;
}
function info() {
  const p = { warm: !!warmMode(), wall: wallpaper.can(), dark: darkCan() };
  const k = opts ? level(opts.when) : 0;
  return { can: p.warm || p.wall || p.dark, parts: p, opts: norm(opts), now: k, sun: !!place(), how: p.warm || p.wall || p.dark ? (p.warm ? '' : tr(HOW.nowarm)) : tr(N('Auf dieser Oberfläche kann tapeo das leider nicht einstellen.')) };
}
const HOW = { nowarm: N('Wärmere Farben lässt diese Oberfläche von außen nicht zu. Hintergrundbild und Dunkelmodus gehen.') };

module.exports = { start, change, off, quit, show, info, level, sunHeight, place, kelvin, rgb, norm, warmMode, setLevel, tick, _darkTheme: darkTheme };
