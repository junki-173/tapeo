const api = window.tapeoTasks, $ = id => document.getElementById(id);
const P = api.i18n() || { dict: {}, lang: 'de' }; document.documentElement.lang = P.lang;
const tr = (s, ...a) => (Object.prototype.hasOwnProperty.call(P.dict, s) ? P.dict[s] : s).replace(/\{(\d+)\}/g, (m, i) => (a[i] !== undefined ? String(a[i]) : m));
const num = (n, d = 0) => n.toLocaleString(P.lang, { maximumFractionDigits: d, minimumFractionDigits: d });
const size = b => b >= 1e9 ? num(b / 1073741824, 1) + ' GB' : num(b / 1048576) + ' MB';
const pct = p => num(p, p < 10 ? 1 : 0) + ' %';
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
// Zustand je Programm: läuft gerade weg ('busy') oder reagiert nicht ('stuck'); die Liste springt nicht, solange die Maus darauf ruht.
const st = new Map(); let hover = false, order = [], S = null;
$('verdict').textContent = tr('Ich schaue nach …');
$('list').addEventListener('mouseenter', () => { hover = true; }); $('list').addEventListener('mouseleave', () => { hover = false; if (S) paint(S); });
async function end(x, hard) {
  st.set(x.key, 'busy'); paint(S);
  const r = await api.kill(x.key, hard);
  if (r && r.stuck) st.set(x.key, 'stuck'); else st.delete(x.key);
  if (S) { if (r && r.ok && !x.shell) S.list = S.list.filter(y => y.key !== x.key); paint(S); }
}
function paint(s) {
  S = s; const w = s.who;
  $('verdict').textContent = s.why === 'cpu' ? tr('{0} bremst gerade', w.name) : s.why === 'mem' ? tr('Der Speicher ist fast voll, am meisten braucht {0}', w.name) : s.why === 'io' ? tr('{0} beschäftigt gerade die Festplatte', w.name) : tr('Gerade bremst nichts');
  const sum = $('sum'); sum.textContent = '';
  const m = s.mem.total ? s.mem.used / s.mem.total * 100 : 0;
  for (const [label, p] of [[tr('Prozessor: {0}', pct(s.cpu)), s.cpu], [tr('Speicher: {0} von {1}', size(s.mem.used), size(s.mem.total)), m]]) {
    const d = el('div', '', label), i = el('i', p > 85 ? 'hot' : ''), b = el('b'); b.style.width = Math.max(1, p) + '%'; i.append(b); d.append(i); sum.append(d);
  }
  let list = s.list;
  if (hover) { const at = k => { const i = order.indexOf(k); return i < 0 ? 999 : i; }; list = [...list].sort((a, b) => at(a.key) - at(b.key)); }
  order = list.map(x => x.key);
  const focus = document.activeElement && document.activeElement.dataset.key;
  const ul = $('list'); ul.textContent = '';
  for (const x of list) {
    const li = el('li', x.cpu > 25 ? 'hot' : ''), n = el('div', 'n'), v = el('div', 'v'), z = st.get(x.key);
    n.append(el('b', '', x.name));
    const sub = z === 'stuck' ? tr('Reagiert nicht auf Beenden') : x.sub ? tr('gerade: {0}', x.sub) : x.io > 2e6 ? tr('Festplatte: {0} pro Sekunde', size(x.io)) : '';
    if (sub) n.append(el('span', '', sub));
    v.append(el('b', '', pct(x.cpu)), el('span', '', size(x.mem)));
    li.append(n, v);
    if (x.can || x.shell) {
      const b = el('button', z === 'stuck' ? 'hard' : '', z === 'busy' ? '…' : x.shell ? tr('Neu starten') : z === 'stuck' ? tr('Sofort beenden') : tr('Beenden'));
      b.dataset.key = x.key; b.disabled = z === 'busy'; b.addEventListener('click', () => end(x, z === 'stuck')); li.append(b);
      if (focus === x.key) queueMicrotask(() => b.focus());
    } else li.append(el('span', 'sys', tr('System')));
    ul.append(li);
  }
}
api.on(paint);
document.addEventListener('keydown', e => { if (e.key === 'Escape') api.close(); });
