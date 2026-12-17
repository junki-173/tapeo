const api = window.tapeoWin, $ = id => document.getElementById(id);
const P = api.i18n() || { dict: {}, lang: 'de' }; document.documentElement.lang = P.lang;
const tr = (s, ...a) => (Object.prototype.hasOwnProperty.call(P.dict, s) ? P.dict[s] : s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m));
function paint(s) {
  const body = $('body'), row = $('buttons'); body.textContent = ''; row.textContent = '';
  const p = (t, c) => { const e = document.createElement('p'); e.style.margin = 0; if (c) e.className = c; e.textContent = t; body.append(e); return e; };
  const b = (t, what, pri) => { const e = document.createElement('button'); e.textContent = t; if (pri) e.className = 'pri'; e.disabled = !!s.busy; e.addEventListener('click', () => api.act(what)); row.append(e); };
  $('title').textContent = tr('{0} ist ein Windows-Programm', s.title);
  p(s.file, 'mut');
  if (s.have === 'zip') p(tr('Das brauchst du hier nicht: Dein Dateimanager öffnet ZIP-, 7z- und RAR-Archive per Doppelklick.'));
  else if (s.have === 'driver') p(tr('Das brauchst du hier nicht: Treiber bringt Linux selbst mit und hält sie mit den Systemupdates aktuell.'));
  else if (s.have === 'clean') p(tr('Das brauchst du hier nicht: Solche Aufräum- und Schutzprogramme sind für Windows gemacht und helfen unter Linux nicht.'));
  else if (s.alt && s.alt.installed) p(s.alt.app ? tr('In tapeo gibt es dafür {0}.', s.alt.name) : tr('{0} ist schon installiert.', s.alt.name));
  else if (s.alt) p(s.games ? tr('Unter Linux gibt es dafür {0}. Viele Windows-Spiele laufen damit.', s.alt.name) : tr('Unter Linux gibt es dafür {0}. tapeo kann es gleich installieren.', s.alt.name));
  else {
    p(tr('Ein passendes Linux-Programm kenne ich dafür nicht. Vielleicht gibt es eins unter demselben Namen im App-Verzeichnis Flathub.'));
    p(s.wine || s.bottles ? tr('Du kannst es auch direkt starten. Vieles läuft, aber nicht alles. Starte nur Programme, denen du vertraust.') : tr('Viele Windows-Programme laufen auch direkt, mit dem kostenlosen Bottles. Nicht alles klappt, und starte nur Programme, denen du vertraust.'), 'mut');
  }
  if (s.busy) { const e = p(''); const i = document.createElement('span'); i.className = 'spin'; e.append(i, tr('{0} wird installiert. Das kann ein paar Minuten dauern.', s.busy)); }
  if (s.err) p(s.err, 'err');
  if (!s.have && !s.alt) { b(tr('Auf Flathub suchen'), 'search', !s.wine && !s.bottles); if (s.wine || s.bottles) b(tr('Trotzdem starten'), 'run'); else b(tr('Bottles installieren'), 'bottlesGet'); }
  if (s.alt) { if (s.wine || s.bottles) b(tr('Trotzdem starten'), 'run'); if (s.alt.installed) b(tr('{0} öffnen', s.alt.name), 'open', true); else b(tr('{0} installieren', s.alt.name), 'install', true); }
  b(tr('Schließen'), 'close');
}
api.on(paint); api.act('ready');
document.addEventListener('keydown', e => { if (e.key === 'Escape') api.act('close'); });
