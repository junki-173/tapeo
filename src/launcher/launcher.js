const $ = id => document.getElementById(id);
function paint(s) {
  const tiles = $('tiles');
  tiles.textContent = '';
  for (const a of s.apps) {
    const b = document.createElement('button');
    b.className = 'tile';
    const i = document.createElement('img'); i.src = a.icon; i.alt = '';
    const n = document.createElement('span'); n.textContent = a.name;
    b.append(i, n);
    if (s.loading.includes(a.id)) { b.classList.add('loading'); const sp = document.createElement('span'); sp.className = 'spin'; b.append(sp); }
    b.addEventListener('click', () => window.tapeo.open(a.id));
    tiles.append(b);
  }
  $('acc').textContent = s.signedIn ? 'Angemeldet. Alle Apps nutzen diese Anmeldung.' : (s.needLogin ? 'Nicht angemeldet. Nach der Anmeldung holt Tapeo die Original-Symbole.' : 'Nicht angemeldet.');
  $('login').hidden = s.signedIn;
  $('account').hidden = !s.signedIn;
  $('logout').hidden = !s.signedIn;
  $('menu').checked = s.menu;
  const desk = $('desk'); desk.textContent = '';
  for (const a of s.apps) {
    const l = document.createElement('label'); l.className = 'chip';
    const c = document.createElement('input'); c.type = 'checkbox'; c.checked = s.desktop.includes(a.id);
    c.addEventListener('change', () => window.tapeo.desk(a.id, c.checked));
    l.append(c, document.createTextNode(' ' + a.name)); desk.append(l);
  }
  $('tray').checked = s.tray;
  $('tray').disabled = !s.trayCan; $('trayNo').hidden = s.trayCan; $('wTray').hidden = !s.trayCan;
  $('auto').parentElement.hidden = !s.trayCan;
  $('deskGnome').hidden = !s.gnome;
  $('clip').checked = s.clip; $('clip').disabled = !s.clipInfo.can; $('clipHow').textContent = s.clipInfo.how;
  $('emoji').checked = s.emoji; $('emojiHow').textContent = s.emojiInfo.how;
  $('auto').checked = s.autostart;
  $('reicons').hidden = !s.original;
  $('welcome').hidden = !s.welcome;
  if (s.welcome && !$('wPrev').childElementCount) for (const u of (s.tapsi || []).slice(0, 8)) { const i = document.createElement('img'); i.src = u; i.alt = ''; $('wPrev').appendChild(i); }
  $('wlogo').src = s.logo;
  $('orig').checked = s.original;
  $('ver').textContent = 'Version ' + s.version;
  paintUpd(s);
  $('logo').src = s.logo;
}
$('login').addEventListener('click', () => window.tapeo.login());
$('logout').addEventListener('click', () => window.tapeo.logout());
$('account').addEventListener('click', () => window.tapeo.account());
$('menu').addEventListener('change', e => window.tapeo.integrate('menu', e.target.checked));
$('tray').addEventListener('change', e => window.tapeo.integrate('tray', e.target.checked));
window.tapeo.onState(paint);
window.tapeo.state().then(paint);
$('orig').addEventListener('change', e => window.tapeo.integrate('original', e.target.checked));
$('auto').addEventListener('change', e => window.tapeo.integrate('autostart', e.target.checked));
$('reicons').addEventListener('click', () => window.tapeo.reicons());
$('wTapsi').addEventListener('click', () => window.tapeo.welcome(false));
$('wOrig').addEventListener('click', () => window.tapeo.welcome(true));
$('clip').addEventListener('change', e => window.tapeo.integrate('clip', e.target.checked));
$('emoji').addEventListener('change', e => window.tapeo.integrate('emoji', e.target.checked));

// Programme und Updates
const newer = (a, b) => { const p = v => String(v || '0').split(/[.+-]/).map(x => parseInt(x, 10) || 0); const x = p(a), y = p(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const bar = (id, u) => { $(id).hidden = u.busy !== 'download'; $(id).firstElementChild.style.width = (u.pct || 0) + '%'; };
function paintUpd(s) {
  const t = s.upd.tapeo, p = s.upd.tapaint;
  $('autoUpd').checked = s.autoUpdate;
  $('uTapeoVer').textContent = t.version;
  const tNew = t.latest && newer(t.latest, t.ready || t.version);
  let tx;
  if (!t.canSelf) tx = 'Diese Fassung läuft nicht als AppImage und aktualisiert sich nicht selbst.';
  else if (t.busy === 'download') tx = `Lädt Version ${t.latest || ''} … ${t.pct || 0} %`;
  else if (t.ready) tx = `Version ${t.ready} ist installiert und gilt ab dem nächsten Start.`;
  else if (t.error) tx = t.error;
  else if (tNew) tx = `Version ${t.latest} ist da.`;
  else if (t.busy === 'check') tx = 'Sucht nach Updates …';
  else tx = t.latest ? 'Aktuell.' : '';
  $('uTapeo').textContent = tx;
  $('uTapeoGo').hidden = !(t.canSelf && tNew && !t.busy);
  $('uRestart').hidden = !t.ready;
  bar('uTapeoBar', t);
  $('uPaintVer').textContent = p.installed ? p.version : '';
  const pNew = p.installed && p.latest && newer(p.latest, p.version);
  let px;
  if (p.busy === 'download') px = `${p.installed ? 'Aktualisiert' : 'Installiert'} … ${p.pct || 0} %`;
  else if (p.error) px = p.error;
  else if (!p.installed) px = 'Öffnet im Fenster aus dem Netz. Als Programm geht es auch offline, und Bilder öffnen per Doppelklick.';
  else if (pNew) px = `Version ${p.latest} ist da.`;
  else px = 'Als Programm installiert. Die Kachel öffnet es.';
  $('uPaint').textContent = px;
  $('uPaintGo').textContent = p.installed ? 'Jetzt aktualisieren' : 'Als Programm installieren';
  $('uPaintGo').hidden = !!p.busy || (p.installed && !pNew);
  $('uPaintDel').hidden = !p.installed || !!p.busy;
  bar('uPaintBar', p);
}
$('autoUpd').addEventListener('change', e => window.tapeo.integrate('autoUpdate', e.target.checked));
$('uCheck').addEventListener('click', () => window.tapeo.updCheck());
$('uTapeoGo').addEventListener('click', () => window.tapeo.updInstall('tapeo'));
$('uRestart').addEventListener('click', () => window.tapeo.updRestart());
$('uPaintGo').addEventListener('click', () => window.tapeo.updInstall('tapaint'));
$('uPaintDel').addEventListener('click', () => window.tapeo.updRemove('tapaint'));
