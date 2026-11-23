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
