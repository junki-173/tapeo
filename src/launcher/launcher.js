const $ = id => document.getElementById(id);
let S = null;
// Übersetzung: Texte stehen auf Deutsch im HTML und im Code, das Wörterbuch kommt mit dem Zustand (src/i18n.js).
let DICT = {}, LANG = 'de', LOCALE = 'de-DE';
const LOCALES = { en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', zh: 'zh-CN', ja: 'ja-JP', ru: 'ru-RU' };
const tr = (s, ...a) => { const r = Object.prototype.hasOwnProperty.call(DICT, s) ? DICT[s] : s; return a.length ? r.replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m)) : r; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Feste Texte im HTML: Textknoten und einige Attribute, das deutsche Original bleibt gemerkt (Sprachwechsel ohne Neuladen).
const SRC = new WeakMap(), ATTRS = ['title', 'aria-label', 'placeholder', 'data-tip'];
function i18nDom(root = document.body) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    if (n.parentElement && n.parentElement.closest('[data-noi18n], script, style')) continue;
    if (!SRC.has(n)) { if (!n.nodeValue.trim()) continue; SRC.set(n, n.nodeValue); }
    const o = SRC.get(n), k = o.trim();
    n.nodeValue = o.replace(k, tr(k));
  }
  for (const el of root.querySelectorAll('*')) for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const key = 'i18n-' + a; if (!el.dataset[key.replace(/-(\w)/g, (m, c) => c.toUpperCase())]) el.setAttribute('data-' + key, el.getAttribute(a));
    el.setAttribute(a, tr(el.getAttribute('data-' + key)));
  }
}
function setI18n(s) {
  if (!s || !s.dict || (s.lang === LANG && s.dict === DICT)) return;
  const changed = s.lang !== LANG; DICT = s.dict; LANG = s.lang; LOCALE = LOCALES[LANG] || 'en-US';
  document.documentElement.lang = LANG;
  if (changed || !i18nDom.done) { i18nDom(); i18nDom.done = true; }
}
// Kurze Rückmeldung unten: ✓ läuft, ! mit Einschränkung, ✗ ging nicht.
let toastT = null;
function toast(msg, kind = 'ok') {
  if (!msg) return;
  const t = $('toast'); t.className = 'toast ' + kind; t.textContent = '';
  const i = document.createElement('span'); i.className = 'ti'; i.textContent = { ok: '✓', warn: '!', err: '✗', busy: '…' }[kind] || '✓';
  const m = document.createElement('span'); m.textContent = msg;
  t.append(i, m); t.hidden = false;
  clearTimeout(toastT); if (kind !== 'busy') toastT = setTimeout(() => { t.hidden = true; }, 4200);
}
const res = r => { if (r && r.msg) toast(r.msg, r.ok === false ? 'err' : (r.warn ? 'warn' : 'ok')); };
// Schalter: sofort sichtbar "läuft gerade", danach Rückmeldung aus dem Hauptprozess.
async function flip(input, what) {
  const on = input.checked;
  input.classList.add('busy'); input.disabled = true;
  if (['emoji', 'clip', 'snip', 'deskdir', 'office', 'sound', 'phone', 'numlock', 'oneout', 'tasks', 'evening', 'winfile'].includes(what)) toast(on ? tr('Wird eingerichtet …') : tr('Wird ausgeschaltet …'), 'busy');
  try { res(await window.tapeo.integrate(what, on)); } catch (e) { toast(tr('Ging nicht: {0}', e.message), 'err'); }
  input.classList.remove('busy'); input.disabled = false;
}

// Kachel-Menü: Öffnen, Auf dem Desktop
function closePop() { $('pop').hidden = true; }
function tileMenu(a, el, x, y) {
  const p = $('pop'); p.textContent = '';
  const t = document.createElement('div'); t.className = 'ttl'; t.textContent = a.name; p.append(t);
  const item = (ico, label, fn, chk) => {
    const b = document.createElement('button'); b.setAttribute('role', 'menuitem');
    const i = document.createElement('span'); i.className = 'ico'; i.textContent = ico;
    const l = document.createElement('span'); l.textContent = label;
    b.append(i, l);
    if (chk !== undefined) { const c = document.createElement('span'); c.className = 'chk'; c.textContent = chk ? '✓' : ''; b.append(c); }
    b.addEventListener('click', () => { closePop(); fn(); });
    p.append(b); return b;
  };
  item('▶', tr('Öffnen'), () => openApp(a));
  item('🖥', tr('Auf dem Desktop'), async () => {
    const r = await window.tapeo.desk(a.id, !S.desktop.includes(a.id)); res(r);
    if (S.gnome && r && r.ok && S.desktop.includes(a.id) === false) toast(r.msg + ' ' + tr('GNOME zeigt Desktop-Symbole nur, wenn es dafür eingerichtet ist.'), 'ok');
  }, S.desktop.includes(a.id));
  p.hidden = false;
  const r = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  const px = x != null ? x : r.left, py = y != null ? y : r.bottom + 6;
  p.style.left = Math.max(8, Math.min(px, innerWidth - w - 8)) + 'px';
  p.style.top = Math.max(8, py + h > innerHeight - 8 ? (y != null ? y - h : r.top - h - 6) : py) + 'px';
  p.querySelector('button').focus();
}
function openApp(a) { window.tapeo.open(a.id); toast(tr('{0} startet …', a.name)); }
document.addEventListener('click', e => { if (!$('pop').hidden && !$('pop').contains(e.target) && !e.target.closest('.tile')) closePop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closePop(); if (!$('settings').hidden) showSettings(false); } });
window.addEventListener('blur', closePop);

const fmtSince = t => { const d = new Date(t); return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }); };
function paint(s) {
  S = s;
  setI18n(s);
  // Eigene Programme (tapaint, eigene Web-Apps) oben, die Microsoft-Apps (sync) im eigenen, optionalen Block.
  const tiles = $('tiles'), msTiles = $('msTiles');
  tiles.textContent = ''; msTiles.textContent = '';
  for (const a of s.apps) {
    const b = document.createElement('button');
    b.className = 'tile';
    const i = document.createElement('img'); i.src = a.icon; i.alt = '';
    const n = document.createElement('span'); n.textContent = a.name;
    b.append(i, n);
    if (s.loading.includes(a.id)) { b.classList.add('loading'); const sp = document.createElement('span'); sp.className = 'spin'; b.append(sp); }
    let clickT = null;
    b.addEventListener('click', e => { clearTimeout(clickT); if (e.detail > 1) return; clickT = setTimeout(() => tileMenu(a, b), 220); });
    b.addEventListener('dblclick', () => { clearTimeout(clickT); closePop(); openApp(a); });
    b.addEventListener('contextmenu', e => { e.preventDefault(); tileMenu(a, b, e.clientX, e.clientY); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); openApp(a); } });
    (a.sync ? msTiles : tiles).append(b);
  }
  $('progs').hidden = !tiles.childElementCount;
  // Hinweis bei ungeprüfter Distribution/Oberfläche
  const v = s.verify;
  $('unverified').hidden = !v || v.ok || v.hidden;
  if (v && !v.ok) $('unvWhat').textContent = [v.distro + (v.distroOk ? ' ✓' : ' – ' + tr('nicht geprüft')), v.desktop + (v.desktopOk ? ' ✓' : ' – ' + tr('nicht geprüft'))].join(' · ');
  // Konto
  const ac = s.account;
  $('accPic').hidden = !(ac && ac.pic); if (ac && ac.pic) $('accPic').src = ac.pic;
  const nm = ac && ac.name;
  $('accInit').textContent = ac && !ac.pic ? (nm ? nm.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() : '✓') : (ac ? '' : '?');
  $('accName').textContent = s.signedIn ? (nm || tr('Angemeldet')) : tr('Nicht angemeldet');
  $('accMail').textContent = s.signedIn ? (ac && ac.mail ? ac.mail : tr('Alle Apps nutzen diese Anmeldung.')) : (s.needLogin ? tr('Nach der Anmeldung holt Tapeo die Original-Symbole.') : tr('Einmal anmelden, dann gilt es für alle Apps.'));
  $('accSince').textContent = s.signedIn && ac && ac.since ? tr('Angemeldet seit {0}', fmtSince(ac.since)) : '';
  // Kontoart, Abo und OneDrive-Speicher (drive.js); privat nur vermutet aus der Speichergröße
  const dv = (s.signedIn && ac && ac.drive) || {};
  $('accKind').textContent = dv.kind ? dv.kind + (dv.plan ? ' · ' + (dv.guess ? tr('vermutlich {0}', dv.plan) : dv.plan) : '') : '';
  $('accDrive').hidden = !dv.total; $('accQ').classList.toggle('warn', !!dv.warn || (dv.pct || 0) >= 90);
  if (dv.total) $('accQ').firstElementChild.style.width = Math.max(1.5, dv.pct) + '%';
  $('accQt').textContent = dv.total ? tr('OneDrive: {0}', dv.text) : '';
  $('accFoot').hidden = !dv.kind && !dv.total;
  $('login').hidden = s.signedIn;
  $('account').hidden = !s.signedIn;
  $('logout').hidden = !s.signedIn;
  // Einstellungen
  $('menu').checked = s.menu;
  $('tray').checked = s.tray;
  $('tray').disabled = !s.trayCan; $('trayNo').hidden = s.trayCan; $('wTray').hidden = !s.trayCan;
  $('auto').closest('.opt').hidden = !s.trayCan;
  $('clip').checked = s.clip; $('clip').disabled = !s.clipInfo.can; $('clipHow').textContent = s.clipInfo.how;
  $('emoji').checked = s.emoji; $('emojiHow').textContent = s.emojiInfo.how;
  const sn = s.snipInfo || { can: false, how: '' };
  $('snip').checked = !!s.snip; $('snip').disabled = !sn.can && !s.snip; $('snipHow').textContent = sn.how;
  const oo = s.oneoutInfo || { can: false, how: '' };
  $('oneout').checked = !!s.oneout; $('oneout').disabled = !oo.can && !s.oneout; $('oneoutHow').textContent = oo.how;
  $('fSound').hidden = !!s.oneout; // dann gibt es nichts mehr neu zu verbinden
  $('tasks').checked = !!s.tasks; $('tasks').disabled = !s.tasksInfo.can && !s.tasks; $('tasksHow').textContent = s.tasksInfo.how;
  $('wake').checked = !!s.wake; $('wake').disabled = !s.wakeInfo.can && !s.wake;
  const wl = s.wakeInfo.last;
  $('wakeHow').textContent = s.wakeInfo.how + (wl ? ' ' + tr('Zuletzt geprüft {0}: {1}.', when(wl.at), wl.did.length ? wl.did.map(x => x.what).join(', ') : tr('alles da')) : '');
  $('winfile').checked = !!s.winfile;
  $('trash').checked = !!s.trash; $('trash').disabled = !s.trashInfo.can; $('trashHow').textContent = s.trashInfo.how;
  const ev = s.eveningInfo, eo = ev.opts;
  $('evening').checked = !!s.evening; $('evening').disabled = !ev.can && !s.evening; $('evHow').textContent = ev.how;
  for (const [id, k] of [['evWarm', 'warm'], ['evWall', 'wall'], ['evDark', 'dark']]) { $(id).checked = eo[k] && ev.parts[k]; $(id).disabled = !ev.parts[k]; }
  if (document.activeElement !== $('evWhen')) $('evWhen').value = eo.when;
  if (document.activeElement !== $('evStrength')) $('evStrength').value = eo.strength;
  $('evStrength').disabled = !eo.warm || !ev.parts.warm; $('evShow').disabled = !s.evening;
  $('ocrRow').hidden = !s.ocr.show; $('ocrGet').hidden = s.ocr.ready || !s.ocr.can;
  $('ocrTxt').textContent = s.ocr.ready ? tr('Text aus dem Bild kopieren: beim Aufziehen auf „Text extrahieren“ klicken.') : tr('Spectacle kann auch Text aus dem Bild kopieren. Dafür fehlt noch die Texterkennung für deine Sprache.');
  const nl = s.numlockInfo || { can: false, how: '' };
  $('numlock').checked = !!s.numlock; $('numlock').disabled = !nl.can && !s.numlock; $('numlockHow').textContent = nl.how;
  // Handy: Zustand in Zeilen, jede mit ✓ oder Hinweis, damit „wird nicht gefunden“ einen Grund hat
  const ph = s.phoneInfo;
  $('phone').checked = !!s.phone;
  const ps = $('phoneStat'); ps.textContent = '';
  if (ph) {
    const line = (ok, txt) => { const d = document.createElement('div'); d.className = 'pl ' + (ok === true ? 'ok' : ok === false ? 'bad' : 'nb'); d.textContent = (ok === true ? '✓ ' : ok === false ? '✗ ' : '• ') + txt; ps.append(d); };
    if (s.phone && ph.on) line(true, tr('Sichtbar im WLAN als „{0}“ ({1})', ph.name, ph.ips.join(', ') || tr('keine Netzwerkadresse')));
    else if (s.phone && ph.error) line(false, tr('Startet nicht: {0}', ph.error));
    if (s.phone && !ph.ips.length) line(false, tr('Kein Netzwerk gefunden. Ist der PC mit dem WLAN oder per Kabel verbunden?'));
    const fw = ph.firewall;
    if (fw && fw.active) line(fw.open === true, fw.open === true ? tr('Firewall ({0}) lässt Quick Share durch', fw.kind) : tr('Firewall ({0}) ist aktiv und blockiert das Handy vermutlich', fw.kind));
    else if (fw) line(true, tr('Keine Firewall im Weg'));
    $('phoneFw').hidden = !(fw && fw.active && fw.open !== true);
    if (s.phone && ph.on) line(ph.lastQuery ? true : null, ph.lastQuery ? tr('Das Handy ({0}) hat zuletzt {1} nach tapeo gesucht', ph.lastQuery.from, when(ph.lastQuery.at)) : tr('Noch kein Handy hat nach tapeo gesucht. Auf dem Handy teilen → Quick Share öffnen.'));
    const bt = ph.bluetooth;
    if (bt) line(bt.adapter && bt.powered ? true : null, bt.adapter ? (bt.powered ? tr('Bluetooth an: tapeo kann das Handy zum Senden wecken') : tr('Bluetooth ist aus. Beim Senden muss dann das Handy selbst sichtbar sein.')) : tr('Kein Bluetooth: beim Senden muss das Handy selbst sichtbar sein (Quick Share → „Für alle sichtbar“).'));
    for (const h of (ph.history || []).slice(0, 3)) line(h.ok, h.dir === 'in' ? (h.ok ? tr('{0}: von {1} empfangen', when(h.at), h.from) : tr('{0}: Empfang von {1} abgebrochen ({2})', when(h.at), h.from || '?', h.why || '')) : (h.ok ? tr('{0}: an {1} gesendet', when(h.at), h.to) : tr('{0}: an {1} nicht gesendet ({2})', when(h.at), h.to || '?', h.why || '')));
  }
  const sc = s.snipChoice || { show: false };
  $('snipTool').hidden = !sc.show;
  if (sc.show) {
    for (const r of document.querySelectorAll('input[name=snipTool]')) r.checked = r.value === sc.pref;
    $('snipNative').textContent = sc.native ? tr('Werkzeug deiner Oberfläche ({0})', sc.native) : tr('Werkzeug deiner Oberfläche');
    $('snipInst').textContent = sc.spectacle ? '' : (sc.canInstall ? tr('Spectacle ist noch nicht installiert. Bei der Wahl installiert tapeo es, dein System fragt dafür nach dem Passwort.') : (sc.manual ? tr('Spectacle ist nicht installiert. Im Terminal: {0}', sc.manual) : tr('Spectacle ist nicht installiert.')));
    for (const r of document.querySelectorAll('input[name=snipTool]')) r.disabled = !sc.spectacle && !sc.canInstall && r.value === 'spectacle';
  }
  const sd = s.soundInfo || { can: false, how: '' };
  $('sound').checked = !!s.sound; $('sound').disabled = !sd.can && !s.sound; $('soundHow').textContent = sd.how || '';
  $('soundFix').disabled = !sd.can;
  $('soundLast').textContent = sd.last ? (sd.last.ok ? tr('Zuletzt neu verbunden {0}, {1}.', when(sd.last.at), sd.last.why) : tr('Zuletzt versucht {0}, {1}.', when(sd.last.at), sd.last.why)) : '';
  // „Bisher 3× neu verbunden: 2× weil ein Programm nicht durchkam, 1× von Hand (seit 27.11.). Selbst umgestellt: 1× (zuletzt heute 22:46).“
  const ss = sd.stats, su = sd.user;
  $('soundStats').textContent = (ss ? tr('Bisher {0}× neu verbunden: {1} (seit {2})', ss.n, ss.by.map(x => x.n + '× ' + x.why).join(', '), new Date(ss.since).toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric' })) + (ss.fails ? tr(', davon {0}× nicht ganz geklappt', ss.fails) : '') + '.' : '')
    + (su ? (ss ? ' ' : '') + tr('Selbst umgestellt: {0}× (zuletzt {1}).', su.n, when(su.last)) : '');
  $('soundDiagRow').hidden = !sd.diag;
  $('soundDiagN').textContent = sd.diag ? (sd.diag === 1 ? tr('1 Aufzeichnung von vorher und nachher') : tr('{0} Aufzeichnungen von vorher und nachher', sd.diag)) : '';
  const fi = s.fileIcons || [];
  $('fiWord').checked = fi.includes('word'); $('fiExcel').checked = fi.includes('excel'); $('fiPpt').checked = fi.includes('powerpoint');
  const of = s.office || {};
  $('office').checked = !!of.on; $('office').disabled = !of.id;
  $('officeId').hidden = !!of.builtIn;
  if (!of.builtIn && document.activeElement !== $('msId')) $('msId').value = of.id || '';
  $('officeHow').textContent = !of.id ? tr('Einmal die Anwendungs-ID der App-Registrierung „Tapeo“ bei Microsoft eintragen, dann ist alles bereit.')
    : (of.on ? tr('Beim ersten Öffnen fragt Microsoft einmal nach deiner Zustimmung. Während du arbeitest und kurz danach liegt eine Arbeitskopie in OneDrive unter „Tapeo“.') : tr('Aus: Office-Dateien öffnen mit dem Programm, das du sonst eingestellt hast.'));
  const dd = s.deskdir || {};
  $('fDesk').hidden = !dd.show;
  if (dd.show) {
    const nm = dd.name || 'Schreibtisch';
    $('deskWhat').innerHTML = '<b>' + esc(tr('Was passiert:')) + '</b> ' + esc(tr('Der Ordner „{0}“ in deinem Persönlichen Ordner wird in „Desktop“ umbenannt, mit allem, was darin liegt. Nichts wird kopiert, verschoben oder gelöscht.', nm));
    $('deskSafe').innerHTML = '<b>' + esc(tr('Damit nichts kaputtgeht:')) + '</b> ' + esc(tr('Am alten Ort bleibt eine unsichtbare Verknüpfung „{0}“ → „Desktop“. Programme, die noch den alten Pfad kennen, finden so weiter alles. Die Systemeinstellung für den Desktop-Ordner und die Lesezeichen im Dateimanager zieht tapeo mit.', nm));
  }
  if (dd.show) { $('deskdir').checked = !!dd.on; $('deskdir').disabled = !dd.on && !dd.can; $('deskSub').textContent = dd.on ? tr('„{0}“ heißt jetzt Desktop.', dd.name) : tr('„{0}“ wird zu „Desktop“ wie unter Windows.', dd.name); $('deskHow').textContent = dd.on ? tr('Alte Pfade führen über eine unsichtbare Verknüpfung weiter dorthin.') : (dd.can ? tr('Alte Pfade gehen weiter; ausschalten stellt alles zurück.') : dd.why); }
  $('auto').checked = s.autostart;
  $('reicons').hidden = !s.original;
  $('welcome').hidden = !s.welcome;
  if (s.welcome && !$('wPrev').childElementCount) for (const u of (s.tapsi || []).slice(0, 8)) { const i = document.createElement('img'); i.src = u; i.alt = ''; $('wPrev').appendChild(i); }
  $('wlogo').src = s.logo;
  $('orig').checked = s.original;
  $('emojiPin').checked = !!s.emojiPin;
  $('ver').textContent = tr('Version {0}', s.version);
  paintLang(s);
  paintUpd(s);
  $('logo').src = s.logo;
}
// Sprachwahl in den Einstellungen: „Wie das System“ oder eine feste Sprache.
function paintLang(s) {
  const sel = $('lang'); if (!sel || !s.langs) return;
  if (sel.dataset.for !== LANG) {
    sel.textContent = '';
    const add = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.append(o); };
    add('', tr('Wie das System'));
    for (const [code, name] of s.langs) add(code, name);
    sel.dataset.for = LANG;
  }
  if (document.activeElement !== sel) sel.value = s.langPref || '';
}
function showSettings(on) { $('settings').hidden = !on; $('home').hidden = on; closePop(); scrollTo(0, 0); }
$('gear').addEventListener('click', () => showSettings($('settings').hidden));
$('back').addEventListener('click', () => showSettings(false));
$('login').addEventListener('click', () => window.tapeo.login());
$('logout').addEventListener('click', async () => { await window.tapeo.logout(); toast(tr('Abgemeldet. Alle Apps sind jetzt abgemeldet.')); });
$('account').addEventListener('click', () => window.tapeo.account());
for (const [id, what] of [['menu', 'menu'], ['tray', 'tray'], ['orig', 'original'], ['auto', 'autostart'], ['clip', 'clip'], ['emoji', 'emoji'], ['snip', 'snip'], ['sound', 'sound'], ['numlock', 'numlock'], ['oneout', 'oneout'], ['tasks', 'tasks'], ['wake', 'wake'], ['evening', 'evening'], ['winfile', 'winfile'], ['trash', 'trash'], ['phone', 'phone'], ['deskdir', 'deskdir'], ['office', 'office'], ['autoUpd', 'autoUpdate'], ['emojiPin', 'emojiPin']]) $(id).addEventListener('change', e => flip(e.target, what));
for (const [id, k] of [['evWarm', 'warm'], ['evWall', 'wall'], ['evDark', 'dark']]) $(id).addEventListener('change', e => window.tapeo.integrate('eveningOpts', { [k]: e.target.checked }));
for (const [id, k] of [['evWhen', 'when'], ['evStrength', 'strength']]) $(id).addEventListener('change', e => { const v = e.target.value; e.target.blur(); window.tapeo.integrate('eveningOpts', { [k]: v }); });
$('evShow').addEventListener('click', async e => { e.target.disabled = true; toast(tr('Ein Abend im Zeitraffer …'), 'busy'); res(await window.tapeo.integrate('eveningShow', true)); });
$('tasksShow').addEventListener('click', () => window.tapeo.integrate('tasksShow', true));
$('ocrGet').addEventListener('click', async e => { e.target.disabled = true; toast(tr('Wird installiert, dein System fragt nach dem Passwort …'), 'busy'); try { res(await window.tapeo.integrate('ocr', true)); } finally { e.target.disabled = false; } });
window.tapeo.onState(paint);
window.tapeo.state().then(paint);
$('reicons').addEventListener('click', () => { window.tapeo.reicons(); toast(tr('Symbole werden neu geholt …')); });
$('wTapsi').addEventListener('click', () => window.tapeo.welcome(false));
$('wOrig').addEventListener('click', () => window.tapeo.welcome(true));

// Programme und Updates
const newer = (a, b) => { const p = v => String(v || '0').split(/[.+-]/).map(x => parseInt(x, 10) || 0); const x = p(a), y = p(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const bar = (id, u) => { $(id).hidden = u.busy !== 'download'; $(id).firstElementChild.style.width = (u.pct || 0) + '%'; };
function paintUpd(s) {
  const t = s.upd.tapeo, p = s.upd.tapaint;
  $('autoUpd').checked = s.autoUpdate;
  $('uTapeoVer').textContent = t.version;
  const tNew = t.latest && newer(t.latest, t.ready || t.version);
  let tx;
  const canUpd = t.canSelf || !!t.pkg;
  if (t.busy === 'install') tx = tr('Wird eingespielt … (fragt nach deinem Passwort)');
  else if (!canUpd) tx = tNew ? tr('Version {0} ist da: tapaint.app/download oder über die Paketverwaltung.', t.latest) : tr('Updates kommen über die Paketverwaltung oder von tapaint.app/download.');
  else if (t.busy === 'download') tx = tr('Lädt Version {0} … {1} %', t.latest || '', t.pct || 0);
  else if (t.ready) tx = tr('Version {0} ist installiert und gilt ab dem nächsten Start.', t.ready);
  else if (t.error) tx = t.error;
  else if (t.pkgFile && tNew) tx = tr('Version {0} ist geladen und im Installationsprogramm geöffnet. Datei: {1}', t.latest, t.pkgFile);
  else if (t.pkg && tNew) tx = tr('Version {0} ist da. Das Paket (.{1}) wird geladen und eingespielt, dafür fragt das System nach deinem Passwort.', t.latest, t.pkg);
  else if (tNew) tx = tr('Version {0} ist da.', t.latest);
  else if (t.busy === 'check') tx = tr('Sucht nach Updates …');
  else tx = t.latest ? tr('Aktuell.') : '';
  $('uTapeo').textContent = tx;
  $('uTapeoGo').hidden = !(canUpd && tNew && !t.busy);
  $('uRestart').hidden = !t.ready;
  bar('uTapeoBar', t);
  $('uPaintVer').textContent = p.installed ? p.version : '';
  const pNew = p.installed && p.latest && newer(p.latest, p.version);
  let px;
  if (p.busy === 'download') px = (p.installed ? tr('Aktualisiert … {0} %', p.pct || 0) : tr('Installiert … {0} %', p.pct || 0));
  else if (p.error) px = p.error;
  else if (!p.installed) px = tr('Öffnet im Fenster aus dem Netz. Als Programm geht es auch offline, und Bilder öffnen per Doppelklick.');
  else if (pNew) px = tr('Version {0} ist da.', p.latest);
  else px = tr('Als Programm installiert. Die Kachel öffnet es.');
  $('uPaint').textContent = px;
  $('uPaintGo').textContent = p.installed ? tr('Jetzt aktualisieren') : tr('Als Programm installieren');
  $('uPaintGo').hidden = !!p.busy || (p.installed && !pNew);
  $('uPaintDel').hidden = !p.installed || !!p.busy;
  bar('uPaintBar', p);
  // Kurzstand oben neben dem Zahnrad: aktuell, Update da, oder Neustart nötig.
  const c = $('updChip'); c.className = 'chipbtn'; c.hidden = !canUpd && !t.latest;
  if (t.ready) { c.textContent = '↻ ' + tr('Neu starten für {0}', t.ready); c.dataset.act = 'restart'; }
  else if (t.busy === 'install') { c.textContent = '⬇ ' + tr('Wird eingespielt'); c.dataset.act = 'set'; }
  else if (t.busy === 'download') { c.textContent = '⬇ ' + tr('Update {0} %', t.pct || 0); c.dataset.act = 'set'; }
  else if (tNew) { c.textContent = '⬆ ' + tr('Update {0}', t.latest); c.dataset.act = 'set'; }
  else if (t.latest) { c.textContent = '✓ ' + tr('Aktuell'); c.classList.add('ok'); c.dataset.act = 'set'; c.title = tr('Version {0}', t.version); }
  else c.hidden = true;
}
$('updChip').addEventListener('click', e => { if (e.currentTarget.dataset.act === 'restart') window.tapeo.updRestart(); else showSettings(true); });
$('uCheck').addEventListener('click', () => { window.tapeo.updCheck(); toast(tr('Sucht nach Updates …')); });
$('uTapeoGo').addEventListener('click', () => window.tapeo.updInstall('tapeo'));
$('uRestart').addEventListener('click', () => window.tapeo.updRestart());
$('uPaintGo').addEventListener('click', () => window.tapeo.updInstall('tapaint'));
$('uPaintDel').addEventListener('click', () => window.tapeo.updRemove('tapaint'));

// Anwendungs-ID speichern (Office-Dateien per Doppelklick).
async function saveMsId() {
  $('msSave').disabled = true; toast(tr('Wird eingerichtet …'), 'busy');
  try { res(await window.tapeo.msclient($('msId').value)); } catch (e) { toast(tr('Ging nicht: {0}', e.message), 'err'); }
  $('msSave').disabled = false; $('msId').blur();
}
$('msSave').addEventListener('click', saveMsId);
$('msId').addEventListener('keydown', e => { if (e.key === 'Enter') saveMsId(); });

// Office-Symbole für Office-Dateien im Dateimanager.
for (const id of ['fiWord', 'fiExcel', 'fiPpt']) $(id).addEventListener('change', async () => {
  const list = [['fiWord', 'word'], ['fiExcel', 'excel'], ['fiPpt', 'powerpoint']].filter(([i]) => $(i).checked).map(([, a]) => a);
  try { res(await window.tapeo.fileIcons(list)); } catch (e) { toast(tr('Ging nicht: {0}', e.message), 'err'); }
});

// Karten „Wie gewohnt“: Klick auf die Karte (nicht auf Schalter, Knöpfe, Felder) klappt die Beschreibung auf.
for (const f of document.querySelectorAll('.feat')) {
  f.addEventListener('click', e => {
    if (e.target.closest('input, button, a, label, .fmore, .fopts')) return;
    f.classList.toggle('open');
  });
}
// Zahnrad am Emoji: Anpinnen (Merkzettel 26.11.2026: aus den allgemeinen Einstellungen hierher)
// „heute 22:47“, „gestern 08:10“, sonst Datum
function when(t) {
  const d = new Date(t), now = new Date(), hm = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), diff = (day(now) - day(d)) / 864e5;
  return diff === 0 ? tr('heute {0}', hm) : diff === 1 ? tr('gestern {0}', hm) : d.toLocaleDateString(LOCALE) + ' ' + hm;
}
$('soundFix').addEventListener('click', async e => {
  const b = e.currentTarget; b.disabled = true; toast(tr('Verbinde neu …'), 'busy');
  try { res(await window.tapeo.soundFix()); } catch (err) { toast(tr('Ging nicht: {0}', err.message), 'err'); }
  b.disabled = false;
});
$('soundDiag').addEventListener('click', async () => { try { const r = await window.tapeo.soundDiag(); if (!r.ok) toast(r.msg, 'err'); } catch (err) { toast(tr('Ging nicht: {0}', err.message), 'err'); } });
$('lang').addEventListener('change', async e => { try { res(await window.tapeo.setLang(e.target.value)); } catch (err) { toast(tr('Ging nicht: {0}', err.message), 'err'); } });
$('emojiGear').addEventListener('click', () => { const o = $('emojiOpts'), on = o.hidden; o.hidden = !on; $('emojiGear').setAttribute('aria-expanded', String(on)); });
// Erklärungen auf tapaint.app im Standardbrowser
for (const b of document.querySelectorAll('.flink[data-url]')) b.addEventListener('click', () => window.tapeo.ext(b.dataset.url));

$('unvOk').addEventListener('click', () => window.tapeo.unverifiedOk());
$('unvReport').addEventListener('click', () => window.tapeo.ext('https://github.com/junki-173/tapeo/issues/new?title=' + encodeURIComponent('Nicht verifiziert: ' + ($('unvWhat').textContent || ''))));

for (const r of document.querySelectorAll('input[name=snipTool]')) r.addEventListener('change', async e => {
  const v = e.target.value, all = document.querySelectorAll('input[name=snipTool]');
  all.forEach(x => { x.disabled = true; });
  toast(v === 'spectacle' && $('snipInst').textContent ? tr('Spectacle wird installiert …') : tr('Wird eingerichtet …'), 'busy');
  try { res(await window.tapeo.integrate('snipTool', v)); } catch (err) { toast(tr('Ging nicht: {0}', err.message), 'err'); }
  all.forEach(x => { x.disabled = false; });
});

$('phoneSend').addEventListener('click', () => window.tapeo.integrate('phoneSend', true));
$('phoneFw').addEventListener('click', async e => { e.target.disabled = true; toast(tr('Firewall wird geöffnet …'), 'busy'); try { res(await window.tapeo.integrate('phoneFw', true)); } catch (err) { toast(tr('Ging nicht: {0}', err.message), 'err'); } e.target.disabled = false; });
