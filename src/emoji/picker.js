// Emoji-Fenster: suchen, auswählen, Klick oder Enter fügt dort ein, wo vorher getippt wurde.
(async () => {
  const $ = id => document.getElementById(id);
  const { groups: groupsDe, list, recent, lang = 'de', dict = {}, local } = await window.emoji.data();
  // Übersetzung (src/i18n.js): Texte im HTML und hier auf Deutsch, Wörterbuch aus dem Hauptprozess.
  const tr = s => (Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s);
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-tip],[aria-label],[placeholder],[title]')) for (const a of ['data-tip', 'aria-label', 'placeholder', 'title']) if (el.hasAttribute(a)) el.setAttribute(a, tr(el.getAttribute(a)));
  { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const k = n.nodeValue.trim(); if (k) n.nodeValue = n.nodeValue.replace(k, tr(k)); } }
  // Gruppen und Namen: Deutsch und Englisch stehen in data.json, die übrigen Sprachen in names-<code>.json.
  const groups = local ? local.groups : lang === 'en' ? ['Smileys & Emotion', 'People & Body', 'Components', 'Animals & Nature', 'Food & Drink', 'Travel & Places', 'Activities', 'Objects', 'Symbols', 'Flags'] : groupsDe;
  // Suchtext je Emoji: deutscher und englischer Name plus Schlagworte.
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
  // Neuere Emoji nur zeigen, wenn die Emoji-Schrift des Systems sie zeichnet (sonst leere Kästchen):
  // farbig gezeichnet = bekannt, ein einfarbiges Ersatzzeichen = unbekannt.
  const cv = document.createElement('canvas'); cv.width = cv.height = 24;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.font = '20px "Noto Color Emoji","Apple Color Emoji","Segoe UI Emoji","Twemoji Mozilla",sans-serif'; cx.textBaseline = 'top';
  const drawn = ch => {
    cx.clearRect(0, 0, 24, 24); cx.fillText(ch, 0, 0);
    const d = cx.getImageData(0, 0, 24, 24).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40 && (Math.abs(d[i] - d[i + 1]) > 24 || Math.abs(d[i + 1] - d[i + 2]) > 24)) return true;
    return false;
  };
  const items = list.map((r, i) => [r, local ? local.names[i] || ['', ''] : ['', '']]).filter(([r]) => !(r[6] >= 13) || drawn(r[0]))
    .map(([[ch, en, de, kwEn, kwDe, g], [lo, kwLo]]) => ({ ch, name: lo || (lang === 'de' ? de || en : en || de), g, hay: norm(`${lo} ${kwLo} ${de} ${en} ${kwDe} ${kwEn}`) }));
  const byCh = new Map(items.map(e => [e.ch, e]));
  let recentItems = recent.map(c => byCh.get(c) || { ch: c, name: '', g: -1 }).slice(0, 24);
  let shown = [], sel = 0;

  const sections = () => {
    const out = [];
    if (recentItems.length) out.push({ id: 'r', title: tr('Zuletzt benutzt'), icon: '🕘', items: recentItems });
    groups.forEach((t, g) => { const its = items.filter(e => e.g === g); if (its.length) out.push({ id: 'g' + g, title: t, icon: its[0].ch, items: its }); });
    return out;
  };
  let SECS = sections();
  const tabs = () => $('tabs').replaceChildren(...SECS.map(s => {
    const b = document.createElement('button'); b.textContent = s.icon; b.title = s.title; b.dataset.sec = s.id; b.tabIndex = -1;
    b.addEventListener('click', () => { $('q').value = ''; render(); document.getElementById('h-' + s.id)?.scrollIntoView(); $('q').focus(); });
    return b;
  }));
  tabs();

  function render() {
    const q = norm($('q').value.trim());
    const grid = $('grid'); grid.replaceChildren(); shown = [];
    const add = e => {
      const b = document.createElement('button'); b.textContent = e.ch; b.title = e.name; b.tabIndex = -1; b.setAttribute('role', 'option');
      const i = shown.length; shown.push({ e, b });
      b.addEventListener('click', () => pick(e.ch));
      b.addEventListener('mouseenter', () => { $('name').textContent = e.name; });
      grid.append(b); return i;
    };
    if (q) {
      const words = q.split(/\s+/);
      const hits = items.filter(e => words.every(w => e.hay.includes(w)));
      // Genau der Name zuerst, dann Namen, die so anfangen, dann im Namen; sonst kürzere Namen vorn.
      const score = e => { const n = norm(e.name); return n === q ? 3 : n.startsWith(q) ? 2 : n.includes(q) ? 1 : 0; };
      hits.sort((a, b) => score(b) - score(a) || (score(a) >= 2 ? a.name.length - b.name.length : 0));
      hits.slice(0, 400).forEach(add);
      if (!hits.length) { const p = document.createElement('p'); p.className = 'none'; p.textContent = tr('Nichts gefunden'); grid.append(p); }
    } else for (const s of SECS) {
      const h = document.createElement('h3'); h.id = 'h-' + s.id; h.textContent = s.title; grid.append(h);
      s.items.forEach(add);
    }
    select(0);
  }
  function select(i) {
    if (!shown.length) { $('name').textContent = ''; return; }
    sel = Math.max(0, Math.min(shown.length - 1, i));
    shown.forEach((x, k) => x.b.classList.toggle('sel', k === sel));
    shown[sel].b.scrollIntoView({ block: 'nearest' });
    $('name').textContent = shown[sel].e.name;
  }
  const cols = () => { const c = getComputedStyle($('grid')).gridTemplateColumns.split(' ').length; return c || 8; };
  function pick(ch) { window.emoji.pick(ch); }

  // Aktiven Reiter beim Scrollen mitführen.
  $('grid').addEventListener('scroll', () => {
    if ($('q').value.trim()) return;
    let cur = SECS[0] && SECS[0].id;
    for (const s of SECS) { const h = document.getElementById('h-' + s.id); if (h && h.offsetTop - $('grid').scrollTop < 40) cur = s.id; }
    for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.sec === cur);
  });
  $('q').addEventListener('input', render);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); window.emoji.close(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) pick(shown[sel].e.ch); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); select(sel + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); select(sel - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + cols()); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - cols()); }
    else if (document.activeElement !== $('q') && e.key.length === 1) $('q').focus();
  });
  render();
  $('tabs').firstChild?.classList.add('on');
  $('q').focus();
  // Im laufenden tapeo bleibt das Fenster vorbereitet; beim Zeigen frisch: leere Suche, Zuletzt benutzt neu.
  if (window.emoji.onShow) window.emoji.onShow(r => {
    recentItems = (r || []).map(c => byCh.get(c) || { ch: c, name: '', g: -1 }).slice(0, 24);
    SECS = sections(); tabs(); $('q').value = ''; render();
    $('grid').scrollTop = 0; $('tabs').firstChild?.classList.add('on'); $('q').focus();
  });
  // Leiste: Pinnnadel und Fensterknöpfe (emojichrome.js).
  if (window.emoji.deco) {
    const d = await window.emoji.deco();
    const NS = 'http://www.w3.org/2000/svg';
    const glyph = { min: 'M1 5h8', max: 'M1.5 1.5h7v7h-7z', restore: 'M3 1h6v6M1 3h6v6H1z', close: 'M1.5 1.5l7 7M8.5 1.5l-7 7' };
    const label = { min: tr('Minimieren'), max: tr('Maximieren'), close: tr('Schließen') };
    const box = $('wbtns'); box.className = d.style;
    for (const k of d.order) {
      const b = document.createElement('button'); b.type = 'button'; b.className = k; b.title = label[k]; b.setAttribute('aria-label', label[k]); b.tabIndex = -1;
      const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 10 10');
      const p = document.createElementNS(NS, 'path'); p.setAttribute('d', glyph[k]); svg.append(p); b.append(svg);
      b.addEventListener('click', () => window.emoji.win(k));
      box.append(b);
    }
    const setMax = on => { document.body.classList.toggle('max', on); const b = box.querySelector('.max'); if (b) { b.querySelector('path').setAttribute('d', on ? glyph.restore : glyph.max); b.title = on ? tr('Wiederherstellen') : tr('Maximieren'); } };
    setMax(d.max);
    const pin = $('pin');
    const setPin = on => { pin.classList.toggle('on', on); pin.setAttribute('aria-pressed', String(on)); };
    setPin(d.pin);
    pin.tabIndex = -1;
    pin.addEventListener('click', async () => { setPin(await window.emoji.win('pin')); $('q').focus(); });
    $('bar').addEventListener('dblclick', e => { if (!e.target.closest('button')) window.emoji.win('max'); });
    window.emoji.onState(st => { if ('max' in st) setMax(st.max); if ('pin' in st) setPin(st.pin); if ('active' in st) document.body.classList.toggle('inactive', !st.active); });
  }
  window.emoji.ready();
})();
