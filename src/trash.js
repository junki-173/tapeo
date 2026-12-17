// „Papierkorb auf dem Desktop“ (Seb, 18.12.2026). Den Papierkorb gibt es unter Linux überall, nur liegt er nicht wie unter
// Windows auf dem Desktop. KDE: Verknüpfung auf trash:/ (Plasma zeigt voll/leer und „Papierkorb leeren“ im Kontextmenü).
// Cinnamon, MATE, Xfce und die Desktop-Symbole von GNOME (Ubuntu) haben dafür eine eigene Einstellung.
const fs = require('node:fs');
const path = require('node:path');
const desk = require('./desktop');
const { log } = require('./log');
const { t: tr, N } = require('./i18n');

const is = n => desk.names().split(/[:;,\s]+/).includes(n);
const GS = { cinnamon: ['org.nemo.desktop', 'trash-icon-visible'], mate: ['org.mate.caja.desktop', 'trash-icon-visible'], ding: ['org.gnome.shell.extensions.ding', 'show-trash'] };
const XF = ['-c', 'xfce4-desktop', '-p', '/desktop-icons/file-icons/show-trash'];
let ding = null;
function mode() {
  if (desk.kde()) return 'kde';
  if (is('x-cinnamon') || is('cinnamon')) return desk.has('gsettings') ? 'cinnamon' : 'none';
  if (is('mate')) return desk.has('gsettings') ? 'mate' : 'none';
  if (is('xfce')) return desk.has('xfconf-query') ? 'xfce' : 'none';
  if (desk.gnome() && desk.has('gsettings')) {
    if (ding === null) { try { require('node:child_process').execFileSync('gsettings', ['get', ...GS.ding], { stdio: 'ignore', timeout: 2000 }); ding = true; } catch { ding = false; } }
    if (ding) return 'ding';
  }
  return 'none';
}
const dir = () => require('./integrate').desktopDir();
const MARK = 'X-Tapeo=trash';
// Liegt schon einer da (viele Distributionen legen ihn an)? Dann keinen zweiten.
function find() {
  try { for (const f of fs.readdirSync(dir())) if (f.endsWith('.desktop')) { const t = fs.readFileSync(path.join(dir(), f), 'utf8'); if (/^URL(\[\$e\])?=trash:\/+/m.test(t)) return { file: path.join(dir(), f), ours: t.includes(MARK) }; } } catch {}
  return null;
}
async function query() {
  const m = mode();
  if (m === 'kde') return !!find();
  if (GS[m]) return (await desk.run('gsettings', ['get', ...GS[m]]) || '').trim() === 'true';
  if (m === 'xfce') return (await desk.run('xfconf-query', XF) || 'true').trim() === 'true';
  return false;
}
async function set(v) {
  const m = mode();
  if (m === 'kde') {
    const f = find();
    if (v && !f) {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(path.join(dir(), 'trash.desktop'), `[Desktop Entry]\nType=Link\nName=Trash\nName[de]=Papierkorb\nName[fr]=Corbeille\nName[es]=Papelera\nName[zh_CN]=回收站\nName[ja]=ごみ箱\nName[ru]=Корзина\nIcon=user-trash-full\nEmptyIcon=user-trash\nURL=trash:/\n${MARK}\n`);
    }
    if (!v && f) fs.unlinkSync(f.file);
  } else if (GS[m]) await desk.run('gsettings', ['set', ...GS[m], String(v)]);
  else if (m === 'xfce') await desk.run('xfconf-query', [...XF, '-n', '-t', 'bool', '-s', String(v)]);
  const ok = await query() === v; log('Papierkorb auf dem Desktop:', v ? 'an' : 'aus', '(' + m + ')', ok ? '' : 'nicht übernommen'); return ok;
}
const HOW = { none: N('Deine Oberfläche zeigt keine Symbole auf dem Desktop. Den Papierkorb findest du links im Dateimanager.'), ok: N('Rechtsklick darauf leert ihn. Gelöschtes lässt sich dort wiederherstellen.') };
const info = () => { const m = mode(); return { mode: m, can: m !== 'none', how: tr(m === 'none' ? HOW.none : HOW.ok) }; };

module.exports = { query, set, info, mode };
