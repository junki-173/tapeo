// Test: App zieht in eine eigene systemd-Einheit (src/scope.js) gegen einen nachgestellten systemd-Dienst.
// Aufruf: dbus-run-session -- node test/scope.js
const fs = require('fs');
const { Bus } = require('../src/dbus.js');
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };
(async () => {
  const srv = await Bus.connect(); await srv.requestName('org.freedesktop.systemd1');
  const calls = [];
  srv.on('call', m => { calls.push(m); srv.reply(m, 'o', ['/org/freedesktop/systemd1/job/1']); });
  const scope = require('../src/scope.js');
  const cg = '/tmp/tapeo-scope-cg';
  fs.writeFileSync(cg, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-tapeo@autostart.service\n');
  const r = await scope.own('word', { cgroupFile: cg, pids: [111, 222] });
  const m = calls[0];
  ck(r === `app-tapeo\\x2dword-${process.pid}.scope`, 'Einheit angelegt: ' + r);
  ck(m && m.member === 'StartTransientUnit' && m.body[0] === r && m.body[1] === 'fail', 'StartTransientUnit mit Name und Modus');
  const props = Object.fromEntries((m ? m.body[2] : []).map(([k, v]) => [k, v]));
  ck(JSON.stringify(props.PIDs) === '[111,222]' && props.Slice === 'app.slice', 'PIDs und Slice: ' + JSON.stringify(props));
  fs.writeFileSync(cg, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-tapeo\\x2dword@abc.service\n');
  ck(await scope.own('word', { cgroupFile: cg }) === 'schon eigene Einheit' && calls.length === 1, 'schon in eigener Einheit: nichts tun');
  ck(scope.family(process.pid).includes(process.pid), 'Prozessfamilie gefunden');
  process.exit(f ? 1 : 0);
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
