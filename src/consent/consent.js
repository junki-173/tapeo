// Erklärfenster vor der Microsoft-Zustimmung (Seb, 26.11.2026). Knöpfe gehen über das Preload an onedrive.js.
const t = window.tapeoConsent;
document.getElementById('go').addEventListener('click', () => t.go());
document.getElementById('no').addEventListener('click', () => t.cancel());
document.getElementById('more').addEventListener('click', e => { e.preventDefault(); t.more(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') t.cancel(); });
document.getElementById('go').focus();
