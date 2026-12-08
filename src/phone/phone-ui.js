// Fenster für Quick Share: eingehende Sendung (fragen, Fortschritt, fertig) und Senden (Geräte suchen, PIN, Fortschritt).
// Texte deutsch im Code, übersetzt über das Wörterbuch aus src/i18n.js (wie der Launcher).
(() => {
  const P = window.tapeoPhone;
  let dict = {}; try { const d = P.i18n(); dict = d.dict || {}; document.documentElement.lang = d.lang; } catch {}
  const tr = (s, ...a) => (Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s).replace(/\{(\d+)\}/g, (m, i) => a[i]);
  const $ = id => document.getElementById(id);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const size = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
  const btn = (label, what, arg, pri) => { const b = el('button', pri ? 'pri' : '', label); b.type = 'button'; b.addEventListener('click', () => P.act(what, arg)); return b; };
  const list = (rows, cls) => { const u = el('ul', 'items' + (cls ? ' ' + cls : '')); for (const [a, b, key] of rows) { const li = el('li'); li.append(el('span', '', a), el('span', '', b || '')); if (key) { li.tabIndex = 0; li.addEventListener('click', () => P.act('pick', key)); li.addEventListener('keydown', e => { if (e.key === 'Enter') P.act('pick', key); }); } u.append(li); } return u; };
  const bar = (got, total) => { const b = el('div', 'bar'); const i = el('i'); i.style.width = (total ? Math.min(100, Math.round(got / total * 100)) : 0) + '%'; b.append(i); return b; };
  const pinBox = (pin, label) => { const f = document.createDocumentFragment(); f.append(el('div', 'pin', pin), el('div', 'pinl', label)); return f; };
  let primary = null;

  function render(s) {
    const body = $('body'), btns = $('buttons'); body.textContent = ''; btns.textContent = ''; primary = null;
    const title = t => { $('title').textContent = t; document.title = 'Tapeo – ' + t; };
    const what = () => {
      const rows = (s.files || []).map(f => [f.name, size(f.size)]);
      for (const t of s.texts || []) rows.push([({ url: tr('Link'), phone: tr('Telefonnummer'), address: tr('Adresse') })[t.kind] || tr('Text'), t.title]);
      for (const w of s.wifi || []) rows.push([tr('WLAN-Zugang'), w]);
      return list(rows);
    };
    if (s.mode === 'in') {
      if (s.stage === 'ask') {
        title(tr('{0} möchte etwas senden', s.from));
        body.append(pinBox(s.pin, tr('Steht dieselbe Zahl auf dem Handy, kommt die Sendung wirklich von dort.')), what());
        body.append(el('p', 'mut', (s.files || []).length ? tr('Wird gespeichert in {0}', s.dir) : tr('Text und Links landen in der Zwischenablage.')));
        btns.append(btn(tr('Ablehnen'), 'reject'), primary = btn(tr('Annehmen'), 'accept', null, true));
      } else if (s.stage === 'transfer') {
        title(tr('Empfange von {0} …', s.from));
        body.append(bar(s.got, s.total), el('p', 'mut', s.total ? size(s.got) + ' / ' + size(s.total) : ''), what());
        btns.append(btn(tr('Abbrechen'), 'reject'));
      } else if (s.stage === 'done') {
        if (s.text !== undefined) {
          title(s.kind === 'url' ? tr('Link vom Handy') : s.kind === 'wifi' ? tr('WLAN-Zugang vom Handy') : tr('Text vom Handy'));
          if (s.kind === 'wifi') body.append(el('div', 'txt', s.ssid), el('p', 'mut', tr('Das Passwort liegt in der Zwischenablage.')));
          else body.append(el('div', 'txt', s.text), el('p', 'mut', s.kind === 'url' ? '' : tr('Liegt in der Zwischenablage.')));
          if (s.kind === 'url') btns.append(btn(tr('Kopieren'), 'copy', s.text), primary = btn(tr('Im Browser öffnen'), 'url', s.text, true));
          else btns.append(primary = btn(tr('OK'), 'ok', null, true));
        } else {
          title(tr('Von {0} empfangen', s.from));
          const rows = (s.saved || []).map(p => [p.split('/').pop(), '']);
          const u = list(rows); [...u.children].forEach((li, i) => { li.tabIndex = 0; li.style.cursor = 'pointer'; li.title = tr('Öffnen'); li.addEventListener('click', () => P.act('open', s.saved[i])); });
          body.append(el('p', 'okc', tr('Fertig.')), u);
          btns.append(btn(tr('Schließen'), 'ok'), primary = btn(tr('Ordner öffnen'), 'folder', null, true));
        }
      } else if (s.stage === 'failed') {
        title(tr('Empfang abgebrochen'));
        body.append(el('p', 'err', s.why || ''));
        btns.append(primary = btn(tr('Schließen'), 'ok', null, true));
      }
    } else {
      const items = list((s.items || []).map(n => [n, '']));
      if (s.stage === 'search') {
        title(tr('An welches Gerät?'));
        body.append(items);
        if ((s.devices || []).length) body.append(list(s.devices.map(d => [d.name, d.type + (d.samsung ? ' · Samsung' : ''), d.key]), 'dev'));
        else { const p = el('p'); p.append(el('span', 'spin'), tr('Suche Geräte im WLAN …')); body.append(p); }
        const h = el('div', 'hint'); let any = false;
        const add = t => { h.append(el('p', '', t)); any = true; };
        if (s.bt === 'none' || s.bt === 'noadapter') add(tr('Ohne Bluetooth am PC: öffne auf dem Handy Quick Share und stelle „Für alle sichtbar“ ein, dann taucht es hier auf.'));
        else if (s.bt === 'off') add(tr('Bluetooth ist aus. Eingeschaltet weckt tapeo das Handy, sonst öffne auf dem Handy Quick Share und stelle „Für alle sichtbar“ ein.'));
        else if (s.bt === 'failed') add(tr('Bluetooth konnte das Handy nicht wecken. Öffne auf dem Handy Quick Share und stelle „Für alle sichtbar“ ein.'));
        if (s.slow && !(s.devices || []).length) { add(tr('Noch nichts gefunden. Ist das Handy im selben WLAN, entsperrt und Quick Share eingeschaltet?')); }
        if (any) body.append(h);
        btns.append(btn(tr('Abbrechen'), 'ok'));
      } else if (s.stage === 'connect') {
        title(tr('Verbinde mit {0} …', s.target)); body.append(items);
      } else if (s.stage === 'waiting') {
        title(tr('Warte auf {0} …', s.target));
        body.append(pinBox(s.pin, tr('Tippe auf dem Handy auf „Annehmen“. Dort steht dieselbe Zahl.')), items);
        btns.append(btn(tr('Abbrechen'), 'ok'));
      } else if (s.stage === 'transfer') {
        title(tr('Sende an {0} …', s.target));
        body.append(bar(s.got, s.total), el('p', 'mut', s.total ? size(s.got) + ' / ' + size(s.total) : ''), items);
        btns.append(btn(tr('Abbrechen'), 'ok'));
      } else if (s.stage === 'sent') {
        title(tr('An {0} gesendet', s.target)); body.append(el('p', 'okc', tr('Fertig.')), items);
        btns.append(primary = btn(tr('Schließen'), 'ok', null, true));
      } else if (s.stage === 'failed') {
        title(tr('Senden hat nicht geklappt')); body.append(el('p', 'err', s.why || ''), items);
        btns.append(btn(tr('Schließen'), 'ok'), primary = btn(tr('Nochmal'), 'retry', null, true));
      }
    }
    if (primary) primary.focus();
  }
  P.on(render);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') P.act('ok'); });
})();
