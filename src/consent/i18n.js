// Übersetzt die festen Texte dieser Seite (deutsches Original im HTML) mit dem Wörterbuch aus src/i18n.js.
(() => {
  let p = null; try { p = window.tapeoConsent && window.tapeoConsent.i18n(); } catch {}
  if (!p || !p.dict) return;
  const tr = s => (Object.prototype.hasOwnProperty.call(p.dict, s) ? p.dict[s] : s);
  document.documentElement.lang = p.lang;
  document.title = tr(document.title);
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { const k = n.nodeValue.trim(); if (k) n.nodeValue = n.nodeValue.replace(k, tr(k)); }
})();
