// Kleines Protokoll in ~/.config/tapeo/tapeo.log (höchstens ~200 KB), damit Fehler der
// App-Prozesse sichtbar werden: sie laufen ohne Terminal.
const fs = require('node:fs');
const path = require('node:path');
let file = null, tag = '';
function init(dir, name) {
  tag = name;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    file = path.join(dir, 'tapeo.log');
    try { if (fs.statSync(file).size > 200000) fs.renameSync(file, file + '.alt'); } catch {}
  } catch { file = null; }
  process.on('uncaughtException', e => log('ABSTURZ', e && e.stack || e));
  process.on('unhandledRejection', e => log('FEHLER', e && e.stack || e));
}
function log(...a) {
  const line = `${new Date().toISOString()} [${tag} ${process.pid}] ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}\n`;
  if (process.env.TAPEO_DEBUG) process.stderr.write(line);
  if (file) { try { fs.appendFileSync(file, line); } catch {} }
}
module.exports = { init, log };
