const $ = id => document.getElementById(id);
let S = null;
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
  if (['emoji', 'clip', 'snip', 'deskdir', 'office', 'sound'].includes(what)) toast(on ? 'Wird eingerichtet …' : 'Wird ausgeschaltet …', 'busy');
  try { res(await window.tapeo.integrate(what, on)); } catch (e) { toast('Ging nicht: ' + e.message, 'err'); }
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
  item('▶', 'Öffnen', () => openApp(a));
  item('🖥', 'Auf dem Desktop', async () => {
    const r = await window.tapeo.desk(a.id, !S.desktop.includes(a.id)); res(r);
    if (S.gnome && r && r.ok && S.desktop.includes(a.id) === false) toast(r.msg + ' GNOME zeigt Desktop-Symbole nur, wenn es dafür eingerichtet ist.', 'ok');
  }, S.desktop.includes(a.id));
  p.hidden = false;
  const r = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  const px = x != null ? x : r.left, py = y != null ? y : r.bottom + 6;
  p.style.left = Math.max(8, Math.min(px, innerWidth - w - 8)) + 'px';
  p.style.top = Math.max(8, py + h > innerHeight - 8 ? (y != null ? y - h : r.top - h - 6) : py) + 'px';
  p.querySelector('button').focus();
}
function openApp(a) { window.tapeo.open(a.id); toast(a.name + ' startet …'); }
document.addEventListener('click', e => { if (!$('pop').hidden && !$('pop').contains(e.target) && !e.target.closest('.tile')) closePop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closePop(); if (!$('settings').hidden) showSettings(false); } });
window.addEventListener('blur', closePop);

const fmtSince = t => { const d = new Date(t); return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }); };
function paint(s) {
  S = s;
  const tiles = $('tiles');
  tiles.textContent = '';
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
    tiles.append(b);
  }
  // Konto
  const ac = s.account;
  $('accPic').hidden = !(ac && ac.pic); if (ac && ac.pic) $('accPic').src = ac.pic;
  const nm = ac && ac.name;
  $('accInit').textContent = ac && !ac.pic ? (nm ? nm.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() : '✓') : (ac ? '' : '?');
  $('accName').textContent = s.signedIn ? (nm || 'Angemeldet') : 'Nicht angemeldet';
  $('accMail').textContent = s.signedIn ? (ac && ac.mail ? ac.mail : 'Alle Apps nutzen diese Anmeldung.') : (s.needLogin ? 'Nach der Anmeldung holt Tapeo die Original-Symbole.' : 'Einmal anmelden, dann gilt es für alle Apps.');
  $('accSince').textContent = s.signedIn && ac && ac.since ? 'Angemeldet seit ' + fmtSince(ac.since) : '';
  // Kontoart, Abo und OneDrive-Speicher (drive.js); privat nur vermutet aus der Speichergröße
  const dv = (s.signedIn && ac && ac.drive) || {};
  $('accKind').textContent = dv.kind ? dv.kind + (dv.plan ? ' · ' + (dv.guess ? 'vermutlich ' : '') + dv.plan : '') : '';
  $('accDrive').hidden = !dv.total; $('accQ').classList.toggle('warn', !!dv.warn || (dv.pct || 0) >= 90);
  if (dv.total) $('accQ').firstElementChild.style.width = Math.max(1.5, dv.pct) + '%';
  $('accQt').textContent = dv.total ? 'OneDrive: ' + dv.text : '';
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
  const sd = s.soundInfo || { can: false, how: '' };
  $('sound').checked = !!s.sound; $('sound').disabled = !sd.can && !s.sound; $('soundHow').textContent = sd.how || '';
  $('soundFix').disabled = !sd.can;
  $('soundLast').textContent = sd.last ? 'Zuletzt ' + (sd.last.ok ? 'neu verbunden' : 'versucht') + ' ' + when(sd.last.at) + ', ' + sd.last.why + '.' : '';
  // „Bisher 3× neu verbunden: 2× weil ein Programm nicht durchkam, 1× von Hand (seit 27.11.). Selbst umgestellt: 1× (zuletzt heute 22:46).“
  const ss = sd.stats, su = sd.user;
  $('soundStats').textContent = (ss ? 'Bisher ' + ss.n + '× neu verbunden: ' + ss.by.map(x => x.n + '× ' + x.why).join(', ') + ' (seit ' + new Date(ss.since).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' }) + ')' + (ss.fails ? ', davon ' + ss.fails + '× nicht ganz geklappt' : '') + '.' : '')
    + (su ? (ss ? ' ' : '') + 'Selbst umgestellt: ' + su.n + '× (zuletzt ' + when(su.last) + ').' : '');
  $('soundDiagRow').hidden = !sd.diag;
  $('soundDiagN').textContent = sd.diag ? sd.diag + (sd.diag === 1 ? ' Aufzeichnung' : ' Aufzeichnungen') + ' von vorher und nachher' : '';
  const fi = s.fileIcons || [];
  $('fiWord').checked = fi.includes('word'); $('fiExcel').checked = fi.includes('excel'); $('fiPpt').checked = fi.includes('powerpoint');
  const of = s.office || {};
  $('office').checked = !!of.on; $('office').disabled = !of.id;
  $('officeId').hidden = !!of.builtIn;
  if (!of.builtIn && document.activeElement !== $('msId')) $('msId').value = of.id || '';
  $('officeHow').textContent = !of.id ? 'Einmal die Anwendungs-ID der App-Registrierung „Tapeo“ bei Microsoft eintragen, dann ist alles bereit.'
    : (of.on ? 'Beim ersten Öffnen fragt Microsoft einmal nach deiner Zustimmung. Während du arbeitest und kurz danach liegt eine Arbeitskopie in OneDrive unter „Tapeo“.' : 'Aus: Office-Dateien öffnen mit dem Programm, das du sonst eingestellt hast.');
  const dd = s.deskdir || {};
  $('fDesk').hidden = !dd.show;
  if (dd.show) for (const n of document.querySelectorAll('#fDesk .dname')) n.textContent = dd.name || 'Schreibtisch';
  if (dd.show) { $('deskdir').checked = !!dd.on; $('deskdir').disabled = !dd.on && !dd.can; $('deskSub').textContent = dd.on ? `„${dd.name}“ heißt jetzt Desktop.` : `„${dd.name}“ wird zu „Desktop“ wie unter Windows.`; $('deskHow').textContent = dd.on ? 'Alte Pfade führen über eine unsichtbare Verknüpfung weiter dorthin.' : (dd.can ? 'Alte Pfade gehen weiter; ausschalten stellt alles zurück.' : dd.why); }
  $('auto').checked = s.autostart;
  $('reicons').hidden = !s.original;
  $('welcome').hidden = !s.welcome;
  if (s.welcome && !$('wPrev').childElementCount) for (const u of (s.tapsi || []).slice(0, 8)) { const i = document.createElement('img'); i.src = u; i.alt = ''; $('wPrev').appendChild(i); }
  $('wlogo').src = s.logo;
  $('orig').checked = s.original;
  $('emojiPin').checked = !!s.emojiPin;
  $('ver').textContent = 'Version ' + s.version;
  paintUpd(s);
  $('logo').src = s.logo;
}
function showSettings(on) { $('settings').hidden = !on; $('home').hidden = on; closePop(); scrollTo(0, 0); }
$('gear').addEventListener('click', () => showSettings($('settings').hidden));
$('back').addEventListener('click', () => showSettings(false));
$('login').addEventListener('click', () => window.tapeo.login());
$('logout').addEventListener('click', async () => { await window.tapeo.logout(); toast('Abgemeldet. Alle Apps sind jetzt abgemeldet.'); });
$('account').addEventListener('click', () => window.tapeo.account());
for (const [id, what] of [['menu', 'menu'], ['tray', 'tray'], ['orig', 'original'], ['auto', 'autostart'], ['clip', 'clip'], ['emoji', 'emoji'], ['snip', 'snip'], ['sound', 'sound'], ['deskdir', 'deskdir'], ['office', 'office'], ['autoUpd', 'autoUpdate'], ['emojiPin', 'emojiPin']]) $(id).addEventListener('change', e => flip(e.target, what));
window.tapeo.onState(paint);
window.tapeo.state().then(paint);
$('reicons').addEventListener('click', () => { window.tapeo.reicons(); toast('Symbole werden neu geholt …'); });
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
  if (t.busy === 'install') tx = 'Wird eingespielt … (fragt nach deinem Passwort)';
  else if (!canUpd) tx = tNew ? `Version ${t.latest} ist da: tapaint.app/download oder über die Paketverwaltung.` : 'Updates kommen über die Paketverwaltung oder von tapaint.app/download.';
  else if (t.busy === 'download') tx = `Lädt Version ${t.latest || ''} … ${t.pct || 0} %`;
  else if (t.ready) tx = `Version ${t.ready} ist installiert und gilt ab dem nächsten Start.`;
  else if (t.error) tx = t.error;
  else if (t.pkgFile && tNew) tx = `Version ${t.latest} ist geladen und im Installationsprogramm geöffnet. Datei: ${t.pkgFile}`;
  else if (t.pkg && tNew) tx = `Version ${t.latest} ist da. Das Paket (.${t.pkg}) wird geladen und eingespielt, dafür fragt das System nach deinem Passwort.`;
  else if (tNew) tx = `Version ${t.latest} ist da.`;
  else if (t.busy === 'check') tx = 'Sucht nach Updates …';
  else tx = t.latest ? 'Aktuell.' : '';
  $('uTapeo').textContent = tx;
  $('uTapeoGo').hidden = !(canUpd && tNew && !t.busy);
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
  // Kurzstand oben neben dem Zahnrad: aktuell, Update da, oder Neustart nötig.
  const c = $('updChip'); c.className = 'chipbtn'; c.hidden = !canUpd && !t.latest;
  if (t.ready) { c.textContent = '↻ Neu starten für ' + t.ready; c.dataset.act = 'restart'; }
  else if (t.busy === 'install') { c.textContent = '⬇ Wird eingespielt'; c.dataset.act = 'set'; }
  else if (t.busy === 'download') { c.textContent = '⬇ Update ' + (t.pct || 0) + ' %'; c.dataset.act = 'set'; }
  else if (tNew) { c.textContent = '⬆ Update ' + t.latest; c.dataset.act = 'set'; }
  else if (t.latest) { c.textContent = '✓ Aktuell'; c.classList.add('ok'); c.dataset.act = 'set'; c.title = 'Version ' + t.version; }
  else c.hidden = true;
}
$('updChip').addEventListener('click', e => { if (e.currentTarget.dataset.act === 'restart') window.tapeo.updRestart(); else showSettings(true); });
$('uCheck').addEventListener('click', () => { window.tapeo.updCheck(); toast('Sucht nach Updates …'); });
$('uTapeoGo').addEventListener('click', () => window.tapeo.updInstall('tapeo'));
$('uRestart').addEventListener('click', () => window.tapeo.updRestart());
$('uPaintGo').addEventListener('click', () => window.tapeo.updInstall('tapaint'));
$('uPaintDel').addEventListener('click', () => window.tapeo.updRemove('tapaint'));

// Anwendungs-ID speichern (Office-Dateien per Doppelklick).
async function saveMsId() {
  $('msSave').disabled = true; toast('Wird eingerichtet …', 'busy');
  try { res(await window.tapeo.msclient($('msId').value)); } catch (e) { toast('Ging nicht: ' + e.message, 'err'); }
  $('msSave').disabled = false; $('msId').blur();
}
$('msSave').addEventListener('click', saveMsId);
$('msId').addEventListener('keydown', e => { if (e.key === 'Enter') saveMsId(); });

// Office-Symbole für Office-Dateien im Dateimanager.
for (const id of ['fiWord', 'fiExcel', 'fiPpt']) $(id).addEventListener('change', async () => {
  const list = [['fiWord', 'word'], ['fiExcel', 'excel'], ['fiPpt', 'powerpoint']].filter(([i]) => $(i).checked).map(([, a]) => a);
  try { res(await window.tapeo.fileIcons(list)); } catch (e) { toast('Ging nicht: ' + e.message, 'err'); }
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
  const d = new Date(t), now = new Date(), hm = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), diff = (day(now) - day(d)) / 864e5;
  return diff === 0 ? 'heute ' + hm : diff === 1 ? 'gestern ' + hm : d.toLocaleDateString('de-DE') + ' ' + hm;
}
$('soundFix').addEventListener('click', async e => {
  const b = e.currentTarget; b.disabled = true; toast('Verbinde neu …', 'busy');
  try { res(await window.tapeo.soundFix()); } catch (err) { toast('Ging nicht: ' + err.message, 'err'); }
  b.disabled = false;
});
$('soundDiag').addEventListener('click', async () => { try { const r = await window.tapeo.soundDiag(); if (!r.ok) toast(r.msg, 'err'); } catch (err) { toast('Ging nicht: ' + err.message, 'err'); } });
$('emojiGear').addEventListener('click', () => { const o = $('emojiOpts'), on = o.hidden; o.hidden = !on; $('emojiGear').setAttribute('aria-expanded', String(on)); });
// Erklärungen auf tapaint.app im Standardbrowser
for (const b of document.querySelectorAll('.flink[data-url]')) b.addEventListener('click', () => window.tapeo.ext(b.dataset.url));
