// Test Emoji mit der Plasma-Auswahl: Auswahl bleibt nach dem Klick offen, tapeo sieht das neue Emoji
// über Klipper (ohne Fokus), schließt die Auswahl und drückt Strg+V über das Portal.
// Aufruf: dbus-run-session -- node test/emojihost.js
const { Bus, V } = require('../src/dbus.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execFile } = require('child_process');
const gcall = (name, meth) => new Promise((ok, fail) => execFile('gdbus', ['call', '--session', '--dest', name, '--object-path', '/tapeo', '--method', name + '.' + meth], e => e ? fail(e) : ok()));
process.env.TAPEO_TEST_CLIP = 'klipper';
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tapeo-eh-'));
  // Nachgestellte Plasma-Auswahl: ein Programm mit genau diesem Namen, das offen bleibt.
  fs.copyFileSync('/bin/sleep', path.join(tmp, 'plasma-emojier')); fs.chmodSync(path.join(tmp, 'plasma-emojier'), 0o755);
  process.env.PATH = tmp + ':' + process.env.PATH;
  const srv = await Bus.connect();
  await srv.requestName('org.freedesktop.portal.Desktop'); await srv.requestName('org.kde.klipper');
  const calls = []; let clipText = 'alter Text', sessions = 0;
  srv.on('call', m => {
    calls.push(m.member);
    if (m.member === 'getClipboardContents') return srv.reply(m, 's', [clipText]);
    if (m.member === 'setClipboardContents') { clipText = m.body[0]; return srv.reply(m, '', []); }
    const [hdl] = m.body.slice(-1);
    const respond = results => {
      const p = `/org/freedesktop/portal/desktop/request/${m.sender.slice(1).replace(/\./g, '_')}/${hdl.handle_token}`;
      srv.reply(m, 'o', [p]);
      setTimeout(() => srv.signal({ path: p, iface: 'org.freedesktop.portal.Request', member: 'Response', sig: 'ua{sv}' }, [0, results]), 20);
    };
    if (m.member === 'CreateSession') respond({ session_handle: new V('s', '/org/freedesktop/portal/desktop/session/x/s' + (++sessions)) });
    else if (m.member === 'SelectDevices') respond({});
    else if (m.member === 'Start') respond({ devices: new V('u', 1) });
    else if (m.member === 'NotifyKeyboardKeycode' || m.member === 'Close') srv.reply(m, '', []);
    else srv.replyError(m, 'org.freedesktop.DBus.Error.UnknownMethod', m.member);
  });
  const Module = require('module'); const orig = Module._load;
  Module._load = function (r, ...a) { if (r === 'electron') return { clipboard: { readText: async () => 'FALSCH', writeText: async () => {} } }; return orig.call(this, r, ...a); };
  require('../src/log').init(tmp, 'ehtest');
  const host = require('../src/emojihost.js');
  await host.serve(tmp);
  const picker = spawn(path.join(tmp, 'plasma-emojier'), ['60']);
  let gone = false; picker.on('exit', () => { gone = true; });
  await new Promise(r => setTimeout(r, 200));
  await gcall(host.NAME, 'Begin');
  await new Promise(r => setTimeout(r, 400));
  clipText = '😂'; // Klick in der Auswahl: sie kopiert, bleibt aber offen
  const t0 = Date.now();
  while (Date.now() - t0 < 5000 && !calls.includes('Close')) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 1200));
  let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
  ck(gone, 'Auswahl wird nach der Wahl geschlossen');
  ck(calls.filter(c => c === 'NotifyKeyboardKeycode').length === 4, 'Strg+V über das Portal');
  ck(clipText === 'alter Text', 'alte Zwischenablage zurück: ' + clipText);
  // Paste vom Skript danach tut nichts mehr.
  const n = calls.length;
  await gcall(host.NAME, 'Paste');
  await new Promise(r => setTimeout(r, 300));
  ck(!calls.slice(n).includes('CreateSession'), 'späteres Paste fügt nicht doppelt ein');
  try { picker.kill(); } catch {}
  process.exit(f ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
