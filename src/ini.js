// Einzelne Werte in KDE-Einstellungsdateien lesen und setzen, ohne den Rest anzufassen.
function iniGet(txt, group, key) {
  let g = null;
  for (const l of txt.split('\n')) {
    const m = l.match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; continue; }
    const k = l.match(/^\s*([^=]+?)\s*=\s*(.*?)\s*$/);
    if (g === group && k && k[1] === key) return k[2];
  }
  return null;
}
function iniSet(txt, group, key, val) {
  const lines = txt ? txt.replace(/\n$/, '').split('\n') : [];
  let g = null, gi = -1, last = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*\[(.*)\]\s*$/);
    if (m) { g = m[1]; if (g === group) { gi = i; last = i; } continue; }
    if (g !== group) continue;
    last = i;
    const k = lines[i].match(/^\s*([^=]+?)\s*=/);
    if (k && k[1] === key) { lines[i] = key + '=' + val; return lines.join('\n') + '\n'; }
  }
  if (gi < 0) { if (lines.length) lines.push(''); lines.push('[' + group + ']', key + '=' + val); }
  else lines.splice(last + 1, 0, key + '=' + val);
  return lines.join('\n') + '\n';
}

module.exports = { iniGet, iniSet };
