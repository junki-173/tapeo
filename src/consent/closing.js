// Hinweis „Office-Fenster schließen“ (Seb, 28.11.2026), gezeigt von closeinfo.js. Knöpfe über das Preload.
const t = window.tapeoConsent;
const never = document.getElementById('never');
document.getElementById('ok').addEventListener('click', () => t.closing('ok', never.checked));
document.getElementById('more').addEventListener('click', e => { e.preventDefault(); t.closing('more', never.checked); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') t.closing('ok', never.checked); });
document.getElementById('ok').focus();
