// Test Emoji-Einfügen über das Desktop-Portal gegen einen nachgestellten Portal-Dienst.
// Aufruf: dbus-daemon --session --fork --print-address → DBUS_SESSION_BUS_ADDRESS setzen, dann node test/portal.js
// Nachgestellter Portal-Dienst + Test von inject.portal
const { Bus, V } = require('../src/dbus.js');
const fs = require('fs');
(async () => {
  const srv = await Bus.connect(); await srv.requestName('org.freedesktop.portal.Desktop');
  const log = []; let sessions = 0;
  srv.on('call', m => {
    const [hdl] = m.body.slice(-1);
    const respond = (results) => {
      const path = `/org/freedesktop/portal/desktop/request/${m.sender.slice(1).replace(/\./g,'_')}/${hdl.handle_token}`;
      srv.reply(m, 'o', [path]);
      setTimeout(() => srv.signal({ path, iface: 'org.freedesktop.portal.Request', member: 'Response', sig: 'ua{sv}' }, [0, results]), 30);
    };
    log.push([m.member, JSON.stringify(m.body)]);
    if (m.member === 'CreateSession') respond({ session_handle: new V('s', '/org/freedesktop/portal/desktop/session/x/s' + (++sessions)) });
    else if (m.member === 'SelectDevices') respond({});
    else if (m.member === 'Start') respond({ devices: new V('u', 1), restore_token: new V('s', 'tok' + sessions) });
    else if (m.member === 'NotifyKeyboardKeycode' || m.member === 'Close') srv.reply(m, '', []);
    else srv.replyError(m, 'org.freedesktop.DBus.Error.UnknownMethod', m.member);
  });
  // Electron-freie Prüfung: inject braucht electron nur für clipboard → Modul ersetzen
  const Module = require('module'); const orig = Module._load;
  Module._load = function (r, ...a) { if (r === 'electron') return { clipboard: {} }; return orig.call(this, r, ...a); };
  require('../src/log').init('/tmp', 'portaltest');
  const { portal } = require('../src/inject.js');
  fs.rmSync('/tmp/tapeo-portal', { recursive: true, force: true }); fs.mkdirSync('/tmp/tapeo-portal');
  await portal('/tmp/tapeo-portal', [29, 47]);
  const t1 = fs.readFileSync('/tmp/tapeo-portal/portal-token', 'utf8');
  await portal('/tmp/tapeo-portal', [29, 47]);
  const t2 = fs.readFileSync('/tmp/tapeo-portal/portal-token', 'utf8');
  const keys = log.filter(l => l[0] === 'NotifyKeyboardKeycode').map(l => JSON.parse(l[1]).slice(2).join(':'));
  const sel = log.filter(l => l[0] === 'SelectDevices').map(l => JSON.parse(l[1])[1]);
  let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
  ck(t1 === 'tok1' && t2 === 'tok2', 'Freigabe gemerkt und erneuert');
  ck(!sel[0].restore_token && sel[1].restore_token === 'tok1' && sel[0].persist_mode === 2 && sel[0].types === 1, 'zweites Mal mit restore_token');
  ck(keys.slice(0, 4).join(',') === '29:1,47:1,47:0,29:0', 'Strg+V gedrückt und losgelassen: ' + keys.slice(0, 4).join(','));
  ck(log.filter(l => l[0] === 'Close').length === 2, 'Sitzung geschlossen');
  // Dauerhafte Sitzung: zweimal Strg+V, nur eine neue Sitzung (eine Meldung „Fernsteuerung gestartet“).
  const before = log.filter(l => l[0] === 'CreateSession').length;
  const k = require('../src/inject.js').keeper('/tmp/tapeo-portal');
  await k.keys([29, 47]); await k.keys([29, 47]);
  ck(log.filter(l => l[0] === 'CreateSession').length === before + 1, 'Emoji im laufenden tapeo: eine Sitzung für mehrere Emoji');
  ck(log.filter(l => l[0] === 'NotifyKeyboardKeycode').length === 16, 'Tasten beider Emoji kamen an');
  process.exit(f ? 1 : 0);
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
